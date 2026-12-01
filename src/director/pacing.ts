// Retention pacing lint + auto-fix for full-bleed Shorts (user 12-01, "pro level"): the picture changes every 1.2-2.5 s, a pattern
// interrupt lands around the middle (40-60 % of the video), the last beat loops back to the hook. Runs on the director's decisions
// after every beat is placed; fixes in place and returns what it changed (printed by direct). Pure.
import type {SceneDecision} from './types.js';

export const PACE = {maxStill: 2.5, midLo: 0.4, midHi: 0.6} as const;
const MOVES = new Set(['cam_pan', 'cam_push', 'cam_tilt', 'whip', 'zoom_through', 'light_leak', 'slide', 'circle_reveal']);

/** Times (s from scene start) where the picture visibly changes inside a beat: its start, overlays, stickers, punch-ins. */
const changes = (d: SceneDecision) => [0, ...(d.overlay ? [d.overlay.at] : []), ...(d.stickers ?? []).map(s => s.at), ...d.punchIns.map(p => p.t)].sort((a, b) => a - b);

export function pacingFix(ds: SceneDecision[], o: {endCardText?: string} = {}): string[] {
  const fixes: string[] = [];
  // 1. never longer than maxStill without a change: a soft punch-in at the middle of the longest still stretch
  for (const d of ds) {
    for (let guard = 0; guard < 4; guard++) {
      const c = [...changes(d), d.durSec];
      let best = -1, len = 0;
      for (let k = 1; k < c.length; k++) if (c[k] - c[k - 1] > len) { len = c[k] - c[k - 1]; best = k; }
      if (len <= PACE.maxStill) break;
      const t = Math.round(((c[best - 1] + c[best]) / 2) * 1000) / 1000;
      d.punchIns.push({t, scale: 1.06, dur: 0.6}); d.punchIns.sort((a, b) => a.t - b.t);
      fixes.push(`beat ${d.index + 1}: ${len.toFixed(1)} s with no change -> punch-in at ${t} s`);
    }
  }
  // 2. a pattern interrupt (a camera-move cut or a sticker) starting 40-60 % into the video
  const total = ds.length ? ds.at(-1)!.startSec + ds.at(-1)!.durSec : 0, lo = total * PACE.midLo, hi = total * PACE.midHi;
  const inMid = (t: number) => t >= lo && t <= hi;
  const has = ds.some(d => (d.index > 0 && MOVES.has(d.cut ?? '') && inMid(d.startSec)) || (d.stickers ?? []).some(s => inMid(d.startSec + s.at)));
  if (!has && total > 8) {
    const d = ds.filter(x => x.index > 0 && inMid(x.startSec)).sort((a, b) => Math.abs(a.startSec - total / 2) - Math.abs(b.startSec - total / 2))[0];
    if (d) {
      d.cut = d.cut && d.cut !== 'cut' && ds[d.index - 1]?.cut !== 'whip' ? d.cut : 'whip';
      if (!d.sfx.some(c => c.t === 0 && c.kind === 'whoosh')) d.sfx.unshift({t: 0, kind: 'whoosh', variant: 1});
      fixes.push(`no pattern interrupt at 40-60 %: beat ${d.index + 1} cuts in with a ${d.cut}`);
    }
  }
  // 3. the last beat loops into the first: the hook's key word comes back (end card)
  const last = ds.at(-1);
  if (last && !last.endCard && o.endCardText && last.durSec > 1.2) { last.endCard = {text: o.endCardText, at: Math.round((last.durSec - 1.1) * 1000) / 1000}; fixes.push('last beat: loop end card added'); }
  return fixes;
}
