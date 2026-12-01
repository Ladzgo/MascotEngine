import React, {useCallback, useEffect, useRef, useState} from 'react';
import {api, type ChannelRow, type JobState, type QueueItem} from './api';
import {hashFor, type Route} from './router';
import {Plus, Search} from './icons';
import {Rail} from './Rail';
import {t} from './i18n';

// ---- jobs ----
export type Draft = {id: string; topic: string; done: number; total: number};
export type Jobs = {drafting: Draft | null; running: JobState | null; queue: QueueItem[]; hasQueue: boolean; finished: {episode: string; status: string} | null; clear: () => void};
const normQueue = (q: unknown): QueueItem[] => {
  const o = q as {queue?: unknown[]; jobs?: unknown[]} | null;
  const a = Array.isArray(q) ? q : o?.queue ?? o?.jobs ?? [];
  return (a as Record<string, unknown>[]).map(j => ({id: String(j.jobId ?? j.id ?? ''), episode: j.episode as string | undefined, status: j.status as string | undefined})).filter(j => j.id && j.status !== 'running');
};

export function useJobs(): Jobs {
  const [id, setId] = useState<string | null>(null);
  const [job, setJob] = useState<JobState | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [hasQueue, setHasQueue] = useState(false), [drafting, setDrafting] = useState<Draft | null>(null);
  const [finished, setFinished] = useState<Jobs['finished']>(null);
  const prev = useRef<JobState | null>(null);
  useEffect(() => {
    let on = true, queueOk = true;
    const tick = async () => {
      if (document.hidden) return;
      api.running().then(x => { if (on) { setId(x.running); setDrafting(x.drafting?.[0] ?? null); } }).catch(() => {});
      if (queueOk) { const q = await api.queue(); if (!on) return; if (q === null) { queueOk = false; setHasQueue(false); } else { setHasQueue(true); setQueue(normQueue(q)); } }
    };
    void tick(); const t = setInterval(tick, 2500);
    return () => { on = false; clearInterval(t); };
  }, []);
  useEffect(() => {
    if (!id) { setJob(null); return; }
    const src = new EventSource(`/api/jobs/${id}/events`);
    src.onmessage = m => setJob(JSON.parse(m.data));
    src.onerror = () => src.close();
    return () => src.close();
  }, [id]);
  useEffect(() => {
    const was = prev.current; prev.current = job;
    if (was?.status === 'running' && job && job.status !== 'running') {
      setFinished({episode: job.episode, status: job.status});
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification(job.status === 'done' ? 'Render finished' : `Run ${job.status}`, {body: job.episode});
    }
  }, [job]);
  useEffect(() => { const f = () => setFinished(null); window.addEventListener('focus', f); return () => window.removeEventListener('focus', f); }, []);
  const running = job?.status === 'running' ? job : id && !job ? ({id, episode: '', status: 'running', current: null, done: [], stages: [], progress: 0, log: []} as JobState) : null;
  return {drafting, running, queue, hasQueue, finished, clear: useCallback(() => setFinished(null), [])};
}

function JobsChip({jobs}: {jobs: Jobs}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const {running, queue, hasQueue, finished, drafting} = jobs;
  const close = useCallback(() => setOpen(false), []);
  useModalLite(pop, open, close, ref);
  const pct = running ? Math.round((running.overall ?? running.progress) * 100) : 0; // whole job, not the current stage (no 80 % -> 0 % jump)
  const step = running?.current ? `${running.current} ${running.done.length + 1}/${running.stages.length}` : '';
  const label = running ? `${step || 'Running'} · ${pct}%` : drafting ? `Writing script${drafting.total ? ` ${Math.min(drafting.done + 1, drafting.total)}/${drafting.total}` : ''}` : queue.length ? `${queue.length} queued` : finished ? (finished.status === 'done' ? 'Finished' : 'Failed') : 'Idle';
  return (
    <div className="jobs" ref={ref}>
      <button type="button" className={`chip jobs-chip ${running || drafting ? 'busy' : finished?.status === 'error' ? 'bad' : ''}`} aria-expanded={open} aria-haspopup="true" onClick={() => { setOpen(o => !o); jobs.clear(); }}>
        <span className="dot" aria-hidden="true" />Jobs <b className="num">{label}</b>{running && queue.length > 0 && <span className="num"> +{queue.length}</span>}
      </button>
      {open && (
        <div className="jobs-pop" ref={pop} role="group" aria-label="Jobs">
          {running ? (
            <div className="job"><b>{running.episode ? <a className="link" href={hashFor({page: 'ep', ep: running.episode})}>{running.episode}</a> : 'Run in progress'}</b>
              <span className="small muted">{running.current ? `Stage ${step}: ${Math.round(running.progress * 100)}%` : 'Starting…'} · {pct}% overall</span>
              <progress max={100} value={pct} aria-label="Progress" />
              <button className="btn sm" onClick={() => api.cancel(running.id)}>Cancel run</button></div>
          ) : drafting ? <div className="job"><b><a className="link" href={hashFor({page: 'new', ep: drafting.id})}>{drafting.topic}</a></b><span className="small muted">Writing the script{drafting.total ? ` · part ${Math.min(drafting.done + 1, drafting.total)} of ${drafting.total}` : ''}</span></div>
          : <p className="small muted">{finished ? `${finished.episode} ${finished.status === 'done' ? 'finished.' : `ended: ${finished.status}.`}` : 'Nothing running.'}</p>}
          {queue.length > 0 && <ul className="jobq">{queue.map(j => <li key={j.id}><span>{j.episode ?? j.id}</span><span className="muted small">{j.status ?? 'queued'}</span></li>)}</ul>}
          <div className="row">
            {hasQueue && <a className="btn sm" href="#/queue">Open queue</a>}
            {'Notification' in window && Notification.permission === 'default' && <button className="btn sm ghost" onClick={() => void Notification.requestPermission().then(() => setOpen(o => o))}>Notify me when done</button>}
          </div>
        </div>
      )}
    </div>
  );
}
/** Popover variant: Esc and outside click close; focus returns to the trigger. No trap. */
function useModalLite(pop: React.RefObject<HTMLElement | null>, open: boolean, close: () => void, wrap: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); wrap.current?.querySelector<HTMLElement>('button')?.focus(); } };
    const down = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) close(); };
    document.addEventListener('keydown', key); document.addEventListener('mousedown', down);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', down); };
  }, [open, close, wrap, pop]);
}

/** PC render box (BLENDER_REMOTE): online / rendering with frame count and speed / offline; hidden when not set up. */
type Box = {configured: boolean; host?: string; online?: boolean; busy?: boolean; frames?: number; perMin?: number};
function RenderBoxChip() {
  const [b, setB] = useState<Box | null>(null);
  useEffect(() => {
    let on = true;
    const tick = () => { if (!document.hidden) fetch('/api/renderbox').then(r => r.json()).then(x => { if (on) setB(x); }).catch(() => {}); };
    tick(); const i = setInterval(tick, 5000); return () => { on = false; clearInterval(i); };
  }, []);
  if (!b?.configured) return null;
  const state = !b.online ? 'off' : b.busy ? 'run' : 'idle';
  const text = state === 'off' ? 'offline' : state === 'run' ? `${b.frames ?? 0} fr${b.perMin ? ` · ${b.perMin}/min` : ''}` : 'idle';
  return <span className={`chip box-chip ${state}`} role="status" title={`Render PC (${b.host}): ${state === 'off' ? 'not reachable, Blender runs on this Mac' : state === 'run' ? 'Blender is rendering' : 'ready'}`}><span className="dot" aria-hidden="true" />PC <b className="num">{text}</b></span>;
}

// ---- top bar: deck nav (places, timecode, channel), search, new video, jobs ----
export function TopBar({route, chans, jobs, onPalette}: {route: Route; chans: ChannelRow[]; jobs: Jobs; onPalette: () => void}) {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <header className={`top${jobs.running || jobs.drafting ? ' busy' : ''}`}>
      <Rail route={route} chans={chans} rec={!!(jobs.running || jobs.drafting)} />
      <button type="button" className="pal-btn" onClick={onPalette} aria-keyshortcuts="Control+K Meta+K" aria-label="Search and commands">
        <Search size={14} /><kbd>{mac ? '⌘' : 'Ctrl'} K</kbd>
      </button>
      <a className="btn primary sm new-btn" href={hashFor({page: 'new', ch: route.ch})}><Plus size={14} />{t('New video')}</a>
      <RenderBoxChip />
      <JobsChip jobs={jobs} />
    </header>
  );
}
