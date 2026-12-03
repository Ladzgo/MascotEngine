// Commentary format, step 1-2 (docs/COMMENTARY.md): find ONE Creative Commons (CC BY) YouTube video about the topic and download it.
// YouTube's only CC licence is CC BY 3.0, so videoLicense=creativeCommon + status.license === 'creativeCommon' = reuse with credit.
// Read-only Data API with the free YOUTUBE_API_KEY: 1 search.list (100 units) + 1 videos.list (1 unit) per topic, cached in data/commentary-search.json.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {extractJson, STAGE_MODELS, type Client} from '../llm/llm.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const CACHE = path.join(ROOT, 'data/commentary-search.json');
// 12-02: a write during a full disk left the cache at 0 bytes and every search after it threw "Unexpected end of JSON input", which the
// footage verdict read as "no footage" (gold went to a stock Short). A broken cache is an empty one; writes are atomic (tmp + rename).
const readCache = (): Record<string, {at: number; items: any[]}> => { try { return JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { return {}; } };
const writeCache = (c: object) => { fs.mkdirSync(path.dirname(CACHE), {recursive: true}); fs.writeFileSync(`${CACHE}.tmp`, `${JSON.stringify(c, null, 1)}\n`); fs.renameSync(`${CACHE}.tmp`, CACHE); };
/** Downloaded sources: untrusted media, one empty dir per video, never in git (assets/stock-cache is ignored). */
export const MEDIA = path.join(ROOT, 'assets/stock-cache/commentary');
export const CC_LICENSE = 'CC BY 3.0 (YouTube Creative Commons)';

/** cropX: hand-set subject centre (0-1) for the whole video in source.json, e.g. to keep a picture-in-picture inset out of the 9:16 window. */
export type Source = {videoId: string; url: string; title: string; channel: string; channelUrl: string; license: string; durSec: number; views: number; score: number; cropX?: number; definition?: string; /** channel upload count (channels.list), a reupload-mill signal */ channelVideos?: number; /** the downloaded file's frame size (download() sets it) */ w?: number; h?: number; /** discovery's title judge, 0-10 */ stop?: number};

/** ISO 8601 duration (PT1H2M3S) -> seconds. */
export const isoSec = (d: string) => { const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d ?? '') ?? []; return (+(m[1] ?? 0)) * 3600 + (+(m[2] ?? 0)) * 60 + (+(m[3] ?? 0)); };

/** Pure: CC-licensed, flat (no 360), 20 s - 15 min; raw footage beats someone else's narrated explainer (its burned-in captions and edit fight ours). */
export function rankSources(items: any[]): Source[] {
  return items.map((v, i) => {
    const title = String(v.snippet?.title ?? ''), durSec = isoSec(v.contentDetails?.duration), views = Number(v.statistics?.viewCount ?? 0);
    const raw = /time ?lapse|high.speed|in action|footage|operation|operating|going through|using|walk|tour|onboard|close ?up|b-?roll|creative commons|copyright.free/i.test(title) ? 1 : 0;
    const narrated = /#shorts|explained|how .* works?|\bwhy\b|top \d+|facts|documentary|vlog|episode \d|podcast|interview|lecture|webinar|talk\b|review/i.test(title) ? 1 : 0;
    // striking = big/hot/fast/moving things the eye locks on in the first second (ref B: a trench full of fish, not a talking head)
    const striking = /molten|giant|huge|massive|enormous|machine|factory|forg|cast|pour|blast|explo|crash|launch|drone|aerial|slow.?motion|close.?up|satisfying|making|process|build|construct|demolition|lift|crane|wave|flood|fire|lava|ice/i.test(title) ? 0.5 : 0;
    // outlier: views per subscriber (topics:yt signal); a small channel with many views = footage people watch to the end. _subs from channels.list
    const subs = Number(v._subs);
    const outlier = Number.isFinite(subs) && v._subs !== undefined ? Math.min(1, Math.max(-0.5, Math.log10((views + 1) / Math.max(subs, 1000)) / 2)) : 0;
    // a long vlog is mostly talking and waiting: 40 s - 4 min clips hold the whole action densely (and describe in minutes, not an hour)
    const long = Math.max(0, (durSec - 240) / 240);
    const score = Math.round((Math.log10(views + 10) + raw + striking + outlier - narrated - long + (v.contentDetails?.definition === 'hd' ? 0.5 : 0) - i * 0.05) * 100) / 100;
    return {videoId: String(v.id), url: `https://www.youtube.com/watch?v=${v.id}`, title, channel: String(v.snippet?.channelTitle ?? ''), channelUrl: `https://www.youtube.com/channel/${v.snippet?.channelId ?? ''}`, license: CC_LICENSE, durSec, views, score, definition: String(v.contentDetails?.definition ?? ''), ...(Number.isFinite(Number(v._videos)) && v._videos !== undefined ? {channelVideos: Number(v._videos)} : {}),
      ok: v.status?.license === 'creativeCommon' && v.contentDetails?.projection !== '360' && !/\b360\b|\bvr\b/i.test(title) && durSec >= 20 && durSec <= 900};
  }).filter(s => s.ok).map(({ok: _, ...s}) => s).sort((a, b) => b.score - a.score);
}

export async function searchSources(key: string, query: string, o: {refresh?: boolean; log?: (m: string) => void} = {}): Promise<Source[]> {
  const cache = readCache();
  if (!o.refresh && cache[query] && Date.now() - cache[query].at < 30 * 86400e3) return rankSources(cache[query].items);
  const get = async (p: string) => { const r = await fetch(`https://www.googleapis.com/youtube/v3/${p}&key=${encodeURIComponent(key)}`, {signal: AbortSignal.timeout(20000)}); if (!r.ok) throw new Error(`YouTube HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`); return r.json() as Promise<any>; };
  let s: any;
  try { s = await get(`search?part=snippet&type=video&videoLicense=creativeCommon&videoEmbeddable=true&maxResults=25&relevanceLanguage=en&q=${encodeURIComponent(query)}`); }
  catch (e) {
    // 400 "API key not valid" (12-02) / 401 too: the free yt-dlp web search needs no key
    if (!/HTTP (400|401|403|429)/.test((e as Error).message)) throw e;
    // search quota spent (100 units a search, 10 000 a day): the web search's Creative Commons filter via yt-dlp costs none; download() re-checks the licence
    cache[query] = {at: Date.now(), items: ytdlpSearch(query)};
    writeCache(cache);
    o.log?.(`source: ${cache[query].items.length} CC results for "${query}" (yt-dlp web search, API quota spent)`);
    return rankSources(cache[query].items);
  }
  const ids = (s.items ?? []).map((it: any) => it.id?.videoId).filter(Boolean);
  const v = ids.length ? await get(`videos?part=snippet,contentDetails,statistics,status&id=${ids.join(',')}`) : {items: []};
  const chIds = [...new Set((v.items ?? []).map((x: any) => x.snippet?.channelId).filter(Boolean))];
  const ch = chIds.length ? await get(`channels?part=statistics&id=${chIds.join(',')}`).catch(() => ({items: []})) : {items: []}; // 1 unit
  const subs = new Map((ch.items ?? []).map((c: any) => [c.id, Number(c.statistics?.subscriberCount ?? NaN)]));
  const vids = new Map((ch.items ?? []).map((c: any) => [c.id, Number(c.statistics?.videoCount ?? NaN)]));
  for (const x of v.items ?? []) if (subs.has(x.snippet?.channelId)) { x._subs = subs.get(x.snippet.channelId); x._videos = vids.get(x.snippet.channelId); }
  const byId = new Map((v.items ?? []).map((x: any) => [x.id, x]));
  cache[query] = {at: Date.now(), items: ids.map((id: string) => byId.get(id)).filter(Boolean)}; // search order kept: relevance is part of the rank
  writeCache(cache);
  o.log?.(`source: ${ids.length} CC results for "${query}"`);
  return rankSources(cache[query].items);
}

/** Pure: yt-dlp --flat-playlist entries -> the API item shape rankSources reads (no subscriber count, definition unknown). */
export const flatItems = (entries: any[]): any[] => entries.filter(e => /^[A-Za-z0-9_-]{11}$/.test(e?.id ?? '') && e.duration).map(e => ({id: e.id,
  snippet: {title: String(e.title ?? ''), channelTitle: String(e.channel ?? e.uploader ?? ''), channelId: String(e.channel_id ?? '')},
  contentDetails: {duration: `PT${Math.round(e.duration)}S`}, statistics: {viewCount: Number(e.view_count ?? 0)}, status: {license: 'creativeCommon'}, via: 'yt-dlp'}));

function ytdlpSearch(query: string): any[] {
  const r = spawnSync('yt-dlp', ['--flat-playlist', '-J', '--playlist-end', '25', `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIwAQ%3D%3D`], {encoding: 'utf8', timeout: 120000, maxBuffer: 64 << 20});
  try { return flatItems(JSON.parse(r.stdout).entries ?? []); } catch { throw new Error(`yt-dlp search failed for "${query}": ${(r.stderr || '').slice(-200)}`); }
}

/** Channels that mark other people's footage as CC (reupload mills): edit src/commentary/blocklist.json. */
export const BLOCKED: string[] = JSON.parse(fs.readFileSync(new URL('./blocklist.json', import.meta.url), 'utf8')).channels;

/** Pure: hard rejects before any download: talking heads, slideshows and compilations of other people's clips, below-HD video,
 *  and "original footage?" signals: a blocklisted channel, a listicle title ("10 amazing inventions"), a channel uploading thousands of videos. */
export const rejectReason = (s: Source, blocked = BLOCKED): string => /podcast|interview|lecture|webinar|slideshow|slide show|presentation|reaction|compilation|top \d+|lyrics|music video|news\b|reupload/i.test(s.title) ? 'talking head / slideshow / compilation title'
  : s.definition === 'sd' ? 'below HD'
  // cm-rollingmill: a 28 s source gave 8 near-identical shots for 10 lines (each shot once) -> reused shots, 88 words
  : s.durSec < 40 ? 'under 40 s (too little footage for a 30 s Short)'
  // glassblowing 12-02: a bong shop's "How it's Made: Hand Pipes" topped the list, a kids' cartoon, a "101" lesson and a torch comparison came next
  : /\b(bongs?|weed|cannabis|marijuana|420|dab rigs?|vapes?|smoke shop|hand pipes?|glass pipes?|hookah)\b/i.test(`${s.title} ${s.channel}`) ? 'drug paraphernalia (not channel-safe)'
  : /\bfor kids\b|\bkids? (learning|video|science)\b|\bcartoon|\banimat(ed|ion)\b|\bnursery\b|\bpreschool|\bdoodles?\b/i.test(`${s.title} ${s.channel}`) ? 'kids / cartoon / animation title'
  // a TV station's broadcast posted by a viewer (tornado chasing 12-02: "Weatherman ... caught a tornado on the street cam"): not theirs to licence
  : /\bweatherman\b|\bmeteorologist\b|\bnews (anchor|station|broadcast|channel)\b|\btv station\b|\blive (on )?tv\b|\bon air\b|\bstreet cam\b|\btraffic cam\b/i.test(s.title) ? 'TV broadcast / public camera footage (not the uploader\'s to licence)'
  // "How gold is mined" 12-02: Business Television investor pitches, a law firm's tornado advert
  : /\binvestors?\b|\bstocks?\b|\bshares\b|\bticker\b|\b(TSX|NYSE|NASDAQ)\b|\bnext big\b|\bopportunity\?|\blaw firm\b|\battorneys?\b|\blawyers?\b|\bbusiness television\b|\binsurance\b/i.test(`${s.title} ${s.channel}`) ? 'advert / investor pitch / law firm'
  : /\b101\b|\btutorial\b|\bbeginners?\b|\blessons?\b|\bcompar(ing|ison)\b|\bvs\.?\s|\bunboxing\b|\bday in (the|my) life\b|\bvlog\b|\blive ?stream\b|\bwebcam\b|\basmr\b/i.test(s.title) ? 'lesson / comparison / vlog / livestream title (talking, not the process)'
  : blocked.some(b => b.toLowerCase() === s.channel.trim().toLowerCase()) ? 'blocklisted channel (reuploads other people\'s footage as CC)'
  : /\b(amazing|incredible|ingenious|genius|unbelievable|crazy|clever|coolest|smartest|best|satisfying|oddly)\b.{0,30}\b(inventions|gadgets|machines|tools|workers|ideas|tricks|moments|people|videos|clips)\b/i.test(s.title)
    // cm-wildweather: "5 Terrifying Natural Disasters Caught on Camera", "Most Horrific Weather Moments Caught On Security Cameras #trending"
    || /\b\d+\s+(?:\S+\s+){0,3}(?:disasters|moments|times|things|storms|tornadoes|accidents|fails)\b|\bmoments caught\b|(?:videos?|clips?|moments?) caught on (?:security )?cameras?\b|caught on (?:security )?cameras\b|#(?:trending|mustwatch|viral)\b/i.test(s.title) ? 'listicle title (clips gathered from other channels)'
  // a mill reposts several clips a day; shortcut: 5000 is a guess from the two known mills, tune when a real footage channel trips it
  : (s.channelVideos ?? 0) > 5000 ? `channel has ${s.channelVideos} uploads (reupload mill?)` : '';

/** What the vision model saw in 3 frames of a candidate (shots.ts peekVideo): real camera footage?, scroll-stop 0-10 for the topic, a watermark. */
export type Peek = {real: boolean; stop: number; logo: string; what: string; model: string; /** 0-10 from the frames: visible action, "never seen this", extreme size (older peeks lack them) */ action?: number; surprise?: number; scale?: number};
/** Pure: scroll-stop strength of a peeked candidate: the vision stop score, its action/surprise/scale parts (each weighted 0.4, a missing
 *  one counts as `stop`), and the measured motion (median ffmpeg YDIF, capped at 30, up to +5); the title-based score only breaks ties. */
export function strike(x: {src: Source; motion: number[]; peek: Peek}): number {
  const med = [...x.motion].sort((a, b) => a - b)[Math.floor(x.motion.length / 2)] ?? 0, p = x.peek;
  return p.stop + 0.4 * ((p.action ?? p.stop) + (p.surprise ?? p.stop) + (p.scale ?? p.stop)) + Math.min(30, med) / 6 + x.src.score * 0.05 + framing(x.src);
}
/** Pure: the source's frame size: vertical footage fills a 9:16 Short whole (+2), a 1080p+ original survives the 9:16 crop sharp (+1),
 *  under 720p is soft after the crop (-2); unknown size (not downloaded yet) 0. */
export const framing = (s: Pick<Source, 'w' | 'h'>) => !s.w || !s.h ? 0 : (s.h > s.w ? 2 : 0) + (Math.min(s.w, s.h) >= 1080 ? 1 : Math.min(s.w, s.h) < 720 ? -2 : 0);
/** Pure: the peeked candidates, rejects dropped (game/animation/slideshow, another channel's watermark, scroll-stop < 3), best first by
 *  `strike` (what the frames show): "Watch Hot Steel Transform" was a lathe, "lava in water" Minecraft.
 *  `approved` (Studio source browser) videoIds are never dropped: a human looked at the clip, the 3-frame peek did not (a claim topic scored every spice market 0). */
export function rankPeeked<T extends {src: Source; motion: number[]; peek: Peek}>(xs: T[], log?: (m: string) => void, approved: Set<string> = new Set()): T[] {
  return xs.filter(x => {
    if (approved.has(x.src.videoId)) return true;
    const why = !x.peek.real ? `not real camera footage (${x.peek.what.slice(0, 60)})` : foreignLogo(x.peek.logo, x.src.channel) ? `another channel's watermark "${x.peek.logo}"` : x.peek.stop < 3 ? `scroll-stop ${x.peek.stop}/10 (${x.peek.what.slice(0, 60)})` : '';
    if (why) log?.(`peek: drop "${x.src.title.slice(0, 50)}": ${why}`);
    return !why;
  }).sort((a, b) => strike(b) - strike(a));
}

/** A peeked source this strong carries a Short alone (stop 8 with action / surprise / scale 8 and some motion is ~19). */
export const STRONG_STRIKE = 16;
/** Pure: how many of the ranked peeked sources to cut together (user 12-02: one strong single-subject source beats a weak mix). One when the
 *  best is strong and clearly ahead (the next under 85 % of it); else up to `want`, counting only sources within 75 % of the best (a weak
 *  third clip was the part of cm-wildweather nobody could tie in). */
export function mixCount<T extends {src: Source; motion: number[]; peek: Peek}>(ranked: T[], want: number): number {
  if (want <= 1 || ranked.length <= 1) return 1;
  const s = ranked.map(strike), top = s[0];
  if (top >= STRONG_STRIKE && (s[1] ?? 0) < top * 0.85) return 1;
  return Math.max(1, Math.min(want, s.filter(x => x >= top * 0.75).length));
}

/** Pure, after the shot list: other channels' watermarks / handles in the vision `logo` field, or a pile of unrelated scenes = not original footage. */
const alnum = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Pure: a watermark / @handle that is not the uploading channel's own. */
// the vision model misreads the channel's own logo ("Mo OPERATOR" on MineOperator dropped both good gold sources, 12-02): a shared run
// of >= 5 letters (OCR keeps most of a word) counts as the channel's own mark
const sharedRun = (a: string, b: string, n = 5) => { for (let i = 0; i + n <= a.length; i++) if (b.includes(a.slice(i, i + n))) return true; return false; };
export const foreignLogo = (logo: string | undefined, channel: string) => { const l = alnum(logo ?? ''), own = alnum(channel); return !!l && !(own && (l.includes(own) || own.includes(l) || sharedRun(l, own))); };

export function notOriginal(shots: {desc: string; logo?: string}[], channel: string): string {
  const foreign = shots.map(s => (s.logo ?? '').trim()).filter(l => foreignLogo(l, channel));
  if (foreign.length >= Math.max(2, shots.length * 0.25)) return `other channels' watermarks in ${foreign.length} shots (${[...new Set(foreign)].slice(0, 3).join(', ')})`;
  // "lava in water #shorts" was Minecraft: the title-only scroll-stop score let it through, the frames do not
  const game = shots.filter(s => /minecraft|video ?game|game (?:interface|screen|hud)|pixelated|blocky|voxel|inventory (?:menu|screen)|animated|cartoon|cgi|3d render/i.test(s.desc)).length;
  if (game >= Math.max(2, shots.length * 0.25)) return `${game} shots look like a game / animation, not real footage`;
  // compilation: neighbouring shots share almost no content words (same-place footage shares workers/canal/mold/...)
  const words = (d: string) => new Set(d.toLowerCase().match(/[a-z]{4,}/g)?.filter(w => !STOP.has(w)) ?? []);
  const sets = shots.map(s => words(s.desc)), pairs = sets.slice(1).map((b, i) => { const a = sets[i], inter = [...a].filter(w => b.has(w)).length; return inter / Math.max(1, new Set([...a, ...b]).size); });
  const unrelated = pairs.filter(j => j < 0.05).length;
  return pairs.length >= 8 && unrelated / pairs.length > 0.6 ? `${unrelated}/${pairs.length} neighbouring shots unrelated (compilation?)` : '';
}
const STOP = new Set(['with', 'from', 'into', 'onto', 'that', 'this', 'their', 'there', 'while', 'near', 'over', 'under', 'visible', 'shows', 'showing', 'frame', 'scene', 'shot', 'slightly', 'appears', 'background', 'foreground', 'large', 'small', 'moves', 'moving', 'stands', 'other', 'another', 'which', 'then', 'they', 'some', 'side', 'left', 'right', 'center', 'view']);

/** Pure: final rank = YouTube rank (views, outlier, raw-footage words) + the LLM's "would a scroller stop?" 0-10, weighted like 2 orders of views. */
export const discoverRank = (s: Source, stop: number | undefined) => Math.round((s.score + ((stop ?? 5) - 5) * 0.6) * 100) / 100;

/** fewer usable candidates than this after the first searches: one broader round */
export const MIN_CANDIDATES = 8;
/** The query step: 8 searches; a history / person topic gets archive film, re-enactments and the place or object today (it found 2-3). */
export const QUERY_PROMPT = 'You find raw, visually stunning Creative Commons footage on YouTube for a 30 s "look what happens here" Short. Turn the topic into 8 short YouTube searches (2-5 words each), each a different angle: the process in action, the biggest/most extreme version, a rare or old-school way of doing it, a close-up/slow-motion view, a surprising place it happens, the machine that does it. If the topic is about history, a person or a past event, at least 3 searches look for what a camera can still show: archive film or newsreel, a historical re-enactment or living-history demo, the place, tool or object as it is today. Words people put in titles of raw footage ("in action", "close up", "time lapse", "process", "archive footage", "reenactment"), never "explained", "documentary" or "how to". Output ONLY JSON: {"queries": ["..."]}';
/** Many varied queries instead of one literal one (user, 2026-11-30: "I've never seen this" footage): an LLM turns the topic into 6 searches
 *  for spectacle (odd machines, extreme engineering, rare processes, nature oddities), every CC result is pooled, hard rejects dropped, and one
 *  more call scores each title 0-10 for "would a scroller stop for this?". ~6 x 101 quota units (of 10 000 a day), cached 30 days per query. */
/** Pure: does a discovery result hold real footage for a Short? >= 3 candidates the title judge scored >= 6 (clearly the process / thing on
 *  camera). Counting every survivor said yes to "Why the Pope is not infallible" (33 debate videos at 3-5). The router sends the rest to stock. */
// 12-02 live: the title judge gives 5 to most real clips (glassblowing 24 candidates, car crusher 15: both judged "no footage"); the
// candidate count separates better (alcohol 4, gold 22, tornado 28): >= 10 survivors, or 3 strong ones
export const hasFootage = (cands: Source[]) => cands.length >= 10 || cands.filter(s => (s.stop ?? 0) >= 6).length >= 3;
/** Fast verdict for the router (5f): the literal topic + 2 generated searches, no broader round (~3 searches, mostly cached, one title-score
 *  call). "The first person to discover alcohol" found 1 talking head after 14 searches: decide in seconds, not minutes. */
export async function footageVerdict(key: string, topic: string, client: Client, o: {log?: (m: string) => void} = {}): Promise<{ok: boolean; found: number; top: Source[]}> {
  const c = await discoverSources(key, topic, client, {...o, quick: true});
  return {ok: hasFootage(c), found: c.length, top: c.slice(0, 5)};
}

export async function discoverSources(key: string, topic: string, client: Client, o: {model?: string; log?: (m: string) => void; /** --query "a|b": these searches only, no query step (still title-scored) */ queries?: string[]; /** footageVerdict: 2 generated searches, no broader round */ quick?: boolean} = {}): Promise<Source[]> {
  const ask = async (system: string, user: string) => extractJson(String((await client.messages.create({model: o.model ?? STAGE_MODELS.check, max_tokens: 3000, system, messages: [{role: 'user', content: user}]})).content.map(c => c.text ?? '').join(''))) as any;
  let queries: string[] = o.queries ?? [];
  if (!o.queries) try {
    const j = await ask(QUERY_PROMPT, `Topic: ${topic}`);
    queries = (Array.isArray(j?.queries) ? j.queries : []).map((q: unknown) => String(q).trim()).filter((q: string) => q.length > 2).slice(0, o.quick ? 2 : 8);
  } catch (e) { o.log?.(`discover: query step failed (${(e as Error).message.slice(0, 80)})`); }
  const pool = new Map<string, Source>();
  const search = async (qs: string[]) => { for (const q of qs) for (const s of await searchSources(key, q, {log: o.log}).catch(e => { o.log?.(`discover: search "${q}" failed (${(e as Error).message.slice(0, 160)})`); return [] as Source[]; })) if (!pool.has(s.videoId)) pool.set(s.videoId, s); };
  const stop: Record<string, number> = {}, logged = new Set<string>();
  // the hard rejects, then one LLM call scores the titles not scored yet: "would a scroller stop?" 0-10
  const scored = async () => {
    const cands = [...pool.values()].filter(s => { const r = rejectReason(s); if (r && !logged.has(s.videoId)) { logged.add(s.videoId); o.log?.(`discover: reject "${s.title.slice(0, 60)}" (${r})`); } return !r; }).sort((a, b) => b.score - a.score).slice(0, 40);
    const fresh = cands.filter(s => !(s.videoId in stop));
    if (fresh.length) try {
      const j = await ask(STOP_PROMPT(topic), fresh.map(s => `${s.videoId}: ${s.title} | ${s.channel} | ${Math.round(s.durSec)} s`).join('\n'));
      for (const [k, v] of Object.entries(j?.scores ?? {})) if (Number.isFinite(Number(v))) stop[k] = Number(v);
    } catch (e) { o.log?.(`discover: stop score failed (${(e as Error).message.slice(0, 80)})`); }
    return cands;
  };
  // off topic / games / talking heads (stop < 3) are dropped outright: views alone put a 67M-view Chaplin clip on top of "building movers"
  const survivors = (cands: Source[]) => cands.filter(s => !(stop[s.videoId] < 3));
  await search(o.queries ? queries : [topic, ...queries]);
  let cands = await scored();
  // too few that survive the score (history / people topics ended with 2-4 talking heads): one more round of broader searches - the thing,
  // the place, the craft or machine around the claim, archive film - before giving up
  if (!o.queries && !o.quick && survivors(cands).length < MIN_CANDIDATES) try {
    const j = await ask(`${QUERY_PROMPT}\nThese searches found almost no usable footage: ${queries.join(' | ')}. Go BROADER: the physical thing, material, place, craft or machine the topic is about, as it looks today or in archive film. Different words from the ones above.`, `Topic: ${topic}`);
    const more = (Array.isArray(j?.queries) ? j.queries : []).map((q: unknown) => String(q).trim()).filter((q: string) => q.length > 2 && !queries.includes(q)).slice(0, 6);
    o.log?.(`discover: only ${survivors(cands).length} usable, broader round: ${more.join(' | ')}`);
    await search(more); queries.push(...more);
    cands = await scored();
  } catch (e) { o.log?.(`discover: broader round failed (${(e as Error).message.slice(0, 80)})`); }
  o.log?.(`discover: ${queries.length} queries (${queries.join(' | ')}), ${pool.size} CC videos, ${cands.length} kept`);
  for (const s of cands) if (stop[s.videoId] < 3) o.log?.(`discover: drop "${s.title.slice(0, 60)}" (scroll-stop ${stop[s.videoId]}/10)`);
  return survivors(cands).map(s => ({...s, score: discoverRank(s, stop[s.videoId]), ...(s.videoId in stop ? {stop: stop[s.videoId]} : {})})).sort((a, b) => b.score - a.score);
}
/** The title judge: "would a scroller stop?" 0-10 for the topic, by title + channel + length. */
export const STOP_PROMPT = (topic: string) => `You judge raw footage for a vertical Short about: "${topic}", by its YouTube title and channel. For each video: would a viewer scrolling past STOP for this ("I have never seen this")? 9-10 = rare real spectacle on this topic (giant or strange machine, molten metal, extreme scale, a process almost nobody has seen), 5 = on topic, ordinary but clear, 0 = not this topic (or not the same kind of real-world process), and 0 for video games, Minecraft, LEGO, animation/CGI, movies, music, talking heads, slideshows, product ads, static camera on nothing. 1-2 for lessons / tool reviews / comparisons, kids' channels, shop adverts, drug paraphernalia, and compilations or reuploads of other people's clips (many unrelated scenes, "caught on camera" mixes). 0 for fake or CGI spectacle dressed as real (physically impossible events: cars flying out of a tornado, a crusher "experiment" on indestructible things) and for content farms that animate machines; loud capitals alone are not fake (storm chasers shout too). One continuous real event filmed by the uploader (a pour, a crash, a storm, a machine at work) scores highest. Output ONLY JSON: {"scores": {"<id>": 0-10}}`;

/** Pure: after the shot list, a static tripod / slideshow source is dropped: median motion of the shots under 6 (ffmpeg YDIF, a static wide ~6, a pour ~25). */
export const tooStatic = (motions: number[]) => { const m = [...motions].sort((a, b) => a - b)[Math.floor(motions.length / 2)] ?? 0; return motions.length > 0 && m < 6; };

/** Pure: the words in a video description that hand the footage to someone else ("Video being sent in from Josh F.", "📸Michael Taylor
 *  Stewart": Michigan Storm Chasers posts viewers' tornado clips as CC BY), "" when none. */
export const thirdParty = (desc: string): string =>
  (/\b(?:sent in|submitted by|submission from|video (?:by|credit)|footage (?:by|courtesy)|courtesy of|credits?:|used with permission|licensed from|via @\w+)/i.exec(desc)
    ?? /[📸📷🎥]\s*(?:@\w+|\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+)/u.exec(desc))?.[0] ?? ''; // a camera emoji + a person's name / handle; "📸Mavic 3" is the gear

/** Second licence check straight from the video page (trust boundary: never download a video that is not CC BY), then download the first
 *  `maxSec` seconds, video only (the source audio is never used). Returns the local file. */
export function download(src: Source, maxSec = 300): string {
  if (!/^[A-Za-z0-9_-]{11}$/.test(src.videoId)) throw new Error(`bad video id ${src.videoId}`);
  const dir = path.join(MEDIA, src.videoId);
  const have = fs.existsSync(dir) && fs.readdirSync(dir).find(f => /^src\.(mp4|webm|mkv)$/.test(f));
  // checks passed -> `checked` marker; a file downloaded before the thirdParty check (2026-11-30) has none and is checked once more
  const ok = path.join(dir, 'checked');
  const sized = (file: string) => { // the frame size for `framing` (vertical / 1080p+ originals rank higher)
    const [w, h] = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', file], {encoding: 'utf8'}).stdout.trim().split('x').map(Number);
    if (w > 0 && h > 0) Object.assign(src, {w, h});
    return file;
  };
  if (have && fs.existsSync(ok)) return sized(path.join(dir, have));
  const meta = spawnSync('yt-dlp', ['-J', '--no-playlist', '--', src.videoId], {encoding: 'utf8', timeout: 120000, maxBuffer: 64 << 20});
  const license = (() => { try { return String(JSON.parse(meta.stdout).license ?? ''); } catch { return ''; } })();
  if (!/creative commons/i.test(license)) throw new Error(`${src.videoId}: the video page says licence "${license || 'none'}", not Creative Commons: not downloaded`);
  const credit = thirdParty((() => { try { return String(JSON.parse(meta.stdout).description ?? ''); } catch { return ''; } })());
  if (credit) throw new Error(`${src.videoId}: the description credits someone else's footage ("${credit}"): the CC licence is not the channel's to give, not downloaded`);
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(ok, `${license}\n`);
  if (have) return sized(path.join(dir, have));
  // up to 1080p on the long side for landscape, a whole 1080x1920 for vertical footage (height<=1080 picked a 608x1080 vertical)
  const fmt = '[height<=1920][width<=1920]';
  const r = spawnSync('yt-dlp', ['--no-playlist', '-q', '-f', `bv*${fmt}[ext=mp4]/bv*${fmt}/b${fmt}`, '--download-sections', `*0-${maxSec}`, '-o', path.join(dir, 'src.%(ext)s'), '--', src.videoId], {encoding: 'utf8', timeout: 600000});
  const f = fs.readdirSync(dir).find(x => /^src\.(mp4|webm|mkv)$/.test(x));
  if (r.status !== 0 || !f) throw new Error(`yt-dlp failed for ${src.videoId}: ${(r.stderr || '').slice(-300)}`);
  return sized(path.join(dir, f));
}
