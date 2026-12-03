import {numeralize} from '../pipeline/speech.js';
import {isFunctionWord} from '../fx/captions.js';
import {pickKeyword} from '../scenes/keyword.js';
import {isBareVerb, screenNumber} from '../fx/punch.js';
import type {Overlay} from './types.js';
import {project, type Spec} from '../blender/spec.js';

type Word = {w: string; start: number};
export type OverlayIn = {
  narration: string; emphasis: string[]; words: Word[]; lead: number;
  pop?: {text?: string; off?: boolean}; overlay?: {kind?: 'stat' | 'word' | 'arrow'; text?: string; off?: boolean};
  /** beat 1 of a Short with a hookOverlay: the hook text owns that frame */
  hookShown?: boolean;
  /** auto word pops are allowed on this beat (spacing + not with one-word 'pop' captions, which already say the word mid-frame) */
  autoWord?: boolean;
  /** false = no auto arrow on this beat ("this" is common: the director keeps a beat between arrows) */
  autoArrow?: boolean;
  /** 3d: what the beat shows (lines.json `see`): a callout label + arrow at the subject when the line names something visible */
  see?: string;
  /** a labelled arrow is allowed on this beat (density + spacing) */
  autoLabel?: boolean;
  /** footage with no 3D subject: a kinetic keyword card for the line's key noun is allowed on this beat */
  autoKey?: boolean;
};

const WEAK = /(ing|ed|ly|ous|ful|able|ible|ive|less)$/i; // verb / adjective / adverb endings: no keyword card
// cm-gold-check 12-03: cards read "OBJECT", "NEARBY", "SOMETHING" - long but empty words; they never become a card
const VAGUE = new Set(['object', 'objects', 'nearby', 'something', 'someone', 'somebody', 'anything', 'everything', 'nothing', 'thing', 'things', 'pieces', 'surface', 'process', 'really', 'actually', 'another', 'others', 'before', 'during', 'around', 'inside', 'outside', 'toward', 'towards', 'across', 'behind', 'beneath', 'between', 'almost', 'enough', 'though', 'through', 'without', 'within', 'whatever', 'people', 'person', 'moment', 'little', 'second', 'minute', 'simple', 'slowly', 'quickly']);
/** The line's key noun for a kinetic card: an emphasised word, else the longest content word of 6+ letters that does not look like a
 *  verb/adjective/adverb ("lightning", "building"? -ing -> skipped; "Maracaibo", "thunderstorm"). undefined = the line has none. */
export function keyNoun(narration: string, emphasis: string[]): string | undefined {
  const e = emphasis.find(x => x.length >= 4 && !/'/.test(x) && !isFunctionWord(x));
  if (e) return e;
  const ws = narration.replace(/[^A-Za-z' -]/g, ' ').split(/\s+/).filter(w => w.length >= 6 && !/'/.test(w) && !isFunctionWord(w) && !WEAK.test(w) && !isBareVerb(w) && !VAGUE.has(w.toLowerCase()));
  return ws.sort((a, b) => b.length - a.length)[0];
}

const stem = (w: string) => clean(w).replace(/[.,]+$/, '').replace(/'s$/, '').replace(/ies$/, 'y').replace(/(ss|sh|ch|x|z)es$/, '$1').replace(/(?<!s)s$/, '');
/** Callout label: the line's word(s) that the picture shows (also in `see`), a pair of neighbours when both are ("SMOOTH SPOT"), else the longest. */
export function labelOf(narration: string, see: string): string | undefined {
  const seen = new Set(see.split(/\s+/).map(stem).filter(s => s.length >= 3));
  const ws = narration.split(/\s+/).map(w => w.replace(/[^A-Za-z'-]/g, '')).filter(Boolean);
  // a name mid-sentence ("Isaac Newton") is a person the 3D set cannot show: an arrow at the prop would mislabel it
  const hit = (w: string, k: number) => w.length >= 4 && !isFunctionWord(w) && seen.has(stem(w)) && !(k > 0 && /^[A-Z]/.test(w));
  for (let k = 0; k + 1 < ws.length; k++) if (hit(ws[k], k) && hit(ws[k + 1], k + 1)) return `${ws[k]} ${ws[k + 1]}`.toUpperCase();
  return ws.filter(hit).sort((a, b) => b.length - a.length)[0]?.toUpperCase();
}

/** "X vs Y", "X versus Y", "not X but Y", "X instead of Y", "before ... after" -> 'X|Y' for a split card; undefined when the line compares nothing. */
export function versusOf(narration: string): string | undefined {
  const t = narration.replace(/[.,!?;:"]/g, ''), w = '([A-Za-z$%\\d][\\w$%-]*)';
  const m = new RegExp(`${w} (?:vs|versus) ${w}`, 'i').exec(t) ?? new RegExp(`\\bnot (?:a |an |the )?${w} but (?:a |an |the )?${w}`, 'i').exec(t);
  if (m) return `${m[1]}|${m[2]}`.toUpperCase();
  const i = new RegExp(`${w} instead of (?:a |an |the )?${w}`, 'i').exec(t);
  if (i && !isFunctionWord(i[1])) return `${i[2]}|${i[1]}`.toUpperCase();
  return /\bbefore\b/i.test(t) && /\bafter\b/i.test(t) ? 'BEFORE|AFTER' : undefined;
}

const clean = (w: string) => w.toLowerCase().replace(/[.,!?;:"]+$/, '').replace(/[^a-z0-9$%.']/g, '');
const SCALE: Record<string, string> = {thousand: 'K', million: 'M', billion: 'B', trillion: 'T'};
const NOT_UNIT = /^(dollars?|percent|other|others|more|less|fewer|times|each|per|new|old|extra|different|whole|tiny|huge|big|small)$/i; // "500 other strikes": the unit is a noun, not a modifier
const DEICTIC =/\b(this|here|look)\b/i;
const ONES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const TWO_DIGIT: Record<string, number> = {ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90};
const NUMW = [...ONES, ...Object.keys(TWO_DIGIT), 'hundred', 'thousand', 'million', 'billion'].join('|');
// numeralize() leaves 10-99 as words ("forty minutes" reads better in TTS); the stat card wants digits. Only before a non-number word, so "eleven thirty" (a time) stays words.
const SMALL = new RegExp(`\\b(${Object.keys(TWO_DIGIT).join('|')})(?:[\\s-](${ONES.join('|')}))?\\b(?=\\s+(?!(?:${NUMW})\\b)[a-z])`, 'gi');
/** Overlay-only digits: numeralize() plus the spelled 10-99 it keeps (narration/TTS text is never changed). */
const digits = (s: string) => numeralize(s).replace(SMALL, (_m, t: string, o?: string) => String(TWO_DIGIT[t.toLowerCase()] + (o ? ONES.indexOf(o.toLowerCase()) + 1 : 0)));

/** The first on-screen-worthy number in the line ("35,000 feet" -> {text: '35,000', unit: 'FEET'}, "$4.8M", "3.1%"); bare counts < 10 and years say nothing as a stat card. */
export function statOf(narration: string): {text: string; unit?: string} | undefined {
  const re = /(\$?)(\d(?:[\d,]*\d)?(?:\.\d+)?)(%?)(?:[\s_]+(thousand|million|billion|trillion|percent|dollars?))?(?:\s+([A-Za-z]+))?/gi;
  for (const m of digits(narration).matchAll(re)) {
    const [, cur, num, pc, scale, next] = m, n = Number(num.replace(/,/g, '')), sc = scale?.toLowerCase();
    const dollar = !!cur || /^dollars?$/.test(sc ?? '') || (!!sc && /^dollars?$/i.test(next ?? '')), pct = !!pc || sc === 'percent', mult = sc ? SCALE[sc] ?? '' : '';
    if (!dollar && !pct && !mult && (n < 10 || (/^\d{4}$/.test(num) && n >= 1900 && n <= 2100))) continue;
    const text = mult ? `${dollar ? '$' : ''}${num}${mult}` : screenNumber(`${dollar ? '$' : ''}${num}${pct ? '%' : ''}`);
    const unit = next && !isFunctionWord(next) && !isBareVerb(next) && !NOT_UNIT.test(next) ? next.toUpperCase() : undefined;
    return {text, ...(unit && !dollar && !pct ? {unit} : {})};
  }
  return undefined;
}

/** When the number is spoken: the first word from which the rest of the line numeralizes to a digit ("thirty-five thousand feet" starts at "thirty-five"). */
const numberAt = (words: Word[]) => words.find((_, k) => /^\$?\d/.test(digits(words.slice(k, k + 6).map(x => x.w).join(' ')).trim()))?.start;
const wordAt = (words: Word[], text: string) => { const first = clean(text.split(/\s+/)[0] ?? ''); return words.find(x => clean(x.w).replace(/'s$/, '') === first.replace(/'s$/, ''))?.start; };

/**
 * A6.26: at most one overlay per beat, picked from the line and its word timings. Priority: editor override (scene.overlay) > pop.text > a spoken
 * number (stat card) > "this/here/look" (arrow) > the key word (only where autoWord). scene.overlay.off / scene.pop.off hide it; none on the hook frame.
 * `at` = seconds from scene start (the same clock as the decision's sfx), so the overlay lives in its own beat's decision (render cache stays per beat).
 */
export function pickOverlay(o: OverlayIn): Overlay | undefined {
  if (o.overlay?.off || o.pop?.off || o.hookShown) return undefined;
  const at = (t: number | undefined) => Math.round(Math.max(0.1, t ?? o.lead + 0.1) * 1000) / 1000;
  const stat = statOf(o.narration), deictic = o.narration.match(DEICTIC)?.[1];
  const word = (text: string) => ({kind: 'word' as const, text, at: at(wordAt(o.words, text))});
  const kind = o.overlay?.kind;
  if (kind === 'stat') { const s = o.overlay?.text ? {text: o.overlay.text} : stat; return s ? {kind, ...s, at: at(numberAt(o.words))} : undefined; }
  if (kind === 'word') { const t = o.overlay?.text ?? o.pop?.text ?? pickKeyword(o.narration, o.emphasis); return t ? word(t) : undefined; }
  if (kind === 'arrow') return {kind, ...(o.overlay?.text ? {text: o.overlay.text} : {}), at: at(deictic ? wordAt(o.words, deictic) : undefined)};
  if (o.pop?.text) return word(o.pop.text);
  if (stat) return {kind: 'stat', ...stat, at: at(numberAt(o.words))};
  const vs = versusOf(o.narration);
  if (vs) return {kind: 'versus', text: vs, at: at(wordAt(o.words, vs.split('|')[0].toLowerCase()))};
  const label = o.see && o.autoLabel ? labelOf(o.narration, o.see) : undefined;
  if (deictic && o.autoArrow !== false) return {kind: 'arrow', ...(label ? {text: label} : {}), at: at(wordAt(o.words, deictic))};
  if (label) return {kind: 'arrow', text: label, at: at(wordAt(o.words, label.split(' ')[0].toLowerCase()))};
  const emph = o.autoWord && o.emphasis.length ? pickKeyword(o.narration, o.emphasis) : '';
  if (emph && o.emphasis.includes(emph)) return word(emph);
  const key = o.autoKey ? keyNoun(o.narration, o.emphasis) : undefined;
  return key ? word(key) : undefined;
}

/**
 * 3d beats: where the arrow should point = the beat's focus prop (plan.json beats[i].focus = a spec object id) projected through the beat's
 * shot 0.6 s after the overlay lands (mid-way through its draw-on + hold), as 0-1 frame coords (x right, y down), clamped so the circle stays
 * on screen above the captions. undefined (= frame centre) when the focus is not a spec object or sits behind the camera.
 * shortcut: spawn loc + parent locs (no parent rotation) + this beat's `move ... by` actions on the prop; earlier beats' moves, `to` targets and the
 * intro shot are ignored; upgrade if arrows miss on props moved in earlier beats.
 */
export function arrowTarget(spec: Pick<Spec, 'objects' | 'beats'>, focus: string | undefined, beat: number, at: number): {x: number; y: number} | undefined {
  const b = spec.beats[beat], byId = new Map(spec.objects.map(o => [o.id, o]));
  let o = focus ? byId.get(focus) : undefined;
  if (!b || !o?.loc) return undefined;
  const p = [...o.loc] as [number, number, number], u = Math.min(1, Math.max(0, (at + 0.6) / (b.end - b.start)));
  for (const a of b.actions ?? []) if (a.id === focus && a.do === 'move' && a.by) { const [a0, a1] = a.at ?? [0, 1], k = Math.min(1, Math.max(0, (u - a0) / Math.max(0.01, a1 - a0))); a.by.forEach((c, j) => p[j] += c * k); }
  for (let n = 0; o.parent && n < 8; n++) { o = byId.get(o.parent); if (!o) break; o.loc?.forEach((c, j) => p[j] += c); }
  const q = project(b.shot, p, u);
  if (!q) return undefined;
  const r = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v)) * 1000) / 1000;
  return {x: r((q[0] + 1) / 2, 0.2, 0.8), y: r((1 - q[1]) / 2, 0.18, 0.6)};
}
