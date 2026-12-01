// Engine v2 gates (docs/ENGINE.md): every stage ends in a gate stored in episodes/<id>/build/gates.json
// {stage: {ok, at, inputsHash, forced?, problems[]}}. The next stage refuses a failed or stale (inputs changed since) gate.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

/** inputs: the files the check read, relative to the episode dir, so staleness is known without re-running the check; code: engine git short hash (A1.3) */
export type Gate = {ok: boolean; at: string; inputsHash: string; forced?: boolean; problems: string[]; warnings?: string[]; inputs?: string[]; code?: string};
export type Gates = Record<string, Gate>;

export const gatesFile = (epDir: string) => path.join(epDir, 'build', 'gates.json');

let codeCache: string | undefined;
/** The engine code version (git short HEAD), '' outside a git checkout. */
export const codeVersion = (): string => codeCache ??= String(spawnSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: path.dirname(new URL(import.meta.url).pathname), encoding: 'utf8'}).stdout ?? '').trim();
/** Provenance (A1.3), a warning only, never a block: the gate was written by another engine version than the one running now. */
export function olderEngine(g: Gate | undefined, now = codeVersion()): string | null {
  return g?.code && now && g.code !== now ? `built with an older engine (${g.code}, now ${now})` : null;
}

/** shortcut: path + size + mtime, not file content (clips are large); a touched but unchanged file reads as stale and the gate is just re-checked. */
export function hashInputs(files: string[]): string {
  const h = crypto.createHash('sha1');
  for (const f of [...files].sort()) {
    const st = fs.statSync(f, {throwIfNoEntry: false});
    h.update(`${f}|${st ? `${st.size}|${Math.round(st.mtimeMs)}` : 'missing'}\n`);
  }
  return h.digest('hex').slice(0, 16);
}

export function readGates(epDir: string): Gates {
  try { return JSON.parse(fs.readFileSync(gatesFile(epDir), 'utf8')) as Gates; } catch { return {}; }
}

/** Record a stage's gate; a failed gate passed with --force is stored as forced (the Studio shows it). */
export function writeGate(epDir: string, stage: string, r: {problems: string[]; inputs: string[]; force?: boolean; warnings?: string[]}): Gate {
  const ok = !r.problems.length;
  const g: Gate = {ok, at: new Date().toISOString(), inputsHash: hashInputs(r.inputs), ...(!ok && r.force ? {forced: true} : {}), problems: r.problems, ...(r.warnings?.length ? {warnings: r.warnings} : {}), inputs: r.inputs.map(f => path.relative(epDir, f)), ...(codeVersion() ? {code: codeVersion()} : {})};
  const all = readGates(epDir);
  all[stage] = g;
  fs.mkdirSync(path.dirname(gatesFile(epDir)), {recursive: true});
  fs.writeFileSync(gatesFile(epDir), `${JSON.stringify(all, null, 2)}\n`);
  return g;
}

/** Why the gate does not let the next stage start (missing, failed and not forced, or its inputs changed), or null when it does.
 *  inputs default to the files the gate recorded (resolved against epDir). */
export function gateBlock(g: Gate | undefined, epDir: string, inputs = g?.inputs?.map(f => path.resolve(epDir, f))): string | null {
  if (!g) return 'no gate yet';
  if (!g.ok && !g.forced) return `failed: ${g.problems.slice(0, 5).join('; ') || 'no reason recorded'}`;
  if (!inputs || g.inputsHash !== hashInputs(inputs)) return 'stale (its inputs changed since it was checked)';
  return null;
}

/** Throws unless the stage's gate is ok (or forced) and fresh. */
export function requireGate(epDir: string, stage: string, inputs?: string[]): Gate {
  const g = readGates(epDir)[stage], why = gateBlock(g, epDir, inputs);
  if (why) throw new Error(`${stage} gate: ${why}. Run that stage again (npm run make -- ${path.basename(path.resolve(epDir))} --from ${stage}).`);
  return g!;
}
