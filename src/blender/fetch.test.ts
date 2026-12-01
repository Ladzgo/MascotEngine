import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {appendCatalog, cover, ensureModel, guessHeight, inCatalog, rankModels, slug} from './fetch.js';
import {modelCredits} from './index.js';
import {PROPS, WORLDS, Plan} from './plan.js';
import type {Asset} from './assets.js';

test('fetch: query matching, licence filter and ranking (free licences only, name match before likes, no packs)', () => {
  assert.equal(slug('Perfume bottle!'), 'perfume_bottle');
  assert.deepEqual(['perfume bottle', 'glass jar', 'old leather shoes', 'flux capacitor'].map(guessHeight), [0.12, 0.15, 0.12, 0.3]);
  assert.equal(cover('perfume bottle', ['05 Parfum', 'perfume', 'bottles']), 1);
  assert.equal(cover('glass dropper', ['bottle']), 0);
  const m = (uid: string, name: string, lic: string, likes: number, faces = 5000) => ({uid, name, license: {slug: lic}, faceCount: faces, likeCount: likes});
  const r = rankModels('perfume', [m('a', 'Potion Bottle Pack', 'by', 900), m('b', 'perfume', 'by', 10), m('c', 'Bottle', 'by-nc', 999), m('d', 'thing', 'cc0', 30), m('e', 'perfume', 'by', 5, 900000)]);
  assert.deepEqual(r.map(x => x.uid), ['b', 'd']); // nc and a pack are out, a 900k-face mesh too; the named one first
});

test('fetch: the catalog grows by one hand-formatted line, an existing model is reused without a download', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cat-')), 'assets.json');
  fs.writeFileSync(f, '{\n  "_doc": "x",\n  "assets": [\n    {"name": "a", "kind": "model", "tags": [], "source": "polyhaven", "author": "x", "license": "CC0"}\n  ]\n}\n');
  appendCatalog({name: 'b', kind: 'model', tags: ['b'], height: 0.1, source: 'objaverse', author: 'y', license: 'CC-BY 4.0', fetched: {w: 0.05, worlds: ['lab']}}, f);
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual(j.assets.map((a: Asset) => a.name), ['a', 'b']);
  assert.equal(fs.readFileSync(f, 'utf8').split('\n').length, 8);
  assert.equal(inCatalog('perfume bottle')?.name, 'perfume_bottle');
  assert.equal(await ensureModel('perfume bottle', {fetcher: () => { throw new Error('no network in tests'); }}), 'perfume_bottle');
});

test('fetch: a fetched model is a prop kind in its world kit, and a CC-BY model it loads is credited', () => {
  assert.ok('perfume_bottle' in PROPS && (WORLDS.lab.kit as readonly string[]).includes('perfume_bottle'));
  assert.equal(Plan.parse({world: 'lab', sets: [{id: 's', stage: 'lab'}], props: [{id: 'p', kind: 'perfume_bottle', set: 's'}], beats: [{i: 1, focus: 'p', shot: 'close'}]}).props[0].kind, 'perfume_bottle');
  assert.throws(() => Plan.parse({sets: [{id: 's'}], props: [{id: 'p', kind: 'unicorn', set: 's'}], beats: [{i: 1, focus: 'p', shot: 'close'}]}));
  const credits = modelCredits({objects: [{id: 'p', part: 'asset', asset: 'perfume_bottle'}, {id: 'w', part: 'asset', asset: 'pocket_watch'}]});
  assert.equal(credits.length, 1); // the CC0 watch needs none
  assert.match(credits[0], /perfume bottle" by \S+ \(CC-BY 4\.0\) https:\/\/sketchfab\.com/);
});
