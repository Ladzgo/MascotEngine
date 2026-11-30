import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {clipProblems, clipStats, parseStats, visualsCheck} from './checks.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'checks-'));
/** tiny lavfi clip: color = flat, testsrc = moving pattern, a looped still frame = frozen */
const clip = (name: string, src: string, dur: number, extra: string[] = []) => {
  const f = path.join(tmp, name);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...extra, '-f', 'lavfi', '-i', `${src}${src.includes('=') ? ':' : '='}size=96x160:rate=30`, '-t', String(dur), '-pix_fmt', 'yuv420p', f]);
  assert.equal(r.status, 0, String(r.stderr));
  return f;
};
const moving = clip('moving.mp4', 'testsrc', 2);
const flat = clip('flat.mp4', 'color=c=0x334455', 2);
const frozen = (() => { const f = path.join(tmp, 'frozen.mp4'); spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=96x160:rate=30', '-vf', 'trim=end_frame=1,loop=loop=-1:size=1,setpts=N/30/TB', '-t', '2', '-pix_fmt', 'yuv420p', f]); return f; })();

test('clipStats: moving test pattern vs flat colour vs frozen still', () => {
  const m = clipStats(moving), c = clipStats(flat), z = clipStats(frozen);
  assert.ok(Math.abs(m.dur - 2) < 0.1);
  assert.equal(m.flat, 0);
  assert.ok(m.stillRun < 0.5, `moving stillRun ${m.stillRun}`);
  assert.equal(c.flat, 1);
  assert.ok(z.stillRun >= 1.5, `frozen stillRun ${z.stillRun}`);
  assert.equal(z.flat, 0);
});

test('clipProblems: missing, short, flat, frozen', () => {
  assert.deepEqual(clipProblems(1, moving, 1.9, {exact: true}), []);
  assert.match(clipProblems(1, moving, 3, {exact: true})[0], /does not cover the beat/);
  assert.deepEqual(clipProblems(1, moving, 3, {exact: false}), []);
  assert.match(clipProblems(2, flat, 2, {exact: true}).join(), /blank\/flat/);
  assert.match(clipProblems(3, frozen, 2, {exact: true}).join(), /frozen still/);
  assert.match(clipProblems(4, path.join(tmp, 'nope.mp4'), 2, {exact: true})[0], /clip missing/);
});

test('parseStats: frame 0 YDIF is ignored, still run in seconds', () => {
  const f = (d: number) => `frame:0 pts:0 pts_time:0\nlavfi.signalstats.YLOW=20\nlavfi.signalstats.YHIGH=200\nlavfi.signalstats.YDIF=${d}\n`;
  assert.deepEqual(parseStats([0, 5, 0, 0, 0, 5].map(f).join(''), 6), {flat: 0, stillRun: 0.5});
});

test('visualsCheck: every beat clip from stock.json; stock track only beats with stock', () => {
  const ep = path.join(tmp, 'ep'), assets = path.join(tmp, 'assets');
  fs.mkdirSync(path.join(ep, 'build'), {recursive: true}); fs.mkdirSync(path.join(assets, 'stock-cache'), {recursive: true});
  fs.copyFileSync(moving, path.join(assets, 'stock-cache/a.mp4')); fs.copyFileSync(flat, path.join(assets, 'stock-cache/b.mp4'));
  fs.writeFileSync(path.join(ep, 'episode.json'), JSON.stringify({scenes: [{narration: 'one'}, {narration: 'two', stock: 'x'}, {narration: 'three'}]}));
  fs.writeFileSync(path.join(ep, 'build/decisions.json'), JSON.stringify({scenes: [{durSec: 1.9}, {durSec: 2}, {durSec: 1}]}));
  fs.writeFileSync(path.join(ep, 'stock.json'), JSON.stringify({items: [{scene: 0, file: 'stock-cache/a.mp4', kind: 'video'}, {scene: 1, file: 'stock-cache/b.mp4', kind: 'video'}]}));
  const c = visualsCheck(ep, {track: 'commentary', assetsDir: assets});
  assert.deepEqual(c.problems.map(p => p.split(':')[0]), ['beat 2', 'beat 3']);
  assert.ok(c.inputs.includes(path.join(assets, 'stock-cache/a.mp4')));
  assert.deepEqual(visualsCheck(ep, {track: 'stock', assetsDir: assets}).problems.map(p => p.split(':')[0]), ['beat 2']);
  assert.match(visualsCheck(ep, {track: '3d', assetsDir: assets}).problems.join(), /plan\.json missing/);
});
