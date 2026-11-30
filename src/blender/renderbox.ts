// Render box status for the Studio top bar: is the PC (BLENDER_REMOTE) online, is Blender running there, how far is the newest job.
// One SSH call runs a small PowerShell script (EncodedCommand, so no cmd.exe quoting); results are cached a few seconds.
import {execFile} from 'node:child_process';
import {remoteConfig} from './remote.js';

export type RenderBox = {configured: boolean; host?: string; online?: boolean; busy?: boolean; job?: string; frames?: number; perMin?: number; at: number};

const PS = (dir: string) => `$b = Get-Process blender -ErrorAction SilentlyContinue
$j = Get-ChildItem "$HOME\\${dir}\\jobs" -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$f = 0; if ($j) { $f = @(Get-ChildItem (Join-Path $j.FullName 'out.mp4.frames') -Filter *.jpg -ErrorAction SilentlyContinue).Count }
@{busy = [bool]$b; job = $(if ($j) { $j.Name } else { '' }); frames = $f} | ConvertTo-Json -Compress`;
/** Pure: PowerShell -EncodedCommand wants base64 of UTF-16LE. */
export const encodePs = (script: string) => Buffer.from(script, 'utf16le').toString('base64');
/** Pure: frames per minute between two samples of the same job (null when not comparable). */
export function rate(prev: RenderBox | undefined, now: {job?: string; frames?: number; at: number}): number | undefined {
  if (!prev?.job || prev.job !== now.job || prev.frames === undefined || now.frames === undefined || now.at <= prev.at || now.frames < prev.frames) return undefined;
  return Math.round((now.frames - prev.frames) / ((now.at - prev.at) / 60000));
}

let last: RenderBox | undefined, pending: Promise<RenderBox> | undefined;
export function renderBoxStatus(env: NodeJS.ProcessEnv = process.env): Promise<RenderBox> {
  const r = remoteConfig(env);
  if (!r) return Promise.resolve({configured: false, at: Date.now()});
  if (last && Date.now() - last.at < 4000) return Promise.resolve(last);
  return pending ??= new Promise<RenderBox>(done => {
    execFile('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=4', r.host, `powershell -NoProfile -EncodedCommand ${encodePs(PS(r.dir))}`], {timeout: 9000}, (err, stdout) => {
      const at = Date.now();
      let s: RenderBox = {configured: true, host: r.host, online: false, at};
      if (!err) {
        try { const j = JSON.parse(String(stdout).trim()) as {busy: boolean; job: string; frames: number}; s = {configured: true, host: r.host, online: true, busy: j.busy, job: j.job || undefined, frames: j.frames, at}; }
        catch { s = {configured: true, host: r.host, online: true, at}; }
        // keep the last measured speed while the same job runs, so the chip does not flicker between samples
        const perMin = rate(last, s); s.perMin = perMin ?? (last?.job === s.job && s.busy ? last?.perMin : undefined);
      }
      last = s; pending = undefined; done(s);
    });
  });
}
