// Style profile defaults: which format, pace, caption mode and cut rhythm a Short gets when the episode (or channel) leaves them unset.
// Numbers are the measured references (docs/VISUAL-BAR.md reference set 2): 3D explainer/story ~180-190 wpm, sentence or phrase captions,
// continuous camera; commentary on one licensed video 200+ wpm, one word per caption, a cut every ~1.3 s.
import type {StyleProfile} from '../schema.js';

type Format = NonNullable<StyleProfile['format']>;
export const FORMAT_DEFAULTS: Record<Format, Required<Pick<StyleProfile, 'wpm' | 'captions' | 'cutSec'>>> = {
  '3d': {wpm: 185, captions: 'sentence', cutSec: 0},
  commentary: {wpm: 205, captions: 'word', cutSec: 1.3},
  footage: {wpm: 190, captions: 'word', cutSec: 2},
  drawn: {wpm: 180, captions: 'phrase', cutSec: 3},
};
/** Shapes that are one modelled world (a mechanism, a scene with people) default to 3D; a curiosity myth-bust is commentary on real footage. */
const SHAPE_FORMAT: Record<string, Format> = {fix_chain: '3d', story_you_see: '3d', tool_reveal: '3d', question_bust: 'commentary'};

/** Fill unset fields: explicit episode values win, then the channel default, then shape -> format -> format defaults. */
export function autoStyle(shape: string | undefined, ...given: (StyleProfile | undefined)[]): StyleProfile {
  const set = Object.assign({}, ...given.slice().reverse().map(g => Object.fromEntries(Object.entries(g ?? {}).filter(([, v]) => v !== undefined)))) as StyleProfile;
  const format: Format = set.format ?? (shape ? SHAPE_FORMAT[shape] : undefined) ?? 'footage';
  return {...FORMAT_DEFAULTS[format], ...(shape ? {shape} : {}), ...set, format};
}

/** Neural speed factor for a target wpm, from the kokoro am_fenrir measurement on sc-moon2 (speed x1.0 = 157 wpm of speech, x1.2 = 196). */
export const paceFor = (wpm: number) => Math.round(Math.min(1.35, Math.max(0.85, 1 + (wpm - 157) / (196 - 157) * 0.2)) * 1000) / 1000;
