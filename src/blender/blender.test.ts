import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Spec, MATERIALS, framingRepeats} from './spec.js';
import {compilePlan, Plan} from './plan.js';
import {episodeBeats, planSpec, writeStock} from './index.js';

const root = new URL('../../', import.meta.url).pathname;
const beats = [{start: 0, end: 3, text: 'Two sheets nailed together.'}, {start: 3, end: 5, text: 'The nail slides out.'}, {start: 5, end: 8, text: 'Inside, it only holds by friction.'}];

test('blender: the hand-written demo specs validate against the zod mirror of build.py', () => {
  for (const f of fs.readdirSync(`${root}scripts/blender/demos`).filter(f => f.endsWith('.json'))) {
    const raw = JSON.parse(fs.readFileSync(`${root}scripts/blender/demos/${f}`, 'utf8'));
    const r = Spec.safeParse(raw);
    assert.ok(r.success, `${f}: ${r.success ? '' : r.error.message}`);
    // a kept spec is re-written through Spec.parse (re-timing): no field build.py reads may be stripped
    assert.deepEqual(r.data, raw, `${f}: Spec.parse dropped or changed fields`);
  }
});

test('blender: spec rejects unknown ids, parts and reversed beats', () => {
  const base = {objects: [{id: 'a', part: 'box'}], beats: [{start: 0, end: 1, shot: {target: [0, 0, 0], dist: 3}}]};
  assert.ok(Spec.safeParse(base).success);
  assert.ok(!Spec.safeParse({...base, objects: [{id: 'a', part: 'teapot'}]}).success);
  assert.ok(!Spec.safeParse({...base, beats: [{...base.beats[0], actions: [{id: 'b', do: 'show'}]}]}).success);
  assert.ok(!Spec.safeParse({...base, beats: [{start: 2, end: 1, shot: {target: [0, 0, 0], dist: 3}}]}).success);
});

test('blender: compilePlan lays props out, frames the focus prop, keys actions and the section cut, timing follows the beats', () => {
  const plan = Plan.parse({world: 'clouds', props: [{id: 'sheet', kind: 'sheet'}, {id: 'nail', kind: 'nail'}],
    beats: [{i: 1, focus: 'nail', shot: 'medium', action: 'drop'}, {i: 2, focus: 'nail', shot: 'close', action: 'slide_out'}, {i: 3, focus: 'ghost', shot: 'section', action: 'none'}]});
  const s = compilePlan(plan, beats, MATERIALS);
  assert.equal(s.beats.length, 3);
  assert.deepEqual(s.beats.map(b => [b.start, b.end]), [[0, 3], [3, 5], [5, 8]]);
  const nail = s.objects.find(o => o.id === 'nail')!;
  assert.equal(nail.hidden, true); // drops in
  assert.ok(nail.loc![2] > 0); // starts above its spot
  assert.ok(s.beats[0].actions!.some(a => a.id === 'nail' && a.do === 'move'));
  assert.ok(s.beats[1].actions!.some(a => a.do === 'move' && a.by));
  assert.equal(s.beats[2].shot.target[0], s.objects.find(o => o.id === 'sheet')!.loc![0]); // unknown focus -> first prop
  assert.ok(s.section && s.beats[2].actions!.some(a => a.id === 'section'));
  assert.equal(s.world!.ground, 'clouds');
  assert.notEqual(s.beats[0].shot.target[0], s.beats[2].shot.target[0]);
});

test('blender: planSpec retries once with the validation error, then compiles', async () => {
  const prompts: string[] = [];
  const chat = async (o: {messages: {content: string}[]}) => { prompts.push(o.messages[0].content); return prompts.length === 1 ? '{"props": []}' : JSON.stringify({world: 'desk', props: [{id: 'phone', kind: 'device'}], beats: [{i: 1, focus: 'phone', shot: 'close', action: 'appear'}]}); };
  const {spec} = await planSpec(beats, {chat, assets: ['man'], cutSec: 0});
  assert.ok(spec.beats.every(b => b.move === 'glide')); // cutSec 0: one continuous camera
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /invalid/);
  assert.ok(spec.objects.some(o => o.part === 'desk'));
  assert.equal(spec.beats.length, 3); // missing plan beats reuse the last one
  await assert.rejects(planSpec(beats, {chat: async () => 'nope'}), /3D plan failed/);
});

test('blender: episode beats tile the voice track; stock.json keeps other scenes and drops credits for own renders', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-'));
  fs.writeFileSync(path.join(dir, 'episode.json'), JSON.stringify({scenes: [{narration: 'one two three'}, {narration: 'four five'}]}));
  const est = episodeBeats(dir);
  assert.equal(est[1].start, est[0].end);
  fs.mkdirSync(path.join(dir, 'build'));
  fs.writeFileSync(path.join(dir, 'build', 'timings.json'), JSON.stringify({total: 5, scenes: [{start: 0.4, end: 2}, {start: 2.3, end: 4.6}]}));
  assert.deepEqual(episodeBeats(dir).map(b => [b.start, b.end]), [[0, 2.3], [2.3, 5]]);
  fs.writeFileSync(path.join(dir, 'build', 'decisions.json'), JSON.stringify({scenes: [{startSec: 0, durSec: 2.5}, {startSec: 2.5, durSec: 3.1}]}));
  assert.deepEqual(episodeBeats(dir).map(b => [b.start, b.end]), [[0, 2.5], [2.5, 5.6]]); // the director timeline wins
  fs.writeFileSync(path.join(dir, 'stock.json'), JSON.stringify({items: [{scene: 0, query: 'x', file: 'stock-cache/a.jpg', provider: 'pexels', pageUrl: 'u', author: 'A', license: 'L', title: '', kind: 'photo'}, {scene: 1, query: 'y', file: 'stock-cache/b.jpg', provider: 'pexels', pageUrl: 'v', author: 'B', license: 'L', title: '', kind: 'photo'}]}));
  writeStock(dir, [{scene: 1, query: '3d', file: 'stock-cache/blender-x-02.mp4', provider: 'blender', pageUrl: '', author: 'own 3D render', license: 'own work', title: '', kind: 'video', score: 10}]);
  const st = JSON.parse(fs.readFileSync(path.join(dir, 'stock.json'), 'utf8'));
  assert.deepEqual(st.items.map((i: {provider: string}) => i.provider), ['pexels', 'blender']);
  assert.equal(st.credits.length, 1);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('blender: lines.json "see" reaches the beats', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-see-'));
  fs.writeFileSync(path.join(dir, 'episode.json'), JSON.stringify({scenes: [{narration: 'A nail.'}, {narration: 'It slides out.'}]}));
  fs.writeFileSync(path.join(dir, 'lines.json'), JSON.stringify({lines: [{n: 1, see: 'nail in two sheets'}, {n: 2}]}));
  const b = episodeBeats(dir);
  assert.equal(b[0].see, 'nail in two sheets');
  assert.equal(b[1].see, undefined);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('blender: framingRepeats flags consecutive look-alike shots; bl-rivet has none and round-trips', () => {
  const sh = (o: object) => ({start: 0, end: 1, shot: {target: [0, 0, 0] as [number, number, number], dist: 10, ...o}});
  assert.deepEqual(framingRepeats({beats: [sh({}), sh({dist: 12}), sh({dist: 40}), sh({dist: 15, preset: 'macro'}), sh({dist: 90, preset: 'macro'})]}), [2, 5]);
  const raw = JSON.parse(fs.readFileSync(`${root}episodes/bl-rivet/blender/spec.json`, 'utf8'));
  const r = Spec.safeParse(raw);
  assert.ok(r.success, r.success ? '' : r.error.message);
  assert.deepEqual(r.data, raw);
  assert.deepEqual(framingRepeats(r.data), []);
});
