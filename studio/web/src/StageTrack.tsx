import {t} from './i18n';
import React, {useEffect, useRef, useState} from 'react';
import type {JobState, Stage, Summary} from './api';
import {Alert, Check, Film, Mic, Phone, Reel, Wand, X} from './icons';

type Meta = {id: Stage; label: string; Icon: (p: {size?: number}) => React.ReactElement};
const META: Record<Stage, Meta> = {
  voice: {id: 'voice', label: 'Voice', Icon: Mic}, direct: {id: 'direct', label: 'Direct', Icon: Wand},
  blender: {id: 'blender', label: '3D', Icon: Reel}, clips: {id: 'clips', label: 'Clips', Icon: Reel},
  preview: {id: 'preview', label: 'Preview', Icon: Reel}, final: {id: 'final', label: 'Final', Icon: Film},
  qa: {id: 'qa', label: 'QA', Icon: Check}, shorts: {id: 'shorts', label: 'Shorts', Icon: Phone},
  check: {id: 'check', label: 'Check', Icon: Check}, fix: {id: 'fix', label: 'Rewrite', Icon: Wand}, make: {id: 'make', label: 'Make', Icon: Wand},
};
const DEFAULT: Stage[] = ['voice', 'direct', 'preview', 'final', 'shorts'];

export function StageTrack({summary, job, onCancel, onRetry}: {summary: Summary; job: JobState | null; onCancel: () => void; onRetry: (from: Stage) => void}) {
  const [open, setOpen] = useState(false), [now, setNow] = useState(Date.now()), t0 = useRef({key: '', at: Date.now()});
  const key = `${job?.id}:${job?.current}`;
  if (t0.current.key !== key) t0.current = {key, at: Date.now()};
  useEffect(() => { if (job?.status !== 'running') return; const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, [job?.status]);
  const el = (now - t0.current.at) / 1000, p0 = job?.progress ?? 0;
  const fmt = (x: number) => x < 90 ? `${Math.max(5, Math.round(x / 5) * 5)} s` : `${Math.round(x / 60)} min`;
  const eta = p0 > 0.05 && p0 < 1 ? ` · ${t('about')} ${fmt(el * (1 - p0) / p0)} ${t('left')}` : '';
  const running = job?.status === 'running';
  const failed = job?.status === 'error';
  const STAGES = (job?.stages.length ? job.stages : DEFAULT).map(s => META[s]).filter(Boolean); // the job's own stages: a 3D run shows its 3D step
  const overall = `${Math.round((job?.overall ?? 0) * 100)}%`, step = job?.current ? ` (${t('step')} ${job.done.length + 1}/${job.stages.length})` : '';
  const doneNow = (s: Stage) => (job && job.episode === summary.id && job.done.includes(s)) || (!running && s in summary.stages && !!summary.stages[s as keyof Summary['stages']]);
  const planned = (s: Stage) => !job || job.stages.includes(s);
  return (
    <footer className="track" aria-label="Pipeline status">
      <ol className="steps">
        {STAGES.map(({id, label, Icon}) => {
          const cur = running && job?.current === id;
          const err = failed && job?.current === id;
          const done = doneNow(id) && !cur;
          const state = err ? 'error' : cur ? 'running' : done ? 'done' : 'idle';
          return (
            <li key={id} className={`step ${state}`} data-skipped={running && !planned(id)}>
              <span className="ico">{state === 'done' ? <Check size={16} /> : state === 'error' ? <Alert size={16} /> : <Icon size={16} />}</span>
              <span className="lbl">{label}</span>
              <span className="state num">{state === 'running' ? `${Math.round((job?.progress ?? 0) * 100)}%` : state === 'done' ? 'done' : state === 'error' ? 'failed' : ''}</span>
              {state === 'running' && <svg className="ink" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><path d="M2 3 H98" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - (job?.progress ?? 0.05)} /></svg>}
            </li>
          );
        })}
      </ol>
      <div className="msg" role="status" aria-live="polite">
        {failed ? <span className="err-text">{job?.error}</span> : running ? <span><b className="num">{overall} {t('overall')}</b> · {t('Working on')} {job?.current}{step}… {fmt(el)} {t('so far')}{eta}. {job?.log.filter(l => !l.startsWith('render ')).slice(-1)[0] ?? ''}</span> : job?.status === 'queued' ? <span>{t('Waiting in the queue.')}</span> : job?.status === 'done' ? <span>{t('Finished. Everything is up to date.')}{job.warnings?.map(w => <span key={w} className="muted"> ⚠ {w}</span>)}</span> : job?.status === 'cancelled' ? <span>{t('Cancelled.')}</span> : <span className="muted">{t('Idle.')}</span>}
      </div>
      <div className="track-actions">
        {failed && job?.current && <button className="btn sm" onClick={() => onRetry(job.current!)}>{t('Try again')}: {job.current}</button>}
        {running && <button className="btn ghost sm" onClick={onCancel}><X size={15} />{t('Stop')}</button>}
        {job && <button className="btn ghost sm" onClick={() => setOpen(o => !o)} aria-expanded={open}>{open ? t('Hide log') : t('Log')}</button>}
      </div>
      {open && job && <pre className="log" tabIndex={0}>{job.log.join('\n') || 'No output yet.'}</pre>}
    </footer>
  );
}
