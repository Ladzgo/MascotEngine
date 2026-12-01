import {test} from 'node:test';
import assert from 'node:assert/strict';
import {focusOnScreen} from './screen.js';

// s3-why-coins-have-ridged: the coin box in a medium shot vs the closing wide room shot
const coin: [[number, number, number], [number, number, number]] = [[-1.134, -0.06, 0.8], [-1.014, 0.06, 0.86]];
test('focusOnScreen: a framed subject is in frame and big; the same box in a wide room shot is tiny (no callout)', () => {
  const medium = focusOnScreen({shot: {preset: 'medium', target: [-1.074, 0, 0.83], dist: 0.6}, focus: coin} as never)!;
  assert.ok(medium.in); assert.ok(medium.h > 0.2); assert.ok(Math.abs(medium.x - 0.5) < 0.1);
  const wide = focusOnScreen({shot: {preset: 'wide', target: [-0.21, 0.164, 1.7], dist: 4.81, yaw: -38, pitch: 12, lens: 28, orbit: 24}, focus: coin} as never)!;
  assert.ok(wide.h < 0.06);
  assert.equal(focusOnScreen({shot: {preset: 'medium', target: [0, 0, 0], dist: 1}} as never), undefined);
});
