import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isFresh, planRun, steps3d, STEPS, withFormatStages} from './make3d.js';

test('withFormatStages: 3d inserts blender, commentary clips, before the first render and qa after final', () => {
  assert.deepEqual(withFormatStages(['voice', 'direct', 'preview'], '3d'), ['voice', 'direct', 'blender', 'preview']);
  assert.deepEqual(withFormatStages(['voice', 'direct', 'final', 'shorts'], '3d'), ['voice', 'direct', 'blender', 'final', 'qa', 'shorts']);
  assert.deepEqual(withFormatStages(['voice', 'direct', 'final'], 'commentary'), ['voice', 'direct', 'clips', 'final', 'qa']);
  assert.deepEqual(withFormatStages(['voice', 'direct', 'final'], undefined), ['voice', 'direct', 'final']);
  assert.deepEqual(withFormatStages(['voice'], '3d'), ['voice']);
});

const times: Record<string, number> = {in1: 100, in2: 200, out1: 300, out2: 150};
const mt = (p: string) => times[p];

test('isFresh: outputs must exist and be newer than every existing input', () => {
  assert.equal(isFresh(['out1'], ['in1', 'in2'], mt), true);
  assert.equal(isFresh(['out1', 'out2'], ['in1', 'in2'], mt), false); // out2 older than in2
  assert.equal(isFresh(['out1', 'missing'], ['in1'], mt), false);
  assert.equal(isFresh([], ['in1'], mt), false);
  assert.equal(isFresh(['out2'], ['in1', 'missing'], mt), true); // missing inputs are ignored
});

test('planRun: skips fresh steps, reruns everything after the first stale one, honours --from', () => {
  const steps = steps3d('no-such-episode');
  assert.deepEqual(steps.map(s => s.name), [...STEPS]);
  const stale = new Set(['blender']);
  const runs = (from?: typeof STEPS[number]) => planRun(steps, from, s => !stale.has(s.name)).filter(r => r.run).map(r => r.step.name);
  assert.deepEqual(runs(), ['blender', 'render', 'qa']);
  assert.deepEqual(runs('tts'), ['tts', 'direct', 'blender', 'render', 'qa']);
  stale.clear();
  assert.deepEqual(runs(), []);
  assert.deepEqual(runs('qa'), ['qa']);
});
