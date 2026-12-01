import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {kindOf, main} from './e2e-runs.js';

test('e2e-runs --dry: drives make -> draft -> preview -> full run like the UI; a failed draft is reported with its kind', async () => {
  const report = `${os.tmpdir()}/e2e-report-${process.pid}.json`;
  try {
    const rows = await main(['--dry', '--port', String(5800 + (process.pid % 1000)), '--limit', '2', '--report', report]);
    assert.equal(rows.length, 3);
    for (const r of rows.slice(0, 2)) { assert.ok(r.ok, `${r.topic}: ${r.error}`); assert.equal(r.stage, 'done'); assert.ok(r.id); }
    const bad = rows[2];
    assert.equal(bad.ok, false); assert.equal(bad.stage, 'script'); assert.match(bad.error!, /outline failed/); assert.match(bad.kind!, /^draft-llm/);
    assert.equal(JSON.parse(fs.readFileSync(report, 'utf8')).total, 3);
  } finally { fs.rmSync(report, {force: true}); }
});

test('kindOf: every known failure maps to a self-heal or plain message, the rest is unknown', () => {
  assert.match(kindOf('The storyboard waits for your approval: ...')!, /^storyboard/);
  assert.match(kindOf('final failed: render --final refused: visuals gate failed; beat 3: clip missing')!, /^visuals-gate/);
  assert.match(kindOf('The free cloud AI quota for today is used up.')!, /^llm-quota/);
  assert.equal(kindOf('something new'), 'unknown');
  assert.equal(kindOf(null), null);
});
