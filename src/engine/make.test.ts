import {test} from 'node:test';
import assert from 'node:assert/strict';
import {engineState, isFresh, planRun, stages, STAGES} from './make.js';
import {trackOf} from './tracks.js';

const times: Record<string, number> = {in1: 100, in2: 200, out1: 300, out2: 150};
const mt = (p: string) => times[p];

test('isFresh: outputs must exist and be newer than every existing input', () => {
  assert.equal(isFresh(['out1'], ['in1', 'in2'], mt), true);
  assert.equal(isFresh(['out1', 'out2'], ['in1', 'in2'], mt), false); // out2 older than in2
  assert.equal(isFresh(['out1', 'missing'], ['in1'], mt), false);
  assert.equal(isFresh([], ['in1'], mt), false);
  assert.equal(isFresh(['out2'], ['in1', 'missing'], mt), true); // missing inputs are ignored
});

test('planRun: skips fresh stages, reruns everything after the first stale one, honours --from', () => {
  const steps = stages('no-such-episode');
  assert.deepEqual(steps.map(s => s.name), [...STAGES]);
  const stale = new Set(['visuals']);
  const runs = (from?: typeof STAGES[number]) => planRun(steps, from, s => !stale.has(s.name)).filter(r => r.run).map(r => r.step.name);
  assert.deepEqual(runs(), ['visuals', 'assemble', 'qa']);
  assert.deepEqual(runs('voice'), ['voice', 'storyboard', 'visuals', 'assemble', 'qa']);
  stale.clear();
  assert.deepEqual(runs(), []);
  assert.deepEqual(runs('qa'), ['qa']);
});

test('tracks: format -> visuals command; the same five stages for every track', () => {
  assert.equal(trackOf('3d'), '3d');
  assert.equal(trackOf('commentary'), 'commentary');
  assert.equal(trackOf(undefined), 'stock');
  const s = stages('no-such-episode', {force: true});
  // clip tracks choose their clips in the storyboard stage (then the stills); visuals is check-only
  assert.deepEqual(s.find(x => x.name === 'storyboard')!.cmds, [['tsx', 'src/pipeline/cli.ts', 'stock', 'no-such-episode'], ['tsx', 'src/engine/storyboard.ts', 'no-such-episode']]);
  assert.deepEqual(s.find(x => x.name === 'visuals')!.cmds, []);
  assert.ok(s.find(x => x.name === 'assemble')!.cmds[0].includes('--force'));
});

test('engineState: stage list with gate state, read-only', () => {
  const st = engineState('no-such-episode');
  assert.equal(st.track, 'stock');
  assert.deepEqual(st.stages.map(s => [s.name, s.run, s.gate, s.block]), STAGES.map(n => [n, true, null, 'no gate yet']));
});
