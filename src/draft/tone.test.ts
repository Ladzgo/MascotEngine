import test from 'node:test';
import assert from 'node:assert/strict';
import {toneNote} from './tone.js';
import {parseAdvanced, styleOf} from '../../studio/advanced.js';

test('toneNote: tone + angle notes, nothing for unset / unknown', () => {
  assert.equal(toneNote({}), '');
  assert.equal(toneNote({DRAFT_TONE: 'loud'}), '');
  assert.match(toneNote({DRAFT_TONE: 'funny'}), /TONE: funny/);
  assert.match(toneNote({DRAFT_TONE: 'calm', DRAFT_ANGLE: 'the hidden cost'}), /TONE: calm[\s\S]*ANGLE .*the hidden cost/);
});

test('Advanced tone: kept when valid, never part of the episode style', () => {
  assert.equal(parseAdvanced({tone: 'dramatic'}).tone, 'dramatic');
  assert.equal(parseAdvanced({tone: 'silly'}).tone, undefined);
  assert.equal('tone' in styleOf(parseAdvanced({tone: 'funny'})), false);
});
