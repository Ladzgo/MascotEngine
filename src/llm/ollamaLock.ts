// One Ollama job at a time across processes (drafts, Studio stock picks, semantic QA): a lock file in data/.
// Ollama serialises requests anyway, but two models (text 7B + vision 7B) evicting each other made both sides stall for minutes.
// Usage: await withOllamaLock('stock-vlm', () => fetch(...)). The lock is re-entrant per process and stale after 10 min or a dead pid.
import fs from 'node:fs';
import path from 'node:path';

export const OLLAMA_LOCK = path.join(new URL('../../', import.meta.url).pathname, 'data/ollama.lock');
const STALE_MS = 10 * 60 * 1000;
let depth = 0;

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
function tryTake(file: string, who: string): boolean {
  try {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, JSON.stringify({pid: process.pid, who, at: Date.now()}), {flag: 'wx'});
    return true;
  } catch {
    try { // a crashed holder or an old lock does not block forever
      const cur = JSON.parse(fs.readFileSync(file, 'utf8')) as {pid: number; at: number};
      if (!alive(cur.pid) || Date.now() - cur.at > STALE_MS) { fs.rmSync(file, {force: true}); return tryTake(file, who); }
    } catch { fs.rmSync(file, {force: true}); }
    return false;
  }
}

/** First-come order: tickets `<ms>-<pid>-<n>` in `<lock>.queue/`; a dead pid's or stale ticket is skipped. */
function firstInLine(qdir: string, mine: string): boolean {
  for (const t of fs.readdirSync(qdir).sort()) {
    if (t === mine) return true;
    const [at, pid] = t.split('-').map(Number);
    if (!alive(pid) || Date.now() - at > STALE_MS * 3) fs.rmSync(path.join(qdir, t), {force: true}); else return false;
  }
  return true;
}
let seq = 0;
/** Runs fn while holding data/ollama.lock; waits (polling every 0.25 s, up to `maxWaitMs`) in FIFO order behind other processes.
 *  Without the queue a process making back-to-back text calls re-took the lock the instant it freed it: A's vision checks got ~1 call/min instead of 6. */
export async function withOllamaLock<T>(who: string, fn: () => Promise<T>, o: {file?: string; maxWaitMs?: number} = {}): Promise<T> {
  const file = o.file ?? process.env.OLLAMA_LOCK_FILE ?? OLLAMA_LOCK;
  if (depth > 0) { depth++; try { return await fn(); } finally { depth--; } }
  const until = Date.now() + (o.maxWaitMs ?? 15 * 60 * 1000), qdir = `${file}.queue`;
  const ticket = `${String(Date.now()).padStart(15, '0')}-${process.pid}-${seq++}`;
  fs.mkdirSync(qdir, {recursive: true});
  fs.writeFileSync(path.join(qdir, ticket), who);
  try {
    while (!(firstInLine(qdir, ticket) && tryTake(file, who))) {
      if (Date.now() > until) throw new Error(`Ollama is busy (${file} held by another job for too long)`);
      await new Promise(r => setTimeout(r, 250));
    }
  } finally { fs.rmSync(path.join(qdir, ticket), {force: true}); }
  depth = 1;
  try { return await fn(); } finally { depth = 0; fs.rmSync(file, {force: true}); }
}
