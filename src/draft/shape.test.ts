import test from 'node:test';
import assert from 'node:assert/strict';
import {SHAPES} from './story.js';
import {SLOTS, shapeErrors} from './shape.js';

test('shapeErrors: line count, long lines, unsourced numbers and full names', () => {
  const ok = Array.from({length: 12}, (_, i) => `So you add part number ${i % 5 + 1} to the frame.`);
  assert.deepEqual(shapeErrors(ok, []), []);
  const errs = shapeErrors([...ok.slice(0, 10), 'Windows crack after 3000 flights.', 'John Smith fixed it.', 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen'], []);
  assert.ok(errs.some(e => /3000/.test(e)) && errs.some(e => /names a person/.test(e)) && errs.some(e => /4 to 14/.test(e)));
});
test('every shape has slots; the fix chain assembles But/So in order', () => {
  for (const s of SHAPES) assert.ok(SLOTS[s.id], s.id);
  const lines = SLOTS.fix_chain.assemble({start: 'If you nail two sheets, you join them.', show: 'The nail holds.', steps: [{problem: 'Nails slide out.', see: 'The sheets rattle.', fix: 'you add a nut.', name: ''}], closer: 'Planes use it.'});
  assert.deepEqual(lines.filter(Boolean), ['If you nail two sheets, you join them.', 'The nail holds.', 'But nails slide out.', 'The sheets rattle.', 'So you add a nut.', 'Planes use it.']);
});
