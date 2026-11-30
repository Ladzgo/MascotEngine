import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanPatch, fixBeat} from './beatFix.js';

test('cleanPatch: keeps valid fields, enforces hook rules on line 1, null hides the pop-up', () => {
  assert.deepEqual(cleanPatch({narration: 'Square windows tore jets apart.', pop: 'TORE', sticker: 'rip!', why: 'shorter'}, {first: true, old: 'x'}), {why: 'shorter', narration: 'Square windows tore jets apart.', pop: {text: 'TORE'}, sticker: {text: 'RIP!'}});
  assert.equal(cleanPatch({pop: null}, {first: false, old: 'x'}).pop, undefined); // null = unchanged
  assert.equal(cleanPatch({narration: 'Did you know that windows are round?'}, {first: true, old: 'x'}).narration, undefined);
  assert.deepEqual(cleanPatch({pop: null, hidePop: true, emphasis: ['cracks', 3]}, {first: false, old: 'x'}), {why: '', pop: {off: true}, emphasis: ['cracks']});
});

test('fixBeat: junk answer -> empty patch with a reason', async () => {
  const p = await fixBeat({title: 't', lines: ['a', 'b'], n: 2, note: 'shorter'}, async () => 'nope');
  assert.equal(p.narration, undefined);
  assert.match(p.why, /not usable/);
});
