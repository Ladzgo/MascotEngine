import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fbCuts} from './cuts.js';

test('fullbleed cuts: hard cut is the main cut, moves only on hook->body / chapter / spaced reveal, never the same twice in a row', () => {
  const t = (type = 'talk', chapter?: string) => ({type, chapter});
  const scenes = [t('title'), t(), t(), t('big_number'), t(), t('big_number'), t(), t(), t('big_number', 'Part 2'), t('talk', 'Part 3'), t()];
  const plans = scenes.map((_, i) => ({matchCut: i === 2}));
  const k = fbCuts(scenes, plans);
  assert.deepEqual(k, ['cut', 'cam_pan', 'cut', 'cut', 'cut', 'cam_tilt', 'cut', 'cut', 'cam_push', 'cam_tilt', 'cut']);
  assert.ok(k.filter(x => x === 'cut').length / k.length >= 0.6);
  k.forEach((x, i) => { if (i && x !== 'cut') assert.notEqual(x, k[i - 1]); });
  assert.equal(fbCuts([t('talk', 'A'), t(), t()], [{}, {matchCut: true}, {}])[1], 'cut'); // match cut stays a hard cut
});
