import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localErrors, parseJudge, parseLines, toFiles, type Draft3d} from './script3d.js';
import type {Fact} from './facts.js';

const facts: Fact[] = [{text: 'The Comet was tested over 16,000 pressurisation cycles.', numbers: [16000], source: 'https://en.wikipedia.org/wiki/De_Havilland_Comet', title: 'De Havilland Comet'}];
const say = (s: string, fact = '-') => ({say: s, see: 'panel flexes in and out, a crack grows', fact});
const ok = [say('Why do airplane windows have round corners?'), ...Array.from({length: 9}, (_, i) => say(`Step number line here ${'abcdefghi'[i]} happens and then it goes on.`)), say('It survived 16,000 cycles in the tank.', 'F1')];

test('parseLines strips a "see:" prefix and defaults the fact', () => {
  assert.deepEqual(parseLines({lines: [{say: ' Hi  there ', see: 'see: see: a crack', fact: ''}, {say: ''}]}), [{say: 'Hi there', see: 'a crack', fact: '-'}]);
});

test('localErrors: clean script passes; numbers must be in the cited fact', () => {
  assert.deepEqual(localErrors(ok, facts), []);
  const bad = [...ok.slice(0, -1), say('It survived 20,000 cycles in the tank.', 'F1'), say('More.', 'F9')];
  const e = localErrors(bad, facts).join('\n');
  assert.match(e, /20000, not in its cited fact/);
  assert.match(e, /cites F9/);
  assert.match(localErrors([say('Not a question.'), ...ok.slice(1)], facts).join(), /line 1 must be the question/);
  assert.match(localErrors(ok.slice(0, 5), facts).join(), /5 lines/);
  assert.match(localErrors(ok.slice(0, 5), facts).join(), /words in total/);
  assert.match(localErrors([...ok.slice(0, -1), {...ok[1], see: 'a label appears showing 800 tons'}], facts).join(), /on-screen text/);
});

test('parseJudge keeps real line numbers with a false flag, one per line', () => {
  const r = parseJudge({lines: [{n: 1, true: true, follows: true, visible: true}, {n: 2, follows: false, why: 'jump'}, {n: 2, visible: false}, {n: 3, visible: false}, {n: 99, true: false}]}, 3);
  assert.deepEqual(r, [{n: 2, why: 'does not follow from the line before (jump)'}, {n: 3, why: '"see" is not a visible physical action'}]);
});

test('toFiles writes the bl-window format with sources from cited facts', () => {
  const d: Draft3d = {plan: {question: 'Q?', answer: 'A.', title: 'T'}, facts, steps: ['s'], lines: ok, sentence: {ok: true, summary: '', hookQuestion: '', answersHook: true, oneTakeaway: true, why: '', hash: 'h'}, issues: [], rounds: 1};
  const {ep, lines} = toFiles('s3-x', d, 'm');
  assert.equal(ep.style?.format, '3d');
  assert.deepEqual(ep.sources, [facts[0].source]);
  assert.equal(ep.scenes.length, ok.length);
  assert.match(lines.lines.at(-1)!.source, /^https:\/\/en\.wikipedia\.org\/wiki\/De_Havilland_Comet \(/);
  assert.equal(lines.lines[0].source, '-');
});
