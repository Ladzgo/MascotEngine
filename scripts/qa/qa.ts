import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {episodeDir, loadEpisode} from '../../src/schema.js';
import {checkShots} from '../../src/draft/storyboard.js';
import {SCORE_FAIL_BELOW, scoreScript} from '../../src/draft/score.js';
import {buildPhrases} from '../../src/fx/captions.js';
import {activeRmsDb} from '../../src/pipeline/audio.js';
import {spoken} from '../../src/pipeline/speech.js';
import {median, medianShot, visualChanges, zoomRows} from './zoom.js';
import {isFootageLed} from '../../src/fullbleed/episodePlan.js';
import {frameZoomRows} from './zoomFrames.js';
import {formatFor, paceWpm} from '../../src/engine/formats.js';

/** Thresholds (documented in docs/QA.md). */
export const LIMITS = {
  lufs: [-15.5, -12.5], truePeak: -1.0, lra: 14, // -14 LUFS integrated +-1.5 LU (ffmpeg ebur128), true peak <= -1 dBTP
  maxPause: 1.5, pauseShare: 0.25, // voice track: longest silence, silence / total
  blankStd: 4, marginEdge: 0.12, captionEdge: 0.02, captionCover: 0.9,
  minSec: 45, maxSec: 20 * 60, shortSec: [15, 62], shortChange: 3, wideChange: 6, // Shorts: duration, speaking pace, seconds per visual change
  preRoll: [0.15, 1.0], outro: 0.5, sceneSpreadDb: 4, // voice: first word start (s), silence after the last word (s), max level gap between scenes (dB)
  loopDiff: 40, // Shorts loop ending: mean gray difference (0-255) of the last vs the first frame, 54x96 (warning only)
  footageShot: 2.5, // footage-led Short: median shot length (s); footage-commentary refs cut every 1.3-2.5 s (docs/VISUAL-BAR.md)
};
/** Footage-led as the renderer decides it (isFootageLed over stock.json: a third of the beats with a >= 7 clip). */
const footageLedShort = (dir: string, n: number) => {
  let items: {scene: number; file: string; score?: number}[] = [];
  try { items = JSON.parse(fs.readFileSync(`${dir}stock.json`, 'utf8')).items ?? []; } catch { /* no stock */ }
  return isFootageLed(Array.from({length: n}, (_, i) => { const it = items.find(x => x.scene === i); return {stockFile: it?.file, stockScore: it?.score}; }));
};
export type Check = {name: string; ok: boolean; value: string; limit?: string};

const run = (bin: string, args: string[], opts: {raw?: boolean} = {}) => {
  const r = spawnSync(bin, args, {maxBuffer: 1 << 28});
  return {code: r.status, out: r.stdout, err: String(r.stderr)};
};
/** Hard cuts (s) in a video: ffmpeg scene score > 0.3, the threshold the refs were measured with (docs/VISUAL-BAR.md). */
const sceneCuts = (file: string) => [...run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-an', '-vf', "scale=320:-2,select='gt(scene,0.3)',showinfo", '-f', 'null', '-']).err.matchAll(/pts_time:([0-9.]+)/g)].map(m => +m[1]);

/** Silence segments from ffmpeg silencedetect stderr. */
export function parseSilence(log: string): {start: number; end: number}[] {
  const out: {start: number; end: number}[] = [];
  let s = -1;
  for (const l of log.split('\n')) {
    const a = l.match(/silence_start: (-?[\d.]+)/), b = l.match(/silence_end: ([\d.]+)/);
    if (a) s = Math.max(0, +a[1]);
    if (b && s >= 0) { out.push({start: s, end: +b[1]}); s = -1; }
  }
  return out;
}

/** Silence before the first and after the last speech, from a silencedetect log (an unterminated final silence runs to `total`). */
export function edgeSilence(log: string, total: number): {lead: number; tail: number} {
  let lead = 0, tail = 0, open = -1;
  for (const l of log.split('\n')) {
    const a = l.match(/silence_start: (-?[\d.]+)/), b = l.match(/silence_end: ([\d.]+)/);
    if (a) open = Math.max(0, +a[1]);
    if (b && open === 0) lead = +b[1];
    if (b && open > 0 && +b[1] >= total - 0.05) tail = total - open; // ffmpeg closes a trailing silence with an end at EOF
    if (b) open = -1;
  }
  if (open >= 0) tail = total - open;
  return {lead, tail};
}

/** Active speech level (dB RMS) per scene from the voice track samples. */
export function sceneLevels(voice: Float32Array, sr: number, scenes: {startSec: number; durSec: number}[]): number[] {
  return scenes.map(d => activeRmsDb(voice.subarray(Math.floor(d.startSec * sr), Math.floor((d.startSec + d.durSec) * sr)))).filter(Number.isFinite);
}

/** Pause stats between speech: leading/trailing silence is ignored. */
export function pauseStats(sil: {start: number; end: number}[], total: number) {
  const mid = sil.filter(x => x.start > 0.3 && x.end < total - 0.3);
  const durs = mid.map(x => x.end - x.start);
  const sum = durs.reduce((a, b) => a + b, 0);
  return {count: mid.length, max: Math.max(0, ...durs), avg: durs.length ? sum / durs.length : 0, share: total ? sum / total : 0};
}

/** Share of pixels whose gradient is strong, within a rectangle (fractions of the frame) of a gray image. */
export function edgeDensity(g: Uint8Array, w: number, h: number, r: {x0: number; x1: number; y0: number; y1: number}, thr = 40): number {
  let n = 0, e = 0;
  for (let y = Math.max(1, Math.floor(r.y0 * h)); y < Math.min(h - 1, Math.ceil(r.y1 * h)); y++)
    for (let x = Math.max(1, Math.floor(r.x0 * w)); x < Math.min(w - 1, Math.ceil(r.x1 * w)); x++) {
      n++;
      if (Math.abs(g[y * w + x + 1] - g[y * w + x - 1]) + Math.abs(g[(y + 1) * w + x] - g[(y - 1) * w + x]) > thr) e++;
    }
  return n ? e / n : 0;
}
/** Mean absolute difference (0-255) of two equal-size gray frames. */
export const frameDiff = (a: Uint8Array, b: Uint8Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / Math.max(1, a.length); };
export const stdDev =(g: Uint8Array) => { let m = 0; for (const v of g) m += v; m /= g.length; let s = 0; for (const v of g) s += (v - m) ** 2; return Math.sqrt(s / g.length); };

/** Fraction of speech seconds covered by a visible caption phrase (same window the renderer uses). */
export function captionCoverage(words: {start: number; end: number}[], phrases: {start: number; end: number}[]): number {
  let tot = 0, cov = 0;
  for (const w of words) {
    const d = w.end - w.start; if (d <= 0) continue;
    tot += d;
    const mid = (w.start + w.end) / 2;
    if (phrases.some(p => mid >= p.start - 0.05 && mid <= p.end + 0.35)) cov += d;
  }
  return tot ? cov / tot : 1;
}

/** Pure: the Summary of ffmpeg `ebur128=peak=true` -> integrated loudness (LUFS), true peak (dBTP), loudness range (LU). */
export function parseEbur128(log: string): {lufs: number; tp: number; lra: number} {
  const s = log.slice(log.lastIndexOf('Summary:')), num = (re: RegExp) => Number(re.exec(s)?.[1] ?? NaN);
  const r = {lufs: num(/I:\s+(-?[\d.]+) LUFS/), tp: num(/Peak:\s+(-?[\d.]+) dBFS/), lra: num(/LRA:\s+(-?[\d.]+) LU/)};
  if (!log.includes('Summary:') || Number.isNaN(r.lufs)) throw new Error('loudness measurement failed (silent audio?)');
  return r;
}
export function loudness(file: string) {
  return parseEbur128(run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-']).err);
}

function gray(file: string, t: number, w: number, h: number): Uint8Array {
  const r = run('ffmpeg', ['-v', 'error', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', '-']);
  if (r.code !== 0 || r.out.length < w * h) throw new Error(`no frame at ${t.toFixed(1)}s`);
  return new Uint8Array(r.out.subarray(0, w * h));
}

export function qa(id: string, fileArg?: string) {
  const ep = loadEpisode(id), dir = episodeDir(ep.id), b = `${dir}build/`;
  const file = fileArg ?? [`${b}${ep.id}-final.mp4`, `${b}${ep.id}-preview.mp4`].filter(f => fs.existsSync(f)).sort((x, y) => fs.statSync(y).mtimeMs - fs.statSync(x).mtimeMs)[0]; // the newest render: a stale final hid every preview change
  if (!file) throw new Error(`no rendered video in ${b} (run render first)`);
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, value: string, limit?: string) => checks.push({name, ok, value, limit});
  const dec = JSON.parse(fs.readFileSync(`${b}decisions.json`, 'utf8')), tim = JSON.parse(fs.readFileSync(`${b}timings.json`, 'utf8'));

  const dur = +run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).out.toString().trim();
  const short = ep.format === 'short'; // vertical Shorts have their own limits (docs/REFERENCE-ANALYSIS.md)
  const [dMin, dMax] = short ? LIMITS.shortSec : [LIMITS.minSec, LIMITS.maxSec];
  add('duration', dur >= dMin && dur <= dMax, `${dur.toFixed(1)} s`, `${dMin}-${dMax} s`);
  const hasAudio = run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file]).out.length > 0;
  add('audio stream', hasAudio, hasAudio ? 'yes' : 'missing');

  const newest = Math.max(...['decisions.json', 'timings.json'].map(f => fs.statSync(`${b}${f}`).mtimeMs));
  add('render is current', fs.statSync(file).mtimeMs >= newest, fs.statSync(file).mtimeMs >= newest ? 'newer than decisions/timings' : 'video is OLDER than decisions.json/timings.json: re-render before judging the rest');

  const L = loudness(file);
  add('loudness', L.lufs >= LIMITS.lufs[0] && L.lufs <= LIMITS.lufs[1], `${L.lufs} LUFS`, `${LIMITS.lufs[0]}..${LIMITS.lufs[1]}`);
  add('true peak', L.tp <= LIMITS.truePeak, `${L.tp} dBTP`, `<= ${LIMITS.truePeak}`);
  add('loudness range', L.lra <= LIMITS.lra, `${L.lra} LU`, `<= ${LIMITS.lra}`);

  const voice = fs.existsSync(`${b}voice.wav`) ? `${b}voice.wav` : file; // speech only, music would hide the gaps
  const sil = parseSilence(run('ffmpeg', ['-hide_banner', '-nostats', '-i', voice, '-vn', '-af', 'silencedetect=n=-38dB:d=0.35', '-f', 'null', '-']).err);
  const vdur = +run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', voice]).out.toString().trim();
  const P = pauseStats(sil, vdur);
  add('longest pause', P.max <= LIMITS.maxPause, `${P.max.toFixed(2)} s (${P.count} pauses, avg ${P.avg.toFixed(2)})`, `<= ${LIMITS.maxPause} s`);
  add('pause share', P.share <= LIMITS.pauseShare, `${(P.share * 100).toFixed(1)}%`, `<= ${LIMITS.pauseShare * 100}%`);

  // reference targets (docs/REFERENCE-ANALYSIS.md): 140-180 words per minute of speech, a new visual idea every <= 6 s on average
  // spoken words: "$1,825" is one caption token but six words of speech
  const nWords = dec.scenes.reduce((a: number, _: any, i: number) => a + tim.scenes[i].words.reduce((n: number, w: any) => n + spoken(w.w).split(/\s+/).filter(Boolean).length, 0), 0);
  const wpm = nWords / Math.max(1, vdur * (1 - P.share)) * 60;
  const [wLo, wHi] = paceWpm(ep.style, short);
  add('speaking pace', wpm >= wLo && wpm <= wHi, `${wpm.toFixed(0)} wpm`, `${wLo}..${wHi} wpm`);
  // a visual change = every shot the renderer plans inside a scene (src/fullbleed/shots.ts), or one per scene for the paper look
  // commentary: the cuts are inside the real footage, so they are measured on the render the way the refs were (ffmpeg scene > 0.3)
  // commentary: the render's scene cuts + the edit's own cut points (stock.json cuts on the decisions timeline). ffmpeg scene > 0.3 misses a
  // jump cut inside one shot even with the 1.25 punch-in (car crusher 12-03: 10 detected of ~25 real cuts, "median shot 2.97 s")
  const editCuts = (): number[] => { try { const items = (JSON.parse(fs.readFileSync(`${dir}stock.json`, 'utf8')).items ?? []) as {scene: number; cuts?: {len: number}[]}[]; return dec.scenes.flatMap((d: any, i: number) => { const c = items.find(x => x.scene === i)?.cuts ?? []; let t = d.startSec; return [...(i ? [t] : []), ...c.slice(0, -1).map(x => (t += x.len))]; }); } catch { return []; } };
  const commentary = ep.style?.format === 'commentary', cuts = commentary ? [...sceneCuts(file), ...editCuts()].sort((x, y) => x - y).filter((t, i, a) => t > 0.1 && t < dur - 0.1 && (i === 0 || t - a[i - 1] > 0.15)) : [];
  const changes = commentary ? cuts.length + 1 : ep.look === 'fullbleed' ? visualChanges(ep.id).reduce((a, n) => a + n, 0) : ep.scenes.length; // what the renderer shows: planned shots and sub-shot cuts
  const perChange = dur / Math.max(1, changes), cap = short ? LIMITS.shortChange : LIMITS.wideChange;
  // a 3D Short is one camera that never stops moving (refs C/E: no cuts at all): change rate and cut rhythm are footage rules
  const threeD = ep.style?.format === '3d';
  if (!threeD) add('visual change rate', perChange <= cap, `a new visual every ${perChange.toFixed(1)} s (${changes} changes)`, `<= ${cap} s`);
  if (commentary) { const m = median([...cuts, dur].map((t, i) => t - ([0, ...cuts][i]))); add('cut rhythm (commentary)', m <= LIMITS.footageShot, `median shot ${m.toFixed(2)} s (${cuts.length} cuts, render + edit)`, `<= ${LIMITS.footageShot} s (refs B 1.3 s, D 3.5 s)`); }
  else if (!threeD && short && ep.look === 'fullbleed' && footageLedShort(dir, ep.scenes.length)) { const m = medianShot(ep.id); add('cut rhythm (footage)', m <= LIMITS.footageShot, `median shot ${m.toFixed(2)} s`, `<= ${LIMITS.footageShot} s (refs B/D)`); }
  const longest = Math.max(...dec.scenes.map((d: any) => d.durSec)), longCap = short ? 5 : 12;
  add('longest scene', longest <= longCap, `${longest.toFixed(1)} s`, `<= ${longCap} s`);
  const edge = edgeSilence((run('ffmpeg', ['-hide_banner', '-nostats', '-i', voice, '-vn', '-af', 'silencedetect=n=-38dB:d=0.1', '-f', 'null', '-']).err), vdur);
  add('pre-roll', edge.lead >= LIMITS.preRoll[0] && edge.lead <= LIMITS.preRoll[1], `${edge.lead.toFixed(2)} s before the first word`, `${LIMITS.preRoll[0]}..${LIMITS.preRoll[1]} s`);
  add('outro silence', voice === file || edge.tail >= LIMITS.outro, // with no voice.wav the music bed fills the tail: not measurable
    voice === file ? 'not measured (no voice.wav)' : `${edge.tail.toFixed(2)} s after the last word`, `>= ${LIMITS.outro} s`);
  const pcm = run('ffmpeg', ['-v', 'error', '-i', voice, '-f', 's16le', '-ac', '1', '-ar', '16000', '-']).out;
  const lv = sceneLevels(Float32Array.from(new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2)), x => x / 32768), 16000, dec.scenes);
  const spread = lv.length ? Math.max(...lv) - Math.min(...lv) : 0;
  add('scene loudness spread', spread <= LIMITS.sceneSpreadDb, `${spread.toFixed(1)} dB between scenes`, `<= ${LIMITS.sceneSpreadDb} dB`);

  // captions vs speech (data) and in real frames (at the middle of spoken words)
  const sceneWords = dec.scenes.map((d: any, i: number) => tim.scenes[i].words.map((w: any) => ({w: w.w, start: d.startSec + w.start - tim.scenes[i].start + d.speechStart, end: d.startSec + w.end - tim.scenes[i].start + d.speechStart})));
  const words = sceneWords.flat();
  const cov = captionCoverage(words, buildPhrases(sceneWords));
  add('caption coverage', cov >= LIMITS.captionCover, `${(cov * 100).toFixed(1)}% of speech`, `>= ${LIMITS.captionCover * 100}%`);

  const W = short ? 180 : 320, H = short ? 320 : 180, probe = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).out.toString().trim().split(',').map(Number);
  const marginBand = [{x0: 0, x1: 0.02, y0: 0, y1: 1}, {x0: 0.98, x1: 1, y0: 0, y1: 1}];
  const probes = [0.1, 0.3, 0.5, 0.7, 0.9].map(p => {
    const target = dur * p, w = words.reduce((a: any, x: any) => (Math.abs((x.start + x.end) / 2 - target) < Math.abs((a.start + a.end) / 2 - target) ? x : a), words[0]);
    return (w.start + w.end) / 2;
  });
  const bad: string[] = [];
  probes.forEach(t => {
    const g = gray(file, t, W, H);
    if (stdDev(g) < LIMITS.blankStd) bad.push(`${t.toFixed(1)}s blank`);
    const m = short || ep.look === 'fullbleed' ? 0 : Math.max(...marginBand.map(r => edgeDensity(g, W, H, r))); // full-bleed (Shorts and 16:9) touches the edges by design
    if (m > LIMITS.marginEdge) bad.push(`${t.toFixed(1)}s content touches the side margin (${(m * 100).toFixed(0)}%)`);
    const c = edgeDensity(g, W, H, short ? {x0: 0.05, x1: 0.95, y0: 0.62, y1: 0.86} : ep.look === 'fullbleed' ? {x0: 0.1, x1: 0.9, y0: 0.74, y1: 0.92} : {x0: 0.1, x1: 0.9, y0: 0.86, y1: 0.99}); // full-bleed 16:9 captions sit at 78%
    if (c < LIMITS.captionEdge) bad.push(`${t.toFixed(1)}s caption zone empty during speech`);
  });
  add('frames @10/30/50/70/90%', !bad.length, bad.length ? bad.join('; ') : short ? 'not blank, captions visible (Shorts lower third)' : 'not blank, margins clear, captions visible', `size ${probe.join('x')}`);

  const script = scoreScript(ep);
  add('script score', script.total >= SCORE_FAIL_BELOW, `${script.total}/100 (${script.items.map(i => `${i.name} ${i.got}/${i.max}`).join(', ')})`, `>= ${SCORE_FAIL_BELOW}`);
  if (ep.look === 'fullbleed') { const z = zoomRows(ep.id), over = z.filter(r => r.over.length); add('camera zoom', !over.length, over.length ? over.slice(0, 3).map(r => `beat ${r.beat} ${r.kind}: ${r.over.join(', ')}`).join('; ') : `max move ${(Math.max(...z.map(r => r.move)) * 100).toFixed(1)}%, max cut ${(Math.max(...z.map(r => r.cut)) * 100).toFixed(1)}%, one layer at a time`, 'clip 0%, photo <= 4.5%, push <= 6%, cut <= 5%'); }
  if (ep.scenes.some(s => s.shot)) { const se = checkShots(ep); add('storyboard', !se.length, se.length ? se.slice(0, 3).join('; ') : 'subjects vary, actions vary, numbers from the script'); }
  // loop ending (A6.27, warning only): on a Short the last frame should lead back into the first, so a replay feels seamless
  const warnings: string[] = [];
  // dur is the container length; the audio ran 0.1 s past the last video frame on ep023 and "no frame at 28.8s" killed the whole qa (real e2e 12-02)
  if (short && formatFor(ep.style).loopCheck) { const lw = 54, lh = 96, last = (() => { try { return gray(file, Math.max(0, dur - 0.35), lw, lh); } catch { return null; } })(), d = last ? frameDiff(gray(file, 0.05, lw, lh), last) : 0; if (d > LIMITS.loopDiff) warnings.push(`loop ending: last frame differs from the first by ${d.toFixed(0)}/255 (aim <= ${LIMITS.loopDiff})`); }
  const ok = checks.every(c => c.ok);
  const report = {id: ep.id, file, at: new Date().toISOString(), ok, checks, warnings, loudness: L, pauses: P, script};
  fs.writeFileSync(`${b}qa.json`, JSON.stringify(report, null, 2));
  return report;
}

if (process.argv[1]?.endsWith('qa.ts')) {
  const id = process.argv[2];
  if (!id || id.startsWith('-')) { console.error('Usage: npm run qa -- <episode-id> [--file video.mp4]'); process.exit(2); }
  const fi = process.argv.indexOf('--file');
  try {
    const r = qa(id, fi > 0 ? process.argv[fi + 1] : undefined);
    // 3D: the Blender camera is the only camera (clips play unzoomed), and the marker colours collide with deep-blue sky (bl-window beat 8 failed)
    // commentary clips play unzoomed the same way (the source camera is the only camera)
    const is3d = ['3d', 'commentary'].includes(loadEpisode(id).style?.format ?? '');
    if (r.checks.some(c => c.name === 'camera zoom') && !process.argv.includes('--no-frames') && !is3d) { // the same bar measured on rendered frames (~30 s: one bundle + 2 stills per sub-shot)
      const z = await frameZoomRows(id), over = z.filter(x => x.over.length);
      r.checks.push({name: 'camera zoom (frames)', ok: !over.length, value: over.length ? over.slice(0, 3).map(x => `beat ${x.beat} ${x.kind}: ${x.over.join(', ')}`).join('; ') : `max move ${(Math.max(...z.map(x => x.move)) * 100).toFixed(1)}%, max cut ${(Math.max(...z.map(x => x.cut)) * 100).toFixed(1)}%, one layer at a time`, limit: 'clip 0%, photo <= 4.5%, push <= 6%, cut <= 5%'});
      r.ok = r.checks.every(c => c.ok);
      fs.writeFileSync(`${episodeDir(id)}build/qa.json`, JSON.stringify(r, null, 2));
    }
    if (!process.argv.includes('--no-meaning')) { // meaning first: one-sentence takeaway + mute test (LLM + local vision; cached, skip without them)
      try { process.loadEnvFile(); } catch { /* .env optional */ }
      const {meaningChecks} = await import('./meaning.js');
      r.checks.push(...await meaningChecks(id));
      r.ok = r.checks.every(c => c.ok);
      fs.writeFileSync(`${episodeDir(id)}build/qa.json`, JSON.stringify(r, null, 2));
    }
    for (const c of r.checks) console.log(`${(c as {skipped?: boolean}).skipped ? 'SKIP' : c.ok ? 'PASS' : 'FAIL'}  ${c.name.padEnd(24)} ${c.value}${c.limit ? `  [${c.limit}]` : ''}`);
    console.log(`\nQA ${r.ok ? 'OK' : 'FAILED'}: ${r.checks.filter(c => !c.ok).length} failing of ${r.checks.length} (build/qa.json)`);
    process.exit(r.ok ? 0 : 1);
  } catch (e) { console.error(`QA error: ${(e as Error).message}`); process.exit(2); }
}
