import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeOptsOf, parseAdvanced, stagesFor, styleOf} from './advanced.js';

test('parseAdvanced: valid picks kept, empty / invalid / unknown dropped (engine default)', () => {
  const a = parseAdvanced({wpm: 200, captions: 'pop', graphics: 'high', transitions: 'dynamic', sfx: false, voice: 'qwen:storyteller', shape: 'backfire_chain', wpm2: 1, cutSec: '', musicMood: 'loud', hookMaxWords: 99, shorts: 2, renderOn: 'mac'});
  assert.deepEqual(a, {wpm: 200, captions: 'pop', graphics: 'high', transitions: 'dynamic', sfx: false, voice: 'qwen:storyteller', shape: 'backfire_chain', shorts: 2, renderOn: 'mac'});
  assert.deepEqual(parseAdvanced(null), {});
  assert.deepEqual(parseAdvanced({voice: 'x; rm -rf'}), {});
});

test('styleOf / makeOptsOf: style fields go to episode.json, run picks to make.json, the shape to the drafter', () => {
  const a = parseAdvanced({wpm: 210, sfx: false, shape: 'countdown', shorts: 0, thumbnails: 2, renderOn: 'pc'});
  assert.deepEqual(styleOf(a), {wpm: 210, sfx: false});
  assert.deepEqual(makeOptsOf(a), {shorts: 0, thumbnails: 2, renderOn: 'pc'});
});

test('stagesFor: final by default, preview only when asked; shorts and thumbnails only when asked', () => {
  assert.deepEqual(stagesFor({final: false}), ['voice', 'direct', 'preview']);
  assert.deepEqual(stagesFor({}), ['voice', 'direct', 'final']);
  assert.deepEqual(stagesFor({final: true, shorts: 3, thumbnails: 1}), ['voice', 'direct', 'final', 'shorts', 'thumbnail']);
});
