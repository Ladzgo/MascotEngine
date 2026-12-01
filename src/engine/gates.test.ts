import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {gateBlock, gatesFile, olderEngine, readGates, requireGate, writeGate} from './gates.js';

test('gates: write, read, require ok / failed / forced / stale', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gates-')), inp = path.join(dir, 'episode.json');
  fs.writeFileSync(inp, '{"a":1}');
  assert.deepEqual(readGates(dir), {});
  assert.throws(() => requireGate(dir, 'script', [inp]), /no gate yet/);

  const g = writeGate(dir, 'script', {problems: [], inputs: [inp]});
  assert.equal(g.ok, true);
  assert.equal(readGates(dir).script.inputsHash, g.inputsHash);
  assert.ok(fs.existsSync(gatesFile(dir)));
  assert.equal(requireGate(dir, 'script', [inp]).ok, true);

  assert.equal(requireGate(dir, 'script').ok, true); // the recorded inputs
  fs.writeFileSync(inp, '{"a":12}'); // size changes: stale
  assert.throws(() => requireGate(dir, 'script', [inp]), /stale/);
  assert.throws(() => requireGate(dir, 'script'), /stale/);

  writeGate(dir, 'voice', {problems: ['scene 2 has no words'], inputs: [inp]});
  assert.throws(() => requireGate(dir, 'voice', [inp]), /failed: scene 2 has no words/);
  const f = writeGate(dir, 'voice', {problems: ['scene 2 has no words'], inputs: [inp], force: true});
  assert.equal(f.forced, true);
  assert.equal(requireGate(dir, 'voice', [inp]).forced, true);
  assert.equal(Object.keys(readGates(dir)).join(), 'script,voice'); // other stages kept
  assert.equal(gateBlock(undefined, dir), 'no gate yet');
});

test('provenance: a gate records the engine git hash; another hash is a warning, never a block', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gates-')), inp = path.join(dir, 'episode.json');
  fs.writeFileSync(inp, '{}');
  const g = writeGate(dir, 'script', {problems: [], inputs: [inp]});
  assert.match(g.code ?? '', /^[0-9a-f]{4,}$/);
  assert.equal(olderEngine(g), null);
  const old = {...g, code: 'abc1234'};
  assert.match(olderEngine(old, 'def5678') ?? '', /older engine \(abc1234, now def5678\)/);
  assert.equal(olderEngine({...g, code: undefined}, 'def5678'), null, 'gates from before A1.3 carry no hash');
  assert.equal(gateBlock(old, dir), null);
});
