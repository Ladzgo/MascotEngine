// npx tsx scripts/qa/meaning.ts <episode-id> [--sentence-only] [--mute-only] [--force]
// "Meaning first" checks (docs/QA.md): one-sentence takeaway (script) + mute test (clean frames -> local vision model -> LLM vs script).
// Results: episodes/<id>/sentence.json (keyed by the script hash) and build/mute.json (re-run when the clips/render are newer). Also run by `npm run qa`.
// Skips (never fails) when no LLM / no Ollama / no clips: CI has none of them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {episodeDir, loadEpisode} from '../../src/schema.js';
import crypto from 'node:crypto';
import {localJudge, providerClient, resolveProvider, ollamaReachable, STAGE_MODELS} from '../../src/llm/llm.js';
import {withOllamaLock} from '../../src/llm/ollamaLock.js';
import {muteJudge, oneSentence, provisional, scriptHash, MUTE_PASS, type SentenceVerdict} from '../../src/draft/meaning.js';
import {resolveVlm} from '../../src/stock/index.js';
import {MEDIA} from '../../src/commentary/source.js';
import type {Shot, ShotList} from '../../src/commentary/shots.js';

export type MeaningCheck = {name: string; ok: boolean; value: string; limit?: string; skipped?: boolean};
const root = path.resolve(new URL('../../', import.meta.url).pathname);
const host = () => (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');

/** One-sentence check, cached in episodes/<id>/sentence.json while the narration is unchanged. */
export async function sentenceCheck(lines: string[], file: string, force = false): Promise<MeaningCheck> {
  const name = 'one-sentence takeaway', limit = 'one sentence that answers the hook';
  let v: SentenceVerdict | undefined;
  try { const c = JSON.parse(fs.readFileSync(file, 'utf8')); if (!force && c.hash === scriptHash(lines)) v = c; } catch { /* none yet */ }
  if (!v) {
    try { await resolveProvider(); if (process.env.LLM_PROVIDER?.trim() || await ollamaReachable()) v = await oneSentence(providerClient(), lines); }
    catch (e) { return {name, ok: true, skipped: true, value: `skipped (${(e as Error).message.slice(0, 100)})`, limit}; }
    if (!v) return {name, ok: true, skipped: true, value: 'skipped (no LLM: set LLM_PROVIDER or start Ollama)', limit};
    fs.writeFileSync(file, JSON.stringify({...v, at: new Date().toISOString()}, null, 2));
  }
  return {name, ok: v.ok, value: v.ok ? `"${v.summary}"` : `REWRITE SCRIPT: ${v.why}${v.summary ? ` | summary: "${v.summary}"` : ''}`, limit};
}

/** Clean picture per beat: the beat's stock/3D clip (no captions, no audio); null when the beat has none. */
function cleanClips(dir: string, n: number): (string | null)[] {
  let items: {scene: number; file?: string; kind?: string}[] = [];
  try { items = JSON.parse(fs.readFileSync(`${dir}stock.json`, 'utf8')).items ?? []; } catch { /* no stock */ }
  return Array.from({length: n}, (_, i) => {
    const it = items.find(x => x.scene === i), f = it?.file && path.join(root, 'assets', it.file);
    return f && fs.existsSync(f) ? f : null;
  });
}
/** Commentary script stage (no voice/clips yet): each line's anchored shots (lines.json shots -> shotlist.json, a mix's shots tagged `v`) in
 *  the downloaded source video, 3 frames spread over them; null when this is not a commentary episode or a source file is missing. */
export function sourceShotFrames(dir: string, n: number, media = MEDIA): [string, number][][] | null {
  let list: ShotList, meta: {lines: {shots?: number[]}[]};
  try { list = JSON.parse(fs.readFileSync(`${dir}shotlist.json`, 'utf8')); meta = JSON.parse(fs.readFileSync(`${dir}lines.json`, 'utf8')); } catch { return null; }
  const file = (v: string) => { const d = path.join(media, v), f = fs.existsSync(d) && fs.readdirSync(d).find(x => /^src\.(mp4|webm|mkv)$/.test(x)); return f ? path.join(d, f) : ''; };
  const out = Array.from({length: n}, (_, i) => {
    const shots = (meta.lines[i]?.shots ?? []).map(k => list.shots.find(s => s.n === k)).filter((s): s is Shot => !!s);
    return [0.15, 0.5, 0.85].flatMap(p => { // p over the beat's shots in order: 2 shots -> 30% of the first, start and 70% of the second
      if (!shots.length) return [];
      const x = p * shots.length, s = shots[Math.min(shots.length - 1, Math.floor(x))], f = file(s.v ?? list.videoId);
      return f ? [[f, s.start + (s.end - s.start) * Math.min(1, x - Math.floor(x))] as [string, number]] : [];
    });
  });
  return out.some(b => b.length) && out.every(b => b.length) ? out : null;
}
const probeDur = (f: string) => +String(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).stdout).trim() || 0;
const frame = (f: string, t: number, out: string) => spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', t.toFixed(2), '-i', f, '-frames:v', '1', '-vf', 'scale=432:-2', out]).status === 0 && fs.existsSync(out);

async function describeShot(model: string, pngs: string[]): Promise<string> {
  const prompt = `These ${pngs.length} frames come from the start, middle and end of ONE shot of a silent video, in order. Ignore any text or captions. In at most 30 words describe: where we are (setting), the main objects, and what visibly HAPPENS or changes across the frames (movement, breaking, joining, turning). Describe only what is visible; do not guess intent. Reply with JSON only: {"shot": "..."}`;
  const res = await withOllamaLock('mute-test', () => fetch(`${host()}/api/chat`, {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(240000),
    body: JSON.stringify({model, stream: false, keep_alive: '30s', format: 'json', think: false, options: {temperature: 0.1}, messages: [{role: 'user', content: prompt, images: pngs.map(p => fs.readFileSync(p).toString('base64'))}]})}));
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const c = String(((await res.json()) as any).message?.content ?? '');
  try { return String(JSON.parse(c).shot ?? c).trim(); } catch { return c.trim(); }
}

/** Mute test: 3 frames per beat from the clean clip (or the render, captions ignored by prompt), vision model describes each shot, LLM scores vs script. */
export async function muteCheck(id: string, force = false): Promise<MeaningCheck> {
  const name = 'mute test', limit = `>= ${MUTE_PASS}/10 (story from frames only)`;
  const ep = loadEpisode(id), dir = episodeDir(ep.id), b = `${dir}build/`, out = `${b}mute.json`, lines = ep.scenes.map(s => s.narration);
  let dec: {scenes: {startSec: number; durSec: number}[]} | undefined;
  try { dec = JSON.parse(fs.readFileSync(`${b}decisions.json`, 'utf8')); } catch { /* commentary script stage: source shots below */ }
  const clips = cleanClips(dir, ep.scenes.length), render = [`${b}${ep.id}-final.mp4`, `${b}${ep.id}-preview.mp4`].filter(f => fs.existsSync(f)).sort((x, y) => fs.statSync(y).mtimeMs - fs.statSync(x).mtimeMs)[0];
  // per beat: [file, second] of its 3 frames; the clean clip, else the render, else (commentary before voice/render) the anchored source shots
  let beats: [string, number][][], inputs: string[], source: string;
  if (dec && (render || clips.some(Boolean))) {
    beats = dec.scenes.map((d, i) => { const clip = clips[i], len = clip ? Math.min(probeDur(clip) || d.durSec, d.durSec) : d.durSec, t0 = clip ? 0 : d.startSec; return [0.15, 0.5, 0.85].map(p => [clip ?? render!, t0 + len * p] as [string, number]); });
    inputs = [render, ...clips].filter((f): f is string => !!f); source = clips.some(Boolean) ? 'clean clips' : 'render';
  } else {
    const sf = sourceShotFrames(dir, ep.scenes.length);
    if (!sf) return {name, ok: true, skipped: true, value: dec ? 'skipped (no render, no clips)' : 'skipped (no decisions.json: run direct + render first)', limit};
    beats = sf; inputs = [`${dir}lines.json`, `${dir}shotlist.json`]; source = 'source shots';
  }
  const newest = Math.max(...inputs.map(f => fs.statSync(f).mtimeMs));
  try { const c = JSON.parse(fs.readFileSync(out, 'utf8')); if (!force && c.hash === scriptHash(lines) && c.at >= newest) return {name, ok: c.ok, value: `${c.score}/10${c.ok ? '' : `, NOT DONE: lines ${c.invisible.join(', ') || '?'} not visible`} | ${c.why} [judge ${c.model ?? '?'}${local(c.model)}] (cached)`, limit}; } catch { /* none */ }
  if (!(await ollamaReachable())) return {name, ok: true, skipped: true, value: 'skipped (Ollama not running)', limit};
  const model = await resolveVlm();
  if (!model) return {name, ok: true, skipped: true, value: 'skipped (no vision model pulled: ollama pull qwen3-vl:8b-instruct)', limit};
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mute-')), shots: string[] = [];
  // vision descriptions cached by model + frame bytes: a re-run (new judge, --force, quota retry) costs no vision time when the pictures did not change
  const cacheFile = `${b}vision-cache.json`;
  fs.mkdirSync(b, {recursive: true}); // a commentary script has no build/ yet
  let cache: Record<string, string> = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { /* none yet */ }
  try {
    for (const [i, fr] of beats.entries()) {
      const pngs = fr.map(([src, t], k) => { const f = path.join(tmp, `b${i}-${k}.png`); return frame(src, t, f) ? f : ''; }).filter(Boolean);
      const key = frameKey(model, pngs), hit = key in cache;
      let s = cache[key] ?? '';
      for (let k = 0; k < 2 && !s; k++) try { s = pngs.length ? await describeShot(model, pngs) : '(no frame)'; if (pngs.length) { cache[key] = s; fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 1)); } } catch (e) { if (k) s = `(not described: ${(e as Error).message.slice(0, 60)})`; }
      shots.push(s);
      console.error(`shot ${String(i + 1).padStart(2)}${hit ? ' (cached)' : ''}: ${s}`);
    }
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
  let v;
  // inside full QA a Groq 429 used to fall through to another model or local Ollama (7/7/7 standalone, 3 in QA): pin one judge, retry instead
  const saved = {fb: process.env.LLM_FALLBACK, gm: process.env.GROQ_MODEL};
  try {
    await resolveProvider();
    process.env.LLM_FALLBACK = '0'; process.env.GROQ_MODEL ||= STAGE_MODELS.judge;
    v = await muteJudge(providerClient(), shots, lines, {model: process.env.GROQ_MODEL, log: m => console.error(m), fallback: await localJudge()});
  } catch (e) { return {name, ok: true, skipped: true, value: `skipped (judge LLM failed: ${(e as Error).message.slice(0, 100)})`, limit}; }
  finally { for (const [k, val] of [['LLM_FALLBACK', saved.fb], ['GROQ_MODEL', saved.gm]] as const) if (val === undefined) delete process.env[k]; else process.env[k] = val; }
  fs.writeFileSync(out, JSON.stringify({...v, hash: scriptHash(lines), vlm: model, source, at: Date.now(), shots, lines}, null, 2));
  return {name, ok: v.ok, value: `${v.score}/10${v.ok ? '' : `, NOT DONE: lines ${v.invisible.join(', ') || '?'} not visible`} | ${v.why} [judge ${v.model}${local(v.model)}]`, limit};
}

const local = (m?: string) => (provisional(m) ? ', provisional: re-run --force when Groq is back' : '');
const frameKey = (model: string, pngs: string[]) => pngs.reduce((h, p) => h.update(fs.readFileSync(p)), crypto.createHash('sha1').update(model)).digest('hex');

export async function meaningChecks(id: string, o: {sentence?: boolean; mute?: boolean; force?: boolean} = {}): Promise<MeaningCheck[]> {
  const ep = loadEpisode(id), out: MeaningCheck[] = [];
  if (o.sentence !== false) out.push(await sentenceCheck(ep.scenes.map(s => s.narration), `${episodeDir(ep.id)}sentence.json`, o.force));
  if (o.mute !== false) out.push(await muteCheck(id, o.force));
  return out;
}

if (process.argv[1]?.endsWith('meaning.ts')) {
  try { process.loadEnvFile(); } catch { /* .env optional */ }
  const id = process.argv[2], has = (f: string) => process.argv.includes(f);
  if (!id || id.startsWith('-')) { console.error('Usage: npx tsx scripts/qa/meaning.ts <episode-id> [--sentence-only] [--mute-only] [--force]'); process.exit(2); }
  const r = await meaningChecks(id, {sentence: !has('--mute-only'), mute: !has('--sentence-only'), force: has('--force')});
  for (const c of r) console.log(`${c.skipped ? 'SKIP' : c.ok ? 'PASS' : 'FAIL'}  ${c.name.padEnd(24)} ${c.value}${c.limit ? `  [${c.limit}]` : ''}`);
  process.exit(r.every(c => c.ok) ? 0 : 1);
}
