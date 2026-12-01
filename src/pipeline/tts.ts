import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {loadChannel} from '../channel/channel.js';
import {langCode, langInfo} from '../channel/lang.js';
import {whisperModel} from './align.js';
import {whisperLang} from '../clipper/lang.js';
import type {Episode} from '../schema.js';
import {formatFor} from '../engine/formats.js';
import {NeuralTTS, bestNeural, neuralReady, voiceTogether, wholeTake} from './neural.js';
import {detectAligner, mapToNarration, probeDuration, proportionalWords, runAligner, type AlignerName, type RelWord} from './align.js';

export type WordTiming = {w: string; start: number; end: number};
export type SceneTiming = {
  index: number;
  start: number; // seconds from episode start
  end: number;
  audioFile?: string;
  words: WordTiming[];
};
export type Timings = {engine: string; fps: number; total: number; scenes: SceneTiming[]};

/** Every TTS engine implements this; paid engines stay optional plug-ins. */
export interface TTSAdapter {
  name: string;
  synthesize(ep: Episode, outDir: string): Promise<Timings>;
}

const WPS = 2.6; // words per second for estimates
export const LEAD_IN = 0.4;
export const SCENE_GAP = 0.5;
export const MIN_SCENE = 1.2;
/** Cut leading/trailing silence of synthesized speech (keeps pauses between sentences short). */
export const TRIM_AF = 'silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.03,areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.05,areverse';
export const FPS = 30;

export function tokenize(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

export class SilentTTS implements TTSAdapter {
  name = 'silent';
  async synthesize(ep: Episode): Promise<Timings> {
    let t = LEAD_IN;
    const scenes: SceneTiming[] = ep.scenes.map((s, index) => {
      const toks = tokenize(s.narration);
      // weight by length so long words take longer; add a small pause at punctuation
      const weights = toks.map(w => Math.max(3, w.replace(/[^\p{L}\p{N}]/gu, '').length) + (/[.,!?;:]$/.test(w) ? 3 : 0));
      const sum = weights.reduce((a, b) => a + b, 0);
      const speech = toks.length / WPS;
      let cursor = t;
      const words = toks.map((w, i) => {
        const d = (weights[i] / sum) * speech;
        const wt = {w, start: round(cursor), end: round(cursor + d)};
        cursor += d;
        return wt;
      });
      const end = Math.max(cursor + 0.05, t + MIN_SCENE);
      const st: SceneTiming = {index, start: round(t), end: round(end), words};
      t = end + SCENE_GAP;
      return st;
    });
    return {engine: this.name, fps: FPS, total: round(t), scenes};
  }
}

/** Per-scene audio cache: `scene-N.mp3.cache.json` holds a hash of everything that shapes the audio (engine, voice, language, text, aligner) plus the measured duration and word times. TTS_NOCACHE=1 disables. */
type Cached = {key: string; dur: number; rel: RelWord[]};
export const audioKey = (...parts: (string | undefined)[]) => crypto.createHash('sha1').update(parts.map(p => p ?? '').join('\u0001')).digest('hex').slice(0, 16);
export function cacheGet(file: string, key: string): Cached | null {
  if (process.env.TTS_NOCACHE || !fs.existsSync(file)) return null;
  try { const c = JSON.parse(fs.readFileSync(`${file}.cache.json`, 'utf8')) as Cached; return c.key === key ? c : null; } catch { return null; }
}
export const cachePut = (file: string, c: Cached) => fs.writeFileSync(`${file}.cache.json`, JSON.stringify(c));

/** The episode's channel language code (en when the channel is unknown). */
export function episodeLang(ep: Episode): string {
  try { return langCode(loadChannel(ep.channel ?? 'default').language); } catch { return 'en'; }
}

/** whisper language for aligning this episode's audio, or null (with a warning) when the installed model cannot do it. */
export function alignLang(ep: Episode): string | null {
  const lang = episodeLang(ep), model = whisperModel();
  try { return whisperLang(model ?? '', lang); }
  catch (e) { console.warn(`Word timing for ${lang}: ${(e as Error).message} Using proportional timing.`); return null; }
}

/** macOS say speech rate in words per minute: SAY_RATE env, else the language default (English: the system default). */
export const sayRate = (ep: Episode, env: NodeJS.ProcessEnv = process.env): number | undefined => (Number(env.SAY_RATE) || langInfo(episodeLang(ep)).sayRate);

/** macOS say voice: SAY_VOICE env, else the channel preset, else the language default (hu: Tünde), else Samantha. */
export function pickSayVoice(ep: Episode, env: NodeJS.ProcessEnv = process.env): string {
  let v: string | undefined;
  try { v = loadChannel(ep.channel ?? 'default').sayVoice; } catch { /* unknown channel */ }
  return env.SAY_VOICE || v || langInfo(episodeLang(ep)).say || 'Samantha';
}

/** Channel voiceId wins over ELEVENLABS_VOICE_ID. */
export function pickVoiceId(ep: Episode, env: NodeJS.ProcessEnv = process.env): string | undefined {
  let id: string | undefined;
  try { id = loadChannel(ep.channel ?? 'default').voiceId; } catch { /* unknown channel: env fallback */ }
  return id || env.ELEVENLABS_VOICE_ID;
}

export class ElevenLabsTTS implements TTSAdapter {
  name = 'eleven';
  async synthesize(ep: Episode, outDir: string): Promise<Timings> {
    const key = process.env.ELEVENLABS_API_KEY;
    const voice = pickVoiceId(ep);
    if (!key || !voice) throw new Error('Set ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID in .env');
    fs.mkdirSync(`${outDir}audio`, {recursive: true});
    let t = LEAD_IN;
    const scenes: SceneTiming[] = [];
    for (const [index, s] of ep.scenes.entries()) {
      const file = `${outDir}audio/scene-${index + 1}.mp3`;
      const cache = `${file}.json`;
      let data: {audio_base64: string; alignment: {characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[]}};
      if (fs.existsSync(file) && fs.existsSync(cache)) {
        data = JSON.parse(fs.readFileSync(cache, 'utf8')); // re-runs don't spend credits
      } else {
        const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps?output_format=mp3_44100_128`, {
          method: 'POST',
          headers: {'xi-api-key': key, 'Content-Type': 'application/json'},
          body: JSON.stringify({text: s.narration, model_id: process.env.ELEVENLABS_MODEL ?? 'eleven_multilingual_v2'}),
        });
        if (!res.ok) throw new Error(`ElevenLabs scene ${index + 1}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
        data = await res.json();
        fs.writeFileSync(file, Buffer.from(data.audio_base64, 'base64'));
        fs.writeFileSync(cache, JSON.stringify({alignment: data.alignment, audio_base64: ''}));
      }
      const {characters: ch, character_start_times_seconds: cs, character_end_times_seconds: ce} = data.alignment;
      const words: WordTiming[] = [];
      let cur: {w: string; start: number; end: number} | null = null;
      ch.forEach((c, i) => {
        if (/\s/.test(c)) { if (cur) words.push(cur); cur = null; return; }
        if (!cur) cur = {w: '', start: round(t + cs[i]), end: 0};
        cur.w += c; cur.end = round(t + ce[i]);
      });
      if (cur) words.push(cur);
      const end = Math.max((words.at(-1)?.end ?? t) + 0.05, t + MIN_SCENE);
      scenes.push({index, start: round(t), end: round(end), audioFile: file, words});
      t = end + SCENE_GAP;
    }
    return {engine: this.name, fps: FPS, total: round(t), scenes};
  }
}

export class LocalRecordingTTS implements TTSAdapter {
  name = 'local';
  /** aligner: undefined = auto-detect, null = force proportional fallback (tests). */
  constructor(private aligner?: AlignerName | null) {}
  async synthesize(ep: Episode, outDir: string): Promise<Timings> {
    const found = ep.scenes.map((_, i) => {
      const base = `${outDir}audio/scene-${i + 1}`;
      return ['wav', 'mp3', 'm4a'].map(e => `${base}.${e}`).find(f => fs.existsSync(f)) ?? null;
    });
    const missing = found.flatMap((f, i) => (f ? [] : [`${outDir}audio/scene-${i + 1}.(wav|mp3|m4a)`]));
    if (missing.length) throw new Error(`Missing recording(s): ${missing.join(', ')}`);
    const aligner = this.aligner === undefined ? detectAligner() : this.aligner;
    if (!aligner) console.warn('WARNING: no aligner found (whisper-cli / whisperx / whisper). Using proportional word timing; captions will be approximate.');
    const lang = aligner === 'whisper-cli' ? alignLang(ep) : episodeLang(ep);
    let t = LEAD_IN;
    const scenes: SceneTiming[] = [];
    for (const [index, s] of ep.scenes.entries()) {
      const file = found[index]!;
      const dur = probeDuration(file);
      let rel: RelWord[] = [];
      if (aligner && lang) rel = mapToNarration(s.narration, runAligner(aligner, file, lang));
      if (!rel.length) rel = proportionalWords(s.narration, 0, dur);
      const words = rel.map(w => ({w: w.w, start: round(t + w.start), end: round(t + w.end)}));
      const end = Math.max(t + dur + 0.05, t + MIN_SCENE);
      scenes.push({index, start: round(t), end: round(end), audioFile: file, words});
      t = end + SCENE_GAP;
    }
    return {engine: this.name, fps: FPS, total: round(t), scenes};
  }
}

/**
 * Prosody for macOS `say` via embedded commands: a short silence after each sentence end (longer after ? and ...), a beat at dashes,
 * a light stress on the scene's emphasis words and a slight slow-down on numbers, so the read has phrasing instead of one flat stream.
 * The text the viewer sees (and the aligner maps against) is unchanged; only what is spoken gets the tags.
 */
export function prosody(text: string, emphasis: string[] = []): string {
  let t = text.replace(/\s+/g, ' ').trim();
  t = t.replace(/\s*(?:—|–| - )\s*/g, ' [[slnc 260]] ').replace(/\.{3}|…/g, '... [[slnc 380]]');
  t = t.replace(/([.!?])(["')]*)\s+(?=\S)/g, (_, p, q) => `${p}${q} [[slnc ${p === '?' ? 300 : p === '!' ? 240 : 200}]] `);
  t = t.replace(/,\s+(?=\S)/g, ', [[slnc 90]] ');
  for (const e of emphasis) { const w = e.trim().split(/\s+/)[0]; if (w.length > 2) t = t.replace(new RegExp(`(^|\\s)(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=[\\s.,!?]|$)`, 'i'), '$1[[emph +]] $2'); }
  return t;
}

/** Free macOS voice: `say` -> aiff -> mp3 (ffmpeg), proportional word timing. */
export class SayTTS implements TTSAdapter {
  name = 'say';
  async synthesize(ep: Episode, outDir: string): Promise<Timings> {
    const voice = pickSayVoice(ep);
    if (spawnSync('sh', ['-c', 'command -v say'], {stdio: 'ignore'}).status !== 0) {
      throw new Error('The macOS `say` command was not found. The say engine only works on macOS; use --engine silent or eleven.');
    }
    fs.mkdirSync(`${outDir}audio`, {recursive: true});
    const aligner = detectAligner();
    const lang = aligner === 'whisper-cli' ? alignLang(ep) : episodeLang(ep);
    let t = LEAD_IN;
    const scenes: SceneTiming[] = [], rate = sayRate(ep), whole = wholeTake('say');
    const say = (text: string, aiff: string, what: string) => {
      const r = spawnSync('say', ['-v', voice, ...(rate ? ['-r', String(rate)] : []), '-o', aiff, '--', text], {encoding: 'utf8'});
      if (r.error || r.status !== 0) throw new Error(`say failed on ${what} (voice "${voice}"): ${(r.stderr || r.error?.message || '').slice(0, 200)}. List voices with: say -v '?'`);
    };
    const keyOf = (i: number) => audioKey('say', `${voice}@${rate ?? ''}`, whole ? 'prosody2w' : 'prosody2', lang ?? '', aligner ?? '', TRIM_AF, ep.scenes[i].narration);
    if (whole && aligner && lang) voiceTogether('say', ep, outDir, episodeLang(ep), lang, aligner, keyOf, (text, wav, g) => {
      say(prosody(text, g.flatMap(i => { const s = ep.scenes[i]; return 'emphasis' in s ? s.emphasis : []; })), `${wav}.aiff`, `scenes ${g[0] + 1}-${g.at(-1)! + 1}`);
      const c = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', `${wav}.aiff`, wav], {encoding: 'utf8'});
      fs.rmSync(`${wav}.aiff`, {force: true});
      if (c.status !== 0) throw new Error((c.stderr || '').slice(0, 200));
    }, TRIM_AF);
    for (const [index, s] of ep.scenes.entries()) {
      const file = `${outDir}audio/scene-${index + 1}.mp3`;
      const aiff = `${outDir}audio/scene-${index + 1}.aiff`;
      const key = keyOf(index), cached = cacheGet(file, key);
      let dur: number, rel: RelWord[];
      if (cached) { dur = cached.dur; rel = cached.rel; console.log(`scene ${index + 1}: audio cached`); } else {
        say(prosody(s.narration, 'emphasis' in s ? s.emphasis : []), aiff, `scene ${index + 1}`);
        const c = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', aiff, '-af', TRIM_AF, '-ar', '44100', '-codec:a', 'libmp3lame', '-q:a', '4', file], {encoding: 'utf8'});
        fs.rmSync(aiff, {force: true});
        if (c.error || c.status !== 0) throw new Error(`ffmpeg failed on scene ${index + 1}: ${(c.stderr || c.error?.message || '').slice(0, 200)}`);
        dur = probeDuration(file);
        rel = [];
        if (aligner && lang) { try { rel = mapToNarration(s.narration, runAligner(aligner, file, lang)); } catch (e) { console.warn(`Aligner failed on scene ${index + 1}, using proportional timing: ${(e as Error).message.slice(0, 120)}`); } }
        if (!rel.length) rel = proportionalWords(s.narration, 0, dur);
        cachePut(file, {key, dur, rel});
      }
      const words = rel.map(w => ({w: w.w, start: round(t + w.start), end: round(t + w.end)}));
      const end = Math.max(t + dur + 0.05, t + MIN_SCENE);
      scenes.push({index, start: round(t), end: round(end), audioFile: file, words});
      t = end + SCENE_GAP;
    }
    return {engine: this.name, fps: FPS, total: round(t), scenes};
  }
}

const hasBin = (b: string) => spawnSync('sh', ['-c', `command -v "${b}"`], {stdio: 'ignore'}).status === 0;
export const piperBin = () => (process.env.PIPER_BIN && hasBin(process.env.PIPER_BIN) ? process.env.PIPER_BIN : hasBin('piper') ? 'piper' : null);
/** piper voice model for a language: PIPER_MODEL_HU (etc.) wins, else PIPER_MODEL. */
export const piperModel = (lang = 'en', env: NodeJS.ProcessEnv = process.env) => { const m = env[`PIPER_MODEL_${langCode(lang).toUpperCase()}`] || env.PIPER_MODEL; return m && fs.existsSync(m) ? m : null; };
export const piperAvailable = (lang = 'en') => !!piperBin() && !!piperModel(lang);

/** Keyless Linux voices: espeak-ng or piper -> wav -> mp3 (ffmpeg); whisper-aligned or proportional word timing. */
export class CliTTS implements TTSAdapter {
  constructor(public name: 'espeak-ng' | 'piper') {}
  private speak(text: string, wav: string, lang: string) {
    if (this.name === 'piper') return spawnSync(piperBin()!, ['--model', piperModel(lang)!, '--output_file', wav], {input: text, encoding: 'utf8', timeout: 120000});
    return spawnSync('espeak-ng', ['-v', process.env.ESPEAK_VOICE || langInfo(lang).espeak, '-s', process.env.ESPEAK_SPEED || String(langInfo(lang).espeakSpeed), '-w', wav, '--', text], {encoding: 'utf8', timeout: 120000});
  }
  async synthesize(ep: Episode, outDir: string): Promise<Timings> {
    if (this.name === 'piper' ? !piperAvailable(episodeLang(ep)) : !hasBin('espeak-ng')) {
      throw new Error(this.name === 'piper' ? `piper not found or no voice model for "${episodeLang(ep)}": set PIPER_BIN (or put piper on PATH) and PIPER_MODEL (or PIPER_MODEL_${episodeLang(ep).toUpperCase()}) to a .onnx voice.` : 'espeak-ng not found. Install it (apt install espeak-ng) or use --engine silent.');
    }
    fs.mkdirSync(`${outDir}audio`, {recursive: true});
    const aligner = detectAligner();
    const lang = aligner === 'whisper-cli' ? alignLang(ep) : episodeLang(ep);
    let t = LEAD_IN;
    const scenes: SceneTiming[] = [];
    for (const [index, s] of ep.scenes.entries()) {
      const file = `${outDir}audio/scene-${index + 1}.mp3`;
      const wav = `${outDir}audio/scene-${index + 1}.wav`;
      const L = episodeLang(ep);
      const key = audioKey(this.name, this.name === 'piper' ? piperModel(L) ?? '' : `${process.env.ESPEAK_VOICE || langInfo(L).espeak}/${process.env.ESPEAK_SPEED || langInfo(L).espeakSpeed}`, lang ?? '', aligner ?? '', TRIM_AF, s.narration), cached = cacheGet(file, key);
      let dur: number, rel: RelWord[];
      if (cached) { dur = cached.dur; rel = cached.rel; console.log(`scene ${index + 1}: audio cached`); } else {
        const r = this.speak(s.narration, wav, L);
        if (r.error || r.status !== 0) throw new Error(`${this.name} failed on scene ${index + 1}: ${(r.stderr || r.error?.message || '').slice(0, 200)}`);
        const c = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', wav, '-af', TRIM_AF, '-ar', '44100', '-codec:a', 'libmp3lame', '-q:a', '4', file], {encoding: 'utf8'});
        fs.rmSync(wav, {force: true});
        if (c.error || c.status !== 0) throw new Error(`ffmpeg failed on scene ${index + 1}: ${(c.stderr || c.error?.message || '').slice(0, 200)}`);
        dur = probeDuration(file);
        rel = [];
        if (aligner && lang) { try { rel = mapToNarration(s.narration, runAligner(aligner, file, lang)); } catch (e) { console.warn(`Aligner failed on scene ${index + 1}, using proportional timing: ${(e as Error).message.slice(0, 120)}`); } }
        if (!rel.length) rel = proportionalWords(s.narration, 0, dur);
        cachePut(file, {key, dur, rel});
      }
      const words = rel.map(w => ({w: w.w, start: round(t + w.start), end: round(t + w.end)}));
      const end = Math.max(t + dur + 0.05, t + MIN_SCENE);
      scenes.push({index, start: round(t), end: round(end), audioFile: file, words});
      t = end + SCENE_GAP;
    }
    return {engine: this.name, fps: FPS, total: round(t), scenes};
  }
}

/** Default engine: say on macOS, piper/espeak-ng on Linux, else silent. */
export function autoEngineName(lang = 'en'): string {
  const n = bestNeural(lang);
  if (n) return n;
  if (process.platform === 'darwin' && hasBin('say')) return 'say';
  if (piperAvailable()) return 'piper';
  if (hasBin('espeak-ng')) return 'espeak-ng';
  return hasBin('say') ? 'say' : 'silent';
}

/** The voice an episode is spoken with: its own style.voice, else its format's (formats/<format>.json voice, only when the episode names
 *  its format; user 2026-11-30: commentary = hype, whatever the channel), else its channel's style.voice. */
export function episodeVoice(ep: Pick<Episode, 'channel' | 'style'>, chanVoice = (id: string) => { try { return loadChannel(id).style?.voice; } catch { return undefined; } }): string | undefined {
  return ep.style?.voice ?? (ep.style?.format ? formatFor(ep.style).voice : null) ?? chanVoice(ep.channel);
}

/** The engine a run uses: an explicit choice, else the episode voice's engine prefix (qwen:storyteller -> qwen), else auto. */
export const engineFor = (flag: string | undefined, voice?: string) => flag && flag !== 'auto' ? flag : /^(qwen|chatterbox)(:|$)/.exec(voice ?? '')?.[1] ?? 'auto';

export function getEngine(name: string, lang = 'en'): TTSAdapter {
  switch (name) {
    case 'auto': return getEngine(autoEngineName(lang));
    case 'silent': return new SilentTTS();
    case 'eleven': return new ElevenLabsTTS();
    case 'local': return new LocalRecordingTTS();
    case 'say': return new SayTTS();
    case 'kokoro': case 'edge': case 'chatterbox': case 'qwen': return new NeuralTTS(name);
    case 'piper': return neuralReady('piper') ? new NeuralTTS('piper') : new CliTTS('piper');
    case 'espeak-ng': return new CliTTS(name);
    default: throw new Error(`Unknown TTS engine: ${name}`);
  }
}

/** Self-heal: when the chosen engine fails (qwen/chatterbox venv broken, ElevenLabs quota, say missing) speak the episode with the auto
 *  engine instead of ending the run. Own recordings (local) never fall back: a stranger's voice is not a fix. */
export async function synthesizeWithFallback(engine: TTSAdapter, ep: Episode, dir: string, fallback: () => TTSAdapter, warn = console.warn): Promise<{engine: TTSAdapter; timings: Timings}> {
  try { return {engine, timings: await engine.synthesize(ep, dir)}; } catch (e) {
    const alt = engine.name === 'local' ? null : fallback();
    if (!alt || alt.name === engine.name || alt.name === 'silent') throw e; // a mute video is no fix either
    warn(`voice: ${engine.name} failed (${(e as Error).message.split('\n')[0].slice(0, 200)}): speaking it with ${alt.name} instead`);
    return {engine: alt, timings: await alt.synthesize(ep, dir)};
  }
}

export function writeTimings(dir: string, t: Timings) {
  fs.mkdirSync(`${dir}build`, {recursive: true});
  fs.writeFileSync(`${dir}build/timings.json`, JSON.stringify(t, null, 2));
}

const round = (n: number) => Math.round(n * 1e9) / 1e9; // nanosecond precision: relative word times stay identical when a scene moves (render cache keys)
