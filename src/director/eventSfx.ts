// Commentary: sound effects on what the footage does (user 12-02: "commented, cut, with sound effects and everything").
// The source audio is never used (a CC BY video's soundtrack can carry licensed music), so each cut gets a synthesized effect that
// matches its shot's vision description (hammer -> clank, molten pour -> hiss, crack -> crack ...), placed on the cut's first frame.
import type {SfxCue, SfxKind} from './types.js';

/** First matching rule wins: specific actions before generic ones. */
const RULES: [RegExp, SfxKind][] = [
  [/\b(crack|shatter|snap|split|break|crush|smash|explod|burst)/i, 'crack'],
  [/\b(hammer|forg|anvil|strik|stamp|press(es|ing)?\b|bang|clang|metal sheet|blacksmith)/i, 'clank'],
  [/\b(pour|molten|melt|liquid metal|sizzl|steam|spark|weld|torch|flame|fire|burn|furnace|glow(ing)? (red|orange|hot))/i, 'hiss'],
  // cm-gold-check 12-03: 0 cues - the vision model says "water stream shoots out of the rock", "mist rises", "rod slides into the stone wall"
  [/\b(spray|shoots? out|gush|splash|water (stream|jet)|stream of water|mist rises|waterfall|wave)/i, 'hiss'],
  [/\b(rod|pipe|tube|bar|chisel|spike) (slides|is pushed|pushed|goes|drives) into/i, 'clank'],
  [/\b(slides|sinks|plunges|tips|rolls) into (the )?(water|stone|rock|ground|hole|pit)/i, 'thud'],
  [/\b(coin|gold bar|ingot|weigh|scale)/i, 'clink'],
  [/\b(drill|wrench|bolt|screw|ratchet|spin|rotat|turn(s|ing) the)/i, 'ratchet'],
  [/\b(chain|rattl|shak|vibrat|gravel|rocks? tumbl)/i, 'rattle'],
  [/\b(drop|falls?|falling|land|thump|impact|crash|slam|lands)/i, 'thud'],
  [/\b(button|switch|lever|click|lock|latch)/i, 'click'],
];
export const sfxFor = (desc: string): SfxKind | null => RULES.find(([re]) => re.test(desc))?.[1] ?? null;

type Cut = {start: number; len: number; v?: string};
type Shot = {start: number; end: number; desc: string; v?: string}; // v: the source video of a mix

/** Pure: event cues for one beat - one per cut whose shot description names an action, at the cut's offset in the beat (t from scene
 *  start), never two within 0.8 s, not on the beat's opening whoosh (startTaken: t < 0.25 skipped), the same sound never twice in a row. */
export function eventCues(cuts: Cut[], shots: Shot[], durSec: number, o: {seed?: number; startTaken?: boolean} = {}): SfxCue[] {
  const out: SfxCue[] = [], seed = o.seed ?? 0;
  let t = 0, last: SfxKind | null = null;
  for (const [k, c] of cuts.entries()) {
    const mine = shots.filter(s => (s.v ?? '') === (c.v ?? '') || !c.v);
    const shot = mine.find(s => c.start >= s.start - 0.05 && c.start < s.end) ?? mine.find(s => Math.abs(s.start - c.start) < 1);
    const kind = shot ? sfxFor(shot.desc) : null;
    if (!kind) last = null; // a quiet cut in between: the same sound may come back
    if (kind && (t >= 0.25 || !o.startTaken) && t < durSec - 0.3 && kind !== last && (!out.length || t - out[out.length - 1].t >= 0.8)) {
      out.push({t: Math.round(t * 100) / 100, kind, variant: (seed + k) % 3});
      last = kind;
    }
    t += c.len;
  }
  return out;
}
