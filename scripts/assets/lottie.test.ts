import {test} from 'node:test';
import assert from 'node:assert/strict';
import {usable} from './lottie.js';

test('usable: only self-contained, short, square-ish, small Lottie files become stickers', () => {
  const ok = {w: 500, h: 500, fr: 30, ip: 0, op: 60, layers: [{}]};
  assert.equal(usable(ok, 50_000), null);
  assert.equal(usable({...ok, assets: [{p: 'img_0.png', u: 'images/'}]}, 50_000), 'external image');
  assert.equal(usable({...ok, assets: [{p: 'data:image/png;base64,xx', e: 1}]}, 50_000), null);
  assert.equal(usable(ok, 900_000), 'too big');
  assert.equal(usable({...ok, op: 600}, 50_000), 'duration');
  assert.equal(usable({...ok, w: 1920, h: 400}, 50_000), 'not square-ish');
  assert.equal(usable({w: 1}, 10), 'not a lottie');
});
