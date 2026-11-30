// One command for a 3D Short: draft -> tts -> direct -> blender -> render --final -> qa.
// `npm run make3d -- <id> [--topic "<text>"] [--engine <tts>] [--from <step>] [--plan] [--force]`
// Resumable: a step is skipped when all its outputs exist and none is older than its newest input. Fails fast on the first error.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
export const STEPS = ['draft', 'tts', 'direct', 'blender', 'render', 'qa'] as const;
export type StepName = typeof STEPS[number];
export type Step = {name: StepName; inputs: string[]; outputs: string[]; cmd: string[]};

const mtimeOf = (p: string) => fs.statSync(p, {throwIfNoEntry: false})?.mtimeMs;

/** Outputs all exist and the oldest is not older than the newest existing input (missing inputs are ignored). */
export function isFresh(outputs: string[], inputs: string[], mtime: (p: string) => number | undefined = mtimeOf): boolean {
  const outs = outputs.map(mtime);
  if (!outs.length || outs.some(t => t === undefined)) return false;
  const ins = inputs.map(mtime).filter((t): t is number => t !== undefined);
  return Math.min(...(outs as number[])) >= Math.max(0, ...ins);
}

export function steps3d(id: string, o: {topic?: string; engine?: string; force?: boolean} = {}): Step[] {
  const d = path.join(ROOT, 'episodes', id), b = path.join(d, 'build');
  const ep = path.join(d, 'episode.json'), timings = path.join(b, 'timings.json'), decisions = path.join(b, 'decisions.json');
  const scenes = (() => { try { return (JSON.parse(fs.readFileSync(ep, 'utf8')).scenes as unknown[]).length; } catch { return 0; } })();
  const beats = Array.from({length: scenes}, (_, i) => path.join(d, 'blender', `beat-${String(i + 1).padStart(2, '0')}.mp4`));
  const final = path.join(b, `${id}-final.mp4`);
  const cli = (...a: string[]) => ['tsx', 'src/pipeline/cli.ts', ...a, id];
  return [
    {name: 'draft', inputs: [], outputs: [ep], cmd: o.topic ? ['tsx', 'src/draft/script3d.ts', o.topic, '--id', id] : []}, // step-by-step 3D writer: episode.json + lines.json (see per line) + sentence.json
    {name: 'tts', inputs: [ep], outputs: [timings], cmd: [...cli('tts'), '--engine', o.engine ?? 'auto']},
    {name: 'direct', inputs: [ep, timings], outputs: [decisions], cmd: [...cli('direct'), '--final']},
    // a later --preview run re-cuts the beats at 50 %: blender-preview.mp4 newer than blender-final.mp4 makes this step stale again
    {name: 'blender', inputs: [decisions, path.join(d, 'blender', 'spec.json'), path.join(b, 'blender-preview.mp4')], outputs: [path.join(b, 'blender-final.mp4'), ...beats], cmd: ['tsx', 'src/blender/cli.ts', id]},
    {name: 'render', inputs: [ep, decisions, path.join(d, 'stock.json'), ...beats], outputs: [final], cmd: [...cli('render'), '--final', ...(o.force ? ['--force'] : [])]}, // refuses a failed one-sentence verdict unless --force
    {name: 'qa', inputs: [final], outputs: [path.join(b, 'qa.json')], cmd: ['tsx', 'scripts/qa/qa.ts', id]},
  ];
}

/** Which steps run: everything from `from` on, plus every stale step before it. Once a step runs, all later steps run too. */
export function planRun(steps: Step[], from?: StepName, fresh: (s: Step) => boolean = s => isFresh(s.outputs, s.inputs)): {step: Step; run: boolean}[] {
  let dirty = false;
  const fromIdx = from ? steps.findIndex(s => s.name === from) : steps.length;
  return steps.map((step, i) => {
    dirty ||= i >= fromIdx || !fresh(step);
    return {step, run: dirty};
  });
}

/** Studio stages by style.format: 3d gets the Blender render, commentary the source clip cut, before the first Remotion render; QA after the final one. */
export function withFormatStages<S extends string>(stages: S[], format?: string): S[] {
  const clip = format === '3d' ? 'blender' as S : format === 'commentary' ? 'clips' as S : null;
  if (!clip) return stages;
  const out = [...stages];
  const r = out.findIndex(s => s === 'preview' || s === 'final');
  if (r >= 0 && !out.includes(clip)) out.splice(r, 0, clip);
  const f = out.indexOf('final' as S);
  if (f >= 0 && !out.includes('qa' as S)) out.splice(f + 1, 0, 'qa' as S);
  return out;
}

function is3d(id: string): boolean {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes', id, 'episode.json'), 'utf8')).style?.format === '3d'; } catch { return false; }
}

export function make3d(id: string, o: {topic?: string; engine?: string; from?: StepName; plan?: boolean; force?: boolean} = {}): void {
  const plan = planRun(steps3d(id, o), o.from);
  for (const {step, run} of plan) {
    // re-read the steps after each run: beat count comes from episode.json, which draft may have just written
    const s = steps3d(id, o).find(x => x.name === step.name)!;
    if (!run) { console.log(`[make3d] ${s.name}: skip (up to date)`); continue; }
    if (s.name === 'draft' && !s.cmd.length) {
      if (fs.existsSync(s.outputs[0])) { console.log(`[make3d] draft: skip (episode.json exists)`); continue; }
      throw new Error(`episodes/${id}/episode.json is missing: pass --topic "<text>" to draft it`);
    }
    if (s.name === 'tts' && !o.plan && !is3d(id)) throw new Error(`${id}: style.format is not "3d" (set it in episode.json or use the normal pipeline)`);
    console.log(`[make3d] ${s.name}: ${o.plan ? 'would run' : 'run'} ${s.cmd.join(' ')}`);
    if (o.plan) continue;
    const t0 = Date.now();
    const r = spawnSync(path.join(ROOT, 'node_modules/.bin', s.cmd[0]), s.cmd.slice(1), {cwd: ROOT, stdio: 'inherit', env: process.env});
    if (r.status !== 0) throw new Error(`[make3d] ${s.name} failed (exit ${r.status ?? r.signal}); fix it and run again to resume from here`);
    console.log(`[make3d] ${s.name}: done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  console.log(`[make3d] ${id}: ${o.plan ? 'plan done' : 'all steps done'}`);
}
