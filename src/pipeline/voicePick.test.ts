import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pickVoice} from './voicePick.js';

test('pickVoice: the tone picks an approved voice; unknown answers and AI errors keep the channel voice', async () => {
  assert.equal(await pickVoice('A law bans naming a pig Napoleon.', {chat: async () => '{"voice": "Deadpan", "why": "absurd law"}'}), 'qwen:deadpan');
  assert.equal(await pickVoice('x', {chat: async () => '{"voice": "pirate"}'}), undefined);
  assert.equal(await pickVoice('x', {chat: async () => { throw new Error('quota'); }}), undefined);
  assert.equal(await pickVoice('x', {chat: async () => '{"voice": "hype"}', voicesDir: '/nonexistent'}), undefined); // voice file missing
});
