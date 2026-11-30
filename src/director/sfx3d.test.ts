import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actionCues, type Spec3d} from './sfx3d.js';

// trimmed from episodes/bl-rivet/blender/spec.json (beats 1, 2, 4, 5, 6)
const spec: Spec3d = {
  objects: [{id: 'hammer', part: 'hammer'}, {id: 'nail', part: 'nail'}, {id: 'shake1', part: 'shakelines'}, {id: 'sheetTop', part: 'box'}, {id: 'nut', part: 'nut'}, {id: 'sparks', part: 'sparks'}, {id: 'torch', part: 'torch'}, {id: 'bead', part: 'bead'}, {id: 'crack', part: 'crack'}],
  beats: [
    {actions: [{id: 'hammer', do: 'rotate', at: [0.44, 0.52]}, {id: 'nail', do: 'move', at: [0.49, 0.52]}, {id: 'hammer', do: 'rotate', at: [0.54, 0.64]}, {id: 'hammer', do: 'rotate', at: [0.66, 0.72]}, {id: 'nail', do: 'move', at: [0.69, 0.72]}, {id: 'hammer', do: 'move', at: [0.78, 0.98]}]},
    {actions: [{id: 'shake1', do: 'show', at: [0.03, 0.05]}, {id: 'shake1', do: 'shake', at: [0.05, 0.95]}, {id: 'sheetTop', do: 'shake', at: [0.05, 0.95]}, {id: 'nail', do: 'move', at: [0.12, 0.3]}]},
    {move: 'whip', actions: [{id: 'nut', do: 'spin', at: [0.04, 0.72]}, {id: 'nut', do: 'move', at: [0.74, 0.98]}]},
    {move: 'whip', actions: [{id: 'sparks', do: 'show', at: [0.08, 0.1]}, {id: 'sparks', do: 'spin', at: [0.12, 1]}, {id: 'torch', do: 'move', at: [0.12, 1]}]},
    {actions: [{id: 'bead', do: 'cool', at: [0, 0.25]}, {id: 'crack', do: 'grow', at: [0.12, 0.45]}]},
  ],
};

test('hammer strokes clank on the frame the nail moves; the raise and the exit are silent', () => {
  assert.deepEqual(actionCues(spec, 0, 4).map(c => [c.kind, c.t]), [['clank', 2.08], ['clank', 2.88]]);
});

test('shake = rattle for the whole shake; a nail clink inside the rattle is dropped', () => {
  assert.deepEqual(actionCues(spec, 1, 3), [{t: 0.15, kind: 'rattle', variant: 1, dur: 2.7}]);
});

test('whip whoosh at 0, nut spin ratchets, the falling nut clinks, sparks hiss, quench hiss + crack', () => {
  assert.deepEqual(actionCues(spec, 2, 3).map(c => [c.kind, c.t, c.dur]), [['whoosh', 0, undefined], ['ratchet', 0.12, 2.04], ['clink', 2.94, undefined]]);
  assert.deepEqual(actionCues(spec, 3, 2).map(c => c.kind), ['whoosh', 'hiss']);
  assert.deepEqual(actionCues(spec, 4, 4).map(c => c.kind), ['hiss', 'crack']);
  assert.deepEqual(actionCues({objects: [], beats: [{move: 'whip'}]}, 0, 3), [], 'no whoosh into the first beat');
});
