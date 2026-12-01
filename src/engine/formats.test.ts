import test from 'node:test';
import assert from 'node:assert/strict';
import {COMEDY, FORMATS, FormatSettings, formatFor} from './formats.js';
import {VIDEO_FORMATS} from '../schema.js';

test('formats/<format>.json: one valid file per video format, comedy overrides the format it runs on', () => {
  for (const f of VIDEO_FORMATS) assert.ok(FormatSettings.safeParse(FORMATS[f]).success, f);
  assert.deepEqual(formatFor().wps, [2.6, 3.2], 'no format = footage');
  assert.equal(formatFor({format: 'commentary'}).voice, 'qwen:hype');
  const c = formatFor({format: '3d', shape: 'backfire_chain'});
  assert.deepEqual(c.wps, COMEDY.wps);
  assert.equal(c.wpm, FORMATS['3d'].wpm, 'comedy keeps the 3d pace default');
  assert.equal(FormatSettings.safeParse({...FORMATS.footage, wps: [1]}).success, false);
});
