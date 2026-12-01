import test from 'node:test';
import assert from 'node:assert/strict';
import {acquire, etaMs, laneOf, overallProgress, parseVmStat, release} from './lanes.js';

test('laneOf: blender goes to the PC only when remote', () => {
  assert.equal(laneOf('blender', 'pc'), 'pc');
  assert.equal(laneOf('blender', ''), 'mac');
  assert.equal(laneOf('final', 'pc'), 'mac');
});

test('parseVmStat: free + inactive + speculative + purgeable', () => {
  const gb = parseVmStat('Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 65536.\nPages active: 999.\nPages inactive: 65536.\nPages speculative: 0.\nPages purgeable: 0.\n');
  assert.equal(gb, 2);
});

test('acquire: FIFO per lane, other lane free, cancel while waiting', async () => {
  const order: string[] = [];
  assert.ok(await acquire('pc', () => false, () => {}, 0));
  assert.ok(await acquire('mac', () => false, () => {}, 0)); // the PC lane being busy doesn't block the Mac
  let cancel = false;
  const b = acquire('pc', () => false, () => order.push('b waits'), 0).then(ok => { order.push(`b ${ok}`); });
  const c = acquire('pc', () => cancel, () => {}, 0).then(ok => { order.push(`c ${ok}`); });
  release('pc'); await b;
  cancel = true; release('pc'); await c;
  release('mac');
  assert.deepEqual(order, ['b waits', 'b true', 'c false']);
  assert.ok(await acquire('pc', () => false, () => {}, 0)); // c gave the lane back
  release('pc');
});

test('etaMs: averages past stage times, scales the current one', () => {
  const h: Record<string, number>[] = [{voice: 10_000, final: 100_000}, {voice: 30_000}];
  assert.equal(etaMs(['voice', 'final', 'qa'], ['voice'], 'final', 0.5, h), 50_000 + 60_000);
});

test('overallProgress: weighted by stage time, never drops when the next stage starts', () => {
  const h = [{voice: 10_000, blender: 80_000, final: 10_000}], st = ['voice', 'blender', 'final'];
  assert.equal(overallProgress(st, [], 'voice', 0, h), 0);
  const endVoice = overallProgress(st, [], 'voice', 1, h), startBlender = overallProgress(st, ['voice'], 'blender', 0, h);
  assert.equal(endVoice, 0.1); assert.equal(startBlender, 0.1);
  assert.equal(overallProgress(st, ['voice'], 'blender', 0.5, h), 0.5);
  assert.equal(overallProgress(st, st, null, 0, h), 1);
});
