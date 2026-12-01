import React, {useCallback, useEffect, useState} from 'react';
import {call} from './api';
import {t} from './i18n';

// Engine v2 (docs/ENGINE.md): each stage's gate + the storyboard approval grid. Read-only state; the run itself is the 'make' job.
type Gate = {ok: boolean; at: string; forced?: boolean; problems: string[]; warnings?: string[]};
type StageState = {name: string; run: boolean; gate: Gate | null; block: string | null; older?: string | null};
type Score = {total: number; scores: Record<string, number | null>; flag?: {median: number; drop: number} | null};
type Card = {beat: number; still: string | null; approved: boolean | null; note: string};

export function EnginePanel({id, busy, onMake}: {id: string; busy: boolean; onMake: () => void}) {
  const [st, setSt] = useState<StageState[] | null>(null);
  const [score, setScore] = useState<Score | null>(null);
  const [board, setBoard] = useState<Card[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [v, setV] = useState(0);
  const load = useCallback(() => {
    call<{stages: StageState[]; score: Score | null}>(`/api/episodes/${id}/engine`).then(r => { setSt(r.stages); setScore(r.score); }).catch(e => setErr(e.message));
    call<{beats: Card[]} | null>(`/api/episodes/${id}/storyboard`).then(r => { setBoard(r?.beats ?? null); setV(Date.now()); }).catch(() => setBoard(null));
  }, [id]);
  useEffect(() => { load(); }, [load, busy]); // busy flips when a run ends: refresh the gates
  const [rej, setRej] = useState<{beat: number; note: string} | null>(null);
  const review = async (beat: number | 'all', approved: boolean, note = '') => {
    setRej(null);
    if (!approved && !note.trim()) return;
    try { const b = await call<{beats: Card[]}>(`/api/episodes/${id}/storyboard`, {method: 'POST', body: JSON.stringify({beat, approved, note})}); setBoard(b.beats); setErr(null); load(); } catch (e) { setErr((e as Error).message); }
  };
  const label = (s: StageState) => !s.gate ? 'not run' : s.block ? 'blocked' : s.gate.forced ? 'forced' : 'ok';
  const open = board?.filter(c => c.approved !== true).length ?? 0;
  return (
    <section className="panel eng" aria-label="Engine gates">
      <div className="eng-head">
        <h2>{t('Engine')}</h2>
        <span className="grow" />
        <button type="button" className="btn primary" onClick={onMake} disabled={busy} title="Runs every stage; stops at the first failed gate">{busy ? t('Working…') : t('Make video')}</button>
      </div>
      {err && <p className="warn" role="alert">{err}</p>}
      {score && (
        <p className="eng-score" title="Quality ledger (docs/ENGINE.md): 0-10 per check, total = average x10">
          <b>Quality {score.total}</b>{score.flag ? <span className="warn"> · below channel median {score.flag.median}</span> : null}
          {Object.entries(score.scores).filter(([, v]) => v !== null).map(([k, v]) => <span key={k} className={(v as number) < 6 ? 'lo' : ''}>{k} {Math.round((v as number) * 10) / 10}</span>)}
        </p>
      )}
      <ol className="eng-stages">
        {st?.map(s => (
          <li key={s.name} className={`eng-st ${label(s).replace(' ', '-')}`} title={[s.block ?? s.gate?.problems.join('\n') ?? '', s.older ?? ''].filter(Boolean).join('\n')}>
            <b>{s.name}</b><span>{label(s)}{s.run && s.gate ? ' · will rerun' : ''}{s.older ? ' · older engine' : ''}</span>
          </li>
        ))}
      </ol>
      {st?.filter(s => s.gate && (s.block || s.gate.forced || s.gate.warnings?.length)).map(s => (
        <details key={s.name} className="eng-prob" open={!!s.block}>
          <summary>{s.name}: {s.block ?? (s.gate?.forced ? 'passed with --force' : `${s.gate?.warnings?.length} warning(s)`)}</summary>
          <ul>{s.gate?.problems.slice(0, 12).map((p, i) => <li key={i}>{p}</li>)}{s.gate?.warnings?.slice(0, 8).map((p, i) => <li key={`w${i}`} className="eng-w">{p}</li>)}</ul>
        </details>
      ))}
      {board && (
        <div className="eng-sb">
          <div className="eng-head">
            <h3>Storyboard {open ? `· ${open} to review` : '· all approved'}</h3>
            <span className="grow" />
            {open > 0 && <button type="button" className="btn ghost" onClick={() => void review('all', true)}>{t('Approve all')}</button>}
          </div>
          <div className="eng-grid">
            {board.map(c => (
              <figure key={c.beat} className={`eng-card ${c.approved === true ? 'ok' : c.approved === false ? 'no' : ''}`}>
                {c.still ? <img src={`/api/episodes/${id}/storyboard/${c.still.split('/').pop()}?v=${v}`} alt={`Beat ${c.beat}`} loading="lazy" /> : <div className="eng-none">no clip</div>}
                <figcaption>
                  <span>#{c.beat}</span>
                  <button type="button" aria-label={`Approve beat ${c.beat}`} aria-pressed={c.approved === true} onClick={() => void review(c.beat, true)}>✓</button>
                  <button type="button" aria-label={`Reject beat ${c.beat}`} aria-pressed={c.approved === false} onClick={() => setRej({beat: c.beat, note: c.note})}>✕</button>
                </figcaption>
                {rej?.beat === c.beat ? (
                  <form className="eng-rej" onSubmit={e => { e.preventDefault(); if (rej.note.trim()) void review(c.beat, false, rej.note); }}>
                    <input autoFocus value={rej.note} maxLength={500} placeholder="What is wrong?" aria-label={`What is wrong with beat ${c.beat}`} onChange={e => setRej({beat: c.beat, note: e.target.value})} onKeyDown={e => { if (e.key === 'Escape') setRej(null); }} />
                  </form>
                ) : c.note && <small>{c.note}</small>}
              </figure>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
