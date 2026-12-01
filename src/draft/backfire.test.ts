import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assemble, backfireErrors, toFiles, fromFiles} from './backfire.js';
import {stickerAt, stickerSfx} from '../fx/sticker.js';

const L = (say: string) => ({say, see: 'hero in the kitchen, spiral eyes', key: '', sticker: ''});
const pair = (i: number) => ({attempt: [L(`So you try fix number ${i} right now.`)], effect: [L(`Now it backfires again, and it is worse than before, ${'much '.repeat(i % 3)}worse.`)]});
const draft = (n: number, hook = "You're drunk. Your job interview is in six hours.") => ({title: 'Sober by eight', hook: [L(hook)], pairs: Array.from({length: n}, (_, i) => pair(i + 1)),
  fakeWin: [L('It works, you are finally sober and ready.')], reversal: [L('Then the volcano erupts under your sun lounger.'), L('You are drunk again on an island.')],
  twist: [L('Your boss sees the party on the video call.'), L('He wants to come, and you get the job.')], callback: [L('Six hours later, you are still drunk, but hired.')]});

test('backfire: assemble keeps the chain order and roles', () => {
  const b = assemble(draft(7));
  assert.equal(b.lines[0].role, 'hook');
  assert.deepEqual(b.lines.slice(1, 3).map(l => l.role), ['attempt 1', 'effect 1']);
  assert.equal(b.lines.at(-1)!.role, 'callback');
});

test('backfireErrors: pair count, deadline, words, clean language, see, attempts are "you"', () => {
  const ok = assemble(draft(8));
  assert.deepEqual(backfireErrors(ok), []);
  const bad = assemble(draft(4, "You're tired."));
  bad.lines[2].say = 'Now you are in deep shit.';
  bad.lines[3].see = '';
  bad.lines[1].say = 'Water is drunk quickly.';
  const e = backfireErrors(bad).join('\n');
  assert.match(e, /4 attempt\/side-effect pairs/);
  assert.match(e, /hard deadline/);
  assert.match(e, /"shit" - keep it clean/);
  assert.match(e, /line 4: "see" is missing/);
  assert.match(e, /line 2: an attempt is something YOU do/);
  assert.match(e, /words; write 170 to 250/);
  // the engine gates: line 1 <= hookMaxWords (9), <= 250 words (60 s at 250 wpm)
  assert.match(backfireErrors(assemble(draft(8, "You're drunk, and in six hours you have a job interview."))).join(), /line 1 has 11 words; the first line of the hook is at most 9/);
});

test('backfire toFiles: 3d, pop captions, 250 wpm, key noun as emphasis, sticker; fromFiles round-trips', () => {
  const b = assemble({...draft(6), hook: [{say: "You're drunk, and in six hours you have a job interview.", see: 'phone lock screen 2:00', key: 'interview', sticker: 'gulp!'}]});
  const {ep, lines} = toFiles('cg-x', b);
  assert.equal(ep.style?.captions, 'pop'); assert.equal(ep.style?.wpm, 250); assert.equal(ep.style?.shape, 'backfire_chain');
  assert.deepEqual(ep.scenes[0].emphasis, ['interview']);
  assert.deepEqual(ep.scenes[0].sticker, {text: 'GULP!'});
  assert.equal(lines.lines[0].see, 'phone lock screen 2:00');
  assert.deepEqual(fromFiles(ep, lines).lines.map(l => l.say), b.lines.map(l => l.say));
});

test('stickers: sound per word, timing on the spoken word', () => {
  assert.equal(stickerSfx('GULP!'), 'pop'); assert.equal(stickerSfx('TSSS!'), 'hiss'); assert.equal(stickerSfx('WHEEE!'), 'whoosh'); assert.equal(stickerSfx('BOOM!'), 'thud'); assert.equal(stickerSfx('Z'), null);
  const w = [{w: 'You', start: 0.1}, {w: 'gulp,', start: 0.4}];
  assert.equal(stickerAt(w, 'Gulp', 0.05), 0.4);
  assert.equal(stickerAt(w, undefined, 0.05), 0.05);
  assert.equal(stickerAt(w, 'missing', 0.05), 0.05);
});
