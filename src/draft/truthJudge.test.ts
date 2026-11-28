import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inventedPeople, truthJudge, unsourcedNumbers, unsupportedLines} from './truthJudge.js';

const reply = (o: unknown) => ({content: [{type: 'text', text: JSON.stringify(o)}]});

test('unsourcedNumbers: sourced, one operation on two distinct facts, small counts pass (wr-lightning3)', () => {
  const src = [250, 297, 1];
  assert.deepEqual(unsourcedNumbers('250 bolts daily, 297 days a year.', src), []);
  assert.deepEqual(unsourcedNumbers("That's 74,250 lightning strikes.", src), []);
  assert.deepEqual(unsourcedNumbers('Compared to 500 other tall buildings.', src), [500]); // 250 + 250 is not two facts
  assert.deepEqual(unsourcedNumbers('This building, 23 hits.', src), [23]);
  assert.deepEqual(unsourcedNumbers('Two reasons.', src), []);
});

test('inventedPeople: a first name needs a hypothetical label unless the facts name the person', () => {
  assert.deepEqual([...inventedPeople(['Anna lives in a tall building.', 'Anna is hit.'], '')], [[0, 'Anna']]);
  assert.equal(inventedPeople(["Say you're Anna, in a tall building.", 'Anna is hit.'], '').size, 0);
  assert.equal(inventedPeople(['Roy was hit seven times.'], 'Roy Sullivan was struck seven times.').size, 0);
});

test('truthJudge: flagged middle line rewritten when the rewrite passes, else dropped; hook kept', async () => {
  const s = (narration: string) => ({type: 'talk', emotion: 'neutral', emphasis: [], narration});
  const ep = {title: 'Lightning', scenes: [s('Lightning strikes twice.'), s('Each strike costs thousands.'), s('Compared to 500 buildings.'), s('250 bolts a day.'), s('So it strikes twice.')]} as any;
  let call = 0;
  const client = {messages: {async create() {
    call++;
    if (call === 1) return reply({unsupported: [{n: 2, why: 'cost unsupported'}]}); // judge (500 is caught deterministically)
    if (call === 2) return reply({lines: [{n: 2, text: 'Lake Maracaibo gets 250 bolts a day.'}, {n: 3, text: 'DROP'}]});
    return reply({unsupported: []}); // re-check
  }}};
  const r = await truthJudge(client, ep, ['Lake Maracaibo gets 250 bolts a day.'], [250]);
  assert.deepEqual(r.ep.scenes.map((x: any) => x.narration), ['Lightning strikes twice.', 'Lake Maracaibo gets 250 bolts a day.', '250 bolts a day.', 'So it strikes twice.']);
  assert.equal(r.rewritten, 1); assert.deepEqual(r.dropped, ['Compared to 500 buildings.']);
});

test('unsupportedLines fails open to the deterministic checks', async () => {
  const client = {messages: {async create(): Promise<never> { throw new Error('quota'); }}};
  assert.deepEqual((await unsupportedLines(client, 't', ['Anna, 23 hits.', 'Fine.'], [], [])).map(v => v.i), [0]);
});
