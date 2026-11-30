// 3D Shorts (refs A/C/E): sound on what visibly happens. Every cue comes from a Blender spec action (episodes/<id>/blender/spec.json, the
// vocabulary in src/blender/spec.ts), timed by the action's `at` fraction of the beat, so a hammer clanks on the frame it lands.
// Called at mix time (src/pipeline/audio.ts), because the spec is written after `direct` in make3d.
import type {SfxCue, SfxKind} from './types.js';

type Action = {id: string; do: string; at: [number, number]};
type Beat = {move?: string; actions?: Action[]};
export type Spec3d = {objects: {id: string; part: string}[]; beats: Beat[]};

const SMALL = new Set(['nail', 'screw', 'nut', 'washer', 'rivet']);
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Pure: the action cues of beat `i` (seconds from the beat start), `dur` = the beat's length on the timeline. */
export function actionCues(spec: Spec3d, i: number, dur: number): SfxCue[] {
  const part = new Map(spec.objects.map(o => [o.id, o.part])), acts = spec.beats[i]?.actions ?? [];
  const out: SfxCue[] = [];
  let v = i * 7; // variant walks so neighbouring hits never repeat exactly
  const cue = (kind: SfxKind, a: number, b?: number) => out.push({t: r2(Math.max(0, a * dur)), kind, variant: v++ % 6, ...(b !== undefined ? {dur: r2(Math.max(0.15, (b - a) * dur))} : {})});
  if (i > 0 && spec.beats[i]?.move === 'whip') cue('whoosh', 0);
  const ends = (x: Action) => acts.filter(y => y !== x && y.do === 'move' && Math.abs(y.at[1] - x.at[1]) <= 0.05);
  for (const a of acts) {
    const p = part.get(a.id) ?? '', [s, e] = a.at;
    // a hammer stroke = the hammer's move/rotate ends together with the struck part's move (bl-rivet beat 1); the raise is silent
    if (p === 'hammer' && (a.do === 'rotate' || a.do === 'move') && ends(a).length) cue('clank', e);
    else if (a.do === 'shake' && (p === 'shakelines' || p === 'rivet_gun')) cue('rattle', s, e);
    else if (a.do === 'spin' && (p === 'nut' || p === 'screw')) cue('ratchet', s, e);
    else if (p === 'sparks' && e - s > 0.1 && a.do !== 'show' && a.do !== 'hide') cue('hiss', s, e);
    else if (a.do === 'cool') cue('hiss', s, Math.min(e, s + 0.25));
    else if (p === 'crack' && a.do === 'grow') cue('crack', s);
    else if (a.do === 'squash') cue('clank', s);
    else if (a.do === 'move' && SMALL.has(p) && e - s > 0.05 && !acts.some(h => part.get(h.id) === 'hammer' && Math.abs(h.at[1] - e) <= 0.05)) cue('clink', e);
  }
  // one sound per moment: identical kinds within 0.15 s merge (two rivets set together), clinks under a rattle or ratchet are inaudible
  // anyway (bl-rivet beat 3: a clink stacked on the nut's ratchet start was mud in the listen check)
  const sustained = out.filter(c => c.dur !== undefined && (c.kind === 'rattle' || c.kind === 'ratchet'));
  return out.sort((a, b) => a.t - b.t).filter((c, k, all) =>
    !all.slice(0, k).some(d => d.kind === c.kind && Math.abs(d.t - c.t) < 0.15) &&
    !(c.kind === 'clink' && sustained.some(r => c.t >= r.t && c.t <= r.t + r.dur!)));
}
