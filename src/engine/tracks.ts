// Engine v2 tracks (docs/ENGINE.md): every format runs the same stages; a track only supplies how its script is drafted and its visuals step.
import fs from 'node:fs';
import path from 'node:path';

export type TrackName = '3d' | 'commentary' | 'stock';
/** style.format -> track: 3d = Blender, commentary = cut CC BY source clips, anything else = licensed stock / procedural full-bleed. */
export const trackOf = (format?: string): TrackName => (format === '3d' ? '3d' : format === 'commentary' ? 'commentary' : 'stock');

/** fresh: overrides the file-time rule (a check-only step has no output of its own) */
export type Visuals = {inputs: string[]; outputs: string[]; cmds: string[][]; fresh?: () => boolean};
export type Track = {
  /** the drafter command when episode.json does not exist yet and a topic was given */
  draft: (topic: string, id: string) => string[];
  visuals: (id: string, epDir: string, o: {force?: boolean; scenes: number}) => Visuals;
  /** cheap stills per beat for human approval before visuals; clip tracks choose their clips here (their visuals step is then a check) */
  storyboard: (id: string, epDir: string) => Visuals;
};

const board = (d: string) => path.join(d, 'build', 'storyboard', 'storyboard.json');
const stills = (id: string) => ['tsx', 'src/engine/storyboard.ts', id];

export const TRACKS: Record<TrackName, Track> = {
  '3d': {
    draft: (topic, id) => ['tsx', 'src/draft/script3d.ts', topic, '--id', id], // episode.json + lines.json (see per line) + sentence.json
    visuals: (id, d, o) => ({
      // a later --preview run re-cuts the beats at 50 %: blender-preview.mp4 newer than blender-final.mp4 makes this step stale again
      inputs: [path.join(d, 'build', 'decisions.json'), path.join(d, 'blender', 'spec.json'), path.join(d, 'build', 'blender-preview.mp4')],
      outputs: [path.join(d, 'build', 'blender-final.mp4'), ...Array.from({length: o.scenes}, (_, i) => path.join(d, 'blender', `beat-${String(i + 1).padStart(2, '0')}.mp4`))],
      cmds: [['tsx', 'src/blender/cli.ts', id, ...(o.force ? ['--force'] : [])]],
    }),
    // plan.json, not spec.json: the visuals step rewrites spec.json (beat timings), which must not make the storyboard stale
    storyboard: (id, d) => ({
      inputs: [path.join(d, 'build', 'decisions.json'), path.join(d, 'blender', 'plan.json')],
      outputs: [board(d)],
      cmds: [...(fs.existsSync(path.join(d, 'blender', 'spec.json')) ? [] : [['tsx', 'src/blender/cli.ts', id, '--plan-only']]), stills(id)],
    }),
  },
  commentary: {
    draft: (topic, id) => ['tsx', 'src/commentary/cli.ts', topic, '--id', id, '--script-only'],
    visuals: (id, d) => ({...clipVisuals(d), cmds: []}),
    storyboard: (id, d) => ({inputs: clipVisuals(d).inputs, outputs: [board(d), path.join(d, 'stock.json')], cmds: [['tsx', 'src/pipeline/cli.ts', 'clips', id], stills(id)]}),
  },
  stock: {
    draft: (topic, id) => ['tsx', 'src/draft/cli.ts', topic, '--id', id],
    // the clips are chosen in the storyboard stage, so visuals is a check only (its gate goes stale when stock.json changes).
    // stock.json is no output: it is never written when no beat asks for stock (or the fetch fails), which re-ran storyboard -> qa (a full render) on every make
    visuals: (id, d) => ({inputs: [path.join(d, 'episode.json'), path.join(d, 'stock.json')], outputs: [], cmds: [], fresh: () => true}),
    storyboard: (id, d) => ({inputs: [path.join(d, 'episode.json'), path.join(d, 'stock.json')], outputs: [board(d)], cmds: [['tsx', 'src/pipeline/cli.ts', 'stock', id], stills(id)]}),
  },
};

function clipVisuals(d: string) {
  return {inputs: ['build/decisions.json', 'lines.json', 'shotlist.json', 'source.json'].map(f => path.join(d, f)), outputs: [path.join(d, 'stock.json')]};
}
