// Self-heal before the full render: one preview still per beat (one Blender run, in a temp dir that is removed), an exposure check on the
// pixels (near-black / blown out) and a FREE vision model's verdict on what the engine can build: "does the frame clearly show <the MUST SHOW
// props of the kit, with their key detail>?" (Groq llama-4 vision when GROQ_API_KEY is set, else the local Ollama vision model under
// withOllamaLock). Portraits, people and machines no kit has are not asked (exposure only). A failing beat tries a real alternative: round 1
// the named prop as focus, else one shot closer; round 2 the opposite side; a blurred macro steps back. At most 2 rounds, the plan with the
// fewest failures wins, every verdict is returned for blender/vision.json. An AI or render error never blocks the run (s3-coins 12-01: black
// blobs, a blown-out glow and a hatchet for "a file" reached the final).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {withOllamaLock} from '../llm/ollamaLock.js';
import {resolveVlm} from '../stock/index.js';
import {DETAIL, WORLDS, compilePlan, mustShow, repairPlan, type Plan} from './plan.js';
import {MATERIALS, type Spec} from './spec.js';

export type Line = {start: number; end: number; text: string; see?: string};
/** one beat's check: asked = what the model was asked about ('' = exposure only), seen = its 8-word description */
export type Verdict = {beat: number; ok: boolean; why: string; asked: string; seen?: string; round?: number};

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

/** what to ask about beat k: the kit props its MUST SHOW note names (+ the key detail its line is about), '' = nothing the engine builds */
export function askAbout(plan: Plan, l?: {text?: string; see?: string}): string {
  const kit = plan.world ? WORLDS[plan.world].kit as readonly string[] : [], named = mustShow(l?.see, kit);
  if (!named.length) return '';
  const t = `${l?.text ?? ''} ${l?.see ?? ''}`.toLowerCase();
  return named.map(k => { const d = DETAIL[k as keyof typeof DETAIL], m = d && t.match(d)?.[0]; return `a ${k.replace(/_/g, ' ')}${m ? ` (its ${m})` : ''}`; }).join(' or ');
}

const QUESTION = (thing: string) => `One frame of a 3D explainer Short. Does the picture clearly show ${thing}, readable (sharp enough, not black, not blown out) and not a different object? Ignore text.
Reply JSON only: {"shows": true|false, "seen": "what the picture shows in 8 words"}`;
async function askGroq(jpg: string, thing: string): Promise<{shows: boolean; seen: string}> {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {method: 'POST', signal: AbortSignal.timeout(60000),
    headers: {Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({model: process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct', temperature: 0.1, response_format: {type: 'json_object'},
      messages: [{role: 'user', content: [{type: 'text', text: QUESTION(thing)}, {type: 'image_url', image_url: {url: `data:image/jpeg;base64,${fs.readFileSync(jpg).toString('base64')}`}}]}]})});
  if (!r.ok) throw new Error(`Groq vision HTTP ${r.status}`);
  const j = JSON.parse(((await r.json()) as any).choices?.[0]?.message?.content ?? '{}');
  return {shows: j.shows !== false, seen: String(j.seen ?? '').slice(0, 80)};
}
async function askOllama(jpg: string, thing: string, model: string): Promise<{shows: boolean; seen: string}> {
  const host = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const r = await withOllamaLock('blender-vision', () => fetch(`${host}/api/chat`, {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(180000),
    body: JSON.stringify({model, stream: false, keep_alive: '30s', format: 'json', think: false, options: {temperature: 0.1}, messages: [{role: 'user', content: QUESTION(thing), images: [fs.readFileSync(jpg).toString('base64')]}]})}));
  if (!r.ok) throw new Error(`Ollama vision HTTP ${r.status}`);
  const j = JSON.parse(((await r.json()) as any).message?.content ?? '{}');
  return {shows: j.shows !== false, seen: String(j.seen ?? '').slice(0, 80)};
}
/** the vision verdict for one frame; undefined = no free vision model / an error (never a failure) */
export async function askVision(jpg: string, thing: string): Promise<{shows: boolean; seen: string} | undefined> {
  try { if (process.env.GROQ_API_KEY) return await askGroq(jpg, thing); } catch { /* fall through to the local model */ }
  try { const m = await resolveVlm(); if (m) return await askOllama(jpg, thing, m); } catch { /* no verdict */ }
  return undefined;
}

/** render one preview still per beat (mid-beat) of a spec with Blender into dir; returns the PNG per beat (undefined where it failed) */
export function beatStills(spec: Spec, blender: string, dir: string): (string | undefined)[] {
  const f = path.join(dir, 'spec.json'), out = path.join(dir, 'out.mp4'), mids = spec.beats.map(b => +((b.start + b.end) / 2).toFixed(1));
  fs.writeFileSync(f, JSON.stringify(spec));
  spawnSync(blender, ['-b', '-P', new URL('../../scripts/blender/build.py', import.meta.url).pathname, '--', f, out, '--preview', '--still', mids.join(',')], {encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000});
  return mids.map(t => { const p = `${out}-${t.toFixed(1).padStart(5, '0')}.png`; return fs.existsSync(p) ? p : undefined; });
}

/** exposure + vision verdict per beat of a compiled spec; ask(k) = what to ask about beat k ('' = exposure only). The stills are deleted. */
export async function checkBeats(spec: Spec, blender: string, ask: (k: number) => string, log: (m: string) => void = () => {}): Promise<Verdict[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-vis-')), out: Verdict[] = [];
  try {
    for (const [k, png] of beatStills(spec, blender, dir).entries()) {
      const asked = ask(k);
      if (!png) { out.push({beat: k + 1, ok: true, why: 'no still', asked}); continue; }
      const l = luma(png), fault = l ? exposureFault(l) : '';
      if (fault) { out.push({beat: k + 1, ok: false, why: fault, asked}); continue; }
      if (!asked) { out.push({beat: k + 1, ok: true, why: 'exposure ok; nothing the engine builds to ask about', asked}); continue; }
      const jpg = png.replace(/\.png$/, '.jpg');
      spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', png, '-vf', 'scale=360:-1', '-q:v', '4', jpg]);
      const v = fs.existsSync(jpg) ? await askVision(jpg, asked) : undefined;
      out.push({beat: k + 1, ok: !v || v.shows, why: !v ? 'no vision verdict' : v.shows ? 'shows it' : /\bblur/i.test(v.seen) ? 'blurred' : 'does not show it', asked, ...(v ? {seen: v.seen} : {})});
    }
  } finally { fs.rmSync(dir, {recursive: true, force: true}); } // stills never pile up (disk)
  for (const v of out.filter(x => !x.ok)) log(`vision: beat ${v.beat} fails (${v.why}${v.seen ? `: ${v.seen}` : ''})`);
  return out;
}

const CLOSER: Record<string, Plan['beats'][number]['shot']> = {wide: 'medium', medium: 'close', dutch: 'close', low: 'close', overhead: 'close', close: 'macro', section: 'close', macro: 'macro'};
/** a real alternative for each failing beat: round 0 = the named kit prop as focus when the plan has it, else one shot closer; round 1 = the
 *  opposite side; a blurred frame steps back instead (a macro's depth of field is millimetres) */
export function healPlan(plan: Plan, bad: Verdict[], lines: {see?: string}[], round: number): Plan {
  const kit = plan.world ? WORLDS[plan.world].kit as readonly string[] : [];
  return {...plan, beats: plan.beats.map(b => {
    const v = bad.find(x => x.beat === b.i);
    if (!v) return b;
    if (v.why === 'blurred') return {...b, shot: b.shot === 'macro' ? 'close' : 'medium', camera: 'pull'};
    const named = mustShow(lines[b.i - 1]?.see, kit), p = plan.props.find(q => named.includes(q.kind) && q.id !== b.focus);
    if (round === 0 && p && !named.includes(plan.props.find(q => q.id === b.focus)?.kind ?? '')) return {...b, focus: p.id};
    if (round === 0) return {...b, shot: CLOSER[b.shot], camera: 'push'};
    return {...b, flip: !b.flip, camera: 'orbit'};
  })};
}

/** check, heal and re-compile up to `rounds` times; returns the plan + spec to render (the input when nothing fails or on any error) and the
 *  verdicts of the plan it returns (for blender/vision.json) */
export async function selfHeal(plan: Plan, spec: Spec, lines: Line[], blender: string, o: {rounds?: number; cutSec?: number; log?: (m: string) => void} = {}): Promise<{plan: Plan; spec: Spec; verdicts: Verdict[]}> {
  let cur = {plan, spec}, best = {...cur, verdicts: [] as Verdict[]}, bestFails = Infinity;
  for (let round = 0; round <= (o.rounds ?? 2); round++) { // the last pass only checks the last heal: never worse - the fewest failures wins
    try {
      const p0 = cur.plan, vs = (await checkBeats(cur.spec, blender, k => askAbout(p0, lines[k]), o.log)).map(v => ({...v, round}));
      const bad = vs.filter(v => !v.ok);
      if (bad.length >= bestFails) { o.log?.(`vision: the re-shoot did not help (${bad.length} failing), keeping the better plan`); break; }
      best = {...cur, verdicts: vs}; bestFails = bad.length;
      if (!bad.length || round === (o.rounds ?? 2)) break;
      const p = repairPlan(healPlan(cur.plan, bad, lines, round), lines);
      cur = {plan: p, spec: compilePlan(p, lines, MATERIALS, {cutSec: o.cutSec})};
      o.log?.(`vision: round ${round + 1} re-shot beats ${bad.map(v => v.beat).join(', ')}`);
    } catch (e) { o.log?.(`vision check skipped: ${(e as Error).message}`); break; }
  }
  return bestFails === Infinity ? {plan, spec, verdicts: []} : best;
}
