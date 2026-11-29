// tsx src/blender/cli.ts <episode-id> [--preview] [--replan] [--plan-only]
import path from 'node:path';
import fs from 'node:fs';
import {blenderEpisode, episodeBeats, planSpec} from './index.js';

const [id, ...flags] = process.argv.slice(2);
if (!id) { console.error('usage: tsx src/blender/cli.ts <episode-id> [--preview] [--replan] [--plan-only]'); process.exit(1); }
const dir = path.join(new URL('../../', import.meta.url).pathname, 'episodes', id);
if (flags.includes('--plan-only')) {
  const {plan, spec} = await planSpec(episodeBeats(dir));
  fs.mkdirSync(path.join(dir, 'blender'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'blender', 'plan.json'), JSON.stringify(plan, null, 2));
  fs.writeFileSync(path.join(dir, 'blender', 'spec.json'), JSON.stringify(spec, null, 2));
  console.log(JSON.stringify(plan, null, 2));
} else {
  await blenderEpisode(dir, {preview: flags.includes('--preview'), replan: flags.includes('--replan'), log: m => console.log(m)});
}
