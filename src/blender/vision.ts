// Self-heal before the full render: one preview still per beat (one Blender run), an exposure check on the pixels (near-black / blown out) and a
// FREE vision model's verdict "does the frame show what the line must show?" (Groq llama-4 vision when GROQ_API_KEY is set, else the local
// Ollama vision model under withOllamaLock). Failing beats get another shot / a camera push and the plan is compiled again, at most 2 rounds.
// An AI or render error never blocks the run: the beat counts as passing (s3-coins 12-01: an overhead of black blobs, a blown-out glow and a
// hatchet for "a file" reached the final).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {withOllamaLock} from '../llm/ollamaLock.js';
import {resolveVlm} from '../stock/index.js';
import {SHOT_ALT, compilePlan, repairPlan, type Plan} from './plan.js';
import {MATERIALS, type Spec} from './spec.js';

export type Line = {start: number; end: number; text: string; see?: string};
export type Verdict = {beat: number; ok: boolean; why: string};

/** mean / 10th / 90th percentile luma (0-255) of an image, via ffmpeg signalstats */
export function luma(png: string): {avg: number; low: number; high: number} | undefined {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', png, '-vf', 'signalstats,metadata=print:file=-', '-f', 'null', '-'], {encoding: 'utf8'});
  const g = (k: string) => Number(r.stdout.match(new RegExp(`signalstats\\.${k}=([\\d.]+)`))?.[1]);
  const v = {avg: g('YAVG'), low: g('YLOW'), high: g('YHIGH')};
  return Number.isFinite(v.avg) ? v : undefined;
}
/** exposure problem of a frame (near-black or blown out), or '' */
export const exposureFault = (l: {avg: number; low: number; high: number}) =>
  l.avg < 28 && l.high < 70 ? `near-black frame (mean luma ${Math.round(l.avg)})` : l.avg > 215 || l.low > 190 ? `blown-out frame (mean luma ${Math.round(l.avg)})` : '';

const QUESTION = (l: Line) => `One frame of a 3D explainer Short. The narrator says: "${l.text}"${l.see ? `\nThe frame MUST SHOW: ${l.see}` : ''}
Does the picture clearly show that (the named object and its key detail, readable, not black, not blown out, not a different object)? Ignore text.
Reply JSON only: {"shows": true|false, "seen": "what the picture shows in 8 words"}`;

async function askGroq(jpg: string, l: Line): Promise<{shows: boolean; seen: string}> {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {method: 'POST', signal: AbortSignal.timeout(60000),
    headers: {Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({model: process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct', temperature: 0.1, response_format: {type: 'json_object'},
      messages: [{role: 'user', content: [{type: 'text', text: QUESTION(l)}, {type: 'image_url', image_url: {url: `data:image/jpeg;base64,${fs.readFileSync(jpg).toString('base64')}`}}]}]})});
  if (!r.ok) throw new Error(`Groq vision HTTP ${r.status}`);
  const j = JSON.parse(((await r.json()) as any).choices?.[0]?.message?.content ?? '{}');
  return {shows: j.shows !== false, seen: String(j.seen ?? '').slice(0, 80)};
}
async function askOllama(jpg: string, l: Line, model: string): Promise<{shows: boolean; seen: string}> {
  const host = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const r = await withOllamaLock('blender-vision', () => fetch(`${host}/api/chat`, {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(180000),
    body: JSON.stringify({model, stream: false, keep_alive: '30s', format: 'json', think: false, options: {temperature: 0.1}, messages: [{role: 'user', content: QUESTION(l), images: [fs.readFileSync(jpg).toString('base64')]}]})}));
  if (!r.ok) throw new Error(`Ollama vision HTTP ${r.status}`);
  const j = JSON.parse(((await r.json()) as any).message?.content ?? '{}');
  return {shows: j.shows !== false, seen: String(j.seen ?? '').slice(0, 80)};
}
/** the vision verdict for one frame; undefined = no free vision model / an error (never a failure) */
export async function askVision(jpg: string, l: Line): Promise<{shows: boolean; seen: string} | undefined> {
  try { if (process.env.GROQ_API_KEY) return await askGroq(jpg, l); } catch { /* fall through to the local model */ }
  try { const m = await resolveVlm(); if (m) return await askOllama(jpg, l, m); } catch { /* no verdict */ }
  return undefined;
}

/** render one preview still per beat (mid-beat) of a spec with Blender; returns the PNG per beat (undefined where it failed) */
export function beatStills(spec: Spec, blender: string, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-vis-'))): (string | undefined)[] {
  const f = path.join(dir, 'spec.json'), out = path.join(dir, 'out.mp4'), mids = spec.beats.map(b => +((b.start + b.end) / 2).toFixed(1));
  fs.writeFileSync(f, JSON.stringify(spec));
  spawnSync(blender, ['-b', '-P', new URL('../../scripts/blender/build.py', import.meta.url).pathname, '--', f, out, '--preview', '--still', mids.join(',')], {encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000});
  return mids.map(t => { const p = `${out}-${t.toFixed(1).padStart(5, '0')}.png`; return fs.existsSync(p) ? p : undefined; });
}

/** exposure + vision verdict per beat of a compiled spec. subject(k) = words naming beat k's focus: a "no" from the model fails the beat only
 *  when what it saw does not name the subject or is blurred (the model also says no to MUST SHOW notes no 3D set can show: "a machine
 *  presses lines into the rim", and re-shooting those only churns) */
export async function checkBeats(spec: Spec, lines: Line[], blender: string, log: (m: string) => void = () => {}, subject: (k: number) => string[] = () => []): Promise<Verdict[]> {
  const pngs = beatStills(spec, blender), out: Verdict[] = [];
  for (const [k, png] of pngs.entries()) {
    if (!png) { out.push({beat: k + 1, ok: true, why: 'no still'}); continue; }
    const l = luma(png), fault = l ? exposureFault(l) : '';
    if (fault) { out.push({beat: k + 1, ok: false, why: fault}); continue; }
    const jpg = png.replace(/\.png$/, '.jpg');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', png, '-vf', 'scale=360:-1', '-q:v', '4', jpg]);
    const v = fs.existsSync(jpg) ? await askVision(jpg, lines[k]) : undefined;
    const named = !subject(k).length || subject(k).some(w => v?.seen.toLowerCase().includes(w)), blurred = /\bblur/i.test(v?.seen ?? '');
    out.push({beat: k + 1, ok: !v || v.shows || (named && !blurred), why: v ? `shows: ${v.seen}` : 'no vision verdict'});
  }
  for (const v of out.filter(x => !x.ok)) log(`vision: beat ${v.beat} fails (${v.why})`);
  return out;
}

/** a failing beat gets the other shot of its pair (macro <-> close, overhead -> medium...) and a camera push in on its focus; a blurred one
 *  steps back instead (a macro's depth of field is millimetres) */
export function healPlan(plan: Plan, failing: number[], blurred: number[] = []): Plan {
  return {...plan, beats: plan.beats.map(b => !failing.includes(b.i) ? b : blurred.includes(b.i) ? {...b, shot: b.shot === 'macro' ? 'close' : 'medium', camera: 'pull' as const} : {...b, shot: SHOT_ALT[b.shot], camera: 'push' as const})};
}

/** check, heal and re-compile up to `rounds` times; returns the plan + spec to render (the input when nothing fails or on any error) */
export async function selfHeal(plan: Plan, spec: Spec, lines: Line[], blender: string, o: {rounds?: number; cutSec?: number; log?: (m: string) => void} = {}): Promise<{plan: Plan; spec: Spec}> {
  let cur = {plan, spec}, best = cur, bestFails = Infinity;
  for (let round = 0; round <= (o.rounds ?? 2); round++) { // the last pass only checks the last heal: never worse - the fewest failures wins
    try {
      const p0 = cur.plan, subject = (k: number) => { const b = p0.beats.find(x => x.i === k + 1), kd = p0.props.find(x => x.id === b?.focus)?.kind; return kd ? [kd.replace(/s$/, '').split('_')[0]] : []; };
      const bad = (await checkBeats(cur.spec, lines, blender, o.log, subject)).filter(v => !v.ok), failing = bad.map(v => v.beat);
      if (failing.length >= bestFails) { o.log?.(`vision: the re-shoot did not help (${failing.length} failing), keeping the better plan`); break; }
      best = cur; bestFails = failing.length;
      if (!failing.length || round === (o.rounds ?? 2)) break;
      const p = repairPlan(healPlan(cur.plan, failing, bad.filter(v => /blur/i.test(v.why)).map(v => v.beat)), lines);
      cur = {plan: p, spec: compilePlan(p, lines, MATERIALS, {cutSec: o.cutSec})};
      o.log?.(`vision: round ${round + 1} re-shot beats ${failing.join(', ')}`);
    } catch (e) { o.log?.(`vision check skipped: ${(e as Error).message}`); break; }
  }
  return bestFails === Infinity ? {plan, spec} : best;
}
