import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {sceneQueries} from './sceneQueries.js';

test('scene queries: real name + cleaned scenes (2-4 words, nothing drawn), cached per sentence, aligned with the beats', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-'));
  let calls = 0, prompt = '';
  const chat = async (o: {messages: {content: string}[]}) => { calls++; prompt = o.messages[0].content; return JSON.stringify({q: [{i: 1, name: 'Empire State Building', queries: ['Lightning Over City', 'price chart rising', 'a b c d e f']}, {i: 2, name: null, queries: ['hands counting cash']}]}); };
  const s = ['This building, 23 hits.', 'You count every dollar.'];
  assert.deepEqual(await sceneQueries(dir, 'Lightning', ['', ...s], {chat, facts: ['The Empire State Building is hit about 23 times a year.']}), [{queries: []}, {name: 'Empire State Building', queries: ['lightning over city']}, {queries: ['hands counting cash']}]);
  assert.match(prompt, /Empire State Building is hit/);
  assert.deepEqual((await sceneQueries(dir, 'Lightning', s, {chat}))[0].name, 'Empire State Building');
  assert.equal(calls, 1);
  fs.rmSync(dir, {recursive: true, force: true});
});
