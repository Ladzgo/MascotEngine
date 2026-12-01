// One source of truth for per-format settings (A1.6, docs/ENGINE.md): formats/<format>.json, read by the drafter (autoStyle), the director,
// tts (voice), the gates (pace, hook, captions, commentary cuts) and qa (loop check). Validated with zod at load.
import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {VIDEO_FORMATS} from '../schema.js';

export const FormatSettings = z.object({
  /** default speaking pace (words per minute) when the episode/channel style leaves it unset */
  wpm: z.number().min(120).max(280),
  /** default caption mode (StyleProfile.captions) */
  captions: z.enum(['word', 'phrase', 'sentence', 'reveal', 'pop', 'pro']),
  /** seconds per hard cut; 0 = one continuous camera (3d). commentary: the visuals gate checks the average cut against it */
  cutSec: z.number().min(0).max(10),
  /** Shorts script gate: spoken words per second before TTS, [min, max] */
  wps: z.tuple([z.number(), z.number()]),
  /** Shorts assemble gate: max words per caption cue */
  captionMaxWords: z.number().int().min(1),
  /** script gate: max words in the first line */
  hookMaxWords: z.number().int().min(1),
  /** TTS voice when neither the episode nor its channel names one (null = the channel's) */
  voice: z.string().nullable(),
  /** music bed mood (null = the director picks from the emotion arc) */
  musicMood: z.string().nullable(),
  /** qa: Shorts loop ending warning (last vs first frame) */
  loopCheck: z.boolean(),
});
export type FormatSettings = z.infer<typeof FormatSettings>;
export type FormatName = typeof VIDEO_FORMATS[number];

const DIR = new URL('../../formats/', import.meta.url).pathname;
function load<T extends z.ZodTypeAny>(name: string, schema: T): z.infer<T> {
  const f = path.join(DIR, `${name}.json`), p = schema.safeParse(JSON.parse(fs.readFileSync(f, 'utf8')));
  if (!p.success) throw new Error(`formats/${name}.json invalid: ${p.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return p.data;
}

export const FORMATS = Object.fromEntries(VIDEO_FORMATS.map(f => [f, load(f, FormatSettings)])) as Record<FormatName, FormatSettings>;
/** comedy (shape backfire_chain) is no picture format: formats/comedy.json overrides the fields it names on top of the episode's format */
export const COMEDY = load('comedy', FormatSettings.partial().strict());

/** The settings an episode runs with: its style.format (default footage), with comedy's overrides for a backfire chain. */
export const formatFor = (style?: {format?: string; shape?: string; musicMood?: string; hookMaxWords?: number}): FormatSettings =>
  ({...FORMATS[(style?.format ?? 'footage') as FormatName] ?? FORMATS.footage, ...(style?.shape === 'backfire_chain' ? COMEDY : {}),
    ...(style?.musicMood ? {musicMood: style.musicMood} : {}), ...(style?.hookMaxWords ? {hookMaxWords: style.hookMaxWords} : {})}); // the episode's own picks (New video > Advanced) win

/** qa speaking pace range (wpm of speech, pauses left out): Shorts 175-225, wide 140-180. A format planned faster widens the top to its
 *  wps max (comedy 4.4 w/s = 264 wpm): with a fixed 225 a 250 wpm backfire chain could never pass qa. Read by qa.ts and the ledger. */
export const paceWpm = (style: {format?: string; shape?: string} | undefined, short: boolean): [number, number] =>
  short ? [175, Math.max(225, Math.round(formatFor(style).wps[1] * 60))] : [140, 180];
