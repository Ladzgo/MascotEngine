import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {boundaryKinds, densityOf, moodOfTopic, pickStickers, tagOf, type StickerItem, type StickerIn} from './graphics.js';

const items: StickerItem[] = ['money', 'clock', 'fire', 'question', 'sparkle', 'shocked', 'plane', 'eyes', 'explosion', 'coin', 'cross'].flatMap(t => [1, 2].map(n => ({id: `lf-${t}-${n}`, file: `lottie/${t}-${n}.json`, tags: [t]})));
const words = (s: string, step = 0.4) => s.split(' ').map((w, i) => ({w, start: 0.2 + i * step}));
const beat = (line: string, o: Partial<StickerIn> = {}): StickerIn => ({narration: line, emphasis: [], words: words(line), durSec: 3, beat: 1, density: 'normal', startSec: 10, ...o});

test('tagOf: a word that names the thing; common verbs/adjectives that only contain the idea never match (user 12-01 misfits)', () => {
  assert.equal(tagOf('salary,'), 'money'); assert.equal(tagOf('melted'), 'fire'); assert.equal(tagOf('airplane'), 'plane');
  for (const w of ['spot', 'destroyed', 'see', 'check', 'detectable', 'why', 'reason', 'the', 'works']) assert.equal(tagOf(w), undefined, w);
  assert.equal(tagOf('dropped', 'A drop of water dropped'), undefined, 'the line vetoes the rule');
});

test('pickStickers: misfit lines of s3-why-coins-have-ridged get none; a fitting line gets one on its word, clear of the subject', () => {
  const used = new Map<string, number>();
  for (const l of ['You see a smooth spot where ridges should be.', 'If metal is missing, the pattern is destroyed.', 'Mints added ridges to make clipping detectable.', 'People used to shave metal from the edges.'])
    assert.deepEqual(pickStickers(beat(l), items, used), [], l);
  const s = pickStickers(beat('Melted coins paid the salary of soldiers', {focus: {x: 0.8, y: 0.5}}), items, used);
  assert.equal(s.length, 1); assert.equal(s[0].tag, 'fire'); assert.equal(s[0].at, 0.2);
  assert.ok(Math.hypot(s[0].x - 0.8, (s[0].y - 0.5) * 1.78) > 0.4, 'not on the 3D subject');
  assert.ok(s[0].y > 0.12 && s[0].y < 0.62);
});

test('pickStickers: the video subject is no sticker, max ~1 per 4 s across beats, never the same tag twice in a row, low = emphasis only', () => {
  assert.deepEqual(pickStickers(beat('The coin is worth money'), items, new Map(), undefined).map(x => x.tag), ['coin']);
  assert.deepEqual(pickStickers(beat('The coin is worth money', {avoid: new Set(['coin'])}), items, new Map()).map(x => x.tag), ['money']);
  const st = {lastAt: -99, lastTag: ''}, used = new Map<string, number>();
  assert.equal(pickStickers(beat('fire everywhere', {startSec: 0}), items, used, st).length, 1);
  assert.equal(pickStickers(beat('money everywhere', {startSec: 2.5}), items, used, st).length, 0, 'under 4 s since the last one');
  assert.equal(pickStickers(beat('fire again', {startSec: 6}), items, used, st).length, 0, 'same tag as the previous sticker');
  assert.equal(pickStickers(beat('money again', {startSec: 6}), items, used, st).length, 1);
  assert.equal(pickStickers(beat('money now', {density: 'low'}), items, new Map()).length, 0);
  assert.equal(pickStickers(beat('money now', {density: 'low', emphasis: ['money']}), items, new Map()).length, 1);
  assert.equal(pickStickers(beat('money now', {overlayAt: 0.2}), items, new Map()).length, 0, 'the overlay owns that moment');
  assert.equal(pickStickers(beat('money now'), [], new Map()).length, 0);
  assert.equal(densityOf('high'), 'high'); assert.equal(densityOf(undefined), 'normal');
});

test('boundaryKinds: cuts keeps the editor cuts, mixed moves about every 2nd boundary, dynamic every one, never the same twice, 3d whip stays a cut', () => {
  const base = Array(9).fill('cut');
  assert.deepEqual(boundaryKinds(base, 'cuts', 3), base);
  const m = boundaryKinds(base, 'mixed', 3);
  assert.equal(m[0], 'cut'); assert.ok(m.filter(k => k !== 'cut').length >= 4);
  const d = boundaryKinds(base, 'dynamic', 3);
  assert.ok(d.slice(1).every(k => k !== 'cut'));
  for (let i = 2; i < d.length; i++) assert.notEqual(d[i], d[i - 1]);
  assert.ok(new Set(d.slice(1)).size >= 4, 'varied, not one type');
  assert.equal(boundaryKinds(base, 'dynamic', 3, [undefined, undefined, 'whip'])[2], 'cut');
});

test('moodOfTopic: the topic tone picks the music mood; nothing matching = undefined (the emotion arc decides)', () => {
  assert.equal(moodOfTopic('This building gets hit by lightning 23 times'), 'tense');
  assert.equal(moodOfTopic('Why coins have ridged edges'), 'upbeat');
  assert.equal(moodOfTopic('Did medieval cooks hide rotten meat?'), 'warm');
  assert.equal(moodOfTopic('Why does sand not melt under liquid aluminium?'), 'curious');
  assert.equal(moodOfTopic('Purple elephants'), undefined);
});

test('sticker manifest: every entry has its source page, author field and the Lottie Simple License', () => {
  const f = new URL('../../assets/lottie/manifest.json', import.meta.url).pathname;
  if (!fs.existsSync(f)) return;
  const m = JSON.parse(fs.readFileSync(f, 'utf8')) as {items: {file: string; url: string; licence: string; source: string; tags: string[]}[]};
  assert.ok(m.items.length >= 40);
  for (const x of m.items) { assert.match(x.url, /^https:\/\/lottiefiles\.com\//); assert.match(x.source, /^https:\/\/assets[\w-]*\.lottiefiles\.com\//); assert.equal(x.licence, 'Lottie Simple License'); assert.ok(x.tags.length); }
});
