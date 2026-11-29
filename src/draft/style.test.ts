import test from 'node:test';
import assert from 'node:assert/strict';
import {autoStyle, paceFor} from './style.js';

test('autoStyle: episode beats channel beats shape defaults', () => {
  assert.deepEqual(autoStyle('fix_chain'), {format: '3d', wpm: 185, captions: 'sentence', cutSec: 0, shape: 'fix_chain'});
  assert.equal(autoStyle('question_bust').format, 'commentary');
  assert.equal(autoStyle(undefined).format, 'footage');
  const s = autoStyle('fix_chain', {captions: 'word'}, {format: 'drawn', captions: 'phrase'});
  assert.equal(s.format, 'drawn'); assert.equal(s.captions, 'word'); assert.equal(s.wpm, 180);
});
test('paceFor: measured points and clamps', () => {
  assert.equal(paceFor(196), 1.2); assert.equal(paceFor(157), 1); assert.equal(paceFor(300), 1.35);
});
