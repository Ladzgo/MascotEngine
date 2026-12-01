// Clip gate (B2.9, like the qa gate for episodes): a rendered clip is shippable only with 15-60 s, captions that keep the caption
// rules, -14 LUFS +-1 and a start on a sentence; an ending that is not a closed thought is a warning.
import {captionChunks} from '../ClipCaptions.js';
import {FORMATS} from '../engine/formats.js';
import {DANGLING, TERMINAL} from './segment.js';
import type {Clip} from './timeline.js';

export const CLIP_LIMITS = {minSec: 15, maxSec: 60, lufs: -14, lufsTol: 1, slack: 0.05};

/** captions: true = rendered, false = requested but failed, null = turned off; lufs: measured on the rendered file (NaN = silent), null = not rendered. */
export type ClipFacts = {lufs: number | null; captions: boolean | null};

/** Pure. */
export function clipGate(c: Clip, f: ClipFacts): {problems: string[]; warnings: string[]} {
  const L = CLIP_LIMITS, problems: string[] = [], warnings: string[] = [];
  const dur = c.end - c.start, first = c.words[0], last = c.words.at(-1);
  if (dur < L.minSec || dur > L.maxSec) problems.push(`length ${dur.toFixed(1)} s outside ${L.minSec}-${L.maxSec} s`);
  if (f.captions === false) problems.push('captions failed to render');
  if (f.captions) {
    const max = FORMATS.footage.captionMaxWords;
    const long = captionChunks(c.words.map(w => ({w: w.w, start: w.start - c.start, end: w.end - c.start}))).filter(k => k.words.length > max);
    if (long.length) problems.push(`${long.length} caption cue(s) over ${max} words`);
  }
  if (f.lufs !== null) {
    if (!Number.isFinite(f.lufs)) problems.push('no audio loudness (silent?)');
    else if (Math.abs(f.lufs - L.lufs) > L.lufsTol) problems.push(`loudness ${f.lufs} LUFS, want ${L.lufs} +-${L.lufsTol}`);
  }
  if (!first || !last) { problems.push('no words'); return {problems, warnings}; }
  if (c.start > first.start + L.slack) problems.push('first word is cut');
  if (DANGLING.test(first.w)) problems.push(`starts mid-thought ("${first.w}")`);
  if (c.end < last.end - L.slack) problems.push('last word is cut');
  if (!TERMINAL.test(last.w)) warnings.push(`ends without closure ("${last.w}")`);
  return {problems, warnings};
}
