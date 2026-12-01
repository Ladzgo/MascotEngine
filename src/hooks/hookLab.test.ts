import test from 'node:test';
import assert from 'node:assert/strict';
import {hookProblems, hookVariants, rankHooks, topHookFormulas, workedHint} from './hookLab.js';

test('topHookFormulas: mean retention after the hook per formula, top 3, unknown skipped; hint reaches the prompt', async () => {
  const top = topHookFormulas([{formula: 'callout', retentionAfterHook: 80}, {formula: 'callout', retentionAfterHook: 70}, {formula: 'question', retentionAfterHook: 60},
    {formula: 'list_tease', retentionAfterHook: 90}, {formula: 'contrast', retentionAfterHook: 50}, {retentionAfterHook: 99}]);
  assert.deepEqual(top, [{formula: 'list_tease', retention: 90, videos: 1}, {formula: 'callout', retention: 75, videos: 2}, {formula: 'question', retention: 60, videos: 1}]);
  assert.equal(workedHint([]), '');
  let sys = '';
  await hookVariants({title: 't', lines: ['a'], worked: top}, async o => { sys = o.system; return '{"hooks":[]}'; });
  assert.match(sys, /What worked on this channel.*list_tease 90% \(1 video\), callout 75% \(2 videos\)/);
});

test('hookProblems: word limit and slow intro, same as the script gate', () => {
  assert.deepEqual(hookProblems('Your plane window could kill you.'), []);
  assert.deepEqual(hookProblems('Did you know windows are round?'), ['slow intro']);
  assert.match(hookProblems('This is a very long opening line that just keeps on going')[0], /12 words/);
});

test('rankHooks: dedupes, drops empty, best first; hookVariants survives junk', async () => {
  const r = rankHooks([{line: 'Did you know windows are round and also very old?'}, {line: 'Square windows tore planes apart.'}, {line: 'square windows tore planes apart.'}, {line: ''}]);
  assert.equal(r.length, 2);
  assert.equal(r[0].line, 'Square windows tore planes apart.');
  assert.deepEqual(await hookVariants({title: 't', lines: ['a']}, async () => 'nope'), []);
});
