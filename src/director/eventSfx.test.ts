import test from 'node:test';
import assert from 'node:assert/strict';
import {eventCues, sfxFor} from './eventSfx.js';

test('sfxFor: the shot description picks the sound; nothing for a calm shot', () => {
  assert.equal(sfxFor('A worker hammers a glowing bar on an anvil'), 'clank');
  assert.equal(sfxFor('Molten gold pours into a mold'), 'hiss');
  assert.equal(sfxFor('The rock cracks in half'), 'crack');
  assert.equal(sfxFor('A gold bar sits on a scale'), 'clink');
  assert.equal(sfxFor('Wide view of a calm lake at dawn'), null);
});

test('eventCues: one cue per action cut at its offset, 0.8 s apart, no repeat in a row, opening whoosh respected, mix shots by video', () => {
  const shots = [{start: 0, end: 2, desc: 'molten metal pours'}, {start: 2, end: 4, desc: 'a hammer strikes the bar'}, {start: 4, end: 6, desc: 'calm wide view'}, {start: 6, end: 8, desc: 'hammer strikes again'}];
  const cuts = [{start: 0.2, len: 1}, {start: 2.1, len: 1}, {start: 4.1, len: 1}, {start: 6.1, len: 1}];
  assert.deepEqual(eventCues(cuts, shots, 4).map(c => [c.t, c.kind]), [[0, 'hiss'], [1, 'clank'], [3, 'clank']]);
  assert.deepEqual(eventCues(cuts, shots, 4, {startTaken: true}).map(c => [c.t, c.kind]), [[1, 'clank'], [3, 'clank']]);
  // the same sound back to back is skipped
  assert.deepEqual(eventCues([{start: 2.1, len: 1}, {start: 6.1, len: 1}], shots, 3).map(c => c.kind), ['clank']);
  // mix: a cut of video b never takes video a's shot
  assert.deepEqual(eventCues([{start: 0.2, len: 1, v: 'b'}], [{...shots[0], v: 'a'}, {start: 0, end: 2, desc: 'calm', v: 'b'}], 2), []);
});

test('sfxFor: water and tool-into-rock descriptions from real shot lists', () => {
  assert.equal(sfxFor('white water stream shoots out of the rock'), 'hiss');
  assert.equal(sfxFor('metal rod slides into the stone wall'), 'clank');
  assert.equal(sfxFor('light grey rock slides into the water'), 'thud');
});
