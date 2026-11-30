import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {qwenVoice, sceneGroups, styleVoice} from './neural.js';
import {engineFor, episodeVoice} from './tts.js';

test('sceneGroups packs consecutive scenes under the char budget, a long scene alone', () => {
  assert.deepEqual(sceneGroups([100, 100, 100, 50, 400, 20], 300), [[0, 1, 2], [3], [4], [5]]);
  assert.deepEqual(sceneGroups([]), []);
});

test('qwenVoice reads data/voices/<name>.json; non-qwen ids give undefined; a missing transcript is an error', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qv-'));
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ref: 'designs/a.wav', ref_text: ' Hi there. '}));
  fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ref: 'b.wav'}));
  assert.deepEqual(qwenVoice('qwen:a', dir), {ref: path.join(dir, 'designs/a.wav'), ref_text: 'Hi there.'});
  assert.equal(qwenVoice('chatterbox:a', dir), undefined);
  assert.throws(() => qwenVoice('qwen:b', dir), /ref_text/);
  assert.equal(styleVoice('qwen', 'qwen:storyteller'), 'qwen:storyteller');
  assert.equal(styleVoice('kokoro', 'qwen:storyteller'), undefined);
  for (const n of ['storyteller', 'magnetic', 'hype', 'deadpan']) assert.ok(fs.existsSync(qwenVoice(`qwen:${n}`)!.ref), n); // the shipped voices resolve
});

test('engineFor: explicit engine wins, else the voice id prefix, else auto', () => {
  assert.equal(engineFor('kokoro', 'qwen:hype'), 'kokoro');
  assert.equal(engineFor('auto', 'qwen:hype'), 'qwen');
  assert.equal(engineFor(undefined, 'chatterbox:m1'), 'chatterbox');
  assert.equal(engineFor(undefined, 'am_fenrir'), 'auto');
  assert.equal(engineFor(undefined, undefined), 'auto');
});

test('episodeVoice: episode voice, then format voice (commentary), then channel voice', () => {
  const ch = (id: string) => ({comedy: 'qwen:deadpan', 'how-it-works': 'qwen:storyteller'} as Record<string, string>)[id];
  assert.equal(episodeVoice({channel: 'comedy', style: {voice: 'am_fenrir'}}, ch), 'am_fenrir');
  assert.equal(episodeVoice({channel: 'how-it-works', style: {format: 'commentary'}}, ch), 'qwen:hype');
  assert.equal(episodeVoice({channel: 'comedy', style: {format: '3d'}}, ch), 'qwen:deadpan');
  assert.equal(episodeVoice({channel: 'nope'}, ch), undefined);
});
