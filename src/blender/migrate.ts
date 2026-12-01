// Old plan.json (before sets / worlds: bl-window 2026-11-30) -> today's Plan, mechanically: a world from the script words (worldFor) when
// the old one is not a world ("sky"), one set on its stage when there are none, every prop in a set, one beat per line, no shot twice in
// a row, then repairPlan. tsx src/blender/migrate.ts <episode-id>... writes blender/plan.json (old one kept as plan.json.bak, spec.json as
// spec.json.bak) and recompiles spec.json; exit 3 when a migrated plan still fails the lint.
import fs from 'node:fs';
import path from 'node:path';
import {Plan, SHOT_ALT, WORLDS, compilePlan, lintPlan, mustShow, repairPlan, worldFor, type PropKind, type World} from './plan.js';

type Line = {text?: string; see?: string};
export function migratePlan(raw: Record<string, unknown>, lines: Line[]): Plan {
  const world: World = (raw.world as string) in WORLDS ? raw.world as World : worldFor(lines)?.world ?? 'studio';
  const stage = WORLDS[world].stage;
  const sets = (Array.isArray(raw.sets) && raw.sets.length ? raw.sets as {id: string}[] : [{id: 'main'}]).map(s => ({id: s.id, stage}));
  const props = (raw.props as Record<string, unknown>[]).map(p => ({...p, set: sets.some(s => s.id === p.set) ? p.set : sets[0].id}));
  const plan = Plan.parse({...raw, world, sets, props});
  const beats = lines.map((_, k) => ({...(plan.beats.find(b => b.i === k + 1) ?? plan.beats[Math.min(k, plan.beats.length - 1)]), i: k + 1}));
  beats.forEach((b, k) => { if (k && b.shot === beats[k - 1].shot && b.shot !== 'section') b.shot = SHOT_ALT[b.shot]; });
  // a MUST SHOW thing of the kit the old plan never had (bl-window line 2: "air arrows"): that prop joins the line's set, in "also"
  const kit = WORLDS[world].kit as readonly string[], have: Plan['props'] = [...plan.props];
  for (const b of beats) {
    const named = mustShow(lines[b.i - 1]?.see, kit).filter(k => k !== 'person'), set = have.find(p => p.id === b.focus)?.set ?? sets[0].id; // person: repairPlan
    const shown = [b.focus, b.target, ...(b.also ?? []).map(x => x.id)].map(i => have.find(p => p.id === i)?.kind as string | undefined);
    if (!named.length || named.some(k => shown.includes(k))) continue;
    let p = have.find(q => q.kind === named[0] && q.set === set);
    if (!p) have.push(p = {id: have.some(q => q.id === named[0]) ? `${named[0]}_2` : named[0], kind: named[0] as PropKind, set});
    b.also = [...(b.also ?? []).slice(0, 2), {id: p.id, action: 'none'}];
  }
  return repairPlan({...plan, props: have, beats}, lines);
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const {episodeBeats, episodeStyle} = await import('./index.js');
  const {MATERIALS, cameraGrammar} = await import('./spec.js');
  const {catalog} = await import('./assets.js');
  let bad = 0;
  for (const id of process.argv.slice(2)) {
    const dir = path.join(new URL('../../', import.meta.url).pathname, 'episodes', id), bl = path.join(dir, 'blender'), beats = episodeBeats(dir);
    const planFile = path.join(bl, 'plan.json'), specFile = path.join(bl, 'spec.json');
    for (const f of [planFile, specFile]) if (fs.existsSync(f) && !fs.existsSync(`${f}.bak`)) fs.copyFileSync(f, `${f}.bak`);
    const plan = migratePlan(JSON.parse(fs.readFileSync(`${planFile}.bak`, 'utf8')), beats);
    const lint = lintPlan(plan, beats, catalog().map(a => a.name)), spec = compilePlan(plan, beats, MATERIALS, {cutSec: episodeStyle(dir).cutSec});
    fs.writeFileSync(planFile, JSON.stringify(plan, null, 2));
    if (!lint.length) fs.writeFileSync(specFile, JSON.stringify(spec, null, 2));
    console.log(`${id}: world ${plan.world}, ${plan.sets.length} sets, ${plan.props.length} props, ${plan.beats.length} beats; lint ${lint.length ? lint.join('; ') : 'ok'}; camera ${cameraGrammar(spec).errors.join('; ') || 'ok'}`);
    bad += lint.length ? 1 : 0;
  }
  process.exit(bad ? 3 : 0);
}
