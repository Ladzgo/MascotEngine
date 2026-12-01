import fs from 'node:fs';
import {execFileSync, spawnSync} from 'node:child_process';
import type {Episode} from '../schema.js';
import type {EpisodeDecisions, SfxKind} from '../director/types.js';
import type {Timings} from './tts.js';
import {CATALOG} from '../assets/catalog.js';
import {bedBpm, musicOffset} from '../director/beatSnap.js';
import {actionCues, type Spec3d} from '../director/sfx3d.js';
import {stickerAt, stickerSfx} from '../fx/sticker.js';

const SR = 44100;

/** Tiny deterministic noise source so synthesised SFX are identical on every render. */
function lcg(seed: number) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1; }

/** Pentatonic note ratios: ding/chime variants stay consonant with each other and with the music. */
const PENTA = [1, 1.122, 1.26, 1.498, 1.682, 1.888];

/** Synthesised SFX (no sample files needed). Variants 0-5 change pitch, sweep direction and character so neighbouring cues never sound identical. */
/** Per-kind mix gain applied to a synthesised cue (scripts/qa/sfxAudit.ts measures the result against the voice). */
export const SFX_GAIN: Partial<Record<SfxKind, number>> = {tick: 0.3, chime: 0.55, whoosh: 0.34, pop: 0.4, ding: 0.45, coin: 0.38, click: 0.35, thud: 0.5, hit: 0.5,
  clank: 0.42, clink: 0.27, rattle: 0.3, ratchet: 0.3, hiss: 0.17, crack: 0.35};
export const sfxGain = (k: SfxKind) => SFX_GAIN[k] ?? 0.5;
const SUSTAINED = new Set<SfxKind>(['rattle', 'ratchet', 'hiss']);

/** `len` (seconds) only for the sustained kinds (rattle, ratchet, hiss): they last as long as the action on screen. */
export function synth(kind: SfxKind, variant: number, len?: number): Float32Array {
  const dur = SUSTAINED.has(kind) ? Math.max(0.15, Math.min(6, len ?? 0.8)) : {pop: 0.16, whoosh: 0.5, tick: 0.035, ding: 1.0, chime: 1.3, coin: 0.5, click: 0.05, thud: 0.4, hit: 0.8, clank: 0.7, clink: 0.3, crack: 0.5}[kind as 'pop'];
  const n = Math.floor(dur * SR);
  const out = new Float32Array(n);
  const noise = lcg(1000 + variant);
  const v6 = ((variant % 6) + 6) % 6;
  let lp = 0, lp2 = 0, nextHit = 0, hitAt = -1, hitAmp = 0;
  const fade = (t: number) => Math.min(1, t / 0.03, (dur - t) / 0.06); // sustained cues: no click at either end
  const metal = (t: number, f: number, k: number) => // struck metal: inharmonic partials (free-free bar ratios), the high ones die first
    (Math.sin(2 * Math.PI * f * t) * Math.exp(-t * k) + 0.6 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-t * k * 1.6) + 0.35 * Math.sin(2 * Math.PI * f * 5.4 * t) * Math.exp(-t * k * 2.4) + 0.2 * Math.sin(2 * Math.PI * f * 8.93 * t) * Math.exp(-t * k * 3.2));
  for (let i = 0; i < n; i++) {
    const t = i / SR, u = t / dur;
    let v = 0;
    switch (kind) {
      case 'clank': // hammer on metal: a hard noise transient, a low body thump and a ringing inharmonic tail
        v = (noise() * Math.exp(-t * 350) * 0.6 + Math.sin(2 * Math.PI * (95 - v6 * 4) * t) * Math.exp(-t * 18) * 0.5 + metal(t, 520 + v6 * 45, 9) * 0.32) * Math.min(1, t * 3000) * 0.5;
        break;
      case 'clink': // small part seating or dropping: short bright ping
        v = (noise() * Math.exp(-t * 900) * 0.3 + metal(t, 1900 + v6 * 170, 28) * 0.4) * Math.min(1, t * 4000);
        break;
      case 'crack': { // metal giving way: a sharp burst, then a few splintering ticks over 0.25 s
        if (i >= nextHit && t < 0.28) { hitAt = t; hitAmp = 0.25 + 0.4 * Math.abs(noise()); nextHit = i + Math.floor((0.012 + 0.03 * Math.abs(noise())) * SR); }
        lp += (noise() - lp) * 0.5;
        v = ((noise() - lp) * Math.exp(-t * 40) * 0.8 + (hitAt >= 0 ? (noise() * hitAmp * Math.exp(-(t - hitAt) * 600)) : 0) + Math.sin(2 * Math.PI * 80 * t) * Math.exp(-t * 25) * 0.4) * 0.5;
        break;
      }
      case 'rattle': { // loose parts shaking: irregular metal taps 25-70 ms apart
        if (i >= nextHit) { hitAt = t; hitAmp = 0.4 + 0.6 * Math.abs(noise()); nextHit = i + Math.floor((0.025 + 0.045 * Math.abs(noise())) * SR); }
        const d = t - hitAt;
        v = (noise() * Math.exp(-d * 500) * 0.35 + metal(d, 1300 + v6 * 120 + 300 * (hitAmp - 0.7), 60) * 0.3) * hitAmp * fade(t);
        break;
      }
      case 'ratchet': { // a nut turning on its thread: regular clicks every 60-80 ms
        const step = 0.06 + v6 * 0.004, d = t % step;
        v = (noise() * Math.exp(-d * 1400) * 0.4 + Math.sin(2 * Math.PI * (2600 + v6 * 90) * d) * Math.exp(-d * 300) * 0.25) * fade(t);
        break;
      }
      case 'hiss': { // welding arc / quench: high-passed noise that flutters, with sparse crackle pops
        lp += (noise() - lp) * 0.2;
        if (i >= nextHit) { hitAt = t; hitAmp = Math.abs(noise()); nextHit = i + Math.floor((0.01 + 0.06 * Math.abs(noise())) * SR); }
        v = ((noise() - lp) * (0.35 + 0.15 * Math.sin(2 * Math.PI * (7 + v6) * t)) + noise() * hitAmp * Math.exp(-(t - hitAt) * 2000) * 0.6) * fade(t);
        break;
      }
      case 'pop': { // soft bubble: pitch drops, tiny click on the attack, higher variants are brighter
        const f = 380 + v6 * 70 - (220 + v6 * 20) * u;
        v = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * (24 + v6 * 3)) * 0.55 + noise() * Math.exp(-t * 900) * 0.12;
        break;
      }
      case 'whoosh': { // filtered noise sweep; even variants rise, odd variants fall; band-passed so it never sounds like hiss
        const a = Math.sin(Math.PI * u) ** 2.2, k = v6 % 2 ? 0.32 - 0.27 * u : 0.05 + 0.27 * u;
        lp += (noise() - lp) * k * (1 + v6 * 0.08);
        lp2 += (lp - lp2) * 0.35;
        v = (lp - lp2) * a * 2.4;
        break;
      }
      case 'tick':
        v = Math.sin(2 * Math.PI * 1800 * t) * Math.exp(-t * 160) * 0.35;
        break;
      case 'ding': {
        const f = 880 * PENTA[v6] * 0.75;
        v = (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * 2.01 * t) + 0.12 * Math.sin(2 * Math.PI * f * 3.97 * t)) * Math.exp(-t * (4.5 + v6 * 0.4)) * Math.min(1, t * 900) * 0.32;
        break;
      }
      case 'coin': { // two quick metallic pings, the second a fifth up; variants shift the pitch
        const f = 2400 * PENTA[v6] * 0.6, t2 = Math.max(0, t - 0.07);
        v = (Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 22) + (t > 0.07 ? Math.sin(2 * Math.PI * f * 1.498 * t2) * Math.exp(-t2 * 18) : 0)) * Math.min(1, t * 1500) * 0.3;
        break;
      }
      case 'click': // dry mouse click: short noise burst plus a low tap
        v = (noise() * Math.exp(-t * 700) * 0.5 + Math.sin(2 * Math.PI * (900 + v6 * 60) * t) * Math.exp(-t * 260) * 0.4);
        break;
      case 'thud': { // soft low drop: falling sine with a damped body
        const f = 110 - 50 * u - v6 * 4;
        v = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 11) * Math.min(1, t * 500) * 0.7 + noise() * Math.exp(-t * 300) * 0.08;
        break;
      }
      case 'hit': { // payoff impact: a deep sub drop under a short noise crack
        const f = 70 - 35 * u - v6 * 2;
        v = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 6) * Math.min(1, t * 800) * 0.8 + noise() * Math.exp(-t * 90) * 0.25;
        break;
      }
      case 'chime': { // chapter start: two soft notes, a rising fifth
        const f = 523 * PENTA[v6 % 3], g = f * 1.498, t2 = Math.max(0, t - 0.16);
        v = (Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 4) + (t > 0.16 ? Math.sin(2 * Math.PI * g * t2) * Math.exp(-t2 * 4) : 0)) * Math.min(1, t * 600) * 0.22;
        break;
      }
    }
    out[i] = v;
  }
  return out;
}

/** CC0 recorded cues (Kenney packs in the asset catalog) per kind; the synth stays the fallback when the library is not fetched (CI) or SFX_SAMPLES=0. */
const SAMPLE_PREFIX: Partial<Record<SfxKind, string[]>> = {
  coin: ['sfx-casino-chips-collide', 'sfx-casino-chips-stack', 'sfx-rpg-handle-coins', 'sfx-casino-chip-lay'],
  click: ['sfx-interface-click', 'sfx-ui-click', 'sfx-interface-select', 'sfx-interface-toggle'],
  thud: ['sfx-rpg-book-place', 'sfx-rpg-drop-leather', 'sfx-casino-card-place'],
  tick: ['sfx-interface-tick'],
  pop: ['sfx-interface-pluck', 'sfx-interface-drop'],
  hit: ['sfx-scifi-low-frequency-explosion', 'sfx-scifi-impact-metal'],
  ding: ['sfx-interface-confirmation', 'sfx-interface-bong'],
  clank: ['sfx-scifi-impact-metal'],
  clink: ['sfx-rpg-metal-click', 'sfx-rpg-metal-latch'],
};
const ASSETS = new URL('../../assets/', import.meta.url).pathname;
export function sampleFile(kind: SfxKind, variant: number, catalog: {id: string; file: string; kind: string}[] = CATALOG): string | null {
  if (process.env.SFX_SAMPLES === '0') return null;
  const pre = SAMPLE_PREFIX[kind];
  if (!pre) return null;
  const pool = catalog.filter(a => a.kind === 'sfx' && pre.some(p => a.id === p || a.id.startsWith(`${p}-`)) && fs.existsSync(ASSETS + a.file));
  return pool.length ? ASSETS + pool[((variant % pool.length) + pool.length) % pool.length].file : null;
}
/** The recorded cue scaled to the synth's active RMS (what the ear hears) for the same kind, peak at most +3 dB over the synth's, so the
 *  gains tuned by scripts/qa/sfxAudit.ts still hold. Peak matching left transient-only samples up to 9 dB quieter (coin, metal click). */
export function matchGain(syn: Float32Array, x: Float32Array): number {
  const peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0), byPeak = peak(syn) / Math.max(1e-4, peak(x));
  const rs = activeRmsDb(syn), rx = activeRmsDb(x);
  return Number.isFinite(rs) && Number.isFinite(rx) ? Math.min(10 ** ((rs - rx) / 20), byPeak * 1.41) : byPeak;
}
function cue(kind: SfxKind, variant: number, len?: number): Float32Array {
  const syn = synth(kind, variant, len), f = sampleFile(kind, variant);
  if (!f) return syn;
  try { const x = readWav16(f), g = matchGain(syn, x); return x.map(v => v * g); } catch { return syn; }
}

function readWav16(file: string): Float32Array {
  // narration files are converted to mono 44.1k s16 raw by ffmpeg, then read as raw PCM
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-f', 's16le', '-ac', '1', '-ar', String(SR), '-'], {maxBuffer: 1 << 29});
  const s = new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 2));
  return Float32Array.from(s, x => x / 32768);
}

function writeWav(file: string, data: Float32Array) {
  const buf = Buffer.alloc(44 + data.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + data.length * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(data.length * 2, 40);
  for (let i = 0; i < data.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, data[i])) * 32767), 44 + i * 2);
  fs.writeFileSync(file, buf);
}

const add = (dst: Float32Array, src: Float32Array, at: number, gain = 1) => {
  const o = Math.floor(at * SR);
  for (let i = 0; i < src.length && o + i < dst.length; i++) if (o + i >= 0) dst[o + i] += src[i] * gain;
};

/** RMS in dB over the active samples only (above a -45 dBFS gate), so pauses do not make a scene look quiet. -Infinity when there is no speech. */
export function activeRmsDb(x: Float32Array): number {
  const gate = 10 ** (-45 / 20);
  let sum = 0, n = 0;
  for (const v of x) if (Math.abs(v) > gate) { sum += v * v; n++; }
  return n ? 10 * Math.log10(sum / n) : -Infinity;
}

/** Linear gains that pull every scene's speech level to the episode median (clamped to +-6 dB, never past -0.5 dBFS peak). Silent scenes get 1. */
export function sceneGains(scenes: Float32Array[]): number[] {
  const db = scenes.map(activeRmsDb), live = db.filter(Number.isFinite).sort((a, b) => a - b);
  if (live.length < 2) return scenes.map(() => 1);
  const target = live[Math.floor((live.length - 1) / 2)];
  return scenes.map((x, i) => {
    if (!Number.isFinite(db[i])) return 1;
    let g = 10 ** (Math.max(-6, Math.min(6, target - db[i])) / 20), peak = 0;
    for (const v of x) peak = Math.max(peak, Math.abs(v));
    if (peak * g > 0.944) g = Math.max(0.5, 0.944 / peak);
    return g;
  });
}

/** Voice finish chain (A3.13): rumble cut, a little warmth and presence, de-ess (synthetic sibilants are harsh), light compression so quiet words
 *  stay audible under music, then a peak catch at -9 dBFS. The voice reaches it at VOICE_RMS, so the peak-to-loudness ratio ends near 12 dB and the
 *  final -14 LUFS gain fits under -1 dBTP (before: the mix ended at -15.6 LUFS on s3-spices because the final limiter ate the gain). */
const VOICE_FX = 'highpass=f=80,equalizer=f=170:t=q:w=1:g=1.5,equalizer=f=3200:t=q:w=1.2:g=1.8,deesser=i=0.35:m=0.5:f=0.5,lowpass=f=12000,acompressor=threshold=0.1:ratio=3:attack=2:release=100:makeup=2,alimiter=limit=0.35:level=disabled:attack=2:release=60,';
/** Speech level (active RMS, dBFS) the voice stem is normalised to before VOICE_FX. */
export const VOICE_RMS = -20;
/** Final mix: -14 LUFS integrated, sample ceiling -1.7 dBFS (true peak lands near -1.5 dBTP; the qa gate wants <= -1). */
const MIX_LUFS = -14, MIX_CEIL = 0.82;
/** Integrated loudness (LUFS) of `file` through filter `af` (ffmpeg ebur128); NaN when silent. */
export function lufs(file: string, af = ''): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', `${af}ebur128`, '-f', 'null', '-'], {encoding: 'utf8', maxBuffer: 1 << 26});
  const s = (r.stderr ?? '').slice((r.stderr ?? '').lastIndexOf('Summary:'));
  return Number(/I:\s+(-?[\d.]+) LUFS/.exec(s)?.[1] ?? NaN);
}

/** Music gain curve: +4 dB lift (1.6x) with 0.6 s ramps over the cold open, every big_number/stats beat and the outro, 1.0 elsewhere. */
export function swellExpr(dec: EpisodeDecisions, total: number): string {
  const win: [number, number][] = [[0, 3.5]];
  for (const d of dec.scenes) if (d.type === 'big_number' || d.type === 'stats') win.push([d.startSec + Math.max(0, (d.elements?.[0] ?? 0) - 0.4), d.startSec + d.durSec]);
  win.push([Math.max(0, total - 5), total]);
  const R = 0.6;
  return '1+' + win.slice(0, 40).map(([a, b]) => `0.6*clip(min((t-${a.toFixed(2)})/${R},(${b.toFixed(2)}-t)/${R}),0,1)`).join('+');
}

/**
 * Builds the final audio: narration (if audio/scene-N.wav exists) + SFX + music bed (if assets/music has a track,
 * ducked under the voice with sidechain compression), then loudnorm to about -14 LUFS.
 */
export async function mixAudio(dir: string, ep: Episode, dec: EpisodeDecisions, timings: Timings, totalSec: number): Promise<string> {
  const n = Math.ceil(totalSec * SR);
  const sfx = new Float32Array(n);
  const voice = new Float32Array(n);
  const cache = new Map<string, Float32Array>();
  let hasVoice = false;
  const takes = dec.scenes.map((_, i) => { const f = ['wav', 'mp3', 'm4a'].map(e => `${dir}audio/scene-${i + 1}.${e}`).find(p => fs.existsSync(p)); return f ? readWav16(f) : null; });
  const gains = sceneGains(takes.map(t => t ?? new Float32Array(0))); // voice level consistency between scenes
  // 3D: the spec is written after `direct`, so its action sounds (hammer clank, rattle, weld hiss...) are added here, on the same timeline
  const spec = ep.style?.format === '3d' ? (() => { try { return JSON.parse(fs.readFileSync(`${dir}blender/spec.json`, 'utf8')) as Spec3d; } catch { return null; } })() : null;
  dec.scenes.forEach((d, i) => {
    const cues = spec ? [...d.sfx.filter(c => c.kind !== 'whoosh'), ...actionCues(spec, i, d.durSec)] : [...d.sfx]; // actionCues brings the whip whoosh too
    // ref G sticker (GULP!, TSSS!): its sound on the word it pops on (same timing as the renderer's Stickers)
    const st = ep.scenes?.[i]?.sticker, sk = st ? stickerSfx(st.text) : null, tm = timings?.scenes?.[i];
    if (st && sk && tm) cues.push({t: stickerAt(tm.words.map(w => ({w: w.w, start: w.start - tm.start + d.speechStart})), st.at, d.speechStart), kind: sk, variant: i % 6});
    for (const c of cues) {
      const k = `${c.kind}${c.variant}:${c.dur ?? ''}`;
      if (!cache.has(k)) cache.set(k, cue(c.kind, c.variant, c.dur));
      add(sfx, cache.get(k)!, d.startSec + c.t, sfxGain(c.kind));
    }
    if (takes[i]) { hasVoice = true; add(voice, takes[i]!, d.startSec + d.speechStart, gains[i]); }
  });
  void timings;

  fs.mkdirSync(`${dir}build`, {recursive: true});
  const sfxWav = `${dir}build/sfx.wav`, voiceWav = `${dir}build/voice.wav`, mixed = `${dir}build/mix-raw.wav`, out = `${dir}build/mix.wav`;
  writeWav(sfxWav, sfx);
  const vDb = activeRmsDb(voice), vPeak = voice.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  if (Number.isFinite(vDb)) { const vg = Math.min(10 ** ((VOICE_RMS - vDb) / 20), 0.99 / vPeak); for (let i = 0; i < voice.length; i++) voice[i] *= vg; } // voice loudness normalised, never clipped by the 16-bit stem
  writeWav(voiceWav, voice);

  const musicDir = process.env.YT_MUSIC_DIR ? process.env.YT_MUSIC_DIR.replace(/\/?$/, '/') : new URL('../../assets/music/', import.meta.url).pathname;
  const beds = fs.existsSync(musicDir) ? fs.readdirSync(musicDir).filter(f => /\.(mp3|wav|m4a|ogg)$/i.test(f)) : [];
  const track = dec.music?.track && beds.includes(dec.music.track) ? dec.music.track : beds[0]; // director's mood bed, else any bed
  // room tone: a very quiet brown-noise floor so pauses are not digital silence (about -52 dBFS)
  const args = ['-y', '-loglevel', 'error', '-i', voiceWav, '-i', sfxWav, '-f', 'lavfi', '-i', `anoisesrc=color=brown:amplitude=0.004:sample_rate=${SR}:duration=${totalSec.toFixed(3)}`];
  // voice is the sidechain key for both the SFX duck and the (optional) music duck
  const sfxDuck = 'sidechaincompress=threshold=0.03:ratio=4:attack=5:release=200';
  let filter: string;
  if (track) {
    // per-episode variation: the bed starts at a seed-chosen bar (beds are loop-safe, so any bar works)
    const offset = musicOffset(ep.id, ep.seed, bedBpm(track, musicDir)); // same bar the director snapped the cuts to
    args.push('-stream_loop', '-1', '-i', `${musicDir}${track}`);
    const swell = swellExpr(dec, totalSec);
    // music at -22 dB, sidechain-ducked by the voice, then summed with voice + ducked sfx
    filter = '[0:a]' + VOICE_FX + 'asplit=3[v][k1][k2];[1:a][k1]' + sfxDuck + '[sfxd];' +
      '[3:a]' + (offset ? `atrim=start=${offset.toFixed(3)},asetpts=PTS-STARTPTS,` : '') + 'volume=0.12,volume=\'' + swell + '\':eval=frame,atrim=0:' + totalSec.toFixed(3) + '[m];[m][k2]sidechaincompress=threshold=0.02:ratio=2.6:attack=20:release=400:makeup=1[duck];' +
      '[v][sfxd][duck][2:a]amix=inputs=4:normalize=0[o]';
  } else {
    filter = '[0:a]' + VOICE_FX + 'asplit=2[v][k1];[1:a][k1]' + sfxDuck + '[sfxd];[v][sfxd][2:a]amix=inputs=3:normalize=0[o]';
  }
  execFileSync('ffmpeg', [...args, '-filter_complex', filter, '-map', '[o]', '-t', totalSec.toFixed(3), mixed]);

  // linear gain to -14 LUFS into a peak limiter; the limiter shaves a little loudness, so the gain is measured and corrected (at most twice)
  const fin = (g: number) => `volume=${g.toFixed(2)}dB,alimiter=limit=${MIX_CEIL}:level=disabled:attack=5:release=50`;
  let g = MIX_LUFS - lufs(mixed);
  if (!Number.isFinite(g)) g = 0; // silent mix
  for (let k = 0; k < 2 && g; k++) { const d = MIX_LUFS - lufs(mixed, `${fin(g)},`); if (!(Math.abs(d) > 0.2)) break; g += d; }
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mixed, '-af', fin(g), '-ar', '44100', out]);
  void hasVoice;
  return out;
}
