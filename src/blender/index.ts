// Episode -> 3D clips: plan the scene from the narration with the local LLM, compile a build.py spec, render one continuous
// Blender video (scripts/blender/build.py), cut it into one clip per beat and record each clip in stock.json (provider "blender")
// so the existing full-bleed stock path plays it. docs/BLENDER.md has the integration steps for Episode.tsx / stockForEpisode.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {reachable, remoteConfig, renderRemote} from './remote.js';
import {chat as llmChat, STAGE_MODELS} from '../llm/llm.js';
import {extractJson} from '../llm/json.js';
import {MATERIALS, Spec, cameraGrammar} from './spec.js';
import {Plan, compilePlan, lintPlan, planPrompt, repairPlan, worldFor} from './plan.js';
import {catalog} from './assets.js';
import {selfHeal} from './vision.js';

/** Episode.style (src/schema.ts StyleProfile): the 3D path runs for format "3d"; shape picks the scene style, cutSec 0 = one gliding camera. */
export function episodeStyle(epDir: string): {format?: string; shape?: string; cutSec?: number} {
  try { return JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8')).style ?? {}; } catch { return {}; }
}
export const wants3d = (epDir: string) => episodeStyle(epDir).format === '3d';

const ROOT = new URL('../../', import.meta.url).pathname;
export const BUILD_PY = `${ROOT}scripts/blender/build.py`;
export const CACHE_DIR = `${ROOT}assets/stock-cache/`;
export const blenderBin = (env = process.env) => env.BLENDER_BIN || ['/Applications/Blender.app/Contents/MacOS/Blender', '/opt/homebrew/bin/blender'].find(p => fs.existsSync(p)) || 'blender';

/** see: the visible action the shot must show (lines.json, hand-written scripts) - the planner stages it */
export type Beat = {start: number; end: number; text: string; see?: string};
type Chat = (o: {system: string; messages: {role: 'user' | 'assistant'; content: string}[]; json: boolean; model?: string; env?: NodeJS.ProcessEnv}) => Promise<string>;
/** the planner's env: never the local 7B (s3-spices: 9 box-only beats for 11 lines); BLENDER_PLAN_LOCAL=1 allows it on purpose */
export function planEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const p = env.LLM_PROVIDER?.trim().toLowerCase();
  if (env.BLENDER_PLAN_LOCAL === '1') return env;
  if (!p || p === 'ollama') throw new Error('3D planning needs a cloud LLM (LLM_PROVIDER=groq or cerebras in .env); the local model plans boxes. BLENDER_PLAN_LOCAL=1 forces it.');
  return {...env, LLM_NO_LOCAL: '1'};
}

/** Beat timing: the director timeline build/decisions.json (beat i = [startSec, startSec + durSec], what the video plays), else raw TTS
 *  build/timings.json (each beat runs to the next one's start, so the clips tile the voice track), else ~2.9 words/s. */
export function episodeBeats(epDir: string): Beat[] {
  let see: string[] = [];
  try { see = (JSON.parse(fs.readFileSync(path.join(epDir, 'lines.json'), 'utf8')).lines as {see?: string}[]).map(l => l.see ?? ''); } catch { /* no hand-written lines */ }
  return timedBeats(epDir).map((b, i) => see[i] ? {...b, see: see[i]} : b);
}

function timedBeats(epDir: string): Beat[] {
  const ep = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8')) as {scenes: {narration?: string}[]};
  const lines = ep.scenes.map(s => String(s.narration ?? '').trim());
  try {
    const d = JSON.parse(fs.readFileSync(path.join(epDir, 'build', 'decisions.json'), 'utf8')) as {scenes: {startSec: number; durSec: number}[]};
    if (d.scenes.length === lines.length) return lines.map((text, i) => ({text, start: d.scenes[i].startSec, end: d.scenes[i].startSec + d.scenes[i].durSec}));
  } catch { /* not directed yet */ }
  try {
    const t = JSON.parse(fs.readFileSync(path.join(epDir, 'build', 'timings.json'), 'utf8')) as {total: number; scenes: {start: number; end: number}[]};
    if (t.scenes.length === lines.length) return lines.map((text, i) => ({text, start: i === 0 ? 0 : t.scenes[i].start, end: i < lines.length - 1 ? t.scenes[i + 1].start : Math.max(t.total, t.scenes[i].end)}));
  } catch { /* not voiced yet */ }
  let at = 0;
  return lines.map(text => { const d = Math.max(1.3, text.split(/\s+/).filter(Boolean).length / 2.9 + 0.15); const b = {text, start: at, end: at + d}; at += d; return b; });
}

/** Ask the LLM for a plan (one retry with the validation error), then compile it. Throws when both answers are unusable. */
export async function planSpec(beats: Beat[], o: {chat?: Chat; assets?: string[]; shape?: string; cutSec?: number} = {}): Promise<{plan: Plan; spec: Spec}> {
  const assets = o.assets ?? catalog().filter(a => a.kind !== 'hdri').map(a => a.name);
  const fixed = worldFor(beats); // deterministic first: the script's words pick the world, the LLM fills it
  const env = o.chat ? undefined : planEnv(), ask = o.chat ?? (llmChat as Chat), system = planPrompt(MATERIALS, assets, o.shape, fixed?.strong ? fixed.world : undefined);
  const user = beats.map((b, i) => `${i + 1}. ${b.text}${b.see ? `\n   MUST SHOW: ${b.see}` : ''}`).join('\n');
  let err = '', last = '', best: {plan: Plan; spec: Spec} | undefined;
  const first = `${user}\n\nAnswer exactly ${beats.length} beats, one per numbered line, in order.`;
  for (let k = 0; k < 3 && !(best && !err); k++) {
    // a retry sees its own last answer and fixes it (s3-parfume 12-01: three fresh answers each dropped lines 9-11)
    const messages = err && last ? [{role: 'user' as const, content: first}, {role: 'assistant' as const, content: last}, {role: 'user' as const, content: `That answer is invalid: ${err}. Fix exactly these problems, keep the beats that are fine, and answer the full plan again as valid JSON with all ${beats.length} beats.`}] : [{role: 'user' as const, content: first}];
    const txt = last = await ask({system, json: true, model: STAGE_MODELS.draft, ...(env ? {env} : {}), messages});
    try {
      const plan = repairPlan(Plan.parse(extractJson(txt)), beats);
      best = {plan, spec: compilePlan(plan, beats, MATERIALS, {cutSec: o.cutSec})};
      err = [...lintPlan(plan, beats, assets), ...cameraGrammar(best.spec).errors].join('; ').slice(0, 600); // an unknown model is an error, not a silent swap
    } catch (e) { err = (e as Error).message.slice(0, 300); }
  }
  if (best && !err) return best;
  throw new Error(`3D plan failed the lint gate after 3 answers (a plan with lint errors is never rendered): ${err}`);
}

/** Render a spec to <out>.mp4 with Blender (resumable: frames already rendered are kept). */
export function renderSpec(specFile: string, out: string, o: {preview?: boolean; env?: NodeJS.ProcessEnv} = {}): void {
  const remote = remoteConfig(o.env); // BLENDER_REMOTE: render on the PC (src/blender/remote.ts), local when it is unreachable
  if (remote) { if (reachable(remote)) return renderRemote(remote, specFile, out, {preview: o.preview}); console.warn(`remote ${remote.host} unreachable; rendering locally`); }
  const r = spawnSync(blenderBin(o.env), ['-b', '-P', BUILD_PY, '--', specFile, out, ...(o.preview ? ['--preview'] : [])], {stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28});
  if (r.status !== 0 || !fs.existsSync(out)) throw new Error(`Blender failed (${r.status}): ${String(r.stderr ?? r.stdout).slice(-600)}`);
}

export type StockRecord = {scene: number; query: string; file: string; provider: string; pageUrl: string; author: string; license: string; title: string; kind: string; score?: number};
/** One clip per beat, cut from the continuous render (frame-exact re-encode) into episodes/<id>/blender/beat-NN.mp4 and the stock cache. */
export function cutClips(video: string, beats: Beat[], epDir: string, id: string, cacheDir = CACHE_DIR): StockRecord[] {
  const dir = path.join(epDir, 'blender'); fs.mkdirSync(dir, {recursive: true}); fs.mkdirSync(cacheDir, {recursive: true});
  return beats.map((b, i) => {
    const name = `beat-${String(i + 1).padStart(2, '0')}.mp4`, clip = path.join(dir, name);
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', b.start.toFixed(3), '-i', video, '-t', (b.end - b.start).toFixed(3), '-an', '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', clip]);
    if (r.status !== 0) throw new Error(`ffmpeg cut of beat ${i + 1} failed: ${String(r.stderr).slice(-300)}`);
    const cached = `blender-${id}-${String(i + 1).padStart(2, '0')}.mp4`;
    fs.copyFileSync(clip, path.join(cacheDir, cached));
    return {scene: i, query: `3d:${b.text.slice(0, 60)}`, file: `stock-cache/${cached}`, provider: 'blender', pageUrl: '', author: 'own 3D render', license: 'own work', title: '', kind: 'video', score: 10};
  });
}

/** Merge blender records into episodes/<id>/stock.json: they replace any stock record for the same scene, other scenes keep theirs. */
/** credit lines for the non-CC0 models a spec loads (CC-BY Objaverse / Sketchfab models from fetch.ts): they go into stock.json credits -> description */
export function modelCredits(spec: Pick<Spec, 'objects'>, cat = catalog()): string[] {
  const used = new Set(spec.objects.filter(o => o.part === 'asset' && o.asset).map(o => o.asset!));
  return cat.filter(a => used.has(a.name) && a.license !== 'CC0').map(a => `3D model "${a.name.replace(/_/g, ' ')}" by ${a.author} (${a.license}) ${a.page ?? ''}`.trim());
}

export function writeStock(epDir: string, recs: StockRecord[], extraCredits: string[] = []): void {
  const f = path.join(epDir, 'stock.json');
  let prev: {items: StockRecord[]} = {items: []};
  try { prev = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* none yet */ }
  const scenes = new Set(recs.map(r => r.scene));
  const items = [...prev.items.filter(x => !scenes.has(x.scene)), ...recs].sort((a, b) => a.scene - b.scene);
  // credits: own renders need none
  const credits = [...new Set([...items.filter(i => i.provider !== 'blender').map(i => `${i.title ? `"${i.title.slice(0, 60)}" ` : ''}by ${i.author} (${i.license}) ${i.pageUrl}`), ...extraCredits])];
  fs.writeFileSync(f, JSON.stringify({items, credits}, null, 2));
}

/** The whole path for one episode. Writes blender/plan.json + spec.json (reused when present: edit spec.json and re-run to re-render). */
export async function blenderEpisode(epDir: string, o: {preview?: boolean; chat?: Chat; log?: (m: string) => void; replan?: boolean; force?: boolean} = {}): Promise<StockRecord[]> {
  const log = o.log ?? (() => {}), id = path.basename(path.resolve(epDir)), dir = path.join(epDir, 'blender');
  fs.mkdirSync(dir, {recursive: true});
  const beats = episodeBeats(epDir), specFile = path.join(dir, 'spec.json');
  if (o.replan || !fs.existsSync(specFile)) {
    log(`planning ${beats.length} beats with ${o.chat ? 'the injected chat' : `${process.env.LLM_PROVIDER || 'ollama'} (${STAGE_MODELS.draft}, no local fallback)`}`);
    const st = episodeStyle(epDir);
    let {plan, spec} = await planSpec(beats, {chat: o.chat, shape: st.shape, cutSec: st.cutSec});
    // self-heal before the full render: preview stills, exposure + free vision check, failing beats re-shot (BLENDER_VISION=0 turns it off)
    if (!o.chat && process.env.BLENDER_VISION !== '0') {
      const h = await selfHeal(plan, spec, beats, blenderBin(), {cutSec: st.cutSec, log});
      ({plan, spec} = h);
      fs.writeFileSync(path.join(dir, 'vision.json'), JSON.stringify({at: new Date().toISOString(), verdicts: h.verdicts}, null, 2)); // per-beat verdicts for the Studio
    }
    fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan, null, 2));
    fs.writeFileSync(specFile, JSON.stringify(spec, null, 2));
  } else { // a kept spec follows the current voice timing (re-voiced episode)
    // gate: a kept plan must pass today's lint (cg-flight re-rendered a stale 16-set plan); --force renders it anyway
    const planFile = path.join(dir, 'plan.json');
    const lint = fs.existsSync(planFile) ? lintPlan(repairPlan(Plan.parse(JSON.parse(fs.readFileSync(planFile, 'utf8'))), beats), beats, catalog().map(a => a.name)) : ['plan.json is missing next to spec.json']; // the planner gate lints the repaired plan too
    if (lint.length && !o.force) throw new Error(`kept plan fails the lint gate (re-plan with --replan, or --force): ${lint.slice(0, 8).join('; ')}`);
    const s = Spec.parse(JSON.parse(fs.readFileSync(specFile, 'utf8')));
    if (s.beats.length === beats.length) { s.beats.forEach((b, i) => { b.start = beats[i].start; b.end = beats[i].end; }); fs.writeFileSync(specFile, JSON.stringify(s, null, 2)); }
  }
  const video = path.join(epDir, 'build', `blender-${o.preview ? 'preview' : 'final'}.mp4`);
  fs.mkdirSync(path.dirname(video), {recursive: true});
  log(`rendering ${video} (Blender, ${(beats.at(-1)!.end).toFixed(1)} s)`);
  renderSpec(specFile, video, {preview: o.preview});
  const recs = cutClips(video, beats, epDir, id);
  writeStock(epDir, recs, modelCredits(Spec.parse(JSON.parse(fs.readFileSync(specFile, 'utf8')))));
  log(`${recs.length} clips -> ${dir}, stock.json updated`);
  return recs;
}
