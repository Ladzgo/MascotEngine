import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCuts, toStyle} from './measure.js';

test('parseCuts: showinfo pts_time, sorted, near-duplicates merged', () => {
  const log = '[Parsed_showinfo_2 @ 0x] n:0 pts:100 pts_time:3.2 duration\n n:1 pts_time:1.1 \n n:2 pts_time:1.5\n n:3 pts_time:7.5';
  assert.deepEqual(parseCuts(log), [1.1, 3.2, 7.5]);
});

test('toStyle: clamps to the schema ranges', () => {
  assert.deepEqual(toStyle({durSec: 30, cuts: 40, avgCutSec: 0.4, cutTimes: [], wpm: 300, words: 150, lufs: -14, tp: -1, tall: true}), {wpm: 280, cutSec: 0.6});
  assert.deepEqual(toStyle({durSec: 30, cuts: 9, avgCutSec: 3, cutTimes: [], wpm: null, words: null, lufs: null, tp: null, tall: true}), {cutSec: 3});
});
