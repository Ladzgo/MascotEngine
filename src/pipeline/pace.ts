// Voice pace self-heal: the neural speed per voice is a fixed guess (VOICE_RATE x SHORT_PACE), so a designed qwen voice came out at
// 255 wpm on s3-why-coins-have-ridged and failed qa's "speaking pace" (175-225) after the whole render. The tts step now measures the take
// the way qa does and re-voices once at a corrected pace.
import {spawnSync} from 'node:child_process';
import {spoken} from './speech.js';
import {paceFor} from '../draft/style.js';
import type {Timings} from './tts.js';

/** Seconds of silence (>= 0.35 s at -38 dB, the qa.ts measure) inside one audio file. */
export function silentSec(file: string): number {
  const err = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'silencedetect=n=-38dB:d=0.35', '-f', 'null', '-'], {encoding: 'utf8'}).stderr ?? '';
  let s = 0;
  for (const m of err.matchAll(/silence_duration: ([\d.]+)/g)) s += +m[1];
  return s;
}

/** The pace qa's gate measures: spoken words ("$1,825" = seven) per minute of voice without its pauses. */
export function speechWpm(t: Timings, silent: (file: string) => number = silentSec): number {
  let words = 0, sec = 0;
  for (const s of t.scenes) {
    words += s.words.reduce((n, w) => n + spoken(w.w).split(/\s+/).filter(Boolean).length, 0);
    sec += Math.max(0.1, s.end - s.start - 0.05 - (s.audioFile ? silent(s.audioFile) : 0)); // 0.05 = the tail NeuralTTS adds after each take
  }
  // x0.94: per-scene silence detection reads high against qa's whole-track measure (coin 277 vs 255, ep022 170 vs 164, 12-02)
  return sec ? words / sec * 60 * 0.94 : 0;
}

/** Inverse of paceFor (src/draft/style.ts): the style.wpm that asks for neural pace `p`. */
export const wpmOfPace = (p: number) => 157 + (p - 1) / 0.2 * 39;

/** The style.wpm to voice again with when the take came out at `got` outside [lo, hi] (null = in range): aims at the middle of the range. */
export function paceRetry(got: number, [lo, hi]: [number, number], askedWpm: number): number | null {
  if (!got || (got >= lo && got <= hi)) return null;
  return Math.round(wpmOfPace(paceFor(askedWpm) * ((lo + hi) / 2) / got));
}
