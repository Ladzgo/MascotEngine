import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodePs, rate, renderBoxStatus} from './renderbox.js';

test('renderbox: not configured without BLENDER_REMOTE', async () => {
  assert.equal((await renderBoxStatus({})).configured, false);
});

test('renderbox: frames per minute only within the same job', () => {
  assert.equal(rate({configured: true, job: 'a', frames: 100, at: 0}, {job: 'a', frames: 160, at: 30000}), 120);
  assert.equal(rate({configured: true, job: 'a', frames: 100, at: 0}, {job: 'b', frames: 160, at: 30000}), undefined);
  assert.equal(rate(undefined, {job: 'a', frames: 1, at: 1}), undefined);
});

test('encodePs is base64 of UTF-16LE', () => {
  assert.equal(Buffer.from(encodePs('hi'), 'base64').toString('utf16le'), 'hi');
});
