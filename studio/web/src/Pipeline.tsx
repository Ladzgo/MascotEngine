import React, {useEffect, useRef, useState} from 'react';
import {dataApi, useHashParam, type Card, type Columns} from './api-data';
import './data.css';
import {t} from './i18n';
import {Loading} from './Loading';

const COLS: {key: keyof Columns; label: string; empty: string; cta: [string, string]}[] = [
  {key: 'idea', label: 'Ideas', empty: 'No open ideas.', cta: ['Get ideas', '#/ideas']},
  {key: 'script', label: 'Script', empty: 'No episode is waiting on voice.', cta: ['Review ideas', '#/ideas']},
  {key: 'voiced', label: 'Voiced', empty: 'Nothing voiced and unrendered.', cta: ['Open library', '#/library']},
  {key: 'rendered', label: 'Rendered', empty: 'Nothing rendered, awaiting publish.', cta: ['Open library', '#/library']},
  {key: 'published', label: 'Published', empty: 'Nothing published yet.', cta: ['Open calendar', '#/calendar']},
];

const MAX = 8; // long columns (ideas) fold after this many rows
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

export default function Pipeline({ch}: {ch?: string}) {
  const param = useHashParam('ch'), channel = ch ?? param ?? 'all';
  const [cols, setCols] = useState<Columns | null>(null), [err, setErr] = useState<string | null>(null), [open, setOpen] = useState<keyof Columns | null>(null);
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h1.current?.focus(); }, []);
  useEffect(() => { setCols(null); dataApi.pipeline(channel).then(r => { setCols(r.columns); setErr(null); }).catch(e => setErr(e.message)); }, [channel]);
  const href = (c: Card) => (c.kind === 'idea' ? `#/ideas?ch=${c.channel}` : `#/ep/${c.id}`);
  return (
    <div className="page data-page wide">
      <div className="page-head"><div><h1 ref={h1} tabIndex={-1} className="d-h1">{t('Pipeline')}</h1><p className="muted">{t('Every idea and episode by stage')}{channel !== 'all' ? ` ${t('in')} ${channel}` : ''}.</p></div></div>
      {err && <div className="alert" role="alert"><span>{err}</span></div>}
      {!cols ? !err && <Loading /> : (
        <div className="tp-board">
          {COLS.map((c, i) => {
            const list = cols[c.key], all = open === c.key, shown = all ? list : list.slice(0, MAX);
            return (
              <section key={c.key} className="tp-col" aria-label={`${c.label}, ${list.length}`} style={{'--i': i} as React.CSSProperties}>
                <header className="tp-h"><span className="label">{String(i + 1).padStart(2, '0')} · {t(c.label)}</span><b className="tp-n">{list.length}</b></header>
                {list.length === 0 ? <div className="tp-empty"><p>{t(c.empty)}</p><a className="tp-more" href={c.cta[1]}>{t(c.cta[0])} →</a></div> : (
                  <ul className="tp-list">
                    {shown.map(card => {
                      const stale = card.stale && (card.stale.preview || card.stale.final);
                      return (
                        <li key={`${card.kind}-${card.id}`}>
                          <a className="tp-row" href={href(card)}>
                            <span className="tp-t">{card.title}</span>
                            <span className="tp-meta">{card.kind === 'idea' ? t('Idea') : `${card.scenes} ${card.scenes === 1 ? t('scene') : t('scenes')}${card.totalSec ? ` · ${clock(card.totalSec)}` : ''}`}{channel === 'all' ? ` · ${card.channel}` : ''}
                              {stale && <span className="tp-stale"><i aria-hidden="true" />{t('Out of date')}</span>}
                              {card.state === 'scheduled' && card.scheduledFor && <span className="tp-sched">{t('Scheduled')} {card.scheduledFor.slice(0, 10)}</span>}</span>
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {list.length > MAX && <button type="button" className="tp-more" onClick={() => setOpen(all ? null : c.key)}>{all ? t('Show less') : `+${list.length - MAX} ${t('more')}`}</button>}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
