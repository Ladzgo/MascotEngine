// Graphic layer of footage beats (3d / stock / commentary): animated Lottie stickers picked from the narration (assets/lottie,
// LottieFiles free animations under the Lottie Simple License), the beat-boundary transition style, and the density knobs from
// episode.style (graphics low|normal|high, transitions cuts|mixed|dynamic, sfx). Pure: the caller passes the sticker manifest.
import type {Sticker} from './types.js';

export type StickerItem = {id: string; file: string; tags: string[]};
export type Density = 'low' | 'normal' | 'high';
export type TransitionStyle = 'cuts' | 'mixed' | 'dynamic';

/** a word (lower-case, stripped) -> sticker tag; first match in spoken order wins. Deterministic, no LLM. */
const WORDS: [RegExp, string][] = [
  [/^(money|cash|dollars?|paid|pay|price[sd]?|cost[ss]?|costs|expensive|cheap|budget|salary|wealth|rich|profit|savings?|spend\w*|bucks|euros?)$/, 'money'],
  [/^(coins?|pennies|penny|cents?|gold)$/, 'coin'],
  [/^(time|clock|hours?|minutes?|years?|decades?|centur(y|ies)|ages?|day|days|week|weeks|old|older|history|medieval|ancient)$/, 'clock'],
  [/^(seconds?|fast|faster|quick\w*|instant\w*|countdown|deadline|soon|wait\w*)$/, 'timer'],
  [/^(fire|burn\w*|hot|heat|flames?|blaze|smok\w*|cook\w*|roast\w*|oven)$/, 'fire'],
  [/^(explod\w*|explosion|blast|boom|burst\w*|crash\w*|shatter\w*|destroy\w*|blow\w*|bomb)$/, 'explosion'],
  [/^(love\w*|heart\w*|favou?rite|romance)$/, 'heart'],
  [/^(why|how|what|who|question\w*|wonder\w*|mystery|myster\w*|secret\w*)$/, 'question'],
  [/^(idea\w*|smart|clever|genius|invent\w*|discover\w*|solution|solv\w*|trick|hack|fix\w*|answer\w*|reason)$/, 'lightbulb'],
  [/^(star|stars|best|top|famous|amazing|perfect)$/, 'star'],
  [/^(good|great|works?|working|success\w*|easy|yes|true|correct|safe|safer)$/, 'check'],
  [/^(wrong|never|myth|false|fake|bad|fail\w*|mistake\w*|lie|lies|nope)$/, 'cross'],
  [/^(danger\w*|warning|careful|risk\w*|toxic|poison\w*|deadly|threat\w*|crack\w*|stress\w*|weak\w*|break\w*|broke\w*)$/, 'warning'],
  [/^(rocket|launch\w*|space|orbit|moon)$/, 'rocket'],
  [/^(grow\w*|rise[sn]?|rising|increas\w*|double[sd]?|higher|boost\w*|gain\w*)$/, 'chartup'],
  [/^(drop\w*|fall\w*|fell|lower|decreas\w*|shrink\w*|loss|lose|losing|lost)$/, 'chartdown'],
  [/^(electric\w*|lightning|power\w*|energy|volts?|charg\w*|spark\w*)$/, 'lightning'],
  [/^(celebrat\w*|party|win|wins|won|winner|finally|congrat\w*)$/, 'confetti'],
  [/^(look\w*|search\w*|find\w*|found|inspect\w*|scien\w*|research\w*|stud(y|ies)|test\w*|measur\w*|detect\w*)$/, 'search'],
  [/^(lock\w*|secur\w*|protect\w*|seal\w*|sealed|tight)$/, 'lock'],
  [/^(brain\w*|think\w*|mind|memory|learn\w*|know\w*|remember)$/, 'brain'],
  [/^(funny|laugh\w*|joke\w*|ridiculous|silly)$/, 'laugh'],
  [/^(shock\w*|surpris\w*|crazy|insane|unbelievable|wow|whoa)$/, 'shocked'],
  [/^(sad|sorry|tragic|unfortunately|cry\w*)$/, 'sad'],
  [/^(water|wet|drops?|rain\w*|liquid|ocean|sea|river|oil|juice|perfume|scent)$/, 'water'],
  [/^(champion\w*|trophy|winner|record|award\w*|victory)$/, 'trophy'],
  [/^(world|earth|global\w*|countr(y|ies)|planet|international|everywhere)$/, 'globe'],
  [/^(machine\w*|engine\w*|gears?|mechani\w*|factory)$/, 'gear'],
  [/^(alarm\w*|alert\w*|bell|ring\w*|emergency)$/, 'alarm'],
  [/^(magic\w*|shine|shiny|clean\w*|fresh|beautiful)$/, 'sparkle'],
  [/^(watch\w*|eyes?|notice\w*|spot\w*|hidden|hide\w*)$/, 'eyes'],
  [/^(death|dead|die[sd]?|kill\w*|deadly|rotten|rot\w*|spoil\w*)$/, 'skull'],
  [/^(battery|batteries|charge[sd]?|phone)$/, 'battery'],
  [/^(speed\w*|mph|km|pressure|force)$/, 'speed'],
  [/^(cold|ice|icy|freez\w*|snow\w*|winter|frost\w*)$/, 'snow'],
  [/^(sun|sunny|summer|sunlight|bright)$/, 'sun'],
  [/^(plane|planes|airplane\w*|flight\w*|fly\w*|pilot\w*|wings?|jet\w*|aircraft)$/, 'plane'],
];
const EMOTION: Record<string, string> = {shocked: 'shocked', worried: 'warning', sad: 'sad', happy: 'star', excited: 'fire', thinking: 'thinking', confused: 'question', explaining: 'lightbulb', smug: 'sparkle', angry: 'explosion'};
const clean = (w: string) => w.toLowerCase().replace(/[^a-z']/g, '').replace(/'s$/, '');
export const tagOf = (word: string) => { const w = clean(word); return w.length > 1 ? WORDS.find(([re]) => re.test(w))?.[1] : undefined; };

export const densityOf = (v: unknown): Density => (v === 'low' || v === 'high' ? v : 'normal');
/** seconds between stickers: low = only beats with a matching word, one per beat; normal ~3 s; high ~2 s */
const GAP: Record<Density, number> = {low: 99, normal: 3, high: 2};

/** Safe slots (0-1 frame coords, sticker centre) on a tall frame: clear of the top bar / "Source:" credit (< 12 %), the top overlay band
 *  centre (13-45 %, ClipOverlay) and the captions (> 62 %). Alternate sides so two stickers never stack. */
const SLOTS: [number, number][] = [[0.8, 0.5], [0.2, 0.5], [0.82, 0.2], [0.18, 0.2], [0.8, 0.36], [0.2, 0.36]];

export type StickerIn = {narration: string; emphasis: string[]; emotion?: string; words: {w: string; start: number}[]; lead: number; durSec: number; beat: number; density: Density; overlayAt?: number};

/**
 * Stickers for one beat: the words of the line in spoken order that map to a tag with a file, each popping on its word, at least
 * GAP s apart; on normal/high a beat with no matching word still gets one from its emotion (else 'sparkle'), so something moves every
 * ~3 s. `used` = files already placed (the next pick of a tag takes its other variant). At most 2 per beat on normal, 3 on high.
 */
export function pickStickers(o: StickerIn, items: StickerItem[], used: Map<string, number>): Sticker[] {
  if (!items.length) return [];
  const byTag = (tag: string) => items.filter(x => x.tags[0] === tag);
  const fileFor = (tag: string) => { const xs = byTag(tag); if (!xs.length) return undefined; const n = used.get(tag) ?? 0; used.set(tag, n + 1); return xs[n % xs.length].file; };
  const gap = GAP[o.density], max = o.density === 'high' ? 3 : o.density === 'normal' ? 2 : 1, out: Sticker[] = [];
  const end = o.durSec - 0.6;
  const place = (tag: string, at: number) => {
    if (at > end || out.some(s => Math.abs(s.at - at) < Math.min(gap, 2)) || (o.overlayAt !== undefined && Math.abs(o.overlayAt - at) < 0.8)) return;
    const file = fileFor(tag);
    if (!file) return;
    const slots = o.overlayAt !== undefined ? SLOTS.slice(0, 2) : SLOTS; // a stat / word card fills the top band: stay at mid height then
    const [x, y] = slots[(o.beat * 2 + out.length) % slots.length];
    out.push({file, tag, at: Math.round(at * 1000) / 1000, x, y, size: o.density === 'high' ? 0.26 : 0.3, dur: Math.round(Math.min(2.2, o.durSec - at - 0.1) * 1000) / 1000});
  };
  const seen = new Set<string>();
  for (const w of o.words) {
    if (out.length >= max) break;
    const tag = tagOf(w.w);
    if (!tag || seen.has(tag) || !byTag(tag).length) continue;
    seen.add(tag);
    if (o.density !== 'low' || o.emphasis.some(e => clean(e) === clean(w.w)) || out.length === 0) place(tag, Math.max(0.15, w.start));
    if (o.density === 'low') break;
  }
  if (!out.length && o.density !== 'low') place(byTag(EMOTION[o.emotion ?? ''] ?? '').length ? EMOTION[o.emotion ?? ''] : 'sparkle', Math.max(0.2, o.lead + 0.3));
  // a long beat on normal/high: one more around the middle when nothing lands there
  if (o.density !== 'low' && out.length < max && o.durSec > gap * 1.6) {
    const mid = o.durSec / 2, near = o.words.find(w => w.start >= mid - 0.4), tag = near ? tagOf(near.w) : undefined;
    place(tag && byTag(tag).length ? tag : 'sparkle', near?.start ?? mid);
  }
  return out.sort((a, b) => a.at - b.at);
}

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
