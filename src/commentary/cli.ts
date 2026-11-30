// Commentary Short end to end (docs/COMMENTARY.md): CC BY YouTube source -> download -> vision shot list -> script anchored to shots ->
// tts -> direct -> per-beat 9:16 clips from the anchored shots -> render --final -> qa.
// npm run commentary -- "<topic>" --id <id> [--query "<youtube search>"] [--force] [--script-only: stop after the script, the Studio queues the rest]
// Resumable: source.json, shotlist.json, episode.json, timings, decisions are reused when present (--force redoes the script and everything after).
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {download, searchSources, type Source} from './source.js';
import {probe, shotList, type Shot, type ShotList} from './shots.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const CACHE = path.join(ROOT, 'assets/stock-cache');

/** Pure: ffmpeg crop to 9:16 around the subject centre x (0-1) of a w x h source; z > 1 punches in (a z times smaller window, centred). */
export function crop916(w: number, h: number, x: number, z = 1): string {
  const even = (v: number) => Math.floor(v / 2) * 2, tall = w / h <= 9 / 16;
  const cw = even((tall ? w : (h * 9) / 16) / z), ch = even((tall ? (w * 16) / 9 : h) / z);
  return `crop=${cw}:${ch}:${Math.round(Math.min(w - cw, Math.max(0, x * w - cw / 2)))}:${Math.floor((h - ch) / 2)}`;
}

/** Pure: a beat of `dur` s plays its k anchored shots for dur/k each. Ref B cuts every ~1.2 s, so a shot's share longer than `cut` is split
 *  into jump cuts from different moments of the shot (a short shot runs on into the footage after it), alternating wide and a 1.25x punch-in. */
export function segmentsFor(shots: Shot[], dur: number, cut = Infinity): {start: number; len: number; x: number; z: number}[] {
  const per = dur / shots.length, out: {start: number; len: number; x: number; z: number}[] = [];
  for (const s of shots) {
    const m = Math.max(1, Math.round(per / cut)), len = per / m, step = m > 1 ? Math.max(len, (s.end - s.start - len) / (m - 1)) : 0;
    for (let j = 0; j < m; j++) out.push({start: s.start + j * step, len, x: s.x, z: out.length % 2 ? 1.25 : 1});
  }
  return out;
}

/** One 1080x1920 30 fps clip per beat (no audio) in assets/stock-cache/cm-<id>-NN.mp4 + stock.json records with the CC BY credit. */
export function cutClips(id: string, list: ShotList, src: Source, srcFile: string): void {
  const dir = path.join(ROOT, 'episodes', id), dec = JSON.parse(fs.readFileSync(path.join(dir, 'build/decisions.json'), 'utf8'));
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'lines.json'), 'utf8')), items: object[] = [];
  const cut = Number(JSON.parse(fs.readFileSync(path.join(dir, 'episode.json'), 'utf8')).style?.cutSec) || 1.2;
  dec.scenes.forEach((d: {durSec: number}, i: number) => {
    const shots = (meta.lines[i]?.shots ?? []).map((n: number) => list.shots.find(s => s.n === n)).filter(Boolean) as Shot[];
    if (!shots.length) throw new Error(`${id}: line ${i + 1} has no shot`);
    const segs = segmentsFor(shots.map(s => ({...s, x: src.cropX ?? s.x})), d.durSec + 0.25, cut), name = `cm-${id.replace(/^cm-/, '')}-${String(i + 1).padStart(2, '0')}.mp4`;
    const args = ['-y', '-loglevel', 'error', ...segs.flatMap(s => ['-ss', s.start.toFixed(2), '-t', s.len.toFixed(2), '-i', srcFile])];
    const fc = segs.map((s, k) => `[${k}:v]${crop916(list.w, list.h, s.x, s.z)},scale=1080:1920,setsar=1,fps=30,setpts=PTS-STARTPTS[v${k}]`).join(';') + `;${segs.map((_, k) => `[v${k}]`).join('')}concat=n=${segs.length}:v=1:a=0[out]`;
    const r = spawnSync('ffmpeg', [...args, '-filter_complex', fc, '-map', '[out]', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', path.join(CACHE, name)], {encoding: 'utf8', timeout: 300000});
    if (r.status !== 0) throw new Error(`ffmpeg clip ${name}: ${r.stderr.slice(-300)}`);
    items.push({scene: i, query: `commentary:${shots.map(s => s.n).join(',')}`, file: `stock-cache/${name}`, provider: 'youtube-cc', pageUrl: src.url, author: src.channel, license: src.license, title: src.title, kind: 'video', score: 10});
  });
  const credit = `"${src.title.slice(0, 60)}" by ${src.channel} (${src.license}) ${src.url}`;
  fs.writeFileSync(path.join(dir, 'stock.json'), `${JSON.stringify({items, credits: [credit]}, null, 2)}\n`);
  console.log(`[commentary] clips: ${items.length} beats cut from ${src.videoId}`);
}

function step(name: string, args: string[]) {
  console.log(`[commentary] ${name}: ${args.join(' ')}`);
  const r = spawnSync(path.join(ROOT, 'node_modules/.bin/tsx'), args, {cwd: ROOT, stdio: 'inherit', env: process.env});
  if (r.status !== 0) throw new Error(`[commentary] ${name} failed (exit ${r.status ?? r.signal}); fix it and run again to resume`);
}

/** Studio `clips` stage: cut the beat clips from the episode's picked source + shot list (the download is cached). */
export async function clipsStep(id: string): Promise<void> {
  const dir = path.join(ROOT, 'episodes', id), src: Source = JSON.parse(fs.readFileSync(path.join(dir, 'source.json'), 'utf8'));
  const file = download(src), list = await shotList(file, src.videoId, path.join(dir, 'shotlist.json'), {log: m => console.error(m)});
  cutClips(id, list, src, file);
}

export async function commentary(topic: string, id: string, o: {query?: string; force?: boolean; scriptOnly?: boolean} = {}): Promise<void> {
  const dir = path.join(ROOT, 'episodes', id), log = (m: string) => console.error(m);
  fs.mkdirSync(dir, {recursive: true});
  const sf = path.join(dir, 'source.json'), lf = path.join(dir, 'shotlist.json');
  let src: Source | undefined, list: ShotList | undefined, file = '';
  try { src = JSON.parse(fs.readFileSync(sf, 'utf8')); } catch { /* not picked yet */ }
  console.log('DRAFT_PROGRESS 0/3 Finding a CC BY source video'); // Studio progress lines (studio/server.ts runDraft)
  if (src) { file = download(src); console.log('DRAFT_PROGRESS 1/3 Listing the shots'); list = await shotList(file, src.videoId, lf, {log}); }
  else {
    const key = process.env.YOUTUBE_API_KEY?.trim();
    if (!key) throw new Error('YOUTUBE_API_KEY is missing in .env (free key, YouTube Data API v3)');
    const {usable} = await import('../draft/commentary.js');
    const cands = await searchSources(key, o.query ?? topic, {log});
    for (const c of cands.slice(0, 3)) { // a source with too few clear shots (burned-in text, dark, static) is skipped for the next one
      log(`source: trying "${c.title}" by ${c.channel} (${Math.round(c.durSec)} s, ${c.views} views, score ${c.score})`);
      try { file = download(c); } catch (e) { log(`source: ${(e as Error).message.slice(0, 160)}`); continue; }
      console.log('DRAFT_PROGRESS 1/3 Listing the shots');
      const l =await shotList(file, c.videoId, lf, {log});
      if (l.shots.filter(usable).length >= 8) { src = c; list = l; break; }
      log(`source: only ${l.shots.filter(usable).length} usable shots, next`);
      fs.rmSync(lf, {force: true});
    }
    if (!src || !list) throw new Error(`no CC BY source with enough usable shots for "${o.query ?? topic}" (try --query)`);
    fs.writeFileSync(sf, `${JSON.stringify(src, null, 2)}\n`);
  }
  const ep = path.join(dir, 'episode.json');
  console.log('DRAFT_PROGRESS 2/3 Writing the script against the shots');
  if (o.force || !fs.existsSync(ep)) {
    const {providerClient} = await import('../llm/llm.js');
    const {writeCommentary, commentaryFiles} = await import('../draft/commentary.js');
    const d = await writeCommentary(providerClient(), topic, list.shots, {log});
    const f = commentaryFiles(id, topic, d, list.shots, src);
    fs.writeFileSync(ep, `${JSON.stringify(f.ep, null, 2)}\n`);
    fs.writeFileSync(path.join(dir, 'lines.json'), `${JSON.stringify(f.lines, null, 2)}\n`);
    fs.writeFileSync(path.join(dir, 'sentence.json'), JSON.stringify({...d.sentence, at: new Date().toISOString()}, null, 2));
    d.lines.forEach((l, i) => console.log(`${String(i + 1).padStart(2)}. [S${l.shots.join(',S')}] ${l.say}`));
    console.log(`[commentary] script: ${d.lines.length} lines, mute ${d.mute.score}/10, one-sentence ${d.sentence.ok ? 'PASS' : 'FAIL'}, ${d.issues.length} open issue(s)`);
    for (const i of d.issues) console.log(`COMMENTARY_WARN ${i}`);
  }
  if (o.scriptOnly) { console.log(`DRAFT_OK ${ep}`); return; } // Studio: voice/direct/clips/render/qa run as queue stages
  const fresh = (out: string, input: string) => !o.force && fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(input).mtimeMs;
  const timings = path.join(dir, 'build/timings.json'), decisions = path.join(dir, 'build/decisions.json');
  if (!fresh(timings, ep)) step('tts', ['src/pipeline/cli.ts', 'tts', id]);
  if (!fresh(decisions, timings)) step('direct', ['src/pipeline/cli.ts', 'direct', id]); // no --final: that also writes data/history.json
  cutClips(id, list, src, file);
  step('render', ['src/pipeline/cli.ts', 'render', id, '--final']);
  step('qa', ['scripts/qa/qa.ts', id]);
  console.log(`[commentary] ${id}: done -> episodes/${id}/build/${id}-final.mp4`);
}

if (process.argv[1]?.endsWith('commentary/cli.ts')) {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* .env optional */ }
  const {parseArgs} = await import('node:util');
  const {values: v, positionals} = parseArgs({allowPositionals: true, options: {id: {type: 'string'}, query: {type: 'string'}, force: {type: 'boolean'}, check: {type: 'string'}, 'script-only': {type: 'boolean'}}});
  if (v.check) { // gates on an existing (hand-edited) script: episode.json narration + lines.json shots/quotes; writes sentence.json + lines.json mute
    const dir = path.join(ROOT, 'episodes', v.check), ep = JSON.parse(fs.readFileSync(path.join(dir, 'episode.json'), 'utf8')), meta = JSON.parse(fs.readFileSync(path.join(dir, 'lines.json'), 'utf8'));
    const list: ShotList = JSON.parse(fs.readFileSync(path.join(dir, 'shotlist.json'), 'utf8'));
    const {checkLines, lineShots} = await import('../draft/commentary.js'), {wikiText} = await import('../draft/facts.js'), {providerClient} = await import('../llm/llm.js');
    const pages = (await Promise.all((ep.sources as string[]).filter(u => /wikipedia\.org\/wiki\//.test(u)).map(u => wikiText(decodeURIComponent(u.split('/wiki/')[1]).replace(/_/g, ' '))))).filter((p): p is NonNullable<typeof p> => !!p);
    const {spokenNumbers} = await import('../draft/lint.js');
    const quote = (i: number): string => meta.lines[i]?.quote ?? '-';
    const lines = ep.scenes.map((s: {narration: string}, i: number) => ({say: s.narration, shots: meta.lines[i]?.shots ?? [], fact: quote(i) === '-' ? '-' : `F${i + 1}`, quote: quote(i)}));
    // each quote is its line's fact, so a spoken number must be in that line's own quote (quoteErrors checks the quote is verbatim in the article)
    const facts = ep.scenes.map((_: unknown, i: number) => ({text: quote(i), quote: quote(i), numbers: spokenNumbers(quote(i)), source: '', title: ''}));
    const r = await checkLines(providerClient(), lines, list.shots, facts, pages, {runs: 3, log: m => console.error(m)});
    const {scriptHash} = await import('../draft/meaning.js');
    meta.mute = {...r.mute, hash: scriptHash(ep.scenes.map((s: {narration: string}) => s.narration))}; meta.openIssues = r.issues; meta.lines = meta.lines.map((l: object, i: number) => ({...l, see: lineShots(lines[i], list.shots)}));
    fs.writeFileSync(path.join(dir, 'lines.json'), `${JSON.stringify(meta, null, 2)}\n`);
    fs.writeFileSync(path.join(dir, 'sentence.json'), JSON.stringify({...r.sentence, at: new Date().toISOString()}, null, 2));
    console.log(`${v.check}: mute ${r.mute.score}/10 (${r.mute.why}), one-sentence ${r.sentence.ok ? 'PASS' : 'FAIL'} "${r.sentence.summary}", ${r.issues.length} issue(s)${r.issues.map(i => `\n  - ${i}`).join('')}`);
    process.exit(r.issues.length ? 1 : 0);
  }
  const topic = positionals.join(' ').trim();
  if (!topic || !v.id || !/^[a-z0-9-]+$/.test(v.id)) { console.error('Usage: npm run commentary -- "<topic>" --id <id> [--query "<youtube search>"] [--force] [--script-only]'); process.exit(2); }
  commentary(topic, v.id, {query: v.query, force: v.force, scriptOnly: v['script-only']}).catch(e => { console.error((e as Error).message); process.exit(1); });
}
