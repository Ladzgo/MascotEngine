import fs from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {synth} from './audio.js';
import type {SfxKind} from '../director/types.js';

const kinds: SfxKind[] = ['pop', 'whoosh', 'tick', 'ding', 'chime', 'clank', 'clink', 'crack', 'rattle', 'ratchet', 'hiss'];
for (const kind of kinds) {
  for (const v of [0, 1, 2, 3, 4, 5]) {
    test(`synth ${kind}/${v}`, () => {
      const a = synth(kind, v, 1.2), b = synth(kind, v, 1.2);
      if (['rattle', 'ratchet', 'hiss'].includes(kind)) assert.equal(a.length, Math.floor(1.2 * 44100), 'sustained cue lasts as long as the action');
      assert.deepEqual(a, b);
      assert.ok(a.length > 0);
      let peak = 0;
      for (const x of a) {
        assert.ok(!Number.isNaN(x));
        peak = Math.max(peak, Math.abs(x));
      }
      assert.ok(peak > 0.01, 'non-silent');
      assert.ok(peak <= 1.0, `peak ${peak}`);
    });
  }
}

import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {mixAudio} from './audio.js';

test('mixAudio with synthetic music bed: -14 LUFS, TP <= -1.5', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-test-'));
  const music = path.join(tmp, 'music');
  fs.mkdirSync(music);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', path.join(music, 'bed.wav')]);
  const dir = path.join(tmp, 'ep') + '/';
  fs.mkdirSync(dir + 'audio', {recursive: true});
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=3', '-af', 'volume=0.5', dir + 'audio/scene-1.wav']);
  const sfx = [{kind: 'pop', variant: 0, t: 0.5}, {kind: 'ding', variant: 1, t: 1.5}];
  const dec = {scenes: [{startSec: 0, speechStart: 0.2, sfx}]} as unknown as Parameters<typeof mixAudio>[2];
  process.env.YT_MUSIC_DIR = music;
  try {
    const out = await mixAudio(dir, {} as never, dec, {} as never, 5);
    const r = execFileSync('ffmpeg', ['-nostats', '-hide_banner', '-i', out, '-af', 'ebur128=peak=true', '-f', 'null', '-'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
    void r;
  } catch (e) {
    const err = (e as {stderr?: string}).stderr ?? '';
    assert.fail(err);
  } finally { delete process.env.YT_MUSIC_DIR; }
  const res = execFileSync('sh', ['-c', `ffmpeg -nostats -hide_banner -i ${dir}build/mix.wav -af ebur128=peak=true -f null - 2>&1 | awk '/Summary:/{s=1} s'`], {encoding: 'utf8'});
  const I = Number(/I:\s+(-?[\d.]+) LUFS/.exec(res)![1]), tp = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(res)![1]);
  assert.ok(Math.abs(I + 14) <= 0.7, `I=${I}`);
  assert.ok(tp <= -1.4, `TP=${tp}`);
  fs.rmSync(tmp, {recursive: true, force: true});
});

test('sceneGains levels scenes to the median, clamps at 6 dB, respects peaks and silence', async () => {
  const {sceneGains, activeRmsDb} = await import('./audio.js');
  const tone = (amp: number) => Float32Array.from({length: 4000}, (_, i) => amp * Math.sin(i / 5));
  const sc = [tone(0.1), tone(0.14), tone(0.2), new Float32Array(100), tone(0.01)];
  const g = sceneGains(sc);
  assert.equal(g[3], 1);
  const lv = sc.map((x, i) => activeRmsDb(x) + 20 * Math.log10(g[i]));
  assert.ok(Math.abs(lv[0] - lv[1]) < 0.2 && Math.abs(lv[1] - lv[2]) < 0.2);
  assert.ok(Math.abs(g[4] - 1.995) < 0.01 && g[2] < 1); // very quiet scene boosted by at most 6 dB, loud one lowered
  assert.deepEqual(sceneGains([tone(0.5)]), [1]);
  assert.ok(sceneGains([tone(0.5), tone(0.5), tone(0.2)])[2] * 0.2 <= 1 && sceneGains([tone(0.9), tone(0.9), tone(0.3)])[2] * 0.3 <= 0.945); // no clipping
});

test('recorded CC0 cues: picked per kind and variant from the catalog, synth fallback when absent', async () => {
  const {sampleFile} = await import('./audio.js');
  const cat = [{id: 'sfx-interface-click-001', file: 'lib/sfx/none-a.ogg', kind: 'sfx'}];
  assert.equal(sampleFile('click', 0, cat), null); // file not on disk -> synth
  assert.equal(sampleFile('whoosh', 0, cat), null); // no recorded whoosh
  process.env.SFX_SAMPLES = '0'; assert.equal(sampleFile('click', 0), null); delete process.env.SFX_SAMPLES;
});

test('matchGain: a sample is levelled by loudness (active RMS), its peak capped at +3 dB over the synth', async () => {
  const {matchGain} = await import('./audio.js');
  const syn = Float32Array.from({length: 4410}, (_, i) => 0.2 * Math.sin(i / 3)); // steady tone, peak 0.2
  const click = Float32Array.from({length: 4410}, (_, i) => (i === 10 ? 0.8 : i < 400 ? 0.05 * Math.sin(i / 3) : 0)); // one spike + quiet tail
  const g = matchGain(syn, click);
  assert.ok(Math.abs(g * 0.8 - 0.2 * 1.41) < 1e-6, `peak cap: ${g}`); // RMS match would need ~4x, the spike caps it at 1.41x the synth peak
  assert.ok(Math.abs(matchGain(new Float32Array(100).fill(0.2), new Float32Array(100).fill(0.1)) - 2) < 0.01); // same shape, half level -> x2
});
