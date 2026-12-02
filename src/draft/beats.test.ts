import test from 'node:test';
import assert from 'node:assert/strict';
import {splitBeats} from './beats.js';
import {estSec} from '../director/shortsPro.js';

test('splitBeats: a one-sentence talk beat too long to say (no comma) cuts before a linking word near its middle', () => {
  const ep = {scenes: [{type: 'title', narration: 'Hook here?'}, {type: 'talk', emotion: 'neutral', emphasis: [], narration: 'A 3% fee leaves $97 from a $100 investment after one year.'}]} as never;
  const out = splitBeats(ep, {max: 11, clauses: true, est: estSec, maxSec: 4.4}).scenes.map(s => s.narration);
  assert.equal(out.length, 3, JSON.stringify(out));
  assert.ok(/^(from|after) /.test(out[2]), out[2]);
  // short enough to say: untouched
  const ok = {scenes: [{type: 'title', narration: 'Hook here?'}, {type: 'talk', emotion: 'neutral', emphasis: [], narration: 'The fee eats a little every year.'}]} as never;
  assert.equal(splitBeats(ok, {max: 11, clauses: true, est: estSec, maxSec: 4.4}).scenes.length, 2);
});
