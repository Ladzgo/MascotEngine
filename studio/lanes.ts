// Shared Mac + PC work queue: each pipeline stage holds one machine lane, so a Blender stage on the PC
// (BLENDER_REMOTE) runs while voice/Remotion/QA of another job runs on the Mac. Mac stages also wait for free RAM.
import {execFileSync} from 'node:child_process';
import os from 'node:os';

export type Lane = 'mac' | 'pc';
export const laneOf = (stage: string, remote = process.env.BLENDER_REMOTE): Lane => stage === 'blender' && remote ? 'pc' : 'mac';

/** macOS: free + inactive + speculative + purgeable pages (os.freemem() reports only "free", ~0 on a busy Mac). */
export function parseVmStat(txt: string): number {
  const page = Number(/page size of (\d+)/.exec(txt)?.[1] ?? 4096);
  const pages = ['free', 'inactive', 'speculative', 'purgeable'].reduce((s, k) => s + Number(new RegExp(`Pages ${k}:\\s+(\\d+)`).exec(txt)?.[1] ?? 0), 0);
  return pages * page / 2 ** 30;
}
export function availableGb(): number {
  if (process.platform !== 'darwin') return os.freemem() / 2 ** 30;
  try { return parseVmStat(execFileSync('vm_stat', {encoding: 'utf8', timeout: 3000})); } catch { return Infinity; }
}

const busy: Record<Lane, boolean> = {mac: false, pc: false};
const waiters: Record<Lane, (() => void)[]> = {mac: [], pc: []};

/** Wait for the lane (FIFO), then for free RAM on the Mac. Resolves false when `cancelled()` turns true while waiting. */
export async function acquire(lane: Lane, cancelled: () => boolean, onWait: (why: string) => void, minGb = Number(process.env.RAM_MIN_FREE_GB ?? 2)): Promise<boolean> {
  if (busy[lane]) { onWait(lane === 'pc' ? 'PC' : 'Mac'); await new Promise<void>(ok => waiters[lane].push(ok)); }
  busy[lane] = true;
  while (lane === 'mac' && availableGb() < minGb && !cancelled()) { onWait('RAM'); await new Promise(ok => setTimeout(ok, 5000)); }
  if (cancelled()) { release(lane); return false; }
  return true;
}
export function release(lane: Lane) {
  const next = waiters[lane].shift();
  if (next) next(); else busy[lane] = false; // the lane passes straight to the next waiter
}

/** Rough stage times for stages never timed on this machine (a 3D Short: Blender dominates). */
const TYPICAL: Record<string, number> = {voice: 120_000, direct: 30_000, blender: 900_000, clips: 120_000, preview: 180_000, final: 300_000, make: 1_500_000};
const avgMs = (s: string, history: Record<string, number>[]) => { const xs = history.map(h => h[s]).filter((x): x is number => typeof x === 'number'); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : TYPICAL[s] ?? 60_000; };

/** Remaining ms: average of past runs per stage (else TYPICAL, else 60 s), the current one scaled by progress. */
export function etaMs(stages: string[], done: string[], current: string | null, progress: number, history: Record<string, number>[]): number {
  return stages.filter(s => !done.includes(s)).reduce((t, s) => t + (s === current ? avgMs(s, history) * (1 - progress) : avgMs(s, history)), 0);
}

/** 0-1 across the whole job, each stage weighted by its typical time: no 80 % -> 0 % jump when the next stage starts. */
export function overallProgress(stages: string[], done: string[], current: string | null, progress: number, history: Record<string, number>[]): number {
  const total = stages.reduce((t, s) => t + avgMs(s, history), 0);
  return total ? Math.round(Math.min(1, Math.max(0, 1 - etaMs(stages, done, current, progress, history) / total)) * 1000) / 1000 : 0;
}
