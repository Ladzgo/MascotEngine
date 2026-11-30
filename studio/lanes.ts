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

/** Remaining ms: average of past runs per stage (stages never timed count 60 s), the current one scaled by progress. */
export function etaMs(stages: string[], done: string[], current: string | null, progress: number, history: Record<string, number>[]): number {
  const avg = (s: string) => { const xs = history.map(h => h[s]).filter((x): x is number => typeof x === 'number'); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 60_000; };
  return stages.filter(s => !done.includes(s)).reduce((t, s) => t + (s === current ? avg(s) * (1 - progress) : avg(s)), 0);
}
