import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {channelMedian, cutScore, golden, hookScore, ledgerCheck, ledgerFor, ledgerSummary, loudnessScore, paceScore, readLedger, recordLedger, scoreCard, varietyScore, type Entry} from './ledger.js';

/** a scored stock final: episode, decisions, qa.json written after the final */
function fixture(root: string, id: string, o: {hook?: string; lufs?: number; channel?: string} = {}) {
  const d = path.join(root, id), b = path.join(d, 'build');
  fs.mkdirSync(b, {recursive: true});
  fs.writeFileSync(path.join(d, 'episode.json'), JSON.stringify({id, channel: o.channel ?? 'c1', format: 'short', scenes: [{narration: o.hook ?? 'Why do windows have round corners?'}, {narration: 'b'}]}));
  fs.writeFileSync(path.join(b, 'decisions.json'), JSON.stringify({scenes: [1, 2, 3, 4].map(i => ({durSec: 2.5, camera: `c${i}`, transition: 't', layout: 'l'}))}));
  fs.writeFileSync(path.join(b, `${id}-final.mp4`), '');
  fs.writeFileSync(path.join(b, 'qa.json'), JSON.stringify({at: `2026-11-30T00:00:0${o.lufs ? 1 : 0}Z`, checks: [{name: 'speaking pace', ok: true, value: '200 wpm'}, {name: 'mute test', ok: true, value: '8/10 | ok'}], loudness: {lufs: o.lufs ?? -14, tp: -2}}));
  return d;
}

test('ledger: pure scores', () => {
  assert.equal(hookScore('Why do windows have round corners?'), 10);
  assert.equal(hookScore('windows are nice'), 5); // short, no claim/question
  assert.equal(hookScore('one two three four five six seven eight nine ten eleven twelve?'), 7);
  assert.equal(paceScore(200, true), 10);
  assert.equal(paceScore(145, true), 5);
  assert.equal(cutScore(1.5, true), 10);
  assert.equal(cutScore(6, true), 5);
  assert.equal(varietyScore(['a', 'a', 'a']), 1); // one kind of four
  assert.equal(varietyScore(['a', 'b', 'c', 'd']), 10);
  assert.equal(varietyScore(['a']), null);
  assert.equal(loudnessScore(-14.5, -2), 10);
  assert.equal(loudnessScore(-16, -0.5), 3);
});

test('ledger: score card, record once per qa run, channel median flag, gate warning vs problem, studio helpers', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-')), file = path.join(root, 'ledger.json');
  const card = scoreCard(fixture(root, 'a'))!;
  assert.deepEqual(card.scores, {hook: 10, pace: 10, cutRate: 10, variety: 10, mute: 8, loudness: 10, oneWorld: null});
  assert.equal(card.total, 97);
  assert.equal(card.track, 'stock');
  assert.equal(scoreCard(path.join(root, 'none')), null);

  for (const id of ['a', 'b', 'c']) recordLedger(fixture(root, id), {file});
  recordLedger(path.join(root, 'a'), {file}); // same qa.json: no new row
  assert.equal(readLedger(file).length, 3);
  assert.equal(channelMedian(readLedger(file), 'c1', 'x'), 97);
  assert.equal(channelMedian(readLedger(file), 'c1', 'a'), null); // only 2 peers

  const mild = ledgerCheck(fixture(root, 'd', {hook: 'windows are nice'}), {problems: [], inputs: []}, {file}); // hook 5: total 88, -9 %
  assert.deepEqual(mild.problems, []);
  assert.match(mild.warnings![0], /below channel median: total 88 vs c1 median 97 \(-9 %\)/);
  const hard = ledgerCheck(fixture(root, 'e', {hook: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen', lufs: -25}), {problems: [], inputs: []}, {file});
  assert.match(hard.problems[0], /below channel median/);
  assert.equal(ledgerFor('e', file).at(-1)!.flag!.median, 97);
  const s = ledgerSummary(file).channels.c1;
  assert.equal(s.finals.length, 5);
  assert.equal(s.median, 97);
});

test('ledger: golden re-score reports drops, update stores, missing final is not a drop', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'golden-')), file = path.join(root, 'golden.json'), epDir = (id: string) => path.join(root, id);
  fixture(root, 'g');
  fs.writeFileSync(file, JSON.stringify([{id: 'g'}, {id: 'gone'}]));
  assert.deepEqual(golden({file, epDir}).map(r => r.dropped), [[], []]);
  golden({file, epDir, update: true});
  const stored = JSON.parse(fs.readFileSync(file, 'utf8')) as Entry[];
  assert.equal(stored[0].total, 97);
  assert.deepEqual(stored[1], {id: 'gone'});
  fixture(root, 'g', {lufs: -20}); // louder miss: loudness drops
  const rows = golden({file, epDir});
  assert.deepEqual(rows[0].dropped, ['loudness']);
  assert.equal(rows[1].scores, null);
});
