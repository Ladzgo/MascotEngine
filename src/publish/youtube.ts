// ROADMAP-V2 B2.10: free YouTube Data API v3 (upload) + YouTube Analytics API (retention) with the user's own OAuth desktop client.
// Every network call takes a `fetch` so tests never touch the network. Setup: docs/PUBLISH.md.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {readGates, gateBlock} from '../engine/gates.js';
import {finalFile} from '../engine/checks.js';
import {toCurve, type RetentionData} from '../analytics/retention.js';
import type {Pack} from './publish.js';

type Fetch = typeof fetch;
export const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/yt-analytics.readonly'];
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth', TOKEN = 'https://oauth2.googleapis.com/token';
export const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const REPORTS = 'https://youtubeanalytics.googleapis.com/v2/reports';

export type Client = {id: string; secret: string};
export type Token = {access_token: string; refresh_token?: string; expiry: number; scope?: string};

export function clientFromEnv(env = process.env): Client {
  if (!env.YT_CLIENT_ID || !env.YT_CLIENT_SECRET) throw new Error('Set YT_CLIENT_ID and YT_CLIENT_SECRET in .env (docs/PUBLISH.md, one-time setup).');
  return {id: env.YT_CLIENT_ID, secret: env.YT_CLIENT_SECRET};
}

/** Installed-app loopback flow with PKCE + state. */
export function authRequest(c: Client, redirectUri: string) {
  const verifier = crypto.randomBytes(32).toString('base64url'), state = crypto.randomBytes(16).toString('hex');
  const q = new URLSearchParams({client_id: c.id, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'});
  return {url: `${AUTH}?${q}`, verifier, state};
}

async function tokenCall(f: Fetch, body: Record<string, string>, old?: Token): Promise<Token> {
  const r = await f(TOKEN, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams(body).toString()});
  const j = await r.json() as {access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string};
  if (!r.ok || !j.access_token) throw new Error(`token: ${j.error ?? r.status} ${j.error_description ?? ''}`.trim());
  return {access_token: j.access_token, refresh_token: j.refresh_token ?? old?.refresh_token, expiry: Date.now() + (j.expires_in ?? 3600) * 1000, scope: j.scope ?? old?.scope};
}

export const exchangeCode = (f: Fetch, c: Client, code: string, verifier: string, redirectUri: string) =>
  tokenCall(f, {code, client_id: c.id, client_secret: c.secret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier});

export function loadToken(file: string): Token {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as Token; } catch { throw new Error('No YouTube token: run `npm run yt:auth` once (docs/PUBLISH.md).'); }
}
export function saveToken(file: string, t: Token) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(t, null, 2) + '\n', {mode: 0o600});
}

/** A valid access token, refreshed (and saved) when it expires within a minute. */
export async function accessToken(f: Fetch, c: Client, file: string, now = Date.now()): Promise<string> {
  const t = loadToken(file);
  if (t.expiry > now + 60_000) return t.access_token;
  if (!t.refresh_token) throw new Error('Token expired and has no refresh token: run `npm run yt:auth` again.');
  const n = await tokenCall(f, {refresh_token: t.refresh_token, client_id: c.id, client_secret: c.secret, grant_type: 'refresh_token'}, t);
  saveToken(file, n);
  return n.access_token;
}

export type UploadOpts = {privacy?: string; at?: string};

/** Why this upload must not start, [] when it may. Private is the only default; anything else (and a schedule, which goes public) needs an explicit --privacy. */
export function uploadProblems(epDir: string, o: UploadOpts): string[] {
  const p: string[] = [], g = readGates(epDir).qa, why = gateBlock(g, epDir);
  if (!g?.ok || why) p.push(`qa gate not passing (${why ?? 'forced, not ok'}): run npm run make -- ${path.basename(path.resolve(epDir))}`);
  if (o.privacy && !['private', 'unlisted', 'public'].includes(o.privacy)) p.push(`--privacy must be private|unlisted|public, got ${o.privacy}`);
  if (o.at) {
    const t = Date.parse(o.at);
    if (!Number.isFinite(t) || t < Date.now()) p.push(`--at must be a future ISO time, got ${o.at}`);
    if (o.privacy !== 'public') p.push('--at schedules the video to go public: pass --privacy public with it');
  }
  if (!fs.existsSync(finalFile(epDir))) p.push(`no final render: ${path.relative(epDir, finalFile(epDir))}`);
  if (!fs.existsSync(path.join(epDir, 'build', 'publish.json'))) p.push('no publish pack: npm run publish-pack -- <id>');
  try { if (JSON.parse(fs.readFileSync(path.join(epDir, 'publish.json'), 'utf8')).videoId) p.push('already uploaded (publish.json has a videoId); delete it to upload again'); } catch { /* not uploaded */ }
  return p;
}

/** videos.insert body from the publish pack. A schedule is uploaded private with publishAt (YouTube flips it public then). */
export function videoResource(pack: Pack, o: UploadOpts, lang = 'en') {
  const clean = (s: string) => s.replace(/[<>]/g, ''); // the API rejects angle brackets in title/description
  const tags: string[] = [];
  for (const t of pack.tags) if ([...tags, t].join(',').length <= 450) tags.push(t); // 500-char total limit, quotes counted
  return {
    snippet: {title: clean(pack.titles[0]).slice(0, 100), description: clean(pack.description).slice(0, 5000), tags, categoryId: String(pack.category?.id ?? 27), defaultLanguage: lang, defaultAudioLanguage: lang},
    status: {privacyStatus: o.at ? 'private' : (o.privacy ?? 'private'), ...(o.at ? {publishAt: new Date(o.at).toISOString()} : {}), selfDeclaredMadeForKids: false, containsSyntheticMedia: true},
  };
}

/** Resumable upload: open a session, PUT the bytes, on a 308/5xx/network error ask the server how much it has and send the rest. */
export async function uploadVideo(f: Fetch, token: string, resource: object, bytes: Uint8Array<ArrayBuffer>, tries = 5): Promise<{id: string}> {
  const size = bytes.length, auth = {Authorization: `Bearer ${token}`};
  const s = await f(UPLOAD, {method: 'POST', headers: {...auth, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4'}, body: JSON.stringify(resource)});
  const session = s.headers.get('location');
  if (!s.ok || !session) throw new Error(`upload session: ${s.status} ${await s.text()}`);
  let offset = 0;
  const done = async (r: Response) => { const j = await r.json() as {id?: string}; if (!j.id) throw new Error('upload: no video id in the response'); return {id: j.id}; };
  const next = (r: Response) => { const m = /bytes=0-(\d+)/.exec(r.headers.get('range') ?? ''); return m ? +m[1] + 1 : 0; };
  for (let i = 0; i < tries; i++) {
    try {
      const r = await f(session, {method: 'PUT', headers: {...auth, 'Content-Type': 'video/mp4', ...(offset ? {'Content-Range': `bytes ${offset}-${size - 1}/${size}`} : {})}, body: bytes.subarray(offset)});
      if (r.ok) return done(r);
      if (r.status === 308) { offset = next(r); continue; }
      if (r.status < 500) throw new Error(`upload: ${r.status} ${await r.text()}`);
    } catch (e) { if (/^upload:/.test((e as Error).message)) throw e; }
    const q = await f(session, {method: 'PUT', headers: {...auth, 'Content-Range': `bytes */${size}`}, body: ''});
    if (q.ok) return done(q);
    offset = q.status === 308 ? next(q) : offset;
  }
  throw new Error(`upload: gave up after ${tries} tries (session ${session})`);
}

/** Custom thumbnail; needs a verified channel, so the caller treats a failure as a warning. */
export async function setThumbnail(f: Fetch, token: string, videoId: string, png: Uint8Array<ArrayBuffer>) {
  const r = await f(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`, {method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'image/png'}, body: png});
  if (!r.ok) throw new Error(`thumbnail: ${r.status} ${await r.text()}`);
}

type Report = {columnHeaders?: {name: string}[]; rows?: (number | string)[][]};
async function report(f: Fetch, token: string, q: Record<string, string>): Promise<Report> {
  const r = await f(`${REPORTS}?${new URLSearchParams({ids: 'channel==MINE', startDate: '2005-01-01', endDate: new Date().toISOString().slice(0, 10), ...q})}`, {headers: {Authorization: `Bearer ${token}`}});
  if (!r.ok) throw new Error(`analytics: ${r.status} ${await r.text()}`);
  return r.json() as Promise<Report>;
}

export type VideoAnalytics = {views?: number; avgPctViewed?: number; avgViewSec?: number; curve?: number[]};

/** Views + averages, and the audience retention curve (elapsedVideoTimeRatio 0.01..1 -> audienceWatchRatio, as % on 101 points). */
export async function videoAnalytics(f: Fetch, token: string, videoId: string): Promise<VideoAnalytics> {
  const filters = `video==${videoId}`;
  const t = await report(f, token, {metrics: 'views,averageViewPercentage,averageViewDuration', filters});
  const h = (t.columnHeaders ?? []).map(c => c.name), row = t.rows?.[0] ?? [], val = (n: string) => { const i = h.indexOf(n); return i >= 0 ? Number(row[i]) : undefined; };
  const c = await report(f, token, {metrics: 'audienceWatchRatio', dimensions: 'elapsedVideoTimeRatio', filters});
  const ch = (c.columnHeaders ?? []).map(x => x.name), xi = ch.indexOf('elapsedVideoTimeRatio'), yi = ch.indexOf('audienceWatchRatio');
  const pts = (c.rows ?? []).map(r => ({x: Number(r[xi]) * 100, y: Number(r[yi]) * 100})).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
  return {views: val('views'), avgPctViewed: val('averageViewPercentage'), avgViewSec: val('averageViewDuration'), ...(pts.length >= 5 ? {curve: toCurve(pts)} : {})};
}

/** Same store and shape the CSV import fills (data/retention.json), keyed by episode id. */
export function mergeApi(data: RetentionData, episode: string, title: string, a: VideoAnalytics) {
  const defined = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));
  data.videos[episode] = {...data.videos[episode], title, ...defined, episode, importedAt: new Date().toISOString()};
}
