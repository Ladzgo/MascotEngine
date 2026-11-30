import test from 'node:test';
import assert from 'node:assert/strict';
import {hookProblems, hookVariants, rankHooks} from './hookLab.js';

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
