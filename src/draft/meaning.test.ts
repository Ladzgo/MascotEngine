import {test} from 'node:test';
import assert from 'node:assert/strict';
import {muteJudge, oneSentence, parseMute, parseSentence, scriptHash, sentenceBlock, sentenceCount} from './meaning.js';

test('sentenceBlock refuses only a failed verdict for the current script', () => {
  const lines = ['a', 'b'], hash = scriptHash(lines);
  assert.match(sentenceBlock({ok: false, hash, why: 'tangent'}, lines)!, /tangent/);
  assert.equal(sentenceBlock({ok: false, hash: 'old'}, lines), null);
  assert.equal(sentenceBlock({ok: true, hash}, lines), null);
  assert.equal(sentenceBlock(undefined, lines), null);
});

const mk = (t: string) => ({messages: {async create() { return {content: [{type: 'text', text: t}]}; }}});

test('sentenceCount ignores decimals and abbreviations', () => {
  assert.equal(sentenceCount('Rivets hold planes because the end is flattened.'), 1);
  assert.equal(sentenceCount('A 2.5 mm rivet in the U.S. Navy holds.'), 1);
  assert.equal(sentenceCount('Rivets hold. Nails do not.'), 2);
  assert.equal(sentenceCount(''), 0);
});

test('parseSentence passes only one sentence that answers the hook', () => {
  const ok = parseSentence({summary: 'Planes use rivets because they never shake loose.', answers_hook: true, one_takeaway: true}, 'h');
  assert.ok(ok.ok);
  assert.match(parseSentence({summary: '', answers_hook: true, one_takeaway: true}, 'h').why, /no single takeaway/);
  assert.match(parseSentence({summary: 'Rivets hold. Nails slip.', answers_hook: true, one_takeaway: true}, 'h').why, /more than one sentence/);
  assert.match(parseSentence({summary: 'Rivets exist.', answers_hook: false, one_takeaway: true}, 'h').why, /hook/);
  assert.equal(parseSentence({summary: 'Rivets exist.', answers_hook: 'yes', one_takeaway: true}, 'h').ok, false); // only a real true counts
});

test('parseMute clamps the score and keeps valid line numbers', () => {
  const v = parseMute({score: 12, invisible: [2, 2, 0, 99, '3'], story: 's'}, 5);
  assert.equal(v.score, 10);
  assert.deepEqual(v.invisible, [2, 3]);
  assert.equal(parseMute({score: 6.4}, 3).ok, false);
  assert.equal(parseMute({score: 7}, 3).ok, true);
});

test('oneSentence / muteJudge parse model output, hash tracks the script', async () => {
  const v = await oneSentence(mk('{"hook_question":"Why round?","summary":"Round windows spread stress so the cabin does not crack.","answers_hook":true,"one_takeaway":true}'), ['Why are plane windows round?', 'x']);
  assert.ok(v.ok && v.hash === scriptHash(['Why are plane windows round?', 'x']));
  assert.notEqual(scriptHash(['a']), scriptHash(['b']));
  const m = await muteJudge(mk('```json\n{"story":"a nail falls out","score":4,"invisible":[1]}\n```'), ['shot'], ['line']);
  assert.deepEqual([m.score, m.ok, m.invisible], [4, false, [1]]);
});

test('muteJudge: median of 3 runs on one model; a failed call is retried, never skipped', async () => {
  const replies = ['err', '{"score":8,"invisible":[]}', '{"score":3,"invisible":[2]}', '{"score":7,"invisible":[1]}'], models: string[] = [];
  const client = {messages: {create: async (a: any) => { models.push(a.model); const r = replies.shift()!; if (r === 'err') throw new Error('Groq HTTP 429'); return {content: [{type: 'text', text: r}]}; }}};
  const m = await muteJudge(client, ['s'], ['a', 'b'], {model: 'openai/gpt-oss-120b', waitMs: 1});
  assert.deepEqual([m.score, m.scores, m.invisible, m.model], [7, [8, 3, 7], [1], 'openai/gpt-oss-120b']);
  assert.deepEqual(new Set(models), new Set(['openai/gpt-oss-120b']));
});

test('muteJudge: a spent daily quota restarts all runs on the fallback judge, no waiting', async () => {
  let groq = 0;
  const quota = {messages: {create: async () => { if (++groq > 1) throw new Error('Groq free quota reached for every model, try later'); return {content: [{type: 'text', text: '{"score":9}'}]}; }}};
  const local = mk('{"score":5,"invisible":[2]}');
  const m = await muteJudge(quota, ['s'], ['a', 'b'], {model: 'openai/gpt-oss-120b', waitMs: 60000, fallback: {client: local, model: 'ollama:qwen2.5:7b'}});
  assert.deepEqual([m.score, m.scores, m.model, groq], [5, [5, 5, 5], 'ollama:qwen2.5:7b', 2]);
  await assert.rejects(muteJudge(quota, ['s'], ['a'], {waitMs: 60000}), /quota reached/);
});
