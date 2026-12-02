import test from 'node:test';
import assert from 'node:assert/strict';
import {SHAPES} from './story.js';
import {SLOTS, shapeErrors} from './shape.js';

test('shapeErrors: line count, long lines, unsourced numbers and full names', () => {
  const ok = Array.from({length: 12}, (_, i) => `So you add part number ${i % 5 + 1} to the frame.`);
  assert.deepEqual(shapeErrors(ok, []), []);
  const errs = shapeErrors([...ok.slice(0, 10), 'Windows crack after 3000 flights.', 'John Smith fixed it.', 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen'], []);
  assert.ok(errs.some(e => /3000/.test(e)) && errs.some(e => /names a person/.test(e)) && errs.some(e => /4 to 14/.test(e)));
  const halves = shapeErrors([...ok.slice(0, 10), 'In winter, you might find', 'a toy mouse under the couch.'], []);
  assert.equal(halves.filter(e => /not a whole sentence/.test(e)).length, 2);
});
test('every shape can reach the 12-line minimum with its slots filled', () => {
  const q = SLOTS.question_bust.assemble({question: 'Why do cats push cups?', doubt: 'Is it clumsiness?', answer: 'It is hunting practice.', facts: Array.from({length: 5}, (_, i) => ({line: `Fact ${i}.`, detail: `Detail ${i}.`})), closer: 'The cup falls.'});
  assert.ok(q.length >= 12, `${q.length}`);
  const z = SLOTS.quiz_reveal.assemble({challenge: 'Can you guess what weighs more than a car?', clues: ['Clue one: it lives in the sea.', 'Clue two: it eats shrimp.', 'Clue three: its heart is sofa-sized.'], reveal: "a blue whale's tongue.", why: Array.from({length: 5}, (_, i) => `Reason ${i}.`), closer: 'How many clues did you need?'});
  assert.ok(z.length >= 12 && z[4] === 'Got it?' && z[5] === "It is a blue whale's tongue.", JSON.stringify(z));
});
test('every shape has slots; the fix chain assembles But/So in order', () => {
  for (const s of SHAPES) assert.ok(SLOTS[s.id], s.id);
  const lines = SLOTS.fix_chain.assemble({start: 'If you nail two sheets, you join them.', show: 'The nail holds.', steps: [{problem: 'Nails slide out.', see: 'The sheets rattle.', fix: 'you add a nut.', name: ''}], closer: 'Planes use it.'});
  assert.deepEqual(lines.filter(Boolean), ['If you nail two sheets, you join them.', 'The nail holds.', 'But nails slide out.', 'The sheets rattle.', 'So you add a nut.', 'Planes use it.']);
});
