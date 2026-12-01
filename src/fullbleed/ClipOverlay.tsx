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
  // arrow: a hand-drawn circle around the subject (3d: the focus prop's ov.x/y; else frame centre, above the captions) draws on, then an arrow strokes in from the side with more room
  const r = tall ? w * 0.22 : h * 0.22, cx = w * (ov.x ?? 0.5), cy = ov.y !== undefined ? h * ov.y : tall ? h * 0.33 : h * 0.45, sw = Math.max(6, w * 0.011), side = cx > w * 0.55 ? -1 : 1;
  const dc = clamp((t - t0) / 0.4), da = clamp((t - t0 - 0.3) / 0.3), circ = 2 * Math.PI * r;
  const ax0 = cx + side * r * 1.9, ay0 = Math.max(sw * 8, cy - r * 1.5), ax1 = cx + side * r * 0.78, ay1 = cy - r * 0.72, len = Math.hypot(ax0 - ax1, ay0 - ay1), ang = Math.atan2(ay1 - ay0, ax1 - ax0), hd = sw * 3.2;
  const head = `M ${ax1 - hd * Math.cos(ang - 0.5)} ${ay1 - hd * Math.sin(ang - 0.5)} L ${ax1} ${ay1} L ${ax1 - hd * Math.cos(ang + 0.5)} ${ay1 - hd * Math.sin(ang + 0.5)}`;
  return (
    <svg width={w} height={h} style={{position: 'absolute', inset: 0, opacity: fade, filter: 'drop-shadow(0 4px 6px rgba(0,0,0,0.6))', pointerEvents: 'none'}}>
      <ellipse cx={cx} cy={cy} rx={r * 1.05} ry={r * 0.9} fill="none" stroke={accent} strokeWidth={sw} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - dc)} transform={`rotate(-8 ${cx} ${cy})`} />
      <path d={`M ${ax0} ${ay0} L ${ax1} ${ay1}`} stroke={accent} strokeWidth={sw} strokeLinecap="round" fill="none" strokeDasharray={len} strokeDashoffset={len * (1 - da)} />
      {da >= 1 && <path d={head} stroke={accent} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" fill="none" />}
      {ov.text && <text x={side > 0 ? Math.min(ax0, w - sw * 2) : Math.max(ax0, sw * 2)} y={ay0 - sw * 2} textAnchor={side > 0 ? 'end' : 'start'} fontFamily={DISPLAY} fontSize={w * 0.06} fill="#fff" opacity={da}>{ov.text.toUpperCase()}</text>}
    </svg>
  );
};
