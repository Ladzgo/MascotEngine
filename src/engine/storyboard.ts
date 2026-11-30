// Engine v2 storyboard gate (docs/ENGINE.md, ROADMAP-V2 A1.4): one cheap still per beat, approved by a human before the expensive visuals.
// build/storyboard/beat-NN.png + storyboard.json {beats: [{beat, still, approved: null|true|false, note}]}.
// 3d: Blender --preview --still at each beat's middle (scripts/blender/build.py on blender/spec.json); commentary/stock: a frame of the chosen clip.
//   tsx src/engine/storyboard.ts <id>                        build the stills (keeps a verdict when the beat's still did not change)
//   tsx src/engine/storyboard.ts <id> list
//   tsx src/engine/storyboard.ts <id> approve <beat|all> [note]
//   tsx src/engine/storyboard.ts <id> reject <beat> <note>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {BUILD_PY, blenderBin, episodeBeats} from '../blender/index.js';
import {readStock} from '../stock/index.js';
import type {Check} from './checks.js';
import {trackOf} from './tracks.js';

const ROOT = new URL('../../', import.meta.url).pathname;
/** still: path relative to the episode dir, null when the beat has no clip (stock track: a procedural beat; it still needs a verdict) */
export type Card = {beat: number; still: string | null; approved: boolean | null; note: string; hash?: string};
export type Board = {beats: Card[]};

const epDir = (id: string) => (path.isAbsolute(id) ? id : path.join(ROOT, 'episodes', id)); // an absolute dir: tests
export const boardDir = (d: string) => path.join(d, 'build', 'storyboard');
export const boardFile = (d: string) => path.join(boardDir(d), 'storyboard.json');
const nn = (beat: number) => String(beat).padStart(2, '0');

export function readBoard(d: string): Board | null {
  try { return JSON.parse(fs.readFileSync(boardFile(d), 'utf8')) as Board; } catch { return null; }
}
const writeBoard = (d: string, b: Board) => { fs.mkdirSync(boardDir(d), {recursive: true}); fs.writeFileSync(boardFile(d), `${JSON.stringify(b, null, 2)}\n`); return b; };

/** Pure: new stills -> cards; a verdict survives only when the beat's still has the same hash (a changed still must be looked at again). */
export function mergeBoard(prev: Board | null, stills: {beat: number; still: string | null; hash?: string}[]): Board {
  return {beats: stills.map(s => {
    const old = prev?.beats.find(c => c.beat === s.beat);
    return old && old.hash === s.hash && old.still === s.still ? {...s, approved: old.approved, note: old.note} : {...s, approved: null, note: ''};
  })};
}

/** Gate: a still (or a no-clip card) for every beat of decisions.json, each approved. */
export function storyboardCheck(d: string): Check {
  const b = readBoard(d), problems: string[] = [];
  let n = 0;
  try { n = JSON.parse(fs.readFileSync(path.join(d, 'build', 'decisions.json'), 'utf8')).scenes.length; } catch { problems.push('build/decisions.json missing: run the voice stage'); }
  if (!b) problems.push('build/storyboard/storyboard.json missing: run the storyboard stage');
  else {
    if (n && b.beats.length !== n) problems.push(`storyboard has ${b.beats.length} beats, decisions ${n}: run the storyboard stage again`);
    for (const c of b.beats) {
      if (c.still && !fs.existsSync(path.join(d, c.still))) problems.push(`beat ${c.beat}: still ${c.still} missing`);
      else if (c.approved === false) problems.push(`beat ${c.beat}: rejected${c.note ? `: ${c.note}` : ''} (fix the plan/clip, run the storyboard stage again)`);
      else if (c.approved !== true) problems.push(`beat ${c.beat}: not reviewed (approve or reject it)`);
    }
  }
  const stills = (b?.beats ?? []).flatMap(c => (c.still ? [path.join(d, c.still)] : []));
  return {problems, inputs: [boardFile(d), path.join(d, 'build', 'decisions.json'), ...stills]};
}

/** Studio API: the cards (null = no storyboard yet). */
export const listStoryboard = (id: string): Board | null => readBoard(epDir(id));

/** Studio API: approve or reject one beat (or every beat with 'all'); returns the updated board. A reject needs a note. */
export function reviewBeat(id: string, beat: number | 'all', approved: boolean, note = ''): Board {
  const d = epDir(id), b = readBoard(d);
  if (!b) throw new Error(`${id}: no storyboard yet (run the storyboard stage)`);
  if (!approved && !note.trim()) throw new Error('a rejected beat needs a note (what is wrong)');
  const hit = b.beats.filter(c => beat === 'all' || c.beat === beat);
  if (!hit.length) throw new Error(`${id}: storyboard has no beat ${beat}`);
  for (const c of hit) { c.approved = approved; c.note = note.trim(); }
  return writeBoard(d, b);
}
export const approveBeat = (id: string, beat: number | 'all', note = '') => reviewBeat(id, beat, true, note);
export const rejectBeat = (id: string, beat: number, note: string) => reviewBeat(id, beat, false, note);

const sha = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
type Still = {file: string; hash: string} | null;

/** 3d: one Blender --preview call renders a PNG at the middle of every beat (spec timed to today's beats, as the visuals step does).
 *  Cycles noise differs per run, so the hash is of what was rendered (whole timed spec + second), not of the PNG. */
function blenderStills(d: string, out: string): Still[] {
  const spec = JSON.parse(fs.readFileSync(path.join(d, 'blender', 'spec.json'), 'utf8')) as {beats: {start: number; end: number}[]};
  const beats = episodeBeats(d);
  if (spec.beats.length === beats.length) spec.beats.forEach((b, i) => { b.start = beats[i].start; b.end = beats[i].end; });
  const tmpSpec = path.join(out, 'spec.json');
  fs.writeFileSync(tmpSpec, JSON.stringify(spec));
  const mids = spec.beats.map(b => Math.round(((b.start + b.end) / 2) * 10) / 10); // build.py names the file with 1 decimal
  const r = spawnSync(blenderBin(), ['-b', '-P', BUILD_PY, '--', tmpSpec, path.join(out, 'sb.png'), '--preview', '--still', mids.map(m => m.toFixed(1)).join(',')], {stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28});
  if (r.status !== 0) throw new Error(`Blender storyboard failed (${r.status}): ${String(r.stderr ?? r.stdout).slice(-600)}`);
  const raw = (m: number) => path.join(out, `sb-${m.toFixed(1).padStart(5, '0')}.png`);
  const specHash = sha(JSON.stringify(spec));
  const files = mids.map((m, i): Still => {
    const to = path.join(out, `beat-${nn(i + 1)}.png`);
    if (!fs.existsSync(raw(m))) return null;
    fs.copyFileSync(raw(m), to); // copy, not rename: two beats can share a middle second
    return {file: to, hash: sha(`${specHash}|${m}`)};
  });
  for (const m of mids) fs.rmSync(raw(m), {force: true});
  return files;
}

/** commentary/stock: the frame at the middle of the beat from the clip stock.json chose for it (an image is just scaled). */
function clipStills(d: string, out: string, n: number): Still[] {
  const items = readStock(d).items;
  let durs: number[] = [];
  try { durs = JSON.parse(fs.readFileSync(path.join(d, 'build', 'decisions.json'), 'utf8')).scenes.map((s: {durSec: number}) => s.durSec); } catch { /* checked by the gate */ }
  return Array.from({length: n}, (_, i) => {
    const it = items.find(x => x.scene === i), src = it && path.join(ROOT, 'assets', it.file), to = path.join(out, `beat-${nn(i + 1)}.png`);
    if (!src || !fs.existsSync(src)) return null;
    for (const ss of [((durs[i] ?? 2) / 2).toFixed(2), '0']) { // a clip shorter than half the beat: its first frame
      spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...(it!.kind === 'video' ? ['-ss', ss] : []), '-i', src, '-frames:v', '1', '-vf', 'scale=-2:640', to]);
      if (fs.existsSync(to) && fs.statSync(to).size) return {file: to, hash: sha(fs.readFileSync(to).toString('base64'))};
    }
    return null;
  });
}

/** Build the stills for every beat and write storyboard.json (verdicts kept for unchanged stills). */
export function buildStoryboard(id: string, log: (m: string) => void = console.log): Board {
  const d = epDir(id), out = boardDir(d);
  const ep = JSON.parse(fs.readFileSync(path.join(d, 'episode.json'), 'utf8')) as {scenes: unknown[]; style?: {format?: string}};
  fs.mkdirSync(out, {recursive: true});
  for (const f of fs.readdirSync(out)) if (/^beat-\d+\.png$/.test(f)) fs.rmSync(path.join(out, f)); // no stale still of a removed beat
  const track = trackOf(ep.style?.format);
  const files = track === '3d' ? blenderStills(d, out) : clipStills(d, out, ep.scenes.length);
  const b = writeBoard(d, mergeBoard(readBoard(d), files.map((f, i) => ({beat: i + 1, still: f && path.relative(d, f.file), ...(f ? {hash: f.hash} : {})}))));
  log(`[storyboard] ${id}: ${files.filter(Boolean).length}/${files.length} stills -> ${path.relative(ROOT, out)}; ${b.beats.filter(c => c.approved === true).length} approved`);
  return b;
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  const [id, cmd, beat, ...note] = process.argv.slice(2);
  if (!id) { console.error('usage: tsx src/engine/storyboard.ts <id> [list | approve <beat|all> [note] | reject <beat> <note>]'); process.exit(1); }
  const which = (s?: string) => (s === 'all' ? 'all' : Number(s));
  const b = !cmd ? buildStoryboard(id) : cmd === 'list' ? listStoryboard(id) : cmd === 'approve' ? approveBeat(id, which(beat), note.join(' ')) : cmd === 'reject' ? rejectBeat(id, Number(beat), note.join(' ')) : (() => { throw new Error(`unknown command ${cmd}`); })();
  if (cmd) for (const c of b?.beats ?? []) console.log(`beat ${c.beat}: ${c.approved === null ? 'not reviewed' : c.approved ? 'approved' : 'rejected'}${c.note ? ` (${c.note})` : ''}  ${c.still ?? '(no clip)'}`);
}
