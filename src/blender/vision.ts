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
import {DETAIL, WORLDS, compilePlan, mustShow, repairPlan, verbAction, type Plan} from './plan.js';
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

/** thing = what must be on screen ('' = not asked); line = the narration whose action must visibly happen between the start and end frame
 *  ('' = one frame, no change asked) - the QA mute test describes the clips the same way ("coins slightly shift" = the verb never happened) */
// two separate images, START then END: side by side in one picture the model read them as two objects ("two scales, one balanced one
// tipped" -> changes: false, c9/heal.log)
export const QUESTION = (thing: string, line = '') => `${line ? 'Image 1 and image 2 are the START and the END of the SAME camera shot of a 3D explainer Short (the same scene a few seconds apart, not two different objects).' : 'One frame of a 3D explainer Short.'}${thing ? ` Does ${line ? 'the end image' : 'the picture'} clearly show ${thing}, readable (sharp enough, not black, not blown out) and not a different object?` : ''}${line ? ` The narration says: "${line}". Compare the two images: did an object change from image 1 to image 2 (moved, tipped, grew, appeared, changed shape or state) - not only the camera angle?` : ''} Ignore text.
Reply JSON only: {${thing ? '"shows": true|false, ' : ''}${line ? '"changes": true|false, ' : ''}"seen": "${line ? 'what changes from image 1 to image 2' : 'what the picture shows'} in 8 words"}`;
type Answer = {shows: boolean; changes: boolean; seen: string};
const answer = (j: any): Answer => ({shows: j.shows !== false, changes: j.changes !== false, seen: String(j.seen ?? '').slice(0, 80)});
const b64 = (f: string) => fs.readFileSync(f).toString('base64');
async function askGroq(jpgs: string[], q: string): Promise<Answer> {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {method: 'POST', signal: AbortSignal.timeout(60000),
    headers: {Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({model: process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct', temperature: 0.1, response_format: {type: 'json_object'},
      messages: [{role: 'user', content: [{type: 'text', text: q}, ...jpgs.map(j => ({type: 'image_url', image_url: {url: `data:image/jpeg;base64,${b64(j)}`}}))]}]})});
  if (!r.ok) throw new Error(`Groq vision HTTP ${r.status}`);
  return answer(JSON.parse(((await r.json()) as any).choices?.[0]?.message?.content ?? '{}'));
}
async function askOllama(jpgs: string[], q: string, model: string): Promise<Answer> {
  const host = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const r = await withOllamaLock('blender-vision', () => fetch(`${host}/api/chat`, {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(180000),
    body: JSON.stringify({model, stream: false, keep_alive: '30s', format: 'json', think: false, options: {temperature: 0.1}, messages: [{role: 'user', content: q, images: jpgs.map(b64)}]})}));
  if (!r.ok) throw new Error(`Ollama vision HTTP ${r.status}`);
  return answer(JSON.parse(((await r.json()) as any).message?.content ?? '{}'));
}
/** the vision verdict for one frame, or for the start + end frames of a shot when line is given; undefined = no free vision model / an error (never a failure) */
export async function askVision(jpgs: string | string[], thing: string, line = ''): Promise<Answer | undefined> {
  const q = QUESTION(thing, line), js = typeof jpgs === 'string' ? [jpgs] : jpgs;
  try { if (process.env.GROQ_API_KEY) return await askGroq(js, q); } catch { /* fall through to the local model */ }
  try { const m = await resolveVlm(); if (m) return await askOllama(js, q, m); } catch { /* no verdict */ }
  return undefined;
}

/** beat fractions the check looks at: the mute test samples 15 / 50 / 85 %; the change must already show at 15 % and be done by 85 % */
export const AT_FRAC = [0.15, 0.85] as const;
/** render preview stills of a spec with Blender into dir at fractions `at` of every beat; returns the PNGs per beat (undefined where one failed) */
export function beatStills(spec: Spec, blender: string, dir: string, at: readonly number[] = AT_FRAC): (string | undefined)[][] {
  const f = path.join(dir, 'spec.json'), out = path.join(dir, 'out.mp4'), ts = spec.beats.map(b => at.map(u => +(b.start + (b.end - b.start) * u).toFixed(1)));
  fs.writeFileSync(f, JSON.stringify(spec));
  spawnSync(blender, ['-b', '-P', new URL('../../scripts/blender/build.py', import.meta.url).pathname, '--', f, out, '--preview', '--still', [...new Set(ts.flat())].join(',')], {encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000});
  return ts.map(row => row.map(t => { const p = `${out}-${t.toFixed(1).padStart(5, '0')}.png`; return fs.existsSync(p) ? p : undefined; }));
}

/** exposure + vision verdict per beat of a compiled spec, on its start (15 %) and end (85 %) frames side by side; ask(k) = what must be on screen
 *  in beat k ('' = nothing the engine builds), change(k) = the line whose action must visibly happen ('' = none). The stills are deleted. */
export async function checkBeats(spec: Spec, blender: string, ask: (k: number) => string, log: (m: string) => void = () => {}, change: (k: number) => string = () => ''): Promise<Verdict[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-vis-')), out: Verdict[] = [];
  try {
    for (const [k, row] of beatStills(spec, blender, dir).entries()) {
      const asked = ask(k), line = change(k), pngs = row.filter((p): p is string => !!p);
      if (pngs.length < row.length) { out.push({beat: k + 1, ok: true, why: 'no still', asked}); continue; }
      const fault = pngs.map(p => { const l = luma(p); return l ? exposureFault(l) : ''; }).find(Boolean);
      if (fault) { out.push({beat: k + 1, ok: false, why: fault, asked}); continue; }
      if (!asked && !line) { out.push({beat: k + 1, ok: true, why: 'exposure ok; nothing the engine builds to ask about', asked}); continue; }
      const use = line ? pngs : pngs.slice(-1); // a change: start + end as two images; else the end frame alone
      const jpgs = use.map((p, j) => { const f = path.join(dir, `beat-${k + 1}-${j}.jpg`); spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', p, '-vf', 'scale=360:-1', '-q:v', '4', f]); return f; });
      const v = jpgs.every(f => fs.existsSync(f)) ? await askVision(jpgs, asked, line) : undefined;
      const why = !v ? 'no vision verdict' : !v.shows ? (/\bblur/i.test(v.seen) ? 'blurred' : 'does not show it') : line && !v.changes ? 'no visible change' : 'shows it';
      out.push({beat: k + 1, ok: !v || why === 'shows it', why, asked: [asked, line && `change: ${line}`].filter(Boolean).join('; '), ...(v ? {seen: v.seen} : {})});
    }
  } finally { fs.rmSync(dir, {recursive: true, force: true}); } // stills never pile up (disk)
  for (const v of out.filter(x => !x.ok)) log(`vision: beat ${v.beat} fails (${v.why}${v.seen ? `: ${v.seen}` : ''})`);
  return out;
}

/** the line whose action must visibly happen in beat k (its text), '' = none: a hook question, a deliberately still line, or a line with no
 *  verb and no planned action */
export function changeLine(plan: Plan, k: number, l?: Line): string {
  const b = plan.beats.find(x => x.i === k + 1), text = l?.text?.trim() ?? '';
  // a negated line ("No more cracks, even after thousands of flights") is right to show nothing happening
  if (!b || !text || /\?\s*$/.test(text) || b.action === 'still' || /^(no|never|nothing|none)\b|\bno (more|longer)\b/i.test(text)) return '';
  return verbAction(`${text} ${l?.see ?? ''}`) || (b.action !== 'none' || b.hero) ? text : '';
}
/** each kind's most readable change of state (vision heal for a line with no verb whose shot showed nothing happen) */
export const KIND_CHANGE: Record<string, Plan['beats'][number]['action']> = {
  coins: 'grow', chart: 'grow', piggy_bank: 'drop', beaker: 'drip', perfume: 'evaporate', engine: 'spin', earth: 'spin', moon: 'orbit', balance: 'tilt',
  door: 'open', spring: 'squash', nut: 'unscrew', screw: 'unscrew', bolt: 'unscrew', nail: 'slide_out', sheet: 'crack', panel: 'crack', beam: 'crack',
  building: 'shake', barrel: 'roll', tyre: 'roll', gauge: 'needle', jar: 'lift', sack: 'tilt', map: 'grow', coin: 'spin', candle: 'glow', fire: 'swell',
};
const CLOSER: Record<string, Plan['beats'][number]['shot']> = {wide: 'medium', medium: 'close', dutch: 'close', low: 'close', overhead: 'close', close: 'macro', section: 'close', macro: 'macro'};
/** a real alternative for each failing beat: round 0 = the named kit prop as focus when the plan has it, else one shot closer; round 1 = the
 *  opposite side; a blurred frame steps back instead (a macro's depth of field is millimetres); no visible change = round 0 the narration
 *  verb's action when the plan has another one, else one shot closer (the change bigger on screen) */
export function healPlan(plan: Plan, bad: Verdict[], lines: {text?: string; see?: string}[], round: number): Plan {
  const kit = plan.world ? WORLDS[plan.world].kit as readonly string[] : [];
  return {...plan, beats: plan.beats.map(b => {
    const v = bad.find(x => x.beat === b.i);
    if (!v) return b;
    if (v.why === 'blurred') return {...b, shot: b.shot === 'macro' ? 'close' : 'medium', camera: 'pull'};
    const verb = verbAction(`${lines[b.i - 1]?.text ?? ''} ${lines[b.i - 1]?.see ?? ''}`);
    if (v.why === 'no visible change' && round === 0 && b.focus !== 'hero' && verb && verb !== b.action) return {...b, action: verb};
    // no verb to go by: the focus's own natural change (a stack grows, a door opens, a spring squashes) beats a camera move on a still thing
    const own = KIND_CHANGE[plan.props.find(q => q.id === b.focus)?.kind ?? ''];
    if (v.why === 'no visible change' && round === 0 && b.focus !== 'hero' && !verb && own && own !== b.action) return {...b, action: own};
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
      const p0 = cur.plan, vs = (await checkBeats(cur.spec, blender, k => askAbout(p0, lines[k]), o.log, k => changeLine(p0, k, lines[k]))).map(v => ({...v, round}));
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
