import fs from 'node:fs';
import {bedBpm, musicOffset, snapCuts} from './beatSnap.js';
import {episodeDir, loadEpisode, type Scene} from '../schema.js';
import type {Timings} from '../pipeline/tts.js';
import {sfxForShot} from './sfxMap.js';
import {FILL_GAP, fillInterrupts} from './interrupts.js';
import {pickOverlay} from './overlay.js';
import {focusOnScreen} from '../blender/screen.js';
import {fbCuts} from '../fullbleed/cuts.js';
import {boundaryKinds, densityOf, moodOfTopic, pickStickers, type StickerItem} from './graphics.js';
import {hookLine, keyWord} from '../fx/hookText.js';
import {pacingFix} from './pacing.js';
const LOTTIE = new URL('../../assets/lottie/', import.meta.url).pathname;
let stickerCache: StickerItem[] | undefined;
/** assets/lottie/manifest.json items whose file is on this machine (files are fetched by scripts/assets/lottie.ts, gitignored) */
const STICKERS = () => stickerCache ??= (() => { try { return (JSON.parse(fs.readFileSync(`${LOTTIE}manifest.json`, 'utf8')).items as StickerItem[]).filter(x => fs.existsSync(LOTTIE + x.file)).map(x => ({...x, file: `lottie/${x.file}`})); } catch { return []; } })();
import type {EpisodeDecisions, History, HistoryEntry, SceneDecision, SfxCue} from './types.js';

import {ACCENT_HEX as ACCENTS} from '../accents.js';
import {loadChannel} from '../channel/channel.js';
import {formatFor} from '../engine/formats.js';
import {retentionWeights} from '../analytics/summary.js';
export {ACCENTS};
const BACKGROUNDS = ['plain', 'grid', 'dots', 'vignette'] as const;
const CAPTIONS = ['bar', 'pill', 'outline'] as const;
const INTROS = ['ink_draw', 'pop', 'slide'] as const;
const MOODS = ['calm', 'curious', 'tense', 'upbeat', 'warm', 'serious'] as const;
const CAMERAS = ['static', 'slow_push', 'slow_pull', 'pan_left', 'pan_right', 'drift'];
/** shorts-pro profile (docs/REFERENCE-ANALYSIS.md): full-bleed look or native Shorts get camera-move transitions, minimal tails (no pause above ~0.4 s) and a hook inside 1.5 s. */
const PRO_TRANSITIONS = ['slide', 'zoom_through', 'whip', 'circle_reveal'];
const TRANSITIONS = ['cut', 'slide', 'wipe_ink', 'circle_reveal', 'zoom_through', 'paper_flip', 'whip', 'light_leak', 'tear'];

const LAYOUTS: Record<string, string[]> = {
  title: ['center', 'closeup'],
  talk: ['center', 'keyword_side', 'closeup', 'over_shoulder'],
  big_number: ['center', 'char_left', 'char_right'],
  chart: ['char_left', 'char_right', 'char_corner', 'fullscreen'],
  compare: ['split', 'split_char_center'],
  before_after: ['split', 'split_char_center'],
  timeline: ['char_corner', 'fullscreen'],
  list: ['char_left', 'char_right', 'center_list'],
  table: ['char_corner', 'fullscreen'],
  checklist: ['char_left', 'char_right'],
  stats: ['center', 'char_corner'],
};

const POSE_BY_EMOTION: Record<string, string[]> = {
  neutral: ['neutral', 'reading', 'explain_dir'],
  smug: ['smug', 'thumbs_up'],
  worried: ['worried', 'sweating'],
  shocked: ['shocked', 'sweating'],
  happy: ['happy', 'thumbs_up'],
  excited: ['excited', 'counting_money'],
  thinking: ['thinking', 'reading', 'writing'],
  explaining: ['explain_dir', 'pointing_up'],
  angry: ['angry', 'facepalm'],
  sad: ['sad'],
  confused: ['confused', 'thinking'],
  sweating: ['sweating', 'worried'],
};

// ---------- seeded randomness ----------
function hash(str: string): number {
  let h = 2166136261;
  for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(items: T[], score: (x: T) => number, rand: () => number): T {
  const w = items.map(i => Math.max(score(i), 0.0001));
  const total = w.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let i = 0; i < items.length; i++) { r -= w[i]; if (r <= 0) return items[i]; }
  return items[items.length - 1];
}
const noise = (rand: () => number) => 0.75 + rand() * 0.5;

// ---------- content-fit rules ----------
const surprising = (s: Scene) =>
  s.type === 'big_number' || ['shocked', 'excited', 'angry'].includes(s.emotion);

const musicDir = new URL('../../assets/music/', import.meta.url).pathname;
/** Bed file for a mood (calm = the original pad), null when that file is not installed. */
/** Procedural beds (scripts/music/gen.ts) are `<mood>-<n>.mp3`; the seed picks one, the old ambient beds are the fallback. */
const moodTrack = (mood: string, r: () => number = () => 0) => {
  const beds = fs.existsSync(musicDir) ? fs.readdirSync(musicDir).filter(f => f.startsWith(`${mood}-`) && f.endsWith('.mp3')).sort() : [];
  if (beds.length) return beds[Math.floor(r() * beds.length)];
  const f = mood === 'calm' ? 'ambient-pad.mp3' : `ambient-${mood}.mp3`;
  return fs.existsSync(musicDir + f) ? f : null;
};

function fitLayout(layout: string, s: Scene): number {
  if (s.type === 'big_number' && s.emotion === 'shocked' && layout === 'center') return 1.6;
  if (s.type === 'talk' && s.quote) return layout === 'keyword_side' ? 8 : 0.05; // quote card lives in the keyword_side content box
  if (s.type === 'talk' && s.emphasis.length && layout === 'keyword_side') return 1.8;
  if (s.type === 'talk' && ['worried', 'sad', 'sweating'].includes(s.emotion) && layout === 'closeup') return 1.6;
  if (s.type === 'chart' && layout === 'fullscreen') return 0.7;
  if (s.type === 'title' && layout === 'closeup') return 0.8;
  return 1;
}
type Pace = 'punchy' | 'normal' | 'explain';
/** Pace class from word timestamps: sentence length (split on . ! ?) and speaking rate. */
export function paceOf(words: {w: string}[], speechDur: number): Pace {
  if (!words.length || speechDur <= 0) return 'normal';
  const sentences = Math.max(1, words.filter(w => /[.!?…]["')\]]*$/.test(w.w)).length);
  const avg = words.length / sentences;
  const wps = words.length / speechDur;
  if (avg <= 9 || (wps > 3.4 && avg <= 12)) return 'punchy';
  if (avg >= 18 || (wps < 2.2 && avg >= 14)) return 'explain';
  return 'normal';
}
function paceCamera(cam: string, pace: Pace): number {
  if (pace === 'punchy') return cam === 'static' ? 1.5 : cam === 'drift' ? 0.6 : 1;
  if (pace === 'explain') return cam === 'drift' || cam === 'slow_pull' || cam === 'slow_push' ? 1.4 : cam === 'static' ? 0.7 : 0.9;
  return 1;
}
const HOOK_EMOTIONS = ['shocked', 'excited'];
const OUTRO_TAIL = 0.7;
const MIN_TAIL = 0.2;
// Shorts: the next scene's voice follows after ~0.08 s (refs A-F have ~0% pause share; 0.3 s per boundary made ours 19-27%)
const SHORT_TAIL = 0.06, SHORT_LEAD = 0.02;
/** A beat of silence before the payoff line (the scene flagged `payoff`, else the last one): the one pause that lands the ending. */
export const PAYOFF_BEAT = 0.4;
export const payoffIndex = (scenes: {payoff?: boolean}[]) => { const i = scenes.findIndex(s => s.payoff); return i >= 0 ? i : scenes.length - 1; };
export const itemGap = (speechDur: number, n: number) => Math.max(speechDur * 0.85 / n, 1.1);
// // unvoiced list/timeline items must stay readable even when the narration is just "Three tips."
const JCUT = 0.3;
const MAX_STILL = 4.5;
/** Longest picture hold for a scene type: retention weights (0.9-1.1, empty until 3 curves) shorten it for types viewers leave on. */
export const stillLimit = (type: string, w: Record<string, number>) => MAX_STILL * Math.min(1.1, Math.max(0.9, w[type] ?? 1));
/** A channel's fixed accent colour (brand preset), if it names a known accent. */
export function channelAccent(channelId: string | undefined): string | null {
  try { const a = loadChannel(channelId ?? 'default').accent; return a && a in ACCENTS ? a : null; } catch { return null; }
}
function fitCamera(cam: string, s: Scene): number {
  if (['list', 'chart', 'timeline', 'table', 'checklist', 'stats'].includes(s.type)) return cam === 'static' || cam === 'slow_push' ? 1.5 : cam === 'drift' ? 0.4 : 0.8;
  if (s.type === 'compare' || s.type === 'before_after') return cam === 'static' ? 1.4 : cam.startsWith('pan') ? 0.3 : 0.9;
  if (surprising(s)) return cam === 'slow_push' ? 1.8 : cam === 'static' ? 0.5 : 0.9;
  if (['worried', 'sad'].includes(s.emotion)) return cam === 'slow_push' ? 1.6 : 0.8;
  if (s.emotion === 'happy' || s.emotion === 'smug') return cam === 'slow_pull' || cam === 'drift' ? 1.4 : 1;
  return 1;
}
function fitTransition(tr: string, s: Scene, prev?: Scene): number {
  if (tr === 'zoom_through' && s.type === 'big_number') return 1.8;
  if (tr === 'circle_reveal' && s.type === 'title') return 1.5;
  if (tr === 'paper_flip' && s.type === 'list') return 1.5;
  if (tr === 'wipe_ink' && (s.type === 'chart' || s.type === 'timeline')) return 1.5;
  if (tr === 'paper_flip' && s.type === 'before_after') return 1.6;
  if (tr === 'slide' && (s.type === 'table' || s.type === 'checklist')) return 1.5;
  if (tr === 'whip' && (s.type === 'talk' || s.type === 'checklist')) return 1.3;
  if (tr === 'light_leak' && (s.type === 'title' || s.emotion === 'happy' || s.emotion === 'excited')) return 1.5;
  if (tr === 'tear' && (s.emotion === 'angry' || s.emotion === 'shocked' || s.type === 'before_after')) return 1.5;
  if (tr === 'zoom_through' && s.type === 'stats') return 1.5;
  if (tr === 'circle_reveal' && s.type === 'compare') return 1.3;
  if (tr !== 'cut' && prev && prev.type === s.type && ['chart', 'list', 'table', 'checklist'].includes(s.type)) return tr === 'slide' ? 0.6 : 1; // same-type neighbours: the cut already reads as the same family
  if (tr === 'cut' && prev?.type === 'talk' && s.type === 'talk') return 2;
  return 1;
}

// ---------- history ----------
const HISTORY_PATH = new URL('../../data/history.json', import.meta.url).pathname;
export function loadHistory(): History {
  // MASCOT_HISTORY: tests run without the real history
  try { return JSON.parse(fs.readFileSync(process.env.MASCOT_HISTORY ?? HISTORY_PATH, 'utf8')); } catch { return {episodes: []}; }
}
const N_RECENT = 5;
/** Same-channel entries only (missing channel = 'default'), excluding the episode itself. */
export function recentForChannel(history: History, channel: string, selfId: string, n = N_RECENT): HistoryEntry[] {
  return history.episodes.filter(e => e.id !== selfId && (e.channel ?? 'default') === channel).slice(-n);
}

function freqPenalty(value: string, field: keyof HistoryEntry, recent: HistoryEntry[]) {
  const n = recent.filter(e => e[field] === value).length;
  return 1 / (1 + 0.7 * n);
}
function sceneFreqPenalty(value: string, field: 'layout' | 'camera' | 'transition' | 'pose', recent: HistoryEntry[]) {
  const all = recent.flatMap(e => e.scenes);
  if (!all.length) return 1;
  const n = all.filter(s => s[field] === value).length;
  return 1 / (1 + 2.5 * (n / all.length));
}
function trigrams(entries: HistoryEntry[]): Set<string> {
  const set = new Set<string>();
  for (const e of entries) {
    for (let i = 0; i + 2 < e.scenes.length; i++) {
      set.add(e.scenes.slice(i, i + 3).map(s => `${s.type}|${s.layout}|${s.camera}`).join('>'));
    }
  }
  return set;
}

// ---------- element timing ----------
const STOP = new Set(['with', 'your', 'that', 'this', 'from', 'what', 'have', 'they', 'will']);
const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9$%]/g, '');
function findWord(text: string, words: {w: string; start: number}[]): number | null {
  const keys = text.split(/\s+/).map(norm).filter(k => k.length >= 4 && !STOP.has(k));
  for (const k of keys) {
    const hit = words.find(w => norm(w.w) === k);
    if (hit) return hit.start;
  }
  return null;
}

export async function direct(idArg: string, opts: {final: boolean; weights?: Record<string, number>}) {
  const ep = loadEpisode(idArg);
  const pro = ep.look === "fullbleed" || ep.format === "short";
  const is3dEp = ep.style?.format === '3d', density = densityOf(ep.style?.graphics), sfxOn = ep.style?.sfx !== false;
  // footage boundaries by style.transitions (default mixed: a camera move on about every 2nd cut, never the same twice); 3d clips cut hard in fbCuts
  const fbBase = ep.look === 'fullbleed' ? fbCuts(ep.scenes, []).map(k => (is3dEp ? 'cut' : k)) : null;
  const weights = opts.weights ?? retentionWeights();
  const dir = episodeDir(ep.id);
  const timings: Timings = JSON.parse(fs.readFileSync(`${dir}build/timings.json`, 'utf8'));
  // 3D Short: the camera move into each beat from the kept Blender spec (docs/BLENDER.md); none yet = all glide (silent)
  const spec3d = (() => { try { return JSON.parse(fs.readFileSync(`${dir}blender/spec.json`, 'utf8')); } catch { return undefined; } })();
  const moves3d: (string | undefined)[] = spec3d?.beats?.map((b: {move?: string}) => b.move) ?? [];
  const fbKinds = fbBase ? boundaryKinds(fbBase, ep.style?.transitions ?? 'mixed', hash(ep.id), moves3d) : null;
  const stickerUsed = new Map<string, number>(), stickerState = {lastAt: -99, lastTag: ''};
  // what each 3d beat shows (lines.json see) and the words that name the video's own subject (title + focus ids): no sticker for those
  const see3d: (string | undefined)[] = (() => { try { return JSON.parse(fs.readFileSync(`${dir}lines.json`, 'utf8')).lines.map((l: {see?: string}) => l.see); } catch { return []; } })();
  const focus3d: (string | undefined)[] = (() => { try { return JSON.parse(fs.readFileSync(`${dir}blender/plan.json`, 'utf8')).beats.map((b: {focus?: string}) => b.focus); } catch { return []; } })();
  const subjectWords = new Set([...ep.title.toLowerCase().split(/\W+/), ...focus3d.map(f => (f ?? '').toLowerCase())].flatMap(w => w.length >= 3 ? [w, w.replace(/s$/, ''), `${w.replace(/s$/, '')}s`] : []));
  const history = loadHistory();
  const recent = recentForChannel(history, ep.channel, ep.id);
  const rand = rng(hash(`${ep.id}:${ep.seed}`));

  // --- episode level ---
  const last3Accents = recent.slice(-3).map(e => e.accent);
  const accent = channelAccent(ep.channel) ?? pick(Object.keys(ACCENTS), a => (last3Accents.includes(a) ? 0.03 : 1) * noise(rand), rand);
  const background = pick([...BACKGROUNDS], b => freqPenalty(b, 'background', recent) * noise(rand), rand);
  const capPrefs = (() => { try { return loadChannel(ep.channel).captions; } catch { return undefined; } })();
  const captionStyle = capPrefs?.style ?? pick([...CAPTIONS], c => freqPenalty(c, 'captionStyle', recent) * noise(rand), rand);
  const intro = pick([...INTROS], c => freqPenalty(c, 'intro', recent) * noise(rand), rand);
  // emotion arc: the closing third counts 1.5x (the bed should land on how the video ends)
  const arc = (set: string[]) => ep.scenes.reduce((n, s, i) => n + (set.includes(s.emotion) ? (i >= ep.scenes.length * 2 / 3 ? 1.5 : 1) : 0), 0);
  const tense = arc(['worried', 'angry', 'shocked', 'sweating', 'sad']);
  const upbeat = arc(['happy', 'excited', 'smug']);
  const curious = arc(['thinking', 'confused', 'explaining']);
  const topicMood = moodOfTopic(`${ep.title} ${ep.scenes[0]?.narration ?? ''}`);
  const mood = formatFor(ep.style).musicMood ?? pick([...MOODS], m => {
    const fit = m === 'tense' ? 1 + tense : m === 'upbeat' ? 1 + upbeat : m === 'curious' ? 1 + curious * 0.6 : m === 'serious' ? 0.8 + tense * 0.5 : m === 'warm' ? 1 + upbeat * 0.3 : 1.5;
    return fit * (m === topicMood ? 4 : 1) * freqPenalty(m, 'music', recent) * noise(rand); // the topic's tone weighs most (sound design: mood per video)
  }, rand);

  // --- scene level ---
  const hookSignal = ep.scenes.slice(0, 2).some(s => s.type === 'big_number' || HOOK_EMOTIONS.includes(s.emotion));
  const seenTri = trigrams(recent);
  const treat: {type: string; layout: string; camera: string}[] = [];
  const decided: SceneDecision[] = [];
  let cursor = 0;
  const payoffAt = payoffIndex(ep.scenes);
  let sfxVariantLast: Record<string, number[]> = {}, lastObjSfx = -9, lastWhoosh = -9, lastWordOverlay = -9, lastArrowOverlay = -9;
  let prevPose = '';

  ep.scenes.forEach((s, i) => {
    const prev = decided[i - 1];
    const prevScene = ep.scenes[i - 1];
    const tm = timings.scenes[i];

    const tmWords = tm.words.map(w => ({w: w.w}));
    const pace = paceOf(tmWords, tm.end - tm.start);
    const isHook = i === 0;

    // layout + camera chosen jointly so the n-gram penalty can see the combo
    const combos = (LAYOUTS[s.type] ?? ['center']).flatMap(l => CAMERAS.map(c => ({l, c})));
    const combo = pick(combos, ({l, c}) => {
      if (s.layout && l !== s.layout) return 0;
      if (s.camera && c !== s.camera) return 0;
      let sc = fitLayout(l, s) * fitCamera(c, s) * paceCamera(c, pace) * noise(rand);
      if (isHook && hookSignal) {
        if (l === 'closeup') sc *= 2;
        if (c === 'slow_push') sc *= 2;
      } else if (isHook && c === 'static') sc *= 0.6;
      if (prev && prev.layout === l) sc *= s.layout ? 0.15 : 0.001; // practically never the same layout twice (a single-layout type still falls back to it)
      if (prev && prev.camera === c && c !== 'static') sc *= s.camera ? 0.5 : 0; // the same camera move twice in a row reads as a loop
      if (prev && prev.charSide !== 'center' && sideOf(l) === prev.charSide) sc *= 0.5;
      sc *= sceneFreqPenalty(l, 'layout', recent) * sceneFreqPenalty(c, 'camera', recent);
      if (i >= 2) {
        const tri = [...treat.slice(-2), {type: s.type, layout: l, camera: c}].map(x => `${x.type}|${x.layout}|${x.camera}`).join('>');
        if (seenTri.has(tri)) sc *= 0.2;
      }
      return sc;
    }, rand);
    treat.push({type: s.type, layout: combo.l, camera: combo.c});
    const charSide = sideOf(combo.l);

    const transition = i === 0 ? 'cut' : pick(TRANSITIONS, t => {
      if (s.transition && t !== s.transition) return 0;
      if (pro && !PRO_TRANSITIONS.includes(t)) return 0; // shorts-pro: camera-move transitions only, no hard cuts, no paper/ink effects
      let sc = fitTransition(t, s, prevScene) * noise(rand) * sceneFreqPenalty(t, 'transition', recent);
      if (prev && prev.transition === t) sc *= s.transition ? 0.1 : 0; // never the same transition twice in a row unless the author pinned it
      return sc;
    }, rand);

    // pose from emotion + direction
    const dirPose = charSide === 'left' ? 'explain_right' : 'explain_left';
    const cands = (POSE_BY_EMOTION[s.emotion] ?? ['neutral']).map(p => (p === 'explain_dir' ? dirPose : p));
    const pose = s.pose ?? pick(cands, p => (p === prevPose ? 0.1 : 1) * sceneFreqPenalty(p, 'pose', recent) * noise(rand), rand);
    prevPose = pose;

    // timing (relative to scene start)
    const speechDur = tm.end - tm.start;
    const lead = i === 0 ? (pro ? 0.15 : 0.3) : (ep.format === 'short' ? SHORT_LEAD : 0.1) - JCUT + (i === payoffAt ? PAYOFF_BEAT : 0); // J-cut: narration starts JCUT s before the picture cut (the transition midpoint); the tail below pays it back
    const words = tm.words.map(w => ({w: w.w, start: w.start - tm.start + lead, end: w.end - tm.start + lead}));
    const speechEnd = lead + speechDur;
    let elements: number[] = [];
    let tail = MIN_TAIL;
    if (s.type === 'list') {
      const matched = s.items.map(it => findWord(it, words));
      elements = matched.map((m, k) => m ?? lead + 0.3 + k * itemGap(speechDur, s.items.length)); // unmatched items land during speech, not after it
      tail = 0.3;
    } else if (s.type === 'compare') {
      const l = findWord(s.left.title, words) ?? lead + speechDur * 0.3;
      const r = findWord(s.right.title, words) ?? Math.max(l + 0.8, lead + speechDur * 0.65);
      elements = [l, r];
      tail = 0.3;
    } else if (s.type === 'before_after') {
      const l = findWord(s.before.title, words) ?? lead + speechDur * 0.3;
      const r = findWord(s.after.title, words) ?? Math.max(l + 0.8, lead + speechDur * 0.65);
      elements = [l, r];
      tail = 0.3;
    } else if (s.type === 'timeline') {
      elements = s.events.map((e, k) => findWord(e.when, words) ?? findWord(e.what, words) ?? lead + 0.3 + k * itemGap(speechDur, s.events.length));
      tail = 0.3;
    } else if (s.type === 'table') {
      elements = s.rows.map((r, k) => findWord(r[0], words) ?? lead + 0.5 + k * itemGap(speechDur, s.rows.length));
      tail = 0.3;
    } else if (s.type === 'checklist') {
      elements = s.steps.map((st, k) => findWord(st, words) ?? lead + 0.4 + k * itemGap(speechDur, s.steps.length));
      tail = 0.3;
    } else if (s.type === 'stats') {
      // each counter lands (counting stops) on its label word, else spread across the speech; 1.6 s of counting before it
      elements = s.stats.map((st, k) => Math.max(1.9, findWord(st.label, words) ?? lead + 1.6 + k * itemGap(speechDur, s.stats.length)));
      elements = elements.map((e, k) => (k > 0 ? Math.max(e, elements[k - 1] + 0.5) : e));
      tail = 0.5;
    } else if (s.type === 'chart') {
      elements = [lead + 0.5, Math.max(speechEnd, lead + 1.8)];
      tail = 0.35;
    } else if (s.type === 'big_number') {
      const cs = pro ? 0.4 : 0.7;
      elements = [cs, cs + (pro ? 1.3 : 2.2)]; // shorts-pro: a quick count, no 2 s of silence
      tail = Math.min(0.8, Math.max(0.3, elements[1] + 0.3 - speechEnd));
    } else if (s.type === 'title') tail = 0.25;
    else tail = pace === 'punchy' ? MIN_TAIL : pace === 'explain' ? 0.3 : 0.2;
    // pacing tweak on type tails (never below the minimum tail, so audio is never cut)
    if (s.type !== 'big_number' && s.type !== 'list' && s.type !== 'talk') {
      tail *= pace === 'punchy' ? 0.8 : pace === 'explain' ? 1.2 : 1;
    }
    // pacing curve: fast open (tight tails in the first four beats), breathing room after key numbers, a held beat before the recap/outro
    const nScenes = ep.scenes.length;
    if (i > 0 && i < 4) tail *= 0.6;
    if (s.type === 'big_number' || s.type === 'stats') tail += 0.45;
    else if (s.type === 'chart' || s.type === 'table') tail += 0.2;
    if (i === nScenes - 2 && nScenes > 6) tail += 0.2;
    tail = Math.max(tail, MIN_TAIL);
    if (pro) tail = ep.format === 'short' ? SHORT_TAIL : MIN_TAIL;
    if (i === ep.scenes.length - 1) tail = Math.max(tail, OUTRO_TAIL); // quiet outro: the video never ends on the last syllable
    if (i < ep.scenes.length - 1) tail += JCUT; // next scene's voice starts early, so this scene's picture holds on (L-cut feel)
    // shorts-pro: every element lands while the voice is still speaking, so no scene waits in silence for an animation
    if (pro && elements.length) { const cap = Math.max(lead + 0.3, speechEnd - 0.15); elements = elements.map((e, k) => Math.min(e, cap + k * 0.001)); }
    // whole frames: every scene starts on a frame, so a chunk's frame layout never depends on rounding of earlier scenes (render cache)
    const durSec = Math.ceil(Math.max(speechEnd + tail, elements.length ? Math.max(...elements) + 0.3 + (i < ep.scenes.length - 1 ? JCUT : 0) : 0) * 30 - 1e-6) / 30;

    // punch-ins: emphasis words + surprising numbers
    const punchIns: SceneDecision['punchIns'] = [];
    for (const e of s.emphasis) {
      const first = norm(e.split(/\s+/)[0]);
      const w = words.find(x => norm(x.w) === first);
      if (w) punchIns.push({t: w.start, scale: 1.12, dur: 0.9});
    }
    if (s.type === 'big_number' && ['shocked', 'excited'].includes(s.emotion)) {
      punchIns.push({t: elements[1], scale: 1.18, dur: 1.0});
    }
    // short punchy sentence -> punch-in on the first word
    if (pace === 'punchy' && s.type === 'talk' && !punchIns.some(p => Math.abs(p.t - lead) < 0.6)) {
      punchIns.push({t: round(words[0]?.start ?? lead), scale: 1.08, dur: 0.7});
    }
    let hook: SceneDecision['hook'];
    if (isHook) {
      const atSec = round(Math.min(pro ? 1.2 : 1.8, hookSignal ? lead + 0.2 : lead));
      if (hookSignal && !punchIns.some(p => p.t <= 2)) punchIns.push({t: atSec, scale: 1.14, dur: 0.9});
      hook = {kind: hookSignal ? 'punch_in' : 'slow_open', atSec};
    }
    // pacing: no picture holds more than ~4.5 s without a motion event (scene start, element landing or punch-in): force a soft punch-in in the middle of any longer gap
    for (let guard = 0; guard < 8; guard++) {
      const ev = [0, ...elements, ...punchIns.map(p => p.t), durSec].filter(x => x >= 0).sort((a, b) => a - b);
      let gapAt = -1;
      for (let k = 1; k < ev.length; k++) if (ev[k] - ev[k - 1] > stillLimit(s.type, weights)) { gapAt = k; break; }
      if (gapAt < 0) break;
      const mid = (ev[gapAt] + ev[gapAt - 1]) / 2;
      const starts = words.filter((w, k) => k > 0 && /[.!?]$/.test(words[k - 1].w)).map(w => w.start).filter(t => t > ev[gapAt - 1] + 1 && t < ev[gapAt] - 1);
      const t = starts.length ? starts.reduce((b, x) => (Math.abs(x - mid) < Math.abs(b - mid) ? x : b)) : mid;
      punchIns.push({t: round(t), scale: 1.07, dur: 0.8});
    }
    punchIns.sort((a, b) => a.t - b.t);

    // sfx with variant selection (never the same variant twice in a row per kind)
    const variant = (kind: string) => {
      const last = sfxVariantLast[kind] ?? [];
      const free = [0, 1, 2, 3, 4, 5].filter(x => !last.includes(x)); // never one of the last two variants of this kind (6 variants: leaves 4)
      const v = free[Math.floor(rand() * free.length)] ?? 0;
      sfxVariantLast[kind] = [...last, v].slice(-2);
      return v;
    };
    const sfx: SfxCue[] = [];
    // restrained: a whoosh only on every third cut at most (never back to back), and the beat's own object cue takes its place when it has one
    // full-bleed: the renderer cuts by fbCuts, not by this transition; a hard cut there gets no whoosh
    // shortcut: no matchCut plans here (they need final timings), so a match-cut beat that fbCuts would have moved may still get a whoosh; pass planEpisode's plans if that shows up
    // footage: every camera-move boundary gets its whoosh (mixed transitions move about every 2nd cut), drawn beats keep every 3rd
    const whooshHere = i > 0 && (fbKinds ? fbKinds[i] : transition) !== 'cut' && i - lastWhoosh >= (fbKinds ? 2 : 3);
    if (whooshHere) { sfx.push({t: 0, kind: 'whoosh', variant: variant('whoosh')}); lastWhoosh = i; }
    if (s.type === 'list') elements.forEach(t => sfx.push({t, kind: 'pop', variant: variant('pop')}));
    if (['compare', 'before_after', 'timeline', 'table', 'checklist'].includes(s.type)) elements.forEach(t => sfx.push({t, kind: 'pop', variant: variant('pop')}));
    if (s.chapter) sfx.push({t: 0.2, kind: 'chime', variant: variant('chime')}); // chapter tag slides in
    if (s.type === 'title') sfx.push({t: 0.15, kind: 'pop', variant: variant('pop')});
    if ((s.type === 'big_number' || s.type === 'stats') && elements[0] > 0.5) sfx.push({t: round(Math.max(0, elements[0] - 0.45)), kind: 'whoosh', variant: variant('whoosh')}); // riser into the number
    if (s.type === 'big_number') {
      for (let t = elements[0]; t < elements[1]; t += 0.11) sfx.push({t: round(t), kind: 'tick', variant: 0});
      sfx.push({t: elements[1], kind: 'ding', variant: variant('ding')});
    }
    if (s.type === 'stats') elements.forEach(t => sfx.push({t, kind: 'ding', variant: variant('ding')}));
    if (s.type === 'chart') sfx.push({t: elements[0], kind: 'pop', variant: variant('pop')});

    // object cue: what is drawn makes its sound when the voice names it; every other beat at most, never on top of another cue
    const objKind = ep.look === 'fullbleed' ? sfxForShot(s.shot, s.type) : null;
    if (objKind && i - lastObjSfx >= 2) {
      const at = s.shot?.at ? words.find(x => norm(x.w) === norm(s.shot!.at!)) : undefined, t = round(Math.max(0.1, at?.start ?? lead + 0.1));
      const w0 = sfx.findIndex(c => c.kind === 'whoosh' && c.t === 0);
      if (w0 >= 0 && t < 0.6) { sfx.splice(w0, 1); lastWhoosh = i - 3; } // the object cue replaces the cut whoosh, which stays available for the next cut
      if (!sfx.some(c => Math.abs(c.t - t) < 0.35)) { sfx.push({t, kind: objKind, variant: variant(objKind)}); lastObjSfx = i; }
    }
    // 3D Short (refs A/C/E): the picture is one camera, so sound only marks its moves: a whoosh where the camera whip-pans into this beat
    // (episodes/<id>/blender/spec.json beats[i].move; glide and cut are silent), an impact on a number reveal; no pops/ticks/object cues
    if (ep.style?.format === '3d') sfx.splice(0, sfx.length, ...(i > 0 && (moves3d[i] === 'whip' || (fbKinds?.[i] ?? 'cut') !== 'cut') ? [{t: 0, kind: 'whoosh' as const, variant: variant('whoosh')}] : []), ...(['big_number', 'stats'].includes(s.type) ? [{t: round(elements[1] ?? elements[0] ?? lead), kind: 'thud' as const, variant: variant('thud')}] : []));
    // Shorts: a pattern interrupt (cut, punch-in or SFX) at least every 5 s (A6.24); elements landing silently don't count, so close the rest with soft punch-ins
    // shortcut: fullbleed 3d/commentary clips play unzoomed (the source camera is the only camera), so there the punch-in is data only; a > 5 s 3d beat needs a camera move in the plan
    if (ep.format === 'short') { for (const t of fillInterrupts({durSec, punchIns, sfx}, FILL_GAP)) punchIns.push({t, scale: 1.07, dur: 0.8}); punchIns.sort((a, b) => a.t - b.t); }

    // A6.26: one kinetic overlay (stat / word / arrow) per footage beat; FullBleedScene draws it only over 3d, commentary and stock clips
    // explainer: a labelled arrow at the 3d subject when the line names something the picture shows (lines.json see); density sets how often
    // ...only at a subject that is in frame, big enough (>= 6 % of the frame height: a wide shot gets none) and not under the captions
    const fo = is3dEp && spec3d?.beats?.[i] ? focusOnScreen(spec3d.beats[i], 0.5) : undefined, visible = !!fo && fo.in && fo.h >= 0.06 && fo.y >= 0.12 && fo.y <= 0.62;
    const autoLabel = visible && i > 0 && density !== 'low' && (density === 'high' || i - lastArrowOverlay >= 2);
    let overlay = ep.look === 'fullbleed' ? pickOverlay({narration: s.narration, emphasis: s.emphasis, words, lead, pop: s.pop, overlay: s.overlay,
      hookShown: (i === 0 && ep.format === 'short' && !!ep.hookOverlay) || (i === 0 && is3dEp), autoWord: ep.style?.captions !== 'pop' && density !== 'low' && i - lastWordOverlay >= (density === 'high' ? 2 : 3), autoArrow: i - lastArrowOverlay >= 2,
      see: see3d[i], autoLabel, autoKey: !is3dEp && i > 0 && density !== 'low' && (density === 'high' || i - lastWordOverlay >= 2)}) : undefined;
    const cl = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v)) * 1000) / 1000;
    const focus = fo?.in ? {x: cl(fo.x, 0, 1), y: cl(fo.y, 0, 1)} : undefined;
    // 3d: aim the arrow at the focus box on screen (a hidden / tiny subject gets no ring at all); commentary/stock keep the frame centre
    if (overlay?.kind === 'arrow' && is3dEp) { if (visible) Object.assign(overlay, {x: cl(fo!.x, 0.2, 0.8), y: cl(fo!.y, 0.18, 0.6)}); else overlay = undefined; }
    if (overlay?.kind === 'word') lastWordOverlay = i;
    if (overlay?.kind === 'arrow') lastArrowOverlay = i;
    // animated stickers (graphics.ts): only where the line's meaning matches one, ~1 per 4 s at most, clear of the subject; each pops with a pop cue
    const stickers = ep.look === 'fullbleed' ? pickStickers({narration: s.narration, emphasis: s.emphasis, words, durSec, beat: i, density, startSec: cursor, overlayAt: overlay?.at, focus, avoid: subjectWords}, STICKERS(), stickerUsed, stickerState) : [];
    // loop hook: the last beat ends on the hook's key word again, so the replay lands on its answer
    const endCard = ep.look === 'fullbleed' && ep.format === 'short' && i === ep.scenes.length - 1 && density !== 'low' && durSec > 1.6 ? {text: keyWord(hookLine(ep.scenes[0].narration)).replace(/[^\w$%'-]/g, '').toUpperCase().slice(0, 40), at: round(durSec - 1.2)} : undefined;
    for (const st of stickers) if (!sfx.some(c => Math.abs(c.t - st.at) < 0.25)) sfx.push({t: st.at, kind: 'pop', variant: variant('pop')});
    if (i === payoffAt && i > 0) sfx.push({t: round(lead + 0.05), kind: 'hit', variant: variant('hit')}); // the payoff lands with an impact
    // the hook opens on a riser (a rising whoosh variant) under the title card
    if (i === 0 && ep.look === 'fullbleed' && ep.format === 'short' && !sfx.some(c => c.t < 0.3)) sfx.push({t: 0.02, kind: 'whoosh', variant: 2 * Math.floor(rand() * 3)});
    if (!sfxOn) sfx.length = 0;

    decided.push({
      index: i, type: s.type, layout: combo.l, charSide, pose, camera: combo.c, transition,
      startSec: round(cursor), durSec: round(durSec), speechStart: lead, speechEnd: round(speechEnd),
      punchIns, ...(hook ? {hook} : {}), sfx: sfx.sort((a, b) => a.t - b.t), elements: elements.map(round), ...(overlay ? {overlay} : {}), ...(stickers.length ? {stickers} : {}), ...(fbKinds ? {cut: fbKinds[i]} : {}), ...(focus ? {focus} : {}), ...(endCard?.text ? {endCard} : {}),
    });
    cursor += durSec;
  });

  // retention pacing lint + auto-fix (src/director/pacing.ts): a change every <= 2.5 s, an interrupt mid-video, the loop end card
  if (ep.look === 'fullbleed' && ep.format === 'short') for (const f of pacingFix(decided, {endCardText: density === 'low' ? undefined : keyWord(hookLine(ep.scenes[0].narration)).replace(/[^\w$%'-]/g, '').toUpperCase().slice(0, 40)})) console.log(`pacing: ${f}`);
  const track = moodTrack(mood, rand), bpm = bedBpm(track);
  const snapped = snapCuts(decided, bpm, musicOffset(ep.id, ep.seed, bpm)); // cuts on the music's beat when it is within 80 ms
  const total = decided.length ? decided.at(-1)!.startSec + decided.at(-1)!.durSec : cursor;
  if (snapped) console.log(`${snapped} cuts moved onto the music beat (${bpm} bpm)`);
  const out: EpisodeDecisions = {
    episodeId: ep.id, seed: ep.seed, accent, background, captionStyle, intro,
    music: {mood, track}, totalSec: round(total), scenes: decided, ...(capPrefs ? {captions: capPrefs} : {}),
    ...(decided[0]?.hook ? {hook: decided[0].hook} : {}),
  };
  fs.writeFileSync(`${dir}build/decisions.json`, JSON.stringify(out, null, 2));

  const report = varietyReport(out, recent);
  fs.writeFileSync(`${dir}build/variety.md`, report);
  console.log(`${ep.id}: accent=${accent} bg=${background} captions=${captionStyle} intro=${intro} mood=${mood} total=${out.totalSec.toFixed(1)}s`);
  console.log(report);

  if (opts.final) {
    const entry: HistoryEntry = {
      id: ep.id, channel: ep.channel, accent, background, captionStyle, intro, music: mood,
      scenes: decided.map(d => ({type: d.type, layout: d.layout, camera: d.camera, transition: d.transition, pose: d.pose})),
    };
    history.episodes = [...history.episodes.filter(e => e.id !== ep.id), entry];
    fs.mkdirSync(new URL('../../data/', import.meta.url).pathname, {recursive: true});
    fs.writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2));
    console.log('history.json updated (--final)');
  } else {
    console.log('(preview: history.json not modified)');
  }
}

function sideOf(layout: string): 'left' | 'right' | 'center' {
  if (layout === 'char_left') return 'left';
  if (layout === 'char_right' || layout === 'char_corner' || layout === 'over_shoulder') return 'right';
  return 'center';
}
const round = (n: number) => Math.round(n * 1000) / 1000;

/** Distance in [0,1]: share of differing categorical decisions, aligned scene by scene. */
export function distance(a: HistoryEntry, b: HistoryEntry): number {
  let diff = 0, total = 0;
  for (const f of ['accent', 'background', 'captionStyle', 'intro', 'music'] as const) { total++; if (a[f] !== b[f]) diff++; }
  const n = Math.min(a.scenes.length, b.scenes.length);
  for (let i = 0; i < n; i++) {
    for (const f of ['layout', 'camera', 'transition', 'pose'] as const) { total++; if (a.scenes[i][f] !== b.scenes[i][f]) diff++; }
  }
  return total ? diff / total : 1;
}

function varietyReport(d: EpisodeDecisions, recent: HistoryEntry[]): string {
  const me: HistoryEntry = {
    id: d.episodeId, accent: d.accent, background: d.background, captionStyle: d.captionStyle, intro: d.intro, music: d.music.mood,
    scenes: d.scenes.map(s => ({type: s.type, layout: s.layout, camera: s.camera, transition: s.transition, pose: s.pose})),
  };
  const lines = [`# Variety report: ${d.episodeId}`, ''];
  if (!recent.length) lines.push('No previous episodes in history.json, nothing to compare against yet.');
  else {
    const ds = recent.map(e => ({id: e.id, d: distance(me, e)}));
    for (const x of ds) lines.push(`- vs ${x.id}: ${(x.d * 100).toFixed(0)}% different`);
    const avg = ds.reduce((a, b) => a + b.d, 0) / ds.length;
    lines.push('', `Average distance from last ${recent.length}: ${(avg * 100).toFixed(0)}%${avg < 0.5 ? '  ⚠ drifting toward sameness' : ''}`);
  }
  return lines.join('\n');
}
