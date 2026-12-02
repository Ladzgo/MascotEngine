// Hook title card on beat 1 of a 3D / footage Short (first ~1.6 s): the question slams in word by word over a speed-lines burst
// (Remotion Element, src/fx/elements) centred on the subject, so the burst frames it and the text sits in the band away from it;
// the loop end card; the zoom punch onto the subject when a label / key word lands.
import React from 'react';
import {Freeze, Sequence} from 'remotion';
import {SpeedLinesInner} from './elements/speed-lines.element';
import {DISPLAY, clamp, easeOut} from '../theme';
import {fitText} from '../fullbleed/kit';
import {hookLine, keyWord} from './hookText';
import type {Overlay} from '../director/types';
export {hookLine, keyWord};

export const HOOK_SEC = 1.6;
const FPS = 30;

/** Text band of the hook card: the top band (13-43 %), or below the subject (48-62 %) when the subject sits high. Pure. */
export const hookBand = (focus?: {x: number; y: number}): [number, number] => (focus && focus.y < 0.45 ? [Math.min(0.5, focus.y + 0.2), 0.62] : [0.13, Math.max(0.3, Math.min(0.43, (focus?.y ?? 0.6) - 0.14))]);

export const HookCard: React.FC<{text: string; t: number; w: number; h: number; accent: string; focus?: {x: number; y: number}}> = ({text, t, w, h, accent, focus}) => {
  if (!text || t > HOOK_SEC + 0.3) return null;
  text = text.replace(/\s*[—–]\s*/g, ', '); // "breakups—why?" was one highlighted word
  const [b0, b1] = hookBand(focus), out = clamp((HOOK_SEC + 0.3 - t) / 0.3), top = h * b0;
  const {fs, lines} = fitText(text.toUpperCase(), w * 0.84, h * (b1 - b0), Math.min(150, w * 0.13)), key = keyWord(text).toUpperCase();
  let k = 0;
  return (
    <div style={{position: 'absolute', inset: 0, opacity: out, pointerEvents: 'none'}}>
      <div style={{position: 'absolute', inset: 0, background: `radial-gradient(ellipse 80% 30% at 50% ${((b0 + b1) / 2) * 100}%, rgba(0,0,0,0.55), rgba(0,0,0,0) 100%)`}} />
      <div style={{position: 'absolute', inset: 0, mixBlendMode: 'screen'}}>
        <Freeze frame={Math.max(0, Math.round(t * FPS))}><Sequence durationInFrames={Math.round((HOOK_SEC + 0.3) * FPS)} layout="none"><SpeedLinesInner color="rgba(255,255,255,0.5)" cx={focus?.x ?? 0.5} cy={focus?.y ?? 0.45} /></Sequence></Freeze>
      </div>
      <div style={{position: 'absolute', left: w * 0.08, width: w * 0.84, top, textAlign: 'center', fontFamily: DISPLAY, fontSize: fs, lineHeight: 1.05, color: '#fff'}}>
        {lines.map((ln, li) => <div key={li}>{ln.split(' ').map((wd, wi) => {
          const isKey = wd === key, e = easeOut(clamp((t + 0.15 - (isKey ? 0 : 0.07 * k++)) / 0.16)); // the key word and the first words are up on frame 0 (cover frame, no fade from black)
          return <span key={wi} style={{display: 'inline-block', margin: `0 ${fs * 0.12}px`, opacity: e, transform: `scale(${1.6 - 0.6 * e}) ${isKey ? `rotate(${-3 * e}deg)` : ''}`,
            ...(isKey ? {background: '#ffe033', color: '#16182a', padding: `0 ${fs * 0.14}px`, borderRadius: fs * 0.1, boxShadow: `0 10px 30px rgba(0,0,0,0.45), 0 0 0 ${fs * 0.04}px ${accent}`} : {textShadow: `0 ${fs * 0.06}px 0 rgba(0,0,0,0.6), 0 0 ${fs * 0.3}px rgba(0,0,0,0.5)`})}}>{wd}</span>;
        })}</div>)}
      </div>
    </div>
  );
};

/** Scale of the 3D clip: a short punch toward the subject when a callout / key word lands (1 -> 1.08 -> 1.05), else 1. Pure. */
export const zoomPunch = (t: number, ov?: Overlay, punchIns: {t: number; scale: number; dur: number}[] = [], hook = false) => {
  const u = ov && (ov.kind === 'arrow' || ov.kind === 'word') ? t - ov.at : -1;
  const label = u <= 0 ? 0 : 0.05 * easeOut(clamp(u / 0.25)) + 0.03 * Math.sin(Math.PI * clamp(u / 0.35));
  // the director's punch-ins (pacing: a change at least every 2.5 s) and a slow push over the hook so the first 2 s always move
  const punch = punchIns.reduce((a, p) => a + (t > p.t && t < p.t + p.dur ? (p.scale - 1) * Math.sin(Math.PI * (t - p.t) / p.dur) : 0), 0);
  return 1 + label + punch + (hook ? 0.05 * easeOut(clamp(t / 2.5)) : 0);
};

/** Loop end card: the hook's key word comes back in the last ~1.2 s with a replay arrow, so the loop lands on its answer. */
export const EndCard: React.FC<{text: string; t: number; w: number; h: number; accent: string}> = ({text, t, w, h, accent}) => {
  if (t < 0) return null;
  const e = easeOut(clamp(t / 0.3)), fs = Math.min(w * 0.1, 120);
  return (
    <div style={{position: 'absolute', left: 0, width: w, top: h * 0.16, textAlign: 'center', opacity: e, transform: `scale(${0.8 + 0.2 * e})`}}>
      <div style={{display: 'inline-flex', alignItems: 'center', gap: fs * 0.25, padding: `${fs * 0.15}px ${fs * 0.35}px`, background: 'rgba(10,12,30,0.75)', borderRadius: fs * 0.5, borderBottom: `${fs * 0.07}px solid ${accent}`, boxShadow: '0 14px 30px rgba(0,0,0,0.45)'}}>
        <span style={{fontFamily: DISPLAY, fontSize: fs * 0.8, color: accent, display: 'inline-block', transform: `rotate(${t * 240}deg)`}}>↻</span>
        <span style={{fontFamily: DISPLAY, fontSize: fs, color: '#fff'}}>{text}</span>
      </div>
    </div>
  );
};
