// Commentary source browser (Studio 7.5, server side): every candidate clip of an episode with licence, credit, peek and shots,
// a human approve/reject per clip (episodes/<id>/source-review.json), and single frames on demand for the thumbnails.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {MEDIA, type Peek, type Source} from './source.js';
import type {Shot, ShotList} from './shots.js';

export type Verdict = 'approved' | 'rejected';
export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const read = <T>(f: string): T | null => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T; } catch { return null; } };
const srcFile = (videoId: string, media: string) => { const d = path.join(media, videoId), f = fs.existsSync(d) && fs.readdirSync(d).find(x => /^src\.(mp4|webm|mkv)$/.test(x)); return f ? path.join(d, f) : ''; };

export const reviews = (dir: string): Record<string, Verdict> => read<Record<string, Verdict>>(path.join(dir, 'source-review.json')) ?? {};

/** Pure: human verdicts over a ranked list: approved first, then unreviewed, rejected dropped; the rank order is kept inside each group. */
export const byReview = <T>(xs: T[], rv: Record<string, Verdict>, id: (x: T) => string): T[] =>
  [...xs.filter(x => rv[id(x)] === 'approved'), ...xs.filter(x => !rv[id(x)])];

/** null clears the verdict. */
export function setReview(dir: string, videoId: string, v: Verdict | null): Record<string, Verdict> {
  const r = reviews(dir);
  if (v) r[videoId] = v; else delete r[videoId];
  fs.writeFileSync(path.join(dir, 'source-review.json'), `${JSON.stringify(r, null, 2)}\n`);
  return r;
}

/** candidates.json + source.json (one source or a mix array), each once, with the shots listed for it and seconds to show as frames
 *  (each shot's middle, else 25/50/75% of the downloaded part like the vision peek). */
export function listSources(dir: string, media = MEDIA) {
  const picked = ([] as Source[]).concat(read<Source | Source[]>(path.join(dir, 'source.json')) ?? []);
  const all = new Map<string, Source>();
  for (const s of [...picked, ...(read<Source[]>(path.join(dir, 'candidates.json')) ?? [])]) if (VIDEO_ID.test(s?.videoId ?? '') && !all.has(s.videoId)) all.set(s.videoId, s);
  const merged = read<ShotList>(path.join(dir, 'shotlist.json')), rv = reviews(dir);
  return [...all.values()].map(s => {
    const own = read<ShotList>(path.join(dir, `shotlist-${s.videoId}.json`))?.shots ?? merged?.shots.filter(x => (x.v ?? merged.videoId) === s.videoId) ?? [];
    const peeks = Object.values(read<Record<string, Peek>>(path.join(media, s.videoId, 'peek.json')) ?? {});
    const len = Math.min(s.durSec || 0, 300); // download() keeps the first 300 s
    return {videoId: s.videoId, url: s.url, title: s.title, channel: s.channel, channelUrl: s.channelUrl, license: s.license, durSec: s.durSec, views: s.views,
      credit: `"${s.title}" by ${s.channel}, ${s.license}, ${s.url}`, picked: picked.some(p => p.videoId === s.videoId), downloaded: !!srcFile(s.videoId, media),
      review: rv[s.videoId] ?? null, peek: peeks[peeks.length - 1] ?? null,
      shots: own.map((x: Shot) => ({n: x.n, start: x.start, end: x.end, desc: x.desc, motion: x.motion ?? null, quality: x.quality})),
      frames: (own.length ? own.map(x => (x.start + x.end) / 2) : [0.25, 0.5, 0.75].map(p => p * len)).map(t => Math.round(t * 10) / 10)};
  });
}

/** One 360 px wide PNG of a downloaded source at `t` seconds (cached next to the download), '' when there is no file or ffmpeg fails. */
export function sourceFrame(videoId: string, t: number, media = MEDIA): string {
  const f = VIDEO_ID.test(videoId) && Number.isFinite(t) && t >= 0 && t < 36000 ? srcFile(videoId, media) : '';
  if (!f) return '';
  const out = path.join(media, videoId, 'frames', `${t.toFixed(1)}.png`);
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(path.dirname(out), {recursive: true});
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', t.toFixed(1), '-i', f, '-frames:v', '1', '-vf', 'scale=360:-2', out], {timeout: 30000});
  return r.status === 0 && fs.existsSync(out) ? out : '';
}
