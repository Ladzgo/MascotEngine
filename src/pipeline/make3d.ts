// `npm run make3d -- <id>`: thin alias of the engine run (src/engine/make.ts, docs/ENGINE.md) for a style.format "3d" episode.
// The old step names still work for --from: draft=script, tts/direct=voice, blender=visuals, render=assemble, qa.
import fs from 'node:fs';
import path from 'node:path';
import {make, type MakeOpts, type StageName} from '../engine/make.js';
export {isFresh, planRun} from '../engine/make.js';

const ROOT = new URL('../../', import.meta.url).pathname;
export const STEP_ALIAS: Record<string, StageName> = {draft: 'script', tts: 'voice', direct: 'voice', blender: 'visuals', render: 'assemble', qa: 'qa'};
export const STEPS = Object.keys(STEP_ALIAS);

/** Studio stages by style.format: 3d gets the Blender render, commentary the source clip cut, before the first Remotion render; QA after the final one. */
export function withFormatStages<S extends string>(stages: S[], format?: string): S[] {
  const clip = format === '3d' ? 'blender' as S : format === 'commentary' ? 'clips' as S : null;
  const out = [...stages];
  const r = out.findIndex(s => s === 'preview' || s === 'final');
  if (clip && r >= 0 && !out.includes(clip)) out.splice(r, 0, clip);
  // every final gets qa (a soft stage: a warning, the video stays) - stock Shorts skipped it, so a one-click run never showed its score (e2e 12-02)
  const f = out.indexOf('final' as S);
  if (f >= 0 && !out.includes('qa' as S)) out.splice(f + 1, 0, 'qa' as S);
  return out;
}

const formatOf = (id: string) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes', id, 'episode.json'), 'utf8')).style?.format; } catch { return undefined; } };

export function make3d(id: string, o: Omit<MakeOpts, 'from'> & {from?: string} = {}): void {
  const f = formatOf(id);
  if (f !== undefined && f !== '3d' && !o.plan) throw new Error(`${id}: style.format is not "3d" (set it in episode.json, or use npm run make)`);
  make(id, {...o, from: o.from ? STEP_ALIAS[o.from] ?? (o.from as StageName) : undefined});
}
