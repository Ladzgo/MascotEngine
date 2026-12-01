// Graphic layer of footage beats (3d / stock / commentary): animated Lottie stickers picked from the narration (assets/lottie,
// LottieFiles free animations under the Lottie Simple License), the beat-boundary transition style, and the density knobs from
// episode.style (graphics low|normal|high, transitions cuts|mixed|dynamic, sfx). Pure: the caller passes the sticker manifest.
import type {Sticker} from './types.js';

export type StickerItem = {id: string; file: string; tags: string[]};
export type Density = 'low' | 'normal' | 'high';
export type TransitionStyle = 'cuts' | 'mixed' | 'dynamic';

/**
 * Meaning rules, not single words (user 12-01: googly eyes on "smooth spot", TNT on "the pattern is destroyed"): a sticker only for a
 * word that NAMES the thing the sticker shows (nouns and unambiguous verbs: "fire", "melted", "salary"), never for common verbs/adjectives
 * that merely contain the idea ("spot", "destroyed", "check", "see"); `not` vetoes the rule when the line is about something else.
 * No match = no sticker (no emotion or sparkle filler). Deterministic.
 */
type Rule = {tag: string; re: RegExp; not?: RegExp};
const RULES: Rule[] = [
  {tag: 'money', re: /^(money|cash|dollars?|salary|salaries|wages?|profits?|savings|prices?|expensive|bucks|euros?|wealth|wealthy)$/},
  {tag: 'coin', re: /^(coins?|pennies|penny)$/},
  {tag: 'clock', re: /^(hours|minutes|years|decades|centur(y|ies)|clock|clocks)$/},
  {tag: 'timer', re: /^(seconds|countdown|deadline|stopwatch)$/},
  {tag: 'fire', re: /^(fire|fires|burn|burns|burned|burning|flames?|melt|melts|melted|melting|blaze)$/},
  {tag: 'explosion', re: /^(explode[sd]?|exploding|explosions?|blast|bomb|bombs|dynamite)$/},
  {tag: 'heart', re: /^(love|loved|loves|heart|hearts)$/},
  {tag: 'lightbulb', re: /^(idea|ideas|invented|invention|inventor|discovered|discovery|genius)$/},
  {tag: 'check', re: /^(correct|proven|proves|proof|verified|true)$/, not: /\b(not|isn't|wasn't|never)\b/i},
  {tag: 'cross', re: /^(myth|myths|wrong|false|fake|mistake|lie|lies)$/},
  {tag: 'warning', re: /^(danger|dangerous|toxic|poison(ous)?|deadly|warning|hazard)$/},
  {tag: 'rocket', re: /^(rockets?|launch(ed|es)?|spaceship|orbit)$/},
  {tag: 'chartup', re: /^(grew|growth|soared|skyrocketed|doubled|tripled|increased)$/},
  {tag: 'chartdown', re: /^(plunged|plummeted|declined|decline|crashed|halved|dropped)$/, not: /\b(water|drop of|rain|coin|ball|it)\b/i},
  {tag: 'lightning', re: /^(electricity|electric|lightning|volts?|voltage)$/},
  {tag: 'confetti', re: /^(celebrate[sd]?|celebration|party|congratulations)$/},
  {tag: 'search', re: /^(investigat\w+|inspectors?|microscopes?|magnif\w+|forensic)$/},
  {tag: 'lock', re: /^(lock|locked|locks|security|secure[sd]?|padlock)$/},
  {tag: 'brain', re: /^(brain|brains|memory|neurons?)$/},
  {tag: 'laugh', re: /^(funny|laugh(s|ed|ing)?|joke[sd]?|hilarious)$/},
  {tag: 'shocked', re: /^(shocked|shocking|unbelievable|insane|wow)$/},
  {tag: 'sad', re: /^(tragic|tragedy|sad|cried)$/},
  {tag: 'water', re: /^(water|ocean|oceans|rain|river|rivers|sea)$/},
  {tag: 'trophy', re: /^(trophy|champions?|championship|award|winner)$/},
  {tag: 'globe', re: /^(world|worldwide|earth|planet|global|countries)$/},
  {tag: 'gear', re: /^(machines?|engines?|gears?|mechanism|factory|factories)$/},
  {tag: 'alarm', re: /^(alarm|alarms|alert|emergency)$/},
  {tag: 'skull', re: /^(death|deaths|dead|died|killed|kills)$/},
  {tag: 'battery', re: /^(battery|batteries)$/},
  {tag: 'speed', re: /^(speed|mph|fastest|velocity)$/},
  {tag: 'snow', re: /^(snow|ice|frozen|freezing|winter)$/},
  {tag: 'sun', re: /^(sun|sunlight|summer|solar)$/},
  {tag: 'plane', re: /^(plane|planes|airplanes?|flights?|pilots?|jets?|aircraft)$/},
];
const clean = (w: string) => w.toLowerCase().replace(/[^a-z']/g, '').replace(/'s$/, '');
/** The tag a word names in this line, or undefined (no rule, or the line vetoes it). */
export const tagOf = (word: string, line = '') => { const w = clean(word); return w.length > 1 ? RULES.find(r => r.re.test(w) && !(r.not && r.not.test(line)))?.tag : undefined; };

export const densityOf = (v: unknown): Density => (v === 'low' || v === 'high' ? v : 'normal');
/** seconds between two stickers anywhere in the video (user: max ~1 per 4 s) */
const GAP: Record<Density, number> = {low: 8, normal: 4, high: 3};

/** Safe slots (0-1 frame coords, sticker centre) on a tall frame: clear of the top bar / "Source:" credit (< 12 %) and the captions
 *  (> 62 %); the first two stay below the top overlay band (13-45 %, ClipOverlay). The one farthest from the 3D subject wins. */
const SLOTS: [number, number][] = [[0.8, 0.5], [0.2, 0.5], [0.82, 0.22], [0.18, 0.22], [0.8, 0.36], [0.2, 0.36]];

export type StickerIn = {narration: string; emphasis: string[]; words: {w: string; start: number}[]; durSec: number; beat: number; density: Density;
  /** seconds from episode start of this beat (for the global spacing) */ startSec: number;
  overlayAt?: number; /** the 3D subject on screen (0-1), stickers keep clear of it */ focus?: {x: number; y: number};
  /** words that name the video's own subject (title words, 3D focus): showing them as a sticker says nothing */ avoid?: Set<string>};
/** Carried across beats: last sticker time (episode seconds) and tag. */
export type StickerState = {lastAt: number; lastTag: string};

/**
 * At most one sticker per beat: the first word (spoken order) that a meaning rule maps to a tag with a file, not the video's own
 * subject, not the previous sticker's tag, at least GAP s after the previous sticker, not on the overlay's moment. On 'low' only an
 * emphasised word counts. `used` rotates a tag's files.
 */
export function pickStickers(o: StickerIn, items: StickerItem[], used: Map<string, number>, state: StickerState = {lastAt: -99, lastTag: ''}): Sticker[] {
  if (!items.length) return [];
  const byTag = (tag: string) => items.filter(x => x.tags[0] === tag), gap = GAP[o.density];
  for (const w of o.words) {
    const tag = tagOf(w.w, o.narration), at = Math.max(0.15, w.start);
    if (!tag || !byTag(tag).length || tag === state.lastTag || o.avoid?.has(clean(w.w))) continue;
    if (o.density === 'low' && !o.emphasis.some(e => clean(e) === clean(w.w))) continue;
    if (at > o.durSec - 0.6 || o.startSec + at - state.lastAt < gap || (o.overlayAt !== undefined && Math.abs(o.overlayAt - at) < 0.8)) continue;
    const xs = byTag(tag), n = used.get(tag) ?? 0;
    used.set(tag, n + 1);
    const slots = o.overlayAt !== undefined ? SLOTS.slice(0, 2) : SLOTS, f = o.focus;
    const rot = slots.map((_, k) => slots[(k + o.beat) % slots.length]); // alternate sides beat to beat
    const dist = ([sx, sy]: [number, number]) => (f ? Math.round(Math.hypot(sx - f.x, (sy - f.y) * 1.78) * 10) : 0); // tall frame: y counts 16:9 more; coarse so sides still alternate
    const [x, y] = [...rot].sort((a, b) => dist(b) - dist(a))[0];
    state.lastAt = o.startSec + at; state.lastTag = tag;
    return [{file: xs[n % xs.length].file, tag, at: Math.round(at * 1000) / 1000, x, y, size: o.density === 'high' ? 0.26 : 0.28, dur: Math.round(Math.min(2.2, o.durSec - at - 0.1) * 1000) / 1000}];
  }
  return [];
}

/** The music mood a topic's tone asks for (title + hook line), or undefined: danger/death -> tense, money/business -> upbeat, history
 *  and old crafts -> warm, science/how-it-works mysteries -> curious, health/law/war -> serious, calm nature -> calm. First match wins. */
const TOPIC_MOOD: [RegExp, string][] = [
  [/\b(danger\w*|deadl\w*|death|dies?|kill\w*|disaster|crash\w*|explo\w*|poison\w*|toxic|lightning|storm\w*|fire|scam\w*)\b/i, 'tense'],
  [/\b(war|wars|law|illegal|crime\w*|disease|cancer|virus\w*|health|hospital)\b/i, 'serious'],
  [/\b(money|cash|price\w*|rich|profit\w*|business|invest\w*|cost\w*|salary|cheap|expensive|coins?)\b/i, 'upbeat'],
  [/\b(medieval|ancient|history|historic\w*|century|centuries|old|craft\w*|forge\w*|tradition\w*|grandma)\b/i, 'warm'],
  [/\b(sleep\w*|relax\w*|ocean|forest|garden\w*|tea|meditat\w*)\b/i, 'calm'],
  [/\b(why|how|secret\w*|myster\w*|science|physics|work|works)\b/i, 'curious'],
];
export const moodOfTopic = (text: string) => TOPIC_MOOD.find(([re]) => re.test(text))?.[1];

const MOVES = ['cam_pan', 'whip', 'zoom_through', 'cam_push', 'light_leak', 'cam_tilt'];
/**
 * Footage beat boundaries by transition style. cuts = the editor's default (fbCuts: hard cuts, a move only where it carries meaning);
 * mixed = a move on about every 2nd boundary; dynamic = a move on every boundary. Never the same move twice in a row, rotating through
 * MOVES. A 3d boundary where the Blender camera whips (spec beats[i].move = 'whip') stays a cut: the camera already moves.
 */
export function boundaryKinds(base: string[], style: TransitionStyle, seed: number, moves3d: (string | undefined)[] = []): string[] {
  if (style === 'cuts') return base;
  let k = seed % MOVES.length, last = '';
  return base.map((b, i) => {
    if (i === 0) return 'cut';
    if (moves3d[i] === 'whip') return 'cut';
    const want = style === 'dynamic' || b !== 'cut' || i % 2 === 1;
    if (!want) return 'cut';
    let m = b !== 'cut' && b !== last ? b : MOVES[k++ % MOVES.length];
    if (m === last) m = MOVES[k++ % MOVES.length];
    last = m;
    return m;
  });
}
