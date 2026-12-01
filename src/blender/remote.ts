// Remote Blender: render a spec on another machine over SSH (the user's Windows PC with an RX 5700 XT renders Eevee ~1.5-2x faster than the M1 Pro,
// and it keeps Blender's RAM off the Mac while TTS/Remotion run). Setup: docs/REMOTE-RENDER.md. Off unless BLENDER_REMOTE is set; any failure
// to reach the host falls back to the local render.
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
export type Remote = {host: string; dir: string; bin: string};
/** BLENDER_REMOTE=<ssh host or alias>; BLENDER_REMOTE_DIR (relative to the remote home, default mascot); BLENDER_REMOTE_BIN. */
export function remoteConfig(env: NodeJS.ProcessEnv = process.env): Remote | null {
  const host = env.BLENDER_REMOTE?.trim();
  if (!host || env.USE_PC === 'off') return null; // Studio Settings > "Use the PC render box" off: render on this Mac
  return {host, dir: env.BLENDER_REMOTE_DIR?.trim() || 'mascot', bin: env.BLENDER_REMOTE_BIN?.trim() || 'C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe'};
}

const SSH = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'ServerAliveInterval=30'];
const ssh = (r: Remote, cmd: string, input?: Buffer) => spawnSync('ssh', [...SSH, r.host, cmd], {input, maxBuffer: 1 << 26, timeout: 4 * 3600_000});
export const reachable = (r: Remote) => ssh(r, 'echo ok').stdout?.toString().trim() === 'ok';

/** Pure: files whose size/mtime differ from what was sent last time (`prev`), so only new assets cross the network. */
export function changedFiles(now: Record<string, string>, prev: Record<string, string>): string[] {
  return Object.keys(now).filter(f => now[f] !== prev[f]).sort();
}
function listFiles(rel: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => { for (const e of fs.readdirSync(path.join(ROOT, d), {withFileTypes: true})) {
    const p = `${d}/${e.name}`;
    if (e.isDirectory()) { if (e.name !== '__pycache__') walk(p); } else { const s = fs.statSync(path.join(ROOT, p)); out[p] = `${s.size}:${Math.round(s.mtimeMs)}`; }
  } };
  walk(rel);
  return out;
}

/** Send scripts/blender (build.py, assets.json, the downloaded CC0 cache) incrementally; the sent list lives in data/remote-sync-<host>.json. */
export function syncScripts(r: Remote, log: (m: string) => void = console.log): void {
  const stamp = path.join(ROOT, `data/remote-sync-${r.host.replace(/[^\w.-]/g, '_')}.json`);
  const prev = fs.existsSync(stamp) ? JSON.parse(fs.readFileSync(stamp, 'utf8')) as Record<string, string> : {};
  const now = listFiles('scripts/blender'), files = changedFiles(now, prev);
  if (!files.length) return;
  log(`remote: sending ${files.length} file(s) of scripts/blender to ${r.host}`);
  const tar = spawnSync('tar', ['-czf', '-', '-C', ROOT, ...files], {maxBuffer: 2 ** 31});
  if (tar.status !== 0) throw new Error(`tar failed: ${String(tar.stderr).slice(0, 200)}`);
  // cmd.exe (Windows OpenSSH default shell): mkdir errors when it exists, so silence it; bsdtar ships with Windows 10+
  const x = ssh(r, `mkdir ${r.dir} 2>nul & tar -xzf - -C ${r.dir}`, tar.stdout);
  if (x.status !== 0) throw new Error(`remote unpack failed: ${String(x.stderr).slice(0, 300)}`);
  fs.writeFileSync(stamp, JSON.stringify(now));
}

/** Pure: the remote command that renders one job (Windows paths; the Blender binary is quoted, it lives under Program Files). */
export function renderCommand(r: Remote, job: string, preview: boolean, extra: string[] = []): string {
  const w = (p: string) => p.replace(/\//g, '\\');
  return `"${r.bin}" -b -P ${w(`${r.dir}/scripts/blender/build.py`)} -- ${w(`${r.dir}/jobs/${job}/spec.json`)} ${w(`${r.dir}/jobs/${job}/out.mp4`)}${preview ? ' --preview' : ''}${extra.length ? ` ${extra.join(' ')}` : ''}`;
}
/** Pure: the build.py options a caller may pass through (chunked renders); anything else is refused, it reaches a remote shell. */
export function chunkArgs(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--no-encode') out.push('--no-encode');
    else if (argv[i] === '--frames' && /^\d+-\d+$/.test(argv[i + 1] ?? '')) out.push('--frames', argv[++i]);
    else throw new Error(`unsupported option for a remote render: ${argv[i]}`);
  }
  return out;
}

/** Render `specFile` on the remote host into `out` (same contract as the local renderSpec; frames stay remote, so a re-run resumes). */
export function renderRemote(r: Remote, specFile: string, out: string, o: {preview?: boolean; args?: string[]; log?: (m: string) => void} = {}): void {
  const log = o.log ?? console.log;
  syncScripts(r, log);
  const job = crypto.createHash('sha1').update(path.resolve(out)).digest('hex').slice(0, 12); // stable per output: resumes the same frames dir
  const mk = ssh(r, `mkdir ${r.dir}\\jobs\\${job} 2>nul & echo ok`);
  if (mk.status !== 0) throw new Error(`remote mkdir failed: ${String(mk.stderr).slice(0, 200)}`);
  const up = spawnSync('scp', [...SSH, '-q', specFile, `${r.host}:${r.dir}/jobs/${job}/spec.json`]);
  if (up.status !== 0) throw new Error(`scp spec failed: ${String(up.stderr).slice(0, 200)}`);
  log(`remote: rendering on ${r.host} (job ${job})`);
  const t0 = Date.now(), run = ssh(r, renderCommand(r, job, !!o.preview, o.args ?? []));
  if (run.status !== 0) throw new Error(`remote Blender failed (${run.status}): ${String(run.stderr || run.stdout).slice(-600)}`);
  if (o.args?.includes('--no-encode')) { log(`remote: chunk done in ${Math.round((Date.now() - t0) / 1000)} s (frames stay on ${r.host})`); return; }
  const down = spawnSync('scp', [...SSH, '-q', `${r.host}:${r.dir}/jobs/${job}/out.mp4`, out]);
  if (down.status !== 0 || !fs.existsSync(out)) throw new Error(`scp result failed: ${String(down.stderr).slice(0, 200)}`);
  log(`remote: done in ${Math.round((Date.now() - t0) / 1000)} s`);
}
