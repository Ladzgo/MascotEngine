// Commentary format, step 1-2 (docs/COMMENTARY.md): find ONE Creative Commons (CC BY) YouTube video about the topic and download it.
// YouTube's only CC licence is CC BY 3.0, so videoLicense=creativeCommon + status.license === 'creativeCommon' = reuse with credit.
// Read-only Data API with the free YOUTUBE_API_KEY: 1 search.list (100 units) + 1 videos.list (1 unit) per topic, cached in data/commentary-search.json.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const CACHE = path.join(ROOT, 'data/commentary-search.json');
/** Downloaded sources: untrusted media, one empty dir per video, never in git (assets/stock-cache is ignored). */
export const MEDIA = path.join(ROOT, 'assets/stock-cache/commentary');
export const CC_LICENSE = 'CC BY 3.0 (YouTube Creative Commons)';

/** cropX: hand-set subject centre (0-1) for the whole video in source.json, e.g. to keep a picture-in-picture inset out of the 9:16 window. */
export type Source = {videoId: string; url: string; title: string; channel: string; channelUrl: string; license: string; durSec: number; views: number; score: number; cropX?: number};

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
    return {videoId: String(v.id), url: `https://www.youtube.com/watch?v=${v.id}`, title, channel: String(v.snippet?.channelTitle ?? ''), channelUrl: `https://www.youtube.com/channel/${v.snippet?.channelId ?? ''}`, license: CC_LICENSE, durSec, views, score,
      ok: v.status?.license === 'creativeCommon' && v.contentDetails?.projection !== '360' && !/\b360\b|\bvr\b/i.test(title) && durSec >= 20 && durSec <= 900};
  }).filter(s => s.ok).map(({ok: _, ...s}) => s).sort((a, b) => b.score - a.score);
}

export async function searchSources(key: string, query: string, o: {refresh?: boolean; log?: (m: string) => void} = {}): Promise<Source[]> {
  const cache: Record<string, {at: number; items: any[]}> = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
  if (!o.refresh && cache[query] && Date.now() - cache[query].at < 30 * 86400e3) return rankSources(cache[query].items);
  const get = async (p: string) => { const r = await fetch(`https://www.googleapis.com/youtube/v3/${p}&key=${encodeURIComponent(key)}`, {signal: AbortSignal.timeout(20000)}); if (!r.ok) throw new Error(`YouTube HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`); return r.json() as Promise<any>; };
  const s = await get(`search?part=snippet&type=video&videoLicense=creativeCommon&videoEmbeddable=true&maxResults=25&relevanceLanguage=en&q=${encodeURIComponent(query)}`);
  const ids = (s.items ?? []).map((it: any) => it.id?.videoId).filter(Boolean);
  const v = ids.length ? await get(`videos?part=snippet,contentDetails,statistics,status&id=${ids.join(',')}`) : {items: []};
  const chIds = [...new Set((v.items ?? []).map((x: any) => x.snippet?.channelId).filter(Boolean))];
  const ch = chIds.length ? await get(`channels?part=statistics&id=${chIds.join(',')}`).catch(() => ({items: []})) : {items: []}; // 1 unit
  const subs = new Map((ch.items ?? []).map((c: any) => [c.id, Number(c.statistics?.subscriberCount ?? NaN)]));
  for (const x of v.items ?? []) if (subs.has(x.snippet?.channelId)) x._subs = subs.get(x.snippet.channelId);
  const byId = new Map((v.items ?? []).map((x: any) => [x.id, x]));
  cache[query] = {at: Date.now(), items: ids.map((id: string) => byId.get(id)).filter(Boolean)}; // search order kept: relevance is part of the rank
  fs.mkdirSync(path.dirname(CACHE), {recursive: true});
  fs.writeFileSync(CACHE, `${JSON.stringify(cache, null, 1)}\n`);
  o.log?.(`source: ${ids.length} CC results for "${query}"`);
  return rankSources(cache[query].items);
}

/** Second licence check straight from the video page (trust boundary: never download a video that is not CC BY), then download the first
 *  `maxSec` seconds, video only (the source audio is never used). Returns the local file. */
export function download(src: Source, maxSec = 300): string {
  if (!/^[A-Za-z0-9_-]{11}$/.test(src.videoId)) throw new Error(`bad video id ${src.videoId}`);
  const dir = path.join(MEDIA, src.videoId);
  const have = fs.existsSync(dir) && fs.readdirSync(dir).find(f => /^src\.(mp4|webm|mkv)$/.test(f));
  if (have) return path.join(dir, have);
  const meta = spawnSync('yt-dlp', ['-J', '--no-playlist', '--', src.videoId], {encoding: 'utf8', timeout: 120000, maxBuffer: 64 << 20});
  const license = (() => { try { return String(JSON.parse(meta.stdout).license ?? ''); } catch { return ''; } })();
  if (!/creative commons/i.test(license)) throw new Error(`${src.videoId}: the video page says licence "${license || 'none'}", not Creative Commons: not downloaded`);
  fs.mkdirSync(dir, {recursive: true});
  const r = spawnSync('yt-dlp', ['--no-playlist', '-q', '-f', 'bv*[height<=1080][ext=mp4]/bv*[height<=1080]/b[height<=1080]', '--download-sections', `*0-${maxSec}`, '-o', path.join(dir, 'src.%(ext)s'), '--', src.videoId], {encoding: 'utf8', timeout: 600000});
  const f = fs.readdirSync(dir).find(x => /^src\.(mp4|webm|mkv)$/.test(x));
  if (r.status !== 0 || !f) throw new Error(`yt-dlp failed for ${src.videoId}: ${(r.stderr || '').slice(-300)}`);
  return path.join(dir, f);
}
