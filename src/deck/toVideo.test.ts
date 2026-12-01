import test from 'node:test';
import assert from 'node:assert/strict';
import {narrate, toEpisode} from './toVideo.js';
import {Brief, type Deck} from './deck.js';

const deck: Deck = {id: 'd', title: 'Coffee H1', brief: Brief.parse({topic: 'coffee'}), createdAt: 0, updatedAt: 0, slides: [
  {layout: 'title', title: 'Coffee H1', notes: 'Our coffee box grew fast.'},
  {layout: 'stat', title: 'Growth', stat: {value: '$112.7k', label: 'H1 revenue'}},
  {layout: 'chart', title: 'By month', chart: {type: 'line', table: 't', x: 'm', y: 'rev', agg: 'sum', data: {labels: ['Jan', 'Feb'], values: [1, 2]}}},
  {layout: 'bullets', title: 'Wins', bullets: ['Referrals', 'Pricing']},
  {layout: 'stat', title: 'Mood', stat: {value: 'high', label: 'team'}},
] as Deck['slides']};

test('toEpisode: slide layouts map to scene types, numbers carried over exactly', () => {
  const ep = toEpisode(deck, ['a', 'b', 'c', 'd', 'e'], {id: 'deck-coffee', format: 'short'});
  assert.deepEqual(ep.scenes.map(s => s.type), ['title', 'big_number', 'chart', 'list', 'talk']); // a non-numeric stat falls back to talk
  const big = ep.scenes[1] as {value: number; prefix: string; suffix: string; decimals: number};
  assert.deepEqual([big.value, big.prefix, big.suffix, big.decimals], [112.7, '$', 'k', 1]);
  assert.equal(ep.format, 'short');
  assert.equal(ep.look, 'fullbleed', 'a Short is tall full-bleed, the 16:9 paper layout came out cut off');
  assert.notEqual(toEpisode(deck, ['a'], {id: 'deck-w', format: 'wide'}).look, 'fullbleed');
});

test('narrate: a Short asks for one sentence of at most 14 words per slide', async () => {
  let sys = '';
  await narrate(deck, async o => { sys = o.system; return '{}'; }, undefined, 14);
  assert.match(sys, /ONE short spoken sentence \(max 14 words\)/);
});

test('narrate: notes kept, missing lines from one LLM call, junk answer falls back to titles', async () => {
  let calls = 0;
  const lines = await narrate(deck, async () => { calls++; return JSON.stringify({lines: [{slide: 2, text: 'Revenue hit 112.7k.'}]}); });
  assert.equal(calls, 1);
  assert.equal(lines[0], 'Our coffee box grew fast.');
  assert.equal(lines[1], 'Revenue hit 112.7k.');
  assert.equal(lines[3], 'Wins');
  assert.deepEqual(await narrate(deck, async () => 'nope').then(l => l[2]), 'By month');
});
