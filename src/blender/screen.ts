// Read-only helper for the 2D graphics layer (src/director): where a 3D beat's focus box sits on screen and how big it is.
// New file on purpose (lane A reads, lane C owns spec.ts/plan.ts): it only combines spec.ts's focusAt + project + screenCover.
import {focusAt, project, screenCover, type SpecBeat} from './spec.js';

/** The focus box of a spec beat at beat progress u: centre as 0-1 frame coords (x right, y down), its share of the frame height,
 *  and whether the centre is in frame. undefined when the beat has no focus box or it sits behind the camera. */
export function focusOnScreen(b: Pick<SpecBeat, 'shot' | 'focus' | 'focus_id' | 'actions'>, u = 0.5): {x: number; y: number; h: number; in: boolean} | undefined {
  if (!b.focus) return undefined;
  const box = focusAt(b, u), c = project(b.shot, [0, 1, 2].map(j => (box[0][j] + box[1][j]) / 2) as [number, number, number], u);
  if (!c) return undefined;
  const r = (v: number) => Math.round(v * 1000) / 1000, cov = screenCover(b.shot, box, u);
  return {x: r((c[0] + 1) / 2), y: r((1 - c[1]) / 2), h: r(cov.h), in: cov.in};
}
