import React from 'react';
import type {Overlay} from '../director/types';
import {DISPLAY, SANS, clamp, easeOut} from '../theme';
import {fitText} from './kit';
import {MarkerWord} from '../fx/elements/text-marker.element';

/** A6.26: the beat's one kinetic overlay over footage (3d / commentary / stock), timed to its word. It lives in the top band of the frame
 *  (tall: 13-45 % under the Shorts top bar and the "Source:" credit; pop captions sit at 46 %, punch captions at 70 %), so captions stay clear. */
export const ClipOverlay: React.FC<{ov: Overlay; t: number; dur: number; w: number; h: number; accent: string}> = ({ov, t, dur, w, h, accent}) => {
  const t0 = ov.at - 0.12, end = Math.min(dur - 0.05, ov.at + 2.4);
  if (t < t0 || t > end) return null;
  const e = easeOut(clamp((t - t0) / 0.25)), fade = clamp((end - t) / 0.25), tall = h > w, top = tall ? h * 0.13 : h * 0.1;
  const settle = Math.sin(Math.PI * clamp((t - ov.at - 0.3) / 0.35)) * 0.12; // pop past full size when the count lands, then settle
  if (ov.kind === 'stat') {
    const m = /^(\$?)([\d,]*\.?\d+)([KMBT%]?)$/.exec(ov.text ?? ''), dec = m?.[2].split('.')[1]?.length ?? 0, val = m ? Number(m[2].replace(/,/g, '')) : 0;
    const k = easeOut(clamp((t - t0) / Math.max(0.3, ov.at + 0.4 - t0)));
    const shown = m ? `${m[1]}${(val * k).toLocaleString('en-US', {minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: m[2].includes(',')})}${m[3]}` : ov.text;
    const fs = Math.min(w * 0.19, (w * 0.8) / (Math.max(3, (ov.text ?? '').length) * 0.62));
    return (
      <div style={{position: 'absolute', left: 0, width: w, top, textAlign: 'center', opacity: e * fade, transform: `scale(${0.7 + 0.3 * e + settle})`, transformOrigin: '50% 0'}}>
        <div style={{display: 'inline-block', padding: `${fs * 0.12}px ${fs * 0.3}px ${fs * 0.16}px`, background: 'rgba(10,12,30,0.72)', borderRadius: fs * 0.2, borderBottom: `${fs * 0.07}px solid ${accent}`, boxShadow: '0 18px 40px rgba(0,0,0,0.45)'}}>
          <div style={{fontFamily: DISPLAY, fontSize: fs, lineHeight: 1, color: '#fff', textShadow: `0 ${fs * 0.05}px 0 ${accent}`}}>{shown}</div>
          {ov.unit && <div style={{fontFamily: SANS, fontWeight: 800, fontSize: fs * 0.28, letterSpacing: fs * 0.02, color: '#fff', marginTop: fs * 0.06}}>{ov.unit}</div>}
        </div>
      </div>
    );
  }
  if (ov.kind === 'word') {
    const {fs} = fitText((ov.text ?? '').toUpperCase(), w * 0.7, tall ? h * 0.2 : h * 0.24, Math.min(w * 0.15, 190), 1);
    // kinetic emphasis word on a hand-drawn highlighter stroke (Remotion Element "Text Marker", src/fx/elements)
    return <div style={{position: 'absolute', left: w * 0.08, width: w * 0.84, top, textAlign: 'center', opacity: e * fade, transform: `scale(${0.7 + 0.3 * e + settle * 0.5}) rotate(${-2 * e}deg)`, filter: 'drop-shadow(0 10px 18px rgba(0,0,0,0.45))'}}>
      <MarkerWord text={(ov.text ?? '').toUpperCase()} t={t - ov.at} fontSize={fs} fontFamily={DISPLAY} color={`${accent}f0`} ink="#fff" />
    </div>;
  }
  if (ov.kind === 'versus') { // split card: two plates slide in from the sides, a VS badge stamps between them
    const [a, b] = (ov.text ?? '|').split('|'), fs = Math.min(w * 0.085, 110), slide = (1 - e) * w * 0.4, vs = easeOut(clamp((t - t0 - 0.25) / 0.2));
    const plate = (s: string, bg: string, fg: string, dx: number): React.ReactNode => <div style={{flex: 1, textAlign: 'center', padding: `${fs * 0.3}px ${fs * 0.2}px`, background: bg, color: fg, fontFamily: DISPLAY, fontSize: fs, lineHeight: 1, borderRadius: fs * 0.18, transform: `translateX(${dx}px)`, boxShadow: '0 14px 30px rgba(0,0,0,0.45)', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis'}}>{s}</div>;
    return (
      <div style={{position: 'absolute', left: w * 0.06, width: w * 0.88, top, display: 'flex', alignItems: 'center', gap: fs * 0.5, opacity: fade}}>
        {plate(a, '#fff', '#16182a', -slide)}
        <div style={{position: 'absolute', left: '50%', top: '50%', transform: `translate(-50%,-50%) scale(${0.4 + 0.6 * vs + settle}) rotate(-8deg)`, opacity: vs, background: accent, color: '#fff', fontFamily: DISPLAY, fontSize: fs * 0.62, padding: `${fs * 0.12}px ${fs * 0.22}px`, borderRadius: fs * 0.5, zIndex: 2, boxShadow: '0 8px 20px rgba(0,0,0,0.5)'}}>VS</div>
        {plate(b, accent, '#fff', slide)}
      </div>
    );
  }
  // arrow: a hand-drawn circle around the subject (3d: the focus prop's ov.x/y; else frame centre, above the captions) draws on, then an arrow strokes in from the side with more room
  // the circle stays above the captions (tall: its bottom at most 60 % of the height) so it never rings a caption line
  const r = tall ? w * 0.17 : h * 0.22, cx = w * (ov.x ?? 0.5), cy = Math.min(ov.y !== undefined ? h * ov.y : tall ? h * 0.33 : h * 0.45, tall ? h * 0.6 - r * 0.9 : h), sw = Math.max(6, w * 0.011), side = cx > w * 0.55 ? -1 : 1;
  const dc = clamp((t - t0) / 0.4), da = clamp((t - t0 - 0.3) / 0.3), circ = 2 * Math.PI * r;
  const ax0 = cx + side * r * 1.9, ay0 = Math.max(sw * 8, cy - r * 1.5), ax1 = cx + side * r * 0.78, ay1 = cy - r * 0.72, len = Math.hypot(ax0 - ax1, ay0 - ay1), ang = Math.atan2(ay1 - ay0, ax1 - ax0), hd = sw * 3.2;
  const head = `M ${ax1 - hd * Math.cos(ang - 0.5)} ${ay1 - hd * Math.sin(ang - 0.5)} L ${ax1} ${ay1} L ${ax1 - hd * Math.cos(ang + 0.5)} ${ay1 - hd * Math.sin(ang + 0.5)}`;
  return (
    <svg width={w} height={h} style={{position: 'absolute', inset: 0, opacity: fade, filter: 'drop-shadow(0 4px 6px rgba(0,0,0,0.6))', pointerEvents: 'none'}}>
      <ellipse cx={cx} cy={cy} rx={r * 1.05} ry={r * 0.9} fill="none" stroke={accent} strokeWidth={sw} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - dc)} transform={`rotate(-8 ${cx} ${cy})`} />
      <path d={`M ${ax0} ${ay0} L ${ax1} ${ay1}`} stroke={accent} strokeWidth={sw} strokeLinecap="round" fill="none" strokeDasharray={len} strokeDashoffset={len * (1 - da)} />
      {da >= 1 && <path d={head} stroke={accent} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" fill="none" />}
      {ov.text && (() => { // callout label on a plate at the arrow's tail, kept inside the frame
        const fs = w * 0.072, tw = ov.text.length * fs * 0.66 + fs * 0.8, th = fs * 1.35, lx = Math.min(w - tw - sw * 2, Math.max(sw * 2, side > 0 ? ax0 - tw * 0.5 : ax0 - tw * 0.5)), ly = Math.max(h * 0.12, ay0 - th - sw * 2);
        return <g opacity={da} transform={`translate(${lx} ${ly}) scale(${0.85 + 0.15 * da})`}><rect width={tw} height={th} rx={th * 0.3} fill="#fff" /><rect y={th - sw * 0.9} width={tw} height={sw * 0.9} rx={sw * 0.4} fill={accent} />
          <text x={tw / 2} y={th * 0.74} textAnchor="middle" fontFamily={DISPLAY} fontSize={fs} fill="#16182a">{ov.text.toUpperCase()}</text></g>;
      })()}
    </svg>
  );
};
