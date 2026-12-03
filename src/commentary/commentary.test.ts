import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {flatItems, framing, hasFootage, isoSec, mixCount, rankSources, rankPeeked, strike, thirdParty, type Peek} from './source.js';
import {bestMoments, describePrompt, mixLists, parseDescribe, pieces, peekVideo, statsOf, stopScore, strongest, subjectX, type Shot} from './shots.js';

test('A5.21 stopScore on ffmpeg fixtures: a moving colourful clip beats a static grey one; strongest + the hook shot check', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-stop-')), gen = (src: string, f: string) => spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', src, '-t', '2', '-pix_fmt', 'yuv420p', path.join(tmp, f)]);
  try {
    gen('color=c=gray:s=320x180:r=30', 'flat.mp4'); gen('testsrc2=s=320x180:r=30', 'busy.mp4');
    const flat = statsOf(path.join(tmp, 'flat.mp4'), 0, 2), busy = statsOf(path.join(tmp, 'busy.mp4'), 0, 2);
    assert.ok(flat.motion < 1 && flat.colour < 2, JSON.stringify(flat));
    assert.ok(stopScore(busy) > stopScore(flat) + 3, `${stopScore(busy)} vs ${stopScore(flat)}`);
    assert.equal(stopScore(flat), 0);
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
  assert.equal(stopScore({motion: 30, contrast: 200, colour: 60}), 10);
  const sh = (n: number, stop: number): Shot => ({n, start: n * 3, end: n * 3 + 3, desc: `shot ${n}`, x: 0.5, text: false, quality: 7, stop});
  const shots = [1, 2, 3, 4, 5, 6].map(n => sh(n, n === 5 ? 8 : 2));
  assert.equal(strongest(shots)?.n, 5);
  const line = (k: number[]) => ({say: 'Why does this happen here at all?', shots: k, fact: '-', quote: '-'});
  assert.match(shotErrors([line([1]), line([2])], shots).join(), /line 1: the hook's shots are weak \(stop 2\); .*S5 \(stop 8\)/);
  assert.ok(!shotErrors([line([5]), line([2])], shots).some(e => /hook/.test(e)));
});
import {byReview} from './review.js';
import {crop916, segmentsFor} from './cli.js';
import {shotErrors, parseLinesCm, checkLines, mixNote} from '../draft/commentary.js';

test('checkLines: a spent Groq quota moves sentence + mute to the local judge, which is named on both verdicts', async () => {
  const groq = {messages: {create: async () => { throw new Error('Groq free quota reached for every model, try later'); }}};
  const local = {messages: {create: async () => ({content: [{type: 'text', text: '{"hook_question":"Why?","summary":"Sand holds the shape.","answers_hook":true,"one_takeaway":true,"score":8,"invisible":[]}'}]})}};
  const r = await checkLines(groq, [{say: 'Why does it work?', shots: [1], fact: '-', quote: '-'}], [], [], [], {fallback: {client: local, model: 'ollama:qwen2.5:7b'}});
  assert.deepEqual([r.sentence.ok, r.sentence.model, r.mute.score, r.mute.model], [true, 'ollama:qwen2.5:7b', 8, 'ollama:qwen2.5:7b']);
});

test('mixNote: a --mix shot list tells the writer every clip, its S-range and the linking shape; one source says nothing', () => {
  const sh = (n: number, v?: string, text = false) => ({n, start: 0, end: 2, desc: 'd', x: 0.5, text, quality: 7, v});
  const note = mixNote([sh(1, 'a'), sh(2, 'a'), sh(3, 'b', true), sh(4, 'b'), sh(5, 'c', true)]);
  assert.match(note, /2 different clips/); assert.match(note, /clip A = S1-S2, clip B = S4-S4/); assert.match(note, /EVERY clip/);
  assert.equal(mixNote([sh(1), sh(2)]), '');
});

test('byReview: approved > unreviewed > rejected (dropped), rank order kept inside a group', () => {
  const xs = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(byReview(xs, {d: 'approved', b: 'rejected', e: 'approved'}, x => x), ['d', 'e', 'a', 'c']);
  assert.deepEqual(byReview(xs, {}, x => x), xs);
});

test('flatItems: yt-dlp web-search entries rank like API items (quota-free fallback), bad ids / no duration dropped', () => {
  const r = rankSources(flatItems([{id: 'abcdefghijk', title: 'Pepper harvest in action', channel: 'Farm', channel_id: 'UC1', duration: 95.4, view_count: 1000}, {id: 'bad', duration: 50}, {id: 'abcdefghijl', title: 'live'}]));
  assert.deepEqual(r.map(s => [s.videoId, s.durSec, s.views, s.channel]), [['abcdefghijk', 95, 1000, 'Farm']]);
});

test('isoSec parses YouTube durations', () => {
  assert.equal(isoSec('PT1M5S'), 65);
  assert.equal(isoSec('PT1H'), 3600);
  assert.equal(isoSec('bad'), 0);
});

test('rankSources keeps only CC, flat, 20 s - 15 min videos and prefers raw footage', () => {
  const v = (id: string, title: string, o: any = {}) => ({id, snippet: {title, channelTitle: 'c', channelId: 'x'}, contentDetails: {duration: 'PT2M', definition: 'hd', ...o.cd}, statistics: {viewCount: '1000'}, status: {license: o.lic ?? 'creativeCommon'}});
  const r = rankSources([v('a', 'Canal lock explained #shorts'), v('b', 'Canal lock time lapse'), v('c', 'Lock', {lic: 'youtube'}), v('d', 'Lock 360', {}), v('e', 'Long', {cd: {duration: 'PT1H'}}), v('f', 'VR tour', {cd: {projection: '360'}})]);
  assert.deepEqual(r.map(s => s.videoId), ['b', 'a']);
  assert.match(r[0].license, /CC BY/);
});

test('subjectX: the 9:16 window goes where things move (a pan does not count), in a still shot where the detail is', () => {
  const W = 96, H = 54, frame = (f: (x: number, y: number) => number) => Uint8Array.from({length: W * H}, (_, i) => f(i % W, Math.floor(i / W)));
  const blob = (cx: number) => frame((x, y) => (Math.hypot(x - cx, y - 27) < 8 ? 220 : 40));
  assert.ok(Math.abs(subjectX(blob(70), blob(76), W, H) - 0.76) < 0.1); // something moving on the right
  const pan = (o: number) => frame((x, y) => ((x + o) * 7 + y * 3) % 256), still = frame((x, y) => (x < 30 ? ((x * 37 + y * 11) % 2) * 200 : 90));
  assert.ok(subjectX(still, still, W, H) < 0.35); // no motion: the textured left third
  assert.ok(Math.abs(subjectX(pan(0), pan(3), W, H) - 0.5) < 0.35); // a pan everywhere: no runaway to an edge
  assert.equal(subjectX(new Uint8Array(W * H), new Uint8Array(W * H), W, H), 0.5); // a flat grey frame: the middle
});

test('shot descriptions: subject + concrete action + the other objects; vague verbs banned in the prompt; old answers still parse', () => {
  assert.match(describePrompt(2), /never "operates"/);
  assert.equal(parseDescribe({objects: ['orange glowing metal', 'large green press', 'large green press', 'black pipes'], subject: 'orange glowing metal', action: 'is squashed flat by the press.', quality: 8}).desc,
    'orange glowing metal is squashed flat by the press; also large green press, black pipes');
  assert.equal(parseDescribe({shot: 'Worker operates press.', x: 0.3, quality: 7}).desc, 'Worker operates press');
  assert.equal(parseDescribe({subject: 'crucible', action: 'tips over', text: true}).text, true);
});

test('bestMoments: top usable shots by scroll-stop, never neighbours; framing: vertical / 1080p+ sources rank higher; hasFootage', () => {
  const sh = (n: number, stop: number, o: Partial<Shot> = {}): Shot => ({n, start: n, end: n + 1, desc: '', x: 0.5, text: false, quality: 7, stop, motion: stop, ...o});
  assert.deepEqual(bestMoments([sh(1, 2), sh(2, 9), sh(3, 8.5), sh(4, 7, {text: true}), sh(5, 6), sh(6, 5, {quality: 2}), sh(7, 4)]).map(s => s.n), [2, 5, 7]);
  assert.deepEqual([framing({w: 1080, h: 1920}), framing({w: 1920, h: 1080}), framing({w: 854, h: 480}), framing({})], [3, 1, -2, 0]);
  const c = (id: string, stop: number) => ({videoId: id, url: '', title: id, channel: '', channelUrl: '', license: '', durSec: 60, views: 1, score: 5, stop});
  assert.deepEqual([hasFootage([c('a', 9)]), hasFootage([c('a', 9), c('b', 7), c('c', 6)]), hasFootage([c('a', 5), c('b', 5), c('c', 4), c('d', 5)]), hasFootage(Array.from({length: 12}, (_, i) => c(`x${i}`, 5)))], [false, true, false, true]); // 4 debates at 5: none; 12 real clips the judge left at 5: footage
});

test('pieces merges short shots and splits long ones', () => {
  assert.deepEqual(pieces([0.5, 4, 11], 12), [[0, 4], [4, 7.5], [7.5, 11], [11, 12]]);
  assert.equal(pieces(Array.from({length: 99}, (_, i) => i * 1.5 + 1.5), 150, 10).length, 10);
});

test('crop916 centres the 9:16 window on the subject and stays inside the frame', () => {
  assert.equal(crop916(1920, 1080, 0.5), 'crop=606:1080:657:0');
  assert.equal(crop916(1920, 1080, 0), 'crop=606:1080:0:0');
  assert.equal(crop916(1920, 1080, 1), 'crop=606:1080:1314:0');
  assert.equal(crop916(1080, 1920, 0.2), 'crop=1080:1920:0:0');
});

test('thirdParty: descriptions that credit a viewer / another filmer', () => {
  assert.equal(thirdParty('NEW: Video being sent in from Josh F. shows just how quickly'), 'sent in');
  assert.equal(thirdParty('Close range video from Union Lake.\n\n📸Michael Taylor Stewart'), '📸Michael Taylor');
  assert.equal(thirdParty('Geldingadalsgos eruption 📸Mavic 3 Pro'), '');
  assert.equal(thirdParty('Footage courtesy of NOAA'), 'Footage courtesy');
  assert.equal(thirdParty('Time Lapse of the 05-27-15 Canadian Texas Tornado'), '');
  assert.equal(thirdParty('Our process of closed-impression die forging. Video from our plant in Trenton.'), '');
});

test('mixLists renumbers shots across sources and tags each with its video; segments keep the tag', () => {
  const sh = (n: number, start: number) => ({n, start, end: start + 2, desc: 'd', x: 0.5, text: false, quality: 8});
  const m = mixLists([{videoId: 'A', file: 'a', w: 1920, h: 1080, shots: [sh(1, 0), sh(2, 2)]}, {videoId: 'B', file: 'b', w: 1080, h: 1920, shots: [sh(1, 5)]}]);
  assert.deepEqual(m.shots.map(s => [s.n, s.v, s.start]), [[1, 'A', 0], [2, 'A', 2], [3, 'B', 5]]);
  assert.deepEqual(segmentsFor([m.shots[2]], 2).map(g => g.v), ['B']);
});

test('segmentsFor splits a beat evenly over its shots', () => {
  const s = (n: number, start: number) => ({n, start, end: start + 2, desc: 'd', x: 0.4, text: false, quality: 8});
  assert.deepEqual(segmentsFor([s(1, 3), s(2, 10)], 3), [{start: 3, len: 1.5, x: 0.4, z: 1}, {start: 10, len: 1.5, x: 0.4, z: 1.25}]);
  // ref B pace: a 4.8 s share of one 6 s shot at cut 1.2 -> 4 jump cuts spread over the shot, wide / punch-in alternating
  const long = segmentsFor([{...s(1, 0), end: 6}], 4.8, 1.2);
  assert.deepEqual(long.map(g => [Math.round(g.start * 10) / 10, g.len, g.z]), [[0, 1.2, 1], [1.6, 1.2, 1.25], [3.2, 1.2, 1], [4.8, 1.2, 1.25]]);
  assert.equal(crop916(1920, 1080, 0.5, 1.25), 'crop=486:864:717:108');
});

import {bestStarts, cutMotion} from './cli.js';
test('bestStarts cuts on motion: the busiest non-overlapping windows, in time order, null when they do not fit', () => {
  const p = [0, 0, 0, 9, 9, 9, 0, 0, 0, 0, 5, 5, 5, 0]; // 6 fps
  assert.deepEqual(bestStarts(p, 10, 0.5, 2), [10.5, 11.67]); // windows of 3 frames at index 3 (9s) and 10 (5s)
  assert.equal(bestStarts(p, 0, 1.5, 3), null);
  assert.deepEqual(cutMotion(p, 10, 10.5, 0.5), {motion: 9, peak: 9}, 'a chosen start sits on the peak');
  assert.deepEqual(cutMotion(p, 10, 11, 0.5), {motion: 0, peak: 9}, 'a dead moment');
});

import {rejectReason, discoverRank, tooStatic, notOriginal, BLOCKED, QUERY_PROMPT, STOP_PROMPT} from './source.js';
test('discovery: hard rejects, the scroll-stop score, static sources', () => {
  const s = {videoId: 'a', url: '', title: 'Molten aluminium pour', channel: 'c', channelUrl: '', license: '', durSec: 60, views: 1, score: 5, definition: 'hd'};
  assert.equal(rejectReason(s), '');
  assert.match(rejectReason({...s, title: 'Foundry podcast ep 3'}), /talking head/);
  assert.equal(rejectReason({...s, definition: 'sd'}), 'below HD');
  // 12-02 discovery runs (glassblowing, gold, tornado, car crusher): what topped the lists and must not
  assert.match(rejectReason({...s, title: "How it's Made: Hand Pipes", channel: 'Smoke Cartel'}), /paraphernalia/);
  assert.match(rejectReason({...s, title: 'How Is Glass Made? Fun Science Video for Kids'}), /kids/);
  assert.match(rejectReason({...s, title: 'Extreme Doodles Car Crusher Machine'}), /cartoon|animation/);
  assert.match(rejectReason({...s, title: 'Glassblowing 101: The slide.'}), /lesson/);
  assert.match(rejectReason({...s, title: 'Is Arizona Eagle Mining The Next Big Gold Play?', channel: 'Business Television'}), /investor/);
  assert.match(rejectReason({...s, title: 'Weatherman Nate caught a tornado on the street cam of Tupelo'}), /broadcast/);
  assert.match(rejectReason({...s, title: 'Rare Fire Tornado Videos Caught On Camera 2021'}), /listicle/);
  assert.equal(rejectReason({...s, title: 'DIRECT HIT!! MASSIVE TORNADO IN JONESBORO, AR. 2020'}), ''); // loud is not fake
  assert.equal(rejectReason({...s, title: 'World-class glass furnace pour'}), '');
  assert.match(QUERY_PROMPT, /archive film/); assert.match(STOP_PROMPT('x'), /physically impossible/);
  assert.equal(discoverRank(s, 10), 8);
  assert.equal(discoverRank(s, undefined), 5);
  assert.equal(tooStatic([2, 3, 4, 30]), true);
  assert.equal(tooStatic([8, 20, 25]), false);
});

test('vision peek: rankPeeked picks by the frames, drops games, foreign watermarks, low scroll-stop', () => {
  const src = (title: string, score = 5) => ({videoId: title, url: '', title, channel: 'Mill Co', channelUrl: '', license: '', durSec: 60, views: 1, score});
  const pk = (o: Partial<Peek>): Peek => ({real: true, stop: 6, logo: '', what: 'x', model: 'stub', ...o});
  const logs: string[] = [];
  const r = rankPeeked([
    {src: src('Hot Steel Transform', 9), motion: [10, 10, 10], peek: pk({stop: 2, what: 'a lathe turns a roll'})},
    {src: src('lava in water', 8), motion: [20, 20, 20], peek: pk({real: false, what: 'Minecraft'})},
    {src: src('reupload'), motion: [20, 20, 20], peek: pk({logo: '@machinesdaily'})},
    {src: src('own logo'), motion: [12, 12, 12], peek: pk({stop: 7, logo: 'MILL CO'})},
    {src: src('rebar mill', 1), motion: [25, 25, 25], peek: pk({stop: 9})},
  ], m => logs.push(m));
  assert.deepEqual(r.map(x => x.src.title), ['rebar mill', 'own logo']);
  assert.equal(logs.length, 3);
  const spice = {src: src('spice market'), motion: [5, 5, 5], peek: pk({stop: 0})};
  assert.deepEqual(rankPeeked([spice]).length, 0);
  assert.deepEqual(rankPeeked([spice], undefined, new Set(['spice market'])).map(x => x.src.title), ['spice market'], 'a human approval beats a low peek');
});

test('vision peek: scroll-stop strength (action, surprise, scale, measured motion) beats a better title score', () => {
  const src = (title: string, score: number) => ({videoId: title, url: '', title, channel: 'C', channelUrl: '', license: '', durSec: 60, views: 1, score});
  const pk = (o: Partial<Peek>): Peek => ({real: true, stop: 6, logo: '', what: 'x', model: 'stub', ...o});
  const calm = {src: src('calm drizzle, viral title', 9), motion: [8, 8, 8], peek: pk({action: 2, surprise: 3, scale: 2})};
  const storm = {src: src('supercell', 2), motion: [8, 8, 8], peek: pk({action: 9, surprise: 8, scale: 10})};
  const moving = {src: src('same peek, moving', 2), motion: [28, 28, 28], peek: pk({action: 2, surprise: 3, scale: 2})};
  assert.ok(strike(storm) > strike(calm) + 5, 'surprise + scale + action outweigh the title score');
  assert.ok(strike(moving) > strike(calm), 'measured motion counts');
  assert.equal(strike({...calm, peek: pk({})}), strike({...calm, peek: pk({action: 6, surprise: 6, scale: 6})}), 'an old peek without the parts counts them as stop');
  assert.deepEqual(rankPeeked([calm, moving, storm]).map(x => x.src.title), ['supercell', 'same peek, moving', 'calm drizzle, viral title']);
  // one strong source clearly ahead plays alone; close ones mix, a weak tail is left out
  const strong = {src: src('supercell 2', 2), motion: [28, 28, 28], peek: pk({stop: 9, action: 9, surprise: 9, scale: 10})};
  assert.equal(mixCount(rankPeeked([strong, calm, moving]), 3), 1);
  assert.equal(mixCount(rankPeeked([strong, {...strong, src: src('twin', 2)}, calm]), 3), 2);
  assert.equal(mixCount([storm], 3), 1);
});

test('peekVideo: stubbed vision, parsed and cached per model + topic', {skip: spawnSync('ffprobe', ['-version']).status !== 0}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peek-')), f = path.join(dir, 'src.mp4');
  fs.writeFileSync(f, 'not a video');
  let calls = 0;
  const vision = async () => { calls++; return {real: true, stop: '12', logo: ' @x ', what: 'molten steel'}; };
  try {
    const p = await peekVideo(f, 'steel', {vision});
    assert.deepEqual([p.real, p.stop, p.logo, p.what], [true, 10, '@x', 'molten steel']);
    await peekVideo(f, 'steel', {vision});
    assert.equal(calls, 1, 'second peek comes from peek.json');
    await peekVideo(f, 'lava', {vision});
    assert.equal(calls, 2, 'another topic is another stop score');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('original footage?: blocklist, listicle title, upload volume, foreign watermarks, unrelated shots', () => {
  const s = {videoId: 'a', url: '', title: 'Molten aluminium pour', channel: 'RamG360', channelUrl: '', license: '', durSec: 60, views: 1, score: 5, definition: 'hd'};
  assert.match(rejectReason({...s, channel: 'the invention lab'}), /blocklisted/);
  assert.ok(BLOCKED.includes('Amazing Tech Inventions'));
  assert.match(rejectReason({...s, title: '12 Amazing Inventions You Need To See'}), /listicle/);
  assert.match(rejectReason({...s, title: '5 Terrifying Natural Disasters Caught on Camera 😳'}), /listicle/);
  assert.match(rejectReason({...s, title: 'Watch this 🫣 Most Horrific Weather Moments Caught On Security Cameras. #trending#mustwatch'}), /listicle/);
  assert.equal(rejectReason({...s, title: 'Tornado caught on camera near Union City'}), '');
  assert.match(rejectReason({...s, channelVideos: 9000}), /uploads/);
  assert.equal(rejectReason({...s, channelVideos: 300}), '');
  const same = Array.from({length: 10}, (_, i) => ({desc: `Worker pours molten aluminium into the sand mould, step ${i}`}));
  assert.equal(notOriginal(same, 'RamG360'), '');
  assert.equal(notOriginal(same.map(x => ({...x, logo: 'RamG360'})), 'RamG 360'), '');
  assert.match(notOriginal(same.map((x, i) => (i < 3 ? {...x, logo: '@machinesdaily'} : x)), 'RamG360'), /watermarks in 3 shots/);
  const mixed = ['Farmer drives tractor across wheat field', 'Robot welds car doors inside factory', 'Glassblower shapes glowing vase', 'Ship crane lifts container at harbour', 'Baker kneads dough on wooden table', 'Excavator digs trench beside road', 'Woman paints pottery bowl', 'Train crosses steel bridge over river', 'Chef slices salmon with knife', 'Drone films waterfall in jungle'].map(desc => ({desc}));
  assert.match(notOriginal(mixed, 'x'), /unrelated/);
  assert.match(notOriginal(same.map((x, i) => (i < 4 ? {desc: 'Minecraft player places a lava bucket in blocky water'} : x)), 'x'), /game/);
});

test('rankSources: a small channel with many views (outlier) and a striking title rank higher', () => {
  const v = (id: string, title: string, subs: number) => ({id, snippet: {title, channelTitle: 'c', channelId: id}, contentDetails: {duration: 'PT2M', definition: 'hd'}, statistics: {viewCount: '100000'}, status: {license: 'creativeCommon'}, _subs: subs});
  assert.deepEqual(rankSources([v('big', 'Steel mill', 5e6), v('small', 'Steel mill', 2000), v('hot', 'Molten steel pour', 5e6)]).map(s => s.videoId), ['small', 'hot', 'big']);
});

test('shotErrors: missing, unusable, reused shots and too little footage', () => {
  const shots = [1, 2, 3].map(n => ({n, start: n, end: n + 1.5, desc: 'boat in a lock', x: 0.5, text: n === 3, quality: 8}));
  const lines = parseLinesCm({lines: [{say: 'Why does the boat rise up here?', shots: [1]}, {say: 'Water pours in from below.', shots: [1, 9]}, {say: 'The gates open slowly now.', shots: [3]}, {say: 'one two three four five six seven eight nine ten eleven twelve', shots: [2]}]});
  const e = shotErrors(lines, shots).join('\n');
  assert.match(e, /line 2: shot 1 is already used/);
  assert.match(e, /line 2: shot 9 does not exist/);
  assert.match(e, /line 3: shot 3 is not usable \(burned-in text\)/);
  assert.match(e, /line 4: its shots last 1\.5 s/);
  assert.doesNotMatch(e, /^line 1/m);
  const order = (ns: number[][]) => shotErrors(ns.map(s => ({say: 'The boat moves on now.', shots: s, fact: '-', quote: '-'})), Array.from({length: 9}, (_, i) => ({n: i + 1, start: i * 3, end: i * 3 + 3, desc: 'd', x: 0.5, text: false, quality: 8}))).join('\n');
  assert.doesNotMatch(order([[9], [1], [2], [4], [3], [5]]), /jump back/, 'hook from the end + one step back is fine');
  assert.match(order([[9], [1], [4], [2], [6], [3]]), /lines 4, 6 jump back/);
});

import {parseHooks} from '../draft/commentary.js';
test('parseHooks: line 1 first, questions of max hookMaxWords (9) words, no duplicates', () => {
  assert.deepEqual(parseHooks({hooks: ['Why fish?', 'Why fish?', 'Watch this.', 'one two three four five six seven eight nine ten eleven twelve thirteen?']}, 'How does it climb?'), ['How does it climb?', 'Why fish?']);
});

import {lineChecks} from './lineChecks.js';
test('lineChecks: length, one sentence, see, numbers need a source (3d) or their own quote (commentary), shots exist', () => {
  const ok = lineChecks('commentary', ['The whole lift takes 10 to 20 minutes.'], [{see: 'boat leaves', quote: 'will usually take between 10 and 20 minutes', shots: [30]}], [30]);
  assert.deepEqual(ok, {lines: [[]], all: []});
  const bad = lineChecks('commentary', ['It takes 15 minutes. Really.', 'Go'], [{quote: 'between 10 and 20 minutes', shots: [99]}], [30]);
  assert.match(bad.lines[0].join('|'), /2 sentences.*no "see".*S99 is not.*number 15/);
  assert.match(bad.lines[1].join('|'), /1 words.*no shot/);
  assert.match(bad.all[0], /1 lines, the script has 2/);
  assert.match(lineChecks('3d', ['In 1954, a Comet broke apart.'], [{see: 'jet splits', source: '-'}]).lines[0][0], /number 1954 without a source/);
  assert.equal(lineChecks('commentary', Array(8).fill('The boat moves on.'), Array(8).fill({see: 'x', quote: '-', shots: [1]}), [1]).all[0], undefined, 'hook + payoff + 6 bare middle lines pass');
  assert.equal(lineChecks('commentary', Array(9).fill('The boat moves on.'), Array(9).fill({see: 'x', quote: '-', shots: [1]}), [1]).all[0], '7 middle lines have no quote (max 6)');
  const m = {see: 'x', quote: '-', shots: [1]}, c = lineChecks('commentary', ['Why does it rise?', 'Water fills it because the gate is lower.', 'Why? Because.'], [m, m, m], [1]);
  assert.match(c.lines[1].join('|'), /claim \("because"\) without a quote/);
  assert.doesNotMatch(c.lines[2].join('|'), /claim/, 'hook and payoff may explain');
});

test('avoidUsed: a cut overlapping footage an earlier beat plays moves to the nearer free side; other videos and free cuts untouched', async () => {
  const {avoidUsed} = await import('./cli.js');
  const used = [{start: 46.4, len: 1.5, v: 'a'}];
  assert.deepEqual(avoidUsed([{start: 46.3, len: 1.4, v: 'a'}], used).map(s => s.start), [44.95]); // back: 46.4 - 1.4 - 0.05
  assert.deepEqual(avoidUsed([{start: 47.5, len: 1.4, v: 'a'}], used).map(s => s.start), [47.95]); // forward: 46.4 + 1.5 + 0.05
  assert.deepEqual(avoidUsed([{start: 46.3, len: 1.4, v: 'b'}, {start: 10, len: 1, v: 'a'}], used).map(s => s.start), [46.3, 10]);
});

test('foreignLogo: a misread own logo is the channel\'s own; another channel\'s mark stays foreign', async () => {
  const {foreignLogo} = await import('./source.js');
  assert.equal(foreignLogo('Mo OPERATOR', 'MineOperator'), false);
  assert.equal(foreignLogo('TRENTON FORGING', 'TrentonForging'), false);
  assert.equal(foreignLogo('@viralhog', 'MineOperator'), true);
  assert.equal(foreignLogo('', 'MineOperator'), false);
});

test('dedupeShots: a reused shot leaves the later line; an emptied line takes the nearest free shot', async () => {
  const {dedupeShots} = await import('../draft/commentary.js');
  assert.deepEqual(dedupeShots([[1, 2], [1], [3, 4]], [1, 2, 3, 4, 5, 6]), [[1, 2], [5], [3, 4]]);
  assert.deepEqual(dedupeShots([[1], [1, 2]], [1, 2]), [[1], [2]]);
  assert.deepEqual(dedupeShots([[2], [3]], [2, 3]), [[2], [3]]);
});

test('shotErrors: a middle line with no fact over shots where nothing happens is sent back', () => {
  const S = (n: number, desc: string) => ({n, start: n * 3, end: n * 3 + 3, desc, x: 0.5, text: false, quality: 6, motion: 10, stop: 6});
  const shots = [S(1, 'diver dives into the water'), S(2, 'white rock stays still'), S(3, 'gold nugget rises out of the water'), S(4, 'man lifts the pan')];
  const L = (s: number[]) => ({say: 'A short spoken line about it.', shots: s, fact: '-', quote: '-'});
  assert.ok(shotErrors([L([1]), L([2]), L([3]), L([4])], shots).some(e => /line 2: its shots show nothing happening/.test(e)));
  assert.ok(!shotErrors([L([1]), L([3]), L([4]), L([2])], shots).some(e => /nothing happening/.test(e))); // the last line may rest
});
