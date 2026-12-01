import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {writeGate} from '../engine/gates.js';
import {accessToken, authRequest, exchangeCode, mergeApi, saveToken, uploadProblems, uploadVideo, videoAnalytics, videoResource, UPLOAD} from './youtube.js';
import type {Pack} from './publish.js';

type Call = {url: string; init: RequestInit};
/** Fake fetch: records calls, answers from the queue. Never touches the network. */
const fake = (answers: (() => Response)[]) => {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit = {}) => { calls.push({url: String(url), init}); const a = answers.shift(); if (!a) throw new Error('unexpected fetch'); return a(); }) as unknown as typeof fetch;
  return {f, calls};
};
const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(b), {status, headers});
const client = {id: 'cid', secret: 'sec'};

test('authRequest: loopback URL with both scopes, offline access, PKCE S256 and state', () => {
  const r = authRequest(client, 'http://127.0.0.1:5555'), u = new URL(r.url);
  assert.equal(u.searchParams.get('redirect_uri'), 'http://127.0.0.1:5555');
  assert.match(u.searchParams.get('scope')!, /youtube\.upload .*yt-analytics\.readonly/);
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('state'), r.state);
});

test('exchangeCode + accessToken: form body, refresh when expiring, refresh token kept', async () => {
  const {f, calls} = fake([json({access_token: 'a1', refresh_token: 'r1', expires_in: 3600}), json({access_token: 'a2', expires_in: 3600})]);
  const t = await exchangeCode(f, client, 'CODE', 'VER', 'http://127.0.0.1:1');
  const body = new URLSearchParams(String(calls[0].init.body));
  assert.deepEqual([body.get('code'), body.get('code_verifier'), body.get('grant_type')], ['CODE', 'VER', 'authorization_code']);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'yt-')), 'tok.json');
  saveToken(file, t);
  assert.equal(await accessToken(f, client, file), 'a1'); // still valid: no call
  saveToken(file, {...t, expiry: Date.now()});
  assert.equal(await accessToken(f, client, file), 'a2');
  assert.equal(new URLSearchParams(String(calls[1].init.body)).get('grant_type'), 'refresh_token');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).refresh_token, 'r1');
});

test('uploadProblems: qa gate, privacy and schedule rules', () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'yt-')), 'ep1'), fin = path.join(dir, 'build', 'ep1-final.mp4');
  fs.mkdirSync(path.dirname(fin), {recursive: true});
  fs.writeFileSync(fin, 'x'); fs.writeFileSync(path.join(dir, 'build', 'publish.json'), '{}');
  assert.match(uploadProblems(dir, {}).join(), /qa gate not passing/);
  writeGate(dir, 'qa', {problems: ['loud'], inputs: [fin], force: true});
  assert.match(uploadProblems(dir, {}).join(), /qa gate not passing \(forced/);
  writeGate(dir, 'qa', {problems: [], inputs: [fin]});
  assert.deepEqual(uploadProblems(dir, {}), []);
  assert.deepEqual(uploadProblems(dir, {privacy: 'unlisted'}), []);
  assert.match(uploadProblems(dir, {privacy: 'secret'}).join(), /private\|unlisted\|public/);
  assert.match(uploadProblems(dir, {at: '2999-01-01T10:00:00Z'}).join(), /pass --privacy public/);
  assert.deepEqual(uploadProblems(dir, {at: '2999-01-01T10:00:00Z', privacy: 'public'}), []);
  fs.writeFileSync(path.join(dir, 'publish.json'), '{"videoId":"v"}');
  assert.match(uploadProblems(dir, {}).join(), /already uploaded/);
});

test('videoResource: pack -> snippet/status, private default, schedule = private + publishAt, AI disclosure', () => {
  const pack = {titles: ['Why <round> windows', 'b'], description: 'd', tags: ['a', 'b'], chapters: [], thumbnailText: [], source: 'fallback', category: {id: 28, name: 'Science'}} as Pack;
  const r = videoResource(pack, {});
  assert.deepEqual(r.snippet, {title: 'Why round windows', description: 'd', tags: ['a', 'b'], categoryId: '28', defaultLanguage: 'en', defaultAudioLanguage: 'en'});
  assert.equal(r.status.privacyStatus, 'private');
  assert.equal(r.status.containsSyntheticMedia, true);
  const s = videoResource(pack, {privacy: 'public', at: '2999-01-01T10:00:00Z'}).status as {privacyStatus: string; publishAt?: string};
  assert.deepEqual([s.privacyStatus, s.publishAt], ['private', '2999-01-01T10:00:00.000Z']);
});

test('uploadVideo: resumable session, 308 resumes from the Range the server has', async () => {
  const bytes = new Uint8Array(10).fill(7);
  const {f, calls} = fake([
    () => new Response(null, {status: 200, headers: {location: 'https://up/session'}}),
    () => new Response(null, {status: 308, headers: {range: 'bytes=0-3'}}),
    json({id: 'VID'}),
  ]);
  assert.deepEqual(await uploadVideo(f, 'tok', {snippet: {title: 't'}}, bytes), {id: 'VID'});
  assert.equal(calls[0].url, UPLOAD);
  const h0 = calls[0].init.headers as Record<string, string>;
  assert.deepEqual([h0.Authorization, h0['X-Upload-Content-Length'], h0['X-Upload-Content-Type']], ['Bearer tok', '10', 'video/mp4']);
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {snippet: {title: 't'}});
  assert.equal(calls[1].url, 'https://up/session');
  assert.equal((calls[2].init.headers as Record<string, string>)['Content-Range'], 'bytes 4-9/10');
  assert.equal((calls[2].init.body as Uint8Array).length, 6);
});

test('uploadVideo: a 5xx asks the session for its offset; a 4xx fails', async () => {
  const {f, calls} = fake([() => new Response(null, {status: 200, headers: {location: 'https://up/s'}}), () => new Response('busy', {status: 503}),
    () => new Response(null, {status: 308, headers: {range: 'bytes=0-1'}}), json({id: 'V2'})]);
  assert.deepEqual(await uploadVideo(f, 't', {}, new Uint8Array(4)), {id: 'V2'});
  assert.equal((calls[2].init.headers as Record<string, string>)['Content-Range'], 'bytes */4');
  const bad = fake([() => new Response(null, {status: 200, headers: {location: 'https://up/s'}}), () => new Response('quota', {status: 403})]);
  await assert.rejects(uploadVideo(bad.f, 't', {}, new Uint8Array(4)), /upload: 403 quota/);
});

test('videoAnalytics: views/averages + retention curve on 101 points in %, merged into the CSV store shape', async () => {
  const rows = Array.from({length: 100}, (_, i) => [((i + 1) / 100).toFixed(2), 1 - i / 200]);
  const {f, calls} = fake([json({columnHeaders: [{name: 'views'}, {name: 'averageViewPercentage'}, {name: 'averageViewDuration'}], rows: [[1234, 61.5, 22]]}),
    json({columnHeaders: [{name: 'elapsedVideoTimeRatio'}, {name: 'audienceWatchRatio'}], rows})]);
  const a = await videoAnalytics(f, 'tok', 'VID');
  assert.match(calls[1].url, /dimensions=elapsedVideoTimeRatio/);
  assert.match(decodeURIComponent(calls[1].url), /filters=video==VID/);
  assert.deepEqual([a.views, a.avgPctViewed, a.avgViewSec], [1234, 61.5, 22]);
  assert.equal(a.curve!.length, 101);
  assert.equal(a.curve![50], 75.5);
  const data = {version: 1 as const, videos: {}};
  mergeApi(data, 'ep1', 'Title', a);
  assert.equal((data.videos as Record<string, {episode: string; curve: number[]}>).ep1.episode, 'ep1');
});
