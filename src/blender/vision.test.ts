import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {exposureFault, healPlan, luma, selfHeal} from './vision.js';
import {Plan, compilePlan} from './plan.js';
import {MATERIALS} from './spec.js';

test('vision: exposure guard flags near-black and blown-out frames from the pixels', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vis-')), png = (c: string) => { const f = path.join(dir, `${c}.png`); spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:s=64x64`, '-frames:v', '1', f]); return f; };
  const [black, white, grey] = ['black', 'white', 'gray'].map(c => luma(png(c))!);
  assert.match(exposureFault(black), /near-black/);
  assert.match(exposureFault(white), /blown-out/);
  assert.equal(exposureFault(grey), '');
});

test('vision: a failing beat is re-shot (its shot pair + a push in), a broken check never blocks the run', async () => {
  const plan = Plan.parse({world: 'workshop', sets: [{id: 'w', stage: 'workshop'}], props: [{id: 'n', kind: 'nut', set: 'w'}],
    beats: [{i: 1, focus: 'n', shot: 'close', action: 'spin'}, {i: 2, focus: 'n', shot: 'overhead', action: 'spin'}]});
  const h = healPlan(plan, [2]);
  assert.deepEqual(h.beats.map(b => [b.shot, b.camera]), [['close', undefined], ['medium', 'push']]);
  const lines = [0, 1].map(k => ({start: k * 3, end: k * 3 + 3, text: 'x'})), spec = compilePlan(plan, lines, MATERIALS);
  const r = await selfHeal(plan, spec, lines, '/nonexistent/blender', {log: () => {}}); // no stills, no verdicts: everything passes
  assert.equal(r.spec, spec);
});
