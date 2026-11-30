// Engine v2 tracks (docs/ENGINE.md): every format runs the same stages; a track only supplies how its script is drafted and its visuals step.
import path from 'node:path';

export type TrackName = '3d' | 'commentary' | 'stock';
/** style.format -> track: 3d = Blender, commentary = cut CC BY source clips, anything else = licensed stock / procedural full-bleed. */
export const trackOf = (format?: string): TrackName => (format === '3d' ? '3d' : format === 'commentary' ? 'commentary' : 'stock');

export type Visuals = {inputs: string[]; outputs: string[]; cmds: string[][]};
export type Track = {
  /** the drafter command when episode.json does not exist yet and a topic was given */
  draft: (topic: string, id: string) => string[];
  visuals: (id: string, epDir: string, o: {force?: boolean; scenes: number}) => Visuals;
};

export const TRACKS: Record<TrackName, Track> = {
  '3d': {
    draft: (topic, id) => ['tsx', 'src/draft/script3d.ts', topic, '--id', id], // episode.json + lines.json (see per line) + sentence.json
    visuals: (id, d, o) => ({
      // a later --preview run re-cuts the beats at 50 %: blender-preview.mp4 newer than blender-final.mp4 makes this step stale again
      inputs: [path.join(d, 'build', 'decisions.json'), path.join(d, 'blender', 'spec.json'), path.join(d, 'build', 'blender-preview.mp4')],
      outputs: [path.join(d, 'build', 'blender-final.mp4'), ...Array.from({length: o.scenes}, (_, i) => path.join(d, 'blender', `beat-${String(i + 1).padStart(2, '0')}.mp4`))],
      cmds: [['tsx', 'src/blender/cli.ts', id, ...(o.force ? ['--force'] : [])]],
    }),
  },
  commentary: {
    draft: (topic, id) => ['tsx', 'src/commentary/cli.ts', topic, '--id', id, '--script-only'],
    visuals: (id, d) => ({
      inputs: ['build/decisions.json', 'lines.json', 'shotlist.json', 'source.json'].map(f => path.join(d, f)),
      outputs: [path.join(d, 'stock.json')],
      cmds: [['tsx', 'src/pipeline/cli.ts', 'clips', id]],
    }),
  },
  stock: {
    draft: (topic, id) => ['tsx', 'src/draft/cli.ts', topic, '--id', id],
    // no stock.json when no beat asks for stock: the step then always runs, and is a no-op
    visuals: (id, d) => ({inputs: [path.join(d, 'episode.json')], outputs: [path.join(d, 'stock.json')], cmds: [['tsx', 'src/pipeline/cli.ts', 'stock', id]]}),
  },
};
