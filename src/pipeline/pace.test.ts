import test from 'node:test';
import assert from 'node:assert/strict';
import {paceRetry, speechWpm, wpmOfPace} from './pace.js';
import {paceFor} from '../draft/style.js';

const scene = (start: number, end: number, words: string[], audioFile?: string) => ({index: 0, start, end, audioFile, words: words.map(w => ({w, start, end}))});

test('speechWpm: spoken words per minute without pauses (numbers spoken out)', () => {
  const t = {engine: 'qwen', fps: 30, total: 10, scenes: [scene(0, 6.05, Array(20).fill('word'), 'a.mp3'), scene(6.25, 9.25, ['$1,825'])]};
  // 20 words in 6 s minus 1 s of pause + "one thousand eight hundred twenty five dollars" (7) in 2.95 s
  const got = speechWpm(t, f => f === 'a.mp3' ? 1 : 0);
  assert.equal(Math.round(got), Math.round(27 / (5 + 2.95) * 60 * 0.94));
});

test('paceRetry: in range -> null; too fast -> slower wpm aiming mid-range; wpmOfPace inverts paceFor', () => {
  assert.equal(paceRetry(200, [175, 225], 196), null);
  assert.equal(paceRetry(0, [175, 225], 196), null);
  const w = paceRetry(255, [175, 225], 196)!;
  assert.ok(w < 196 && Math.abs(paceFor(w) - paceFor(196) * 200 / 255) < 0.01, `got ${w}`);
  assert.ok(paceRetry(150, [175, 225], 196)! > 196);
  assert.ok(Math.abs(paceFor(Math.round(wpmOfPace(1.2))) - 1.2) < 0.01);
});
