// Hook title card on beat 1 of a 3D / footage Short (first ~1.6 s): the question slams in word by word over a speed-lines burst
// (Remotion Element, src/fx/elements), the key word on a yellow plate, a quick dark vignette so it reads on any frame; then it clears for the beat.
import React from 'react';
import {Freeze, Sequence} from 'remotion';
import {SpeedLinesInner} from './elements/speed-lines.element';
import {DISPLAY, clamp, easeOut} from '../theme';
import {fitText} from '../fullbleed/kit';

export const HOOK_SEC = 1.6;
const FPS = 30;
/** The hook text: the line's first sentence, at most 9 words (the script gate's hook limit). */
export const hookLine = (narration: string) => (narration.match(/^[^.?!]*[.?!]?/)?.[0] ?? narration).trim().split(/\s+/).slice(0, 9).join(' ');
/** the word that carries the hook: one with a digit, else the longest */
export const keyWord = (text: string) => { const ws = text.split(/\s+/); return ws.find(x => /\d/.test(x)) ?? [...ws].sort((a, b) => b.replace(/\W/g, '').length - a.replace(/\W/g, '').length)[0] ?? ''; };

export const HookCard: React.FC<{text: string; t: number; w: number; h: number; accent: string}> = ({text, t, w, h, accent}) => {
  if (!text || t > HOOK_SEC + 0.3) return null;
  const out = clamp((HOOK_SEC + 0.3 - t) / 0.3), top = h * 0.13, {fs, lines} = fitText(text.toUpperCase(), w * 0.84, h * 0.3, Math.min(150, w * 0.13)), key = keyWord(text).toUpperCase();
  let k = 0;
  return (
    <div style={{position: 'absolute', inset: 0, opacity: out, pointerEvents: 'none'}}>
      <div style={{position: 'absolute', inset: 0, background: 'radial-gradient(ellipse 80% 55% at 50% 30%, rgba(0,0,0,0.55), rgba(0,0,0,0.15) 70%, rgba(0,0,0,0) 100%)'}} />
      <div style={{position: 'absolute', inset: 0, mixBlendMode: 'screen'}}>
        <Freeze frame={Math.max(0, Math.round(t * FPS))}><Sequence durationInFrames={Math.round((HOOK_SEC + 0.3) * FPS)} layout="none"><SpeedLinesInner color="rgba(255,255,255,0.55)" cy={0.28} /></Sequence></Freeze>
      </div>
      <div style={{position: 'absolute', left: w * 0.08, width: w * 0.84, top, textAlign: 'center', fontFamily: DISPLAY, fontSize: fs, lineHeight: 1.05, color: '#fff'}}>
        {lines.map((ln, li) => <div key={li}>{ln.split(' ').map((wd, wi) => {
          const e = easeOut(clamp((t + 0.15 - 0.07 * k++) / 0.16)), isKey = wd === key; // first words up on frame 0 (cover frame)
          return <span key={wi} style={{display: 'inline-block', margin: `0 ${fs * 0.12}px`, opacity: e, transform: `scale(${1.6 - 0.6 * e}) ${isKey ? `rotate(${-3 * e}deg)` : ''}`,
            ...(isKey ? {background: '#ffe033', color: '#16182a', padding: `0 ${fs * 0.14}px`, borderRadius: fs * 0.1, boxShadow: `0 10px 30px rgba(0,0,0,0.45), 0 0 0 ${fs * 0.04}px ${accent}`} : {textShadow: `0 ${fs * 0.06}px 0 rgba(0,0,0,0.6), 0 0 ${fs * 0.3}px rgba(0,0,0,0.5)`})}}>{wd}</span>;
        })}</div>)}
      </div>
    </div>
  );
};
