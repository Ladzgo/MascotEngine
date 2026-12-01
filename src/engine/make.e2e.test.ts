// Integration: `make` end to end on a tiny stock-track fixture outside episodes/ (no TTS, no render, no LLM, no network).
// Stage commands are stubbed (they write the files the real tools write); the gates, the storyboard and the run model are the real code.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {make, STAGES} from './make.js';
import {readGates} from './gates.js';
import {approveBeat, buildStoryboard} from './storyboard.js';
import {scriptHash} from '../draft/meaning.js';

const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'make-e2e-')), 'zz-fixture'), b = path.join(dir, 'build'), ledger = path.join(dir, '..', 'ledger.json');
const lines = [
  'Why does your fridge hum all night long?',
  'Inside the back wall a small pump pushes a cold gas through thin copper pipes, and that steady motor is the sound you hear in the dark kitchen.',
  'The gas soaks up heat from your food, carries it outside the box, and dumps it into the warm room behind the fridge, again and again.',
  "That's why your fridge hums: it is always moving heat out of the box, so your milk stays cold.",
];
const scene = (narration: string, type: string) => ({type, emotion: 'explaining', emphasis: [], layout: 'center', camera: 'static', pose: 'neutral', narration});
fs.mkdirSync(b, {recursive: true});
fs.writeFileSync(path.join(dir, 'episode.json'), JSON.stringify({id: 'zz-fixture', title: 'Fridge hum', format: 'short', seed: 1, disclaimer: false, sources: [], scenes: lines.map(l => scene(l, 'title'))}, null, 2));
fs.writeFileSync(path.join(dir, 'sentence.json'), JSON.stringify({ok: true, hash: scriptHash(lines), summary: 'A fridge hums because its pump moves heat out.'}));

const n = lines.length, dur = 6, fin = path.join(b, 'zz-fixture-final.mp4');
const srtTime = (s: number) => `00:00:${String(Math.floor(s)).padStart(2, '0')},${String(Math.round((s % 1) * 1000)).padStart(3, '0')}`;
/** what each real tool writes, enough for its gate */
const fake: Record<string, () => void> = {
  tts: () => fs.writeFileSync(path.join(b, 'timings.json'), JSON.stringify({engine: 'silent', total: n * dur, scenes: lines.map((l, i) => ({start: i * dur, end: (i + 1) * dur, words: l.split(' ').map(w => ({w}))}))})),
  direct: () => fs.writeFileSync(path.join(b, 'decisions.json'), JSON.stringify({scenes: lines.map((_, i) => ({startSec: i * dur, durSec: dur, punchIns: [{t: dur / 2}], sfx: []}))})),
  stock: () => {}, // no beat asks for stock: like the real step, no stock.json is written
  storyboard: () => void buildStoryboard(dir, () => {}),
  render: () => {
    fs.writeFileSync(fin, 'not really a video');
    fs.writeFileSync(path.join(b, 'zz-fixture.srt'), ['Why does', 'your fridge', 'hum all night?'].map((t, i) => `${i + 1}\n${srtTime(i)} --> ${srtTime(i + 0.9)}\n${t}\n`).join('\n'));
  },
  qa: () => fs.writeFileSync(path.join(b, 'qa.json'), JSON.stringify({ok: true, file: fin, checks: [{name: 'speaking pace', ok: true, value: '200 wpm'}]})),
};
const ran: string[] = [];
const exec = (c: string[]) => {
  const key = c[1] === 'src/pipeline/cli.ts' ? c[2] : c[1] === 'src/engine/storyboard.ts' ? 'storyboard' : c[1] === 'scripts/qa/qa.ts' ? 'qa' : c[1] === 'scripts/qa/meaning.ts' ? 'meaning' : c.join(' ');
  if (key === 'meaning') { ran.push(key); return 1; } // the one-sentence judge needs an LLM: offline it fails and writes nothing
  if (!fake[key]) throw new Error(`unexpected command: ${c.join(' ')}`);
  ran.push(key); fake[key]();
  return 0;
};
const run = (o: {plan?: boolean} = {}) => { ran.length = 0; const log: string[] = []; make(dir, {exec, ledger, log: m => log.push(m), engine: 'silent', ...o}); return log; };

test.after(() => fs.rmSync(path.dirname(dir), {recursive: true, force: true}));

test('make e2e: stops at the storyboard, resumes after approval, then nothing re-runs', () => {
  // 1st run: script (verdict cached) -> voice -> storyboard, which waits for a human
  assert.throws(() => run(), /storyboard gate failed[\s\S]*beat 1: not reviewed/);
  assert.deepEqual(ran, ['tts', 'direct', 'stock', 'storyboard']);
  let g = readGates(dir);
  assert.deepEqual(Object.keys(g), ['script', 'voice', 'storyboard']);
  assert.equal(g.script.ok, true, g.script.problems.join('; '));
  assert.equal(g.voice.ok, true, g.voice.problems.join('; '));
  assert.equal(g.storyboard.ok, false);
  assert.equal(g.storyboard.problems.length, n);

  // the Studio Render step approves every beat; make re-checks the storyboard (no new stills) and runs on
  approveBeat(dir, 'all');
  run();
  assert.deepEqual(ran, ['render', 'qa']);
  g = readGates(dir);
  assert.deepEqual(Object.keys(g), [...STAGES]);
  for (const s of STAGES) assert.equal(g[s].ok, true, `${s}: ${g[s].problems.join('; ')}`);
  assert.ok(fs.existsSync(ledger), 'qa gate wrote the score card to the given ledger');

  // 3rd run: everything is up to date (regression: a stock episode without stock.json re-rendered on every make)
  const log = run();
  assert.deepEqual(ran, []);
  assert.equal(log.filter(l => / skip \(up to date, gate ok\)/.test(l)).length, STAGES.length, log.join('\n'));

  // --plan writes nothing
  const before = fs.readFileSync(path.join(b, 'gates.json'), 'utf8');
  run({plan: true});
  assert.deepEqual(ran, []);
  assert.equal(fs.readFileSync(path.join(b, 'gates.json'), 'utf8'), before);

  // a script edit makes every later stage stale again, in order
  const ep = JSON.parse(fs.readFileSync(path.join(dir, 'episode.json'), 'utf8'));
  ep.scenes[3].narration = "That's why your fridge hums: it moves heat out of the box all night, so your milk stays cold.";
  fs.writeFileSync(path.join(dir, 'episode.json'), JSON.stringify(ep));
  assert.throws(() => run(), /script gate failed[\s\S]*meaning\.ts .* failed \(exit 1\)[\s\S]*one-sentence verdict is for an older script/);
  assert.deepEqual(ran, ['meaning']);
  assert.match(run({plan: true}).join('\n'), /script: would run tsx scripts\/qa\/meaning\.ts/);
});
