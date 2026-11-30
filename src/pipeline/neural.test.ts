import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sceneGroups} from './neural.js';

test('sceneGroups packs consecutive scenes under the char budget, a long scene alone', () => {
  assert.deepEqual(sceneGroups([100, 100, 100, 50, 400, 20], 300), [[0, 1, 2], [3], [4], [5]]);
  assert.deepEqual(sceneGroups([]), []);
});
