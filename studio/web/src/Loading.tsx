import React, {useEffect, useState} from 'react';
import {t} from './i18n';

/** Counter that climbs toward 90 while waiting and runs to 100 once `done`. */
function useCount(done: boolean) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setN(v => { const target = done ? 100 : 90; return v >= target ? target : Math.min(target, v + Math.max(1, Math.round((target - v) * (done ? 0.35 : 0.06)))); }), 45);
    return () => clearInterval(i);
  }, [done]);
  return n;
}

/** VHS loader row: "LOADING" + count, and a dashed line that fills with fine ticks (docs/DESIGN.md "Loader"). */
function Meter({n}: {n: number}) {
  return (
    <div className="vhs-loader" role="status" aria-label={`${t('Loading…')} ${n}%`}>
      <p className="vhs-label">{t('Loading')}</p><p className="vhs-count">{n}</p>
      <div className="vhs-bar" aria-hidden="true" style={{'--loaded': n / 100} as React.CSSProperties}><i className="vhs-ticks" /><i className="vhs-dashes" /></div>
    </div>
  );
}

/** In-page placeholder while a page or its data loads. */
export function Loading() {
  return <div className="skeleton-wrap"><Meter n={useCount(false)} /></div>;
}

/** Full-screen CRT start screen; fades out once the Studio has its first data. */
export function BootScreen({ready}: {ready: boolean}) {
  const n = useCount(ready);
  const [gone, setGone] = useState(false);
  useEffect(() => { if (n < 100) return; const tm = setTimeout(() => setGone(true), 450); return () => clearTimeout(tm); }, [n]);
  if (gone) return null;
  return (
    <div className={`boot${n >= 100 ? ' out' : ''}`} aria-hidden={n >= 100}>
      <div className="crt"><i className="crt-lines" /><i className="crt-roll" /><div className="boot-meter"><Meter n={n} /></div></div>
    </div>
  );
}
