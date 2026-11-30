import React, {useState} from 'react';
import {call} from './api';
import {t} from './i18n';

// Hook lab (ROADMAP B2.4): 5 opening-line variants side by side, scored like the script gate; Use = replace line 1 (the voice is re-recorded on the next run).
type Hook = {line: string; frame: string; formula: string; score: number; problems: string[]};

export function HookLab({id, current, onUse}: {id: string; current: string; onUse: (line: string) => void}) {
  const [hooks, setHooks] = useState<Hook[] | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const run = async () => { setBusy(true); setErr(null); try { setHooks(await call<Hook[]>(`/api/episodes/${id}/hooks`, {method: 'POST', body: '{}'})); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  return (
    <section className="panel hooklab" aria-label="Hook lab">
      <div className="eng-head">
        <h2>{t('Hook lab')}</h2>
        <span className="muted">First line now: “{current}”</span>
        <span className="grow" />
        <button type="button" className="btn" onClick={() => void run()} disabled={busy}>{busy ? t('Writing…') : hooks ? t('More hooks') : t('Try 5 hooks')}</button>
      </div>
      {err && <p className="warn" role="alert">{err}</p>}
      {hooks && (
        <ol className="hl-list">
          {hooks.map(h => (
            <li key={h.line} className={h.line === current ? 'on' : ''}>
              <div className="hl-top"><span className="hl-f">{h.formula}</span><b className={h.score < 6 ? 'lo' : ''}>{h.score}/10</b></div>
              <p className="hl-line">{h.line}</p>
              {h.frame && <p className="small muted">First frame: {h.frame}</p>}
              {h.problems.length > 0 && <p className="small warn">{h.problems.join(' · ')}</p>}
              <button type="button" className="btn sm" disabled={h.line === current} onClick={() => onUse(h.line)}>{h.line === current ? t('In use') : t('Use this')}</button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
