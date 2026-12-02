import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isFresh, STEP_ALIAS, STEPS, withFormatStages} from './make3d.js';
import {STAGES} from '../engine/make.js';

test('withFormatStages: 3d inserts blender, commentary clips, before the first render and qa after final', () => {
  assert.deepEqual(withFormatStages(['voice', 'direct', 'preview'], '3d'), ['voice', 'direct', 'blender', 'preview']);
  assert.deepEqual(withFormatStages(['voice', 'direct', 'final', 'shorts'], '3d'), ['voice', 'direct', 'blender', 'final', 'qa', 'shorts']);
  assert.deepEqual(withFormatStages(['voice', 'direct', 'final'], 'commentary'), ['voice', 'direct', 'clips', 'final', 'qa']);
  assert.deepEqual(withFormatStages(['voice', 'direct', 'final'], undefined), ['voice', 'direct', 'final', 'qa']);
  assert.deepEqual(withFormatStages(['voice', 'direct', 'preview'], 'footage'), ['voice', 'direct', 'preview']);
  assert.deepEqual(withFormatStages(['voice'], '3d'), ['voice']);
});

test('make3d alias: every old step name maps to an engine stage; isFresh still exported', () => {
  assert.deepEqual(STEPS, ['draft', 'tts', 'direct', 'blender', 'render', 'qa']);
  for (const s of STEPS) assert.ok((STAGES as readonly string[]).includes(STEP_ALIAS[s]));
  assert.equal(isFresh(['a'], [], () => 1), true);
});
