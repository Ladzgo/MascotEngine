import test from 'node:test';
import assert from 'node:assert/strict';
import {COMEDY, FORMATS, FormatSettings, formatFor, paceWpm} from './formats.js';
import {VIDEO_FORMATS} from '../schema.js';

test('formats/<format>.json: one valid file per video format, comedy overrides the format it runs on', () => {
  for (const f of VIDEO_FORMATS) assert.ok(FormatSettings.safeParse(FORMATS[f]).success, f);
  assert.deepEqual(formatFor().wps, [2.6, 3.2], 'no format = footage');
  assert.equal(formatFor({format: 'commentary'}).voice, 'qwen:hype');
  const c = formatFor({format: '3d', shape: 'backfire_chain'});
  assert.deepEqual(c.wps, COMEDY.wps);
  assert.equal(c.wpm, 250, 'comedy runs at the backfire drafter pace');
  assert.equal(FormatSettings.safeParse({...FORMATS.footage, wps: [1]}).success, false);
});

test('formats agree with their own gates: default wpm inside the script wps range and the qa pace range', () => {
  for (const style of [...VIDEO_FORMATS.map(format => ({format})), {format: '3d', shape: 'backfire_chain'}]) {
    const F = formatFor(style), [lo, hi] = paceWpm(style, true);
    assert.ok(F.wpm / 60 >= F.wps[0] && F.wpm / 60 <= F.wps[1], `${JSON.stringify(style)}: ${F.wpm} wpm outside wps ${F.wps}`);
    assert.ok(F.wpm >= lo && F.wpm <= hi, `${JSON.stringify(style)}: ${F.wpm} wpm outside qa ${lo}-${hi}`);
  }
  assert.deepEqual(paceWpm(undefined, true), [175, 225]);
  assert.deepEqual(paceWpm({format: '3d', shape: 'backfire_chain'}, true), [175, 264]);
  assert.deepEqual(paceWpm(undefined, false), [140, 180]);
});
