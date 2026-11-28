import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {sceneQueries} from './sceneQueries.js';

test('scene queries: cleaned (2-4 words, nothing drawn), cached per sentence, aligned with the beats', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-'));
  let calls = 0;
  const chat = async () => { calls++; return JSON.stringify({q: [{i: 1, queries: ['Woman Grocery Checkout', 'price chart rising', 'a b c d e f']}, {i: 2, queries: ['hands counting cash']}]}); };
  const s = ['Prices rose sixfold.', 'You count every dollar.'];
  assert.deepEqual(await sceneQueries(dir, 'Inflation', ['', ...s], {chat}), [[], ['woman grocery checkout'], ['hands counting cash']]);
  assert.deepEqual(await sceneQueries(dir, 'Inflation', s, {chat}), [['woman grocery checkout'], ['hands counting cash']]);
  assert.equal(calls, 1);
  fs.rmSync(dir, {recursive: true, force: true});
});
