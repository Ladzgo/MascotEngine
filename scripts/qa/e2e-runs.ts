// Reliability harness: drives the Studio HTTP API exactly like the UI (New video -> Make video, then the episode's
// "Generate full video") over varied topics x formats and writes a report of how far each run got and why it stopped.
//   npm run e2e:runs                 real runs (drafts, voice, Blender, renders: hours) against a Studio on :4189
//   npm run e2e:runs -- --dry        CI: own Studio on :4188 with STUDIO_TEST_FAKE_JOBS (no LLM, no render), fake episodes removed after
//   --port N, --only <format>, --limit N
// Never point it at 4177 (the user's Studio). Report: data/e2e-report.json (--dry: data/e2e-report.dry.json).
import fs from 'node:fs';
import {spawn, type ChildProcess} from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
type Format = '3d' | 'commentary' | 'short' | 'wide';
export type Row = {topic: string; format: Format; id: string | null; stage: string; ok: boolean; error: string | null; kind: string | null; warnings: string[]; seconds: number; /** failing qa checks of the final ([] = qa passed, null = no qa.json) */ qa?: string[] | null; /** finished as a stock Short instead of the asked format */ routed?: boolean};

export const RUNS: {topic: string; format: Format}[] = [
  {topic: 'Why airplane windows are round', format: '3d'},
  {topic: 'How a mechanical watch keeps time', format: '3d'},
  {topic: 'How gold is mined', format: 'commentary'},
  {topic: 'How glassblowing works', format: 'commentary'},
  // 12-02 focus on commentary: striking single-subject footage
  {topic: 'How a car crusher flattens a car', format: 'commentary'},
  {topic: 'Chasing a tornado up close', format: 'commentary'},
  {topic: 'Why compound interest beats saving harder', format: 'short'},
  {topic: 'The first person to discover alcohol', format: 'short'},
  {topic: 'Why the Eiffel Tower grows in summer', format: 'short'},
  {topic: 'How inflation eats your savings', format: 'wide'},
];
// Workspace.tsx AUTO: what "Generate full video" queues (the server adds blender/clips + qa by format)
const FULL = ['voice', 'direct', 'final', 'shorts'];

/** Every failure the report can show -> the self-heal that already ran or the plain message the user got. 'unknown' = add a heal. */
export const KINDS: [RegExp, string][] = [
  [/storyboard waits for your approval/i, 'storyboard: waits for the user (by design, Make video panel only)'],
  [/quota/i, 'llm-quota: plain message, retry later or another free provider'],
  [/needs a cloud LLM|Ollama|ECONNREFUSED/i, 'llm-setup: plain message with the fix'],
  [/visuals gate|clip missing|blank\/flat|frozen/i, 'visuals-gate: 3d re-renders the clips once, stock/commentary names the beats'],
  [/lint gate|3D plan/i, 'plan-lint: replanned once'],
  [/remote|scp|PC render/i, 'remote-render: re-rendered on the Mac'],
  [/one-sentence|single takeaway/i, 'one-sentence: auto-rewrite before the voice, final only warns'],
  [/voice|tts|kokoro|qwen|chatterbox/i, 'voice: fell back to the auto engine'],
  [/no CC BY source|footage/i, 'footage: rerouted to a stock Short'],
  [/Interrupted: the Studio restarted/i, 'restart: press Retry'],
  [/Draft failed|outline|no usable draft|script3d:|validation/i, 'draft-llm: written once more, then the error'],
  [/timed out/i,'harness timeout: run took longer than the limit'],
];
export const kindOf = (err: string | null) => err ? KINDS.find(([re]) => re.test(err))?.[1] ?? 'unknown' : null;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function runOne(base: string, r: {topic: string; format: Format}, o: {channel?: string; poll?: number; limitMs?: number} = {}): Promise<Row> {
  const t0 = Date.now(), poll = o.poll ?? 3000, limit = o.limitMs ?? 3 * 3600_000;
  const row: Row = {topic: r.topic, format: r.format, id: null, stage: 'script', ok: false, error: null, kind: null, warnings: [], seconds: 0};
  const api = async <T>(p: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(`${base}${p}`, {...init, headers: {'Content-Type': 'application/json'}});
    const j = await res.json().catch(() => ({})) as T & {error?: string};
    if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status} on ${p}`);
    return j;
  };
  const late = () => Date.now() - t0 > limit;
  const waitJob = async (jobId: string) => {
    for (;;) {
      const j = await api<{status: string; current: string | null; error?: string; warnings?: string[]}>(`/api/jobs/${jobId}`);
      if (j.current) row.stage = j.current;
      if (j.status === 'done' || j.status === 'error' || j.status === 'cancelled') { row.warnings.push(...(j.warnings ?? [])); return j; }
      if (late()) return {status: 'error', error: 'harness timed out', current: row.stage};
      await sleep(poll);
    }
  };
  try {
    // NewVideo.tsx make(): api.makeVideo(topic, angle, channel, stopAtPreview = true, fmt, engine, model)
    const {id} = await api<{id: string}>('/api/make', {method: 'POST', body: JSON.stringify({topic: r.topic, angle: '', channel: o.channel ?? 'default', stopAtPreview: true, format: r.format, engine: 'auto', model: ''})});
    row.id = id;
    let d: {state: string; error?: string; warning?: string; jobId?: string};
    for (;;) { d = await api(`/api/drafts/${id}`); if (d.state !== 'running') break; if (late()) throw new Error('harness timed out writing the script'); await sleep(poll); }
    if (d.warning) row.warnings.push(d.warning);
    if (d.state === 'error') throw new Error(d.error ?? 'draft failed');
    if (d.jobId) { const j = await waitJob(d.jobId); if (j.status !== 'done') throw new Error(j.error ?? `preview ${j.status}`); } // the preview the Making page shows
    // Workspace "Generate full video"
    const {jobId} = await api<{jobId: string}>(`/api/episodes/${id}/generate`, {method: 'POST', body: JSON.stringify({stages: FULL, engine: 'auto'})});
    const j = await waitJob(jobId);
    if (j.status !== 'done') throw new Error(j.error ?? `run ${j.status}`);
    row.ok = true; row.stage = 'done';
    // finished is not good: every final runs qa (soft stage), its failing checks go into the report
    try { const q = JSON.parse(fs.readFileSync(`${ROOT}episodes/${id}/build/qa.json`, 'utf8')) as {checks: {name: string; ok: boolean}[]}; row.qa = q.checks.filter(c => !c.ok).map(c => c.name); } catch { row.qa = null; }
  } catch (e) { row.error = (e as Error).message; row.kind = kindOf(row.error); }
  row.seconds = Math.round((Date.now() - t0) / 1000);
  return row;
}

async function up(base: string) { try { return (await fetch(`${base}/api/readiness`)).ok; } catch { return false; } }

export async function main(argv = process.argv.slice(2)): Promise<Row[]> {
  const flag = (k: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
  // real runs take hours on their own port: on 4188 a running real run made every `npm test` --dry run time out (12-02)
  // not 4190: it is on the Fetch spec's blocked-port list (sieve), Node's fetch throws "bad port" and the harness saw no Studio (12-02)
  const dry = argv.includes('--dry'), port = Number(flag('port') ?? (dry ? 4188 : 4189));
  if (port === 4177) throw new Error('never run the harness against the user\'s Studio on 4177');
  // 127.0.0.1, not localhost: the Studio listens on IPv4 only and Node's fetch may try ::1 first ("did not start" while it was up, 12-02)
  const base = `http://127.0.0.1:${port}`, tmp = `${ROOT}data/e2e-${dry ? 'dry-' : ''}${process.pid}`;
  let child: ChildProcess | undefined;
  if (dry || !await up(base)) {
    // the harness Studio's own output goes to a log: "Studio did not start" with stdio ignored said nothing about why (12-02)
    const out = fs.openSync(`${tmp}.studio.log`, 'w');
    child = spawn(`${ROOT}node_modules/.bin/tsx`, [`${ROOT}studio/server.ts`], {cwd: ROOT, stdio: ['ignore', out, out], env: {...process.env, STUDIO_PORT: String(port), STUDIO_JOBS_FILE: `${tmp}.jobs.json`, STUDIO_DRAFTS_FILE: `${tmp}.drafts.json`, STUDIO_PID_FILE: `${tmp}.pids.json`,
      ...(dry ? {STUDIO_TEST: '1', STUDIO_TEST_FAKE_JOBS: '1', STUDIO_FAKE_STAGE_MS: '150'} : {})}});
    for (let i = 0; i < 200 && !await up(base); i++) await sleep(300); // 60 s: a cold vite start under load took > 30 s (12-02)
    if (!await up(base)) { child.kill(); throw new Error(`Studio did not start on ${port}: ${fs.readFileSync(`${tmp}.studio.log`, 'utf8').trim().split('\n').slice(-5).join(' | ').slice(0, 600)}`); }
  }
  const runs = RUNS.filter(r => !flag('only') || r.format === flag('only')).slice(0, Number(flag('limit') ?? RUNS.length));
  // dry: a topic with "fail" makes the fake draft fail, so the error path is covered too
  // per-run ids (zz-e2e <pid> ...): a killed run left s3-zz-e2e-why-airplane behind and the next dry run got 409 'already exists';
  // leftovers of runs that are gone are swept first
  const tag = `zz-e2e-${process.pid}`, alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  if (dry) for (const d of fs.readdirSync(`${ROOT}episodes`)) { const m = /zz-e2e-(\d+)/.exec(d); if (d.includes('zz-e2e') && (!m || !alive(Number(m[1])))) fs.rmSync(`${ROOT}episodes/${d}`, {recursive: true, force: true}); }
  const list = dry ? [...runs.map(r => ({...r, topic: `zz-e2e ${process.pid} ${r.topic}`})), {topic: `zz-e2e ${process.pid} fail case`, format: 'short' as Format}] : runs;
  const rows: Row[] = [];
  try {
    for (const r of list) { // one at a time: the Studio queue runs one Mac job anyway, and the report stays readable
      const row = await runOne(base, r, {poll: dry ? 200 : 3000, limitMs: dry ? 60_000 : undefined});
      // a commentary topic the Studio rerouted to a stock Short finished, but not as the asked format (12-02: "3/4" were all stock)
      row.routed = row.warnings.some(w => /made as a stock-footage Short|instead of (3D|Commentary)/i.test(w));
      rows.push(row); console.log(`${row.ok ? (row.routed ? 'OK* ' : 'OK  ') : 'FAIL'} ${row.format.padEnd(10)} ${row.topic} - ${row.routed ? 'ROUTED to stock, ' : ''}${row.ok ? `${row.seconds} s, qa ${row.qa === null || row.qa === undefined ? 'missing' : row.qa.length ? `fails: ${row.qa.join(', ')}` : 'passed'}` :`${row.stage}: ${row.error} [${row.kind}]`}`);
    }
  } finally {
    child?.kill();
    for (const f of ['jobs', 'drafts', 'pids']) fs.rmSync(`${tmp}.${f}.json`, {force: true});
    if (dry) await sleep(300).then(() => { for (const d of fs.readdirSync(`${ROOT}episodes`)) if (d.includes(tag)) fs.rmSync(`${ROOT}episodes/${d}`, {recursive: true, force: true}); });
  }
  const out = flag('report') ?? `${ROOT}data/e2e-report${dry ? '.dry' : ''}.json`;
  fs.writeFileSync(out, `${JSON.stringify({at: new Date().toISOString(), dry, ok: rows.filter(r => r.ok).length, total: rows.length, rows}, null, 2)}\n`);
  console.log(`${rows.filter(r => r.ok).length}/${rows.length} finished (${rows.filter(r => r.ok && !r.routed).length} in the asked format) -> ${out}`);
  return rows;
}

if (import.meta.url === `file://${process.argv[1]}`) main().then(rows => process.exit(rows.every(r => r.ok || /fail case/.test(r.topic)) ? 0 : 1), e => { console.error(e.message); process.exit(2); });
