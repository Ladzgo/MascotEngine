// Style profile defaults: which format, pace, caption mode and cut rhythm a Short gets when the episode (or channel) leaves them unset.
// The defaults live in formats/<format>.json (src/engine/formats.ts), measured on docs/VISUAL-BAR.md reference set 2.
import type {StyleProfile} from '../schema.js';
import {FORMATS} from '../engine/formats.js';

type Format = NonNullable<StyleProfile['format']>;
/** Shapes that are one modelled world (a mechanism, a scene with people) default to 3D; a curiosity myth-bust is commentary on real footage. */
const SHAPE_FORMAT: Record<string, Format> = {fix_chain: '3d', story_you_see: '3d', tool_reveal: '3d', question_bust: 'commentary'};

/** Fill unset fields: explicit episode values win, then the channel default, then shape -> format -> format defaults. */
export function autoStyle(shape: string | undefined, ...given: (StyleProfile | undefined)[]): StyleProfile {
  const set = Object.assign({}, ...given.slice().reverse().map(g => Object.fromEntries(Object.entries(g ?? {}).filter(([, v]) => v !== undefined)))) as StyleProfile;
  const format: Format = set.format ?? (shape ? SHAPE_FORMAT[shape] : undefined) ?? 'footage';
  const {wpm, captions, cutSec} = FORMATS[format];
  return {wpm, captions, cutSec, ...(shape ? {shape} : {}), ...set, format};
}

/** Neural speed factor for a target wpm, from the kokoro am_fenrir measurement on sc-moon2 (speed x1.0 = 157 wpm of speech, x1.2 = 196). */
export const paceFor = (wpm: number) => Math.round(Math.min(1.6, Math.max(0.85, 1 + (wpm - 157) / (196 - 157) * 0.2)) * 1000) / 1000;
