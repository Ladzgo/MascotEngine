try { process.loadEnvFile(); } catch { /* .env optional */ }
import fs from 'node:fs';
import {episodeDir, loadEpisode} from '../schema.js';
import {episodeLang, engineFor, episodeVoice, getEngine, synthesizeWithFallback, writeTimings} from './tts.js';

const [cmd, id, ...rest] = process.argv.slice(2);
const flag = (n: string) => {
  const i = rest.indexOf(`--${n}`);
  return i >= 0 ? rest[i + 1] ?? true : undefined;
};

/** `npm run shorts -- --all`: Shorts for every episode that has a final render and none yet. */
async function allShorts() {
  const {shorts} = await import('./shorts.js');
  const root = new URL('../../', import.meta.url).pathname;
  const ids = fs.readdirSync(`${root}episodes`).filter(d => /^[a-z0-9-]+$/.test(d) && fs.existsSync(`${root}episodes/${d}/build/${d}-final.mp4`) && !fs.existsSync(`${root}episodes/${d}/status.json.archived`));
  let n = 0;
  for (const d of ids) {
    const done = fs.existsSync(`${root}episodes/${d}/build/shorts`) && fs.readdirSync(`${root}episodes/${d}/build/shorts`).some(f => f.endsWith('.mp4'));
    if (done && !rest.includes('--force')) { console.log(`${d}: shorts exist (use --force to redo)`); continue; }
    console.log(`${d}: making shorts`); await shorts(d, Number(flag('count') ?? 3)); n++;
  }
  console.log(`shorts batch: ${n} episode(s) done, ${ids.length - n} skipped`);
}

/** Licensed b-roll between voice and preview: cached, live progress lines for the Studio, never fatal (a failure leaves the procedural visuals). */
async function stockStep(id: string) {
  const ep = loadEpisode(id);
  if (!ep.scenes.some(s => s.stock) || process.env.STOCK === '0') return;
  try {
    const {stockForEpisode} = await import('../stock/index.js');
    const {withOllamaLock} = await import('../llm/ollamaLock.js');
    // stock candidates are scored by the local vision model: hold data/ollama.lock so semantic QA and drafts wait their turn instead of evicting it
    const items = await withOllamaLock(`stock ${id}`, () => stockForEpisode(episodeDir(id), ep.scenes, ep.format, {log: m => console.warn(m), progress: (d, n, q) => console.log(`STOCK_PROGRESS ${d}/${n} ${q}`)}));
    console.log(`stock: ${items.length} of ${ep.scenes.filter(s => s.stock).length} beats have licensed footage`);
  } catch (e) { console.warn(`stock skipped: ${(e as Error).message.split('\n')[0]}`); }
}

async function main() {
  if (cmd === 'shorts' && id === '--all') return allShorts();
  if (!cmd || !id) {
    console.error('Usage: <new|tts|direct|render|shorts> <episode-id> [flags]');
    process.exit(1);
  }
  switch (cmd) {
    case 'new': {
      const dir = episodeDir(id);
      if (fs.existsSync(dir)) throw new Error(`Already exists: ${dir}`);
      fs.mkdirSync(`${dir}audio`, {recursive: true});
      fs.writeFileSync(`${dir}episode.json`, JSON.stringify({
        id, title: 'Untitled', series: 'money-myths',
        scenes: [{type: 'title', narration: 'Your hook goes here.', emotion: 'smug'}],
        sources: [], disclaimer: true,
      }, null, 2));
      console.log(`Created ${dir}`);
      break;
    }
    case 'thumbnail': {
      const {makeThumbnail} = await import('./thumbnail.js');
      console.log(`THUMB_OK ${await makeThumbnail(id, typeof flag('text') === 'string' ? String(flag('text')) : undefined, +(flag('variants') ?? 1) || 1)}`);
      break;
    }
    case 'tts': {
      const ep0 = loadEpisode(id), voice = episodeVoice(ep0), ep = voice ? {...ep0, style: {...ep0.style, voice}} : ep0;
      const lang = episodeLang(ep);
      const {engine, timings: t0} = await synthesizeWithFallback(getEngine(engineFor(flag('engine') === undefined ? undefined : String(flag('engine')), voice), lang), ep, episodeDir(ep.id), () => getEngine('auto', lang));
      let timings = t0;
      // self-heal: a neural voice whose real pace misses qa's range is voiced once more at a corrected pace (src/pipeline/pace.ts)
      const {NeuralTTS} = await import('./neural.js'), {speechWpm, paceRetry, wpmOfPace} = await import('./pace.js'), {paceWpm} = await import('../engine/formats.js'), {SHORT_PACE} = await import('./speech.js');
      if (engine instanceof NeuralTTS) {
        const short = ep.format === 'short', range = paceWpm(ep.style, short), got = speechWpm(timings);
        const wpm = paceRetry(got, range, ep.style?.wpm ?? wpmOfPace(short ? SHORT_PACE : 1));
        if (wpm) {
          console.warn(`voice: speaking pace ${got.toFixed(0)} wpm is outside ${range[0]}-${range[1]}: voicing it again at ${wpm} wpm`);
          timings = await engine.synthesize({...ep, style: {...ep.style, wpm}}, episodeDir(ep.id));
          console.log(`voice: pace now ${speechWpm(timings).toFixed(0)} wpm`);
        }
      }
      writeTimings(episodeDir(ep.id), timings);
      console.log(`${ep.id}: ${timings.scenes.length} scenes, ${timings.total.toFixed(1)}s (${engine.name})`);
      break;
    }
    case 'stock': { await stockStep(id); break; }
    case 'direct': {
      await stockStep(id);
      const {direct} = await import('../director/direct.js');
      await direct(id, {final: rest.includes('--final')});
      break;
    }
    case 'render': {
      const {render} = await import('./render.js');
      if (rest.includes('--final') && !rest.includes('--force')) {
        const {sentenceBlock} = await import('../draft/meaning.js');
        const ep = loadEpisode(id);
        let v; try { v = JSON.parse(fs.readFileSync(`${episodeDir(ep.id)}sentence.json`, 'utf8')); } catch { /* no verdict yet */ }
        const why = sentenceBlock(v, ep.scenes.map(s => s.narration));
        // --sentence-warn (Studio runs, after the auto-rewrite tried): the judge's verdict is shown, it does not throw away a finished render
        if (why && rest.includes('--sentence-warn')) console.warn(`render --final: WARNING ${why} (auto-rewrite did not pass; the video is made anyway)`);
        else if (why) { console.error(`render --final refused: ${why}. Rewrite the script or pass --force.`); process.exit(1); }
      }
      if (rest.includes('--final')) { // engine v2 visuals gate, checked now (the Studio queue renders without make): blank, frozen, short clips or a lint-failing 3D plan never reach a final
        const {visualsCheck} = await import('../engine/checks.js'), {writeGate} = await import('../engine/gates.js'), {trackOf} = await import('../engine/tracks.js');
        const dir = episodeDir(id), c = visualsCheck(dir, {track: trackOf(loadEpisode(id).style?.format)});
        const g = writeGate(dir, 'visuals', {...c, force: rest.includes('--force')});
        if (!g.ok && !g.forced) { console.error(`render --final refused: visuals gate failed (build/gates.json):\n${g.problems.map(p => `  - ${p}`).join('\n')}\nFix the clips or pass --force.`); process.exit(1); }
        if (g.forced) console.warn(`render --final: visuals gate FORCED past ${g.problems.length} problem(s)`);
      }
      await render(id, rest.includes('--final') ? 'final' : 'preview');
      break;
    }
    case 'shorts': {
      const {shorts} = await import('./shorts.js');
      await shorts(id, Number(flag('count') ?? 3));
      break;
    }
    case 'make': case 'make3d': { // engine v2 (docs/ENGINE.md); make3d = the same run, 3d episodes only, old step names for --from
      const {STAGES} = await import('../engine/make.js'), {STEPS, make3d} = await import('./make3d.js');
      const from = flag('from'), names: string[] = cmd === 'make' ? [...STAGES] : [...STEPS, ...STAGES];
      if (from !== undefined && !names.includes(String(from))) throw new Error(`--from must be one of: ${names.join(', ')}`);
      const o = {topic: typeof flag('topic') === 'string' ? String(flag('topic')) : undefined, engine: typeof flag('engine') === 'string' ? String(flag('engine')) : undefined, from: from === undefined ? undefined : String(from), plan: rest.includes('--plan'), force: rest.includes('--force')};
      if (cmd === 'make3d') make3d(id, o); else (await import('../engine/make.js')).make(id, {...o, from: o.from as never});
      break;
    }
    case 'clips': { // Studio stage for commentary episodes: beat clips from source.json + shotlist.json
      const {clipsStep} = await import('../commentary/cli.js');
      await clipsStep(id);
      break;
    }
    case 'blender': case 'qa': { // Studio stages: run the 3D render / QA script with this process's exit code
      const {spawnSync} = await import('node:child_process');
      const root = new URL('../../', import.meta.url).pathname;
      const r = spawnSync(`${root}node_modules/.bin/tsx`, [cmd === 'qa' ? 'scripts/qa/qa.ts' : 'src/blender/cli.ts', id, ...rest], {cwd: root, stdio: 'inherit'});
      if (r.status !== 0) process.exit(r.status ?? 1);
      break;
    }
    default:
      throw new Error(`Not implemented yet: ${cmd}`);
  }
}

main().catch(e => { console.error(e.message ?? e); process.exit(1); });
