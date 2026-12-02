import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Spec, MATERIALS, MIN_CLOSE_COVER, STAGE_PRESETS, cameraGrammar, cameraPose, focusAt, focusErrors, framingRepeats, project, screenCover} from './spec.js';
import {CHART_BARS, compilePlan, engineGeo, EXAMPLE_COMEDY, GOOD_BEAT, HERO_FILL, LOOK, lintPlan, MAT_VARIANTS, matVariant, Plan, planPrompt, PROPS, rayHitsBox, repairPlan, verbAction, worldFor, WORLD_MATS} from './plan.js';
import {catalog} from './assets.js';
import {migratePlan} from './migrate.js';
import {episodeBeats, planEnv, planSpec, writeStock} from './index.js';

const root = new URL('../../', import.meta.url).pathname;
const beats = [{start: 0, end: 3, text: 'Two sheets nailed together.'}, {start: 3, end: 5, text: 'The nail slides out.'}, {start: 5, end: 8, text: 'Inside, it only holds by friction.'}];

test('blender: the hand-written demo specs validate against the zod mirror of build.py', () => {
  const files = [...fs.readdirSync(`${root}scripts/blender/demos`).filter(f => f.endsWith('.json')).map(f => `scripts/blender/demos/${f}`),
    'episodes/bl-window/blender/spec.json', 'episodes/bl-rivet/blender/spec.json']; // hand-tuned episode specs (rivets, windows, hands)
  for (const f of files) {
    const raw = JSON.parse(fs.readFileSync(`${root}${f}`, 'utf8'));
    const r = Spec.safeParse(raw);
    assert.ok(r.success, `${f}: ${r.success ? '' : r.error.message}`);
    // a kept spec is re-written through Spec.parse (re-timing): no field build.py reads may be stripped
    assert.deepEqual(r.data, raw, `${f}: Spec.parse dropped or changed fields`);
  }
});

test('blender: loosen curve (scripts/blender/motion.py self-check: stick-slip creep, growing buzz, ends at rest)', async () => {
  const {execFileSync} = await import('node:child_process');
  assert.match(execFileSync('python3', ['-I', `${root}scripts/blender/motion.py`], {encoding: 'utf8'}), /motion ok/);
});

test('blender: spec rejects unknown ids, parts and reversed beats', () => {
  const base = {objects: [{id: 'a', part: 'box'}], beats: [{start: 0, end: 1, shot: {target: [0, 0, 0], dist: 3}}]};
  assert.ok(Spec.safeParse(base).success);
  assert.ok(!Spec.safeParse({...base, objects: [{id: 'a', part: 'teapot'}]}).success);
  assert.ok(!Spec.safeParse({...base, beats: [{...base.beats[0], actions: [{id: 'b', do: 'show'}]}]}).success);
  assert.ok(!Spec.safeParse({...base, beats: [{start: 2, end: 1, shot: {target: [0, 0, 0], dist: 3}}]}).success);
});

test('blender: compilePlan puts every set on its own stage, frames the focus, keys actions/effects/section, no framing repeats', () => {
  const plan = Plan.parse({sets: [{id: 'bench', stage: 'workshop'}, {id: 'flight', stage: 'sky'}],
    props: [{id: 'sheet', kind: 'sheet', set: 'bench'}, {id: 'nail', kind: 'nail', set: 'bench', place: 'in:sheet'}, {id: 'hammer', kind: 'hammer', set: 'bench'},
      {id: 'jet', kind: 'airplane', set: 'flight'}],
    beats: [{i: 1, focus: 'nail', shot: 'close', action: 'drop'}, {i: 2, focus: 'hammer', target: 'nail', shot: 'close', action: 'hit', actor: 'hand'},
      {i: 3, focus: 'ghost', shot: 'section', action: 'crack'}, {i: 4, focus: 'jet', shot: 'wide', action: 'shake'}]});
  const s = compilePlan(plan, [...beats, {start: 8, end: 10, text: 'Planes too.'}], MATERIALS);
  assert.deepEqual(s.beats.map(b => [b.start, b.end]), [[0, 3], [3, 5], [5, 8], [8, 10]]);
  const stage = s.objects.find(o => o.part === 'stage')!;
  assert.equal(stage.preset, 'workshop'); // the bench set stands on a workbench, the sky set has no floor
  assert.equal(s.objects.filter(o => o.part === 'stage').length, 1);
  assert.equal(s.world!.ground, 'clouds');
  const nail = s.objects.find(o => o.id === 'nail')!, sheet = s.objects.find(o => o.id === 'sheet')!;
  assert.equal(nail.hidden, true); // drops in
  assert.ok(nail.loc![2] > sheet.loc![2]); // starts above its spot
  assert.ok(s.beats[0].actions!.some(a => a.id === 'nail' && a.do === 'move' && a.to));
  assert.ok(s.objects.some(o => o.part === 'hand' && o.holds === 'hammer')); // the hit has an agent
  assert.ok(s.beats[1].actions!.filter(a => a.id === 'hammer' && a.do === 'rotate').length >= 2);
  assert.ok(s.objects.some(o => o.part === 'crack' && o.hidden) && s.beats[2].actions!.some(a => a.do === 'grow'));
  assert.ok(s.section && s.beats[2].actions!.some(a => a.id === 'section'));
  assert.ok(s.objects.some(o => o.part === 'shakelines') && s.beats[3].shot.shake);
  const jet = s.objects.find(o => o.id === 'jet')!;
  assert.ok(Math.abs(jet.loc![1] - sheet.loc![1]) > 100); // sets are islands far apart
  assert.deepEqual(framingRepeats(s), []);
  // a plan that repeats one framing gets fixed, not rejected
  const same = compilePlan(Plan.parse({sets: [{id: 'a', stage: 'studio'}], props: [{id: 'box', kind: 'box', set: 'a'}],
    beats: [1, 2, 3].map(i => ({i, focus: 'box', shot: 'medium', action: 'none'}))}), beats, MATERIALS);
  assert.deepEqual(framingRepeats(same), []);
});

test('blender: variety rule - no shot preset twice in a row, one light for the whole video, lint flags repeated shots', () => {
  const plan = Plan.parse({sets: [{id: 'a', stage: 'studio'}, {id: 'b', stage: 'street'}], props: [{id: 'box', kind: 'box', set: 'a'}, {id: 'pipe', kind: 'pipe', set: 'b'}],
    beats: [...[1, 2, 3, 4].map(i => ({i, focus: 'box', shot: 'close', action: 'none'})), {i: 5, focus: 'pipe', shot: 'section', action: 'none'}, {i: 6, focus: 'pipe', shot: 'section', action: 'none'}]});
  const lint = lintPlan(plan);
  assert.ok(lint.some(e => /line 2: shot close repeats/.test(e)) && !lint.some(e => /line 6: shot/.test(e))); // two cutaways in a row are fine
  assert.ok(!lint.some(e => /third line in a row/.test(e))); // realistic plans stay in one world (comedy keeps the rule)
  assert.ok(lint.some(e => /no "world"/.test(e)));
  const s = compilePlan(plan, [0, 1, 2, 3, 4, 5].map(k => ({start: k * 2, end: k * 2 + 2, text: `line ${k + 1}`})), MATERIALS);
  for (let k = 1; k < s.beats.length; k++) {
    const [a, b] = [s.beats[k - 1], s.beats[k]];
    if (b.shot.preset !== 'section') assert.notEqual(b.shot.preset ?? `free${k}`, a.shot.preset, `beat ${k + 1} repeats the shot`);
    assert.deepEqual(b.light, a.light, `beat ${k + 1} changes the light mood`);
  }
  assert.deepEqual(s.beats.slice(0, 4).map(b => b.shot.preset), ['close', 'macro', 'close', 'macro']);
  assert.deepEqual(framingRepeats(s), []);
});

test('blender: MUST SHOW lint knows the kit-depth props (A4.19) by their everyday words', () => {
  const ws = (world: string, stage: string, kinds: string[], see: string[]) => lintPlan(Plan.parse({world, sets: [{id: 's', stage}],
    props: kinds.map(kind => ({id: kind, kind, set: 's'})), beats: see.map((_, k) => ({i: k + 1, focus: kinds[k], shot: k % 2 ? 'close' : 'medium', action: 'none', camera: 'orbit'}))}), see.map(s => ({see: s})));
  assert.deepEqual(ws('workshop', 'workshop', ['hand_drill', 'vice', 'saw'], ['he cranks the old drill', 'the part sits in a clamp', 'sawdust flies']), []);
  assert.deepEqual(ws('bunker', 'cave', ['jerrycan', 'generator', 'ammo_box'], ['fuel cans line the wall', 'the diesel generator hums', 'a stack of ammo']), []);
  assert.ok(ws('street', 'street', ['barrel', 'tyre'], ['a street light flickers', 'a tire rolls'])[0]?.includes('MUST SHOW names lamp_post'));
});

test('blender: the world comes from the script words first (bunker in a mountain = bunker), the planner gets it fixed, the lint enforces it', () => {
  const bunker = [{text: 'First, you dig deep inside a mountain.', see: 'A tunnel portal at the mountain foot'}, {text: 'Bolt your buildings to the cave floor.'}, {text: 'That is Cheyenne Mountain, the bunker.'}];
  assert.deepEqual(worldFor(bunker), {world: 'bunker', strong: true});
  assert.equal(worldFor([{text: 'A wildfire is coming to this log cabin.', see: 'old log cabin in a pine forest'}, {text: 'the fire shelter'}])?.world, 'mountain');
  assert.equal(worldFor([{text: 'Why does every airplane window have rounded corners?'}, {text: 'the cabin is pumped full of air'}])?.world, 'hangar');
  assert.equal(worldFor([{text: 'Why are manhole covers round?'}])?.world, 'street');
  assert.equal(worldFor([{text: 'Why was medieval bread so hard?'}])?.world, 'medieval_kitchen');
  assert.equal(worldFor([{text: 'It just works.'}]), undefined);
  const plan = (world: string, stage: string) => Plan.parse({world, sets: [{id: 's', stage}], props: [{id: 'd', kind: 'door', set: 's'}],
    beats: bunker.map((_, k) => ({i: k + 1, focus: 'd', shot: ['wide', 'close', 'low'][k], action: 'none'}))});
  assert.ok(lintPlan(plan('mountain', 'mountain'), bunker).some(e => /world mountain contradicts the script: .*"world": "bunker"/.test(e)));
  assert.ok(!lintPlan(plan('bunker', 'cave'), bunker).some(e => /contradicts/.test(e)));
  const p = planPrompt(MATERIALS, [], undefined, 'bunker');
  assert.ok(p.includes('FIXED by the script: put "world": "bunker"') && !p.includes('- mountain (stage'));
  // the good-beat checklist reaches the planner and docs/BLENDER.md lists the same number of points
  assert.ok(GOOD_BEAT.every(g => p.includes(g)));
  const doc = fs.readFileSync(`${root}docs/BLENDER.md`, 'utf8').split('## What makes a good 3D beat')[1].split('\n## ')[0];
  assert.equal((doc.match(/^\d+\. \*\*/gm) ?? []).length, GOOD_BEAT.length);
});

test('blender: repairPlan self-heals a missing MUST SHOW prop and a primitives-only shot (s3-parfume)', () => {
  const lines = [{text: 'Scent fades like a clock ticks.', see: 'a pocket watch ticking'}, {text: 'Layers sit on top.', see: 'three layers'}];
  const raw = Plan.parse({world: 'studio', sets: [{id: 's', stage: 'studio'}],
    props: [{id: 'bottle', kind: 'device', set: 's'}, {id: 'a', kind: 'sphere', set: 's'}, {id: 'b', kind: 'box', set: 's'}],
    beats: [{i: 1, focus: 'a', shot: 'close', action: 'none'}, {i: 2, focus: 'b', shot: 'medium', action: 'none', also: [{id: 'a', action: 'none'}]}]});
  assert.ok(lintPlan(raw, lines).some(e => /MUST SHOW names pocket_watch/.test(e)) && lintPlan(raw, lines).some(e => /line 2: only primitive/.test(e)));
  const fixed = repairPlan(raw, lines);
  assert.equal(fixed.props.find(p => p.id === fixed.beats[0].focus)?.kind, 'pocket_watch');
  assert.ok(fixed.beats[1].also?.some(x => ['bottle', fixed.beats[0].focus].includes(x.id)));
  assert.deepEqual(lintPlan(fixed, lines).filter(e => /MUST SHOW|only primitive/.test(e)), []);
});

test('blender: repairPlan gives a repeated shot the nearest framing its neighbours do not use (s3-why-coins)', () => {
  const raw = Plan.parse({world: 'studio', sets: [{id: 's', stage: 'studio'}], props: [{id: 'g', kind: 'device', set: 's'}],
    beats: [{i: 1, focus: 'g', shot: 'macro', action: 'spin'}, {i: 2, focus: 'g', shot: 'macro', action: 'spin'}, {i: 3, focus: 'g', shot: 'close', action: 'spin'}, {i: 4, focus: 'g', shot: 'close', action: 'spin'}]});
  assert.ok(lintPlan(raw).some(e => /shot macro repeats/.test(e)));
  const fixed = repairPlan(raw);
  assert.deepEqual(fixed.beats.map(b => b.shot), ['macro', 'dutch', 'close', 'macro']);
  assert.deepEqual(lintPlan(fixed).filter(e => /repeats/.test(e)), []);
});

test('blender: a cutaway in the medieval kitchen gets its cut plane (s3-why-coins: unknown id section)', () => {
  const plan = Plan.parse({world: 'medieval_kitchen', sets: [{id: 't', stage: 'kitchen'}], props: [{id: 'c', kind: 'coins', set: 't'}, {id: 'b', kind: 'table', set: 't'}],
    beats: [{i: 1, focus: 'c', shot: 'macro', action: 'spin'}, {i: 2, focus: 'c', shot: 'section', action: 'none', camera: 'push'}]});
  const beats = [{text: 'a', start: 0, end: 2}, {text: 'b', start: 2, end: 4}];
  assert.ok(compilePlan(repairPlan(plan, beats), beats, MATERIALS).section);
});

test('blender: repairPlan puts a person in frame for a line about one and drops sets no line focuses', () => {
  const lines = [{text: 'Lift the cover.', see: 'A worker lifts the square cover'}, {text: 'It falls toward the man below.', see: 'the cover falls; he looks up'}, {text: 'It drops in.', see: 'the cover drops'}];
  const raw = Plan.parse({world: 'street', sets: [{id: 's', stage: 'street'}, {id: 'far', stage: 'street'}],
    props: [{id: 'hole', kind: 'shaft', set: 's'}, {id: 'lid', kind: 'manhole', set: 's', place: 'on:hole'}, {id: 'car', kind: 'car', set: 'far'}],
    beats: [{i: 1, focus: 'lid', shot: 'close', action: 'lift'}, {i: 2, focus: 'lid', shot: 'macro', action: 'fall'}, {i: 3, focus: 'hole', shot: 'medium', action: 'none'}]});
  const before = lintPlan(raw, lines);
  assert.ok(before.some(e => /line 1: MUST SHOW names .*person/.test(e)) && before.some(e => /line 2: MUST SHOW names .*person/.test(e)) && before.some(e => /set far is never the focus/.test(e)));
  const fixed = repairPlan(raw, lines);
  assert.deepEqual(fixed.beats.map(b => [b.actor ?? 'none', b.shot]), [['person', 'medium'], ['person', 'dutch'], ['none', 'medium']]); // opened up, no shot twice in a row, never low on the flat cover
  assert.deepEqual([fixed.sets.map(s => s.id), fixed.props.map(p => p.id)], [['s'], ['hole', 'lid']]);
  assert.deepEqual(lintPlan(fixed, lines), []);
  const comedy = repairPlan(Plan.parse({...raw, hero: {}}), lines); // comedy: the hero stands at the focus
  assert.deepEqual(comedy.beats[0].hero, {pose: 'idle', near: 'lid'});
  // "they" in narration is mostly the parts, not people: no worker
  assert.equal(repairPlan(raw, [{text: 'They shake loose.'}]).beats[0].actor, undefined);
});

test('blender: migratePlan lifts a pre-world plan (no sets, world "sky", too few beats, repeated shots) to one that passes the lint', () => {
  const lines = [{text: 'Why are airplane windows round?'}, {text: 'The cabin swells.', see: 'air arrows fill the cabin'}, {text: 'And shrinks.'}];
  const old = {world: 'sky', props: [{id: 'jet', kind: 'airplane'}, {id: 'win', kind: 'sheet'}], beats: [{i: 1, focus: 'jet', shot: 'wide', action: 'none'}, {i: 2, focus: 'jet', shot: 'wide', action: 'glow'}]};
  const p = migratePlan(old, lines);
  assert.equal(p.world, 'hangar');
  assert.deepEqual(p.sets, [{id: 'main', stage: 'hangar'}]);
  assert.deepEqual(p.beats.map(b => [b.i, b.shot]), [[1, 'wide'], [2, 'low'], [3, 'wide']]); // line 3 had no beat: the last one repeats (its old shot), no shot twice in a row
  assert.deepEqual(p.beats[1].also, [{id: 'arrow', action: 'none'}]); // the MUST SHOW arrows joined the line
  assert.deepEqual(lintPlan(p, lines), []);
});

test('blender: every section beat gets its own key light, on for that beat only', () => {
  const plan = Plan.parse({world: 'bunker', sets: [{id: 'h', stage: 'cave'}], props: [{id: 'b', kind: 'building', set: 'h'}, {id: 's', kind: 'spring', set: 'h', place: 'under:b'}],
    beats: [{i: 1, focus: 'b', shot: 'wide', action: 'still'}, {i: 2, focus: 'b', shot: 'section', action: 'still'}, {i: 3, focus: 's', shot: 'close', action: 'squash'}]});
  const s = compilePlan(plan, [0, 1, 2].map(k => ({start: k * 3, end: k * 3 + 3, text: `line ${k + 1}`})), MATERIALS);
  const keys = s.objects.filter(o => o.part === 'light' && o.id.startsWith('key_section'));
  assert.deepEqual(keys.map(o => [o.id, o.hidden]), [['key_section2', true]]);
  assert.ok(keys[0].energy! > 0 && keys[0].loc![2] > 0);
  assert.deepEqual(s.beats.map(b => (b.actions ?? []).filter(a => a.id === 'key_section2').map(a => a.do)), [[], ['show', 'hide'], []]);
});

test('blender: repairPlan moves a prop placed on/in a prop of another set to that set (top re-plan error); no sand-heap mountain prop', () => {
  const raw = Plan.parse({world: 'mountain', sets: [{id: 'cut', stage: 'mountain'}, {id: 'cave', stage: 'mountain'}],
    props: [{id: 'rock', kind: 'rocks', set: 'cut'}, {id: 'bldg', kind: 'building', set: 'cave', place: 'in:rock'}, {id: 'spr', kind: 'spring', set: 'cave', place: 'under:bldg'}],
    beats: [{i: 1, focus: 'bldg', shot: 'wide', action: 'none'}, {i: 2, focus: 'spr', shot: 'close', action: 'squash'}]});
  const see = [{see: 'a building deep in the mountain'}, {see: 'springs under the building'}];
  assert.ok(lintPlan(raw, see).some(e => /in:rock must name a prop of its own set/.test(e)));
  const fixed = repairPlan(raw);
  assert.deepEqual([fixed.props.map(p => p.set), fixed.sets.map(s => s.id)], [['cut', 'cut', 'cut'], ['cut']]);
  assert.deepEqual(lintPlan(fixed, see), []); // "mountain" is no kit prop (the stage is the terrain): not a MUST SHOW thing
  const heap = Plan.parse({...fixed, props: [...fixed.props, {id: 'peak', kind: 'mountain', set: 'cut'}]});
  assert.ok(lintPlan(heap, see).some(e => /prop peak: kind mountain is not in the mountain kit/.test(e))); // the smooth prop read as a sand heap
});

test('blender: one world per video - lint rejects a second environment, props outside the kit, boxes for a named thing; compile keeps one mood', () => {
  const lines = [{see: 'a map unrolls on the table'}, {see: 'a balance scale: a pepper sack outweighs a pile of coins and a ham'}, {see: 'the hearth fire crackles'}];
  const good = Plan.parse({world: 'medieval_kitchen', sets: [{id: 'hearth', stage: 'kitchen'}, {id: 'table', stage: 'kitchen'}],
    props: [{id: 'fire', kind: 'fire', set: 'hearth'}, {id: 'bench', kind: 'table', set: 'table'}, {id: 'map', kind: 'map', set: 'table', place: 'on:bench'},
      {id: 'scale', kind: 'balance', set: 'table', place: 'on:bench'}, {id: 'pepper_sack', kind: 'sack', set: 'table', place: 'on:scale'}, {id: 'coins', kind: 'coins', set: 'table', place: 'on:scale'}],
    beats: [{i: 1, focus: 'map', shot: 'overhead', action: 'grow'}, {i: 2, focus: 'scale', shot: 'close', action: 'none'}, {i: 3, focus: 'fire', shot: 'medium', action: 'none'}]});
  assert.ok(lintPlan(good, lines).every(e => /nothing moves/.test(e)) && lintPlan(good, lines).length === 1); // line 2: no verb, no action
  assert.deepEqual(lintPlan(repairPlan(good, lines), lines), []); // repair gives it a camera move
  assert.equal(repairPlan(good, lines).beats[1].camera, 'push');
  // a worker actor counts as the person, the shaft under the shown cover counts as in frame (cloud plan of bl-manhole)
  const street = Plan.parse({world: 'street', sets: [{id: 's', stage: 'street'}], props: [{id: 'hole', kind: 'shaft', set: 's'}, {id: 'lid', kind: 'manhole', set: 's', place: 'on:hole'}],
    beats: [{i: 1, focus: 'lid', shot: 'close', action: 'lift', actor: 'person'}, {i: 2, focus: 'lid', shot: 'low', action: 'fall'}]});
  assert.deepEqual(lintPlan(street, [{see: 'A worker lifts the cover'}, {see: 'it drops through the hole into the shaft'}]), []);
  const mixed = Plan.parse({...good, sets: [{id: 'hearth', stage: 'kitchen'}, {id: 'table', stage: 'studio'}]});
  assert.ok(lintPlan(mixed, lines).some(e => /every set must use stage kitchen/.test(e)));
  const boxes = Plan.parse({...good, props: [...good.props, {id: 'cube', kind: 'box', set: 'table'}], beats: good.beats.map(b => b.i === 2 ? {...b, focus: 'cube'} : b)});
  const err = lintPlan(boxes, lines);
  assert.ok(err.some(e => /prop cube: kind box is not in the medieval_kitchen kit/.test(e)));
  assert.ok(err.some(e => /line 2: MUST SHOW names .*balance/.test(e)) && err.some(e => /line 2: only primitive shapes/.test(e)));
  const s = compilePlan(mixed, lines.map((l, k) => ({start: k * 2, end: k * 2 + 2, text: `line ${k + 1}`, see: l.see})), MATERIALS);
  assert.deepEqual([...new Set(s.objects.filter(o => o.part === 'stage').map(o => o.preset))], ['kitchen']); // compile repairs it to one place
  assert.ok(s.beats.every(b => !b.light) && s.world?.look === 'AgX - High Contrast'); // one light mood for the whole video
  assert.ok(s.beats.every(b => b.shot.dist <= 7.5)); // closed room: the camera stays inside its walls
  const sack = s.objects.find(o => o.id === 'pepper_sack')!, coins = s.objects.find(o => o.id === 'coins')!, bal = s.objects.find(o => o.id === 'scale')!;
  assert.ok(sack.fill && bal.tilt === 12 && sack.loc![2] < coins.loc![2] && sack.loc![0] < coins.loc![0]); // the sack sits in the sinking -X pan
});

test('blender: the line verb fills a static action / idle pose (verb -> action table)', () => {
  const cases: [string, string | undefined][] = [['The nail slowly works loose.', 'slide_out'], ['Then the bolt unscrews itself.', 'unscrew'], ['The skin cracks at the corner.', 'crack'],
    ['The whole wing vibrates.', 'shake'], ['The rivet tail flattens into a button.', 'squash'], ['The cabin expands at altitude.', 'swell'], ['The cover falls into the shaft.', 'fall'],
    ['Stress flows around the hole.', 'flow'], ['Air pressure pushes outward.', 'arrows'], ['The tip heats up until it glows.', 'glow'], ['It just sits there.', undefined],
    ["That's why it's round: it can't fall in.", undefined], ['Even the pipes bend, so nothing snaps.', 'tilt'], ['How do you survive a nuclear blast?', undefined]];
  for (const [t, a] of cases) assert.equal(verbAction(t), a, t);
  const plan = Plan.parse({hero: {}, sets: [{id: 'a', stage: 'street'}], props: [{id: 'car', kind: 'car', set: 'a'}, {id: 'lid', kind: 'manhole', set: 'a'}],
    beats: [{i: 1, focus: 'lid', shot: 'close', action: 'none'}, {i: 2, focus: 'hero', shot: 'wide', action: 'none', hero: {pose: 'idle', near: 'car'}}, {i: 3, focus: 'lid', shot: 'medium', action: 'spin'}]});
  const s = compilePlan(plan, [['The cover cracks in half.'], ['So you sprint to the car.'], ['The cover falls.']].map(([text], k) => ({start: k * 2, end: k * 2 + 2, text})), MATERIALS);
  assert.ok(s.objects.some(o => o.part === 'crack') && s.beats[0].actions!.some(a => a.do === 'grow')); // none -> crack
  assert.ok(s.beats[1].actions?.some(a => a.id === 'hero' && a.do === 'play' && a.anim === 'Run') || s.objects.find(o => o.id === 'hero')!.anim === 'Run'); // idle -> run
  assert.ok(s.beats[2].actions!.some(a => a.id === 'lid' && a.do === 'spin')); // an explicit action wins over the verb
  assert.equal(s.objects.find(o => o.id === 'lid')!.material, 'cast_iron'); // PBR variant per kind
});

test('blender: comedy gags - each type builds its own effect, verbs pick one, lint rejects a gag repeated within 4 lines', () => {
  const sets = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({id, stage: 'street'}));
  const plan = Plan.parse({hero: {}, world: 'street', sets, props: sets.map(s => ({id: `${s.id}_box`, kind: 'barrel', set: s.id})),
    beats: ['squash', 'spin', 'launch', 'shiver', 'boom', undefined].map((gag, k) => ({i: k + 1, focus: 'hero', shot: ['wide', 'medium', 'low', 'close', 'dutch', 'medium'][k], action: 'none', hero: {pose: 'idle', near: `${sets[k].id}_box`, ...(gag ? {gag} : {})}}))});
  assert.deepEqual(lintPlan(plan), []);
  const s = compilePlan(plan, [0, 1, 2, 3, 4, 5].map(k => ({start: k * 2, end: k * 2 + 2, text: k === 5 ? 'The sign hits you and you see stars, dizzy.' : `line ${k + 1}`})), MATERIALS);
  const acts = s.beats.map(b => (b.actions ?? []).filter(a => a.id.startsWith('hero')));
  assert.ok(acts[0].some(a => a.do === 'squash') && acts[0].some(a => a.do === 'scale' && a.to === 1)); // pancake, pops back
  assert.ok(acts[1].some(a => a.id === 'hero' && a.do === 'spin'));
  assert.ok(acts[2].some(a => a.id === 'hero' && a.do === 'move' && a.by?.[2] === 14));
  assert.ok(!s.objects.some(o => o.id === 'hero_shiver4') && acts[3].some(a => a.id === 'hero' && a.do === 'shake')); // close: body shake only, no arcs
  assert.ok(s.objects.some(o => o.id === 'hero_boom5' && o.part === 'sparks') && acts[4].some(a => a.do === 'play' && a.anim === 'Death'));
  assert.ok(s.objects.some(o => o.id === 'hero_dizzy6' && o.part === 'sparks')); // from the verb "see stars, dizzy"
  // bounce / tumble / stretch: from the verb, built from moves, a flip and a non-uniform scale
  const more = compilePlan(Plan.parse({...plan, beats: plan.beats.slice(0, 3).map(b => ({...b, hero: {...b.hero!, gag: undefined}}))}),
    ['He bounces off the trampoline.', 'He tumbles down the stairs.', 'The rope stretches him like rubber.'].map((text, k) => ({start: k * 2, end: k * 2 + 2, text})), MATERIALS);
  const ha = more.beats.map(b => (b.actions ?? []).filter(a => a.id === 'hero'));
  assert.equal(ha[0].filter(a => a.do === 'move').length, 6);
  assert.ok(ha[1].some(a => a.do === 'rotate' && a.by?.[1] === 360));
  assert.ok(ha[2].some(a => a.do === 'scale' && Array.isArray(a.to) && a.to[2] === 1.6));
  const again = Plan.parse({...plan, beats: plan.beats.map((b, k) => k === 3 ? {...b, hero: {...b.hero!, gag: 'squash' as const}} : b)});
  assert.ok(lintPlan(again).some(e => /line 4: gag squash/.test(e)));
});

test('blender: PBR variants - same kind, different ids get different materials; all are build.py materials', () => {
  const mats = new Set(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map(id => matVariant('pipe', id)));
  assert.ok(mats.size >= 2);
  for (const v of Object.values(MAT_VARIANTS).flat()) assert.ok((MATERIALS as readonly string[]).includes(v!), v);
  assert.equal(matVariant('rivet', 'x'), 'aluminium'); // kinds without variants keep their default
  for (const v of Object.values(WORLD_MATS).flatMap(k => Object.values(k).flat())) assert.ok((MATERIALS as readonly string[]).includes(v!), v);
  const bunker = new Set(['b1', 'b2', 'b3', 'b4'].map(id => matVariant('barrel', id, 'bunker'))), studio = new Set(['b1', 'b2', 'b3', 'b4'].map(id => matVariant('barrel', id, 'studio')));
  assert.ok([...bunker].every(m => ['rust', 'painted_steel'].includes(m)) && ![...studio].includes('rust'), `${[...bunker]} / ${[...studio]}`);
});

test('blender: comedy track (hero): one rigged character teleports between sets, keeps state props, rides vehicles, lit by its world', () => {
  const plan = Plan.parse({hero: {}, world: 'street', sets: [{id: 'home', stage: 'street'}, {id: 'river', stage: 'street'}, {id: 'sky', stage: 'street'}],
    props: [{id: 'bed', kind: 'bike', set: 'home'}, {id: 'phone', kind: 'phone', set: 'home', text: '7:20'}, {id: 'kerb', kind: 'barrier', set: 'river'},
      {id: 'heli', kind: 'helicopter', set: 'sky', place: 'air'}],
    beats: [{i: 1, focus: 'phone', shot: 'close', action: 'none', hero: {pose: 'jump', near: 'bed', how: 'front'}},
      {i: 2, focus: 'hero', shot: 'dutch', action: 'splash', hero: {pose: 'fall', near: 'kerb', go: [6, 0, -1], arc: 3, state: ['wet']}},
      {i: 3, focus: 'hero', shot: 'medium', action: 'fly', hero: {pose: 'jump', near: 'heli', how: 'hang', state: ['wet', 'headband']}}]});
  assert.deepEqual(lintPlan(plan), []);
  const s = compilePlan(plan, beats, MATERIALS);
  assert.ok(!s.toon && s.world?.sun_elevation === 11 && s.world?.reflect === 'venice_sunset'); // the street world's golden hour, not flat cartoon daylight
  assert.equal(compilePlan(Plan.parse({...plan, world: undefined}), beats, MATERIALS).toon, true); // legacy plan without a world (lint rejects it)
  const hero = s.objects.filter(o => o.id === 'hero');
  assert.equal(hero.length, 1);
  assert.deepEqual(hero[0].props, ['wet', 'headband']);
  assert.equal(hero[0].asset, 'man'); // the recoloured stylised hero, not the white mannequin
  assert.equal(hero[0].anim, 'Man_Jump'); // per-rig clip name ('Jump' also matched Man_RunningJump)
  const acts = s.beats.map(b => b.actions ?? []);
  assert.ok(acts[1].some(a => a.id === 'hero' && a.do === 'place' && a.to)); // teleport to the river set (instant, no drift)
  assert.equal(acts.flat().filter(a => a.id === 'hero_wet' && a.do === 'show').length, 1); // shown once, kept
  assert.ok(acts[1].filter(a => a.id === 'hero' && a.do === 'move' && a.by).length === 2); // launched in an arc
  assert.ok(s.objects.some(o => o.part === 'splash' && o.id.startsWith('hero_splash')));
  const flyHeli = acts[2].find(a => a.id === 'heli' && a.do === 'move')!, flyHero = acts[2].find(a => a.id === 'hero' && a.do === 'move' && a.by)!;
  assert.deepEqual(flyHero.by, flyHeli.by); // hanging under the helicopter: rides along
  assert.ok(s.objects.some(o => o.part === 'text' && o.text === '7:20')); // lock-screen insert
  assert.ok(acts[2].some(a => a.id === 'hero' && a.do === 'play' && a.anim === 'Man_Jump'));
  assert.ok(lintPlan(Plan.parse({...plan, beats: [{i: 1, focus: 'hero', shot: 'wide', action: 'none'}]})).some(e => /needs "hero"/.test(e)));
});

test('blender: cg-flight failure modes are lint errors - mannequin hero, text-card / blank-screen beats, models outside the catalog; set jumps cut', () => {
  const base = {hero: {}, world: 'street', sets: [{id: 'a', stage: 'street'}, {id: 'b', stage: 'street'}],
    props: [{id: 'car', kind: 'car', set: 'a'}, {id: 'phone', kind: 'phone', set: 'a', text: '7:20'}, {id: 'sign', kind: 'sign', set: 'b', text: 'AIRPORT'}, {id: 'bin', kind: 'barrel', set: 'b'}],
    beats: [{i: 1, focus: 'phone', shot: 'close', action: 'none', camera: 'push'}, {i: 2, focus: 'hero', shot: 'wide', action: 'none', hero: {pose: 'run', near: 'car'}},
      {i: 3, focus: 'hero', shot: 'medium', action: 'none', hero: {pose: 'idle', near: 'bin'}, also: [{id: 'sign', action: 'none'}]}]};
  const assets = ['man', 'car'];
  assert.deepEqual(lintPlan(Plan.parse(base), [], assets), []);
  const s = compilePlan(Plan.parse(base), beats, MATERIALS);
  assert.equal(s.objects.find(o => o.id === 'hero')!.asset, 'man'); // hero: {} = the recoloured man
  assert.equal(compilePlan(Plan.parse({...base, hero: {asset: 'human'}}), beats, MATERIALS).objects.find(o => o.id === 'hero')!.asset, 'man');
  assert.deepEqual(s.beats.map(b => b.move), ['glide', 'whip', 'cut']); // another set = hard cut, no flight through empty sky
  const bad = (patch: object) => lintPlan(Plan.parse({...base, ...patch}), [], assets).join('\n');
  assert.match(bad({hero: {asset: 'human'}}), /hero.asset human/);
  assert.match(bad({props: [...base.props, {id: 'guy', kind: 'person', set: 'a', asset: 'human'}]}), /white mannequin/);
  assert.match(bad({props: [...base.props, {id: 'x', kind: 'asset', set: 'a', asset: 'teapot'}]}), /model teapot is not in the asset catalog/);
  assert.match(bad({props: base.props.map(p => p.id === 'car' ? {...p, kind: 'helicopter'} : p)}), /model helicopter is not in the asset catalog/);
  assert.match(bad({beats: base.beats.map(b => b.i === 3 ? {...b, focus: 'sign', hero: undefined} : b)}), /line 3: focus sign is a sign: a text card/);
  assert.match(bad({props: [...base.props, {id: 'pass', kind: 'card', set: 'a', text: 'PASS'}], beats: base.beats.map(b => b.i === 1 ? {...b, focus: 'pass'} : b)}), /focus pass is a card/);
  assert.match(bad({beats: base.beats.map(b => b.i === 1 ? {...b, shot: 'macro'} : b)}), /phone phone in macro/);
  assert.match(bad({props: base.props.map(p => p.id === 'phone' ? {...p, text: undefined} : p)}), /blank black screen/);
});

test('blender: comedy prompt - every example is one world on one stage, the comedy example passes lint, no set hopping advice', () => {
  const p = planPrompt(MATERIALS, ['man'], 'backfire_chain');
  assert.doesNotMatch(p, /NEW small set|stages room, street, water|"card" prop/);
  assert.match(p, /ONE place/);
  const examples = p.split('\n').map(l => l.match(/^".*?" (\{.*\})$/)?.[1]).filter((x): x is string => !!x).map(x => JSON.parse(x));
  assert.ok(examples.length >= 2 && examples.some(e => e.hero));
  for (const e of examples) assert.ok(e.world && new Set(e.sets.map((s: {stage: string}) => s.stage)).size === 1, JSON.stringify(e.sets));
  assert.deepEqual(lintPlan(Plan.parse(EXAMPLE_COMEDY), [], catalog().map(a => a.name)), []);
  // near a crowd (no "how") he stands in front of it, not cut into its edge
  const s = compilePlan(Plan.parse(EXAMPLE_COMEDY), EXAMPLE_COMEDY.beats.map((_, k) => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS);
  const at = s.beats[6].actions!.find(a => a.id === 'hero' && a.do === 'place')!.to as number[], fans = s.objects.find(o => o.id === 'fans')!.loc!;
  assert.ok(at[1] < fans[1] - 2, `${at} vs ${fans}`);
  // the bus drives along +X: its swept path never crosses the crowd's area (it drove through the fans)
  const bus = s.objects.find(o => o.id === 'bus')!, crowd = s.objects.find(o => o.id === 'fans')!, by = s.beats[5].actions!.find(a => a.id === 'bus' && a.do === 'move')!.by as number[];
  const half = PROPS.car.w / 2, cw = crowd.size![0] / 2;
  assert.ok(crowd.loc![0] + cw < bus.loc![0] - half || crowd.loc![0] - cw > bus.loc![0] + by[0] + half, `bus ${bus.loc} +${by} vs crowd ${crowd.loc}`);
  // the launch (line 5) leaves the frame late: at the beat middle he still crouches on screen (shot at 0.4 the second half was an empty street)
  const up = s.beats[4].actions!.find(a => a.id === 'hero' && a.do === 'move')!;
  assert.ok(up.at![0] > 0.5 && !s.beats[4].focus_id, JSON.stringify(up));
  assert.deepEqual(focusErrors(s.beats[4]).filter(e => /middle/.test(e)), []);
  // the bus driving off is shot down its path, close enough that the bus box covers >= 4 % of the frame mid-beat (side-on from 63 m it was a dot)
  assert.equal(s.beats[5].shot.yaw, -78);
  assert.ok(screenCover(s.beats[5].shot, s.beats[5].focus!, 0.5).cover > 0.04, JSON.stringify(s.beats[5].shot));
});

test('blender: a line that shaves metal off is a file rasping the coin - strokes along the rim, filings grow, the shaved flat shows at the end', () => {
  const lines = ['People used to shave silver from the edges.', 'The coin was shaved.'].map((text, k) => ({start: k * 3, end: k * 3 + 3, text}));
  const plan = repairPlan(Plan.parse({world: 'medieval_kitchen', sets: [{id: 't', stage: 'kitchen'}], props: [{id: 'coin', kind: 'coin', set: 't'}],
    beats: [{i: 1, focus: 'coin', shot: 'macro', action: 'pulse'}, {i: 2, focus: 'coin', shot: 'close', action: 'none'}]}), lines);
  assert.deepEqual([plan.beats[0].action, plan.beats[0].target, plan.beats[0].actor, plan.props.find(p => p.id === plan.beats[0].focus)?.kind], ['hit', 'coin', 'hand', 'file']);
  assert.notEqual(plan.beats[1].action, 'hit'); // "was shaved" is a state, not the act
  const s = compilePlan(plan, lines, MATERIALS), acts = s.beats[0].actions!;
  assert.ok(acts.filter(a => a.id === plan.beats[0].focus && a.do === 'move').length >= 4, 'strokes + pull-off');
  assert.ok(acts.some(a => a.id === 'coin_filings1' && a.do === 'grow') && acts.some(a => a.id === 'coin_shaved1' && a.do === 'show'));
  assert.ok(s.objects.find(o => o.id === 'coin_shaved1')?.clip);
  // the change happens in the shot: "added ridges" = smooth rim -> reeded; the first damage line = whole -> clipped (framed whole, not edge-on)
  const l2 = ['Mints added ridges to the edge.', 'If metal is missing, the pattern is destroyed.'].map((text, k) => ({start: k * 3, end: k * 3 + 3, text}));
  const p2 = repairPlan(Plan.parse({world: 'medieval_kitchen', sets: [{id: 't', stage: 'kitchen'}], props: [{id: 'coin', kind: 'coin', set: 't'}],
    beats: [{i: 1, focus: 'coin', shot: 'macro', action: 'none'}, {i: 2, focus: 'coin', shot: 'close', action: 'none'}]}), l2);
  const s2 = compilePlan(p2, l2, MATERIALS), smooth = s2.objects.find(o => /_smooth1$/.test(o.id)), whole = s2.objects.find(o => /_whole2$/.test(o.id));
  assert.equal(smooth?.count, 0);
  assert.ok(whole && !whole.clip && s2.beats[1].actions!.some(a => a.id === whole.id && a.do === 'hide'));
});

test('blender: lab verbs happen in the shot - mixing drips from the dropper and a layer rises in the beaker, a released scent rises as wisps', () => {
  const lines = ['Perfume mixes essential oils and solvents.', 'Scents are released over the day.'].map((text, k) => ({start: k * 3, end: k * 3 + 3, text}));
  assert.deepEqual(lines.map(l => verbAction(l.text)), ['drip', 'evaporate']);
  const plan = Plan.parse({world: 'lab', sets: [{id: 'b', stage: 'lab'}], props: [{id: 'beaker', kind: 'beaker', set: 'b'}, {id: 'dropper', kind: 'dropper', set: 'b'}, {id: 'bottle', kind: 'perfume', set: 'b'}],
    beats: [{i: 1, focus: 'beaker', shot: 'close', action: 'none'}, {i: 2, focus: 'bottle', shot: 'medium', action: 'none'}]});
  const s = compilePlan(plan, lines, MATERIALS), a1 = s.beats[0].actions!, a2 = s.beats[1].actions!;
  assert.ok(a1.some(a => a.id === 'dropper' && a.do === 'move') && a1.some(a => a.id === 'beaker_layer1' && a.do === 'grow') && a1.filter(a => /_drop1_/.test(a.id) && a.do === 'move').length === 3);
  const wisp = s.objects.find(o => o.part === 'flowlines' && o.id.startsWith('bottle'));
  assert.ok(wisp?.wave && a2.some(a => a.id === wisp.id && a.do === 'grow'));
  assert.equal(s.beats[0].shot.fstop, 22); // a 14 cm beaker close is sharp front to back (f/5.4 blurred it)
});

test('blender: the bench engine runs a 4-stroke cycle on its lines - the crank drives piston, rod, pin, valves and the flash; the rod fits', () => {
  const lines = ['A four-stroke engine turns fuel into motion.'].map(text => ({start: 0, end: 3, text}));
  assert.ok(worldFor(lines) === undefined || ['workshop', 'hangar', 'studio'].includes(worldFor(lines)!.world));
  const plan = Plan.parse({world: 'workshop', sets: [{id: 'b', stage: 'workshop'}], props: [{id: 'engine', kind: 'engine', set: 'b'}], beats: [{i: 1, focus: 'engine', shot: 'medium', action: 'none'}]});
  const s = compilePlan(plan, lines, MATERIALS), c = s.beats[0].actions!.find(a => a.do === 'crank')!;
  assert.equal(c.id, 'engine_crank');
  for (const id of [c.link!.piston, c.link!.rod, c.link!.pin!, c.link!.intake!, c.link!.exhaust!, c.link!.fire!]) assert.ok(s.objects.some(o => o.id === id), id);
  // a stroke line shows that half turn; a section on the see-through engine becomes a plain shot
  const l2 = ['The spark plug fires.', 'Then the exhaust goes out.'].map((text, k) => ({start: k * 3, end: k * 3 + 3, text}));
  const p2 = repairPlan(Plan.parse({world: 'workshop', sets: [{id: 'b', stage: 'workshop'}], props: [{id: 'engine', kind: 'engine', set: 'b'}],
    beats: [{i: 1, focus: 'engine', shot: 'section', action: 'glow'}, {i: 2, focus: 'engine', shot: 'close', action: 'spin'}]}), l2);
  assert.notEqual(p2.beats[0].shot, 'section');
  const s2 = compilePlan(p2, l2, MATERIALS);
  assert.deepEqual(s2.beats.map(b => b.actions!.find(a => a.do === 'crank')!.phase), [1, 1.5]);
  const g = engineGeo(PROPS.engine.w, 0); // the piston stays inside the glass bore from bottom to top dead centre
  assert.ok(g.cz - g.rc + g.l + g.off > g.zc0 && g.tdcTop < g.zc1 && g.l > g.rc * 2);
});

test('blender: office world for money topics - picked by the words; savings drop a coin into the piggy bank, a chart raises its bars in turn', () => {
  const lines = ['Put a hundred dollars into savings.', 'Compound interest makes it grow every year.'].map((text, k) => ({start: k * 3, end: k * 3 + 3, text}));
  assert.deepEqual(worldFor(lines), {world: 'office', strong: true});
  const plan = Plan.parse({world: 'office', sets: [{id: 'd', stage: 'office'}], props: [{id: 'pig', kind: 'piggy_bank', set: 'd'}, {id: 'growth', kind: 'chart', set: 'd'}],
    beats: [{i: 1, focus: 'pig', shot: 'medium', action: 'none'}, {i: 2, focus: 'growth', shot: 'close', action: 'grow'}]});
  assert.deepEqual(lintPlan(repairPlan(plan, lines), lines, catalog().map(a => a.name)), []);
  const s = compilePlan(plan, lines, MATERIALS);
  assert.ok(s.beats[0].actions!.some(a => a.id === 'pig_coin1' && a.do === 'move'));
  const starts = CHART_BARS.map((_, j) => s.beats[1].actions!.find(a => a.id === `growth_bar${j}` && a.do === 'scale' && (a.to as number[])[2] === 1)!.at![0]);
  assert.ok(starts.every((t, j) => !j || t > starts[j - 1]), `${starts}`); // left to right, one after another
  assert.ok(!s.objects.find(o => o.id === 'pig')?.hidden && !s.objects.find(o => o.id === 'growth')?.hidden); // a grow on them never hides them
  // a stack that grows again gets taller and stays taller; a balance tips its beam (twins), never falls over
  const l3 = ['Money grows.', 'It grows more.', 'The scale tips.'].map((text, k) => ({start: k * 3, end: k * 3 + 3, text}));
  const p3 = Plan.parse({world: 'office', sets: [{id: 'd', stage: 'office'}], props: [{id: 'stack', kind: 'coins', set: 'd'}, {id: 'scale', kind: 'balance', set: 'd'}],
    beats: [{i: 1, focus: 'stack', shot: 'close', action: 'grow'}, {i: 2, focus: 'stack', shot: 'macro', action: 'grow'}, {i: 3, focus: 'scale', shot: 'medium', action: 'tilt'}]});
  const s3 = compilePlan(p3, l3, MATERIALS);
  assert.deepEqual(s3.beats[1].actions!.find(a => a.id === 'stack' && a.do === 'scale')?.to, [1, 1, 1.4]);
  assert.ok(!s3.beats[2].actions!.some(a => a.id === 'scale' && a.do === 'rotate') && s3.objects.filter(o => /^scale_tilt3_/.test(o.id)).length === 3);
});

test('blender: space world - the Moon rides a pivot at the Earth\'s centre and an orbit line turns it; stars stay sharp', () => {
  const lines = ['The Moon orbits the Earth every 27.3 days.'].map(text => ({start: 0, end: 3, text}));
  assert.deepEqual([worldFor(lines)?.world, verbAction(lines[0].text)], ['space', 'orbit']);
  const plan = Plan.parse({world: 'space', sets: [{id: 's', stage: 'space'}], props: [{id: 'earth', kind: 'earth', set: 's'}, {id: 'moon', kind: 'moon', set: 's'}],
    beats: [{i: 1, focus: 'moon', shot: 'medium', action: 'none'}]});
  const s = compilePlan(plan, lines, MATERIALS), moon = s.objects.find(o => o.id === 'moon')!, pivot = s.objects.find(o => o.id === 'moon_pivot')!;
  assert.equal(moon.parent, 'moon_pivot');
  assert.ok(s.objects.indexOf(pivot) < s.objects.indexOf(moon)); // the parent exists first in build.py
  assert.ok(s.beats[0].actions!.some(a => a.id === 'moon_pivot' && a.do === 'spin'));
  assert.ok(s.beats[0].shot.fstop! >= 11);
});

test('blender: nothing ends up floating or sunk - a lifted thing is set down, a fall off a table lands beside it, a fall on the floor topples', () => {
  const lines = ['The crate falls over.', 'The jug falls off the table.', 'You lift the bucket.'].map((text, k) => ({start: k * 3, end: k * 3 + 3, text}));
  const plan = Plan.parse({world: 'medieval_kitchen', sets: [{id: 'k', stage: 'kitchen'}], props: [{id: 'crate', kind: 'crate', set: 'k'}, {id: 'table', kind: 'table', set: 'k'},
    {id: 'jug', kind: 'jug', set: 'k', place: 'on:table'}, {id: 'bucket', kind: 'bucket', set: 'k'}],
    beats: [{i: 1, focus: 'crate', shot: 'medium', action: 'fall'}, {i: 2, focus: 'jug', shot: 'low', action: 'fall'}, {i: 3, focus: 'bucket', shot: 'medium', action: 'lift'}]});
  const s = compilePlan(plan, lines, MATERIALS), dz = (k: number, id: string) => s.beats[k].actions!.filter(a => a.id === id && a.do === 'move').reduce((z, a) => z + (a.by?.[2] ?? 0), 0);
  assert.ok(dz(0, 'crate') >= 0 && s.beats[0].actions!.some(a => a.id === 'crate' && a.do === 'rotate')); // topples, never sinks
  const jug = s.objects.find(o => o.id === 'jug')!, jx = s.beats[1].actions!.filter(a => a.id === 'jug' && a.do === 'move').reduce((x, a) => x + (a.by?.[0] ?? 0), 0);
  assert.ok(Math.abs(jug.loc![2] + dz(1, 'jug')) < 0.05 && jx > PROPS.table.w / 2); // on the floor, beside the table
  assert.equal(dz(2, 'bucket'), 0); // set down again
});

test('blender: s3-why-airplane-windows fixes - glowing panel crack framed, rivet-hole cracks, the jet splits, panels swap in place, no arrow focus', () => {
  const lines = ['Cracks grew from the corner.', 'Cracks grew from rivet holes.', 'Three jets broke apart.', 'So they rounded the corners.', 'The cabin pumps full of air.'].map((text, k) => ({start: k * 3, end: k * 3 + 3, text}));
  const plan = repairPlan(Plan.parse({world: 'hangar', sets: [{id: 'bay', stage: 'hangar'}], props: [{id: 'sq', kind: 'panel', set: 'bay', shape: 'square'}, {id: 'rd', kind: 'panel', set: 'bay', shape: 'round'},
    {id: 'rivet', kind: 'rivet', set: 'bay', place: 'in:sq'}, {id: 'jet', kind: 'airplane', set: 'bay'}, {id: 'arrow', kind: 'arrow', set: 'bay'}],
    beats: [{i: 1, focus: 'sq', shot: 'close', action: 'crack'}, {i: 2, focus: 'rivet', shot: 'macro', action: 'crack'}, {i: 3, focus: 'jet', shot: 'wide', action: 'crack'},
      {i: 4, focus: 'sq', shot: 'medium', action: 'swap', target: 'rd'}, {i: 5, focus: 'arrow', shot: 'section', action: 'swell'}]}), lines);
  assert.ok(plan.beats[4].focus === 'sq' && plan.beats[4].action === 'arrows'); // the arrows act on the panel (a panel section is a real cutaway)
  const s = compilePlan(plan, lines, MATERIALS), crack = s.objects.find(o => o.id === 'sq_fx1')!;
  assert.ok(crack.glow && crack.rot![2] === -45 && crack.loc![1] < s.objects.find(o => o.id === 'sq')!.loc![1]); // from the front hole corner, towards the camera
  assert.equal(s.objects.filter(o => /^rivet_fx2_\d$/.test(o.id) && o.part === 'crack').length, 3);
  assert.deepEqual(s.objects.filter(o => /^jet_(front|back)3$/.test(o.id)).map(o => o.split), ['front', 'back']);
  assert.deepEqual(s.objects.find(o => o.id === 'rd')!.loc, s.objects.find(o => o.id === 'sq')!.loc);
  assert.ok(!s.objects.some(o => o.id.startsWith('dress_sq_') || o.id.startsWith('dress_rd_')));
});

test('blender: a "check / you see" line glides a magnifying glass over the focus (lying on its side, lens on the thing)', () => {
  const lines = ['Now the edge has a pattern you can check.'].map(text => ({start: 0, end: 3, text}));
  assert.equal(verbAction(lines[0].text), 'inspect');
  const plan = Plan.parse({world: 'medieval_kitchen', sets: [{id: 'k', stage: 'kitchen'}], props: [{id: 'coin', kind: 'coin', set: 'k'}], beats: [{i: 1, focus: 'coin', shot: 'close', action: 'none'}]});
  const s = compilePlan(plan, lines, MATERIALS), lens = s.objects.find(o => o.id === 'coin_lens1')!;
  assert.deepEqual([lens.asset, lens.rot], ['magnifier', [0, 90, 0]]);
  assert.ok(s.beats[0].actions!.some(a => a.id === 'coin_lens1' && a.do === 'move'));
});

test('blender: every stage preset has its light rig in build.py (a comment swallowed workshop and runway: KeyError at render)', () => {
  const src = fs.readFileSync(new URL('../../scripts/blender/build.py', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('STAGE_LIGHT = {'), src.indexOf('\ndef stage_lights')).split('\n').map(l => l.replace(/#.*$/, '')).join('\n');
  for (const p of STAGE_PRESETS) assert.match(block, new RegExp(`'${p}': \\(`), p);
  // a comment typed into the middle of a line swallows the code after it (the bus lost its glass and tyre materials): no code in comments
  const swallowed = src.split('\n').map((l, i) => [i + 1, l.match(/#(.*)$/)?.[1] ?? ''] as const).filter(([, c]) => /\s=\s*mat\(|\bmb\.\w+\(|'\w+': \(\d/.test(c));
  assert.deepEqual(swallowed, []);
});

test('blender: a lightning line strikes the focus (bolt + flash, visible at 85 %) and a storm video gets a dark sky', () => {
  const lines = ['This building gets hit by lightning 23 times a year.'].map(text => ({start: 0, end: 3, text}));
  const plan = Plan.parse({world: 'street', sets: [{id: 'b', stage: 'street'}], props: [{id: 'tower', kind: 'building', set: 'b'}], beats: [{i: 1, focus: 'tower', shot: 'low', action: 'none'}]});
  const s = compilePlan(plan, lines, MATERIALS), shows = s.beats[0].actions!.filter(a => a.id === 'tower_bolt1' && a.do === 'show');
  assert.ok(shows.length === 2 && s.beats[0].actions!.some(a => a.id === 'tower_bolt1' && a.do === 'hide' && a.at![1] > 0.85));
  assert.ok(s.world!.sun_strength! < 2 && (s.world!.exposure ?? 0) < 0);
});

test('blender: bunker - every shot keeps the camera inside the cave (a wide shot left it and made the props dots)', () => {
  const plan = Plan.parse({world: 'bunker', sets: [{id: 'vault', stage: 'cave'}],
    props: [{id: 'door', kind: 'door', set: 'vault'}, {id: 'crate', kind: 'crate', set: 'vault'}, {id: 'pipe', kind: 'pipe', set: 'vault'}, {id: 'barrel', kind: 'barrel', set: 'vault'}, {id: 'beam', kind: 'beam', set: 'vault'}],
    beats: [{i: 1, focus: 'door', shot: 'wide', action: 'none'}, {i: 2, focus: 'crate', shot: 'overhead', action: 'none'}, {i: 3, focus: 'pipe', shot: 'wide', action: 'none'}, {i: 4, focus: 'pipe', shot: 'wide', action: 'none'}]});
  const s = compilePlan(plan, [0, 1, 2, 3].map(k => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS);
  const W = s.objects.find(o => o.id === 'vault_stage')!.size![0];
  for (const b of s.beats) assert.ok(b.shot.dist <= W * 0.7 * 0.45 + 1e-3, `${b.shot.preset} dist ${b.shot.dist} > cave mouth (W ${W})`);
});

test('blender: shiver gag scales with the frame - no white arcs over a close hero, thin ones on a wide shot', () => {
  const t = EXAMPLE_COMEDY.beats.map((_, k) => ({start: k * 2, end: k * 2 + 2, text: 'x'}));
  const close = compilePlan(Plan.parse(EXAMPLE_COMEDY), t, MATERIALS); // line 4: hydrant medium, the hero fills the frame
  assert.ok(!close.objects.some(o => o.id === 'hero_shiver4') && !close.beats[3].actions!.some(a => a.id === 'hero_shiver4'));
  assert.ok(close.beats[3].actions!.some(a => a.id === 'hero' && a.do === 'shake'));
  const p = structuredClone(EXAMPLE_COMEDY); p.beats[3] = {...p.beats[3], focus: 'hero', shot: 'wide'};
  const wide = compilePlan(Plan.parse(p), t, MATERIALS).objects.find(o => o.id === 'hero_shiver4');
  assert.ok(wide && wide.thickness! < 0.03 && wide.thickness! >= 0.006, JSON.stringify(wide));
});

test('blender: a line that names the hero has him inside the camera frame (the hydrant medium left him out), unframeable = compile error', () => {
  const t = EXAMPLE_COMEDY.beats.map((_, k) => ({start: k * 2, end: k * 2 + 2, text: 'x'}));
  const s = compilePlan(Plan.parse(EXAMPLE_COMEDY), t, MATERIALS);
  const feet = s.beats[3].actions!.find(a => a.id === 'hero' && a.do === 'place')!.to as [number, number, number];
  for (const p of [feet, [feet[0], feet[1], feet[2] + 1.7] as [number, number, number]]) for (const u of [0, 1]) {
    const q = project(s.beats[3].shot, p, u)!; assert.ok(q && Math.abs(q[0]) <= 1 && Math.abs(q[1]) <= 1, `hydrant line: hero ${p} -> ${q}`);
  }
  const cave = Plan.parse({hero: {}, world: 'bunker', sets: [{id: 'vault', stage: 'cave'}],
    props: ['door', 'crate', 'pipe', 'barrel', 'beam'].map(k => ({id: k, kind: k, set: 'vault'})),
    beats: [{i: 1, focus: 'beam', shot: 'close', action: 'none', hero: {pose: 'idle', near: 'door'}}]});
  assert.throws(() => compilePlan(cave, [{start: 0, end: 2, text: 'x'}], MATERIALS), /line 1: the hero is outside the camera frame/);
});

test('blender: close/macro focus check - every beat carries its focus box; the gauge close aims at the dial, a thin sheet section looks down onto it, a shot at bare floor is a camera error', () => {
  const plan = Plan.parse({world: 'bunker', sets: [{id: 'a', stage: 'cave'}], props: [{id: 'g', kind: 'gauge', set: 'a'}, {id: 'w', kind: 'wall', set: 'a'}, {id: 's', kind: 'sheet', set: 'a'}, {id: 'p', kind: 'pipe', set: 'a'}],
    beats: [{i: 1, focus: 'g', shot: 'close', action: 'none'}, {i: 2, focus: 's', shot: 'section', action: 'none'}, {i: 3, focus: 'p', shot: 'macro', action: 'tilt'}]});
  const s = compilePlan(plan, [0, 1, 2].map(k => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS);
  assert.deepEqual(cameraGrammar(s).errors, []);
  for (const b of s.beats) assert.ok(b.focus && focusErrors(b).length === 0, JSON.stringify(b.shot));
  assert.ok(s.beats[0].shot.target[2] > 0.8, `gauge close aims at the dial (z ~1): ${s.beats[0].shot.target}`);
  assert.ok(screenCover(s.beats[0].shot, s.beats[0].focus!).cover >= MIN_CLOSE_COVER);
  assert.deepEqual(s.beats[2].actions!.find(a => a.id === 'p')!.by, [0, -30, 0]); // a lying pipe lifts its end, not into the floor
  const floor = {...s.beats[0], shot: {...s.beats[0].shot, target: [s.beats[0].shot.target[0] + 3, s.beats[0].shot.target[1], 0] as [number, number, number]}};
  assert.match(cameraGrammar({beats: [floor]}).errors.join(), /beat 1: focus (outside the frame|fills)/);
});

test('blender: focus checked mid-beat - a focus that moves away and back is out of frame at the middle only (lint error); compile frames a lifted building over its path', () => {
  const shot = {preset: 'medium' as const, target: [0, 0, 1] as [number, number, number], dist: 6, yaw: 0, pitch: 10, lens: 50, orbit: 0, drift: 0};
  const hop = {shot, focus: [[-0.5, -0.5, 0], [0.5, 0.5, 2]] as [[number, number, number], [number, number, number]], focus_id: 'b',
    actions: [{id: 'b', do: 'move' as const, by: [0, 0, 20] as [number, number, number], at: [0.1, 0.5] as [number, number]}, {id: 'b', do: 'move' as const, by: [0, 0, -20] as [number, number, number], at: [0.5, 0.9] as [number, number]}]};
  assert.deepEqual(focusErrors(hop), ['focus outside the frame at the middle']);
  assert.deepEqual(focusErrors({...hop, focus_id: undefined}), []); // the box alone stays put
  const plan = Plan.parse({world: 'bunker', sets: [{id: 'c', stage: 'cave'}], props: [{id: 'house', kind: 'building', set: 'c'}, {id: 'coil', kind: 'spring', set: 'c', place: 'under:house'}],
    beats: [{i: 1, focus: 'house', shot: 'medium', action: 'lift', also: [{id: 'coil', action: 'appear'}]}]});
  const s = compilePlan(plan, [{start: 0, end: 3, text: 'x'}], MATERIALS);
  assert.equal(s.beats[0].focus_id, 'house');
  assert.deepEqual(cameraGrammar(s).errors, []);
});

test('blender: hero-object framing - an airliner fills >= 35 % of the frame height on medium, >= 20 % on wide; a panel cutaway frames its hole corner from above, uncut floor, stress lines cut with it', () => {
  const plan = Plan.parse({world: 'hangar', sets: [{id: 'h', stage: 'hangar'}], props: [{id: 'jet', kind: 'airplane', set: 'h'}, {id: 'window', kind: 'sheet', set: 'h'}],
    beats: [{i: 1, focus: 'jet', shot: 'wide', action: 'none'}, {i: 2, focus: 'jet', shot: 'medium', action: 'none'}, {i: 3, focus: 'window', shot: 'section', action: 'flow'}]});
  const s = compilePlan(plan, [0, 1, 2].map(k => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS);
  { // the wide shows the whole 38 m airliner (pushed in to HERO_FILL.wide it lost its tail): every focus box corner inside the frame width
    const [lo, hi] = s.beats[0].focus!;
    for (let n = 0; n < 8; n++) assert.ok(Math.abs(project(s.beats[0].shot, [n & 1 ? hi[0] : lo[0], n & 2 ? hi[1] : lo[1], n & 4 ? hi[2] : lo[2]])![0]) <= 1.001, 'the wide keeps the tail');
  }
  for (const [k, min] of [[1, HERO_FILL.medium!]] as const) {
    const b = s.beats[k], [lo, hi] = b.focus!, m = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
    const tall = Math.abs(project(b.shot, [m[0], m[1], lo[2]])![1] - project(b.shot, [m[0], m[1], hi[2]])![1]) / 2;
    assert.ok(tall >= min - 0.01, `beat ${k + 1}: the jet is ${(tall * 100).toFixed(0)} % of the frame height`);
  }
  const cut = s.beats[2].shot;
  assert.ok(cut.pitch! >= 42 && cut.target[0] > s.objects.find(o => o.id === 'window')!.loc![0], 'from above, aimed at the hole edge');
  assert.ok(!s.objects.find(o => o.part === 'stage')!.cut && s.objects.find(o => o.part === 'flowlines')!.cut);
  assert.deepEqual(cameraGrammar(s).errors, []);
});

test('blender: occlusion - a tool + glove only in its lines, one thing per hole, a crack goes with its prop, the rivet tail bucks, a long lens swings off a worker', () => {
  const plan = Plan.parse({world: 'hangar', sets: [{id: 'b', stage: 'hangar'}], props: [{id: 'skin', kind: 'sheet', set: 'b'}, {id: 'top', kind: 'sheet', set: 'b', place: 'on:skin'},
    {id: 'nail', kind: 'nail', set: 'b', place: 'in:skin'}, {id: 'hammer', kind: 'hammer', set: 'b'}, {id: 'rivet', kind: 'rivet', set: 'b', place: 'in:skin'}],
  beats: [{i: 1, focus: 'hammer', target: 'nail', shot: 'close', action: 'hit', actor: 'hand'}, {i: 2, focus: 'nail', shot: 'macro', action: 'none'},
    {i: 3, focus: 'top', shot: 'overhead', action: 'crack'}, {i: 4, focus: 'rivet', shot: 'macro', action: 'appear'}, {i: 5, focus: 'rivet', shot: 'section', action: 'squash'}]});
  const s = compilePlan(plan, [0, 1, 2, 3, 4].map(k => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS);
  const acts = (k: number, id: string) => (s.beats[k].actions ?? []).filter(a => a.id === id).map(a => a.do);
  assert.deepEqual(acts(1, 'hammer'), ['hide']); // the hammer (and its glove, build.py) leaves after its line
  assert.ok(acts(3, 'nail').includes('hide') && acts(3, 'rivet').includes('show')); // the rivet takes the nail's hole
  assert.deepEqual(acts(3, 'top_fx3'), ['hide']); // the crack goes when the line looks at something else
  assert.deepEqual(acts(4, 'rivet_tail'), ['squash']); // the tail bucks, the head stays on the sheet
  const nail = s.objects.find(o => o.id === 'nail')!;
  assert.ok(nail.loc![2] + 0.1 - 0.015 > 0.04, 'after the hit the nail head stays proud of the top sheet');
  for (const b of s.beats) assert.ok(b.shot.fstop! >= 4 || (b.shot.lens ?? 35) < 85 || b.shot.dist > 1,`small subject stops down: ${JSON.stringify(b.shot)}`);
  // a worker between the camera and a close-up focus: the camera swings round
  const w = Plan.parse({world: 'workshop', sets: [{id: 'a', stage: 'workshop'}], props: [{id: 'box', kind: 'box', set: 'a'}, {id: 'drum', kind: 'barrel', set: 'a'}],
    beats: [{i: 1, focus: 'drum', shot: 'medium', action: 'lift', actor: 'person'}, {i: 2, focus: 'box', shot: 'close', action: 'none'}]});
  const ws = compilePlan(w, [0, 1].map(k => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS), who = ws.objects.find(o => o.id === 'a_worker')!.loc!;
  const sh = ws.beats[1].shot, f = ws.beats[1].focus!, fc = [0, 1, 2].map(j => (f[0][j] + f[1][j]) / 2);
  for (const u of [0, 1]) {
    const cam = cameraPose(sh, u).loc, d = fc.map((v, j) => v - cam[j]);
    for (const dz of [0.5, 1, 1.5]) {
      const c = [who[0], who[1], who[2] + dz], t = Math.max(0, Math.min(1, c.reduce((acc, v, j) => acc + (v - cam[j]) * d[j], 0) / d.reduce((acc, v) => acc + v * v, 0)));
      assert.ok(t >= 0.85 || Math.hypot(...c.map((v, j) => v - cam[j] - t * d[j])) >= 0.35, `worker on the camera ray: ${JSON.stringify(sh)}`);
    }
  }
});

test('blender: no empty frames - things that cannot share a base stand apart, and no other prop sits on the ray to a close-up focus', () => {
  assert.ok(rayHitsBox([0, -5, 0.5], [0, 10, 0], [[-0.1, -0.1, 0], [0.1, 0.1, 1]], 0.85) && !rayHitsBox([1, -5, 0.5], [0, 10, 0], [[-0.1, -0.1, 0], [0.1, 0.1, 1]]));
  // s3-parfume: a clock and a beaker both "on:" one bottle overlapped; the clock macro looked through the beaker glass = a grey frame
  const plan = Plan.parse({world: 'studio', sets: [{id: 's', stage: 'studio'}], props: [{id: 'bottle', kind: 'cylinder', set: 's', material: 'glass'},
    {id: 'clock', kind: 'pocket_watch', set: 's', place: 'on:bottle'}, {id: 'beaker', kind: 'cylinder', set: 's', place: 'on:bottle', material: 'glass'}, {id: 'nut', kind: 'nut', set: 's'}],
  beats: [{i: 1, focus: 'bottle', shot: 'wide', action: 'none'}, {i: 2, focus: 'clock', shot: 'macro', action: 'spin'}, {i: 3, focus: 'beaker', shot: 'close', action: 'none'}]});
  const s = compilePlan(plan, [0, 1, 2].map(k => ({start: k * 3, end: k * 3 + 3, text: 'x'})), MATERIALS), o = (id: string) => s.objects.find(x => x.id === id)!;
  assert.ok(Math.abs(o('clock').loc![0] - o('beaker').loc![0]) > 0.3, 'the beaker stands beside the bottle, not over the clock');
  const f = s.beats[1].focus!, fc = [0, 1, 2].map(j => (f[0][j] + f[1][j]) / 2);
  for (const u of [0, 1]) {
    const cam = cameraPose(s.beats[1].shot, u).loc, d = fc.map((v, j) => v - cam[j]), b = o('beaker');
    assert.ok(!rayHitsBox(cam, d, [[b.loc![0] - 0.15, -0.15, b.loc![2]], [b.loc![0] + 0.15, 0.15, b.loc![2] + 0.5]], 0.85), 'the macro sees the clock, not the beaker');
  }
});

test('blender: regression 12-01 vs the hand-made bl-window - hangar skin panels are painted white, a panel close / macro frames its hole / corner', () => {
  const plan = Plan.parse({world: 'hangar', sets: [{id: 'm', stage: 'hangar'}], props: [{id: 'window', kind: 'sheet', set: 'm', material: 'aluminium'}],
    beats: [{i: 1, focus: 'window', shot: 'close', action: 'glow'}, {i: 2, focus: 'window', shot: 'macro', action: 'cool'}]});
  const s = compilePlan(plan, [0, 1].map(k => ({start: k * 3, end: k * 3 + 3, text: 'x'})), MATERIALS);
  assert.equal(s.objects.find(o => o.id === 'window')!.material, 'paint_white');
  const width = (k: number) => s.beats[k].focus![1][0] - s.beats[k].focus![0][0];
  assert.ok(width(0) < PROPS.panel.w * 0.6 && width(1) < PROPS.panel.w * 0.35, 'framed on the hole, not the whole panel');
});

test('blender: focusAt follows a drop (`move to` from the raised spec loc onto the box) when it knows the locs', () => {
  const b = {focus: [[0, 0, 0], [1, 1, 1]] as [[number, number, number], [number, number, number]], focus_id: 'n', actions: [{id: 'n', do: 'move' as const, to: [0, 0, 0] as [number, number, number], at: [0.1, 0.4] as [number, number]}]};
  const locOf = (id: string) => id === 'n' ? [0, 0, 3] : undefined;
  assert.equal(focusAt(b, 0, locOf)[0][2], 3); // starts 3 m up
  assert.equal(focusAt(b, 1, locOf)[0][2], 0); // lands on its box
  assert.equal(focusAt(b, 0)[0][2], 0); // without locs: not followed
});

test('blender: the line shows its key object - edge lines macro a reeded coin, damage lines a clipped one, a named file replaces a hatchet, no glow blow-out', () => {
  const lines = [{text: 'How can you tell if a coin was clipped?'}, {text: 'People used to shave metal from the edges.', see: 'a file scrapes the rim'},
    {text: 'Mints added ridges.', see: 'close-up of the reeded edge'}, {text: 'You see a smooth spot where ridges should be.'}];
  const raw = Plan.parse({world: 'medieval_kitchen', sets: [{id: 't', stage: 'kitchen'}], props: [{id: 'bench', kind: 'table', set: 't'}, {id: 'coins', kind: 'coins', set: 't', place: 'on:bench'}, {id: 'file', kind: 'hatchet', set: 't'}],
    beats: [{i: 1, focus: 'coins', shot: 'wide', action: 'spin'}, {i: 2, focus: 'file', shot: 'close', action: 'hit', target: 'coins', actor: 'hand'}, {i: 3, focus: 'coins', shot: 'overhead', action: 'glow'}, {i: 4, focus: 'coins', shot: 'medium', action: 'crack'}]});
  assert.ok(lintPlan(raw, lines).some(e => /about the coin's/.test(e)));
  const p = repairPlan(raw, lines), kindOf = (id?: string) => p.props.find(x => x.id === id)?.kind;
  assert.deepEqual(lintPlan(p, lines), []);
  assert.equal(kindOf(p.beats[1].focus), 'file'); // the named tool, not the hatchet stand-in
  assert.ok(!p.props.some(x => x.kind === 'hatchet'), 'the replaced stand-in is gone');
  assert.equal(kindOf(p.beats[1].target), 'coin');
  assert.ok(['macro', 'close'].includes(p.beats[2].shot) && kindOf(p.beats[2].focus) === 'coin');
  assert.ok(/clip/.test(p.beats[3].focus) && kindOf(p.beats[3].focus) === 'coin');
  assert.ok(p.props.filter(x => x.kind === 'coin').every(x => x.place === 'on:bench'), 'added coins lie on the table');
  const s = compilePlan(p, [0, 1, 2, 3].map(k => ({start: k * 3, end: k * 3 + 3, text: lines[k].text})), MATERIALS);
  assert.ok(s.objects.some(o => o.part === 'coin' && o.clip) && s.objects.some(o => o.part === 'coin' && !o.clip && o.count === 120));
  assert.ok(s.objects.filter(o => ['coin', 'coins'].includes(o.part)).every(o => o.material === 'aluminium'), 'one coin metal for the stack and the single coins');
  assert.ok(s.beats.every(b => (b.actions ?? []).every(a => a.do !== 'glow' || (a.to as number) <= 4)));
  assert.ok(!s.objects.some(o => o.part === 'crack'), 'no crack bar floating over a standing coin');
});

test('blender: set dressing - kit models behind the planned props, inside the set, overlapping nothing; none in the studio or a comedy plan', () => {
  const mk = (world: string, stage: string) => compilePlan(Plan.parse({world, sets: [{id: 's', stage}], props: [{id: 'jar1', kind: world === 'lab' ? 'beaker' : 'box', set: 's'}, {id: 'b2', kind: world === 'lab' ? 'perfume' : 'box', set: 's'}],
    beats: [{i: 1, focus: 'jar1', shot: 'medium', action: 'spin'}, {i: 2, focus: 'b2', shot: 'close', action: 'spin'}]}), [0, 1].map(k => ({start: k * 3, end: k * 3 + 3, text: 'x'})), MATERIALS);
  const s = mk('lab', 'lab'), dress = s.objects.filter(o => o.id.startsWith('dress_')), props = s.objects.filter(o => ['jar1', 'b2'].includes(o.id));
  assert.ok(dress.length >= 2, 'the counter is dressed');
  for (const d of dress) assert.ok(props.every(p => d.loc![1] > p.loc![1]), `${d.id} stands behind the props`);
  for (const [i, a] of dress.entries()) for (const b of dress.slice(i + 1)) assert.ok(Math.hypot(a.loc![0] - b.loc![0], a.loc![1] - b.loc![1]) > 0.05, `${a.id} / ${b.id} overlap`);
  assert.equal(mk('studio', 'studio').objects.filter(o => o.id.startsWith('dress_')).length, 0);
});

test('blender: world lab - perfume / chemistry topics get the lab counter with glass parts and CC0 lab models, not primitives on a void', () => {
  assert.equal(worldFor([{text: 'How is perfume made?'}, {text: 'A few drops of essential oil.'}])?.world, 'lab');
  const plan = Plan.parse({world: 'lab', sets: [{id: 'b', stage: 'lab'}], props: [{id: 'bottle', kind: 'perfume', set: 'b'}, {id: 'oil', kind: 'dropper', set: 'b', color: [1, 0.5, 0.1]}, {id: 'set', kind: 'chemistry_set', set: 'b'}],
    beats: [{i: 1, focus: 'bottle', shot: 'wide', action: 'none'}, {i: 2, focus: 'oil', shot: 'close', action: 'drop'}, {i: 3, focus: 'set', shot: 'medium', action: 'none'}]});
  const lines = [{text: 'How is perfume made?'}, {text: 'A drop of oil.'}, {text: 'Chemistry.'}];
  assert.deepEqual(lintPlan(repairPlan(plan, lines), lines, catalog().map(a => a.name)), []);
  const s = compilePlan(plan, [0, 1, 2].map(k => ({start: k * 3, end: k * 3 + 3, text: 'x'})), MATERIALS), o = (id: string) => s.objects.find(x => x.id === id)!;
  assert.deepEqual([o('b_stage').preset, o('bottle').part, o('oil').part, o('set').asset], ['lab', 'perfume', 'dropper', 'chemistry_set']);
});

test('blender: hand-made spec ideas as defaults - layered sheets, flat focus from above, window panel with hole + rivet rows, stress hot spots, flex not flip, skin close on a plane, fly-in opener', () => {
  const plan = Plan.parse({world: 'hangar', sets: [{id: 'h', stage: 'hangar'}], props: [{id: 'jet', kind: 'airplane', set: 'h'}, {id: 'window', kind: 'sheet', set: 'h'},
    {id: 'skin', kind: 'sheet', set: 'h'}, {id: 'skin_top', kind: 'sheet', set: 'h', place: 'on:skin'}],
  beats: [{i: 1, focus: 'jet', shot: 'close', action: 'none'}, {i: 2, focus: 'window', shot: 'close', action: 'glow'}, {i: 3, focus: 'window', shot: 'macro', action: 'cool'},
    {i: 4, focus: 'window', shot: 'medium', action: 'tilt'}, {i: 5, focus: 'jet', shot: 'wide', action: 'grow'}, {i: 6, focus: 'jet', shot: 'overhead', action: 'grow'}]});
  const s = compilePlan(plan, [0, 1, 2, 3, 4, 5].map(k => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS), o = (id: string) => s.objects.find(x => x.id === id)!;
  assert.deepEqual([o('skin_top').material, o('skin').material], ['paint_white', 'primer']);
  assert.ok(o('window_cut') && o('window').rivets, 'a "window" sheet is a panel with a square opening and rivet rows');
  assert.equal(s.objects.filter(x => /^window_hot2_/.test(x.id)).length, 4); // hot spots at the four corners, not a red slab
  assert.ok(!s.beats[1].actions!.some(a => a.id === 'window' && a.do === 'glow') && s.beats[2].actions!.some(a => a.do === 'vanish' && /^window_hot2_/.test(a.id)));
  assert.ok(s.beats[1].shot.pitch! >= 40 && s.beats[3].shot.pitch! >= 40, 'flat focus seen from above');
  const flex = s.beats[3].actions!.filter(a => a.id === 'window' && a.do === 'rotate').map(a => a.by![1]);
  assert.deepEqual(flex, [12, -12]); // flexes and settles, never stands on edge
  const jet = o('jet').loc!, t0 = s.beats[0].shot.target;
  assert.ok(Math.abs(t0[1] - (jet[1] - 1.87)) < 0.01 && s.beats[0].shot.dist < 30, `close on the plane = its window belt: ${JSON.stringify(s.beats[0].shot)}`);
  assert.ok(s.beats[0].intro && s.beats[0].intro.dist > s.beats[0].shot.dist * 3, 'the opener flies in');
  assert.ok(!s.beats[5].actions?.some(a => a.do === 'grow') && s.beats[5].actions!.some(a => a.id === 'jet' && a.do === 'scale'), 'a plane on screen swells, it does not re-grow');
});

test('blender: a wide shot frames the place - aimed at the set centre with the focus on a vertical third (aimed at the prop it read as a medium)', () => {
  const plan = Plan.parse({world: 'workshop', sets: [{id: 'bench', stage: 'workshop'}],
    props: ['box', 'hammer', 'barrel', 'crate', 'nail'].map((k, j) => ({id: `p${j}`, kind: k, set: 'bench'})),
    beats: [{i: 1, focus: 'p4', shot: 'wide', action: 'none'}, {i: 2, focus: 'p0', shot: 'close', action: 'none'}, {i: 3, focus: 'p0', shot: 'wide', action: 'none'}]});
  const s = compilePlan(plan, [0, 1, 2].map(k => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS);
  for (const [k, id] of [[0, 'p4'], [2, 'p0']] as const) {
    const o = s.objects.find(x => x.id === id)!, q = project(s.beats[k].shot, [o.loc![0], o.loc![1], s.beats[k].shot.target[2]])!;
    assert.ok(Math.abs(Math.abs(q[0]) - 1 / 3) < 0.08, `beat ${k + 1}: focus at x ${q[0]}, not on a third`);
    assert.ok(Math.abs(project(s.beats[k].shot, [0, o.loc![1], 0])![0]) < 0.9, 'set centre in frame');
  }
});

test('blender: prop shake lines scale with the frame - thin arcs that fit a wide shot, none on a close-up where they would cover the prop', () => {
  const plan = Plan.parse({world: 'workshop', sets: [{id: 'bench', stage: 'workshop'}], props: [{id: 'drum', kind: 'barrel', set: 'bench'}, {id: 'crate', kind: 'crate', set: 'bench'}],
    beats: [{i: 1, focus: 'drum', shot: 'low', action: 'shake'}, {i: 2, focus: 'drum', shot: 'close', action: 'shake'}]});
  const s = compilePlan(plan, [0, 1].map(k => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS);
  const wide = s.objects.find(o => o.id === 'drum_fx1')!, view = s.beats[0].shot.dist * 20.25 / s.beats[0].shot.lens!;
  assert.ok(wide && wide.radius! * 2.88 <= view * 0.95 + 1e-3 && Math.abs(wide.thickness! - view * 0.003) < 2e-3, JSON.stringify({wide, view}));
  assert.ok(!s.objects.some(o => o.id === 'drum_fx2') && !s.beats[1].actions!.some(a => a.id === 'drum_fx2'));
  assert.ok(s.beats[1].actions!.some(a => a.id === 'drum' && a.do === 'shake') && s.beats[1].shot.shake);
});

test('blender: wide shots per world - the focus sits below the frame centre (no empty lower half of floor), horizon pitch 12, the kitchen camera under its ceiling', () => {
  const kits: Record<string, string[]> = {medieval_kitchen: ['meat', 'bread'], workshop: ['nut', 'screw'], hangar: ['panel', 'sheet'], street: ['building', 'car'], mountain: ['cabin', 'tree'], bunker: ['door', 'crate']};
  for (const [world, kinds] of Object.entries(kits)) {
    const s = compilePlan(Plan.parse({world, sets: [{id: 'a', stage: 'studio'}], props: kinds.map((kind, j) => ({id: `p${j}`, kind, set: 'a'})),
      beats: [{i: 1, focus: 'p0', shot: 'wide', action: 'still'}]}), [{start: 0, end: 3, text: 'x'}], MATERIALS);
    const sh = s.beats[0].shot, o = s.objects.find(x => x.id === 'p0')!, q = project(sh, [o.loc![0], o.loc![1], o.loc![2]])!;
    assert.equal(sh.pitch, 12, world);
    assert.ok(q[1] < -0.1 && q[1] > -0.8, `${world}: focus base at y ${q[1]} (want the lower part of the frame, not the centre)`);
    if (world === 'medieval_kitchen') assert.ok(sh.target[2] + sh.dist * Math.sin(12 * Math.PI / 180) <= 2.75, 'kitchen camera under the ceiling');
  }
});

test('blender: light preset per world -catalog HDRI reflections, AgX look and exposure reach the spec; the street keeps its golden hour', () => {
  const hdri = new Set(catalog().filter(a => a.kind === 'hdri').map(a => a.name));
  for (const [w, l] of Object.entries(LOOK)) assert.ok(!l.reflect || hdri.has(l.reflect), `${w}: ${l.reflect} is not a catalog HDRI`);
  const one = (world: string, kind: string) => compilePlan(Plan.parse({world, sets: [{id: 'a', stage: 'studio'}], props: [{id: 'p', kind, set: 'a'}], beats: [{i: 1, focus: 'p', shot: 'medium', action: 'none'}]}), [{start: 0, end: 2, text: 'x'}], MATERIALS).world!;
  assert.deepEqual([one('bunker', 'crate').reflect, one('bunker', 'crate').exposure, one('bunker', 'crate').look], ['foundry', -0.5, 'AgX - High Contrast']);
  assert.equal(one('studio', 'nut').reflect, 'studio_small');
  assert.equal(one('street', 'hydrant').reflect, 'venice_sunset');
  assert.deepEqual([one('hangar', 'panel').look, one('hangar', 'panel').sun_color], ['AgX - High Contrast', [0.78, 0.87, 1]]); // cold high windows
  assert.deepEqual([one('medieval_kitchen', 'meat').reflect, one('medieval_kitchen', 'meat').exposure], ['interior_warm', -0.4]); // warm hearth, dark corners
});

test('blender: weight - gags land 0.4 s before the line ends (reaction hold), prop moves ease with weight, a rider on a moving prop follows it', () => {
  const p = structuredClone(EXAMPLE_COMEDY) as unknown as Plan;
  p.beats[2].hero!.gag = 'squash'; p.props.push({id: 'cask', kind: 'barrel', set: 'crossing', place: 'on:bus'});
  const s = compilePlan(Plan.parse(p), p.beats.map((_, k) => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS);
  for (const k of [2, 4]) for (const a of s.beats[k].actions!.filter(a => a.id === 'hero' && !['place', 'play', 'show'].includes(a.do))) assert.ok(a.at![1] <= 0.8 + 1e-9, `beat ${k + 1} ${a.do} ${a.at}`);
  assert.equal(s.beats[2].actions!.find(a => a.do === 'squash')!.ease, 'weight');
  assert.equal(s.beats[5].actions!.find(a => a.id === 'bus' && a.do === 'move')!.ease, 'weight');
  assert.equal(s.objects.find(o => o.id === 'cask')!.follow, 'bus');
});

test('blender: camera grammar at spec level (A4.17) - never static > 1.5 s, cut on a prop action; compile passes it', () => {
  const sh = {target: [0, 0, 0] as [number, number, number], dist: 2};
  const g = cameraGrammar({beats: [
    {start: 0, end: 4, shot: {...sh, orbit: 0, drift: 0}}, // locked off, nothing moves: error
    {start: 4, end: 8, shot: {...sh, orbit: 0, drift: 0}, actions: [{id: 'a', do: 'spin', at: [0.2, 0.9]}]}, // a prop action carries it
    {start: 8, end: 10, shot: {...sh, orbit: 8}, actions: [{id: 'a', do: 'rotate', at: [0, 0.3]}]}, // opens on an action but glides in: warning
    {start: 10, end: 12, move: 'cut', shot: {...sh, orbit: 8}, actions: [{id: 'a', do: 'rotate', at: [0, 0.3]}, {id: 'h', do: 'play', at: [0, 0.05]}]},
    {start: 12, end: 18, shot: {...sh, orbit: 0, drift: 0}, intro: {...sh, dist: 6}}]}); // an establishing move
  assert.deepEqual(g.errors.map(e => e.split(':')[0]), ['beat 1']);
  assert.deepEqual(g.warnings.map(e => e.split(':')[0]), ['beat 3']);
  // compile: a long still macro gets enough orbit, a line that opens on a drop cuts in
  const plan = Plan.parse({world: 'workshop', sets: [{id: 's', stage: 'workshop'}], props: [{id: 'n', kind: 'nail', set: 's'}, {id: 'w', kind: 'wrench', set: 's'}],
    beats: [{i: 1, focus: 'n', shot: 'macro', action: 'still'}, {i: 2, focus: 'n', shot: 'close', action: 'drop'}]});
  const s = compilePlan(plan, [{start: 0, end: 9, text: 'A nail.'}, {start: 9, end: 12, text: 'It drops.'}], MATERIALS, {cutSec: 0});
  assert.deepEqual(cameraGrammar(s), {errors: [], warnings: []});
  assert.ok(Math.abs(s.beats[0].shot.orbit!) > 4 && s.beats[1].move === 'cut');
});

test('blender: camera grammar - push-in on a reveal, slow orbit on wide, whip into a gag, shallow focus close / deep focus wide', () => {
  const p = structuredClone(EXAMPLE_COMEDY) as unknown as Plan; p.beats[0].action = 'appear';
  const s = compilePlan(Plan.parse(p), p.beats.map((_, k) => ({start: k * 2, end: k * 2 + 2, text: 'x'})), MATERIALS);
  assert.equal(s.beats[0].shot.drift, 0.25);
  assert.equal(s.beats[1].shot.orbit, 16); assert.equal(s.beats[1].shot.fstop, 8);
  assert.equal(s.beats[2].move, 'whip'); // tumble gag, same set
  assert.ok(s.beats[6].shot.fstop! < 2.5);
});

test('blender: every PROPS model is in the asset catalog', async () => {
  const {catalog} = await import('./assets.js');
  const names = new Set(catalog().map(a => a.name));
  for (const [k, v] of Object.entries(PROPS)) if ('asset' in v) assert.ok(names.has(v.asset), `${k}: ${v.asset}`);
});

test('blender: planSpec retries once with the validation error, then compiles', async () => {
  const prompts: string[] = [];
  const chat = async (o: {messages: {content: string}[]}) => { prompts.push(o.messages.at(-1)!.content); return prompts.length === 1 ? '{"props": []}' : JSON.stringify({world: 'studio', sets: [{id: 'desk', stage: 'studio'}], props: [{id: 'phone', kind: 'device', set: 'desk'}], beats: ['close', 'wide', 'macro'].map((shot, k) => ({i: k + 1, focus: 'phone', shot, action: 'appear'}))}); };
  const {spec} = await planSpec(beats, {chat, assets: ['man'], cutSec: 0});
  assert.deepEqual(spec.beats.map(b => b.move), ['glide', 'cut', 'cut']); // cutSec 0: one continuous camera, but a line opening on "appear" cuts on it (A4.17)
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /invalid/);
  assert.match(prompts[0], /exactly 3 beats/);
  assert.ok(spec.objects.some(o => o.part === 'stage' && o.preset === 'studio'));
  assert.equal(spec.beats.length, 3);
  await assert.rejects(planSpec(beats, {chat: async () => 'nope'}), /3D plan failed/);
  // lint gate: a parseable plan that keeps a lint error (no world) is never returned
  await assert.rejects(planSpec(beats, {chat: async () => JSON.stringify({sets: [{id: 'desk', stage: 'studio'}], props: [{id: 'p', kind: 'device', set: 'desk'}], beats: ['close', 'wide', 'macro'].map((shot, k) => ({i: k + 1, focus: 'p', shot, action: 'appear'}))})}), /lint gate.*no "world"/);
});

test('blender: the planner never falls back to the local model, and every line needs a beat', () => {
  assert.throws(() => planEnv({}), /cloud LLM/);
  assert.equal(planEnv({LLM_PROVIDER: 'groq'}).LLM_NO_LOCAL, '1');
  assert.equal(planEnv({BLENDER_PLAN_LOCAL: '1'}).LLM_NO_LOCAL, undefined);
  const plan = Plan.parse({sets: [{id: 'a', stage: 'studio'}], props: [{id: 'p', kind: 'box', set: 'a'}], beats: [{i: 1, focus: 'p', shot: 'wide', action: 'none'}]});
  assert.ok(lintPlan(plan, [{text: 'one'}, {text: 'two'}]).some(e => /line 2 has no beat/.test(e)));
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
