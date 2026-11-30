import React, {useEffect, useRef, useState} from 'react';
import {Menu, Moon, Sun, X} from './icons';
import {hashFor, setRoute, type Page, type Route} from './router';
import type {ChannelRow} from './api';
import {t} from './i18n';
import {getTheme, setTheme, type Theme} from './theme';

/** Four places instead of twelve pages (docs/DESIGN.md "Page map"); each place shows its pages as a sub-tab row. */
export const PLACES: {id: string; label: string; pages: {page: Page; label: string}[]}[] = [
  {id: 'make', label: 'Make', pages: [{page: 'today', label: 'Start'}, {page: 'new', label: 'New video'}, {page: 'ideas', label: 'Ideas'}, {page: 'clipper', label: 'Clips'}]},
  {id: 'tapes', label: 'Tapes', pages: [{page: 'library', label: 'Library'}, {page: 'pipeline', label: 'Pipeline'}, {page: 'queue', label: 'Queue'}]},
  {id: 'channels', label: 'Channels', pages: [{page: 'channels', label: 'Channels'}, {page: 'calendar', label: 'Calendar'}, {page: 'analytics', label: 'Analytics'}]},
];
export const placeOf = (p: Page) => p === 'ep' ? PLACES[1] : PLACES.find(x => x.pages.some(y => y.page === p));
const global = (p: Page) => p === 'settings' || p === 'channels';

/** Live timecode: HH:MM:SS of the local clock, like a deck's counter. */
function Timecode({rec}: {rec: boolean}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(i); }, []);
  const tc = [now.getHours(), now.getMinutes(), now.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
  return <span className="tc" aria-hidden="true">{rec && <i className="rec" />}{tc}</span>;
}

export function Rail({route, chans, rec}: {route: Route; chans: ChannelRow[]; rec: boolean}) {
  const [menu, setMenu] = useState(false);
  const [theme, setT] = useState<Theme>(getTheme);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { const c = () => setMenu(false); window.addEventListener('hashchange', c); return () => window.removeEventListener('hashchange', c); }, []);
  const here = placeOf(route.page);
  const light = theme === 'light';
  const href = (page: Page) => hashFor({page, ch: global(page) ? undefined : route.ch});
  return (
    <nav className="deck-nav" aria-label={t('Main')} onKeyDown={e => { if (e.key === 'Escape' && menu) { setMenu(false); btn.current?.focus(); } }}>
      <button type="button" ref={btn} className="menu-btn" aria-expanded={menu} aria-controls="deck-menu" onClick={() => setMenu(m => !m)}>{menu ? <X size={16} /> : <Menu size={16} />}<span>{t('Studio')}</span></button>
      <Timecode rec={rec} />
      <ul className="places">
        {PLACES.map(p => <li key={p.id}><a href={href(p.pages[0].page)} aria-current={here?.id === p.id ? 'page' : undefined}>{t(p.label)}</a></li>)}
      </ul>
      <div className="scope">
        <label className="sr" htmlFor="scope">{t('Channel')}</label>
        <select id="scope" value={route.ch} onChange={e => setRoute({ch: e.target.value})}>
          <option value="all">{t('All channels')}</option>
          {chans.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          {route.ch !== 'all' && !chans.some(c => c.id === route.ch) && <option value={route.ch}>{route.ch}</option>}
        </select>
      </div>
      {menu && (
        <div className="deck-menu" id="deck-menu">
          {PLACES.map(p => <section key={p.id}><h2 className="label">{t(p.label)}</h2><ul>{p.pages.map(x => <li key={x.page}><a href={href(x.page)} aria-current={route.page === x.page ? 'page' : undefined}>{t(x.label)}</a></li>)}</ul></section>)}
          <section><h2 className="label">{t('Studio')}</h2><ul>
            <li><a href={href('settings')} aria-current={route.page === 'settings' ? 'page' : undefined}>{t('Settings')}</a></li>
            <li><button type="button" onClick={() => { const n: Theme = light ? 'dark' : 'light'; setTheme(n); setT(n); }}>{light ? <Moon size={15} /> : <Sun size={15} />}{light ? t('Dark mode') : t('Light mode')}</button></li>
          </ul></section>
        </div>
      )}
    </nav>
  );
}

/** The current place's pages as tabs under the top bar; on an episode, the way back to Tapes. */
export function SubNav({route, epTitle}: {route: Route; epTitle?: string}) {
  const here = placeOf(route.page);
  if (route.page === 'ep') return <nav className="subnav" aria-label={t('Episode')}><a href={hashFor({page: 'library', ch: route.ch})}>← {t('Tapes')}</a><span className="sub-title">{epTitle ?? route.ep}</span></nav>;
  if (!here) return <nav className="subnav" aria-label={t('Section')}><span className="sub-title">{t('Settings')}</span></nav>;
  return (
    <nav className="subnav" aria-label={t(here.label)}>
      {here.pages.map(x => <a key={x.page} href={hashFor({page: x.page, ch: global(x.page) ? undefined : route.ch})} aria-current={route.page === x.page ? 'page' : undefined}>{t(x.label)}</a>)}
    </nav>
  );
}
