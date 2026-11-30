// Engine v2 gate checks (docs/ENGINE.md): each returns the problems that stop the next stage ([] = gate ok) plus the files it read
// (their hash makes the gate stale when one changes). Read-only: nothing here renders, voices or calls an LLM.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {Plan, lintPlan} from '../blender/plan.js';
import {Episode} from '../schema.js';
import {numeralize} from '../pipeline/speech.js';
import {scriptHash, sentenceBlock} from '../draft/meaning.js';
import {slopHits} from '../draft/critic.js';
import {truthGates} from '../draft/truth.js';

/** warnings: shown with the gate, never block it (qa: below the channel median, src/engine/ledger.ts) */
export type Check = {problems: string[]; inputs: string[]; warnings?: string[]};
const ROOT = new URL('../../', import.meta.url).pathname;
const readJson = <T>(f: string): T | undefined => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T; } catch { return undefined; } };

/** A clip whose picture is flat (luma 10-90 % spread below this) is blank or a text card; one whose sampled frames barely differ is a still. */
export const VISUAL_LIMITS = {flatSpread: 12, flatShare: 0.5, stillDiff: 0.15, stillSec: 1.5, stillShare: 0.8, coverSlack: 0.1, fps: 6};

export type ClipStats = {dur: number; flat: number; stillRun: number};
/** Pure: ffmpeg `signalstats,metadata=print` output -> share of flat frames and the longest run (s) of frames that barely change. */
export function parseStats(log: string, fps = VISUAL_LIMITS.fps): {flat: number; stillRun: number} {
  const frames: Record<string, number>[] = [];
  for (const l of log.split('\n')) {
    if (l.startsWith('frame:')) frames.push({});
    const m = l.match(/lavfi\.signalstats\.(YLOW|YHIGH|YDIF)=([\d.]+)/);
    if (m && frames.length) frames.at(-1)![m[1]] = +m[2];
  }
  const flat = frames.filter(f => f.YHIGH - f.YLOW < VISUAL_LIMITS.flatSpread).length / Math.max(1, frames.length);
  let run = 0, best = 0;
  for (const f of frames.slice(1)) { run = f.YDIF < VISUAL_LIMITS.stillDiff ? run + 1 : 0; best = Math.max(best, run); } // frame 0 has no previous frame
  return {flat, stillRun: best / fps};
}

export function clipStats(file: string): ClipStats {
  const dur = +String(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).stdout).trim() || 0;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-an', '-vf', `fps=${VISUAL_LIMITS.fps},scale=96:-2,signalstats,metadata=print:file=-`, '-f', 'null', '-'], {maxBuffer: 1 << 26});
  return {dur, ...parseStats(String(r.stdout))};
}

/** Problems of one beat clip: missing, shorter than its beat (exact tracks), blank/flat, frozen. */
export function clipProblems(beat: number, file: string | undefined, dur: number, o: {exact: boolean; stats?: (f: string) => ClipStats}): string[] {
  if (!file || !fs.existsSync(file)) return [`beat ${beat}: clip missing${file ? ` (${path.basename(file)})` : ''}`];
  const s = (o.stats ?? clipStats)(file), L = VISUAL_LIMITS, out: string[] = [];
  if (o.exact && s.dur < dur - L.coverSlack) out.push(`beat ${beat}: clip ${s.dur.toFixed(2)} s does not cover the beat (${dur.toFixed(2)} s)`);
  if (s.flat > L.flatShare) out.push(`beat ${beat}: blank/flat picture in ${Math.round(s.flat * 100)} % of frames`);
  else if (s.stillRun >=Math.min(L.stillSec, L.stillShare * s.dur)) out.push(`beat ${beat}: frozen still for ${s.stillRun.toFixed(1)} s`);
  return out;
}

type Ep = {scenes: {narration?: string; stock?: unknown}[]; style?: {format?: string}};
/** Beat lengths the video plays: build/decisions.json (director), else build/timings.json. */
function beatDurs(epDir: string, n: number): number[] | null {
  const d = readJson<{scenes: {durSec: number}[]}>(path.join(epDir, 'build', 'decisions.json'));
  if (d?.scenes.length === n) return d.scenes.map(s => s.durSec);
  const t = readJson<{total: number; scenes: {start: number; end: number}[]}>(path.join(epDir, 'build', 'timings.json'));
  if (t?.scenes.length === n) return t.scenes.map((s, i) => (i < n - 1 ? t.scenes[i + 1].start : Math.max(t.total, s.end)) - (i ? s.start : 0));
  return null;
}

/** Visuals gate: the clips the renderer plays (stock.json) exist for every beat that needs one, cover it, are not blank or frozen;
 *  3d also needs a plan.json that passes today's lintPlan (one world, hero, variety). Track rules: 3d/commentary every beat, exact length;
 *  stock only the beats asking for stock, any length (the renderer cuts sub-shots). */
export function visualsCheck(epDir: string, o: {track: string; assetsDir?: string; stats?: (f: string) => ClipStats}): Check {
  const epFile = path.join(epDir, 'episode.json'), stockFile = path.join(epDir, 'stock.json'), assets = o.assetsDir ?? path.join(ROOT, 'assets');
  const inputs = [epFile, stockFile, path.join(epDir, 'build', 'decisions.json'), path.join(epDir, 'build', 'timings.json')];
  const ep = readJson<Ep>(epFile);
  if (!ep?.scenes?.length) return {problems: ['episode.json missing or has no scenes'], inputs};
  const n = ep.scenes.length, durs = beatDurs(epDir, n), problems: string[] = [];
  if (!durs) problems.push('no beat timing (build/decisions.json or timings.json with one entry per scene): run the voice stage');
  const items = readJson<{items: {scene: number; file: string; kind?: string}[]}>(stockFile)?.items ?? [];
  const all = o.track !== 'stock';
  for (let i = 0; i < n; i++) {
    if (!all && !ep.scenes[i].stock) continue;
    const it = items.find(x => x.scene === i), file = it && path.join(assets, it.file);
    if (file) inputs.push(file);
    if (it && it.kind && it.kind !== 'video') { if (!fs.existsSync(file!)) problems.push(`beat ${i + 1}: image missing (${it.file})`); continue; }
    problems.push(...clipProblems(i + 1, file, durs?.[i] ?? 0, {exact: all && !!durs, stats: o.stats}));
  }
  if (o.track === '3d') {
    const planFile = path.join(epDir, 'blender', 'plan.json'), linesFile = path.join(epDir, 'lines.json');
    inputs.push(planFile, linesFile);
    const raw = readJson<unknown>(planFile), see = readJson<{lines: {see?: string}[]}>(linesFile)?.lines ?? [];
    if (!raw) problems.push('blender/plan.json missing');
    else {
      const p = Plan.safeParse(raw);
      if (!p.success) problems.push(`blender/plan.json invalid: ${p.error.issues.slice(0, 3).map(x => `${x.path.join('.')}: ${x.message}`).join('; ')}`);
      else problems.push(...lintPlan(p.data, ep.scenes.map((s, i) => ({text: s.narration ?? '', see: see[i]?.see}))).map(e => `plan: ${e}`));
    }
  }
  return {problems, inputs};
}

/** Narration as every later step sees it (loadEpisode numeralizes), so the one-sentence hash matches the one QA and render use. */
function narration(epDir: string): {ep: Episode; lines: string[]} | null {
  const raw = readJson<unknown>(path.join(epDir, 'episode.json')), p = raw ? Episode.safeParse(raw) : undefined;
  if (!p?.success || !p.data.scenes.length) return null;
  const scenes = p.data.scenes.map(s => ({...s, narration: numeralize(s.narration)})) as Episode['scenes'];
  return {ep: {...p.data, scenes}, lines: scenes.map(s => s.narration)};
}

/** The stored one-sentence verdict is for the current script (sentence.json is keyed by script hash, not by file time). */
export function verdictFresh(epDir: string): boolean {
  const n = narration(epDir), v = readJson<{hash?: string}>(path.join(epDir, 'sentence.json'));
  return !!n && v?.hash === scriptHash(n.lines);
}

/** Script gate: a one-sentence verdict for exactly this script that passed, no stock AI phrases, every line with a number has a source,
 *  and the deterministic truth checks (arithmetic between lines, a pronoun with no person) pass. */
export function scriptCheck(epDir: string): Check {
  const sentFile = path.join(epDir, 'sentence.json'), linesFile = path.join(epDir, 'lines.json');
  const inputs = [path.join(epDir, 'episode.json'), sentFile, linesFile];
  const n = narration(epDir);
  if (!n) return {problems: ['episode.json missing, invalid or without scenes'], inputs};
  const problems: string[] = [], v = readJson<{ok?: boolean; hash?: string; why?: string}>(sentFile), comedy = n.ep.style?.shape === 'backfire_chain';
  if (!v && comedy) { /* the one-sentence judge is written for explainers; a backfire chain is checked only when a verdict exists */ }
  else if (!v) problems.push('no one-sentence verdict (sentence.json): run scripts/qa/meaning.ts <id> --sentence-only with an LLM');
  else if (v.hash !== scriptHash(n.lines)) problems.push('one-sentence verdict is for an older script: run scripts/qa/meaning.ts <id> --sentence-only');
  else { const why = sentenceBlock(v, n.lines); if (why) problems.push(why); }
  n.lines.forEach((l, i) => { for (const h of slopHits(l)) problems.push(`line ${i + 1}: stock phrase "${h}"`); });
  // a line's source: lines.json "source" (3d), or the source video's "quote" it paraphrases (commentary); comedy (backfire) is fiction, its numbers are no claims
  const src = readJson<{lines?: {source?: string; quote?: string}[]}>(linesFile)?.lines;
  if (!comedy) n.lines.forEach((l, i) => {
    if (/\d(?![\dA-Za-z])/.test(l) && !(src ? (src[i]?.source || src[i]?.quote)?.trim() : n.ep.sources.length)) problems.push(`line ${i + 1}: number with no source (${src ? 'lines.json "source" or "quote"' : 'episode.json "sources"'})`);
  });
  const said = n.lines.flatMap(l => (l.match(/\d[\d,.]*/g) ?? []).map(x => Number(x.replace(/,/g, ''))));
  problems.push(...truthGates(n.ep, said).dropped.map(d => `truth: ${d}`));
  return {problems, inputs};
}

/** Voice gate (tts + direct): timings for every scene with words in each, the director timeline for the same scenes, total 20-60 s. */
export function voiceCheck(epDir: string, o: {minSec?: number; maxSec?: number} = {}): Check {
  const tFile = path.join(epDir, 'build', 'timings.json'), dFile = path.join(epDir, 'build', 'decisions.json');
  const inputs = [path.join(epDir, 'episode.json'), tFile, dFile], n = narration(epDir)?.lines.length ?? 0, problems: string[] = [];
  const t = readJson<{total: number; scenes: {words?: unknown[]}[]}>(tFile), d = readJson<{scenes: unknown[]}>(dFile);
  const [lo, hi] = [o.minSec ?? 20, o.maxSec ?? 60];
  if (!n) problems.push('episode.json missing or without scenes');
  if (!t) problems.push('build/timings.json missing: run tts');
  else {
    if (t.scenes.length !== n) problems.push(`timings has ${t.scenes.length} scenes, episode ${n}: re-run tts`);
    t.scenes.forEach((s, i) => { if (!s.words?.length) problems.push(`scene ${i + 1} is not voiced (no words)`); });
    if (!(t.total >= lo && t.total <= hi)) problems.push(`voice is ${Number(t.total).toFixed(1)} s, must be ${lo}-${hi} s`);
  }
  if (!d) problems.push('build/decisions.json missing: run direct --final');
  else if (d.scenes.length !== n) problems.push(`decisions has ${d.scenes.length} scenes, episode ${n}: re-run direct`);
  return {problems, inputs};
}

const mtime = (f: string) => fs.statSync(f, {throwIfNoEntry: false})?.mtimeMs;
export const finalFile = (epDir: string) => path.join(epDir, 'build', `${path.basename(path.resolve(epDir))}-final.mp4`);

/** Assemble gate: the final render exists and is newer than the timeline and the clips list it was made from. */
export function assembleCheck(epDir: string): Check {
  const fin = finalFile(epDir), inputs = [fin, path.join(epDir, 'build', 'decisions.json'), path.join(epDir, 'stock.json')];
  const t = mtime(fin);
  if (t === undefined) return {problems: [`${path.basename(fin)} missing: run render --final`], inputs};
  const older = inputs.slice(1).filter(f => (mtime(f) ?? 0) > t).map(f => path.basename(f));
  return {problems: older.length ? [`final render is older than ${older.join(', ')}: re-render`] : [], inputs};
}

/** QA gate: build/qa.json from scripts/qa/qa.ts, measured on this final render after it was made, with every check passing. */
export function qaCheck(epDir: string): Check {
  const fin = finalFile(epDir), qf = path.join(epDir, 'build', 'qa.json'), inputs = [fin, qf];
  const r = readJson<{ok: boolean; file?: string; checks: {name: string; ok: boolean; value: string}[]}>(qf);
  if (!r) return {problems: ['build/qa.json missing: run npm run qa'], inputs};
  if (r.file && path.resolve(r.file) !== path.resolve(fin)) return {problems: [`qa measured ${path.basename(r.file)}, not the final render`], inputs};
  if ((mtime(qf) ?? 0) < (mtime(fin) ?? Infinity)) return {problems: ['qa.json is older than the final render: run npm run qa'], inputs};
  return {problems: r.checks.filter(c => !c.ok).map(c => `${c.name}: ${c.value}`), inputs};
}
