import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isDuplicate, rankTopics, rankVideos} from './ytTopics.js';

const v = (id: string, title: string, views: number, subs: number) => ({id, title, channelId: 'c' + id, channel: 'ch', views, subs});

test('rankVideos: views per subscriber, why/how titles only, 100k floor, subs floor 1000', () => {
  const r = rankVideos([v('a', 'Why are train wheels cones?', 2_000_000, 10_000), v('b', 'How do locks work', 5_000_000, 5_000_000), v('c', 'Why tires have grooves', 500_000, 10),
    v('d', 'Cool truck', 9_000_000, 1000), v('e', 'Why small?', 50_000, 10), v('a', 'Why are train wheels cones?', 2_000_000, 10_000), v('f', 'Почему так? why', 900_000, 1000)]);
  assert.deepEqual(r.map(x => [x.id, x.ratio]), [['c', 500], ['a', 200], ['b', 1]]);
});

test('isDuplicate matches an existing episode by content words', () => {
  const eps = ['Why do train wheels look like tiny cones?', 'Why are manhole covers round?'];
  assert.ok(isDuplicate('Why are train wheels conical?', eps));
  assert.ok(isDuplicate('Why manhole covers are round', eps));
  assert.ok(!isDuplicate('Why do bridges have expansion joints?', eps));
});

test('rankTopics scores log ratio x renderability and drops duplicates', () => {
  const videos = rankVideos([v('a', 'Why bridges have gaps', 1_000_000, 1000), v('b', 'How a cooling tower works', 1_000_000, 100_000)]);
  const ideas = rankTopics([{question: 'Why do bridges have expansion joints?', object: 'Expansion joint', why: 'heat grows steel', videos: [0], renderable: 3},
    {question: 'How does a cooling tower work?', object: 'Cooling tower', why: 'air rises', videos: [1], renderable: 3},
    {question: 'Why do bridges need expansion joints?', object: 'Expansion joint', why: '', videos: [0], renderable: 2},
    {question: 'Why are manhole covers round?', object: 'Manhole cover', why: '', videos: [0], renderable: 3}], videos, ['Why are manhole covers round?'], '2026-11-30T00:00:00Z');
  assert.deepEqual(ideas.map(i => i.title), ['Why do bridges have expansion joints?', 'How does a cooling tower work?']);
  assert.ok(ideas[0].score! > ideas[1].score!);
  assert.match(ideas[0].whyInteresting, /1\.0M views on a 1,000-sub channel \(1000x\)/);
  assert.equal(ideas[0].difficulty, 1);
});
