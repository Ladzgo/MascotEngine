import React, {useEffect, useState} from 'react';
import {api, type AnalyticsSummary} from './api';
import {Alert} from './icons';
import {t as tr} from './i18n';
import {Loading} from './Loading';
import {call} from './api';

type QRow = {id: string; at: string; channel: string; track: string; total: number; scores: Record<string, number | null>; flag: {median: number} | null};
/** Quality ledger over time (docs/ENGINE.md): every final's score card, newest last; 'only forward' made visible. */
function Quality() {
  const [rows, setRows] = useState<QRow[] | null>(null);
  useEffect(() => { call<QRow[]>('/api/quality').then(setRows).catch(() => setRows([])); }, []);
  if (!rows?.length) return null;
  const keys = [...new Set(rows.flatMap(r => Object.keys(r.scores)))];
  const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };
  const byCh = Object.entries(rows.reduce<Record<string, QRow[]>>((o, r) => ((o[r.channel] ??= []).push(r), o), {}));
  return (
    <section className="panel today-card" aria-label="Quality">
      <h2 className="display">{tr('Quality per final')}</h2>
      <p className="small muted">{byCh.map(([c, rs]) => `${c}: median ${Math.round(med(rs.map(r => r.total)))} over ${rs.length}`).join(' · ')}</p>
      <div role="img" aria-label="Total score per final over time" style={{display: 'flex', alignItems: 'flex-end', gap: 3, height: 70, margin: '8px 0'}}>{rows.map(r => <div key={r.id + r.at} title={`${r.id}: ${r.total}`} style={{flex: 1, maxWidth: 28, height: `${Math.max(4, r.total)}%`, background: r.flag ? '#d9482a' : 'var(--accent)', borderRadius: 3}} />)}</div>
      <table className="num"><thead><tr><th scope="col">Episode</th><th scope="col">Total</th>{keys.map(k => <th key={k} scope="col">{k}</th>)}</tr></thead>
        <tbody>{[...rows].reverse().map(r => <tr key={r.id + r.at}><th scope="row"><a href={`#/ep/${r.id}/render`}>{r.id}</a>{r.flag ? ' ⚠' : ''}</th><td><b>{r.total}</b></td>{keys.map(k => { const v = r.scores[k]; return <td key={k} style={v !== null && v !== undefined && v < 6 ? {color: '#d9482a'} : undefined}>{v === null || v === undefined ? '–' : Math.round(v * 10) / 10}</td>; })}</tr>)}</tbody></table>
    </section>
  );
}

/** What viewers do: retention by scene type and by hook kind, from YouTube Studio exports (npm run analytics). */
export function Analytics() {
  const [s, setS] = useState<AnalyticsSummary | null>(null), [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.analytics().then(setS).catch(e => setErr((e as Error).message)); }, []);
  const maxLoss = Math.max(1, ...(s?.byType.map(t => t.avgLossPer10s) ?? [1]));
  return (
    <div className="page">
      <div className="page-head"><div><h1 className="display" tabIndex={-1}>{tr('Analytics')}</h1><p className="muted">{tr('Which scene types keep viewers, and which hooks hold them. Needs YouTube Studio exports.')}</p></div></div>
      {err && <div className="alert" role="alert"><Alert size={18} /><span>{err}</span></div>}
      <Quality />
      {!s ? <Loading /> : s.withCurve === 0 ? (
        <section className="panel empty-box" aria-label={tr('How to import')}>
          <h2 className="display">{tr('No retention data yet')}</h2>
          <p>{tr('After a video has been public for a few days, export its numbers from YouTube Studio and import them here.')}</p>
          <ol>
            <li>{tr('YouTube Studio, then Analytics, then the video, then Engagement. Open the Audience retention chart and choose Export current view, CSV.')}</li>
            <li>{tr('In a terminal:')} <code>npm run analytics -- import retention.csv --id &lt;episode-id&gt;</code></li>
            <li>{tr('Reload this page. With 3 or more videos the director starts nudging pacing by what held viewers (a gentle 0.9 to 1.1 weight).')}</li>
          </ol>
          <p className="small muted">{s.videos ? `${s.videos} ${tr(s.videos === 1 ? 'video is' : 'videos are')} ${tr('imported without a retention curve or without a matching episode.')}` : tr('Nothing imported yet.')}</p>
        </section>
      ) : (
        <>
          <p className="small muted" role="status">{s.withCurve} {tr(s.withCurve === 1 ? 'video' : 'videos')} {tr('with a retention curve.')} {s.note}</p>
          <section className="panel today-card" aria-label={tr('Loss by scene type')}>
            <h2 className="display">{tr('Audience lost per 10 seconds, by scene type')}</h2>
            <table className="num"><thead><tr><th scope="col">{tr('Scene type')}</th><th scope="col">{tr('Scenes')}</th><th scope="col">{tr('Lost per 10 s')}</th><th scope="col"><span className="sr">{tr('Bar')}</span></th></tr></thead>
              <tbody>{s.byType.map(t => (
                <tr key={t.type}><th scope="row">{t.type.replace(/_/g, ' ')}{t.type === s.best ? ` (${tr('best')})` : t.type === s.worst ? ` (${tr('worst')})` : ''}</th><td>{t.scenes}</td><td>{t.avgLossPer10s}%</td>
                  <td><div role="img" aria-label={`${t.avgLossPer10s} percent`} style={{height: 10, width: `${Math.max(2, (t.avgLossPer10s / maxLoss) * 100)}%`, minWidth: 4, background: 'var(--accent)', borderRadius: 3}} /></td></tr>))}</tbody></table>
          </section>
          <section className="panel today-card" aria-label={tr('Hooks')}>
            <h2 className="display">{tr('Hooks')}</h2>
            <table className="num"><thead><tr><th scope="col">{tr('Episode')}</th><th scope="col">{tr('Hook')}</th><th scope="col">{tr('Still watching after the hook')}</th></tr></thead>
              <tbody>{s.hooks.map(h => <tr key={h.episode}><th scope="row">{h.episode}</th><td>{h.kind.replace(/_/g, ' ')}</td><td>{h.retentionAfterHook}%</td></tr>)}</tbody></table>
          </section>
        </>
      )}
    </div>
  );
}
