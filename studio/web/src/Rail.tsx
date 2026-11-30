import React, {useEffect, useState} from 'react';
import {Gear} from './icons';
import {hashFor, setRoute, type Page, type Route} from './router';
import type {ChannelRow} from './api';
import {t} from './i18n';

/** Four destinations in one bar (user 2026-11-30: the menu + places + tab row was confusing). Views of a destination are a small switch in the page. */
export const PLACES: {id: string; label: string; pages: {page: Page; label: string}[]}[] = [
  {id: 'create', label: 'Create', pages: [{page: 'today', label: 'Start'}, {page: 'new', label: 'New video'}, {page: 'clipper', label: 'Clips'}, {page: 'decks', label: 'Decks'}, {page: 'assets', label: 'Assets'}]},
  {id: 'ideas', label: 'Ideas', pages: [{page: 'ideas', label: 'Ideas'}]},
  {id: 'library', label: 'Library', pages: [{page: 'library', label: 'Tapes'}, {page: 'pipeline', label: 'Pipeline'}, {page: 'queue', label: 'Queue'}]},
  {id: 'channels', label: 'Channels', pages: [{page: 'channels', label: 'Channels'}, {page: 'calendar', label: 'Calendar'}, {page: 'analytics', label: 'Analytics'}]},
];
export const placeOf = (p: Page) => p === 'ep' ? PLACES[2] : PLACES.find(x => x.pages.some(y => y.page === p));
const global = (p: Page) => p === 'settings' || p === 'channels';

/** Live timecode: HH:MM:SS of the local clock, like a deck's counter; red REC dot while a job runs. */
function Timecode({rec}: {rec: boolean}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(i); }, []);
  const tc = [now.getHours(), now.getMinutes(), now.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
  return <span className="tc" aria-hidden="true">{rec ? <><i className="rec" />REC</> : 'PLAY'}<b>{tc}</b></span>;
}

export function Rail({route, chans, rec}: {route: Route; chans: ChannelRow[]; rec: boolean}) {
  const here = placeOf(route.page);
  const href = (page: Page) => hashFor({page, ch: global(page) ? undefined : route.ch});
  const chNo = Math.max(0, chans.findIndex(c => c.id === route.ch)) + 1;
  return (
    <nav className="deck-nav" aria-label={t('Main')}>
      <a className="brand" href={href('today')} aria-label="Mascot Engine Studio, start">
        <span className="bars" aria-hidden="true"><i /><i /><i /><i /></span><span className="brand-t">Mascot</span>
      </a>
      <Timecode rec={rec} />
      <ul className="places">
        {PLACES.map(p => <li key={p.id}><a href={href(p.pages[0].page)} aria-current={here?.id === p.id ? 'page' : undefined}>{t(p.label)}</a></li>)}
      </ul>
      <label className="chan-dial">
        <span className="ch-no" aria-hidden="true">{route.ch === 'all' ? 'ALL' : `CH ${String(chNo).padStart(2, '0')}`}</span>
        <span className="sr">{t('Channel')}</span>
        <select id="scope" value={route.ch} onChange={e => setRoute({ch: e.target.value})}>
          <option value="all">{t('All channels')}</option>
          {chans.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          {route.ch !== 'all' && !chans.some(c => c.id === route.ch) && <option value={route.ch}>{route.ch}</option>}
        </select>
      </label>
      <a className="icon-btn" href={href('settings')} aria-current={route.page === 'settings' ? 'page' : undefined} aria-label={t('Settings')} title={t('Settings')}><Gear size={16} /></a>
    </nav>
  );
}

/** The destination's views as a small switch at the top of the page; on an episode, the way back to the library. */
export function SubNav({route, epTitle}: {route: Route; epTitle?: string}) {
  const here = placeOf(route.page);
  if (route.page === 'ep') return <nav className="views back" aria-label={t('Episode')}><a href={hashFor({page: 'library', ch: route.ch})}>← {t('Library')}</a><span className="sub-title">{epTitle ?? route.ep}</span></nav>;
  if (!here || here.pages.length < 2) return null;
  return (
    <nav className="views" aria-label={t(here.label)}>
      {here.pages.map(x => <a key={x.page} href={hashFor({page: x.page, ch: global(x.page) ? undefined : route.ch})} aria-current={route.page === x.page ? 'page' : undefined}>{t(x.label)}</a>)}
    </nav>
  );
}
