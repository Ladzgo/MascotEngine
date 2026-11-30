// YouTube topic signal (NEXT-SESSION priority 6): which "why is X shaped like that / how does Y work" engineering Shorts outperform their
// channel size, turned into 3D-renderable topics for script3d. Read-only YouTube Data API v3 with the free YOUTUBE_API_KEY: one search.list
// per query (100 quota units each, ~5 per run of the 10k/day) + videos.list/channels.list (1 unit per 50). Raw answers are cached in
// data/yt-topics-cache.json for a week, so re-runs cost nothing.
// npx tsx src/draft/ytTopics.ts [--channel how-it-works] [--top 15] [--refresh]
import fs from 'node:fs';
import path from 'node:path';
import {extractJson, STAGE_MODELS, type Client} from '../llm/llm.js';
import {Idea, ideasPath, mergeIdeas, readIdeas, slug, writeIdeas} from '../ideas/ideas.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const CACHE = path.join(ROOT, 'data/yt-topics-cache.json');
const WEEK = 7 * 24 * 3600 * 1000;
export const QUERIES = ['why is it shaped like this engineering #shorts', 'how does it work engineering #shorts', 'why do trains planes cars have #shorts', 'engineering explained 3d animation #shorts', 'why are they designed this way #shorts'];

export type Video = {id: string; title: string; channelId: string; channel: string; views: number; subs: number; ratio: number};
type Cache = Record<string, {at: number; data: unknown}>;
type Fetch = (url: string) => Promise<unknown>;

/** GET with the week-long cache (the key never goes into the cache key or the file). */
async function cached(cache: Cache, key: string, url: string, get: Fetch, refresh: boolean): Promise<any> {
  if (!refresh && cache[key] && Date.now() - cache[key].at < WEEK) return cache[key].data;
  const data = await get(url);
  cache[key] = {at: Date.now(), data};
  return data;
}

/** Pure: views per subscriber is the outlier signal (a 2M-view Short on a 10k channel = the topic, not the channel, did it); subs floor 1000 so a fresh channel does not win on noise. */
export function rankVideos(videos: Omit<Video, 'ratio'>[], minViews = 100_000): Video[] {
  const seen = new Set<string>();
  return videos.filter(v => v.views >= minViews && /\b(why|how)\b/i.test(v.title) && !/[^\x00-ɏ -⁯\u{1f000}-\u{1faff}]/u.test(v.title) && !seen.has(v.id) && seen.add(v.id))
    .map(v => ({...v, ratio: Math.round((v.views / Math.max(v.subs, 1000)) * 10) / 10})).sort((a, b) => b.ratio - a.ratio);
}

export async function fetchVideos(key: string, o: {refresh?: boolean; get?: Fetch; log?: (m: string) => void} = {}): Promise<Video[]> {
  const get: Fetch = o.get ?? (async url => { const r = await fetch(url, {signal: AbortSignal.timeout(20000)}); if (!r.ok) throw new Error(`YouTube HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`); return r.json(); });
  const cache: Cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
  const api = (p: string) => `https://www.googleapis.com/youtube/v3/${p}&key=${encodeURIComponent(key)}`;
  const after = new Date(Date.now() - 2 * 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const ids = new Set<string>();
  try {
    for (const q of QUERIES) {
      const s = await cached(cache, `search:${q}:${after.slice(0, 7)}`, api(`search?part=snippet&type=video&videoDuration=short&order=viewCount&maxResults=50&relevanceLanguage=en&publishedAfter=${after}T00:00:00Z&q=${encodeURIComponent(q)}`), get, !!o.refresh);
      for (const it of s.items ?? []) if (it.id?.videoId) ids.add(it.id.videoId);
    }
    const vids: any[] = [];
    const idl = [...ids];
    for (let i = 0; i < idl.length; i += 50) vids.push(...((await cached(cache, `videos:${idl.slice(i, i + 50).join(',')}`, api(`videos?part=snippet,statistics&id=${idl.slice(i, i + 50).join(',')}`), get, !!o.refresh)).items ?? []));
    const chl = [...new Set(vids.map(v => v.snippet?.channelId).filter(Boolean))] as string[], subs = new Map<string, number>();
    for (let i = 0; i < chl.length; i += 50) for (const c of (await cached(cache, `channels:${chl.slice(i, i + 50).join(',')}`, api(`channels?part=statistics&id=${chl.slice(i, i + 50).join(',')}`), get, !!o.refresh)).items ?? []) subs.set(c.id, Number(c.statistics?.subscriberCount ?? 0));
    o.log?.(`yt: ${ids.size} Shorts from ${QUERIES.length} searches, ${chl.length} channels`);
    return rankVideos(vids.map(v => ({id: v.id, title: String(v.snippet?.title ?? ''), channelId: v.snippet?.channelId, channel: String(v.snippet?.channelTitle ?? ''), views: Number(v.statistics?.viewCount ?? 0), subs: subs.get(v.snippet?.channelId) ?? 0})));
  } finally {
    fs.mkdirSync(path.dirname(CACHE), {recursive: true});
    fs.writeFileSync(CACHE, JSON.stringify(cache));
  }
}

const stems = (t: string) => new Set((t.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(w => !['why', 'does', 'have', 'they', 'their', 'with', 'what', 'shaped', 'like', 'this', 'that', 'work', 'works', 'really'].includes(w)).map(w => w.slice(0, 5)));
/** Pure: a topic is a duplicate when most of its content words are in an existing title/question (or another topic already kept). */
export function isDuplicate(topic: string, existing: string[]): boolean {
  const t = stems(topic);
  return t.size > 0 && existing.some(e => { const s = stems(e); return [...t].filter(w => s.has(w)).length / Math.min(t.size, Math.max(s.size, 1)) >= 0.6; });
}

/** Titles and hook questions of every episode on disk (any channel): a topic already made is never suggested again. */
export function existingTopics(root = ROOT): string[] {
  const dir = path.join(root, 'episodes'), out: string[] = [];
  for (const d of fs.existsSync(dir) ? fs.readdirSync(dir) : []) for (const [f, k] of [['episode.json', 'title'], ['lines.json', 'question']] as const) {
    try { const v = JSON.parse(fs.readFileSync(path.join(dir, d, f), 'utf8'))[k]; if (v) out.push(String(v)); } catch { /* no such file */ }
  }
  return out;
}

export type Topic = {question: string; object: string; why: string; videos: number[]; renderable: number};
/** One LLM call: the outperforming titles -> physical-mechanism questions a 3D scene can show (no people, history, biology, money). */
export async function topicsFrom(client: Client, videos: Video[], model = STAGE_MODELS.judge): Promise<Topic[]> {
  const list = videos.slice(0, 80).map((v, i) => `${i}. "${v.title}" (${v.ratio}x views/sub)`).join('\n');
  const r = await client.messages.create({model, max_tokens: 5000, system: `These YouTube Shorts beat their channel size by far. Extract the ENGINEERING TOPICS behind them as "Why/How" questions about one physical object or mechanism (why is X shaped like that, how does Y work) that a 3D animation of real objects can explain as a problem and its fix: rounded airplane windows, conical train wheels, round manhole covers. Skip weapons and explosives, people, history, biology, money, software, food, pranks, product reviews, and anything only a real video could show. Merge duplicates. "renderable" 3 = one object and a visible mechanism (flex, slip, crack, flow), 2 = doable, 1 = hard. Output ONLY JSON: {"topics": [{"question": "max 10 words", "object": "the physical object", "why": "the mechanism in one short sentence", "videos": [source indexes], "renderable": 1-3}]}`,
    messages: [{role: 'user', content: list}]});
  const j = extractJson(r.content.filter(c => c.type === 'text').map(c => c.text ?? '').join('')) as any;
  return (Array.isArray(j?.topics) ? j.topics : []).map((t: any) => ({question: String(t?.question ?? '').trim(), object: String(t?.object ?? '').trim(), why: String(t?.why ?? '').trim(),
    videos: (Array.isArray(t?.videos) ? t.videos : []).map(Number).filter((n: number) => Number.isInteger(n) && videos[n]), renderable: Math.min(3, Math.max(1, Number(t?.renderable) || 1))})).filter((t: Topic) => t.question && t.videos.length);
}

/** Pure: rank = best source ratio (log, so one viral outlier does not bury the rest) x renderability; duplicates of episodes or earlier topics dropped. */
export function rankTopics(topics: Topic[], videos: Video[], existing: string[], now: string): Idea[] {
  const seen = [...existing], out: Idea[] = [];
  const scored = topics.map(t => ({t, best: t.videos.map(n => videos[n]).sort((a, b) => b.ratio - a.ratio)[0]})).map(x => ({...x, score: Math.round(Math.log10(1 + x.best.ratio) * x.t.renderable * 100) / 10})).sort((a, b) => b.score - a.score);
  for (const {t, best, score} of scored) {
    if (isDuplicate(t.question, seen)) continue;
    seen.push(t.question);
    out.push(Idea.parse({id: slug(t.question), title: t.question, angle: t.why || t.question, hook: t.question, format: 'explainer', difficulty: 4 - t.renderable, needsSources: [`Wikipedia: ${t.object}`],
      whyInteresting: `YouTube signal: "${best.title}" ${(best.views / 1e6).toFixed(1)}M views on a ${best.subs.toLocaleString('en')}-sub channel (${best.ratio}x); ${t.videos.length} outperforming Short(s). youtube.com/shorts/${best.id}`,
      device: '3d', wiki: t.object.slice(0, 120), score, status: 'new', createdAt: now}));
  }
  return out;
}

if (process.argv[1]?.endsWith('ytTopics.ts')) {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* .env optional */ }
  const {parseArgs} = await import('node:util');
  const {providerClient} = await import('../llm/llm.js');
  const {values: v} = parseArgs({options: {channel: {type: 'string', default: 'how-it-works'}, top: {type: 'string', default: '15'}, refresh: {type: 'boolean'}}});
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) { console.error('YOUTUBE_API_KEY is missing in .env (free key from console.cloud.google.com, YouTube Data API v3).'); process.exit(2); }
  const videos = await fetchVideos(key, {refresh: v.refresh, log: m => console.error(m)});
  console.error(`yt: ${videos.length} "why/how" Shorts with 100k+ views; top: ${videos.slice(0, 5).map(x => `${x.title} (${x.ratio}x)`).join(' | ')}`);
  const ideas = rankTopics(await topicsFrom(providerClient(), videos), videos, existingTopics(), new Date().toISOString()).slice(0, Number(v.top));
  const file = ideasPath(v.channel!);
  writeIdeas(file, mergeIdeas(readIdeas(file), ideas, new Date().toISOString()));
  ideas.forEach((i, k) => console.log(`${String(k + 1).padStart(2)}. [${i.score}] ${i.title}  -- ${i.whyInteresting}`));
  console.log(`${ideas.length} topics -> ${path.relative(ROOT, file)}`);
}
