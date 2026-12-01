import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fit3d} from './formatFit.js';

test('fit3d: the model verdict routes, an AI error keeps 3D', async () => {
  assert.deepEqual(await fit3d('spices in the middle ages', async () => '{"fit3d": false, "why": "history, people"}'), {ok: false, missing: [], footage: true, why: 'history, people'});
  assert.equal((await fit3d('first person to discover alcohol', async () => '{"fit3d": false, "footage": false, "why": "prehistory"}')).footage, false);
  assert.equal((await fit3d('why manhole covers are round', async () => '{"fit3d": true, "why": "shape"}')).ok, true);
  assert.equal((await fit3d('x', async () => { throw new Error('quota'); })).ok, true);
  assert.equal((await fit3d('why manhole covers are round', async () => '{"fit3d": false, "why": "noise"}')).ok, true); // names a buildable object
  assert.equal((await fit3d('how to fold a kimono', async () => '{"fit3d": false, "objects": ["kimono"], "why": "no cloth model"}')).missing?.[0], 'kimono'); // not buildable, a fetch candidate
});
