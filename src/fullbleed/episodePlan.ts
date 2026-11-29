import {planShots, objectFor, candidatesFor, DISCOURSE} from './shots';
import {OBJECTS} from './objects';
import {objectAsset, characterAsset} from './assetPick';
import {byId} from '../assets/catalog';
import {drainOf, entityHero} from './entities';
import {ACTIONS, GROUPS, SETTINGS, CAMERAS, LAYOUTS, type Layout, type Setting} from './catalog';

type W = {w: string; start: number; end: number};
export type PlannedShot = {kind: string; at: number; why?: string; action: string};
export type ScenePlan = {env: Setting; pal: number; camera: number; zoom: 'wide' | 'close'; layout: Layout; shots: PlannedShot[]; companion?: string; character?: string; bgLoop?: string; /** footage-led video, beat without its own clip: the nearest strong clip, re-cropped */ reuse?: string; /** times that clip was on screen before: >= 1 draws it with another crop (photo) or segment (video) */ reuseN?: number; matchCut?: boolean; noStock?: boolean; headline?: string; wide?: boolean};
/** 16:9 stock rule: a clip the vision check scored <= 5 ('loosely related') loses to a large drawn hero; >= 7 plays full-frame with no drawn accent. */
export const wideStockDrop = (s: {stockFile?: string; stockScore?: number}, wide: boolean) => wide && !!s.stockFile && typeof s.stockScore === 'number' && s.stockScore <= 5;

/** Where each kind of subject likes to live; the engine rotates through these so neighbouring scenes never share a setting. */
const ENV_BY_GROUP: Record<string, Setting[]> = {
  money: ['vault', 'office', 'room'], rate: ['abstract', 'sky'], time: ['room', 'sky', 'abstract'], debt: ['room', 'street', 'abstract'], growth: ['abstract', 'sky', 'city'], spending: ['street', 'kitchen', 'room'],
  card: ['room', 'office', 'street'], safety: ['vault', 'room', 'abstract'], place: ['city', 'street', 'sky'], docs: ['office', 'room'], compare: ['abstract', 'office'], fall: ['abstract', 'street'], people: ['street', 'office', 'room', 'sky'], ideas: ['office', 'abstract', 'sky'], space: ['abstract'],
};
const ACTION_BY_GROUP: Record<string, string[]> = {
  money: ['drop', 'stack', 'pop_in', 'bounce'], rate: ['pulse', 'shake', 'grow'], time: ['pop_in', 'wobble', 'tilt'], debt: ['sink', 'shake', 'cross_out', 'fall'], growth: ['rise', 'grow', 'pulse', 'pop_in'],
  spending: ['slide_in_left', 'swipe', 'drop', 'cross_out'], card: ['swipe', 'slide_in_right', 'flip'], safety: ['lock', 'pop_in', 'check'], place: ['pop_in', 'pan_across', 'grow'], docs: ['slide_in_left', 'check', 'flip'],
  compare: ['compare_slide', 'pop_in', 'split'], fall: ['sink', 'fall', 'shake'], people: ['pop_in', 'bounce', 'slide_in_right'], ideas: ['pop_in', 'float', 'orbit'], space: ['pop_in', 'float'],
};
export const groupOf = (kind: string): string => Object.entries(GROUPS).find(([, v]) => v.includes(kind))?.[0] ?? 'ideas';

/** Same group first, then anything unused: a picture is only repeated when nothing else fits. */
const DEBT_TEXT = /\b(debts?|owe[sd]?|owing|loans?|borrow\w*)\b/i;
/** Pictures that only mean money (coins, cards, bills, rates): a battery or sleep video never gets them, not even as a variety fallback (after-tech had a DEBT HOLE). */
export const MONEY_ONLY = new Set(['coin_stacks', 'cash', 'wallet', 'piggy', 'jar_fill', 'coin_spin', 'vault', 'safe', 'bank', 'atm', 'card', 'card_swipe', 'paycheck', 'bills', 'receipts', 'tax_form', 'debt_counter', 'percent', 'price_up', 'pricetag', 'subscriptions', 'person_atm', 'person_bills', 'hole', 'snowball', 'ticker']);
// overdue bills / DUE stamps mean owing: a sentence about spending or a yearly total is not a bill (ep011: "You could spend $1,825 a year" over a DUE stack scored 5)
const BILLS = new Set(['bills', 'person_bills', 'receipts', 'debt_counter']), BILL_TEXT = /\b(bills?|due|overdue|owe[sd]?|owing|debts?|loans?|invoices?|receipts?|statements?|minimum)\b/i;
export const MONEY_TOPIC = /\$|\b(money|dollars?|cents?|debts?|loans?|invest\w*|sav(e|es|ed|ing|ings)|budget\w*|spend\w*|prices?|costs?|banks?|credit|tax(es)?|income|pay(s|ing|ment\w*)?|paid|cash|mortgage|rent|salary|wealth|retire\w*|stocks?|funds?|interest|cheap|expensive|afford\w*)\b/i;
/** A money video names money in at least a quarter of its sentences (min 2): one 'costs thousands in damage' made a lightning Short draw wallets and price tags (wr-lightning3). */
export const isMoneyTopic = (narrations: string[]) => narrations.filter(n => MONEY_TOPIC.test(n)).length >= Math.max(2, narrations.length / 4);
/** A sky-body video files moon/globe/sun under 'space' (not sleep/travel: a moon repeat became a bed, a globe's companion a plane). */
const groupIn = (kind: string, space: boolean) => (space && GROUPS.space.includes(kind) ? 'space' : groupOf(kind));
function fresh(kind: string, recent: string[], also: string[] = [], text = '', home: string[] = [], money = true, space = false): string {
  const bad = new Set([...recent, ...also, ...(money ? [] : MONEY_ONLY)]);
  if (!DEBT_TEXT.test(text)) bad.add('debt_counter'); // the red 'you owe' panel only illustrates owing
  if (!bad.has(kind)) return kind;
  const own = GROUPS[groupIn(kind, space)] ?? [], said = text.split(/\s+/).flatMap(candidatesFor);
  // another theme's literal picture only when the sentence names it (sc-moon2: a plane for 'It spins once every 27.3 days')
  const pool = [...own, ...home.flatMap(g => GROUPS[g] ?? []), ...Object.values(GROUPS).flat()].filter(k => OBJECTS[k] && !bad.has(k) && (!THEMED.has(k) || own.includes(k) || said.includes(k)));
  return pool[0] ?? kind;
}

const validSetting = (s: unknown): s is Setting => (SETTINGS as readonly string[]).includes(String(s));

/**
 * Plans every scene of an episode at once, so variety rules can look across beats: no subject within the last 6 scenes (or 2 shots), settings, palettes, camera moves
 * and layouts rotate (never the same twice in a row), zoom alternates wide/close. A beat's explicit `shot` (subject, action, setting, camera, layout) wins over inference.
 */
const strong = (s: {stockFile?: string; stockScore?: number}) => !!s.stockFile && (typeof s.stockScore !== 'number' || s.stockScore >= 7);
export const isFootageLed = (scenes: {stockFile?: string; stockScore?: number}[]) => scenes.filter(strong).length >= scenes.length / 3;
export function planEpisode(scenesIn: any[], wordsPer: W[][], durs: number[], o: {wide?: boolean} = {}): ScenePlan[] {
  // the 16:9 hook title states its claim as a draining counter + jar (gap 3: arrow and title text over a savings-account photo scored 2)
  const drains = scenesIn.map((s, i) => (o.wide && i === 0 && s.type === 'title' ? drainOf(s.narration ?? '') : undefined));
  // one style per video (docs/VISUAL-BAR.md): footage-led when a third of the beats have a matching clip (vision score >= 7, or unchecked); then a weak clip
  // is dropped and every talk/title/number beat without footage re-crops the nearest strong shot instead of a drawn icon
  const footage = isFootageLed(scenesIn);
  const dropped = scenesIn.map((s, i) => wideStockDrop(s, !!o.wide) || (footage && !!s.stockFile && !strong(s)) || (!!drains[i] && !!s.stockFile)), scenes = scenesIn.map((s, i) => (dropped[i] ? {...s, stockFile: undefined} : s));
  // a clip once per video (wr-lightning3 showed the waterspout on beats 5 and 7): a sentence that points back ("remember this building") gets the shot of the
  // beat that named it; else the least-shown clip, not one the 2 beats before or the 2 after show, nearest first; a repeat (n >= 1) is drawn with another crop/segment
  const shown: (string | undefined)[] = [], uses = new Map<string, number>();
  scenes.forEach(x => { if (x.stockFile) uses.set(x.stockFile, (uses.get(x.stockFile) ?? 0) + 1); });
  const reuseFor = (i: number): {file: string; n: number} | undefined => {
    const noun = /\b(?:this|that|these|those|same)\s+([a-z]{4,})/i.exec(String(scenes[i].narration ?? ''))?.[1].toLowerCase().replace(/s$/, '');
    const back = noun ? scenes.slice(0, i).findIndex((x, j) => !!shown[j] && new RegExp(`\\b${noun}`, 'i').test(String(x.narration ?? ''))) : -1;
    if (back >= 0) return {file: shown[back]!, n: 0};
    const dist = new Map<string, number>();
    scenes.forEach((x, j) => { if (x.stockFile && j !== i) dist.set(x.stockFile, Math.min(dist.get(x.stockFile) ?? Infinity, Math.abs(j - i) - (j < i ? 0.5 : 0))); });
    const near = new Set([shown[i - 1], shown[i - 2], scenes[i + 1]?.stockFile, scenes[i + 2]?.stockFile]);
    const all = [...dist.keys()].sort((a, b) => Number(near.has(a)) - Number(near.has(b)) || (uses.get(a) ?? 0) - (uses.get(b) ?? 0) || dist.get(a)! - dist.get(b)!);
    if (!all[0]) return undefined;
    const n = uses.get(all[0]) ?? 0;
    uses.set(all[0], n + 1);
    return {file: all[0], n};
  };
  const perScene: string[][] = [], out: ScenePlan[] = [];
  // the topic's own groups (what the storyboard's subjects belong to) are tried first when a picture must change: a running video never falls back to coins
  const money = isMoneyTopic(scenes.map(s => String(s.narration ?? ''))), space = /\b(moons?|orbit\w*|planets?|lunar)\b/i.test(scenes.map(s => s.narration ?? '').join(' '));
  const home = [...new Set(scenes.map(s => s.shot?.subject).filter((x): x is string => typeof x === 'string').map(groupOf))];
  const lastSix = () => perScene.slice(-8).flat(); // variety window = the last 8 beats (scenes), not 8 shots
  const envHist: Setting[] = []; // backdrops of drawn beats only (stock beats show footage)
  const usedAssets = new Set<string>();
  let prevEnv: Setting | undefined, prevLayout: Layout | undefined, prevCam = -1, talkN = 0;
  scenes.forEach((s, i) => {
    const sh = s.shot ?? {}, words = wordsPer[i] ?? [], dur = durs[i] ?? 4;
    const said = String(s.narration ?? '').split(/\s+/).filter(w => !DISCOURSE.test(w.toLowerCase().replace(/[^a-z]/g, ''))).flatMap(candidatesFor); // 'remember this building' never says 'brain'
    const billOk = BILL_TEXT.test(s.narration ?? ''), visuals = s.visuals?.filter((v: {kind: string}) => (money || !MONEY_ONLY.has(objectFor(v.kind))) && (billOk || !BILLS.has(objectFor(v.kind))) && (!LITERAL.has(objectFor(v.kind)) || said.includes(objectFor(v.kind))));
    const raw = planShots({...s, visuals: visuals?.length ? visuals : undefined}, words, dur, {seed: i, skip: perScene.at(-1)?.at(-1)});
    // a topic word said in the sentence ("battery", "sleep", "coffee") beats a storyboard subject the sentence never names (after-tech: pie for "sluggish chemistry")
    const topical = said.find(k => TOPICAL.has(k) && OBJECTS[k] && !perScene.slice(-1).flat().includes(k));
    if (typeof sh.subject === 'string' && OBJECTS[objectFor(sh.subject)] && (SUBJECT_SET.has(sh.subject)) && (!METAPHOR.has(sh.subject) && !LITERAL.has(sh.subject) || said.includes(sh.subject)) && (money || !MONEY_ONLY.has(sh.subject)) && (!BILLS.has(sh.subject) || BILL_TEXT.test(s.narration ?? '')) && (!topical || (said.includes(sh.subject) && !WEAK.has(sh.subject)))) raw[0] = {kind: sh.subject, at: 0, why: `shot.subject=${sh.subject}`};
    else if (topical) raw[0] = {kind: topical, at: 0, why: `shot.topic word -> ${topical}`};
    // the drawn subject lands when the voice says its word (max 1.2 s in; before that the backdrop/footage carries the beat)
    if (typeof sh.at === 'string' && raw[0]?.why?.startsWith('shot.')) {
      const w = words.find(x => x.w.toLowerCase().replace(/[^\p{L}\p{N}%$'-]/gu, '') === sh.at);
      if (w) raw[0] = {...raw[0], at: i === 0 ? 0 : Math.min(1.2, Math.max(0, w.start)), why: `${raw[0].why} @"${sh.at}"`}; // the hook beat shows its picture on frame 0
      for (let k = raw.length - 1; k > 0; k--) if (raw[k].at < raw[0].at + 1.5) raw.splice(k, 1); // later shots keep their spacing
    }
    const shots: PlannedShot[] = [];
    for (const [k, r] of raw.entries()) {
      const explicit = !!r.why?.startsWith('shot.') || !!r.why?.startsWith('visual') ;
      const kind = explicit && k === 0 && r.why!.startsWith('shot.') ? r.kind : fresh(r.kind, lastSix(), shots.map(x => x.kind), s.narration ?? '', home, money, space);
      shots.push({kind, at: r.at, why: kind === r.kind ? r.why : `${r.why} -> ${kind} (variety)`, action: k === 0 && ACTIONS.includes(sh.action) ? sh.action : ACTION_BY_GROUP[groupOf(kind)]?.[(i + k) % (ACTION_BY_GROUP[groupOf(kind)]?.length ?? 1)] ?? 'pop_in'});
    }
    if (s.type === 'chart') shots.splice(1); // the chart IS the picture: a later object replaced the plot with a clock (fb-wide)
    // an action/condition the sentence names ("charge", "freezing", "heat", "save") is a concrete picture: it beats a device symbol, a variety pick or a repeat (ep015: a laptop for "Don't charge in cold")
    if (!s.stockFile && !['big_number', 'chart', 'title'].includes(s.type)) shots.forEach((x, k) => {
      if (!(DEVICE.has(x.kind) || WEAK.has(x.kind) || /variety|fallback|mid-scene/.test(x.why ?? '') || perScene.at(-1)?.includes(x.kind))) return;
      const c = conceptHero(s.narration ?? '', new Set([...lastSix(), ...shots.map(y => y.kind), ...[...usedAssets].map(a => `asset:${a}`)]), money);
      if (c) { shots[k] = {...x, kind: c.kind, why: `${x.why} -> concept "${c.word}"`}; if (c.kind.startsWith('asset:')) usedAssets.add(c.kind.slice(6)); }
    });
    // a symbol any sentence could carry (shield, lock, magnifier...) loses the hero spot to a library object the sentence names (reference gap 2: a shield grid for 'the real reason')
    if (!s.stockFile && !['big_number', 'chart', 'title'].includes(s.type) && WEAK.has(shots[0]?.kind ?? '')) { const a = objectAsset(s.narration ?? '', usedAssets); if (a) { usedAssets.add(a.id); shots[0] = {...shots[0], kind: `asset:${a.id}`, why: `${shots[0].why} -> asset "${a.word}" (weak symbol)`}; } }
    // library assets (Fluent 3D, src/assets): a fallback/variety picture becomes the object the sentence names; a long one-picture beat gets it as its second shot
    if (!s.stockFile && !['big_number', 'chart', 'title'].includes(s.type)) {
      // a concept picture stays ('bolts' -> lightning, not a nut and bolt)
      for (const x of shots) if (/fallback|variety|mid-scene/.test(x.why ?? '') && !/concept/.test(x.why ?? '')) { const a = objectAsset(s.narration ?? '', usedAssets); if (a) { usedAssets.add(a.id); x.why = `${x.why} -> asset "${a.word}"`; x.kind = `asset:${a.id}`; } }
      const last = shots[shots.length - 1];
      if (shots.length < Math.ceil(dur / 2.6) && dur - last.at > 2.6) {
        const a = objectAsset(s.narration ?? '', usedAssets), w = a && words.find(x => x.w.toLowerCase().replace(/[^a-z]/g, '').startsWith(a.word));
        const at = Math.min(dur - 1.2, Math.max(last.at + 1.5, w?.start ?? (last.at + dur) / 2));
        if (a) { usedAssets.add(a.id); shots.push({kind: `asset:${a.id}`, at, why: `asset "${a.word}"`, action: 'pop_in'}); }
      }
    }
    // in a sky-body video 'spins' means the Moon/Earth turning: the orbit diagram beats a filler or a weak symbol (sc-moon2: skyline + plane)
    if (space && !s.stockFile && /\b(spin\w*|rotat\w*)\b/i.test(s.narration ?? '') && (WEAK.has(shots[0].kind) || /fallback|variety|mid-scene/.test(shots[0].why ?? '') || (!shots[0].kind.startsWith('asset:') && !said.includes(shots[0].kind))) && !perScene.at(-1)?.includes('orbit')) shots[0] = {...shots[0], kind: 'orbit', why: `${shots[0].why} -> orbit (spin, space topic)`};
    if (space && !/\b(sleep\w*|bed\w*|asleep|nap\w*)\b/i.test(s.narration ?? '')) shots.forEach(x => { if (x.kind === 'bed') { x.kind = 'moon'; x.why = `${x.why} -> moon (night, space topic)`; } }); // 'every night' in a Moon video is the Moon, not a bed
    // a chart only where the line compares or trends >= 2 numbers ('other tall buildings' drew bars, VISUAL-BAR): else the concept/object the sentence names, else no chart
    if (!['chart', 'big_number'].includes(s.type) && (String(s.narration ?? '').match(/\d[\d,.]*/g) ?? []).length < 2) {
      for (const x of shots) if (CHARTS.has(x.kind)) {
        const c = conceptHero(s.narration ?? '', new Set([...lastSix(), ...shots.map(y => y.kind), ...[...usedAssets].map(a => `asset:${a}`)]), money), a = c ? undefined : objectAsset(s.narration ?? '', usedAssets);
        const k = c?.kind ?? (a ? `asset:${a.id}` : undefined);
        if (k) { if (k.startsWith('asset:')) usedAssets.add(k.slice(6)); x.kind = k; x.why = `${x.why} -> ${k} (no chart without 2 numbers)`; }
      }
      if (shots.length > 1) shots.splice(0, shots.length, ...shots.filter((x, k) => k === 0 || !CHARTS.has(x.kind)));
    }
    // a named thing (country, '$100 buys $50', a king, 833,997%) is the hero before any topic/money symbol (16:9 gap 2: Venezuela showed coins and a laptop)
    const ent = !s.stockFile && ['talk', 'big_number'].includes(s.type) ? entityHero(s.narration ?? '') : undefined;
    if (ent && !perScene.at(-1)?.includes(ent.kind)) { shots[0] = {...shots[0], kind: ent.kind, why: `entity: ${ent.why}`}; if (ent.kind.startsWith('asset:')) usedAssets.add(ent.kind.slice(6)); }
    const dr = drains[i];
    if (dr) shots.splice(0, shots.length, {kind: `drain:${dr.a}|${dr.b}`, at: 0, why: `hook drain ${dr.a} -> ${dr.b}`, action: 'pop_in'});
    // a character (a person doing it, or a face reacting) beside the hero in every third drawn beat
    const character = !s.stockFile && i % 3 === 1 && ['talk', 'list', 'checklist', 'timeline'].includes(s.type) ? characterAsset(s.narration ?? '', String(s.emotion ?? 'neutral'), usedAssets) : undefined;
    if (character) usedAssets.add(character);
    perScene.push(shots.map(x => x.kind));
    const g = groupIn(shots[0].kind, space), envs = ENV_BY_GROUP[g] ?? ['abstract'];
    // backdrop: the explicit/group choice unless it was seen in the last 8 drawn beats, then the least recently used one (group settings first)
    const recent = envHist.slice(-8), age = (e: Setting) => { const k = recent.lastIndexOf(e); return k < 0 ? Infinity : recent.length - k; };
    const pref = [...(validSetting(sh.setting) ? [sh.setting] : []), ...envs.slice(i % envs.length), ...envs, ...SETTINGS] as Setting[];
    let env: Setting = pref.find(e => age(e) === Infinity) ?? [...pref].sort((a, b) => age(b) - age(a))[0];
    if (env === prevEnv) env = pref.find(e => e !== prevEnv) ?? env;
    if (!s.stockFile) envHist.push(env);
    let camera = typeof sh.camera === 'string' && CAMERAS.includes(sh.camera as any) ? CAMERAS.indexOf(sh.camera as any) % 4 : (prevCam + 1 + (i % 2)) % 4;
    if (camera === prevCam) camera = (camera + 1) % 4;
    // layout: content decides first, talk beats rotate through the composed layouts
    let layout: Layout;
    // another theme's literal picture only when the sentence names it (lf-inflation-fb: a bed beside a brain for 'doing okay with your savings', shorts + gas pump for 'buying power')
    const companion = GROUPS[g]?.find(k => OBJECTS[k] && !METAPHOR.has(k) && (!LITERAL.has(k) && !(money && THEMED.has(k)) || said.includes(k)) && (money || !MONEY_ONLY.has(k)) &&!shots.some(x => x.kind === k) && !lastSix().includes(k));
    if (s.stockFile) layout = 'broll'; // footage carries the beat alone, whatever the storyboard asked: an icon or headline on a photo is two layers (VISUAL-BAR)
    else if (typeof sh.layout === 'string' && (LAYOUTS as readonly string[]).includes(sh.layout)) layout = sh.layout === 'kinetic' && i > 0 && s.type !== 'big_number' ? 'hero' : sh.layout as Layout;
    else if (s.type === 'chart') layout = 'dataviz';
    else if (s.stockFile) layout = 'broll'; // footage carries the beat alone: an icon pasted on a photo is two styles in one frame (VISUAL-BAR)
    else if (dropped[i]) layout = 'hero';
    else if (s.type !== 'talk') layout = 'hero';
    else {
      // no grid: one picture six times read as clip art (fbw-ep014: six phones); no headline layout in the rotation: one text layer, the headline is for the hook and number reveals (VISUAL-BAR)
      const order: Layout[] = ['hero', 'split'];
      layout = order[talkN % order.length]; talkN++;
      if (layout === 'split' && !companion) layout = 'hero';
      if (layout === prevLayout) layout = layout === 'hero' ? 'kinetic' : 'hero';
    }
    if ((layout === 'pip' || layout === 'broll') && !s.stockFile) layout = 'hero';
    if (o.wide && s.stockFile && (s.stockScore ?? 0) >= 7) layout = 'broll'; // a clip the vision check calls a match carries the beat alone
    // a drawn beat of 4 s+ that still has one picture gets its group companion half-way (QA change rate: a new picture every <= 3 s; ep017 failed at 3.3 s)
    if (shots.length === 1 && dur >= 4 && companion && !s.stockFile && s.type === 'talk' && !['split', 'grid', 'dataviz'].includes(layout)) shots.push({kind: companion, at: Math.min(dur - 1.5, Math.max(shots[0].at + 1.5, dur / 2)), why: 'companion (change rate)', action: 'pop_in'});
    if (ent?.headline && layout === 'split') layout = 'kinetic'; // the huge number needs the headline slot
    if (layout === 'grid') layout = WEAK.has(shots[0]?.kind ?? '') ? 'kinetic' : 'hero'; // an explicit shot.layout grid too // six shields for 'the real reason' read as clip art (ep016); a full-size lone symbol was clipped, so the headline carries it
    // drawn icons never stand on footage: no footage loops behind drawn beats (two styles per frame read as a template, VISUAL-BAR)
    // data beats (list/compare...) keep their cards but stand on footage too, no drawn hero (sc-moon2: a balance scale in a moon video)
    const ru = footage && !s.stockFile && FOOTAGE_TYPES.has(s.type) ? reuseFor(i) : undefined, reuse = ru?.file;
    if (reuse) layout = 'broll';
    shown[i] = (s.stockFile as string | undefined) ?? reuse;
    out.push({env, pal: (i + (g.length % 4)) % 4, camera, zoom: i % 2 ? 'close' : 'wide', layout, shots, companion, character: layout === 'broll' ? undefined : character, ...(ru ? {reuse: ru.file, reuseN: ru.n} : {}), ...(dropped[i] ? {noStock: true} : {}), ...(ent?.headline ? {headline: ent.headline} : {}), ...(o.wide ? {wide: true} : {})});
    prevEnv = env; prevLayout = layout; prevCam = camera;
  });
  // palettes: never the same index twice in a row
  out.forEach((p, i) => { if (i && p.pal === out[i - 1].pal) p.pal = (p.pal + 1) % 4; });
  markMatchCuts(out, scenes);
  return out;
}
const SUBJECT_SET = new Set(Object.keys(OBJECTS));
const FOOTAGE_TYPES = new Set(['talk', 'title', 'big_number', 'list', 'checklist', 'compare', 'before_after', 'stats', 'timeline']);
// symbols any sentence could carry: a topic object the sentence names beats them (en-sleep title: a clock for "memory after missing eight hours of sleep" scored 5)
const CHARTS = new Set(['line_chart', 'bars3d', 'bars_arrow', 'chart', 'pie', 'gauge', 'donut']);
export const WEAK = new Set(['hole', 'clock', 'calendar', 'hourglass', 'gears', 'bulb', 'people', 'magnifier', 'shield', 'lock', 'scale', 'pie', 'percent', 'arrow_up', 'arrow_down', 'doc', 'clipboard']);
// literal things (food, sky bodies): a storyboard pick only stands when the sentence names it (sc-moon2: a burger for "as it orbits", a sun for the Moon)
const LITERAL = new Set([...GROUPS.food, ...GROUPS.space]);
const THEMED = new Set(['food', 'space', 'sport', 'health', 'travel', 'tech', 'sleep', 'science'].flatMap(g => GROUPS[g]));
const TOPICAL = new Set(['sport', 'health', 'travel', 'tech', 'food', 'science', 'sleep', 'space'].flatMap(g => GROUPS[g]).filter(k => !WEAK.has(k) && !['person_walking', 'globe', 'sun'].includes(k)));

/** Variety numbers of a plan: share of plain beats (one centred object on a talk beat), distinct pictures, closest repeat, stock share, layout mix. Targets: plain <= 25%, distinct >= 60%, repeat gap >= 8. */
export function planStats(plans: ScenePlan[], scenes: {type: string; stockFile?: string; stock?: unknown}[]) {
  const n = plans.length, first = plans.map(p => p.shots[0]?.kind), layouts: Record<string, number> = {};
  plans.forEach(p => { layouts[p.layout] = (layouts[p.layout] ?? 0) + 1; });
  let gap = Infinity;
  first.forEach((k, i) => { for (let j = i - 1; j >= 0; j--) if (first[j] === k) { gap = Math.min(gap, i - j); break; } });
  return {
    beats: n, layouts, plainShare: n ? plans.filter((p, i) => p.layout === 'hero' && scenes[i].type === 'talk' && !scenes[i].stock).length / n : 0,
    distinct: n ? new Set(first).size / n : 0, minRepeatGap: gap === Infinity ? null : gap, stockShare: n ? scenes.filter(s => s.stock || s.stockFile).length / n : 0,
  };
}

/** Silhouette classes for match cuts: two beats in a row whose heroes share a silhouette cut hard on the shape (an editor's match cut), no camera transition. */
const SHAPES: Record<string, string[]> = {
  round: ['clock', 'coin_stacks', 'coin_spin', 'gauge', 'pie', 'donut', 'globe', 'sun', 'moon', 'apple', 'stopwatch', 'snowball', 'percent', 'atom', 'medal', 'burger', 'brain'],
  tall: ['battery', 'thermometer', 'phone', 'flask', 'hourglass', 'pill', 'drop', 'bulb', 'gas_pump', 'rocket', 'ladder', 'flame', 'trophy'], // not the squat jar or cup: jar -> thermometer read as a plain cut (lf-inflation-fb 128.7 s)
  box: ['laptop', 'doc', 'card', 'card_swipe', 'calendar', 'calculator', 'clipboard', 'tax_form', 'receipts', 'bills', 'paycheck', 'book', 'safe', 'vault', 'atm', 'chip', 'subscriptions'],
};
export const shapeOf = (kind: string) => Object.entries(SHAPES).find(([, v]) => v.includes(kind))?.[0];
/** Marks beat i as a match cut when it and beat i-1 are drawn heroes of the same silhouette; it also takes the previous framing so the shapes line up. */
export function markMatchCuts(plans: ScenePlan[], scenes: {stockFile?: string; type?: string}[]): void {
  plans.forEach((p, i) => {
    const q = plans[i - 1], a = q?.shots.at(-1)?.kind, b = p.shots[0]?.kind;
    if (!q || !a || !b || scenes[i].stockFile || scenes[i - 1].stockFile || ![p.layout, q.layout].every(l => l === 'hero' || l === 'kinetic') || scenes[i].type !== 'talk' || scenes[i - 1].type !== 'talk' || !shapeOf(a) || shapeOf(a) !== shapeOf(b)) return;
    p.matchCut = true; p.zoom = q.zoom; p.layout = q.layout; p.shots[0] = {...p.shots[0], at: 0}; // the shape must be on screen on the cut frame
  });
}

/** Verbs/conditions with a concrete picture, in the order tried (procedural object or library asset). */
const CONCEPTS: [RegExp, string[]][] = [
  [/^(charg(e|es|ed|ing|er)|plug(s|ged)?|recharg\w*)$/, ['asset:fluent-electric-plug']],
  [/^(cold|colder|freez\w*|frozen|winter\w*|icy|frost\w*)$/, ['asset:fluent-snowflake', 'thermometer']],
  [/^(heat|hot|warm(s|er|ing|ed)?|burn\w*)$/, ['flame', 'asset:fluent-fire']],
  [/^(sav(e|es|ed|ing|ings))$/, ['piggy', 'jar_fill']],
  [/^(sleep\w*|asleep|nap\w*)$/, ['bed', 'moon']],
  [/^(fees?|surcharges?|charges)$/, ['receipts', 'bills']],
  [/^(calculat\w*|math|numbers|verify|check)$/, ['calculator']],
  [/^(disasters?|crack\w*|broken|break\w*|fail\w*|danger\w*|risk\w*)$/, ['asset:fluent-warning']],
  [/^(lose|loses|losing|lost|wast(e|es|ed|ing))$/, ['asset:fluent-money-with-wings']],
  [/^(run|runs|running|walk\w*|steps?)$/, ['shoe', 'person_walking']],
  [/^(lightning|thunder\w*|storms?|stormy|bolts?|strikes?|struck)$/, ['asset:fluent-cloud-with-lightning', 'asset:fluent-high-voltage', 'asset:fluent-cloud-with-lightning-and-rain']],
  [/^(buildings?|skyscrapers?|towers?|tall)$/, ['asset:fluent-office-building', 'asset:fluent-cityscape', 'skyline']],
  [/^(lakes?|rivers?|seas?|oceans?|waters?|bay|gulf)$/, ['asset:fluent-national-park', 'asset:fluent-water-wave']],
  [/^(mountains?|peaks?|hills?)$/, ['asset:fluent-mountain', 'mountain']],
];
const DEVICE = new Set(['phone', 'laptop', 'chip', 'gears', 'asset:fluent-mobile-phone', 'asset:fluent-laptop']);
export function conceptHero(text: string, avoid: Set<string>, money = true): {kind: string; word: string} | undefined {
  for (const w of text.toLowerCase().replace(/[^a-z' ]/g, ' ').split(/\s+/)) for (const [re, kinds] of CONCEPTS) {
    if (!re.test(w)) continue;
    const k = kinds.find(x => !avoid.has(x) && !avoid.has(x.slice(6)) && (x.startsWith('asset:') ? !!byId(x.slice(6)) : !!OBJECTS[x]) && (money || !MONEY_ONLY.has(x)));
    if (k) return {kind: k, word: w};
  }
  return undefined;
}

/** Pictures that are a statement (a prize, a weight, a pit): never an unasked companion (a #1 trophy beside 'winter months can cost you', fbw-ep014). */
const METAPHOR = new Set(['trophy', 'anchor', 'hole', 'rocket', 'ladder', 'dice', 'snowball', 'debt_counter', 'medal', 'person_celebrate']);
