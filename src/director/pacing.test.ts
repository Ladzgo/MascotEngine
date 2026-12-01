import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pacingFix} from './pacing.js';
import type {SceneDecision} from './types.js';

const beat = (index: number, startSec: number, durSec: number, extra: Partial<SceneDecision> = {}): SceneDecision => ({index, type: 'talk', layout: 'center', charSide: 'center', pose: 'n', camera: 'static', transition: 'cut',
  startSec, durSec, speechStart: 0.1, speechEnd: durSec - 0.2, punchIns: [], sfx: [], elements: [], cut: 'cut', ...extra});

test('pacingFix: a still stretch over 2.5 s gets a punch-in; short beats are left alone', () => {
  const ds = [beat(0, 0, 2.2), beat(1, 2.2, 4)];
  const f = pacingFix(ds);
  assert.equal(ds[0].punchIns.length, 0);
  assert.deepEqual(ds[1].punchIns.map(p => p.t), [2]);
  assert.ok(f.some(x => /beat 2: 4.0 s/.test(x)));
});

test('pacingFix: no interrupt at 40-60 % -> the middle beat cuts in with a whip + whoosh; an existing mid move or sticker is enough', () => {
  const ds = Array.from({length: 6}, (_, i) => beat(i, i * 2, 2));
  pacingFix(ds);
  const mid = ds.find(d => d.cut === 'whip')!;
  assert.ok(mid && mid.startSec >= 4.8 && mid.startSec <= 7.2); assert.equal(mid.sfx[0].kind, 'whoosh');
  const ok = Array.from({length: 6}, (_, i) => beat(i, i * 2, 2, i === 3 ? {cut: 'zoom_through'} : {}));
  pacingFix(ok);
  assert.equal(ok.filter(d => d.cut === 'whip').length, 0);
});

test('pacingFix: the last beat gets the loop end card when it has none', () => {
  const ds = [beat(0, 0, 2), beat(1, 2, 2.4)];
  pacingFix(ds, {endCardText: 'CLIPPED'});
  assert.deepEqual(ds[1].endCard, {text: 'CLIPPED', at: 1.3});
  const kept = [beat(0, 0, 2), beat(1, 2, 2.4, {endCard: {text: 'X', at: 1}})];
  pacingFix(kept, {endCardText: 'CLIPPED'}); assert.equal(kept[1].endCard!.text, 'X');
});
