/** Full-bleed beat boundaries, the way an editor cuts: a hard cut is the main cut; a camera move only where it carries meaning
 * (hook -> body whip, push-through into a new chapter, tilt onto a reveal), and never the same move on two boundaries in a row. */
const MOVES = ['cam_pan', 'cam_push', 'cam_tilt'];
const REVEAL = new Set(['big_number', 'chart', 'compare']);
export const REVEAL_GAP = 4; // a reveal move needs this many beats since the last move, so moves stay occasional

export function fbCuts(scenes: {type: string; chapter?: string}[], plans: {matchCut?: boolean}[]): string[] {
  const out: string[] = [];
  let lastMove = -99;
  scenes.forEach((s, i) => {
    let k = 'cut';
    if (i > 0 && !plans[i]?.matchCut) {
      if (s.chapter) k = 'cam_push';
      else if (i === 1 && scenes.length > 3) k = 'cam_pan';
      else if (REVEAL.has(s.type) && i - lastMove >= REVEAL_GAP) k = 'cam_tilt';
    }
    if (k !== 'cut' && out[i - 1] === k) k = MOVES[(MOVES.indexOf(k) + 1) % MOVES.length];
    if (k !== 'cut') lastMove = i;
    out.push(k);
  });
  return out;
}
