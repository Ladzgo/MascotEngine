import fs from 'node:fs';
import path from 'node:path';
import {detectAligner, probeDuration, runAligner, whisperModel} from '../pipeline/align.js';
import {whisperLang} from './lang.js';
import {spawnSync} from 'node:child_process';
import {findCandidates, hookLine} from './segment.js';
import {cropPath, cropWidth, sampleTrack} from './crop.js';
import {renderClip} from './render.js';
import {cleanupCaptions, renderBrandLayers, renderCaptionVideos} from './captions.js';
import {loadBranding} from '../channel/branding.js';
import {snapClip} from './snap.js';
import {statsOf, stopScore} from '../commentary/shots.js';
import {lufs} from '../pipeline/audio.js';
import {clipGate} from './gate.js';
import {TimelineSchema, WordSchema, type Timeline} from './timeline.js';

function arg(name: string, def: string) { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; }

/** `--dir <folder>`: run the clipper on every video in the folder (one child process each, so one bad file does not stop the batch). */
function batchDir(dir: string) {
  const vids = fs.readdirSync(dir).filter(f => /\.(mp4|mov|mkv|webm|m4v)$/i.test(f)).sort();
  if (!vids.length) throw new Error(`no videos in ${dir}`);
  const pass: string[] = []; const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) { if (a[i] === '--dir') { i++; continue; } if (a[i].startsWith('--')) { pass.push(a[i]); if (a[i + 1] && !a[i + 1].startsWith('--')) pass.push(a[++i]); } }
  let bad = 0;
  for (const v of vids) {
    console.log(`== ${v}`);
    const r = spawnSync(process.argv[0], [...process.execArgv, process.argv[1], path.join(dir, v), ...pass], {stdio: 'inherit'});
    if (r.status !== 0) { bad++; console.error(`failed: ${v}`); }
  }
  console.log(`clip batch: ${vids.length - bad}/${vids.length} videos done`);
  if (bad) process.exitCode = 1;
}

async function main() {
  if (arg('dir', '')) return batchDir(path.resolve(arg('dir', '')));
  const file = process.argv.slice(2).find(a => !a.startsWith('--') && !/^\d+(\.\d+)?$/.test(a));
  if (!file || !fs.existsSync(file)) throw new Error('usage: npm run clip -- <file> [--min 20 --max 60 --count 5] [--lang auto|hu|en] [--channel <id>] [--words words.json] [--no-render] [--no-captions] [--no-hook]');
  const min = +arg('min', '20'), max = +arg('max', '60'), count = +arg('count', '5');
  const dir = path.resolve(arg('out', `out/clips/${path.basename(file, path.extname(file))}`));
  fs.mkdirSync(dir, {recursive: true});

  const wf = arg('words', '');
  let words;
  if (wf) words = WordSchema.array().parse(JSON.parse(fs.readFileSync(wf, 'utf8')));
  else {
    const al = detectAligner();
    if (al !== 'whisper-cli') throw new Error('whisper.cpp + data/models/ggml-base.en.bin needed (or pass --words words.json)');
    words = runAligner(al, file, whisperLang(whisperModel() ?? '', arg('lang', ''))).map(r => ({w: r.w, start: r.start, end: r.end}));
    fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify(words));
  }

  const dims = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], {encoding: 'utf8'}).stdout.trim().split(',').map(Number);
  const [W, H] = dims;
  if (!W || !H) throw new Error('cannot read video size');
  const cw = cropWidth(W, H);
  const dur = probeDuration(file);
  const stop = (t: number) => stopScore(statsOf(file, t, t + 1)); // the first second decides the scroll
  const cands = findCandidates(words, {min, max, count, stop}, dur).map(c => { const s = snapClip(file, c.start, c.end, c.words.length ? {first: c.words[0].start, last: c.words.at(-1)!.end} : undefined); return {...c, start: s.start, end: Math.min(dur, s.end)}; });
  const tl: Timeline = {version: 1, source: path.resolve(file), width: W, height: H, clips: cands.map((c, i) => ({
    id: `clip${i + 1}`, start: +c.start.toFixed(3), end: +c.end.toFixed(3), score: c.score, reasons: c.reasons,
    text: c.words.map(w => w.w).join(' '), words: c.words, hook: process.argv.includes('--no-hook') ? null : hookLine(c.words),
    crop: {w: cw, h: H, path: cropPath(sampleTrack(file, c.start, c.end, W, H), W, cw)},
  }))};
  if (!cands.length) console.warn('no clip candidates found (try wider --min/--max)');
  const render = !process.argv.includes('--no-render');
  const {caps, hooks} = render ? await renderCaptionVideos(tl.clips, dir, {captions: !process.argv.includes('--no-captions')}) : {caps: new Map<string, string | null>(), hooks: new Map<string, string | null>()};
  const branding = render && arg('channel', '') ? loadBranding(arg('channel', '')) : null; // opt-in: --channel <id> with branding in channel.json
  const brand = branding ? {...(await renderBrandLayers(branding, dir)), outroSec: branding.outroSec} : null;
  for (const c of tl.clips) {
    if (render) { c.file = path.join(dir, `${c.id}.mp4`); renderClip(file, c, c.file, caps.get(c.id) ?? null, brand, hooks.get(c.id) ?? null); }
    console.log(`${c.id} ${c.start.toFixed(1)}-${c.end.toFixed(1)}s score ${c.score} [${c.reasons.join(', ')}]`);
    c.gate = clipGate(c, {lufs: c.file ? lufs(c.file) : null, captions: caps.has(c.id) ? caps.get(c.id) !== null : null});
    for (const p of c.gate.problems) console.error(`  GATE ${c.id}: ${p}`);
    for (const w of c.gate.warnings) console.warn(`  warn ${c.id}: ${w}`);
    if (c.gate.problems.length) process.exitCode = 1; // hard gate: never ship an unchecked clip
  }
  cleanupCaptions(caps); cleanupCaptions(hooks);
  for (const f of [brand?.watermark, brand?.cta]) if (f) fs.rmSync(f, {force: true});
  fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify(TimelineSchema.parse(tl), null, 2));
  console.log(`timeline: ${path.join(dir, 'timeline.json')}`);
}
main().catch(e => { console.error((e as Error).message); process.exit(1); });
