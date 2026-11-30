import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {bundle} from '@remotion/bundler';
import {openBrowser, renderMedia, selectComposition} from '@remotion/renderer';
import {episodeDir, loadEpisode, parseDecisions, type Episode} from '../schema.js';
import type {Timings} from './tts.js';
import type {EpisodeDecisions} from '../director/types.js';
import type {CharacterAssets} from '../character/Mascot.js';
import {toSrt} from '../fx/captions.js';
import {episodeCaptions} from '../fx/punch.js';
import {mixAudio} from './audio.js';
import {chromiumTuning} from './renderOpts.js';
import {chunkKeys, chunkRanges, codeHash, sceneFilesSig} from './renderCache.js';
import {frameLayout, ENDCARD_FRAMES} from '../Episode.js';
import {creditLines, readStock, stockScenes} from '../stock/index.js';

const ROOT = new URL('../../', import.meta.url).pathname;

/** Asset loader: assets/character/<pose>.png (+ _talk, _blink) overrides the placeholder per pose. */
export function loadCharacterAssets(): CharacterAssets {
  const dir = `${ROOT}assets/character/`;
  const out: CharacterAssets = {};
  if (!fs.existsSync(dir)) return out;
  let manifest: Record<string, {file?: string; talk?: string}> = {};
  try { manifest = JSON.parse(fs.readFileSync(`${dir}manifest.json`, 'utf8')).poses ?? {}; } catch { /* optional */ }
  for (const f of fs.readdirSync(dir)) {
    const m = f.match(/^([a-z_]+?)\.png$/);
    if (!m || m[1].endsWith('_talk') || m[1].endsWith('_blink')) continue;
    const pose = m[1];
    const talk = `${pose}_talk.png`;
    out[pose] = {file: `character/${manifest[pose]?.file ?? f}`, talk: fs.existsSync(dir + talk) ? `character/${manifest[pose]?.talk ?? talk}` : undefined};
  }
  return out;
}

/** Licensed b-roll fetched by `npm run stock`: scene.stockFile = cache file listed in episodes/<id>/stock.json (and present in assets/stock-cache). */
export function withStock(ep: Episode, dir: string): Episode {
  const items = readStock(dir).items.filter(i => /^stock-cache\/[A-Za-z0-9._-]+$/.test(i.file) && fs.existsSync(`${ROOT}assets/${i.file}`));
  return items.length ? {...ep, scenes: stockScenes(ep.scenes, items) as Episode['scenes']} : ep;
}

/**
 * Art backdrops: episodes/<id>/art/scene-N.png (N = 1-based scene number, exact file names only).
 * Returns the episode with scene.art set (public-relative) and a public dir = assets + art/, or the plain assets dir when there is no art.
 */
export function withArt(ep: Episode, dir: string): {episode: Episode; publicDir: string; cleanup: () => void} {
  const artSrc = path.join(dir, 'art');
  const found = ep.scenes.map((_, i) => `scene-${i + 1}.png`).map(f => {
    const p = path.join(artSrc, f);
    return fs.existsSync(p) && fs.lstatSync(p).isFile() ? f : null;
  });
  if (!found.some(Boolean)) return {episode: ep, publicDir: `${ROOT}assets`, cleanup: () => {}};
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'public-'));
  // links, not copies: assets/ is 1.6 GB with the stock cache and the asset library (the bundler forwards links into the bundle)
  for (const e of fs.readdirSync(`${ROOT}assets`)) fs.symlinkSync(`${ROOT}assets/${e}`, path.join(tmp, e));
  fs.mkdirSync(path.join(tmp, 'art'), {recursive: true});
  for (const f of found) if (f) fs.copyFileSync(path.join(artSrc, f), path.join(tmp, 'art', f));
  return {
    episode: {...ep, scenes: ep.scenes.map((s, i) => (found[i] ? {...s, art: `art/${found[i]}`} : s)) as Episode['scenes']},
    publicDir: tmp, cleanup: () => fs.rmSync(tmp, {recursive: true, force: true}),
  };
}

export async function render(idArg: string, mode: 'preview' | 'final') {
  const ep0 = loadEpisode(idArg);
  const dir = episodeDir(ep0.id);
  const {episode: ep, publicDir, cleanup} = withArt(withStock(ep0, dir), dir);
  const timings: Timings = JSON.parse(fs.readFileSync(`${dir}build/timings.json`, 'utf8'));
  const decisions = parseDecisions(fs.readFileSync(`${dir}build/decisions.json`, 'utf8')) as EpisodeDecisions;
  const assets = loadCharacterAssets();
  const fps = 30;

  let bundled: string;
  // the plain assets dir is linked, not copied (was 1.6 GB per bundle); an art dir is a temp dir of links, copied as links (cheap), then removed
  const linkPublic = publicDir === `${ROOT}assets`;
  try { bundled = await bundle({entryPoint: `${ROOT}src/index.ts`, publicDir, symlinkPublicDir: linkPublic}); } finally { cleanup(); }
  const inputProps = {episode: ep, timings, decisions, assets};
  const comp = await selectComposition({serveUrl: bundled, id: 'Episode', inputProps});

  const silent = `${dir}build/video-${mode}.mp4`;
  const scale = mode === 'preview' ? 2 / 3 : 1; // 1280x720 preview, 1920x1080 final
  const L = frameLayout(decisions, fps, ep.scenes); // the same layout the composition uses (3d clips: no transition overlap), so chunks cut where its scenes do
  const bodyFrames = L.ends[L.ends.length - 1];
  const endCard = ep.disclaimer && ep.format !== 'short';
  const totalFrames = bodyFrames + (endCard ? ENDCARD_FRAMES : 0);
  const common = {
    composition: comp, serveUrl: bundled, codec: 'h264' as const, inputProps,
    scale, muted: true, crf: mode === 'final' ? 18 : 24, pixelFormat: 'yuv420p' as const, chromiumOptions: chromiumTuning(), ...(mode === 'preview' ? {x264Preset: 'veryfast' as const} : {}),
  };
  const ranges = process.env.RENDER_CACHE === '0' ? null : chunkRanges(L, totalFrames, !!endCard);
  if (!ranges) {
    let lastPct = -1;
    await renderMedia({...common, outputLocation: silent, onProgress: ({progress}) => {
      const pct = Math.floor(progress * 10) * 10;
      if (pct !== lastPct) { lastPct = pct; process.stdout.write(`render ${pct}%\n`); }
    }});
  } else {
    // scene chunks: unchanged chunks come from episodes/<id>/build/chunks/<mode>/<key>.mp4, the rest are rendered (one shared browser) and the lot is concatenated losslessly
    const cdir = `${dir}build/chunks/${mode}/`;
    fs.mkdirSync(cdir, {recursive: true});
    const fileSigs = ep.scenes.map(s => sceneFilesSig(s as Parameters<typeof sceneFilesSig>[0], `${ROOT}assets`, dir)); // a re-rendered beat clip keeps its name
    const keys = chunkKeys({ranges, layout: L, episode: ep, decisions, timings, code: codeHash(ROOT), mode, extra: [assets, process.env.RENDER_GL ?? ''], fileSigs});
    const todo = ranges.map((r, i) => ({r, file: `${cdir}${keys[i]}.mp4`})).filter(x => !fs.existsSync(x.file));
    const framesTodo = todo.reduce((a, x) => a + x.r.to - x.r.from + 1, 0);
    console.log(`render cache: ${ranges.length - todo.length}/${ranges.length} chunks reused, ${framesTodo}/${totalFrames} frames to render`);
    if (todo.length) {
      const browser = await openBrowser('chrome', {chromiumOptions: chromiumTuning()});
      let done = 0, lastPct = -1;
      try {
        for (const x of todo) {
          const base = done;
          await renderMedia({...common, puppeteerInstance: browser, frameRange: [x.r.from, x.r.to], outputLocation: `${x.file}.part.mp4`, onProgress: ({renderedFrames}) => {
            const pct = Math.floor(((base + renderedFrames) / framesTodo) * 10) * 10;
            if (pct !== lastPct) { lastPct = pct; process.stdout.write(`render ${pct}%\n`); }
          }});
          fs.renameSync(`${x.file}.part.mp4`, x.file);
          done += x.r.to - x.r.from + 1;
        }
      } finally { await browser.close({silent: true}).catch(() => {}); }
    }
    const list = `${cdir}.concat.txt`;
    fs.writeFileSync(list, keys.map(k => `file '${cdir}${k}.mp4'`).join('\n') + '\n');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', silent]);
    const keep = new Set(keys.map(k => `${k}.mp4`)); // drop chunks of older versions
    for (const f of fs.readdirSync(cdir)) if (f.endsWith('.mp4') && !keep.has(f)) fs.rmSync(`${cdir}${f}`, {force: true});
  }

  // Remotion leaves every bundle in the OS temp dir (26 GB of 1.6 GB copies had piled up here); the video is done with it
  if (/remotion-webpack-bundle-/.test(bundled)) fs.rmSync(bundled, {recursive: true, force: true});
  const totalSec = totalFrames / fps;
  const wav = await mixAudio(dir, ep, decisions, timings, totalSec);

  const out = `${dir}build/${ep.id}-${mode}.mp4`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', silent, '-i', wav, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', out]);

  // captions as .srt: the same cues the video shows (the assemble gate checks this file)
  const {phrases} = episodeCaptions(ep, decisions.scenes.map((d, i) => timings.scenes[i].words.map(w => ({
    w: w.w, start: d.startSec + w.start - timings.scenes[i].start + d.speechStart, end: d.startSec + w.end - timings.scenes[i].start + d.speechStart,
  }))), comp.height > comp.width);
  fs.writeFileSync(`${dir}build/${ep.id}.srt`, toSrt(phrases));
  // CC BY / BY-SA footage (Wikimedia Commons) must be credited wherever the video goes: a paste-ready file next to the render (the publish pack adds the same lines to the description)
  const credits = creditLines(readStock(dir).items);
  if (credits.length) fs.writeFileSync(`${dir}build/credits.txt`, `Images and footage:\n${credits.map(c => `- ${c}`).join('\n')}\n`);
  console.log(`done: ${out}  (${totalSec.toFixed(1)}s)`);
}
