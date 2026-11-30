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
import {chat, ensureOllama, providerClient, resolveProvider, ollamaReachable, STAGE_MODELS, type Client} from '../../src/llm/llm.js';
import {withOllamaLock} from '../../src/llm/ollamaLock.js';
import {muteJudge, oneSentence, scriptHash, MUTE_PASS, type SentenceVerdict} from '../../src/draft/meaning.js';
import {resolveVlm} from '../../src/stock/index.js';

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
  let dec: {scenes: {startSec: number; durSec: number}[]};
  try { dec = JSON.parse(fs.readFileSync(`${b}decisions.json`, 'utf8')); } catch { return {name, ok: true, skipped: true, value: 'skipped (no decisions.json: run direct + render first)', limit}; }
  const clips = cleanClips(dir, ep.scenes.length), render = [`${b}${ep.id}-final.mp4`, `${b}${ep.id}-preview.mp4`].filter(f => fs.existsSync(f)).sort((x, y) => fs.statSync(y).mtimeMs - fs.statSync(x).mtimeMs)[0];
  if (!render && clips.every(c => !c)) return {name, ok: true, skipped: true, value: 'skipped (no render, no clips)', limit};
  const newest = Math.max(...[render, ...clips].filter((f): f is string => !!f).map(f => fs.statSync(f).mtimeMs));
  try { const c = JSON.parse(fs.readFileSync(out, 'utf8')); if (!force && c.hash === scriptHash(lines) && c.at >= newest) return {name, ok: c.ok, value: `${c.score}/10${c.ok ? '' : `, NOT DONE: lines ${c.invisible.join(', ') || '?'} not visible`} | ${c.why} [judge ${c.model ?? '?'}${local(c.model)}] (cached)`, limit}; } catch { /* none */ }
  if (!(await ollamaReachable())) return {name, ok: true, skipped: true, value: 'skipped (Ollama not running)', limit};
  const model = await resolveVlm();
  if (!model) return {name, ok: true, skipped: true, value: 'skipped (no vision model pulled: ollama pull qwen3-vl:8b-instruct)', limit};
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mute-')), shots: string[] = [];
  // vision descriptions cached by model + frame bytes: a re-run (new judge, --force, quota retry) costs no vision time when the pictures did not change
  const cacheFile = `${b}vision-cache.json`;
  let cache: Record<string, string> = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { /* none yet */ }
  try {
    for (const [i, d] of dec.scenes.entries()) {
      const clip = clips[i], src = clip ?? render!, len = clip ? Math.min(probeDur(clip) || d.durSec, d.durSec) : d.durSec, t0 = clip ? 0 : d.startSec;
      const pngs = [0.15, 0.5, 0.85].map((p, k) => { const f = path.join(tmp, `b${i}-${k}.png`); return frame(src, t0 + len * p, f) ? f : ''; }).filter(Boolean);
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
    v = await muteJudge(providerClient(), shots, lines, {model: process.env.GROQ_MODEL, log: m => console.error(m), fallback: await ollamaJudge()});
  } catch (e) { return {name, ok: true, skipped: true, value: `skipped (judge LLM failed: ${(e as Error).message.slice(0, 100)})`, limit}; }
  finally { for (const [k, val] of [['LLM_FALLBACK', saved.fb], ['GROQ_MODEL', saved.gm]] as const) if (val === undefined) delete process.env[k]; else process.env[k] = val; }
  fs.writeFileSync(out, JSON.stringify({...v, hash: scriptHash(lines), vlm: model, source: clips.some(Boolean) ? 'clean clips' : 'render', at: Date.now(), shots, lines}, null, 2));
  return {name, ok: v.ok, value: `${v.score}/10${v.ok ? '' : `, NOT DONE: lines ${v.invisible.join(', ') || '?'} not visible`} | ${v.why} [judge ${v.model}${local(v.model)}]`, limit};
}

// qwen2.5:7b scored bl-window and cm-sandcasting 7,7,7 (its own "why" said the actions were not visible): a stopgap, not a verdict
const local = (m?: string) => (m?.startsWith('ollama:') ? ', provisional: re-run --force when Groq is back' : '');
const frameKey =(model: string, pngs: string[]) => pngs.reduce((h, p) => h.update(fs.readFileSync(p)), crypto.createHash('sha1').update(model)).digest('hex');

/** Local judge for when Groq's daily quota is spent (viaOllama takes withOllamaLock, keep_alive 30s). Model recorded as "ollama:<name>". */
async function ollamaJudge(): Promise<{client: Client; model: string} | undefined> {
  if (!(await ollamaReachable())) return undefined;
  const env = {...process.env, LLM_PROVIDER: 'ollama', ...(process.env.MUTE_OLLAMA_MODEL ? {OLLAMA_MODEL: process.env.MUTE_OLLAMA_MODEL} : {})};
  const name = await ensureOllama(env);
  return {model: `ollama:${name}`, client: {messages: {create: async (a: any) => ({content: [{type: 'text', text: await chat({system: a.system, messages: a.messages, json: true, env: {...env, OLLAMA_MODEL: name}})}]})}}};
}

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
