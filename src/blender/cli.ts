// tsx src/blender/cli.ts <episode-id> [--preview] [--replan] [--plan-only] [--recompile] [--force]
// Runs for episodes with style.format "3d" (Episode.style); --force renders any episode.
try { process.loadEnvFile(); } catch { /* .env optional: without it the planner runs on local Ollama */ }
import path from 'node:path';
import fs from 'node:fs';
import {blenderEpisode, episodeBeats, episodeStyle, planSpec, wants3d} from './index.js';
import {Plan, compilePlan, lintPlan, repairPlan} from './plan.js';
import {MATERIALS, cameraGrammar} from './spec.js';
import {catalog} from './assets.js';

const [id, ...flags] = process.argv.slice(2);
if (!id) { console.error('usage: tsx src/blender/cli.ts <episode-id> [--preview] [--replan] [--plan-only] [--force]'); process.exit(1); }
const dir = path.join(new URL('../../', import.meta.url).pathname, 'episodes', id);
if (!wants3d(dir) && !flags.includes('--force')) { console.error(`${id}: style.format is not "3d" (use --force)`); process.exit(2); }
if (flags.includes('--recompile')) { // plan.json (LLM answer or hand-edited) -> spec.json, no LLM call
  const st = episodeStyle(dir), plan = repairPlan(Plan.parse(JSON.parse(fs.readFileSync(path.join(dir, 'blender', 'plan.json'), 'utf8'))), episodeBeats(dir));
  const lint = lintPlan(plan, episodeBeats(dir), catalog().map(a => a.name));
  if (lint.length && !flags.includes('--force')) { console.error(`plan fails the lint gate, spec.json not written (--force writes it anyway):\n${lint.join('\n')}`); process.exit(3); }
  const spec = compilePlan(plan, episodeBeats(dir), MATERIALS, {cutSec: st.cutSec}), cam = cameraGrammar(spec);
  fs.writeFileSync(path.join(dir, 'blender', 'spec.json'), JSON.stringify(spec, null, 2));
  console.log([...lint, ...cam.errors, ...cam.warnings.map(w => `warning: ${w}`)].join('\n') || 'plan ok');
} else if (flags.includes('--plan-only')) {
  const st = episodeStyle(dir);
  const {plan, spec} = await planSpec(episodeBeats(dir), {shape: st.shape, cutSec: st.cutSec});
  fs.mkdirSync(path.join(dir, 'blender'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'blender', 'plan.json'), JSON.stringify(plan, null, 2));
  fs.writeFileSync(path.join(dir, 'blender', 'spec.json'), JSON.stringify(spec, null, 2));
  console.log(JSON.stringify(plan, null, 2));
} else {
  await blenderEpisode(dir, {preview: flags.includes('--preview'), replan: flags.includes('--replan'), force: flags.includes('--force'), log: m => console.log(m)});
}
