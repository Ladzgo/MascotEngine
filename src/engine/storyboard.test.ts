import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {approveBeat, boardFile, listStoryboard, mergeBoard, rejectBeat, storyboardCheck} from './storyboard.js';

test('mergeBoard: a verdict survives only an identical still', () => {
  const prev = {beats: [{beat: 1, still: 'a.png', hash: 'h1', approved: true, note: ''}, {beat: 2, still: 'b.png', hash: 'h2', approved: false, note: 'wrong set'}]};
  const b = mergeBoard(prev, [{beat: 1, still: 'a.png', hash: 'h1'}, {beat: 2, still: 'b.png', hash: 'NEW'}, {beat: 3, still: null}]);
  assert.deepEqual(b.beats.map(c => [c.approved, c.note]), [[true, ''], [null, ''], [null, '']]);
});

test('storyboard gate: ok only when every beat is approved; reject needs a note', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'));
  fs.mkdirSync(path.join(d, 'build', 'storyboard'), {recursive: true});
  fs.writeFileSync(path.join(d, 'build', 'decisions.json'), JSON.stringify({scenes: [{durSec: 1}, {durSec: 2}]}));
  assert.match(storyboardCheck(d).problems.join(), /storyboard.json missing/);
  fs.writeFileSync(path.join(d, 'build', 'storyboard', 'beat-01.png'), 'x');
  fs.writeFileSync(boardFile(d), JSON.stringify(mergeBoard(null, [{beat: 1, still: 'build/storyboard/beat-01.png', hash: 'h'}, {beat: 2, still: null}])));
  assert.deepEqual(storyboardCheck(d).problems, ['beat 1: not reviewed (approve or reject it)', 'beat 2: not reviewed (approve or reject it)']);
  assert.throws(() => rejectBeat(d, 2, ' '), /needs a note/);
  rejectBeat(d, 2, 'hero missing');
  approveBeat(d, 1);
  assert.deepEqual(storyboardCheck(d).problems, ['beat 2: rejected: hero missing (fix the plan/clip, run the storyboard stage again)']);
  approveBeat(d, 'all');
  assert.deepEqual(storyboardCheck(d).problems, []);
  assert.ok(storyboardCheck(d).inputs.includes(path.join(d, 'build/storyboard/beat-01.png')));
  assert.equal(listStoryboard(d)!.beats.every(c => c.approved === true && c.note === ''), true);
  fs.rmSync(path.join(d, 'build', 'storyboard', 'beat-01.png'));
  assert.match(storyboardCheck(d).problems.join(), /beat 1: still .* missing/);
  fs.rmSync(d, {recursive: true, force: true});
});
