// Engine v2 (docs/ENGINE.md): one run model for every format.
// `npm run make -- <id> [--topic "<text>"] [--engine <tts>] [--from <stage>] [--plan] [--force]`
// script -> voice (tts + direct) -> storyboard (a still per beat, human-approved) -> visuals (track: 3d = blender, commentary = clips, stock = stock) -> assemble (render --final) -> qa.
// Every stage ends in a gate (build/gates.json); a stage starts only when the previous gate is ok (or forced) and fresh.
// Resumable: a stage whose outputs are newer than its inputs is skipped, and its gate is re-checked only when stale or missing.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {assembleCheck, finalFile, qaCheck, scriptCheck, verdictFresh, visualsCheck, voiceCheck, type Check} from './checks.js';
import {gateBlock, olderEngine, readGates, requireGate, writeGate, type Gate} from './gates.js';
import {ledgerCheck} from './ledger.js';
import {storyboardCheck} from './storyboard.js';
import {TRACKS, trackOf, type TrackName} from './tracks.js';

const ROOT = new URL('../../', import.meta.url).pathname;
export const STAGES = ['script', 'voice', 'storyboard', 'visuals', 'assemble', 'qa'] as const;
export type StageName = typeof STAGES[number];
/** fresh: overrides the file-time rule (isFresh of outputs vs inputs) */
export type Stage = {name: StageName; inputs: string[]; outputs: string[]; fresh?: () => boolean; cmds: string[][]; check: () => Check};
/** exec: runs one stage command, returns its exit code (default: spawn node_modules/.bin/<cmd> in the repo; tests stub it); ledger: data/ledger.json override (tests) */
export type MakeOpts = {topic?: string; engine?: string; from?: StageName; plan?: boolean; force?: boolean; log?: (m: string) => void; exec?: (cmd: string[]) => number | null; ledger?: string};

const mtimeOf = (p: string) => fs.statSync(p, {throwIfNoEntry: false})?.mtimeMs;

/** Outputs all exist and the oldest is not older than the newest existing input (missing inputs are ignored). */
export function isFresh(outputs: string[], inputs: string[], mtime: (p: string) => number | undefined = mtimeOf): boolean {
  const outs = outputs.map(mtime);
  if (!outs.length || outs.some(t => t === undefined)) return false;
  const ins = inputs.map(mtime).filter((t): t is number => t !== undefined);
  return Math.min(...(outs as number[])) >= Math.max(0, ...ins);
}

/** Which stages run: everything from `from` on, plus every stale stage before it. Once a stage runs, all later stages run too. */
export function planRun<S extends {name: string; inputs: string[]; outputs: string[]; fresh?: () => boolean}>(steps: S[], from?: string, fresh: (s: S) => boolean = s => s.fresh ? s.fresh() : isFresh(s.outputs, s.inputs)):{step: S; run: boolean}[] {
  let dirty = false;
  const fromIdx = from ? steps.findIndex(s => s.name === from) : steps.length;
  return steps.map((step, i) => {
    dirty ||= i >= fromIdx || !fresh(step);
    return {step, run: dirty};
  });
}

type Ep = {scenes?: unknown[]; style?: {format?: string; shape?: string}};
const readEp = (d: string): Ep => { try { return JSON.parse(fs.readFileSync(path.join(d, 'episode.json'), 'utf8')); } catch { return {}; } };
/** an absolute path is used as is (tests run on a fixture outside episodes/) */
export const epDirOf = (id: string) => (path.isAbsolute(id) ? id : path.join(ROOT, 'episodes', id));

export function stages(id: string, o: Omit<MakeOpts, 'from' | 'plan' | 'log'> = {}): Stage[] {
  const d = epDirOf(id), b = path.join(d, 'build'), epFile = path.join(d, 'episode.json'), ep = readEp(d);
  const track = trackOf(ep.style?.format), comedy = ep.style?.shape === 'backfire_chain';
  const timings = path.join(b, 'timings.json'), decisions = path.join(b, 'decisions.json'), fin = finalFile(d);
  const cli = (...a: string[]) => ['tsx', 'src/pipeline/cli.ts', ...a, id];
  const vis = TRACKS[track].visuals(id, d, {force: o.force, scenes: ep.scenes?.length ?? 0});
  const draft = !fs.existsSync(epFile) && o.topic ? [TRACKS[track].draft(o.topic, id)] : [];
  const sb = TRACKS[track].storyboard(id, d);
  return [
    // the one-sentence verdict (LLM, cached by script hash); comedy has no explainer takeaway to judge
    // fresh = episode.json exists and the verdict is for this script (by hash: a cached verdict keeps its old file time)
    {name: 'script', inputs: [], outputs: [epFile], fresh: () => fs.existsSync(epFile) && (comedy || verdictFresh(d)), cmds: [...draft, ...(comedy ? [] : [['tsx', 'scripts/qa/meaning.ts', id, '--sentence-only']])], check: () => scriptCheck(d)},
    {name: 'voice', inputs: [epFile, timings], outputs: [timings, decisions], cmds: [[...cli('tts'), '--engine', o.engine ?? 'auto'], [...cli('direct'), '--final']], check: () => voiceCheck(d)},
    // a human approves one still per beat before the expensive visuals (gate: every beat approved)
    {name: 'storyboard', inputs: sb.inputs, outputs: sb.outputs, fresh: sb.fresh, cmds: sb.cmds, check: () => storyboardCheck(d)},
    {name: 'visuals', inputs: vis.inputs, outputs: vis.outputs, fresh: vis.fresh, cmds: vis.cmds, check: () => visualsCheck(d, {track})},
    {name: 'assemble', inputs: [epFile, decisions, path.join(d, 'stock.json'), ...vis.outputs], outputs: [fin], cmds: [[...cli('render'), '--final', ...(o.force ? ['--force'] : [])]], check: () => assembleCheck(d)},
    // the qa gate also writes the final's score card to data/ledger.json and flags a final below its channel median
    {name: 'qa', inputs: [fin], outputs: [path.join(b, 'qa.json')], cmds: [['tsx', 'scripts/qa/qa.ts', id]], check: () => ledgerCheck(d, qaCheck(d), {file: o.ledger})},
  ];
}

/** Studio API: the stage list and gate state of an episode, read-only (no checks run, no ffmpeg). */
/** older: provenance warning (A1.3), shown only, never blocks or re-runs the stage */
export type StageState = {name: StageName; run: boolean; gate: Gate | null; block: string | null; older: string | null};
export function engineState(id: string, o: {from?: StageName} = {}): {id: string; track: TrackName; stages: StageState[]} {
  const d = epDirOf(id), gates = readGates(d);
  return {id, track: trackOf(readEp(d).style?.format), stages: planRun(stages(id), o.from).map(({step, run}) => ({name: step.name, run, gate: gates[step.name] ?? null, block: gateBlock(gates[step.name], d), older: olderEngine(gates[step.name])}))};
}

const exec = (c: string[]) => spawnSync(path.join(ROOT, 'node_modules/.bin', c[0]), c.slice(1), {cwd: ROOT, stdio: 'inherit', env: process.env}).status;

export function make(id: string, o: MakeOpts = {}): void {
  const d = epDirOf(id), log = o.log ?? console.log;
  if (!fs.existsSync(path.join(d, 'episode.json')) && !o.topic) throw new Error(`episodes/${id}/episode.json is missing: pass --topic "<text>" to draft it`);
  log(`[make] ${id}: track ${trackOf(readEp(d).style?.format)}${o.force ? ' (--force: failed gates are recorded as forced)' : ''}`);
  const plan = planRun(stages(id, o), o.from);
  for (const [i, {step, run}] of plan.entries()) {
    const s = stages(id, o)[i]; // re-read: the scene count and track come from episode.json, which the script stage may have just written
    const gate = readGates(d)[s.name], block = gateBlock(gate, d), older = olderEngine(gate);
    if (o.plan) { log(`[make] ${s.name}: ${run ? `would run ${s.cmds.map(c => c.join(' ')).join(' && ') || '(check only)'}` : 'skip (up to date)'}; gate ${gate ? (block ? block : gate.forced ? 'forced' : 'ok') : 'none'}${older ? `; warning: ${older}` : ''}`); continue; }
    if (i > 0) requireGate(d, STAGES[i - 1]);
    if (!run && !block) { log(`[make] ${s.name}: skip (up to date, gate ${gate!.forced ? 'forced' : 'ok'})${older ? `; warning: ${older}` : ''}`); continue; }
    let failed = '';
    if (run) {
      const t0 = Date.now();
      for (const c of s.cmds) {
        log(`[make] ${s.name}: run ${c.join(' ')}`);
        const code = (o.exec ?? exec)(c);
        if (code !== 0) { failed = `${c.slice(1, 3).join(' ')} failed (exit ${code ?? 'signal'})`; break; }
      }
      log(`[make] ${s.name}: done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    }
    const c = s.check(), g = writeGate(d, s.name, {problems: [...(failed ? [failed] : []), ...c.problems], inputs: c.inputs, force: o.force, warnings: c.warnings});
    for (const w of c.warnings ?? []) log(`[make] ${s.name}: warning: ${w}`);
    if (g.ok) { log(`[make] ${s.name}: gate ok`); continue; }
    const list = g.problems.map(p => `  - ${p}`).join('\n');
    if (!g.forced) throw new Error(`[make] ${s.name} gate failed (build/gates.json); fix it and run again to resume here:\n${list}`);
    log(`[make] ${s.name}: gate FORCED past ${g.problems.length} problem(s):\n${list}`);
  }
  log(`[make] ${id}: ${o.plan ? 'plan done' : 'all gates passed'}`);
}
