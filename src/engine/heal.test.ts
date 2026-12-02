import {test} from 'node:test';
import assert from 'node:assert/strict';
import {failReason, healFor, makeMessage, SOFT_STAGES} from './heal.js';

test('heal: a failed PC render renders on this Mac', () => {
  const h = healFor('blender', 'remote: rendering on pc (job 1)\nError: remote Blender failed (1): out of memory', 'x')!;
  assert.deepEqual(h.env, {BLENDER_REMOTE: ''});
  assert.ok(healFor('make', 'scp result failed: x', 'x')?.env);
});

test('heal: a plan that fails the lint gate is planned again (blender: --replan, make: plan-only first)', () => {
  assert.deepEqual(healFor('blender', 'Error: kept plan fails the lint gate (re-plan with --replan, or --force): a', 'x')?.args, ['--replan']);
  assert.deepEqual(healFor('make', 'Error: 3D plan failed the lint gate after 3 answers', 'ep')?.pre, ['blender', 'ep', '--plan-only']);
});

test('heal: a local Blender crash is tried once more', () => {
  const h = healFor('blender', 'Error: Blender failed (139): segfault', 'x')!;
  assert.ok(h && !h.args && !h.env && !h.pre);
});

test('heal: a 3d final refused by the visuals gate re-renders the clips first (replan only for blank / frozen / plan problems)', () => {
  const missing = 'render --final refused: visuals gate failed (build/gates.json):\n  - beat 3: clip missing\n  - beat 4: clip 1.2 s does not cover the beat 2.0 s\nFix the clips or pass --force.';
  assert.deepEqual(healFor('final', missing, 'ep', true)?.pre, ['blender', 'ep']);
  const flat = 'render --final refused: visuals gate failed (build/gates.json):\n  - beat 3: blank/flat picture in 80 % of frames\nFix the clips or pass --force.';
  assert.deepEqual(healFor('final', flat, 'ep', true)?.pre, ['blender', 'ep', '--replan']);
  assert.equal(healFor('final', flat, 'ep', false), null, 'stock / commentary: no auto re-render, the message names the beats');
});

test('heal: a render crash renders again without the chunk cache; a refusal is not a crash', () => {
  assert.deepEqual(healFor('preview', 'Error: Compositor failed to render frame 12', 'x')?.env, {RENDER_CACHE: '0'});
  assert.equal(healFor('final', 'render --final refused: one-sentence check failed', 'x'), null);
  assert.equal(healFor('voice', 'Error: something', 'x'), null);
});

test('heal: qa and shorts are soft (the video is finished)', () => {
  assert.ok(SOFT_STAGES.has('qa') && SOFT_STAGES.has('shorts') && !SOFT_STAGES.has('final'));
});

test('failReason: refusal with its problems, else the Error line, else the last real line', () => {
  assert.equal(failReason(['11 clips -> x', 'render --final refused: visuals gate failed (build/gates.json):', '  - beat 3: clip missing', 'Fix the clips or pass --force.', 'render 20%'], 1),
    'render --final refused: visuals gate failed (build/gates.json); beat 3: clip missing');
  assert.equal(failReason(['planning', 'Error: 3D plan failed', '    at foo (x.ts:1)', 'Node.js v26.12.1'], 1), '3D plan failed');
  assert.equal(failReason(['a', 'last words', 'Node.js v26'], 1), 'last words');
  assert.equal(failReason([], 3), 'exit 3');
});

test('makeMessage: storyboard stop = wait for approval; other gates list their problems', () => {
  assert.match(makeMessage('Error: [make] storyboard gate failed (build/gates.json); fix it\n  - beat 1: not reviewed')!, /approve the stills/);
  assert.equal(makeMessage('Error: [make] voice gate failed (x)\n  - voice is 70 s, must be 20-60 s'), 'voice gate failed: voice is 70 s, must be 20-60 s. Fix that and press Make video again (it resumes at voice).');
  assert.equal(makeMessage('Error: other'), null);
});

test('healFor: commentary footage reuse re-cuts the clips once', () => {
  const h = healFor('final', 'render --final refused: visuals gate failed (build/gates.json):\n  - beat 8: cut at 46.3 s reuses source footage of beat 1 (46.4 s)', 'cm-x');
  assert.deepEqual(h?.pre, ['clips', 'cm-x']);
  assert.equal(healFor('final', 'render --final refused: visuals gate failed (build/gates.json):\n  - beat 3: licence not CC BY', 'cm-x'), null);
});
