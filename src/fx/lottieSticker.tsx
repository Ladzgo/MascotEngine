// Animated stickers over footage beats (src/director/graphics.ts picks them; files in assets/lottie, LottieFiles free animations under
// the Lottie Simple License). Each pops onto a white badge on its word, wobbles while its animation plays, and drops out. A missing
// file (assets/lottie is fetched locally, CI lacks it) renders nothing, never fails the render.
import React from 'react';
import {Freeze, continueRender, delayRender, staticFile} from 'remotion';
import {Lottie, type LottieAnimationData} from '@remotion/lottie';
import type {Sticker} from '../director/types';
import {clamp} from '../theme';

const cache = new Map<string, Promise<LottieAnimationData | null>>();
const load = (file: string) => {
  if (!cache.has(file)) cache.set(file, fetch(staticFile(file)).then(r => (r.ok ? r.json() as Promise<LottieAnimationData> : null)).catch(() => null));
  return cache.get(file)!;
};

/** 0 -> 1 with one overshoot (a pop), t in seconds since the start */
export const popScale = (t: number) => { if (t <= 0) return 0; const x = Math.min(1, t / 0.35) - 1, c = 2.7; return 1 + (c + 1) * x ** 3 + c * x ** 2; }; // easeOutBack

const One: React.FC<{s: Sticker; t: number; fps: number; w: number; h: number}> = ({s, t, fps, w, h}) => {
  const [anim, setAnim] = React.useState<LottieAnimationData | null | undefined>(undefined);
  const [handle] = React.useState(() => delayRender(`sticker ${s.file}`));
  React.useEffect(() => { void load(s.file).then(a => { setAnim(a); continueRender(handle); }); }, [s.file, handle]);
  const lt = t - s.at;
  if (!anim || lt < 0 || lt > s.dur) return null;
  const size = w * s.size, out = clamp((s.dur - lt) / 0.25), k = Math.max(0, popScale(lt)) * out;
  return (
    <div style={{position: 'absolute', left: w * s.x - size / 2, top: h * s.y - size / 2, width: size, height: size, transform: `scale(${k}) rotate(${Math.sin(lt * 3.2) * 6}deg)`, transformOrigin: '50% 60%'}}>
      <div style={{position: 'absolute', inset: 0, borderRadius: '50%', background: '#fff', boxShadow: '0 14px 30px rgba(0,0,0,0.45)', border: `${Math.max(4, size * 0.03)}px solid rgba(255,255,255,0.9)`}} />
      <div style={{position: 'absolute', inset: size * 0.1}}>
        <Freeze frame={Math.max(0, Math.round(lt * fps)) + 8 /* skip the draw-on start: a badge never pops in empty */}><Lottie animationData={anim} loop style={{width: '100%', height: '100%'}} /></Freeze>
      </div>
    </div>
  );
};

export const LottieStickers: React.FC<{items?: Sticker[]; t: number; fps: number; w: number; h: number}> = ({items, t, fps, w, h}) =>
  items?.length ? <>{items.map((s, i) => <One key={i} s={s} t={t} fps={fps} w={w} h={h} />)}</> : null;
