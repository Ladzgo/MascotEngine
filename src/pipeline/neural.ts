// Neural TTS engines behind one adapter: kokoro (local, Apache-2.0), piper (local, MIT), edge (online, Microsoft neural voices, keyless).
// Python lives in the project venv (.venv-tts, `npm run setup:voice`); scripts/tts/bridge.py does the synthesis, this file does
// text preparation (speech.ts), clause assembly with pauses, post-processing, alignment and caching.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {Episode} from '../schema.js';
import {detectAligner, mapToNarration, probeDuration, proportionalWords, runAligner, type RelWord} from './align.js';
import {SHORT_GAP, SHORT_PACE, segmentize, spoken} from './speech.js';
import {paceFor} from '../draft/style.js';
import {FPS, LEAD_IN, MIN_SCENE, SCENE_GAP, TRIM_AF, alignLang, audioKey, cacheGet, cachePut, episodeLang, type SceneTiming, type TTSAdapter, type Timings} from './tts.js';

const ROOT = new URL('../../', import.meta.url).pathname;
export type NeuralName = 'kokoro' | 'piper' | 'edge' | 'chatterbox' | 'qwen';
const py = () => process.env.TTS_PYTHON || path.join(ROOT, '.venv-tts/bin/python');
/** Chatterbox (Resemble AI, MIT) needs torch, so it lives in its own venv: python3 -m venv data/models/chatterbox-venv && data/models/chatterbox-venv/bin/pip install chatterbox-tts 'setuptools<81' (weights ~6 GB in ~/.cache/huggingface). */
const cbPy = () => process.env.CHATTERBOX_PYTHON || path.join(ROOT, 'data/models/chatterbox-venv/bin/python');
/** Qwen3-TTS (Apache) runs through mlx-audio (MIT, Apple-native) in its own venv: data/models/mlx-venv (pip install mlx-audio soundfile). */
const qwenPy = () => process.env.QWEN_PYTHON || path.join(ROOT, 'data/models/mlx-venv/bin/python');
const modelsDir = () => (process.env.TTS_MODELS || path.join(ROOT, 'data/models/tts')).replace(/\/?$/, '/');
const hasPkg = (mod: string) => fs.existsSync(py()) && spawnSync(py(), ['-c', `import importlib.util as u,sys;sys.exit(0 if u.find_spec("${mod}") else 1)`]).status === 0;

/** Default voices per engine and language; TTS_VOICE (or a per-engine TTS_VOICE_<ENGINE>) overrides. */
const VOICES: Record<NeuralName, Record<string, string>> = {
  kokoro: {en: 'am_fenrir', gb: 'bf_emma'}, // male narrator by default: 12-voice bake-off in docs/TTS.md (161 wpm, pitch var 4.36 st through the clause pipeline)
  piper: {en: 'en_US-ryan-high', hu: 'hu_HU-anna-medium'},
  chatterbox: {en: 'chatterbox'},
  qwen: {en: 'qwen:storyteller'},
  edge: {en: 'en-US-AndrewMultilingualNeural', hu: 'hu-HU-NoemiNeural', de: 'de-DE-ConradNeural', es: 'es-ES-ElviraNeural'},
};
/** Speed factor per voice so every voice lands near af_heart's pace at the same clause speeds (measured on 3 Short scripts at speed 0.89:
 *  af_heart 148 wpm, am_fenrir 170, am_puck 175, bm_george 145, am_michael 135, bf_emma 164, piper ryan 174; kokoro's rate is not linear in speed, so these are rounded). */
export const VOICE_RATE: Record<string, number> = {chatterbox: 0.85, qwen: 0.93, am_fenrir: 0.94, am_puck: 0.92, bf_emma: 0.95, am_michael: 1.06, 'en_US-ryan-high': 0.9};
/** Per-line emotion tag (scene.emotion) as delivery: a pace nudge for every neural engine (kokoro/piper speed, edge rate, qwen/chatterbox stretch) and
 *  chatterbox's exaggeration on top of the voice's own. Only strong emotions: pose-only tags (explaining, thinking, smug...) leave the read as it is. */
const EMOTION_VOICE: Record<string, {pace: number; exag: number}> = {excited: {pace: 1.05, exag: 0.2}, shocked: {pace: 1.04, exag: 0.25}, angry: {pace: 1.04, exag: 0.2}, sad: {pace: 0.94, exag: -0.1}, worried: {pace: 0.97, exag: 0.05}};
export const emotionVoice = (e?: string) => EMOTION_VOICE[e ?? ''] ?? {pace: 1, exag: 0};
const rateOf = (voice: string) => VOICE_RATE[voice] ?? VOICE_RATE[voice.split(':')[0]] ?? 1;
/** `chatterbox:<name>` clones the reference in data/voices/<name>.json ({ref: wav path relative to data/voices, exaggeration, cfg, rate?, source}); plain `chatterbox` is the built-in voice. */
export function chatterboxVoice(voice: string): {ref: string; exaggeration: number; cfg: number} | undefined {
  const m = /^chatterbox:([a-z0-9-]+)$/.exec(voice);
  if (!m) return undefined;
  const dir = path.join(ROOT, 'data/voices'), c = JSON.parse(fs.readFileSync(path.join(dir, `${m[1]}.json`), 'utf8'));
  return {ref: path.join(dir, c.ref), exaggeration: c.exaggeration ?? 0.5, cfg: c.cfg ?? 0.5};
}
/** `qwen:<name>` clones the designed voice in data/voices/<name>.json ({ref: 24 kHz wav relative to data/voices, ref_text: its transcript, design: the prompt it was made from}). */
export function qwenVoice(voice: string, dir = path.join(ROOT, 'data/voices')): {ref: string; ref_text: string} | undefined {
  const m = /^qwen:([a-z0-9-]+)$/.exec(voice);
  if (!m) return undefined;
  const c = JSON.parse(fs.readFileSync(path.join(dir, `${m[1]}.json`), 'utf8'));
  if (typeof c.ref !== 'string' || typeof c.ref_text !== 'string' || !c.ref_text.trim()) throw new Error(`data/voices/${m[1]}.json needs "ref" and "ref_text"`);
  return {ref: path.join(dir, c.ref), ref_text: c.ref_text.trim()};
}
/** Engines voiced a scene group at once (see voiceTogether): chatterbox and qwen always (they restart their melody on every call);
 *  kokoro, piper, edge and say with TTS_WHOLE=1 (their clause pipeline was tuned by ear, docs/TTS.md: switch by A/B); TTS_WHOLE=0 turns it off. */
export const wholeTake = (e: string, env: NodeJS.ProcessEnv = process.env) => env.TTS_WHOLE !== '0' && (e === 'chatterbox' || e === 'qwen' || env.TTS_WHOLE === '1');
const cloneOf = (e: NeuralName, v: string) => e === 'chatterbox' ? chatterboxVoice(v) : e === 'qwen' ? qwenVoice(v) : undefined;
/** An episode's style voice, only when it is a voice id of this engine (a kokoro "am_fenrir" must not reach piper after a fallback). */
export const styleVoice = (e: NeuralName, v?: string) => v && ({kokoro: /^[a-z][fm]_[a-z]+$/, piper: /^[a-z]{2}_[A-Z]{2}-[a-z_]+-[a-z]+$/, edge: /^[a-z]{2}-[A-Z]{2}-\w+Neural$/, chatterbox: /^chatterbox(:[a-z0-9-]+)?$/, qwen: /^qwen:[a-z0-9-]+$/}[e]).test(v) ? v : undefined;
export const neuralVoice =(e: NeuralName, lang: string, env: NodeJS.ProcessEnv = process.env) => env[`TTS_VOICE_${e.toUpperCase()}`] || env.TTS_VOICE_ALL || VOICES[e][lang] || VOICES[e].en;

/** Why an engine can or cannot run for a language, and the one command that fixes it (shown by doctor and the Studio). */
export function neuralStatus(e: NeuralName, lang = 'en'): {ok: boolean; detail: string; fix: string; online?: boolean} {
  const fix = 'npm run setup:voice';
  if (process.env.TTS_NEURAL === '0') return {ok: false, detail: 'disabled (TTS_NEURAL=0)', fix: ''};
  if (e === 'chatterbox') return lang === 'en' && fs.existsSync(cbPy()) ? {ok: true, detail: 'Chatterbox (local, MIT; most expressive in our test, ~4x slower than real time on Apple MPS; output carries Resemble\'s inaudible Perth watermark)', fix: ''} : {ok: false, detail: 'Chatterbox venv is not installed (English only)', fix: 'python3 -m venv data/models/chatterbox-venv && data/models/chatterbox-venv/bin/pip install chatterbox-tts "setuptools<81"'};
  if (e === 'qwen') return lang === 'en' && fs.existsSync(qwenPy()) ? {ok: true, detail: 'Qwen3-TTS Base 1.7B via mlx-audio (local, Apache; clones a designed voice from data/voices, ~1 min per sentence on M1)', fix: ''} : {ok: false, detail: 'mlx-audio venv is not installed (English only here)', fix: 'python3 -m venv data/models/mlx-venv && data/models/mlx-venv/bin/pip install mlx-audio soundfile'};
  if (!fs.existsSync(py())) return {ok: false, detail: 'Python voice environment (.venv-tts) is not installed', fix};
  if (e === 'kokoro') {
    if (lang !== 'en') return {ok: false, detail: 'Kokoro is used for English only here', fix: ''};
    if (!fs.existsSync(`${modelsDir()}kokoro-v1.0.onnx`) || !fs.existsSync(`${modelsDir()}voices-v1.0.bin`)) return {ok: false, detail: 'Kokoro model files are missing (data/models/tts)', fix};
    return hasPkg('kokoro_onnx') ? {ok: true, detail: `Kokoro-82M, voice ${neuralVoice('kokoro', lang)}`, fix: ''} : {ok: false, detail: 'kokoro-onnx is not installed in .venv-tts', fix};
  }
  if (e === 'piper') {
    const v = neuralVoice('piper', lang);
    if (!VOICES.piper[lang]) return {ok: false, detail: `no Piper voice configured for "${lang}"`, fix: ''};
    if (!fs.existsSync(`${modelsDir()}${v}.onnx`)) return {ok: false, detail: `Piper voice ${v} is missing (data/models/tts)`, fix};
    return hasPkg('piper') ? {ok: true, detail: `Piper, voice ${v}`, fix: ''} : {ok: false, detail: 'piper-tts is not installed in .venv-tts', fix};
  }
  return hasPkg('edge_tts') ? {ok: true, detail: `Microsoft neural voice ${neuralVoice('edge', lang)} (online: the script text is sent to Microsoft)`, fix: '', online: true} : {ok: false, detail: 'edge-tts is not installed in .venv-tts', fix, online: true};
}
export const neuralReady = (e: NeuralName, lang = 'en') => neuralStatus(e, lang).ok;
/** Best offline neural engine for the language. edge sends text to Microsoft, so auto never picks it unless TTS_ONLINE=1. */
export function bestNeural(lang = 'en'): NeuralName | null {
  const order: NeuralName[] = lang === 'en' ? ['kokoro', 'piper'] : ['piper'];
  if (process.env.TTS_ONLINE === '1') order.push('edge');
  return order.find(e => neuralReady(e, lang)) ?? null;
}

const f32 = (file: string): Float32Array => { // any audio file -> mono 44.1k float
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', '44100', '-'], {maxBuffer: 1 << 28});
  if (r.status !== 0) throw new Error(`ffmpeg could not read ${file}: ${String(r.stderr).slice(0, 160)}`);
  return new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + r.stdout.byteLength - (r.stdout.byteLength % 4)));
};
/** Voice sits in a room: 70 Hz high-pass, a faint short early reflection, then the usual edge trim. */
export const neuralPost = () => `highpass=f=70,aecho=0.9:0.9:23|41:0.10|0.06,${TRIM_AF}`; // a function: tts.ts and neural.ts import each other

/** Synthesise `text` (already spoken-form) as clause segments joined with pauses -> mono 44.1k wav at `outWav`. Used by scenes and by voice-test. */
export function renderSpeech(engine: NeuralName, text: string, lang: string, outWav: string, o: {seed?: number; emphasis?: string[]; pace?: number; voice?: string; whole?: boolean; exag?: number} = {}): void {
  const segs = o.whole ? [{text: spoken(text, lang), speed: 1, pauseMs: 0}] : segmentize(spoken(text, lang), {lang, seed: o.seed, emphasis: o.emphasis});
  const tmp = `${outWav}.parts`;
  fs.mkdirSync(tmp, {recursive: true});
  const ext = engine === 'edge' ? 'mp3' : 'wav';
  const voice = o.voice ?? neuralVoice(engine, lang);
  const cb = engine === 'chatterbox' ? chatterboxVoice(voice) : undefined;
  const exaggeration = engine === 'chatterbox' && o.exag ? Math.round(Math.max(0.25, Math.min(1, (cb?.exaggeration ?? 0.5) + o.exag)) * 100) / 100 : undefined;
  const job = {engine, voice, lang, models: modelsDir(), cb, qwen: engine === 'qwen' ? qwenVoice(voice) : undefined, segments: segs.map((s, i) => ({text: s.text, speed: Math.round(s.speed * rateOf(voice) * (o.pace ?? 1) * 1000) / 1000, out: `${tmp}/${i}.${ext}`, ...(exaggeration ? {exaggeration} : {})}))};
  const run = () => spawnSync(engine === 'chatterbox' ? cbPy() : engine === 'qwen' ? qwenPy() : py(), [path.join(ROOT, 'scripts/tts/bridge.py')], {input: JSON.stringify(job), encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 24});
  let r = run();
  if (r.status !== 0 && /LibsndfileError|System error/.test(r.stderr ?? '')) { fs.mkdirSync(tmp, {recursive: true}); r = run(); } // a transient write error seen once on ep011; a second try passes
  if (r.status !== 0) throw new Error(`${engine} failed: ${(r.stderr || r.error?.message || '').split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300)}${engine === 'edge' ? ' (edge-tts needs an internet connection)' : ''}`);
  const parts = segs.map((s, i) => ({a: f32(`${tmp}/${i}.${ext}`), gap: Math.round(s.pauseMs * 44.1)}));
  const out = new Float32Array(parts.reduce((n, p) => n + p.a.length + p.gap, 0));
  let at = 0;
  for (const p of parts) { out.set(p.a, at); at += p.a.length + p.gap; }
  const pcm = Buffer.alloc(out.length * 2);
  for (let i = 0; i < out.length; i++) pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(out[i] * 32767))), i * 2);
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0); hdr.writeUInt32LE(36 + pcm.length, 4); hdr.write('WAVEfmt ', 8); hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20); hdr.writeUInt16LE(1, 22);
  hdr.writeUInt32LE(44100, 24); hdr.writeUInt32LE(88200, 28); hdr.writeUInt16LE(2, 32); hdr.writeUInt16LE(16, 34); hdr.write('data', 36); hdr.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(outWav, Buffer.concat([hdr, pcm]));
  fs.rmSync(tmp, {recursive: true, force: true});
}

/** Word times when the aligner heard the spoken form (numbers as words): group its words back onto the narration tokens. */
function mapSpoken(narration: string, lang: string, rec: RelWord[]): RelWord[] {
  const toks = narration.split(/\s+/).filter(Boolean), counts = toks.map(t => Math.max(1, spoken(t, lang).split(/\s+/).filter(Boolean).length));
  if (rec.length !== counts.reduce((a, b) => a + b, 0)) return mapToNarration(narration, rec);
  let k = 0;
  return toks.map((w, i) => { const g = rec.slice(k, k + counts[i]); k += counts[i]; return {w, start: g[0].start, end: g[g.length - 1].end}; });
}

/** Split consecutive scenes into groups of at most `max` narration chars (a longer scene stands alone). */
export const sceneGroups = (lens: number[], max = 300): number[][] => lens.reduce<number[][]>((gs, n, i) => {
  const g = gs.at(-1);
  if (g && g.reduce((a, j) => a + lens[j], 0) + n <= max) g.push(i); else gs.push([i]);
  return gs;
}, []);

/** Groups voiced in one take: only those with no scene cached, so an edited line re-records alone on the per-scene path, never its neighbours. */
export const freshGroups = (lens: number[], cached: (i: number) => boolean): number[][] => sceneGroups(lens).filter(g => !g.some(cached));

/** Chatterbox and Qwen restart their melody on every call (user A/B 2026-11-30: per-sentence takes sounded AI, the paragraph take M1 did not), so
 *  consecutive scenes are voiced in one take (~300 chars, under its ~40 s limit) and cut apart midway between the aligner's words.
 *  `speak` writes the raw take (text joined with spaces) to a wav; `post` is the engine's clean-up filter.
 *  Fills each scene's audio cache; a group that fails falls back to the per-scene path in synthesize. */
export function voiceTogether(label: string, ep: Episode, outDir: string, L: string, lang: string, aligner: NonNullable<ReturnType<typeof detectAligner>>, keyOf: (i: number) => string, speak: (text: string, wav: string, scenes: number[]) => void, post = neuralPost()): void {
  for (const g of freshGroups(ep.scenes.map(s => s.narration.length), i => !!cacheGet(`${outDir}audio/scene-${i + 1}.mp3`, keyOf(i)))) {
    const files = g.map(i => `${outDir}audio/scene-${i + 1}.mp3`);
    const base = `${outDir}audio/group-${g[0] + 1}`, narr = g.map(i => ep.scenes[i].narration);
    try {
      speak(narr.join(' '), `${base}.wav`, g);
      const c = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', `${base}.wav`, '-af', post, '-ar', '44100', `${base}.post.wav`], {encoding: 'utf8'});
      if (c.status !== 0) throw new Error((c.stderr || '').slice(0, 200));
      const rel = mapSpoken(narr.join(' '), L, runAligner(aligner, `${base}.post.wav`, lang)), total = probeDuration(`${base}.post.wav`);
      const counts = narr.map(n => n.split(/\s+/).filter(Boolean).length);
      if (rel.length !== counts.reduce((a, b) => a + b, 0)) throw new Error('aligner words do not match the narration');
      const parts = counts.map((n, k) => rel.slice(counts.slice(0, k).reduce((a, b) => a + b, 0)).slice(0, n));
      const cuts = [0, ...parts.slice(1).map((p, k) => (parts[k].at(-1)!.end + p[0].start) / 2), total];
      g.forEach((i, k) => {
        const e = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(cuts[k]), '-to', String(cuts[k + 1]), '-i', `${base}.post.wav`, '-codec:a', 'libmp3lame', '-q:a', '3', files[k]], {encoding: 'utf8'});
        if (e.status !== 0) throw new Error((e.stderr || '').slice(0, 200));
        cachePut(files[k], {key: keyOf(i), dur: probeDuration(files[k]), rel: parts[k].map(w => ({w: w.w, start: w.start - cuts[k], end: w.end - cuts[k]}))});
      });
      console.log(`scenes ${g[0] + 1}-${g.at(-1)! + 1}: voiced in one ${label} take`);
    } catch (e) { console.warn(`${label} group ${g[0] + 1}: ${(e as Error).message.slice(0, 160)}; voicing these scenes one by one`); }
    for (const f of ['wav', 'post.wav']) fs.rmSync(`${base}.${f}`, {force: true});
  }
}

export class NeuralTTS implements TTSAdapter {
  constructor(public name: NeuralName) {}
  async synthesize(ep: Episode, outDir: string): Promise<Timings> {
    const L = episodeLang(ep), st = neuralStatus(this.name, L);
    if (!st.ok) throw new Error(`${this.name} voice is not ready: ${st.detail}.${st.fix ? ` Fix: ${st.fix}` : ''}`);
    if (this.name === 'edge') console.warn('edge engine: the narration text is sent to Microsoft to be spoken.');
    fs.mkdirSync(`${outDir}audio`, {recursive: true});
    const aligner = detectAligner(), lang = aligner === 'whisper-cli' ? alignLang(ep) : L, voice = styleVoice(this.name, ep.style?.voice) ?? neuralVoice(this.name, L);
    let t = LEAD_IN;
    const scenes: SceneTiming[] = [], short = ep.format === 'short', pace = ep.style?.wpm ? paceFor(ep.style.wpm) : short ? SHORT_PACE : 1, gap = short ? SHORT_GAP : SCENE_GAP;
    const emo = (i: number) => emotionVoice(ep.scenes[i].emotion), paceAt = (i: number) => emo(i).pace === 1 ? pace : Math.round(pace * emo(i).pace * 1000) / 1000; // a neutral line keeps its old cache key
    const keyOf = (index: number) => {
      const s = ep.scenes[index];
      const p = paceAt(index), ex = this.name === 'chatterbox' ? emo(index).exag : 0;
      const segs = segmentize(spoken(s.narration, L), {lang: L, seed: index + 1, emphasis: 'emphasis' in s ? s.emphasis : []}).map(x => `${x.text}@${x.speed}/${x.pauseMs}`).join('|') + `@${rateOf(voice)}${p === 1 ? '' : `x${p}`}${ex ? `e${ex}` : ''}`; // speed/pause/emotion changes re-voice on their own
      const whole = wholeTake(this.name);
      return audioKey(this.name, voice + JSON.stringify(whole ? cloneOf(this.name, voice) ?? '' : ''), whole ? 'neural5w' : 'neural5', neuralPost(), lang ?? '', aligner ?? '', s.narration, segs);
    };
    const mean = (g: number[], f: (i: number) => number) => g.reduce((a, i) => a + f(i), 0) / g.length; // one take carries one delivery: the group's average
    if (wholeTake(this.name) && aligner && lang) voiceTogether(this.name, ep, outDir, L, lang, aligner, keyOf, (text, wav, g) => renderSpeech(this.name, text, L, wav, {pace: mean(g, paceAt), voice, whole: true, exag: mean(g, i => emo(i).exag)}));
    for (const [index, s] of ep.scenes.entries()) {
      const file = `${outDir}audio/scene-${index + 1}.mp3`, wav = `${outDir}audio/scene-${index + 1}.wav`;
      const key = keyOf(index), cached = cacheGet(file, key);
      let dur: number, rel: RelWord[];
      if (cached) { dur = cached.dur; rel = cached.rel; console.log(`scene ${index + 1}: audio cached`); } else {
        renderSpeech(this.name, s.narration, L, wav, {seed: index + 1, emphasis: 'emphasis' in s ? s.emphasis : [], pace: paceAt(index), voice, exag: emo(index).exag});
        const c = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', wav, '-af', neuralPost(), '-ar', '44100', '-codec:a', 'libmp3lame', '-q:a', '3', file], {encoding: 'utf8'});
        fs.rmSync(wav, {force: true});
        if (c.status !== 0) throw new Error(`ffmpeg failed on scene ${index + 1}: ${(c.stderr || '').slice(0, 200)}`);
        dur = probeDuration(file);
        rel = [];
        if (aligner && lang) { try { rel = mapSpoken(s.narration, L, runAligner(aligner, file, lang)); } catch (e) { console.warn(`Aligner failed on scene ${index + 1}, using proportional timing: ${(e as Error).message.slice(0, 120)}`); } }
        if (!rel.length) rel = proportionalWords(s.narration, 0, dur);
        cachePut(file, {key, dur, rel});
      }
      const r9 = (n: number) => Math.round(n * 1e9) / 1e9;
      const words = rel.map(w => ({w: w.w, start: r9(t + w.start), end: r9(t + w.end)}));
      const end = Math.max(t + dur + 0.05, t + MIN_SCENE);
      scenes.push({index, start: r9(t), end: r9(end), audioFile: file, words});
      t = end + gap;
    }
    return {engine: this.name, fps: FPS, total: Math.round(t * 1e9) / 1e9, scenes};
  }
}
