// Self-heal table for a failed run stage (Studio queue + the engine's `make` stage): read the stage's log, decide one fix to try
// before the run stops. Pure (log text in, fix out) so every rule has a test. The Studio tries each stage's heal at most once.

/** why: shown in the job log; args: appended to the stage command; env: added to its environment; pre: a pipeline/cli.ts command run first. */
export type Heal = {why: string; args?: string[]; env?: Record<string, string>; pre?: string[]};

const REMOTE = /remote Blender failed|scp (spec|result) failed|remote (unpack|mkdir) failed|tar failed/;
const PLAN_LINT = /kept plan fails the lint gate|3D plan failed the lint gate/;

export function healFor(stage: string, log: string, id: string, threeD = false): Heal | null {
  if (REMOTE.test(log) && (stage === 'blender' || stage === 'make')) return {why: 'the PC render failed: rendering on this Mac instead', env: {BLENDER_REMOTE: ''}};
  if (PLAN_LINT.test(log)) {
    if (stage === 'blender') return {why: 'the 3D plan broke the rules: planning it again', args: ['--replan']};
    if (stage === 'make') return {why: 'the 3D plan broke the rules: planning it again', pre: ['blender', id, '--plan-only']};
  }
  if (stage === 'blender' && /Blender failed \(/.test(log)) return {why: 'Blender crashed: trying once more (frames already rendered are kept)'};
  if (stage === 'final' && /render --final refused: visuals gate failed/.test(log)) {
    // commentary: two beats on the same source moment - the cutter now steps around moments already used, so one re-cut fixes it (e2e 12-02)
    if (!threeD && /reuses source footage/.test(log)) return {why: 'two beats played the same moment of the source video: cutting the clips again', pre: ['clips', id]};
    if (!threeD) return null; // other stock / commentary problems: the refusal names the beats to swap
    const probs = log.split('\n').filter(l => /^\s+- /.test(l));
    // only missing / short clips: render them again; a blank, frozen or rule-breaking beat needs a new plan
    const replan = !probs.length || probs.some(p => !/clip missing|cover/.test(p));
    return {why: `the 3D clips failed the visuals check: ${replan ? 'planning and rendering them again' : 'rendering them again'}`, pre: ['blender', id, ...(replan ? ['--replan'] : [])]};
  }
  // a broken render chunk (crash mid-render, truncated mp4) poisons the cache: one clean render
  if ((stage === 'preview' || stage === 'final') && !/refused/.test(log) && /Error|failed/i.test(log)) return {why: 'the render failed: rendering again without the chunk cache', env: {RENDER_CACHE: '0'}};
  return null;
}

/** Stages whose failure leaves the finished video in place: a warning, the run goes on. */
export const SOFT_STAGES = new Set(['qa', 'shorts', 'thumbnail']);

/** The one line that says why a stage failed: a refusal (+ its first listed problems), else the thrown Error line, else the last line
 *  that is not progress, a stack frame or the "Node.js vX" footer. */
export function failReason(lines: string[], code: number | null): string {
  const ls = lines.filter(l => !/^render \d+%/.test(l)), r = ls.map(l => /refused: /.test(l)).lastIndexOf(true);
  if (r >= 0) { const probs = ls.slice(r + 1).filter(l => /^\s+- /.test(l)).map(l => l.trim().slice(2)).slice(0, 3); return [ls[r].replace(/:$/, ''), ...probs].join('; '); }
  return ls.filter(l => /^\w*Error: /.test(l)).at(-1)?.replace(/^\w*Error: /, '') ?? ls.filter(l => !/^Node\.js v|^\s+at |^\s*\^\s*$/.test(l)).at(-1) ?? `exit ${code}`;
}

/** A failed `make` in plain words: the storyboard stop is a wait for the user, a failed gate lists its first problems. */
export function makeMessage(log: string): string | null {
  const m = /\[make\] (\w+) gate failed/.exec(log);
  if (!m) return null;
  const probs = log.split('\n').filter(l => /^\s+- /.test(l)).map(l => l.trim().slice(2)).slice(0, 3);
  if (m[1] === 'storyboard') return 'The storyboard waits for your approval: in Render > Engine panel approve the stills (or Approve all), then press Make video again.';
  return `${m[1]} gate failed: ${probs.join('; ') || 'see build/gates.json'}. Fix that and press Make video again (it resumes at ${m[1]}).`;
}
