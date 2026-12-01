// Deck Studio: upload data -> customise -> generate -> edit slide by slide live -> present / PDF (docs/ROADMAP-V2.md B1).
import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {call} from './api';
import {t} from './i18n';
import {linkTo, setRoute} from './router';
import './deck.css';

type Chart = {type: 'bar' | 'line' | 'donut'; table: string; x: string; y?: string; agg: string; data?: {labels: string[]; values: number[]}};
type Side = {title: string; bullets: string[]};
export type Slide = {id?: string; layout: Layout; title: string; subtitle?: string; bullets?: string[]; stat?: {value: string; label: string}; chart?: Chart; left?: Side; right?: Side;
  steps?: {label: string; text: string}[]; quote?: {text: string; by: string}; notes?: string; problems?: string[]};
type Layout = 'title' | 'agenda' | 'bullets' | 'stat' | 'chart' | 'compare' | 'timeline' | 'quote' | 'summary';
type Theme = 'vhs' | 'paper' | 'bold' | 'mono';
// Brand kit (channel branding.colors + channels/<id>/logo.png) layered over the theme
type Brand = {id: string; name: string; colors?: {bg: string; ink: string; accent: string}};
const BrandCtx = createContext<Brand | null>(null);
type Brief = {topic: string; audience: string; goal: string; slides: number; tone: string; theme: Theme; brand?: string};
type DeckT = {id: string; title: string; brief: Brief; slides: Slide[]; updatedAt: number; sources?: {texts: string[]; tables: {name: string; columns: string[]; rows: number}[]}};
type Row = {id: string; title: string; slides: number; theme: Theme; updatedAt: number};

const LAYOUTS: Layout[] = ['title', 'agenda', 'bullets', 'stat', 'chart', 'compare', 'timeline', 'quote', 'summary'];
const THEMES: {id: Theme; name: string; note: string}[] = [
  {id: 'vhs', name: 'Night deck', note: 'near-black, serif titles, neon accent'},
  {id: 'paper', name: 'Editorial', note: 'warm paper, ink, red accent'},
  {id: 'bold', name: 'Keynote', note: 'deep indigo, heavy type, yellow'},
  {id: 'mono', name: 'Swiss', note: 'white, black grid, one red'},
];
const QUICK = ['Shorter', 'Punchier title', 'Show it as a chart', 'More concrete, use the data', 'Simpler words'];
const api = {
  list: () => call<Row[]>('/api/decks'),
  get: (id: string) => call<DeckT>(`/api/decks/${id}`),
  create: (brief: Brief, files: {name: string; text: string}[]) => call<DeckT>('/api/decks', {method: 'POST', body: JSON.stringify({brief, files})}),
  save: (d: DeckT) => call<DeckT>(`/api/decks/${d.id}`, {method: 'PUT', body: JSON.stringify({title: d.title, brief: d.brief, slides: d.slides})}),
  rewrite: (id: string, i: number, instruction: string) => call<DeckT>(`/api/decks/${id}/slides/${i}/rewrite`, {method: 'POST', body: JSON.stringify({instruction})}),
  remove: (id: string) => call<{ok: boolean}>(`/api/decks/${id}`, {method: 'DELETE'}),
};

// ---------- slide rendering ----------
/** Inline-editable text: commits on blur / Enter; read-only in thumbnails and presenting. */
function Ed({v, on, tag = 'span', className, ph}: {v: string; on?: (s: string) => void; tag?: 'span' | 'h1' | 'h2' | 'p' | 'li' | 'b'; className?: string; ph?: string}) {
  const T = tag as 'span';
  if (!on) return <T className={className}>{v}</T>;
  return <T className={`${className ?? ''} ed`} contentEditable suppressContentEditableWarning data-ph={ph} spellCheck
    onBlur={e => { const s = e.currentTarget.innerText.trim(); if (s !== v) on(s); }}
    onKeyDown={e => { if (e.key === 'Enter' && tag !== 'p') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') { e.currentTarget.innerText = v; e.currentTarget.blur(); } }}>{v}</T>;
}

const fmt = (n: number) => Math.abs(n) >= 1e9 ? `${+(n / 1e9).toFixed(1)}B` : Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e4 ? `${+(n / 1e3).toFixed(1)}k` : `${+n.toFixed(2)}`;
function ChartView({c}: {c: Chart}) {
  if (!c.data?.values.length) return <div className="dk-chart-empty">No chart data: {c.table}.{c.y ?? c.x}</div>;
  const {labels, values} = c.data, max = Math.max(...values, 0), min = Math.min(...values, 0), W = 1000, H = 520;
  if (c.type === 'donut') {
    const tot = values.reduce((a, b) => a + Math.max(b, 0), 0) || 1; let a0 = -Math.PI / 2;
    return <div className="dk-donut"><svg viewBox="-110 -110 220 220" role="img" aria-label={`${c.y ?? 'count'} by ${c.x}`}>
      {values.map((v, i) => { const a1 = a0 + Math.max(v, 0) / tot * Math.PI * 2, big = a1 - a0 > Math.PI ? 1 : 0, p = `M ${100 * Math.cos(a0)} ${100 * Math.sin(a0)} A 100 100 0 ${big} 1 ${100 * Math.cos(a1)} ${100 * Math.sin(a1)}`; a0 = a1; return <path key={i} d={p} className={`dk-seg s${i % 6}`} />; })}
    </svg><ul>{labels.map((l, i) => <li key={l}><i className={`s${i % 6}`} />{l}<b>{Math.round(values[i] / tot * 100)}%</b></li>)}</ul></div>;
  }
  const y = (v: number) => H - (v - min) / (max - min || 1) * H;
  if (c.type === 'line') {
    const x = (i: number) => labels.length > 1 ? i / (labels.length - 1) * W : W / 2, pts = values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    return <svg className="dk-line" viewBox={`-40 -40 ${W + 80} ${H + 110}`} role="img" aria-label={`${c.y} over ${c.x}`}>
      <polyline points={`0,${H} ${pts} ${W},${H}`} className="dk-area" /><polyline points={pts} className="dk-stroke" />
      {values.map((v, i) => <g key={i}><circle cx={x(i)} cy={y(v)} r={7} className="dk-dot" />{(i === values.length - 1 || values.length <= 8) && <text x={x(i)} y={y(v) - 20} className="dk-val">{fmt(v)}</text>}<text x={x(i)} y={H + 50} className="dk-lab">{labels[i]}</text></g>)}
    </svg>;
  }
  const bw = W / labels.length;
  return <svg className="dk-bars" viewBox={`0 -40 ${W} ${H + 110}`} role="img" aria-label={`${c.y ?? 'count'} by ${c.x}`}>
    {values.map((v, i) => <g key={i} className={i === 0 ? 'top' : ''}><rect x={i * bw + bw * 0.14} width={bw * 0.72} y={Math.min(y(v), y(0))} height={Math.max(2, Math.abs(y(v) - y(0)))} rx={4} /><text x={i * bw + bw / 2} y={Math.min(y(v), y(0)) - 14} className="dk-val">{fmt(v)}</text><text x={i * bw + bw / 2} y={H + 50} className="dk-lab">{labels[i].length > 14 ? `${labels[i].slice(0, 13)}…` : labels[i]}</text></g>)}
  </svg>;
}

const brandVars = (b: Brand | null): React.CSSProperties | undefined => b?.colors ? {'--bg-s': b.colors.bg, '--ink': b.colors.ink, '--acc': b.colors.accent, '--ink-2': `color-mix(in srgb, ${b.colors.ink} 68%, ${b.colors.bg})`, '--rule': `color-mix(in srgb, ${b.colors.ink} 18%, ${b.colors.bg})`, background: b.colors.bg} as React.CSSProperties : undefined;
export function SlideView({s, n, total, theme, edit}: {s: Slide; n: number; total: number; theme: Theme; edit?: (patch: Partial<Slide>) => void}) {
  const brand = useContext(BrandCtx);
  const e = edit, list = (k: 'bullets', xs: string[] = []) => <ul className="dk-bul">{xs.map((b, i) => <Ed key={i} tag="li" v={b} on={e && (v => e({[k]: v ? xs.map((x, j) => j === i ? v : x) : xs.filter((_, j) => j !== i)}))} />)}{e && <li className="dk-add"><button onClick={() => e({[k]: [...xs, 'New point']})}>+ point</button></li>}</ul>;
  const side = (k: 'left' | 'right') => { const sd = s[k] ?? {title: '', bullets: []}; return <div className={`dk-side ${k}`}><Ed tag="h2" v={sd.title} ph="Side title" on={e && (v => e({[k]: {...sd, title: v}}))} /><ul className="dk-bul">{sd.bullets.map((b, i) => <Ed key={i} tag="li" v={b} on={e && (v => e({[k]: {...sd, bullets: v ? sd.bullets.map((x, j) => j === i ? v : x) : sd.bullets.filter((_, j) => j !== i)}}))} />)}</ul></div>; };
  return (
    <div className="dk-frame"><div className={`dk-slide t-${theme} l-${s.layout}`} style={brandVars(brand)}>
      <div className="dk-grain" aria-hidden="true" />
      {brand && <img className="dk-logo" src={`/api/channels/${brand.id}/logo`} alt="" onError={ev => { ev.currentTarget.style.display = 'none'; }} />}
      {s.layout === 'title' ? <div className="dk-hero"><span className="dk-kicker">{String(n).padStart(2, '0')} / {String(total).padStart(2, '0')}</span><Ed tag="h1" v={s.title} on={e && (v => e({title: v}))} /><Ed tag="p" className="dk-sub" v={s.subtitle ?? ''} ph="Subtitle" on={e && (v => e({subtitle: v}))} /></div>
        : s.layout === 'quote' ? <figure className="dk-quote"><Ed tag="p" v={s.quote?.text ?? s.title} on={e && (v => e({quote: {text: v, by: s.quote?.by ?? ''}}))} /><figcaption>— <Ed v={s.quote?.by ?? ''} ph="Who said it" on={e && (v => e({quote: {text: s.quote?.text ?? '', by: v}}))} /></figcaption></figure>
        : <>
          <header className="dk-head"><span className="dk-kicker">{String(n).padStart(2, '0')}</span><Ed tag="h2" className="dk-title" v={s.title} on={e && (v => e({title: v}))} /></header>
          <div className="dk-body">
            {s.layout === 'stat' && <div className="dk-stat"><Ed tag="b" v={s.stat?.value ?? ''} ph="42%" on={e && (v => e({stat: {value: v, label: s.stat?.label ?? ''}}))} /><Ed tag="p" v={s.stat?.label ?? ''} ph="what it measures" on={e && (v => e({stat: {value: s.stat?.value ?? '', label: v}}))} /></div>}
            {s.layout === 'chart' && s.chart && <ChartView c={s.chart} />}
            {s.layout === 'compare' && <div className="dk-compare">{side('left')}<span className="dk-vs">vs</span>{side('right')}</div>}
            {s.layout === 'timeline' && <ol className="dk-steps">{(s.steps ?? []).map((st, i) => <li key={i}><Ed tag="b" v={st.label} on={e && (v => e({steps: s.steps!.map((x, j) => j === i ? {...x, label: v} : x)}))} /><Ed tag="p" v={st.text} on={e && (v => e({steps: s.steps!.map((x, j) => j === i ? {...x, text: v} : x)}))} /></li>)}</ol>}
            {(s.layout === 'bullets' || s.layout === 'agenda' || s.layout === 'summary' || (s.bullets?.length && !['compare', 'timeline'].includes(s.layout))) && list('bullets', s.bullets)}
          </div>
        </>}
      <footer className="dk-foot"><span>{n}</span></footer>
    </div></div>
  );
}

// ---------- new deck ----------
let madeErr: {id: string; msg: string} | null = null; // "Deck + video": the deck exists but the video failed; shown once in that deck's editor
function NewDeck({onMade}: {onMade: (d: DeckT) => void}) {
  const [b, setB] = useState<Brief>({topic: '', audience: '', goal: '', slides: 10, tone: 'confident, clear', theme: 'vhs'});
  const [files, setFiles] = useState<{name: string; text: string; b64?: string}[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [drag, setDrag] = useState(false), [alsoVideo, setAlsoVideo] = useState(false);
  const add = async (fl: FileList | null) => {
    if (!fl) return;
    const ok = [...fl].filter(f => /\.(csv|tsv|json|md|txt|xlsx|pdf)$/i.test(f.name) && f.size < 3e6);
    if (ok.length < fl.length) setErr('Only CSV, TSV, XLSX, PDF, JSON, Markdown and text files under 3 MB are read for now.');
    const b64 = async (f: File) => { const u = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
    const read = await Promise.all(ok.map(async f => (/\.(xlsx|pdf)$/i.test(f.name) ? {name: f.name, text: '', b64: await b64(f)} : {name: f.name, text: await f.text()})));
    setFiles(x => [...x.filter(y => !read.some(r => r.name === y.name)), ...read]);
  };
  const go = async () => {
    setBusy(true); setErr(null);
    let d: DeckT | null = null;
    try {
      d = await api.create({...b, audience: b.audience || 'general', goal: b.goal || 'inform'}, files);
      if (!alsoVideo) { onMade(d); return; }
      const r = await fetch(`/api/decks/${d.id}/video`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({format: 'short'})}), j = await r.json(); // docs -> video: same upload, narrated Short
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      location.hash = `#/ep/${j.episode}/script`; return;
    } catch (e) {
      if (d) { madeErr = {id: d.id, msg: `Deck made, video failed: ${(e as Error).message}`}; onMade(d); return; } // open the deck, not the form: a retry here made a duplicate deck
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <section className="dk-new panel">
      <h2 className="label">New deck</h2>
      <label className="dk-field wide"><span>What is it about?</span><input value={b.topic} maxLength={300} onChange={e => setB({...b, topic: e.target.value})} placeholder="Q3 sales review for the leadership team" /></label>
      <div className="dk-row">
        <label className="dk-field"><span>Audience</span><input value={b.audience} onChange={e => setB({...b, audience: e.target.value})} placeholder="executives, investors, class…" /></label>
        <label className="dk-field"><span>Goal</span><input value={b.goal} onChange={e => setB({...b, goal: e.target.value})} placeholder="get budget approved" /></label>
        <label className="dk-field sm"><span>Slides</span><input type="number" min={3} max={30} value={b.slides} onChange={e => setB({...b, slides: Math.max(3, Math.min(30, Number(e.target.value) || 10))})} /></label>
        <label className="dk-field"><span>Tone</span><input value={b.tone} onChange={e => setB({...b, tone: e.target.value})} /></label>
      </div>
      <div className="dk-themes" role="radiogroup" aria-label="Theme">
        {THEMES.map(th => <button key={th.id} role="radio" aria-checked={b.theme === th.id} className={`dk-theme ${b.theme === th.id ? 'on' : ''}`} onClick={() => setB({...b, theme: th.id})}>
          <div className="dk-mini"><SlideView s={{layout: 'stat', title: 'Revenue doubled', stat: {value: '2×', label: 'since launch'}}} n={3} total={9} theme={th.id} /></div><b>{th.name}</b><span className="small muted">{th.note}</span></button>)}
      </div>
      <label className={`dk-drop ${drag ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); void add(e.dataTransfer.files); }}>
        <input type="file" multiple accept=".csv,.tsv,.json,.md,.txt,.xlsx,.pdf" onChange={e => void add(e.target.files)} />
        <b>Drop your data here</b><span className="small muted">CSV / JSON tables become real charts; notes and text become the story. Numbers on the slides are checked against these files.</span>
        {files.length > 0 && <ul className="dk-files">{files.map(f => <li key={f.name}>{f.name}<button aria-label={`Remove ${f.name}`} onClick={e => { e.preventDefault(); setFiles(files.filter(x => x !== f)); }}>×</button></li>)}</ul>}
      </label>
      {err && <div className="alert" role="alert"><span>{err}</span></div>}
      <label className="small"><input type="checkbox" checked={alsoVideo} onChange={e => setAlsoVideo(e.target.checked)} /> Also make a narrated 9:16 video from it (opens the video editor)</label>
      <button className="btn primary" disabled={busy || !b.topic.trim()} onClick={go}>{busy ? (alsoVideo ? 'Writing the deck and the video…' : 'Writing the deck…') : alsoVideo ? 'Generate deck + video' : 'Generate deck'}</button>
    </section>
  );
}

// ---------- editor ----------
function Editor({id}: {id: string}) {
  const [d, setD] = useState<DeckT | null>(null), [cur, setCur] = useState(0), [err, setErr] = useState<string | null>(() => (madeErr?.id === id ? madeErr.msg : null)), [busy, setBusy] = useState(false), [ask, setAsk] = useState(''), [present, setPresent] = useState(false);
  useEffect(() => { madeErr = null; }, []);
  const [brands, setBrands] = useState<Brand[]>([]);
  useEffect(() => { call<{id: string; name: string; branding?: {colors?: Brand['colors']}}[]>('/api/channels').then(cs => setBrands(cs.map(c => ({id: c.id, name: c.name, colors: c.branding?.colors})))).catch(() => {}); }, []);
  const hist = useRef<DeckT[]>([]), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { api.get(id).then(setD).catch(e => setErr((e as Error).message)); }, [id]);
  const commit = useCallback((next: DeckT) => {
    setD(prev => { if (prev) hist.current = [...hist.current.slice(-30), prev]; return next; });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => api.save(next).then(saved => setD(x => x && x.updatedAt <= saved.updatedAt ? {...x, slides: x.slides.map((s, i) => ({...s, problems: saved.slides[i]?.problems}))} : x)).catch(e => setErr((e as Error).message)), 600);
  }, []);
  const patch = (i: number, p: Partial<Slide>) => d && commit({...d, slides: d.slides.map((s, k) => k === i ? {...s, ...p} : s)});
  const move = (i: number, by: number) => { if (!d) return; const j = i + by; if (j < 0 || j >= d.slides.length) return; const s = [...d.slides]; [s[i], s[j]] = [s[j], s[i]]; commit({...d, slides: s}); setCur(j); };
  // a pending debounced save must not land after these: it overwrote the undo, or the server-side rewrite, with the older edit
  const undo = () => { const prev = hist.current.pop(); if (prev) { clearTimeout(timer.current); setD(prev); void api.save(prev); } };
  const rewrite = async (instruction: string) => { if (!d) return; setBusy(true); setErr(null); try { clearTimeout(timer.current); await api.save(d); const next = await api.rewrite(d.id, cur, instruction); hist.current.push(d); setD(next); setAsk(''); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).isContentEditable || /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight' || (present && e.key === ' ')) { e.preventDefault(); setCur(c => Math.min((d?.slides.length ?? 1) - 1, c + 1)); }
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); setCur(c => Math.max(0, c - 1)); }
      if (e.key === 'Escape') setPresent(false);
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); undo(); }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  });
  if (err && !d) return <div className="alert" role="alert"><span>{err}</span></div>;
  if (!d) return <p className="muted">Loading deck…</p>;
  const s = d.slides[cur] ?? d.slides[0], th = d.brief.theme, total = d.slides.length, brand = brands.find(b => b.id === d.brief.brand) ?? null;
  if (present) return <BrandCtx.Provider value={brand}><div className="dk-present" onClick={() => setCur(c => Math.min(total - 1, c + 1))}><SlideView s={s} n={cur + 1} total={total} theme={th} /><span className="dk-hint">← → · Esc</span></div></BrandCtx.Provider>;
  return (
    <BrandCtx.Provider value={brand}>
    <div className="dk-editor">
      <div className="dk-bar">
        <a className="btn sm ghost" href={linkTo({page: 'decks', f: ''})}>← Decks</a>
        <Ed tag="h1" className="dk-name" v={d.title} on={v => commit({...d, title: v || d.title})} />
        <select className="input sm" value={th} aria-label="Theme" onChange={e => commit({...d, brief: {...d.brief, theme: e.target.value as Theme}})}>{THEMES.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select className="input sm" value={d.brief.brand ?? ''} aria-label="Brand kit" title="Channel brand kit: colours + logo (set them in Channels)" onChange={e => commit({...d, brief: {...d.brief, brand: e.target.value || undefined}})}><option value="">{t('No brand')}</option>{brands.map(b => <option key={b.id} value={b.id}>{b.name}{b.colors ? '' : ' (logo only)'}</option>)}</select>
        <button className="btn sm" onClick={undo} disabled={!hist.current.length} title="Undo (⌘Z)">Undo</button>
        <button className="btn sm" onClick={() => window.print()}>{t('Export PDF')}</button>
        <a className="btn sm" href={`/api/decks/${d.id}/pptx`} download>{t('Export PPTX')}</a>
        <button className="btn sm" disabled={busy} title="Narrated 9:16 explainer from these slides (numbers carried over); opens it in the editor" onClick={async () => { setBusy(true); try { clearTimeout(timer.current); await api.save(d); const r = await fetch(`/api/decks/${d.id}/video`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({format: 'short'})}), j = await r.json(); if (!r.ok) throw new Error(j.error ?? 'Failed'); location.hash = `#/ep/${j.episode}/script`; } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } }}>Make video</button>
        <button className="btn sm primary" onClick={() => { setPresent(true); void document.documentElement.requestFullscreen?.().catch(() => {}); }}>{t('Present')}</button>
      </div>
      {err && <div className="alert" role="alert"><span>{err}</span><button className="btn ghost sm" onClick={() => setErr(null)}>Dismiss</button></div>}
      <div className="dk-work">
        <ol className="dk-strip" aria-label="Slides">
          {d.slides.map((x, i) => <li key={x.id ?? i} className={i === cur ? 'on' : ''}><button onClick={() => setCur(i)} aria-label={`Slide ${i + 1}: ${x.title}`} aria-current={i === cur}>
            <span className="dk-no">{i + 1}{x.problems?.length ? <i className="dk-warn" title={x.problems.join('\n')}>!</i> : null}</span><div className="dk-thumb"><SlideView s={x} n={i + 1} total={total} theme={th} /></div></button></li>)}
          <li><button className="dk-addslide" onClick={() => { commit({...d, slides: [...d.slides.slice(0, cur + 1), {id: `n${Date.now().toString(36)}`, layout: 'bullets', title: 'New slide', bullets: ['First point']}, ...d.slides.slice(cur + 1)]}); setCur(cur + 1); }}>+ slide</button></li>
        </ol>
        <div className="dk-stage"><div className="dk-canvas"><SlideView s={s} n={cur + 1} total={total} theme={th} edit={p => patch(cur, p)} /></div>
          <label className="dk-notes"><span className="label">Speaker notes</span><textarea value={s.notes ?? ''} onChange={e => patch(cur, {notes: e.target.value})} rows={3} placeholder="What you say on this slide" /></label></div>
        <aside className="dk-side-panel">
          <label className="dk-field"><span>Layout</span><select className="input" value={s.layout} onChange={e => patch(cur, {layout: e.target.value as Layout})}>{LAYOUTS.map(l => <option key={l}>{l}</option>)}</select></label>
          {s.layout === 'chart' && s.chart && <label className="dk-field"><span>Chart type</span><select className="input" value={s.chart.type} onChange={e => patch(cur, {chart: {...s.chart!, type: e.target.value as Chart['type']}})}><option>bar</option><option>line</option><option>donut</option></select></label>}
          <div className="dk-ai"><span className="label">Fix with AI</span>
            <div className="dk-chips">{QUICK.map(q => <button key={q} className="chip" disabled={busy} onClick={() => rewrite(q)}>{q}</button>)}</div>
            <form onSubmit={e => { e.preventDefault(); if (ask.trim()) void rewrite(ask); }}><textarea className="input" rows={3} value={ask} onChange={e => setAsk(e.target.value)} placeholder="Tell it what to change on this slide…" /><button className="btn sm primary" disabled={busy || !ask.trim()}>{busy ? 'Rewriting…' : 'Rewrite slide'}</button></form>
          </div>
          {s.problems?.length ? <div className="dk-problems" role="status"><span className="label">Check</span><ul>{s.problems.map(p => <li key={p}>{p}</li>)}</ul></div> : <p className="small muted">✓ Every number on this slide is in your data.</p>}
          <div className="dk-ops">
            <button className="btn sm" onClick={() => move(cur, -1)} disabled={cur === 0}>Move up</button>
            <button className="btn sm" onClick={() => move(cur, 1)} disabled={cur === total - 1}>Move down</button>
            <button className="btn sm" onClick={() => { commit({...d, slides: [...d.slides.slice(0, cur + 1), {...s, id: `c${Date.now().toString(36)}`}, ...d.slides.slice(cur + 1)]}); setCur(cur + 1); }}>Duplicate</button>
            <button className="btn sm danger" disabled={total <= 1} onClick={() => { commit({...d, slides: d.slides.filter((_, k) => k !== cur)}); setCur(Math.max(0, cur - 1)); }}>Delete</button>
          </div>
          {d.sources && (d.sources.tables.length > 0 || d.sources.texts.length > 0) && <div className="small muted dk-src"><span className="label">Data</span>{d.sources.tables.map(t => <div key={t.name}>{t.name}: {t.rows} rows · {t.columns.join(', ')}</div>)}{d.sources.texts.map(t => <div key={t}>{t}</div>)}</div>}
        </aside>
      </div>
      <div className="dk-print" aria-hidden="true">{d.slides.map((x, i) => <div key={x.id ?? i} className="dk-page"><SlideView s={x} n={i + 1} total={total} theme={th} /></div>)}</div>
    </div>
    </BrandCtx.Provider>
  );
}

export function Decks({f}: {f?: string}) {
  const [rows, setRows] = useState<Row[] | null>(null), [err, setErr] = useState<string | null>(null);
  const load = () => api.list().then(setRows).catch(e => setErr((e as Error).message));
  useEffect(() => { if (!f) void load(); }, [f]);
  if (f) return <Editor key={f} id={f} />;
  return (
    <div className="page dk-page">
      <div className="page-head"><div><h1 className="d-h1">{t('Decks')}</h1><p className="muted">Upload your data, set the audience and style, get a finished presentation, then fix any slide live.</p></div></div>
      {err && <div className="alert" role="alert"><span>{err}</span></div>}
      <NewDeck onMade={d => setRoute({page: 'decks', f: d.id})} />
      {rows && rows.length > 0 && <section><h2 className="label">Your decks</h2><ul className="dk-list">{rows.map(r => <li key={r.id}><a href={linkTo({page: 'decks', f: r.id})}><b>{r.title}</b><span className="small muted">{r.slides} slides · {THEMES.find(t => t.id === r.theme)?.name} · {new Date(r.updatedAt).toLocaleString()}</span></a>
        <button className="btn sm ghost" onClick={async () => { await api.remove(r.id).catch(e => setErr((e as Error).message)); void load(); }}>Delete</button></li>)}</ul></section>}
    </div>
  );
}
