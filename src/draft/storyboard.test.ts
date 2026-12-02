import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fallbackQuery} from './storyboard.js';

test('fallback stock query: topic words + the sentence word, never the drawn setting (ep010 living-room photos)', () => {
  assert.equal(fallbackQuery('Your credit card is tricking you', 'Making minimum payments keeps you $10k in debt for 10 years.')[0], 'credit card payments');
  assert.equal(fallbackQuery('Your credit card is tricking you', 'Tiny interest rate.')[0], 'credit card interest');
  assert.ok(fallbackQuery('Sleep better tonight', 'Your bedroom should be cool.', 'moon').every(q => !/living/.test(q)));
});

test('realignShots: an off-by-one shot moves to the line with its anchor word; no such free line -> dropped; anchorless shots stay', async () => {
  const {realignShots} = await import('./storyboard.js');
  const lines = ['Her contributions double by age 65.', 'Interest compounds while you sleep.', 'A clock ticks on.'];
  const r = realignShots(lines, {0: {at: 'sleep', subject: 'bed'}, 2: {at: 'clock', subject: 'clock'}, 1: {subject: 'x'}} as Record<number, {at?: string; subject: string}>);
  assert.equal(r.raw[2].subject, 'clock');
  assert.equal(r.raw[1].subject, 'x'); // anchorless keeps its line, so the bed has no free line
  assert.equal(r.dropped, 1);
  const m = realignShots(lines, {0: {at: 'sleep', subject: 'bed'}} as Record<number, {at?: string; subject: string}>);
  assert.deepEqual([m.moved, m.raw[1]?.subject, 0 in m.raw], [1, 'bed', false]);
});
