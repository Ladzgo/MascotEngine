import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LIMITS, captionCoverage, edgeDensity, frameDiff, parseEbur128, parseSilence, pauseStats, stdDev} from './qa.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {sourceShotFrames} from './meaning.js';

test('loudness: ebur128 summary parsed (last Summary wins), -14 LUFS +-1.5 LU limit', () => {
  const log = '[Parsed_ebur128_0 @ 0x1] t: 1.0 M: -20.0 S: -21.0 I: -30.0 LUFS\n[Parsed_ebur128_0 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:         -14.4 LUFS\n    Threshold: -24.5 LUFS\n\n  Loudness range:\n    LRA:         1.2 LU\n\n  True peak:\n    Peak:       -1.9 dBFS\n';
  assert.deepEqual(parseEbur128(log), {lufs: -14.4, tp: -1.9, lra: 1.2});
  assert.throws(() => parseEbur128('no audio'));
  assert.deepEqual(LIMITS.lufs, [-15.5, -12.5]);
});

test('frameDiff: loop ending compares the last frame with the first', () => {
  assert.equal(frameDiff(new Uint8Array([10, 20]), new Uint8Array([10, 20])), 0);
  assert.equal(frameDiff(new Uint8Array([0, 0]), new Uint8Array([255, 155])), 205);
});

test('mute test before render (commentary): 3 frames per line from its anchored source shots, mix shots from their own file', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mute-src-')), dir = `${tmp}/ep/`, media = `${tmp}/media`;
  try {
    for (const v of ['aaaaaaaaaaa', 'bbbbbbbbbbb']) { fs.mkdirSync(`${media}/${v}`, {recursive: true}); fs.writeFileSync(`${media}/${v}/src.mp4`, ''); }
    fs.mkdirSync(dir);
    fs.writeFileSync(`${dir}shotlist.json`, JSON.stringify({videoId: 'mix', shots: [{n: 1, start: 0, end: 10, v: 'aaaaaaaaaaa'}, {n: 2, start: 20, end: 30, v: 'bbbbbbbbbbb'}]}));
    fs.writeFileSync(`${dir}lines.json`, JSON.stringify({lines: [{shots: [1]}, {shots: [1, 2]}]}));
    const r = sourceShotFrames(dir, 2, media)!;
    assert.deepEqual(r[0].map(([f, t]) => [path.basename(path.dirname(f)), Math.round(t * 10) / 10]), [['aaaaaaaaaaa', 1.5], ['aaaaaaaaaaa', 5], ['aaaaaaaaaaa', 8.5]]);
    assert.deepEqual(r[1].map(([f, t]) => [path.basename(path.dirname(f)), Math.round(t * 10) / 10]), [['aaaaaaaaaaa', 3], ['bbbbbbbbbbb', 20], ['bbbbbbbbbbb', 27]]);
    assert.equal(sourceShotFrames(dir, 3, media), null, 'a line without shots: not a usable commentary script');
    assert.equal(sourceShotFrames(`${tmp}/none/`, 2, media), null);
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
});

test('parseSilence + pauseStats ignore leading/trailing silence', () => {
  const log = 'silence_start: 0\nsilence_end: 0.4 | silence_duration: 0.4\nsilence_start: 5.0\nsilence_end: 6.2 | silence_duration: 1.2\nsilence_start: 9.5\nsilence_end: 10 | silence_duration: 0.5';
  const s = parseSilence(log);
  assert.equal(s.length, 3);
  const p = pauseStats(s, 10);
  assert.equal(p.count, 1);
  assert.ok(Math.abs(p.max - 1.2) < 1e-9 && Math.abs(p.share - 0.12) < 1e-9);
});

test('edgeDensity finds a bar in a region, stdDev flags blank frames', () => {
  const w = 100, h = 50, g = new Uint8Array(w * h).fill(200);
  assert.ok(stdDev(g) < 1);
  for (let y = 0; y < h; y++) for (let x = 0; x < 3; x++) g[y * w + x] = 0; // black bar at the left edge
  assert.ok(edgeDensity(g, w, h, {x0: 0, x1: 0.05, y0: 0, y1: 1}) > 0.3);
  assert.equal(edgeDensity(g, w, h, {x0: 0.5, x1: 1, y0: 0, y1: 1}), 0);
});

test('captionCoverage counts words inside phrase windows', () => {
  const words = [{start: 0, end: 1}, {start: 1, end: 2}, {start: 5, end: 6}];
  assert.equal(captionCoverage(words, [{start: 0, end: 2}]), 2 / 3);
});

test('edgeSilence reads pre-roll and an unterminated outro; sceneLevels gates silence', async () => {
  const {edgeSilence, sceneLevels} = await import('./qa.js');
  const log = 'silence_start: 0\nsilence_end: 0.31 | silence_duration: 0.31\nsilence_start: 5.2\nsilence_end: 5.9\nsilence_start: 9.4';
  const e = edgeSilence(log, 10);
  assert.ok(Math.abs(e.lead - 0.31) < 1e-9 && Math.abs(e.tail - 0.6) < 1e-9);
  assert.deepEqual(edgeSilence('silence_start: 5\nsilence_end: 6', 10), {lead: 0, tail: 0});
  const v = new Float32Array(1000).map((_, i) => (i < 500 ? 0.2 * Math.sin(i) : 0));
  assert.equal(sceneLevels(v, 100, [{startSec: 0, durSec: 5}, {startSec: 5, durSec: 5}]).length, 1);
});

import {audit} from './sfxAudit.js';
test('every SFX cue peaks under -3 dBFS and sits at least 8 dB below a typical voice level', () => {
  const bad = audit(-15).filter(r => !r.ok).map(r => r.cue);
  assert.deepEqual(bad, []);
});

import {beatZoom} from '../../src/fullbleed/FullBleedScene.js';
test('camera: stock clips never zoom, photos <= 4.5%, drawn push <= 6%, cuts <= 5%, one zooming layer at a time', () => {
  for (let mv = 0; mv < 4; mv++) for (let index = 0; index < 6; index++) for (const close of [false, true]) {
    const v = beatZoom({mv, close, index, stockFile: 'a.mp4', fixedStage: false, dur: 7});
    assert.equal(v.move, 0); assert.equal(v.cut, 0);
    const p = beatZoom({mv, close, index, stockFile: 'a.jpg', fixedStage: false, dur: 7}), d = beatZoom({mv, close, index, fixedStage: false, dur: 7});
    assert.ok(p.move <= 0.046 && d.move <= 0.062 && p.cut <= 0.05 && d.cut <= 0.05 && p.layers <= 1 && d.layers <= 1, JSON.stringify({mv, index, p, d}));
  }
});

test('zoom probe: marker spread scales with the layer, colours stay apart', async () => {
  const {spreads} = await import('./zoomFrames.js');
  const w = 100, h = 100, img = (s: number) => {
    const rgb = new Uint8Array(w * h * 3);
    for (const [fx, fy] of [[0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]]) for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) { const px = Math.round(50 + (fx - 0.5) * 100 * s) + x, py = Math.round(50 + (fy - 0.5) * 100 * s) + y; rgb[(py * w + px) * 3 + 2] = 255; }
    return rgb;
  };
  const a = spreads(img(1), w, h).stage!, b = spreads(img(1.1), w, h).stage!;
  assert.ok(Math.abs(Math.log(b / a) - Math.log(1.1)) < 0.02, `${a} -> ${b}`);
  assert.equal(spreads(img(1), w, h).backdrop, undefined);
});

import {clipFrom, subShots} from '../../src/fullbleed/FullBleedScene.js';
import {median} from './zoom.js';
test('footage cut rhythm: shots <= 2.4 s, clip segments stay inside the 20 s clip and change at every cut', () => {
  for (const dur of [1.5, 2.4, 3, 4.8, 5, 7]) {
    assert.ok(dur / subShots(dur) <= 2.4, String(dur));
    const fr = Array.from({length: subShots(dur)}, (_, k) => clipFrom(5, k, dur));
    fr.forEach((f, k) => { assert.ok(f >= 0 && f + dur <= 19.5, `${dur} ${f}`); if (k) assert.notEqual(f, fr[k - 1]); });
  }
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([1, 2, 3, 4]), 2.5);
});

import {buildSentencePhrases} from '../../src/fx/punch.js';
test('sentence captions: one cue per sentence, a long one split evenly into <= 9 words', () => {
  const ws = 'So you drill a hole. But the nail slips out of the hole every single time it shakes hard.'.split(' ').map((w, i) => ({w, start: i * 0.3, end: i * 0.3 + 0.25}));
  const ph = buildSentencePhrases([ws]);
  assert.deepEqual(ph.map(p => p.words.length), [5, 7, 7]);
  assert.equal(ph[0].words.at(-1)!.w, 'hole.');
});
