// Pattern interrupts on Shorts (ROADMAP-V2 A6.24): something changes every 3-5 s: a cut (scene start = angle change), a punch-in or an SFX.
import type {SceneDecision} from './types.js';

export const MAX_INTERRUPT_GAP = 5;
/** The director fills to this: snapCuts (beatSnap.ts) later lengthens a scene by up to 0.1 s (80 ms rounded up to frames), which must not open a > 5 s gap. */
export const FILL_GAP = MAX_INTERRUPT_GAP - 0.1;

/** Times (s, from scene start) that change the picture or the sound in one scene: its start, punch-ins, SFX cues. */
const sceneEvents = (s: Pick<SceneDecision, 'punchIns' | 'sfx'>) => [0, ...s.punchIns.map(p => p.t), ...s.sfx.map(c => c.t)];

/** Gaps longer than maxGap between interrupts over the whole video (absolute seconds). */
export function interruptGaps(scenes: Pick<SceneDecision, 'startSec' | 'durSec' | 'punchIns' | 'sfx'>[], maxGap = MAX_INTERRUPT_GAP): {at: number; len: number}[] {
  const ev = scenes.flatMap(s => sceneEvents(s).map(t => s.startSec + t)).sort((a, b) => a - b);
  const end = scenes.length ? scenes.at(-1)!.startSec + scenes.at(-1)!.durSec : 0, out: {at: number; len: number}[] = [];
  ev.push(end);
  for (let k = 1; k < ev.length; k++) if (ev[k] - ev[k - 1] > maxGap + 1e-6) out.push({at: ev[k - 1], len: ev[k] - ev[k - 1]});
  return out;
}

/** Punch-in times (s, from scene start) that close every gap > maxGap inside one scene: evenly spaced, so each piece is <= maxGap. */
export function fillInterrupts(s: Pick<SceneDecision, 'durSec' | 'punchIns' | 'sfx'>, maxGap = MAX_INTERRUPT_GAP): number[] {
  const ev = [...sceneEvents(s), s.durSec].sort((a, b) => a - b), out: number[] = [];
  for (let k = 1; k < ev.length; k++) {
    const len = ev[k] - ev[k - 1], n = Math.ceil(len / maxGap - 1e-6);
    for (let j = 1; j < n; j++) out.push(Math.round((ev[k - 1] + (len * j) / n) * 100) / 100);
  }
  return out;
}
