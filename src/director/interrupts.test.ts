import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fillInterrupts, interruptGaps} from './interrupts.js';

const sc = (startSec: number, durSec: number, punch: number[] = [], sfx: number[] = []) =>
  ({startSec, durSec, punchIns: punch.map(t => ({t, scale: 1.1, dur: 0.8})), sfx: sfx.map(t => ({t, kind: 'pop' as const, variant: 0}))});

test('interruptGaps: cuts, punch-ins and SFX count; a 12 s silent beat is a gap', () => {
  assert.deepEqual(interruptGaps([sc(0, 3), sc(3, 4, [2]), sc(7, 4, [], [1])]), []);
  assert.deepEqual(interruptGaps([sc(0, 3), sc(3, 12)]), [{at: 3, len: 12}]);
});

test('fillInterrupts: the director closes every gap > 5 s, each piece <= 5 s', () => {
  const s = sc(0, 12, [1]), add = fillInterrupts(s);
  assert.deepEqual(add, [4.67, 8.33]);
  assert.deepEqual(interruptGaps([sc(0, 12, [1, ...add])]), []);
  assert.deepEqual(fillInterrupts(sc(0, 4.9)), []);
});
