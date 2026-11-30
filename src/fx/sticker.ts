// Ref G (docs/REF-G-COMEDY.md): onomatopoeia stickers (GULP!, TSSS!, WHEEE!) on screen and in the mix. Pure, shared by the renderer
// (src/fx/punch.tsx Stickers) and the mixer (src/pipeline/audio.ts), so the sound lands on the frame the word pops.
import type {SfxKind} from '../director/types.js';

type Word = {w: string; start: number};
const bare = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '');

/** Seconds from the scene start: the spoken word `at` (first match, punctuation/case ignored), else the speech start. */
export function stickerAt(words: Word[], at: string | undefined, speechStart: number): number {
  const k = at ? words.find(x => bare(x.w) === bare(at)) : undefined;
  return k ? k.start : speechStart;
}

/** The SFX a sticker word sounds like (only kinds the synth/sample bank has). Silent ones (Z, SOBER!) get none. */
export function stickerSfx(text: string): SfxKind | null {
  const t = text.toUpperCase();
  if (/GULP|GLUG|SLURP|POP|PLOP|BLOOP/.test(t)) return 'pop';
  if (/TS+|HIS+|SIZZ|PS+H|FIZZ|SPLASH|SPLOSH/.test(t)) return 'hiss';
  if (/WHE+|WHOO|ZOOM|SWOOSH|VROOM|FLY/.test(t)) return 'whoosh';
  if (/BOOM|BANG|CRASH|THUD|BONK|WHAM|SLAM/.test(t)) return 'thud';
  if (/CRACK|SNAP|CRUNCH/.test(t)) return 'crack';
  if (/DING|TING|BING/.test(t)) return 'ding';
  if (/CLANK|CLANG|KLONK/.test(t)) return 'clank';
  if (/TICK|TOCK|BEEP/.test(t)) return 'tick';
  return null;
}
