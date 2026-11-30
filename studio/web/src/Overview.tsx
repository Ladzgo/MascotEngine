// Make > Start (file kept as Overview.tsx): the generator card (flowai-style) to start a video, idea chips, then the tapes in progress.
import React, {useEffect, useState} from 'react';
import {Alert, Bulb, Plus} from './icons';
import {readiness} from './Settings';
import {api, type ChannelRow, type Idea, type Settings, type Summary} from './api';
import {hashFor, nextStep, setRoute, STEP_LABEL} from './router';
import {t} from './i18n';
import {toast} from './toast';

export const NewVideoButton = ({ch, className = ''}: {ch?: string; className?: string}) => <a className={`btn primary plus-btn ${className}`} href={hashFor({page: 'new', ch})}><Plus size={17} />{t('New video')}</a>;
const DONE_TEXT = (s: Summary) => (s.stages.final ? 'Final video is ready' : s.stages.preview ? 'Preview is ready; check it, then make the final' : s.stages.voice ? 'Voice is recorded; render a preview' : 'Script is written; record the voice');
type Fmt = '3d' | 'commentary' | 'short' | 'wide';
const FORMATS: {id: Fmt; label: string; hint: string}[] = [
  {id: '3d', label: '3D Short', hint: 'A problem-and-fix story rendered in Blender, every claim backed by a source'},
  {id: 'commentary', label: 'Commentary', hint: 'A Creative Commons YouTube video, narrated shot by shot, credited on screen'},
  {id: 'short', label: 'Short', hint: 'Vertical, 30 to 55 seconds, full-screen pictures'},
  {id: 'wide', label: 'Long', hint: 'Landscape, 3 to 5 minutes, mascot and paper look'},
];
const MAX = 200;
const clock = (s: number | null) => s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '—';

/** Topic + format + channel -> Make video (same call as New video; voice follows the channel). */
function Composer({ch, chans}: {ch: string; chans: ChannelRow[]}) {
  const [channel, setChannel] = useState(ch === 'all' ? chans[0]?.id ?? 'default' : ch);
  const [fmt, setFmt] = useState<Fmt>('3d'), [topic, setTopic] = useState(''), [angle, setAngle] = useState('');
  const [ideas, setIdeas] = useState<Idea[]>([]), [thinking, setThinking] = useState(false);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (ch !== 'all') setChannel(ch); else if (!chans.some(c => c.id === channel) && chans[0]) setChannel(chans[0].id); }, [ch, chans, channel]);
  useEffect(() => { api.ideas(channel).then(d => setIdeas(d.ideas.filter(i => i.status === 'new').slice(0, 5))).catch(() => setIdeas([])); }, [channel]);
  const suggest = async () => {
    setThinking(true); setErr(null);
    try { const d = await api.genIdeas(channel, 5, topic); setIdeas(d.ideas.filter(i => i.status === 'new').slice(0, 5)); } catch (e) { setErr((e as Error).message); } finally { setThinking(false); }
  };
  const make = async () => {
    if (!topic.trim() || busy) return;
    setBusy(true); setErr(null);
    try { const r = await api.makeVideo(topic.trim(), angle, channel, true, fmt); toast(t('Started. Your video is being made.')); setRoute({page: 'new', ep: r.id, ch: channel}); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const f = FORMATS.find(x => x.id === fmt)!;
  return (
    <form className="gen" onSubmit={e => { e.preventDefault(); void make(); }} aria-label={t('New video')}>
      <div className="gen-tabs" role="tablist" aria-label={t('Format')}>
        {FORMATS.map(x => <button key={x.id} type="button" role="tab" aria-selected={fmt === x.id} onClick={() => setFmt(x.id)}>{t(x.label)}</button>)}
      </div>
      <label className="gen-field"><span className="sr">{t('Topic')}</span>
        <textarea id="gen-topic" rows={3} maxLength={MAX} value={topic} onChange={e => { setTopic(e.target.value); setAngle(''); }} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void make(); }} placeholder={t('What is the video about? e.g. why manhole covers are round')} />
        <span className="gen-count" aria-hidden="true">{topic.length}/{MAX}</span>
      </label>
      <p className="gen-hint">{t(f.hint)}</p>
      <div className="gen-row">
        <label className="gen-pill"><span className="sr">{t('Channel')}</span>
          <select id="gen-channel" value={channel} onChange={e => setChannel(e.target.value)}>{chans.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <button type="button" className="gen-pill" onClick={() => void suggest()} disabled={thinking}><Bulb size={14} />{thinking ? t('Thinking…') : t('Suggest ideas')}</button>
        <a className="gen-pill" href={hashFor({page: 'new', ch: channel})}>{t('More options')}</a>
        <button type="submit" className="gen-cta" disabled={!topic.trim() || busy}>{busy ? t('Starting…') : t('Make video')} <span aria-hidden="true">→</span></button>
      </div>
      {err && <div className="alert" role="alert"><Alert size={18} /><span className="pre">{err}</span></div>}
      {ideas.length > 0 && <ul className="gen-ideas" aria-label={t('Ideas')}>{ideas.map(i => <li key={i.id}><button type="button" onClick={() => { setTopic(i.title); setAngle(i.angle); }}>{i.title}</button></li>)}</ul>}
    </form>
  );
}

export function Overview({ch, chans, eps, cfg}: {ch: string; chans: ChannelRow[]; eps: Summary[]; cfg: Settings | null; onChanged: () => void}) {
  const warn = cfg ? readiness(cfg, cfg.engine).filter(c => !c.ok) : [];
  const mine = eps.filter(e => !e.archived && (ch === 'all' || e.channel === ch));
  const latest = [...mine].reverse().slice(0, 6);
  const done = mine.filter(e => e.stages.final);
  return (
    <div className="page start">
      {warn.length > 0 && <div className="alert" role="alert"><Alert size={18} /><span>{t('Setup needed')}: {warn.map(w => w.fix).join(' ')}</span><a className="btn sm" href="#/settings">{t('Open Settings')}</a></div>}
      <header className="start-hero">
        <span className="label">{mine.length ? `${mine.length} ${t('tapes')} · ${done.length} ${t('finished')}` : t('Make your first video')}</span>
        <h1 tabIndex={-1}>{t('What are we making today?')}</h1>
      </header>
      {chans.length > 0 && <Composer ch={ch} chans={chans} />}
      {latest.length > 0 && (
        <section className="start-cont" aria-labelledby="cont-h">
          <div className="section-h"><h2 id="cont-h">{t('Continue')}</h2><a className="tp-more" href={hashFor({page: 'library', ch})}>{t('See every episode')} →</a></div>
          <ol className="tape-row">{latest.map(e => (
            <li key={e.id}><a href={hashFor({page: 'ep', ep: e.id, step: nextStep(e), ch})} className={e.stages.final ? 'done' : ''}>
              <span className="tape-spine" aria-hidden="true" />
              <b>{e.title}</b>
              <span className="tp-meta">{clock(e.totalSec)} · {e.stages.final ? t('Ready') : `${t('Next')}: ${t(STEP_LABEL[nextStep(e)])}`}</span>
              <span className="tape-note">{t(DONE_TEXT(e))}</span>
            </a></li>))}</ol>
        </section>
      )}
      {mine.length > 0 && <div className="ticker" aria-hidden="true"><div>{[0, 1].map(k => <span key={k}>{mine.map(e => `${e.title} · ${e.stages.final ? 'final' : e.stages.preview ? 'preview' : e.stages.voice ? 'voiced' : 'script'}`).join('  ──  ')}  ──  </span>)}</div></div>}
    </div>
  );
}
