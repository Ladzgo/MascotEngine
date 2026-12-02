import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {QUESTION, askAbout, changeLine, exposureFault, healPlan, luma, selfHeal} from './vision.js';
import {Plan, compilePlan} from './plan.js';
import {MATERIALS} from './spec.js';

test('vision: exposure guard flags near-black and blown-out frames from the pixels', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vis-')), png = (c: string) => { const f = path.join(dir, `${c}.png`); spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:s=64x64`, '-frames:v', '1', f]); return f; };
  const [black, white, grey] = ['black', 'white', 'gray'].map(c => luma(png(c))!);
  assert.match(exposureFault(black), /near-black/);
  assert.match(exposureFault(white), /blown-out/);
  assert.equal(exposureFault(grey), '');
});

test('vision: asks only about buildable MUST SHOW props; a failing beat tries the named prop, then closer, then the other side; never blocks', async () => {
  const plan = Plan.parse({world: 'workshop', sets: [{id: 'w', stage: 'workshop'}], props: [{id: 'n', kind: 'nut', set: 'w'}, {id: 'v', kind: 'vice', set: 'w'}],
    beats: [{i: 1, focus: 'n', shot: 'close', action: 'spin'}, {i: 2, focus: 'n', shot: 'overhead', action: 'spin'}]});
  const see = [{see: 'the part sits in a clamp'}, {see: 'a portrait of the inventor'}];
  assert.equal(askAbout(plan, see[0]), 'a vice');
  assert.equal(askAbout(plan, see[1]), ''); // a portrait: nothing the engine builds, exposure only
  const bad = (beat: number, why = 'does not show it') => ({beat, ok: false, why, asked: 'x'});
  assert.equal(healPlan(plan, [bad(1)], see, 0).beats[0].focus, 'v'); // the named prop
  assert.deepEqual(healPlan(plan, [bad(2)], see, 0).beats[1].shot, 'close'); // closer
  assert.equal(healPlan(plan, [bad(2)], see, 1).beats[1].flip, true); // the other side
  assert.deepEqual(healPlan(plan, [bad(1, 'blurred')], see, 0).beats[0].camera, 'pull');
  assert.notEqual(compilePlan({...plan, beats: [plan.beats[0], {...plan.beats[1], flip: true}]}, [0, 1].map(k => ({start: k * 3, end: k * 3 + 3, text: 'x'})), MATERIALS).beats[1].shot.yaw,
    compilePlan(plan, [0, 1].map(k => ({start: k * 3, end: k * 3 + 3, text: 'x'})), MATERIALS).beats[1].shot.yaw);
  const lines = [0, 1].map(k => ({start: k * 3, end: k * 3 + 3, text: 'x'})), spec = compilePlan(plan, lines, MATERIALS);
  const r = await selfHeal(plan, spec, lines, '/nonexistent/blender', {log: () => {}}); // no stills, no verdicts: everything passes
  assert.equal(r.spec, spec);
});

test('vision: a line with a verb or a planned action must visibly change (start | end frames); the heal gives it the verb\'s action', () => {
  const plan = Plan.parse({world: 'workshop', sets: [{id: 'w', stage: 'workshop'}], props: [{id: 'n', kind: 'nut', set: 'w'}],
    beats: [{i: 1, focus: 'n', shot: 'close', action: 'pulse'}, {i: 2, focus: 'n', shot: 'medium', action: 'still'}, {i: 3, focus: 'n', shot: 'close', action: 'none'}, {i: 4, focus: 'n', shot: 'macro', action: 'none'}]});
  const lines = ['The nut rolls away.', 'It just sits there and rattles.', 'Why does it come loose?', 'That is the story.'].map((text, k) => ({start: k, end: k + 1, text}));
  assert.deepEqual(lines.map((l, k) => changeLine(plan, k, l)), ['The nut rolls away.', '', '', '']); // still = on purpose, a question, no verb
  assert.equal(changeLine(plan, 0, {start: 0, end: 1, text: 'No more cracks, even after thousands of flights.'}), ''); // negated: nothing should happen
  assert.match(QUESTION('a nut', lines[0].text), /START and the END of the SAME camera shot[\s\S]*"changes"/);
  assert.doesNotMatch(QUESTION('a nut'), /changes/);
  const healed = healPlan(plan, [{beat: 1, ok: false, why: 'no visible change', asked: ''}], lines, 0);
  assert.equal(healed.beats[0].action, 'roll');
  // no verb in the line: the nut's own change (it unscrews), not just a closer camera
  assert.equal(healPlan(plan, [{beat: 4, ok: false, why: 'no visible change', asked: ''}], lines, 0).beats[3].action, 'unscrew');
});
