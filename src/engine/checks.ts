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
import {unsourcedNumbers} from '../draft/truthJudge.js';
import {hookHeuristic, SETUP} from '../draft/story.js';
import {spokenWords} from '../draft/lint.js';
import {formatFor} from './formats.js';
import {trackOf} from './tracks.js';
import {MAX_INTERRUPT_GAP, interruptGaps} from '../director/interrupts.js';
import {WEAK_STOP} from '../commentary/shots.js';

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
export function visualsCheck(epDir: string, o: {track: string; assetsDir?: string; mediaDir?: string; stats?: (f: string) => ClipStats}): Check {
  const epFile = path.join(epDir, 'episode.json'), stockFile = path.join(epDir, 'stock.json'), assets = o.assetsDir ?? path.join(ROOT, 'assets');
  const inputs = [epFile, stockFile, path.join(epDir, 'build', 'decisions.json'), path.join(epDir, 'build', 'timings.json')];
  const ep = readJson<Ep>(epFile);
  if (!ep?.scenes?.length) return {problems: ['episode.json missing or has no scenes'], inputs};
  const n = ep.scenes.length, durs = beatDurs(epDir, n), problems: string[] = [];
  if (!durs) problems.push('no beat timing (build/decisions.json or timings.json with one entry per scene): run the voice stage');
  const items = readJson<{items: ({scene: number; file: string; kind?: string} & Parameters<typeof commentaryProblems>[1][number])[]}>(stockFile)?.items ?? [];
  const all = o.track !== 'stock';
  let warnings: string[] = [];
  for (let i = 0; i < n; i++) {
    if (!all && !ep.scenes[i].stock) continue;
    const it = items.find(x => x.scene === i), file = it && path.join(assets, it.file);
    // e2e 12-02 (0/2 stock Shorts): no licensed match for a beat stopped the one-click run, but the renderer re-crops the nearest strong
    // shot there (src/fullbleed/episodePlan.ts) - a picture, not a hole. A record whose file is gone, blank or frozen is still a problem.
    if (!all && !it) { warnings.push(`beat ${i + 1}: no licensed clip matched its query; it re-uses the nearest strong shot`); continue; }
    if (file) inputs.push(file);
    if (it && it.kind && it.kind !== 'video') { if (!fs.existsSync(file!)) problems.push(`beat ${i + 1}: image missing (${it.file})`); continue; }
    problems.push(...clipProblems(i + 1, file, durs?.[i] ?? 0, {exact: all && !!durs, stats: o.stats}));
  }
  if (o.track === 'commentary') {
    const c = commentaryProblems(epDir, items, {mediaDir: o.mediaDir, cutSec: formatFor(ep.style).cutSec});
    problems.push(...c.problems); warnings.push(...c.warnings); inputs.push(...c.inputs);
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
  return {problems, inputs, warnings};
}

/** CC BY / CC0 only (YouTube's CC is CC BY 3.0); SA/NC/ND and anything else is refused. */
const FREE_LICENCE = /\bCC0\b|\bCC[ -]BY\b(?![ -](SA|NC|ND)\b)/i;
type Cut = {start: number; len: number; v?: string; motion?: number; peak?: number};
/** A5 commentary visuals: problems = a shot or a source moment used twice, an average cut slower than 1.5x the format's cutSec,
 *  a beat clip without a CC BY/CC0 licence or credit, a source whose download never passed the licence + third-party check (media/<id>/checked).
 *  Warnings = average cut off cutSec by > 25 %, cuts on a dead moment (motion < half the shot's busiest window), no cut data (cut before A5). */
export function commentaryProblems(epDir: string, items: {scene: number; license?: string; author?: string; pageUrl?: string; cuts?: Cut[]; stop?: number}[], o: {cutSec: number; mediaDir?: string}): Check & {warnings: string[]} {
  const problems: string[] = [], warnings: string[] = [], linesFile = path.join(epDir, 'lines.json'), srcFile = path.join(epDir, 'source.json');
  const lines = readJson<{lines: {shots?: number[]}[]}>(linesFile)?.lines ?? [], seen = new Map<number, number>();
  lines.forEach((l, i) => { for (const n of l.shots ?? []) { if (seen.has(n)) problems.push(`beat ${i + 1}: shot ${n} reused (already in beat ${seen.get(n)! + 1})`); else seen.set(n, i); } });
  for (const it of items) {
    if (!it.license || !FREE_LICENCE.test(it.license)) problems.push(`beat ${it.scene + 1}: licence "${it.license ?? 'none'}" is not CC BY / CC0`);
    if (!it.author || !it.pageUrl) problems.push(`beat ${it.scene + 1}: no credit (author + source URL) for the CC BY attribution`);
  }
  const cuts = items.flatMap(it => (it.cuts ?? []).map(c => ({...c, beat: it.scene + 1})));
  for (const [k, a] of cuts.entries()) for (const b of cuts.slice(k + 1))
    if (a.v === b.v && Math.min(a.start + a.len, b.start + b.len) - Math.max(a.start, b.start) > 0.3) problems.push(`beat ${b.beat}: cut at ${b.start.toFixed(1)} s reuses source footage of beat ${a.beat} (${a.start.toFixed(1)} s)`);
  if (!cuts.length && items.length) warnings.push('stock.json has no cut data (clips cut before the A5 gate): re-run the storyboard stage to check cut length and motion');
  else if (cuts.length) {
    const avg = cuts.reduce((s, c) => s + c.len, 0) / cuts.length, msg = `average cut ${avg.toFixed(2)} s, format cutSec ${o.cutSec} s`;
    if (avg > o.cutSec * 1.5) problems.push(`cuts too slow: ${msg}`);
    else if (Math.abs(avg - o.cutSec) > o.cutSec * 0.25) warnings.push(msg);
    const dead = cuts.filter(c => c.peak && (c.motion ?? 0) < c.peak / 2), blind = cuts.filter(c => c.peak === undefined).length;
    for (const c of dead.slice(0, 5)) warnings.push(`beat ${c.beat}: cut at ${c.start.toFixed(1)} s is off the motion peak (motion ${c.motion} vs ${c.peak})`);
    if (blind) warnings.push(`${blind} cut(s) without a motion profile (shot shorter than its cuts)`);
  }
  // A5.21: the hook beat opens on a weak shot (stop < WEAK_STOP, or below the median beat)
  const hook = items.find(it => it.scene === 0)?.stop, stops = items.map(it => it.stop).filter((s): s is number => s !== undefined).sort((a, b) => a - b), med = stops[Math.floor(stops.length / 2)];
  if (hook !== undefined && (hook < WEAK_STOP || (stops.length >= 3 && hook < med))) warnings.push(`beat 1 (hook) opens on a weak shot: stop ${hook} (weak < ${WEAK_STOP}, median beat ${med}); anchor line 1 to a more striking shot`);
  const srcs = readJson<{videoId: string} | {videoId: string}[]>(srcFile), media = o.mediaDir ?? path.join(ROOT, 'assets/stock-cache/commentary');
  for (const s of srcs ? [srcs].flat() : []) {
    const dir = path.join(media, s.videoId);
    if (!fs.existsSync(dir)) warnings.push(`source ${s.videoId}: not downloaded here, licence check not verifiable`);
    else if (!fs.existsSync(path.join(dir, 'checked'))) problems.push(`source ${s.videoId}: never passed the licence + third-party check (download it again)`);
  }
  return {problems, warnings, inputs: [linesFile, srcFile]};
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

const CLAIM = /\b(but|not|never|no|nothing|wrong|actually|really|myth|lie|lying|instead|without|secret|nobody|everyone|only|you|your|you're|you've)\b|n't\b/i;
const IMPERATIVE = /^(stop|watch|look|don't|try|guess|forget|meet|listen|check|hammer|never)\b/i;
const PAYOFF = /\b(that's why|that is why|this is why|which is why|that's how|so|next time|remember)\b/i;
const kw = (t: string) => t.toLowerCase().match(/[a-z]{4,}/g)?.map(w => w.slice(0, 5)) ?? [];

/** Script gate: a one-sentence verdict for exactly this script that passed, no stock AI phrases, every line with a number has a source
 *  (and, with facts.json, a number the facts back), the deterministic truth checks (arithmetic between lines, a pronoun with no person),
 *  a hook of <= hookMaxWords with no slow intro, a visual intent per line (track), and a Shorts pace (planned wpm squeezed into 20-60 s)
 *  inside the format's wps range (formats/<format>.json; comedy = formats/comedy.json overrides).
 *  Warnings: a hook with no question/number/conflict/"you", a last line that neither echoes the hook nor pays off. */
export function scriptCheck(epDir: string): Check {
  const sentFile = path.join(epDir, 'sentence.json'), linesFile = path.join(epDir, 'lines.json'), factsFile = path.join(epDir, 'facts.json');
  const inputs = [path.join(epDir, 'episode.json'), sentFile, linesFile, factsFile];
  const n = narration(epDir);
  if (!n) return {problems: ['episode.json missing, invalid or without scenes'], inputs};
  const problems: string[] = [], v = readJson<{ok?: boolean; hash?: string; why?: string}>(sentFile), comedy = n.ep.style?.shape === 'backfire_chain';
  if (!v && comedy) { /* the one-sentence judge is written for explainers; a backfire chain is checked only when a verdict exists */ }
  else if (!v) problems.push('no one-sentence verdict (sentence.json): run scripts/qa/meaning.ts <id> --sentence-only with an LLM');
  else if (v.hash !== scriptHash(n.lines)) problems.push('one-sentence verdict is for an older script: run scripts/qa/meaning.ts <id> --sentence-only');
  else { const why = sentenceBlock(v, n.lines); if (why) problems.push(why); }
  n.lines.forEach((l, i) => { for (const h of slopHits(l)) problems.push(`line ${i + 1}: stock phrase "${h}"`); });
  // a line's source: lines.json "source" (3d), or the source video's "quote" it paraphrases (commentary); comedy (backfire) is fiction, its numbers are no claims
  const src = readJson<{lines?: {source?: string; quote?: string; see?: string; shots?: unknown[]}[]}>(linesFile)?.lines;
  const facts = readJson<{facts?: {numbers?: number[]}[]}>(factsFile)?.facts;
  if (!comedy) n.lines.forEach((l, i) => {
    const own = src ? (src[i]?.source || src[i]?.quote)?.trim() : undefined;
    if (/\d(?![\dA-Za-z])/.test(l) && !(src ? own : n.ep.sources.length)) problems.push(`line ${i + 1}: number with no source (${src ? 'lines.json "source" or "quote"' : 'episode.json "sources"'})`);
    else if (facts && !own) { const u = unsourcedNumbers(l, facts.flatMap(f => f.numbers ?? [])); if (u.length) problems.push(`line ${i + 1}: number ${u.join(', ')} is not in facts.json`); }
  });
  const said = n.lines.flatMap(l => (l.match(/\d[\d,.]*/g) ?? []).map(x => Number(x.replace(/,/g, ''))));
  problems.push(...truthGates(n.ep, said).dropped.map(d => `truth: ${d}`));

  const warnings: string[] = [], hook = n.lines[0].trim(), hw = hook.split(/\s+/).length, F = formatFor(n.ep.style);
  if (hw > F.hookMaxWords) problems.push(`hook: ${hw} words, max ${F.hookMaxWords} ("${hook}")`);
  if (SETUP.test(hook)) problems.push(`hook: slow intro ("${hook}"): open on the claim, question or conflict`);
  else if (!/\?/.test(hook) && hookHeuristic(hook) < 7 && !CLAIM.test(hook) && !IMPERATIVE.test(hook)) warnings.push(`hook: no question, number, conflict or "you" ("${hook}")`);

  const track = trackOf(n.ep.style?.format);
  const intent = (s: Episode['scenes'][number], i: number) => track === '3d' ? src?.[i]?.see?.trim() : track === 'commentary' ? src?.[i]?.shots?.length
    : s.type !== 'talk' || s.stock?.query || s.visual || s.visuals?.length;
  const need = {'3d': 'lines.json "see"', commentary: 'lines.json "shots"', stock: 'a stock query, visual or non-talk scene'}[track];
  n.ep.scenes.forEach((s, i) => { if (!intent(s, i)) problems.push(`line ${i + 1}: no visual intent (${need}): "${s.narration.slice(0, 60)}"`); });

  const last = n.lines.at(-1)!;
  if (n.lines.length > 1 && !PAYOFF.test(last) && !kw(last).some(w => kw(hook).includes(w))) warnings.push(`ending: the last line neither echoes the hook nor pays off ("${last}")`);

  if (n.ep.format === 'short') {
    const fmt = n.ep.style?.format ?? 'footage', wpm = n.ep.style?.wpm ?? F.wpm, [lo, hi] = F.wps;
    const words = n.lines.reduce((a, l) => a + spokenWords(l), 0), sec = Math.min(60, Math.max(20, words / wpm * 60)), wps = words / sec;
    if (wps < lo || wps > hi) problems.push(`pace: ${words} spoken words in ${sec.toFixed(0)} s = ${wps.toFixed(2)} words/s at ${wpm} wpm, ${fmt} Shorts need ${lo}-${hi}`);
  }
  return {problems, inputs, warnings};
}

/** Scene takes: a peak at/over clipDb clips, a mean under quietDb is barely voiced (problems); a pause over silenceSec inside a take or a scene
 *  more than unevenDb off the median level is a warning (the mix levels scenes by up to 6 dB, src/pipeline/audio.ts sceneGains). */
export const VOICE_LIMITS = {clipDb: -0.1, quietDb: -40, unevenDb: 8, silenceSec: 1.2, edge: 0.05};
export type TakeStats = {dur: number; meanDb: number; maxDb: number; silences: number[]};
/** Pure: ffmpeg `silencedetect,volumedetect` stderr -> duration, mean/max volume (dB) and the lengths of silences inside the take (not at its edges). */
export function parseTake(log: string): TakeStats {
  const num = (re: RegExp) => Number(re.exec(log)?.[1] ?? NaN), d = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  const dur = d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : NaN, E = VOICE_LIMITS.edge;
  const silences = [...log.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)].map(m => [+m[1], +m[2]]).filter(([end, len]) => end - len > E && !(end > dur - E)).map(([, len]) => len);
  return {dur, meanDb: num(/mean_volume: (-?[\d.]+|-inf) dB/), maxDb: num(/max_volume: (-?[\d.]+|-inf) dB/), silences};
}
export const takeStats = (file: string): TakeStats => parseTake(String(spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'silencedetect=n=-45dB:d=0.5,volumedetect', '-f', 'null', '-'], {encoding: 'utf8', maxBuffer: 1 << 26}).stderr));

/** Voice gate (tts + direct): timings for every scene with words in each, the director timeline for the same scenes, total 20-60 s;
 *  for a voiced engine (not silent) every scene's take exists and is neither clipped nor too quiet (VOICE_LIMITS; long pauses, uneven levels warn). */
export function voiceCheck(epDir: string, o: {minSec?: number; maxSec?: number; stats?: (f: string) => TakeStats} = {}): Check {
  const tFile = path.join(epDir, 'build', 'timings.json'), dFile = path.join(epDir, 'build', 'decisions.json');
  const inputs = [path.join(epDir, 'episode.json'), tFile, dFile], nar = narration(epDir), n = nar?.lines.length ?? 0, problems: string[] = [], warnings: string[] = [];
  const t = readJson<{engine?: string; total: number; scenes: {words?: unknown[]; audioFile?: string}[]}>(tFile), d = readJson<{scenes: unknown[]}>(dFile);
  // Shorts 20-60 s; a wide video gets qa's duration range (45 s - 20 min), 20-60 s made every long video fail forever
  const [lo, hi] = [o.minSec ?? (nar?.ep.format === 'wide' ? 45 : 20), o.maxSec ?? (nar?.ep.format === 'wide' ? 1200 : 60)];
  if (!n) problems.push('episode.json missing or without scenes');
  if (!t) problems.push('build/timings.json missing: run tts');
  else {
    if (t.scenes.length !== n) problems.push(`timings has ${t.scenes.length} scenes, episode ${n}: re-run tts`);
    t.scenes.forEach((s, i) => { if (!s.words?.length) problems.push(`scene ${i + 1} is not voiced (no words)`); });
    if (!(t.total >= lo && t.total <= hi)) problems.push(`voice is ${Number(t.total).toFixed(1)} s, must be ${lo}-${hi} s`);
    if (t.engine && t.engine !== 'silent') {
      const L = VOICE_LIMITS, levels: [number, number][] = [];
      t.scenes.forEach((s, i) => {
        // timings hold absolute paths; a moved episode still finds its takes in audio/
        const f = s.audioFile && (fs.existsSync(s.audioFile) ? s.audioFile : path.join(epDir, 'audio', path.basename(s.audioFile)));
        if (!f || !fs.existsSync(f)) return void problems.push(`scene ${i + 1}: voice take missing${s.audioFile ? ` (${path.basename(s.audioFile)})` : ''}: re-run tts`);
        inputs.push(f);
        const st = (o.stats ?? takeStats)(f);
        if (st.maxDb >= L.clipDb) problems.push(`scene ${i + 1}: voice clips (peak ${st.maxDb.toFixed(1)} dBFS)`);
        if (!(st.meanDb >= L.quietDb)) problems.push(`scene ${i + 1}: voice too quiet (mean ${st.meanDb.toFixed(1)} dB, min ${L.quietDb})`);
        else levels.push([i, st.meanDb]);
        for (const len of st.silences.filter(x => x > L.silenceSec)) warnings.push(`scene ${i + 1}: ${len.toFixed(1)} s silence inside the take`);
      });
      const med = levels.map(x => x[1]).sort((a, b) => a - b)[Math.floor((levels.length - 1) / 2)];
      for (const [i, db] of levels) if (Math.abs(db - med) > L.unevenDb) warnings.push(`scene ${i + 1}: level ${db.toFixed(1)} dB is ${Math.abs(db - med).toFixed(1)} dB off the median take`);
    }
  }
  if (!d) problems.push('build/decisions.json missing: run direct --final');
  else if (d.scenes.length !== n) problems.push(`decisions has ${d.scenes.length} scenes, episode ${n}: re-run direct`);
  return {problems, inputs, warnings};
}

const mtime = (f: string) => fs.statSync(f, {throwIfNoEntry: false})?.mtimeMs;
export const finalFile = (epDir: string) => path.join(epDir, 'build', `${path.basename(path.resolve(epDir))}-final.mp4`);

const CAPTION_CHECKER = path.join(ROOT, '.agents/skills/caption-styling/scripts/check_captions.py');
/** Caption cues (the .srt render.ts writes = the cues on screen): Shorts <= 3 words per cue, then the caption-styling checker (line length,
 *  reading speed, overlap). Shorts cues follow the voice word by word (punchy captions, not subtitles): min 0.2 s on screen, 25 chars/s
 *  (~4.4 words/s comedy pace). Safe zones and contrast are fixed by the layout (SHORTS_SAFE, outlined/boxed type), not readable from an .srt. */
export function captionProblems(srt: string, short: boolean, maxWords = formatFor().captionMaxWords): string[] {
  if (!fs.existsSync(srt)) return [`${path.basename(srt)} missing: run render --final`];
  const out: string[] = [];
  if (short) fs.readFileSync(srt, 'utf8').split(/\r?\n\s*\r?\n/).forEach((b, i) => {
    const text = b.split(/\r?\n/).slice(2).join(' ').trim(), n = text ? text.split(/\s+/).length : 0;
    if (n > maxWords) out.push(`captions: cue ${i + 1} has ${n} words, Shorts max ${maxWords} ("${text}")`);
  });
  const args = short ? ['--min-dur', '0.2', '--max-cps', '25'] : ['--min-dur', '0.5', '--max-chars', '42'];
  const r = spawnSync('python3', [CAPTION_CHECKER, srt, '--json', ...args], {encoding: 'utf8'});
  if (r.status === 2 || r.error) return [...out, `captions: checker failed: ${(r.stderr || String(r.error)).trim()}`];
  const f = (JSON.parse(r.stdout || '{}').findings ?? []) as {cue: number; level: string; rule: string; message: string}[];
  return [...out, ...f.filter(x => x.level === 'error').map(x => `captions: cue ${x.cue} ${x.rule}: ${x.message}`)];
}

/** Assemble gate: the final render exists and is newer than the timeline and the clips list it was made from; its captions pass captionProblems. */
export function assembleCheck(epDir: string): Check {
  const fin = finalFile(epDir), srt = fin.replace(/-final\.mp4$/, '.srt'), inputs = [fin, path.join(epDir, 'build', 'decisions.json'), path.join(epDir, 'stock.json'), srt];
  const t = mtime(fin);
  if (t === undefined) return {problems: [`${path.basename(fin)} missing: run render --final`], inputs};
  const older = inputs.slice(1, 3).filter(f => (mtime(f) ?? 0) > t).map(f => path.basename(f));
  const ep = readJson<{format?: string; style?: {format?: string; shape?: string}}>(path.join(epDir, 'episode.json')), short = ep?.format === 'short';
  const dec = short ? readJson<{scenes: Parameters<typeof interruptGaps>[0]}>(inputs[1]) : undefined;
  const gaps = dec?.scenes ? interruptGaps(dec.scenes).map(g => `pattern interrupt: nothing changes for ${g.len.toFixed(1)} s from ${g.at.toFixed(1)} s (Shorts: cut, punch-in or SFX every <= ${MAX_INTERRUPT_GAP} s): re-run direct`) : [];
  return {problems: [...(older.length ? [`final render is older than ${older.join(', ')}: re-render`] : []), ...captionProblems(srt, short, formatFor(ep?.style).captionMaxWords), ...gaps], inputs};
}

/** QA gate: build/qa.json from scripts/qa/qa.ts, measured on this final render after it was made, with every check passing. */
export function qaCheck(epDir: string): Check {
  const fin = finalFile(epDir), qf = path.join(epDir, 'build', 'qa.json'), inputs = [fin, qf];
  const r = readJson<{ok: boolean; file?: string; checks: {name: string; ok: boolean; value: string}[]; warnings?: string[]}>(qf);
  if (!r) return {problems: ['build/qa.json missing: run npm run qa'], inputs};
  if (r.file && path.resolve(r.file) !== path.resolve(fin)) return {problems: [`qa measured ${path.basename(r.file)}, not the final render`], inputs};
  if ((mtime(qf) ?? 0) < (mtime(fin) ?? Infinity)) return {problems: ['qa.json is older than the final render: run npm run qa'], inputs};
  return {problems: r.checks.filter(c => !c.ok).map(c => `${c.name}: ${c.value}`), inputs, warnings: r.warnings ?? []};
}
