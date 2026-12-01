import React, {useEffect, useState} from 'react';
import {call} from './api';
import {t} from './i18n';
import './ws.css';

// Asset browser (ROADMAP B2.6): every free asset the engine can use (3D kit, music, SFX, icons, loops), searchable, licence on every card.
type Row = {id: string; kind: string; name: string; tags: string[]; license: string; by: string; file?: string; page?: string; cached?: boolean};

export function Assets() {
  const [q, setQ] = useState(''), [kind, setKind] = useState(''), [r, setR] = useState<{total: number; kinds: string[]; rows: Row[]} | null>(null), [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => { call<{total: number; kinds: string[]; rows: Row[]}>(`/api/assets?q=${encodeURIComponent(q)}&kind=${encodeURIComponent(kind)}`).then(setR).catch(e => setErr((e as Error).message)); }, 200);
    return () => clearTimeout(t);
  }, [q, kind]);
  const src = (f: string) => `/api/assetfile/${f.split('/').map(encodeURIComponent).join('/')}`;
  const preview = (a: Row) => {
    if (!a.file) return <div className="as-ph">{a.kind}{a.cached === false ? ' · not downloaded' : ''}</div>;
    if (a.kind === 'image' || a.file.endsWith('.png')) return <img src={src(a.file)} alt="" loading="lazy" />;
    if (a.kind === 'audio' || a.kind === 'music') return <audio controls preload="none" src={src(a.file)} />;
    if (a.kind === 'video') return <video src={src(a.file)} muted loop playsInline preload="none" onMouseEnter={e => void e.currentTarget.play()} onMouseLeave={e => e.currentTarget.pause()} />;
    return <div className="as-ph">{a.kind}</div>;
  };
  return (
    <div className="page">
      <div className="page-head"><div><h1 className="display" tabIndex={-1}>{t('Assets')}</h1><p className="muted">Every free asset the engine can use, with its licence. 3D models are the Blender kit (worlds pick from it).</p></div></div>
      <div className="row as-bar">
        <input className="input" type="search" placeholder="Search: helicopter, coin, whoosh, money…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search assets" />
        <select className="input" value={kind} onChange={e => setKind(e.target.value)} aria-label="Kind"><option value="">{t('All kinds')}</option>{r?.kinds.map(k => <option key={k} value={k}>{k}</option>)}</select>
        {r && <span className="small muted">{r.total} found{r.total > r.rows.length ? `, showing ${r.rows.length}` : ''}</span>}
      </div>
      {err && <div className="alert" role="alert"><span>{err}</span></div>}
      <ul className="as-grid">
        {r?.rows.map(a => (
          <li key={a.id} className="as-card">
            <div className="as-prev">{preview(a)}</div>
            <b title={a.name}>{a.name}</b>
            <span className="small muted">{a.kind} · {a.license} · {a.by}</span>
            {a.page && <a className="small" href={a.page} target="_blank" rel="noreferrer">{t('source')}</a>}
          </li>
        ))}
      </ul>
    </div>
  );
}
