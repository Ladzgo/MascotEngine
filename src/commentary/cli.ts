// Commentary Short end to end (docs/COMMENTARY.md): CC BY YouTube source -> download -> vision shot list -> script anchored to shots ->
// tts -> direct -> per-beat 9:16 clips from the anchored shots -> render --final -> qa.
// npm run commentary -- "<topic>" --id <id> [--query "<youtube search>"] [--force] [--script-only: stop after the script, the Studio queues the rest] [--source-only: pick + download the source, no vision] [--mix N: cut the N best sources together, one theme]
// Resumable: source.json, shotlist.json, episode.json, timings, decisions are reused when present (--force redoes the script and everything after).
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {byReview, reviews} from './review.js';
import {discoverSources, download, footageVerdict, mixCount, notOriginal, rankPeeked, tooStatic, type Source} from './source.js';
import {mixLists, motionOf, peekVideo, probe, shotList, strongest, type Shot, type ShotList} from './shots.js';
import {FORMATS} from '../engine/formats.js';
import {eventCues} from '../director/eventSfx.js';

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
export function segmentsFor(shots: Shot[], dur: number, cut = Infinity, pick?: (s: Shot, len: number, m: number) => number[] | null): {start: number; len: number; x: number; z: number; v?: string}[] {
  const per = dur / shots.length, out: {start: number; len: number; x: number; z: number; v?: string}[] = [];
  for (const s of shots) {
    const m = Math.max(1, Math.round(per / cut)), len = per / m, step = m > 1 ? Math.max(len, (s.end - s.start - len) / (m - 1)) : 0;
    const starts = pick?.(s, len, m) ?? Array.from({length: m}, (_, j) => s.start + j * step);
    for (const start of starts) out.push({start, len, x: s.x, z: out.length % 2 ? 1.25 : 1, ...(s.v ? {v: s.v} : {})});
  }
  return out;
}

/** Pure: cut on motion, no dead frames: the m non-overlapping windows of `len` s with the most luma change (profile = YDIF per frame at
 *  `fps` from t0), in time order; null when the profile is too short for m windows (the caller spreads them evenly). */
const windowMeans = (profile: number[], w: number) => profile.slice(0, Math.max(0, profile.length - w + 1)).map((_, i) => profile.slice(i, i + w).reduce((a, b) => a + b, 0) / w);
export function bestStarts(profile: number[], t0: number, len: number, m: number, fps = 6): number[] | null {
  const w = Math.max(1, Math.round(len * fps)), means = windowMeans(profile, w);
  const taken: number[] = [];
  for (let k = 0; k < m; k++) {
    let best = -1;
    means.forEach((v, i) => { if (!taken.some(t => Math.abs(t - i) < w) && (best < 0 || v > means[best])) best = i; });
    if (best < 0) return null;
    taken.push(best);
  }
  return taken.sort((a, b) => a - b).map(i => Math.round((t0 + i / fps) * 100) / 100);
}

/** Pure: the motion (mean YDIF) of the cut at `start` and the busiest window of the same length in the shot's profile (`peak`): stored per cut
 *  in stock.json so the visuals gate can tell a cut on motion from one on a dead moment (src/engine/checks.ts commentaryProblems). */
export function cutMotion(profile: number[], t0: number, start: number, len: number, fps = 6): {motion: number; peak: number} {
  const w = Math.max(1, Math.round(len * fps)), i = Math.max(0, Math.round((start - t0) * fps)), win = profile.slice(i, i + w), r = (x: number) => Math.round(x * 100) / 100;
  return {motion: r(win.reduce((a, b) => a + b, 0) / Math.max(1, win.length)), peak: r(Math.max(0, ...windowMeans(profile, w)))};
}

/** YDIF per frame at 6 fps over [a, b] of the source (the first frame's 0 dropped). */
function motionProfile(file: string, a: number, b: number): number[] {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-ss', a.toFixed(2), '-t', (b - a).toFixed(2), '-i', file, '-an', '-vf', 'fps=6,scale=160:-2,signalstats,metadata=print', '-f', 'null', '-'], {encoding: 'utf8', maxBuffer: 1 << 26, timeout: 120000});
  return [...r.stderr.matchAll(/YDIF=([0-9.]+)/g)].map(m => +m[1]).slice(1);
}

/** One 1080x1920 30 fps clip per beat (no audio) in assets/stock-cache/cm-<id>-NN.mp4 + stock.json records with the CC BY credit. */
export type Feed = {src: Source; file: string; w: number; h: number};
export const feedOf = (src: Source): Feed => { const file = download(src), {w, h} = probe(file); return {src, file, w, h}; };

type Span = {start: number; len: number; v?: string};
/** Pure: a cut that overlaps a source moment an earlier beat already plays (> 0.3 s, the visuals gate's rule) moves just before or just
 *  after that moment, whichever is nearer (e2e 12-02 "How gold is mined": a cut ran past its short shot into beat 1's hook footage). */
export function avoidUsed<T extends Span>(segs: T[], used: Span[], end: (v?: string) => number = () => Infinity): T[] {
  const acc = [...used]; // the beat's own earlier segments count too (a shift must not land on its neighbour)
  const hit = (s: Span) => acc.find(u => u.v === s.v && Math.min(u.start + u.len, s.start + s.len) - Math.max(u.start, s.start) > 0.3);
  return segs.map(s => {
    let cur = s;
    for (let k = 0; k < 4; k++) {
      const u = hit(cur);
      if (!u) break;
      // just before / after the clash first, else the nearest free gap anywhere in the source (a short source fills up at its end)
      const same = acc.filter(a => a.v === cur.v), cands = [u.start - cur.len - 0.05, u.start + u.len + 0.05, 0, ...same.flatMap(a => [a.start - cur.len - 0.05, a.start + a.len + 0.05])];
      const opts = cands.filter(x => x >= 0 && x + cur.len <= end(cur.v) && !hit({...cur, start: x})).sort((a, b) => Math.abs(a - cur.start) - Math.abs(b - cur.start));
      if (!opts.length) break; // no free room in the source: keep the cut (the gate names it) rather than a clip that runs off the end
      cur = {...cur, start: Math.round(opts[0] * 100) / 100};
    }
    acc.push(cur);
    return cur;
  });
}

/** A mix (several sources, shots tagged `v`) plays each shot from its own file; a beat's credit names every channel it shows. */
export function cutClips(id: string, list: ShotList, feeds: Feed[]): void {
  const dir = path.join(ROOT, 'episodes', id), dec = JSON.parse(fs.readFileSync(path.join(dir, 'build/decisions.json'), 'utf8'));
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'lines.json'), 'utf8')), items: object[] = [];
  const cut = Number(JSON.parse(fs.readFileSync(path.join(dir, 'episode.json'), 'utf8')).style?.cutSec) || FORMATS.commentary.cutSec;
  const feed = (v?: string) => feeds.find(f => f.src.videoId === v) ?? feeds[0];
  const taken: Span[] = []; // source moments earlier beats play
  const lens = new Map(feeds.map(f => [f.src.videoId, +String(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f.file]).stdout).trim() || Infinity]));
  const endOf = (v?: string) => (lens.get(feed(v).src.videoId) ?? Infinity) - 0.1;
  dec.scenes.forEach((d: {durSec: number}, i: number) => {
    const shots = (meta.lines[i]?.shots ?? []).map((n: number) => list.shots.find(s => s.n === n)).filter(Boolean) as Shot[];
    if (!shots.length) throw new Error(`${id}: line ${i + 1} has no shot`);
    if (i === 0) { const top = strongest(shots); if (top) shots.unshift(...shots.splice(shots.indexOf(top), 1)); } // A5.21: the hook opens on its strongest shot
    const prof: {v?: string; t0: number; p: number[]}[] = [];
    const segs = avoidUsed(segmentsFor(shots.map(s => ({...s, x: feed(s.v).src.cropX ?? s.x})), d.durSec + 0.25, cut, (s, len, m) => {
      const t0 = s.start + 1 / 6, p = motionProfile(feed(s.v).file, s.start, Math.max(s.end, s.start + len * m));
      prof.push({v: s.v, t0, p});
      return bestStarts(p, t0, len, m);
    }), taken, endOf), name = `cm-${id.replace(/^cm-/, '')}-${String(i + 1).padStart(2, '0')}.mp4`;
    taken.push(...segs.map(g => ({start: g.start, len: g.len, v: g.v})));
    const cuts = segs.map(g => {
      const pr = prof.find(q => q.v === g.v && g.start >= q.t0 - 0.01 && g.start <= q.t0 + q.p.length / 6);
      return {start: g.start, len: Math.round(g.len * 100) / 100, ...(g.v ? {v: g.v} : {}), ...(pr ? cutMotion(pr.p, pr.t0, g.start, g.len) : {})};
    });
    const args = ['-y', '-loglevel', 'error', ...segs.flatMap(s => ['-ss', s.start.toFixed(2), '-t', s.len.toFixed(2), '-i', feed(s.v).file])];
    const fc = segs.map((s, k) => `[${k}:v]${crop916(feed(s.v).w, feed(s.v).h, s.x, s.z)},scale=1080:1920,setsar=1,fps=30,setpts=PTS-STARTPTS[v${k}]`).join(';') + `;${segs.map((_, k) => `[v${k}]`).join('')}concat=n=${segs.length}:v=1:a=0[out]`;
    const r = spawnSync('ffmpeg', [...args, '-filter_complex', fc, '-map', '[out]', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', path.join(CACHE, name)], {encoding: 'utf8', timeout: 300000});
    if (r.status !== 0) throw new Error(`ffmpeg clip ${name}: ${r.stderr.slice(-300)}`);
    const used = [...new Set(shots.map(s => feed(s.v)))], src = used[0].src;
    items.push({scene: i, query: `commentary:${shots.map(s => s.n).join(',')}`, file: `stock-cache/${name}`, provider: 'youtube-cc', pageUrl: src.url, author: used.map(f => f.src.channel).join(' · '), license: src.license, title: src.title, kind: 'video', score: 10, cuts, ...(shots[0].stop !== undefined ? {stop: shots[0].stop} : {})});
  });
  const credits = feeds.map(({src}) => `"${src.title.slice(0, 60)}" by ${src.channel} (${src.license}) ${src.url}`);
  fs.writeFileSync(path.join(dir, 'stock.json'), `${JSON.stringify({items, credits}, null, 2)}\n`);
  // event sound effects on what each cut shows (src/director/eventSfx.ts): the cuts exist only now, after the director ran; a re-cut replaces them
  const EVENT = new Set(['crack', 'clank', 'hiss', 'clink', 'ratchet', 'rattle', 'thud', 'click']);
  let n = 0;
  const per = new Map<string, number>(); // max 4 of one sound per video: the gold run had 7 hisses (furnace, pour, melt...)
  dec.scenes.forEach((d: {durSec: number; sfx?: {t: number; kind: string; variant: number}[]}, i: number) => {
    const it = items[i] as {cuts?: {start: number; len: number; v?: string}[]} | undefined;
    const own = (d.sfx ?? []).filter(c => !EVENT.has(c.kind));
    const cues = eventCues(it?.cuts ?? [], list.shots.map(s => ({start: s.start, end: s.end, desc: s.desc ?? '', v: s.v})), d.durSec, {seed: i, startTaken: own.some(c => c.t < 0.25)})
      .filter(c => { const k = per.get(c.kind) ?? 0; per.set(c.kind, k + 1); return k < 4; });
    d.sfx = [...own, ...cues].sort((a, b) => a.t - b.t); n += cues.length;
  });
  fs.writeFileSync(path.join(dir, 'build/decisions.json'), `${JSON.stringify(dec, null, 2)}\n`);
  console.log(`[commentary] sound effects: ${n} event cues from the shot descriptions`);
  console.log(`[commentary] clips: ${items.length} beats cut from ${feeds.map(f => f.src.videoId).join(', ')}`);
}

function step(name: string, args: string[]) {
  console.log(`[commentary] ${name}: ${args.join(' ')}`);
  const r = spawnSync(path.join(ROOT, 'node_modules/.bin/tsx'), args, {cwd: ROOT, stdio: 'inherit', env: process.env});
  if (r.status !== 0) throw new Error(`[commentary] ${name} failed (exit ${r.status ?? r.signal}); fix it and run again to resume`);
}

/** Studio `clips` stage: cut the beat clips from the episode's picked source + shot list (the download is cached). */
export async function clipsStep(id: string): Promise<void> {
  const dir = path.join(ROOT, 'episodes', id), srcs = sourcesOf(JSON.parse(fs.readFileSync(path.join(dir, 'source.json'), 'utf8')));
  const feeds = srcs.map(feedOf), list = await listFeeds(feeds, dir, m => console.error(m));
  cutClips(id, list, feeds);
}

/** source.json holds one Source, or an array for a mix of several striking clips around one theme. */
const sourcesOf = (j: Source | Source[]): Source[] => (Array.isArray(j) ? j : [j]);
/** Mix: each source keeps its own shot list (shotlist-<videoId>.json, max 12 pieces: vision time), merged into shotlist.json. */
const MIX_SHOTS = 12;
async function listFeeds(feeds: Feed[], dir: string, log: (m: string) => void): Promise<ShotList> {
  if (feeds.length === 1) return shotList(feeds[0].file, feeds[0].src.videoId, path.join(dir, 'shotlist.json'), {log});
  const lists: ShotList[] = [];
  for (const f of feeds) lists.push(await shotList(f.file, f.src.videoId, path.join(dir, `shotlist-${f.src.videoId}.json`), {log, max: MIX_SHOTS}));
  const list = mixLists(lists);
  fs.writeFileSync(path.join(dir, 'shotlist.json'), `${JSON.stringify(list, null, 1)}\n`);
  return list;
}

export async function commentary(topic: string, id: string, o: {query?: string; force?: boolean; scriptOnly?: boolean; sourceOnly?: boolean; /** combine up to N sources */ mix?: number; /** what the footage shows, when the topic is a claim ("spices did not mask bad meat" scored every spice market 0) */ footage?: string} = {}): Promise<void> {
  const subject = o.footage ?? topic;
  const dir = path.join(ROOT, 'episodes', id), log = (m: string) => console.error(m);
  fs.mkdirSync(dir, {recursive: true});
  const sf = path.join(dir, 'source.json'), lf = path.join(dir, 'shotlist.json');
  let srcs: Source[] = [], list: ShotList | undefined, feeds: Feed[] = [];
  try { srcs = sourcesOf(JSON.parse(fs.readFileSync(sf, 'utf8'))); } catch { /* not picked yet */ }
  console.log('DRAFT_PROGRESS 0/3 Finding a CC BY source video'); // Studio progress lines (studio/server.ts runDraft)
  if (srcs.length) {
    const no = srcs.filter(s => reviews(dir)[s.videoId] === 'rejected');
    if (no.length) throw new Error(`source ${no.map(s => s.url).join(', ')} was rejected in the Studio. Delete episodes/${id}/source.json + shotlist*.json + episode.json to pick another.`);
    feeds =srcs.map(feedOf); console.log('DRAFT_PROGRESS 1/3 Listing the shots'); list = await listFeeds(feeds, dir, log);
    for (const s of srcs) {
      const copied = notOriginal(list.shots.filter(x => !x.v || x.v === s.videoId), s.channel);
      if (copied) throw new Error(`source ${s.url}: not original footage? ${copied}. Delete episodes/${id}/source.json + shotlist*.json to pick another.`);
    }
  }
  else {
    const key = process.env.YOUTUBE_API_KEY?.trim();
    if (!key) throw new Error('YOUTUBE_API_KEY is missing in .env (free key, YouTube Data API v3)');
    const {usable} = await import('../draft/commentary.js');
    // --query = literal searches ("a|b|c": several subjects, one theme for a --mix), title-scored like discovery; else many varied spectacle searches + an LLM "would a scroller stop?" score (discoverSources)
    // --source-only (no vision, Blender busy) stops after the downloads and keeps them in candidates.json; the next run peeks those
    const cf = path.join(dir, 'candidates.json');
    let cands: Source[] = [];
    try { cands = JSON.parse(fs.readFileSync(cf, 'utf8')); log(`source: ${cands.length} candidates from candidates.json`); } catch { /* search */ }
    // fast "is there any footage" verdict first (lane C footageVerdict, 5-110 s): "first person to discover alcohol" searched for minutes
    // and found one talking head; no footage -> the same error the Studio already reroutes to a stock Short
    if (!cands.length && !o.query) {
      const v = await footageVerdict(key, subject, (await import('../llm/llm.js')).providerClient(), {log});
      // 0 found = the searches themselves failed (broken cache, network): no verdict, the full search runs and names the real error
      if (!v.ok && v.found > 0) throw new Error(`no CC BY source with real footage for "${topic}" (${v.found} candidates, fewer than 3 strong ones)`);
    }
    if (!cands.length) cands = await discoverSources(key, subject, (await import('../llm/llm.js')).providerClient(), {log, queries: o.query?.split('|').map(q => q.trim()).filter(Boolean)});
    const rv = reviews(dir); // Studio source browser: approved clips are tried first, a rejected one is never picked
    for (const c of cands) if (rv[c.videoId] === 'rejected') log(`source: "${c.title.slice(0, 60)}" rejected in the Studio, skipped`);
    cands = byReview(cands, rv, c => c.videoId);
    const pool: {src: Source; file: string; motion: number[]}[] = [];
    for (const c of cands.slice(0, 8 + 2 * (o.mix ?? 1))) {
      if (pool.length >= 2 + (o.mix ?? 1)) break;
      log(`source: trying "${c.title}" by ${c.channel} (${Math.round(c.durSec)} s, ${c.views} views, score ${c.score})`);
      let f = '';
      try { f = download(c); } catch (e) { log(`source: ${(e as Error).message.slice(0, 160)}`); continue; }
      // cheap pre-check before any vision: a static tripod / slideshow source has almost no luma change
      const {dur} = probe(f), pre = [0.2, 0.4, 0.6, 0.8].map(p => motionOf(f, dur * p, dur * p + 3));
      // a calving clip is a still wall, then one burst: a human approval overrides the 4-point sample
      if (tooStatic(pre) && rv[c.videoId] !== 'approved') { log(`source: static footage (motion ${pre.join(', ')}), next`); continue; }
      pool.push({src: c, file: f, motion: pre});
    }
    if (o.sourceOnly) { fs.writeFileSync(cf, `${JSON.stringify(pool.map(p => p.src), null, 2)}\n`); console.log(`[commentary] ${pool.length} candidates -> ${cf}${pool.map(p => `\n  ${p.src.url} "${p.src.title}" by ${p.src.channel}`).join('')}`); return; }
    // pick by what 3 frames show (vision peek), not by the title
    const peeked = [];
    for (const p of pool) { try { const pk = await peekVideo(p.file, subject); log(`peek: "${p.src.title.slice(0, 50)}": real ${pk.real}, stop ${pk.stop} (action ${pk.action}, surprise ${pk.surprise}, scale ${pk.scale})${pk.logo ? `, logo "${pk.logo}"` : ''} (${pk.what})`); peeked.push({...p, peek: pk}); } catch (e) { log(`peek: ${(e as Error).message.slice(0, 100)}`); } }
    // one source needs 8 usable shots; a mix takes the best N sources with >= 4 each (8 in total)
    const ranked = rankPeeked(peeked, log, new Set(Object.keys(rv).filter(k => rv[k] === 'approved')));
    // one strong source beats a weak mix (lane C mixCount): --mix N is the most, not a must
    const mix = (o.mix ?? 1) > 1 ? Math.max(1, mixCount(ranked, o.mix!)) : 1, need = mix > 1 ? 4 : 8;
    if ((o.mix ?? 1) > 1 && mix < o.mix!) log(`source: mixing ${mix} of the ${o.mix} asked (the others are much weaker than the best)`);
    for (const {src: c, file: f} of byReview(ranked, rv, p => p.src.videoId)) { // a source with too few clear shots (burned-in text, dark) is skipped for the next one
      console.log('DRAFT_PROGRESS 1/3 Listing the shots');
      const out = mix > 1 ? path.join(dir, `shotlist-${c.videoId}.json`) : lf;
      const l = await shotList(f, c.videoId, out, {log, ...(mix > 1 ? {max: MIX_SHOTS} : {})});
      const copied = notOriginal(l.shots, c.channel);
      if (copied) { log(`source: not original footage? ${copied}, next`); fs.rmSync(out, {force: true}); continue; }
      if (l.shots.filter(usable).length >= need) { srcs.push(c); if (srcs.length >= mix) break; continue; }
      log(`source: only ${l.shots.filter(usable).length} usable shots, next`);
      fs.rmSync(out, {force: true});
    }
    feeds = srcs.map(feedOf);
    if (feeds.length) list = await listFeeds(feeds, dir, log);
    if (!list || list.shots.filter(usable).length < 8) throw new Error(`no CC BY source with enough usable shots for "${o.query ?? topic}" (try --query)`);
    fs.writeFileSync(sf, `${JSON.stringify(srcs.length > 1 ? srcs : srcs[0], null, 2)}\n`);
  }
  const src = srcs[0];
  const ep = path.join(dir, 'episode.json');
  console.log('DRAFT_PROGRESS 2/3 Writing the script against the shots');
  if (o.force || !fs.existsSync(ep)) {
    const {providerClient} = await import('../llm/llm.js');
    const {writeCommentary, commentaryFiles} = await import('../draft/commentary.js');
    const d = await writeCommentary(providerClient(), topic, list.shots, {log, footage: srcs.map(s => s.title).join('" + "')});
    const f = commentaryFiles(id, topic, d, list.shots, src);
    f.ep.sources = [...new Set([...f.ep.sources, ...srcs.map(s => s.url)])];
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
  cutClips(id, list, feeds);
  step('render', ['src/pipeline/cli.ts', 'render', id, '--final']);
  step('qa', ['scripts/qa/qa.ts', id]);
  console.log(`[commentary] ${id}: done -> episodes/${id}/build/${id}-final.mp4`);
}

if (process.argv[1]?.endsWith('commentary/cli.ts')) {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* .env optional */ }
  const {parseArgs} = await import('node:util');
  const {values: v, positionals} = parseArgs({allowPositionals: true, options: {id: {type: 'string'}, query: {type: 'string'}, force: {type: 'boolean'}, check: {type: 'string'}, 'script-only': {type: 'boolean'}, 'source-only': {type: 'boolean'}, mix: {type: 'string'}, footage: {type: 'string'}}});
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
    // one pinned Groq judge (no silent chain to another model or a 3B local one); a spent daily quota switches to the local judge, marked provisional
    const {localJudge, STAGE_MODELS} = await import('../llm/llm.js');
    process.env.LLM_FALLBACK = '0'; process.env.GROQ_MODEL ||= STAGE_MODELS.judge;
    const r = await checkLines(providerClient(), lines, list.shots, facts, pages, {runs: 3, log: m => console.error(m), fallback: await localJudge()});
    const {scriptHash, provisional} = await import('../draft/meaning.js');
    if (provisional(r.mute.model) || provisional(r.sentence.model)) console.log(`COMMENTARY_WARN verdicts from the local judge (${r.mute.model ?? r.sentence.model}) are provisional: Groq quota is spent, re-run --check when it is back`);
    meta.mute = {...r.mute, hash: scriptHash(ep.scenes.map((s: {narration: string}) => s.narration))}; meta.openIssues = r.issues; meta.lines = meta.lines.map((l: object, i: number) => ({...l, see: lineShots(lines[i], list.shots)}));
    fs.writeFileSync(path.join(dir, 'lines.json'), `${JSON.stringify(meta, null, 2)}\n`);
    fs.writeFileSync(path.join(dir, 'sentence.json'), JSON.stringify({...r.sentence, at: new Date().toISOString()}, null, 2));
    console.log(`${v.check}: mute ${r.mute.score}/10 (${r.mute.why}), one-sentence ${r.sentence.ok ? 'PASS' : 'FAIL'} "${r.sentence.summary}", ${r.issues.length} issue(s)${r.issues.map(i => `\n  - ${i}`).join('')}`);
    process.exit(r.issues.length ? 1 : 0);
  }
  const topic = positionals.join(' ').trim();
  if (!topic || !v.id || !/^[a-z0-9-]+$/.test(v.id)) { console.error('Usage: npm run commentary -- "<topic>" --id <id> [--query "<youtube search>"] [--force] [--script-only] [--source-only]'); process.exit(2); }
  commentary(topic, v.id, {query: v.query, force: v.force, scriptOnly: v['script-only'], sourceOnly: v['source-only'], mix: Number(v.mix) || 1, footage: v.footage}).catch(e => { console.error((e as Error).message); process.exit(1); });
}
