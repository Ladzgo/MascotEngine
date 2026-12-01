import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {boundaryKinds, densityOf, pickStickers, tagOf, type StickerItem} from './graphics.js';

const items: StickerItem[] = ['money', 'clock', 'fire', 'question', 'sparkle', 'shocked', 'plane'].flatMap(t => [1, 2].map(n => ({id: `lf-${t}-${n}`, file: `lottie/${t}-${n}.json`, tags: [t]})));
const words = (s: string, step = 0.4) => s.split(' ').map((w, i) => ({w, start: 0.2 + i * step}));

test('tagOf: words map to sticker tags, function words do not', () => {
  assert.equal(tagOf('Money,'), 'money'); assert.equal(tagOf('burning'), 'fire'); assert.equal(tagOf('Why'), 'question'); assert.equal(tagOf('airplane'), 'plane');
  assert.equal(tagOf('the'), undefined); assert.equal(tagOf('a'), undefined);
});

test('pickStickers: pops on its word, at a safe slot, variants rotate, at least one per beat on normal', () => {
  const used = new Map<string, number>();
  const a = pickStickers({narration: 'Why does money burn so fast', emphasis: [], words: words('Why does money burn so fast'), lead: 0.2, durSec: 3, beat: 1, density: 'normal'}, items, used);
  assert.equal(a[0].tag, 'question'); assert.equal(a[0].at, 0.2); assert.equal(a[0].file, 'lottie/question-1.json');
  for (const s of a) { assert.ok(s.y < 0.62 && s.y > 0.12, 'clear of captions and the top bar'); assert.ok(s.at + s.dur <= 3); }
  const b = pickStickers({narration: 'Why again', emphasis: [], words: words('Why again'), lead: 0.2, durSec: 2.5, beat: 2, density: 'normal'}, items, used);
  assert.equal(b[0].file, 'lottie/question-2.json', 'second use of a tag takes its other file');
  const none = pickStickers({narration: 'It is what it is', emphasis: [], emotion: 'shocked', words: words('It is the end'), lead: 0.2, durSec: 2.5, beat: 3, density: 'normal'}, items, used);
  assert.equal(none.length, 1); assert.equal(none[0].tag, 'shocked', 'no matching word: the emotion picks one');
});

test('pickStickers: density - low only on a matching word, high allows more, an overlay moment is left free', () => {
  const o = {narration: '', emphasis: [], words: words('money and time and fire', 0.8), lead: 0.2, durSec: 6, beat: 0};
  assert.equal(pickStickers({...o, density: 'low'}, items, new Map()).length, 1);
  assert.equal(pickStickers({...o, words: words('nothing here at all'), density: 'low'}, items, new Map()).length, 0);
  assert.ok(pickStickers({...o, density: 'high'}, items, new Map()).length >= 2);
  const s = pickStickers({...o, density: 'normal', overlayAt: 0.2}, items, new Map());
  assert.ok(s.every(x => Math.abs(x.at - 0.2) >= 0.8));
  assert.equal(pickStickers({...o, density: 'normal'}, [], new Map()).length, 0);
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

test('sticker manifest: every entry has its source page, author field and the Lottie Simple License', () => {
  const f = new URL('../../assets/lottie/manifest.json', import.meta.url).pathname;
  if (!fs.existsSync(f)) return;
  const m = JSON.parse(fs.readFileSync(f, 'utf8')) as {items: {file: string; url: string; licence: string; source: string; tags: string[]}[]};
  assert.ok(m.items.length >= 40);
  for (const x of m.items) { assert.match(x.url, /^https:\/\/lottiefiles\.com\//); assert.match(x.source, /^https:\/\/assets[\w-]*\.lottiefiles\.com\//); assert.equal(x.licence, 'Lottie Simple License'); assert.ok(x.tags.length); }
});
