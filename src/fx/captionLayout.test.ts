import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SHORTS_SAFE, captionLayout} from './captions.js';
import {SHORTS_CUE_WORDS, episodeCaptions, proCaptionTop, proKey} from './punch.js';

test("'pro' captions: default on a vertical full-bleed Short (wide keeps calm cues), below a low 3D subject, numbers/emphasis/long nouns are keys", () => {
  const sw = [['Mints', 'added', 'ridges'].map((w, i) => ({w, start: i * 0.3, end: i * 0.3 + 0.25}))];
  assert.equal(episodeCaptions({look: 'fullbleed', style: {format: '3d'}, scenes: [{}]} as never, sw, true).mode, 'pro');
  assert.equal(episodeCaptions({look: 'fullbleed', style: {format: '3d'}, scenes: [{}]} as never, sw, false).mode, 'sentence');
  assert.equal(episodeCaptions({look: 'fullbleed', style: {captions: 'pop'}, scenes: [{}]} as never, sw, true).mode, 'pop');
  assert.equal(proCaptionTop(), 0.66); assert.equal(proCaptionTop(0.6), 0.75); assert.ok(proCaptionTop(0.6) < 0.8, 'above the Shorts title/handle');
  const keys = new Set(['ridges']);
  assert.ok(proKey('1,825', keys) && proKey('ridges,', keys) && proKey('detectable', keys)); assert.ok(!proKey('the', keys) && !proKey('coin', keys));
});
import {CaptionPrefs} from '../schema.js';
import {Channel} from '../channel/channel.js';

test('wide defaults keep the old look', () => {
  assert.deepEqual(captionLayout(undefined, 'wide'), {size: 58, maxWidth: 1560, anchor: 'bottom', offset: 50});
});

test('shorts: captions never enter the Shorts UI zones, whatever the preset asks', () => {
  for (const position of ['bottom', 'top', 'middle'] as const) {
    const l = captionLayout(CaptionPrefs.parse({position, size: 120}), 'short');
    assert.ok(l.size <= 96, 'size capped');
    assert.ok(l.maxWidth <= 1080 - 2 * SHORTS_SAFE.side, 'clear of the right button column, symmetric');
    if (position === 'bottom') assert.ok(l.offset >= SHORTS_SAFE.bottom);
    if (position === 'top') assert.ok(l.offset >= SHORTS_SAFE.top);
  }
});

test('episodeCaptions: every mode keeps a vertical Short at <= 3 words per cue; wide keeps its longer cues', () => {
  const text = 'This tiny rivet holds the whole wing together, and nobody ever looks at it twice.';
  const sw = [text.split(' ').map((w, i) => ({w, start: i * 0.3, end: i * 0.3 + 0.25}))];
  for (const captions of ['word', 'phrase', 'sentence', 'reveal', 'pop', 'pro', undefined] as const) {
    const ep = {look: 'fullbleed', style: {captions, format: captions ? 'footage' : '3d'}, scenes: [{}]} as never;
    const v = episodeCaptions(ep, sw, true).phrases;
    assert.ok(v.every(p => p.words.length <= SHORTS_CUE_WORDS), `${captions}: ${v.map(p => p.words.length)}`);
    assert.equal(v.flatMap(p => p.words).length, sw[0].length, 'no word dropped');
  }
  assert.ok(episodeCaptions({look: 'fullbleed', style: {format: '3d'}, scenes: [{}]} as never, sw, false).phrases.some(p => p.words.length > 3));
});

test('preset: size and highlight round-trip through the channel schema; bad values rejected', () => {
  const ch = Channel.parse({id: 'x', name: 'X', captions: {style: 'pill', size: 70, highlight: 'underline'}});
  assert.equal(ch.captions?.position, 'bottom');
  assert.equal(captionLayout(ch.captions, 'wide').size, 70);
  assert.equal(CaptionPrefs.safeParse({size: 10}).success, false);
});
