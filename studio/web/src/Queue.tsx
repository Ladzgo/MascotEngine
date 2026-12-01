import React, {useEffect, useRef, useState} from 'react';
import {askNotifications, dataApi, useQueueNotifications, type JobBrief} from './api-data';
import './data.css';
import {t} from './i18n';
import {Loading} from './Loading';
import {api} from './api';
import {hashFor} from './router';
import type {Draft} from './TopBar';

const label = (j: JobBrief) => j.stages.join(' > ');
const mins = (ms: number) => ms < 60_000 ? '<1 min' : `~${Math.round(ms / 60_000)} min`;
const extra = (j: JobBrief) => [j.waiting ? `waiting for ${j.waiting === 'RAM' ? 'free RAM' : `the ${j.waiting}`}` : j.lane && j.status === 'running' ? `on the ${j.lane === 'pc' ? 'PC' : 'Mac'}` : '', j.etaMs ? `${mins(j.etaMs)} left` : ''].filter(Boolean).join(' · ');
function Row({j, onCancel, onRetry, busy}: {j: JobBrief; onCancel?: () => void; onRetry?: () => void; busy?: boolean}) {
  return (
    <li className={`d-job ${j.status}`}>
      <div><a href={`#/ep/${j.episode}`}><b>{j.episode}</b></a> <span className="small muted">{label(j)} · {j.engine}{extra(j) ? ` · ${extra(j)}` : ''}</span>
        {j.status === 'running' && <div className="d-bar" role="progressbar" aria-label="Progress" aria-valuenow={Math.round((j.overall ?? j.progress) * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{width: `${Math.round((j.overall ?? j.progress) * 100)}%`}} /></div>}
        {j.error && <p className="small d-err">{j.error}</p>}
        {j.warnings?.map(w => <p key={w} className="small muted">⚠ {w}</p>)}
        {j.log?.length ? <details><summary className="small">{t('Log')}</summary><pre className="small" style={{whiteSpace: 'pre-wrap', maxHeight: 200, overflow: 'auto'}}>{j.log.join('\n')}</pre></details> : null}
      </div>
      <span className="small">{j.status === 'running' ? `Running ${j.current ?? ''}${j.step ? ` (step ${j.step}` : ''}${j.step && j.status === 'running' ? `, ${Math.round(j.progress * 100)}% · ${Math.round((j.overall ?? j.progress) * 100)}% overall)` : j.step ? ')' : ''}` : j.status === 'queued' ? `Waiting (#${j.position})` : j.status}</span>
      {onRetry && j.status === 'error' && <button className="btn sm" onClick={onRetry} disabled={busy}>{t('Retry')}</button>}
      {onCancel && <button className="btn sm" onClick={onCancel} disabled={busy}>{j.status === 'running' ? t('Cancel run') : t('Remove')}</button>}
    </li>
  );
}

export default function Queue() {
  const q = useQueueNotifications(), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [perm, setPerm] = useState('Notification' in window ? Notification.permission : 'denied');
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h1.current?.focus(); }, []);
  const cancel = async (id: string) => { setBusy(true); try { await dataApi.dequeue(id); setErr(null); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const retry = async (j: JobBrief) => { setBusy(true); try { await dataApi.enqueue(j.episode, j.stages, j.engine); setErr(null); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const [drafting, setDrafting] = useState<Draft[]>([]);
  useEffect(() => { // script drafts aren't render jobs: same source as the Jobs chip
    let on = true; const tick = () => api.running().then(x => { if (on) setDrafting(x.drafting ?? []); }).catch(() => {});
    void tick(); const iv = setInterval(tick, 2500); return () => { on = false; clearInterval(iv); };
  }, []);
  const empty = q && !q.running && !q.queued.length && !drafting.length;
  return (
    <div className="page data-page">
      <div className="page-head"><div><h1 ref={h1} tabIndex={-1} className="d-h1">{t('Queue')}</h1><p className="muted">{t('Runs wait here in order; with the PC render box a Blender step runs on the PC while the Mac does voice, render and QA.')}</p></div>
        {perm === 'default' && <button className="btn sm" onClick={() => askNotifications().then(() => setPerm(Notification.permission))}>{t('Notify me when runs finish')}</button>}</div>
      {err && <div className="alert" role="alert"><span>{err}</span></div>}
      {!q ? <Loading /> : <>
        {empty && <div className="d-empty panel"><p className="muted">{t('Nothing is running or waiting.')}</p><a className="btn primary" href="#/library">{t('Open library to generate')}</a></div>}
        {(q.running || drafting.length > 0) && <section><h2 className="label">{t('Running')}</h2><ul className="d-jobs">
          {drafting.map(d => <li key={d.id} className="d-job running"><div><b>{d.topic}</b> <span className="small muted">{t('Writing the script')}{d.total ? ` · ${t('part')} ${Math.min(d.done + 1, d.total)} of ${d.total}` : ''}</span></div><a className="btn sm" href={hashFor({page: 'new', ep: d.id})}>{t('Open')}</a></li>)}
          {(q.active ?? (q.running ? [q.running] : [])).map(j => <Row key={j.jobId} j={j} busy={busy} onCancel={() => cancel(j.jobId)} />)}</ul></section>}
        {q.queued.length > 0 && <section><h2 className="label">{t('Waiting')} ({q.queued.length})</h2><ul className="d-jobs">{q.queued.map(j => <Row key={j.jobId} j={j} busy={busy} onCancel={() => cancel(j.jobId)} />)}</ul></section>}
        {q.recent.length > 0 && <section><h2 className="label">{t('Recent')}</h2><ul className="d-jobs">{q.recent.map(j => <Row key={j.jobId} j={j} busy={busy} onRetry={() => retry(j)} />)}</ul></section>}
      </>}
    </div>
  );
}
