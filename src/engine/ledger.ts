// Quality ledger (A1.5, docs/ENGINE.md): after the qa stage every final gets a score card from files that already exist
// (build/qa.json, decisions.json, timings.json, episode.json, blender/plan.json); data/ledger.json keeps one row per measured final.
// A final below its channel median is flagged (qa gate: a warning; a problem when the drop is > 20 %).
// `npm run qa:golden [-- --update]` re-scores the episodes in data/golden.json (no rendering) and exits 1 when a score dropped.
import fs from 'node:fs';
import path from 'node:path';
import {Plan, lintPlan} from '../blender/plan.js';
import {hookHeuristic} from '../draft/story.js';
import {finalFile, type Check} from './checks.js';
import {paceWpm} from './formats.js';
import {trackOf, type TrackName} from './tracks.js';

const ROOT = new URL('../../', import.meta.url).pathname;
export const LEDGER_FILE = path.join(ROOT, 'data', 'ledger.json'), GOLDEN_FILE = path.join(ROOT, 'data', 'golden.json');
const epDirOf = (id: string) => path.join(ROOT, 'episodes', id);
/** a final this far under its channel median fails the qa gate; less is a warning. Below MIN_PEERS other finals there is no median. */
export const LEDGER_LIMITS = {hardDrop: 0.2, minPeers: 3};

export const SCORE_KEYS = ['hook', 'pace', 'cutRate', 'variety', 'mute', 'loudness', 'oneWorld'] as const;
/** 0-10 each; null = not measured (mute test skipped, no loudness, oneWorld outside 3d) and left out of the total */
export type Scores = Record<typeof SCORE_KEYS[number], number | null>;
export type Card = {track: TrackName; channel: string; scores: Scores; total: number; qaAt: string};
export type Entry = Card & {id: string; at: string; flag: {median: number; drop: number} | null};

const readJson = <T>(f: string): T | undefined => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T; } catch { return undefined; } };
const clamp = (x: number) => Math.round(Math.max(0, Math.min(10, x)) * 10) / 10;
const wc = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

/** First line: <= 9 words (half), a question or a claim (a number or a stake: hookHeuristic >= 7, a plain short line is 5) (half). */
export const hookScore = (line: string) => clamp((wc(line) <= 9 ? 5 : 5 - (wc(line) - 9)) + (/\?\s*$/.test(line.trim()) || hookHeuristic(line) >= 7 ? 5 : 0));
/** Speaking pace (words/min) vs the qa pace range (paceWpm: Shorts 175-225, comedy up to 264, wide 140-180); 60 wpm (1 word/s) outside = 0. */
export const paceScore = (wpm: number, short: boolean, style?: {format?: string; shape?: string}) => {
  const [lo, hi] = paceWpm(style, short);
  return clamp(10 - Math.max(0, lo - wpm, wpm - hi) / 6);
};
/** Average shot length vs the qa cap (Shorts 3 s, wide 6 s). */
export const cutScore = (avgSec: number, short: boolean) => clamp(10 * (short ? 3 : 6) / Math.max(0.1, avgSec));
/** Shot keys per beat: 60 % for neighbours that differ, 40 % for >= 4 distinct kinds. */
export const varietyScore = (keys: string[]) => {
  if (keys.length < 2) return null;
  const diff = keys.slice(1).filter((k, i) => k !== keys[i]).length / (keys.length - 1);
  return clamp(10 * (0.6 * diff + 0.4 * Math.min(1, new Set(keys).size / 4)));
};
/** -14 LUFS +-1 = 10, 4 points per LU beyond; a true peak over -1 dBTP costs 3. */
export const loudnessScore = (lufs: number, tp: number) => clamp(10 - 4 * Math.max(0, Math.abs(lufs + 14) - 1) - (tp > -1 ? 3 : 0));

type QaJson = {at?: string; checks: {name: string; ok: boolean; value: string; skipped?: boolean}[]; loudness?: {lufs: number; tp: number}};
type Ep = {channel?: string; format?: string; style?: {format?: string; shape?: string}; scenes?: {narration?: string}[]};

/** The score card of an episode's final, or null when there is no qa.json measured after the final render. */
export function scoreCard(epDir: string): Card | null {
  const b = path.join(epDir, 'build'), qf = path.join(b, 'qa.json'), fin = finalFile(epDir);
  const qa = readJson<QaJson>(qf), ep = readJson<Ep>(path.join(epDir, 'episode.json'));
  const qt = fs.statSync(qf, {throwIfNoEntry: false})?.mtimeMs, ft = fs.statSync(fin, {throwIfNoEntry: false})?.mtimeMs;
  if (!qa?.checks || !ep?.scenes?.length || qt === undefined || ft === undefined || qt < ft) return null;
  const track = trackOf(ep.style?.format), short = ep.format === 'short';
  const dec = readJson<{scenes: {durSec: number; camera?: string; transition?: string; layout?: string}[]}>(path.join(b, 'decisions.json'))?.scenes ?? [];
  const check = (re: RegExp) => qa.checks.find(c => re.test(c.name));
  // qa's pace leaves pauses out; raw words / timings total would punish the intro and end card
  const tim = readJson<{total: number; scenes: {words?: unknown[]}[]}>(path.join(b, 'timings.json'));
  const wpm = Number(/^([\d.]+) wpm/.exec(check(/^speaking pace$/)?.value ?? '')?.[1]) || (tim?.total ? tim.scenes.reduce((a, s) => a + (s.words?.length ?? 0), 0) / tim.total * 60 : 0);
  const plan = track === '3d' ? Plan.safeParse(readJson(path.join(epDir, 'blender', 'plan.json'))) : undefined;

  const mute = check(/^mute test$/), muteN = mute && !mute.skipped ? Number(/^([\d.]+)\/10/.exec(mute.value)?.[1] ?? (mute.ok ? 10 : 0)) : null;
  // commentary cuts inside the footage: the measured median shot beats the beat length
  const shot = Number(/median shot ([\d.]+)/.exec(check(/^cut rhythm/)?.value ?? '')?.[1]) || dec.reduce((a, s) => a + s.durSec, 0) / Math.max(1, dec.length);
  const keys = plan?.success ? plan.data.beats.map(x => x.shot ?? '') : dec.map(s => `${s.camera}|${s.transition}|${s.layout}`);
  const scores: Scores = {
    hook: hookScore(ep.scenes[0].narration ?? ''),
    pace: wpm ? paceScore(wpm, short, ep.style) : null,
    cutRate: dec.length ? cutScore(shot, short) : null,
    variety: varietyScore(keys),
    mute: muteN === null ? null : clamp(muteN),
    loudness: qa.loudness ? loudnessScore(qa.loudness.lufs, qa.loudness.tp) : null,
    oneWorld: track !== '3d' ? null : plan?.success ? clamp(10 - 3 * lintPlan(plan.data).filter(e => /world|stage|kit/.test(e)).length) : 0,
  };
  return {track, channel: ep.channel ?? 'default', scores, total: totalOf(scores), qaAt: qa.at ?? new Date(qt).toISOString()};
}

export const totalOf = (s: Scores) => { const v = Object.values(s).filter((x): x is number => x !== null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) : 0; };

export const readLedger = (file = LEDGER_FILE): Entry[] => readJson<Entry[]>(file) ?? [];
/** the newest row per episode */
const latest = (rows: Entry[]) => [...new Map(rows.map(r => [r.id, r])).values()];
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Median total of the channel's other finals (newest row each), null with fewer than LEDGER_LIMITS.minPeers. */
export function channelMedian(rows: Entry[], channel: string, exceptId?: string): number | null {
  const t = latest(rows).filter(r => r.channel === channel && r.id !== exceptId).map(r => r.total);
  return t.length >= LEDGER_LIMITS.minPeers ? median(t) : null;
}

/** Score the final and append a row (once per qa run: a re-check of the same qa.json returns the stored row). */
export function recordLedger(epDir: string, o: {file?: string; now?: string} = {}): Entry | null {
  const card = scoreCard(epDir), file = o.file ?? LEDGER_FILE, id = path.basename(path.resolve(epDir));
  if (!card) return null;
  const rows = readLedger(file), prev = rows.filter(r => r.id === id).at(-1);
  if (prev?.qaAt === card.qaAt) return prev;
  const m = channelMedian(rows, card.channel, id);
  const e: Entry = {id, at: o.now ?? new Date().toISOString(), ...card, flag: m !== null && card.total < m ? {median: m, drop: Math.round((m - card.total) / m * 100) / 100} : null};
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify([...rows, e], null, 1)}\n`);
  return e;
}

/** qa gate + ledger: record the final's row; below the channel median = warning, more than 20 % below = problem. */
export function ledgerCheck(epDir: string, c: Check, o: {file?: string} = {}): Check {
  const e = recordLedger(epDir, o);
  if (!e?.flag) return c;
  const line = `below channel median: total ${e.total} vs ${e.channel} median ${e.flag.median} (-${Math.round(e.flag.drop * 100)} %)`;
  return e.flag.drop > LEDGER_LIMITS.hardDrop ? {...c, problems: [...c.problems, line]} : {...c, warnings: [...(c.warnings ?? []), line]};
}

/** Studio API: every ledger row of an episode, oldest first. */
export const ledgerFor = (id: string, file = LEDGER_FILE): Entry[] => readLedger(file).filter(r => r.id === id);
/** Studio API: per channel the newest row of each final and the channel median. */
export function ledgerSummary(file = LEDGER_FILE): {channels: Record<string, {median: number; finals: Entry[]}>} {
  const channels: Record<string, {median: number; finals: Entry[]}> = {};
  for (const r of latest(readLedger(file))) (channels[r.channel] ??= {median: 0, finals: []}).finals.push(r);
  for (const c of Object.values(channels)) c.median = median(c.finals.map(r => r.total));
  return {channels};
}

export type GoldenRow = {id: string; total: number | null; scores: Scores | null; was?: {scores: Scores; total: number}; dropped: string[]};
/** Re-score the golden episodes from their existing files. A score lower than the stored one is a drop; a missing card is reported, not a drop
 *  (build/ is not in git: another machine has no finals). update = store today's scores. */
export function golden(o: {file?: string; update?: boolean; epDir?: (id: string) => string} = {}): GoldenRow[] {
  const file = o.file ?? GOLDEN_FILE, list = readJson<{id: string; scores?: Scores; total?: number}[]>(file) ?? [];
  const rows = list.map(g => {
    const card = scoreCard((o.epDir ?? epDirOf)(g.id)), was = g.scores && g.total !== undefined ? {scores: g.scores, total: g.total} : undefined;
    const dropped = card && was ? SCORE_KEYS.filter(k => card.scores[k] !== null && was.scores[k] !== null && card.scores[k]! < was.scores[k]!) : [];
    return {id: g.id, total: card?.total ?? null, scores: card?.scores ?? null, was, dropped};
  });
  if (o.update) fs.writeFileSync(file, `${JSON.stringify(rows.map(r => (r.scores ? {id: r.id, scores: r.scores, total: r.total} : list.find(g => g.id === r.id)!)), null, 1)}\n`);
  return rows;
}

if (process.argv[1]?.endsWith('ledger.ts') && process.argv[2] === 'golden') {
  const update = process.argv.includes('--update'), rows = golden({update}), f = (x: number | null | undefined) => (x ?? '-').toString().padStart(5);
  console.log(`${'episode'.padEnd(24)}${SCORE_KEYS.map(k => k.slice(0, 5).padStart(6)).join('')}  total  was`);
  for (const r of rows) console.log(`${r.id.padEnd(24)}${r.scores ? SCORE_KEYS.map(k => ` ${f(r.scores![k])}`).join('') : '  (no final with qa.json: not scored)'}  ${f(r.total)}  ${f(r.was?.total)}${r.dropped.length ? `  DROPPED: ${r.dropped.join(', ')}` : ''}`);
  if (!rows.length) console.log('data/golden.json lists no episodes');
  const bad = rows.filter(r => r.dropped.length);
  if (update) console.log('\ndata/golden.json updated with today\'s scores');
  else if (bad.length) { console.error(`\n${bad.length} golden episode(s) dropped. If intended: npm run qa:golden -- --update`); process.exitCode = 1; }
}
