// Reference match (ROADMAP B2.3): measure a Short the user likes -> pacing numbers -> a style profile for a channel.
import {spawnSync} from 'node:child_process';
import {detectAligner, probeDuration, runAligner} from '../pipeline/align.js';

// same parse as scripts/qa/qa.ts parseEbur128 (that file is a CLI with top-level await, not importable)
const parseEbur128 = (log: string) => { const s = log.slice(log.lastIndexOf('Summary:')), n = (re: RegExp) => Number(re.exec(s)?.[1] ?? NaN), r = {lufs: n(/I:\s+(-?[\d.]+) LUFS/), tp: n(/Peak:\s+(-?[\d.]+) dBFS/)}; if (!log.includes('Summary:') || Number.isNaN(r.lufs)) throw new Error('no audio'); return r; };

export type RefMeasure = {durSec: number; cuts: number; avgCutSec: number; cutTimes: number[]; wpm: number | null; words: number | null; lufs: number | null; tp: number | null; tall: boolean};

/** Pure: scene-change times from ffmpeg showinfo output (pts_time of the frames the scene filter kept); clusters (< 0.5 s apart) merged. */
export function parseCuts(log: string): number[] {
  const ts = [...log.matchAll(/pts_time:\s*([\d.]+)/g)].map(m => Number(m[1])).filter(Number.isFinite).sort((a, b) => a - b);
  return ts.filter((t, i) => i === 0 || t - ts[i - 1] >= 0.5); // an animated transition gives a cluster of changed frames
}

/** Pure: measures -> the StyleProfile fields we can set (wpm clamped to the schema range, cutSec to 0.6-10). */
export function toStyle(m: RefMeasure): {wpm?: number; cutSec?: number} {
  return {...(m.wpm ? {wpm: Math.round(Math.min(280, Math.max(120, m.wpm)))} : {}), cutSec: +Math.min(10, Math.max(0.6, m.avgCutSec)).toFixed(1)};
}

export function measureReference(file: string): RefMeasure {
  const durSec = probeDuration(file);
  const sc = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-an', '-vf', "scale=320:-2,select='gt(scene,0.32)',showinfo", '-f', 'null', '-'], {encoding: 'utf8', maxBuffer: 1 << 26});
  const cutTimes = parseCuts(sc.stderr ?? '').filter(t => t > 0.1 && t < durSec - 0.1);
  const dims = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], {encoding: 'utf8'}).stdout.trim().split(',').map(Number);
  let lufs: number | null = null, tp: number | null = null;
  try { const l = parseEbur128(spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], {encoding: 'utf8', maxBuffer: 1 << 26}).stderr ?? ''); lufs = l.lufs; tp = l.tp; } catch { /* no audio */ }
  let wpm: number | null = null, words: number | null = null;
  const al = detectAligner();
  if (al) {
    try {
      const w = runAligner(al, file, 'en');
      if (w.length > 5) { words = w.length; const span = w[w.length - 1].end - w[0].start; wpm = span > 1 ? +(w.length / span * 60).toFixed(0) : null; }
    } catch { /* no speech or aligner failed: pace unknown */ }
  }
  return {durSec: +durSec.toFixed(2), cuts: cutTimes.length, avgCutSec: +(durSec / (cutTimes.length + 1)).toFixed(2), cutTimes, wpm, words, lufs, tp, tall: dims[1] > dims[0]};
}
