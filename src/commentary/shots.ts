// Commentary format, step 3: the source video -> shot list. ffmpeg finds the cuts, long shots are split into ~3.5 s pieces (a lock filling
// is one long take but several actions), and the local vision model (qwen3-vl under withOllamaLock) describes each piece from 2 frames.
// episodes/<id>/shotlist.json, written after every shot so a stopped run resumes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {withOllamaLock} from '../llm/ollamaLock.js';
import {resolveVlm} from '../stock/index.js';
import type {Peek} from './source.js';

/** start/end in source seconds; x = subject centre (0 left - 1 right) for the 9:16 crop; text = burned-in captions/titles (never used). */
export type Shot = {n: number; start: number; end: number; desc: string; x: number; text: boolean; quality: number; /** watermark / channel logo / @handle text the vision model read (original-footage check) */ logo?: string; /** mean luma change per frame at 6 fps (ffmpeg YDIF): action or a moving camera; a static wide ~6, a pour ~25 */ motion?: number; /** A5.21 scroll-stop strength 0-10 (stopScore: motion + contrast + colour) */ stop?: number; /** mix episodes: the source videoId this shot comes from */ v?: string};

/** A time range's look at 6 fps (one ffmpeg signalstats pass): motion = mean YDIF, contrast = mean YHIGH-YLOW (10-90 % luma spread), colour = mean SATAVG. */
export type ShotStats = {motion: number; contrast: number; colour: number};
export function statsOf(file: string, a: number, b: number): ShotStats {
  const r = run('ffmpeg', ['-hide_banner', '-nostats', '-ss', a.toFixed(2), '-t', Math.max(0.5, b - a).toFixed(2), '-i', file, '-an', '-vf', 'fps=6,scale=160:-2,signalstats,metadata=print', '-f', 'null', '-']);
  const all = (k: string) => [...r.stderr.matchAll(new RegExp(`${k}=([0-9.]+)`, 'g'))].map(m => +m[1]);
  const mean = (d: number[]) => (d.length ? Math.round((d.reduce((s, x) => s + x, 0) / d.length) * 10) / 10 : 0), lo = all('YLOW');
  return {motion: mean(all('YDIF').slice(1)), contrast: mean(all('YHIGH').map((h, i) => h - (lo[i] ?? h))), colour: mean(all('SATAVG'))}; // YDIF: the first frame has no previous one
}
/** Pure: where the subject is (0 left - 1 right) from two small grey frames of a shot: the centre of the crop window (`win` = its width as a
 *  share of the frame, 0.316 for 9:16 out of 16:9) that holds the most of what moves (|f2 - f1| per column above the column median, so a
 *  camera pan does not count), else, in a still shot, the most detail (horizontal luma gradient). qwen3-vl said x = 0.5 for every shot. */
export function subjectX(f1: Uint8Array, f2: Uint8Array, w: number, h: number, win = 0.316): number {
  const motion = new Float64Array(w), edge = new Float64Array(w), glow = new Float64Array(w);
  let mean = 0; for (let i = 0; i < w * h; i++) mean += f2[i] / (w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; motion[x] += Math.abs(f2[i] - f1[i]);
    if (x > 0) edge[x] += Math.abs(f2[i] - f2[i - 1]);
    // a highlight well above the scene (glowing metal, a flame, a lit subject in a dark place); not in the top quarter, where ceiling lamps
    // are (cm-forge 10: the window went to a lamp), capped so one blown-out spot does not outweigh a glowing bar
    if (y > h * 0.25) glow[x] += Math.min(60, Math.max(0, f2[i] - mean - 40));
  }
  const med = [...motion].sort((a, b) => a - b)[Math.floor(w / 2)], moving = motion.map(m => Math.max(0, m - med * 1.2));
  const strong = moving.reduce((s, m) => s + m, 0) / (w * h) > 1.5; // enough local motion to trust (mean luma 1.5 / px above the pan level)
  // what moves, plus the highlights (in cm-forge the window sat on a pillar beside the glowing bar); a still shot: detail + highlights
  const norm = (a: Float64Array) => { const m = Math.max(...a); return m > 0 ? a.map(v => v / m) : a; }, [nm, ne, ng] = [norm(moving), norm(edge), norm(glow)];
  const wt = nm.map((_, x) => (strong ? nm[x] : 0.5 * ne[x]) + 1.2 * ng[x]), k = Math.max(1, Math.round(w * Math.min(1, win)));
  let best = 0, at = 0, sum = 0;
  for (let x = 0; x < w; x++) { sum += wt[x] - (x >= k ? wt[x - k] : 0); if (x >= k - 1 && sum > best) { best = sum; at = x - k + 1; } }
  return best > 0 ? Math.round(((at + k / 2) / w) * 100) / 100 : 0.5;
}
/** subjectX of a time range of a file (2 frames at 30 / 70 %, 96 px wide, grey); win from the source's aspect (9:16 window). */
export function subjectXOf(file: string, a: number, b: number, srcW: number, srcH: number): number {
  const W = 96, H = Math.max(2, Math.round((W * srcH) / Math.max(1, srcW) / 2) * 2);
  const grab = (t: number) => spawnSync('ffmpeg', ['-v', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'], {maxBuffer: 1 << 24, timeout: 60000}).stdout as Buffer;
  const f1 = grab(a + (b - a) * 0.3), f2 = grab(a + (b - a) * 0.7);
  if (!f1?.length || f1.length !== W * H || f2?.length !== W * H) return 0.5;
  return subjectX(f1, f2, W, H, (srcH * 9) / 16 / Math.max(1, srcW));
}
/** Deterministic motion score of a time range (qwen3-vl's quality was 7 on every shot of two videos, so the hook shot is picked with this). */
export const motionOf = (file: string, a: number, b: number): number => statsOf(file, a, b).motion;

/** Pure, A5.21: would a scrolling thumb stop here? 0-10 from motion (half: a static wide ~6, a pour ~25), luma contrast and colourfulness (a quarter each).
 *  shortcut: no face/subject signal (no free cheap detector in the pipeline); the vision model's quality stays the usable/not gate. */
export function stopScore(s: ShotStats): number {
  const c = (x: number) => Math.min(1, Math.max(0, x));
  return Math.round(10 * (0.5 * c((s.motion - 4) / 20) + 0.25 * c((s.contrast - 30) / 120) + 0.25 * c(s.colour / 40)) * 10) / 10;
}
/** A shot below this is weak: never the hook, flagged by the visuals gate on beat 1. */
export const WEAK_STOP = 3;
/** Pure: the strongest usable-looking shot of a list (highest stop, then motion). */
export const strongest = (shots: Shot[]): Shot | undefined => [...shots].sort((a, b) => (b.stop ?? 0) - (a.stop ?? 0) || (b.motion ?? 0) - (a.motion ?? 0))[0];
export type ShotList = {videoId: string; file: string; w: number; h: number; shots: Shot[]};
/** Pure: a source's best moments for the hook (5f): the top `n` usable shots (no burned-in text, quality >= 4) by scroll-stop, then motion,
 *  never two neighbours (one moment, not one moment cut in two), each list's own (`v`) in a mix. */
export function bestMoments(shots: Shot[], n = 3): Shot[] {
  const out: Shot[] = [];
  for (const s of [...shots].filter(x => !x.text && x.quality >= 4).sort((a, b) => (b.stop ?? 0) - (a.stop ?? 0) || (b.motion ?? 0) - (a.motion ?? 0))) {
    if (out.some(o => o.v === s.v && Math.abs(o.n - s.n) <= 1)) continue;
    out.push(s); if (out.length >= n) break;
  }
  return out;
}

/** Pure: several sources' shot lists -> one list (videoId "mix"), shots renumbered 1..n in source-then-time order and tagged with their videoId. */
export function mixLists(lists: ShotList[]): ShotList {
  const shots = lists.flatMap(l => l.shots.map(s => ({...s, v: l.videoId}))).map((s, i) => ({...s, n: i + 1}));
  return {videoId: 'mix', file: '', w: lists[0]?.w ?? 0, h: lists[0]?.h ?? 0, shots};
}

const run = (cmd: string, args: string[]) => spawnSync(cmd, args, {encoding: 'utf8', maxBuffer: 64 << 20, timeout: 600000});
export const probe = (f: string) => { const [w, h, d] = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'default=nw=1:nk=1', f]).stdout.trim().split('\n').map(Number); return {w, h, dur: d}; };

/** Scene cuts (s) found by ffmpeg (scene score > 0.3, the threshold the refs were measured with). */
export function cutsOf(file: string): number[] {
  const r = run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-an', '-vf', "scale=320:-2,select='gt(scene,0.3)',showinfo", '-f', 'null', '-']);
  return [...r.stderr.matchAll(/pts_time:([0-9.]+)/g)].map(m => +m[1]);
}

/** Pure: cut times -> pieces of 1-5 s (shorter ones merged into the one before, longer ones split evenly), at most `max`, spread over the video. */
export function pieces(cuts: number[], dur: number, max = 36): [number, number][] {
  const bounds = [0, ...cuts.filter(t => t > 0 && t < dur), dur], out: [number, number][] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const [a, b] = [bounds[i], bounds[i + 1]];
    if (b - a < 1) { if (out.length) out[out.length - 1][1] = b; else bounds[i + 1] = a; continue; } // a flash frame joins its neighbour
    const k = Math.max(1, Math.round((b - a) / 3.5));
    for (let j = 0; j < k; j++) out.push([a + ((b - a) * j) / k, a + ((b - a) * (j + 1)) / k]);
  }
  const r = (x: number) => Math.round(x * 100) / 100;
  const keep = out.length <= max ? out : Array.from({length: max}, (_, i) => out[Math.floor((i * out.length) / max)]);
  return keep.map(([a, b]) => [r(a), r(b)]);
}

const host = () => (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
/** One JSON answer from the local vision model about some frames (withOllamaLock, keep_alive 30s). */
async function askVlm(model: string, prompt: string, pngs: string[], who: string): Promise<any> {
  const res = await withOllamaLock(who, () => fetch(`${host()}/api/chat`, {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(240000),
    body: JSON.stringify({model, stream: false, keep_alive: '30s', format: 'json', think: false, options: {temperature: 0.1}, messages: [{role: 'user', content: prompt, images: pngs.map(p => fs.readFileSync(p).toString('base64'))}]})}));
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  return JSON.parse(String(((await res.json()) as any).message?.content ?? '{}'));
}

/** Before minutes of shot listing: 3 frames (25/50/75% of the downloaded part) -> one vision answer: real camera footage?, scroll-stop 0-10 for the
 *  topic, watermark. Cached next to the download (peek.json, keyed by model + topic). `vision` replaces the model call (tests). */
export async function peekVideo(file: string, topic: string, o: {vision?: (prompt: string, pngs: string[]) => Promise<any>; model?: string} = {}): Promise<Peek> {
  const cf = path.join(path.dirname(file), 'peek.json'), model = o.model ?? (o.vision ? 'stub' : await resolveVlm());
  if (!model) throw new Error('no vision model: start Ollama and `ollama pull qwen3-vl:8b-instruct`');
  let cache: Record<string, Peek> = {};
  try { cache = JSON.parse(fs.readFileSync(cf, 'utf8')); } catch { /* first peek */ }
  const key = `${model}|${topic}|v3`; // v3: action/surprise/scale asked too, no example numbers in the prompt
  if (cache[key]) return cache[key];
  const {dur} = probe(file), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-peek-'));
  try {
    const pngs = [0.25, 0.5, 0.75].map((p, k) => { const f = path.join(tmp, `${k}.png`); run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', ((dur || 0) * p).toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=384:-2', f]); return f; }).filter(f => fs.existsSync(f));
    const prompt = `These ${pngs.length} frames come from the start, middle and end of one YouTube video found for a vertical Short about: "${topic}".
"real" = true only if it is real camera footage of the physical world (false for video games, Minecraft, animation, CGI, slideshows, title cards, screen recordings).
"stop" 0-10 = would a viewer scrolling past STOP for these pictures on this topic ("I have never seen this"): 9-10 rare real spectacle (molten metal, giant machine, extreme nature), 5 on topic but ordinary, 0 not this topic.
"action" 0-10 = how much visibly happens (0 static scene, 10 violent motion: crashing, pouring, exploding, racing). "surprise" 0-10 = how unusual (0 everyday, 10 almost nobody has seen this). "scale" 0-10 = how extreme the size or force (0 small/ordinary, 10 giant machine, storm, record).
"logo" = the words of a watermark, channel logo or @handle in the picture, "" if none (ignore camera timestamps). "what" = what the frames show, max 15 words.
Reply with JSON only: {"real": true or false, "stop": 0-10, "action": 0-10, "surprise": 0-10, "scale": 0-10, "logo": "", "what": "..."}`; // no example numbers: qwen3-vl copied "5" into every field
    const j = await (o.vision ? o.vision(prompt, pngs) : askVlm(model, prompt, pngs, 'commentary-peek'));
    const n10 = (v: unknown) => Math.min(10, Math.max(0, Math.round(Number(v) || 0)));
    const p: Peek = {real: j?.real === true, stop: n10(j?.stop), action: n10(j?.action), surprise: n10(j?.surprise), scale: n10(j?.scale), logo: typeof j?.logo === 'string' ? j.logo.trim().slice(0, 40) : '', what: String(j?.what ?? '').trim().slice(0, 120), model};
    cache[key] = p; fs.writeFileSync(cf, JSON.stringify(cache, null, 1));
    return p;
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
}
/** The shot prompt: one concrete subject + what it does, what differs from the shot before (qwen3-vl called 14 of 17 cm-forge shots
 *  "worker operates forging press, glowing metal"), no vague verbs. Exported for the test. */
// (2026-12-02: giving the previous shot's words made qwen3-vl repeat them; a "place" field was the same on every shot: both dropped)
export const describePrompt = (n: number, _prev = '') => `These ${n} frames are the start and end of ONE shot of a real video, in order.
"objects" = up to 4 things you can clearly see, each named exactly as "<colour or state> <material> <thing>" (what it really is in THESE frames, not a guess).
"subject" = which of them the eye goes to first (the biggest, brightest or moving one; a person only if nothing else stands out).
"action" = what the subject visibly DOES or how it CHANGES from the first to the last frame, with a concrete verb and into / onto / out of WHAT (squashed flat by the press, pours into the mold, tips over, spins, sparks fly, slides into the furnace, rises, is cut) - never "operates", "works on", "handles", "is shown", "moves forward". Nothing changes: "stays still".
"text" = true if burned-in captions, subtitles or a title card cover part of the picture (ignore small logos); "quality" 0-10 = how clear and interesting: 9 = sharp, well lit, something striking happens; 6 = clear picture, calm moment; 3 = dark, blurry or shaky; 0 = black or unreadable; "logo" = the words of a watermark, channel logo or @handle in the picture, "" if none.
Reply with JSON only: {"objects": ["..."], "subject": "...", "action": "...", "text": false, "quality": <0-10 by the scale above>, "logo": ""}`;
// 12-02: the template said "quality": 0 and qwen3-vl copied it (tornado chase: 36 shots q0-q3, "0 usable shots", every commentary topic fell back to stock)
/** Pure: the model's answer -> the shot's description fields ("subject action, place"); older answers with "shot" still parse. */
export function parseDescribe(j: any): Omit<Shot, 'n' | 'start' | 'end'> {
  const s = (k: string) => String(j?.[k] ?? '').trim().replace(/\.$/, '');
  const others = [...new Set((Array.isArray(j?.objects) ? j.objects : []).map((o: unknown) => String(o).trim()))].filter((o): o is string => !!o && !s('subject').toLowerCase().includes(String(o).toLowerCase())).slice(0, 3);
  const desc = j?.subject ? `${s('subject')} ${s('action')}${others.length ? `; also ${others.join(', ')}` : ''}`.replace(/\s+/g, ' ').trim() : s('shot');
  const x = Number(j?.x);
  return {desc, x: Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0.5, text: j?.text === true, quality: Math.min(10, Math.max(0, Math.round(Number(j?.quality) || 0))), ...(typeof j?.logo === 'string' && j.logo.trim() ? {logo: j.logo.trim().slice(0, 40)} : {})};
}
async function describe(model: string, pngs: string[], prev = ''): Promise<Omit<Shot, 'n' | 'start' | 'end'>> {
  return parseDescribe(await askVlm(model, describePrompt(pngs.length, prev), pngs, 'commentary-shots'));
}

export async function shotList(file: string, videoId: string, out: string, o: {log?: (m: string) => void; max?: number} = {}): Promise<ShotList> {
  const {w, h, dur} = probe(file);
  let list: ShotList = {videoId, file: path.relative(path.dirname(out), file), w, h, shots: []};
  try { const c = JSON.parse(fs.readFileSync(out, 'utf8')); if (c.videoId === videoId) list = {...c, w, h}; } catch { /* first run */ }
  const ps = pieces(cutsOf(file), dur, o.max);
  if (list.shots.length >= ps.length) { // older lists: add the motion + scroll-stop scores (ffmpeg only, ~1 s a shot)
    if (list.shots.some(s => s.motion === undefined || s.stop === undefined)) { list.shots = list.shots.map(s => { if (s.motion !== undefined && s.stop !== undefined) return s; const st = statsOf(file, s.start, s.end); return {...s, motion: s.motion ?? st.motion, stop: stopScore(st)}; }); fs.writeFileSync(out, `${JSON.stringify(list, null, 1)}\n`); }
    if (list.shots.length > 2 && list.shots.every(s => s.x === 0.5)) { list.shots = list.shots.map(s => ({...s, x: subjectXOf(file, s.start, s.end, w, h)})); fs.writeFileSync(out, `${JSON.stringify(list, null, 1)}\n`); } // the model's x, always 0.5: measure it
    return list;
  }
  const model = await resolveVlm();
  if (!model) throw new Error('no vision model: start Ollama and `ollama pull qwen3-vl:8b-instruct`');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-shots-'));
  try {
    for (let i = list.shots.length; i < ps.length; i++) {
      const [a, b] = ps[i];
      const pngs = [0.2, 0.8].map((p, k) => { const f = path.join(tmp, `${i}-${k}.png`); run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', (a + (b - a) * p).toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=384:-2', f]); return f; }).filter(f => fs.existsSync(f));
      let d: Omit<Shot, 'n' | 'start' | 'end'> = {desc: '(not described)', x: 0.5, text: false, quality: 0};
      for (let k = 0; k < 2; k++) try { d = await describe(model, pngs, list.shots.at(-1)?.desc ?? ''); break; } catch (e) { o.log?.(`shot ${i + 1}: ${(e as Error).message.slice(0, 80)}`); }
      const st = statsOf(file, a, b);
      list.shots.push({n: i + 1, start: a, end: b, ...d, x: subjectXOf(file, a, b, w, h), motion: st.motion, stop: stopScore(st)}); // x measured, not the model's 0.5
      o.log?.(`shot ${i + 1}/${ps.length} ${a.toFixed(1)}-${b.toFixed(1)} s q${d.quality}${d.text ? ' TEXT' : ''}: ${d.desc}`);
      fs.writeFileSync(out, `${JSON.stringify(list, null, 1)}\n`);
    }
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
  return list;
}
