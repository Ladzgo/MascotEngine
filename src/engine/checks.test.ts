import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {VOICE_LIMITS, assembleCheck, captionProblems, clipProblems, commentaryProblems, clipStats, finalFile, parseStats, parseTake, qaCheck, scriptCheck, takeStats, visualsCheck, voiceCheck, type TakeStats} from './checks.js';
import {scriptHash} from '../draft/meaning.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'checks-'));
/** tiny lavfi clip: color = flat, testsrc = moving pattern, a looped still frame = frozen */
const clip = (name: string, src: string, dur: number, extra: string[] = []) => {
  const f = path.join(tmp, name);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...extra, '-f', 'lavfi', '-i', `${src}${src.includes('=') ? ':' : '='}size=96x160:rate=30`, '-t', String(dur), '-pix_fmt', 'yuv420p', f]);
  assert.equal(r.status, 0, String(r.stderr));
  return f;
};
const moving = clip('moving.mp4', 'testsrc', 2);
const flat = clip('flat.mp4', 'color=c=0x334455', 2);
const frozen = (() => { const f = path.join(tmp, 'frozen.mp4'); spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=96x160:rate=30', '-vf', 'trim=end_frame=1,loop=loop=-1:size=1,setpts=N/30/TB', '-t', '2', '-pix_fmt', 'yuv420p', f]); return f; })();

test('clipStats: moving test pattern vs flat colour vs frozen still', () => {
  const m = clipStats(moving), c = clipStats(flat), z = clipStats(frozen);
  assert.ok(Math.abs(m.dur - 2) < 0.1);
  assert.equal(m.flat, 0);
  assert.ok(m.stillRun < 0.5, `moving stillRun ${m.stillRun}`);
  assert.equal(c.flat, 1);
  assert.ok(z.stillRun >= 1.5, `frozen stillRun ${z.stillRun}`);
  assert.equal(z.flat, 0);
});

test('clipProblems: missing, short, flat, frozen', () => {
  assert.deepEqual(clipProblems(1, moving, 1.9, {exact: true}), []);
  assert.match(clipProblems(1, moving, 3, {exact: true})[0], /does not cover the beat/);
  assert.deepEqual(clipProblems(1, moving, 3, {exact: false}), []);
  assert.match(clipProblems(2, flat, 2, {exact: true}).join(), /blank\/flat/);
  assert.match(clipProblems(3, frozen, 2, {exact: true}).join(), /frozen still/);
  assert.match(clipProblems(4, path.join(tmp, 'nope.mp4'), 2, {exact: true})[0], /clip missing/);
});

test('parseStats: frame 0 YDIF is ignored, still run in seconds', () => {
  const f = (d: number) => `frame:0 pts:0 pts_time:0\nlavfi.signalstats.YLOW=20\nlavfi.signalstats.YHIGH=200\nlavfi.signalstats.YDIF=${d}\n`;
  assert.deepEqual(parseStats([0, 5, 0, 0, 0, 5].map(f).join(''), 6), {flat: 0, stillRun: 0.5});
});

test('visualsCheck: every beat clip from stock.json; stock track only beats with stock', () => {
  const ep = path.join(tmp, 'ep'), assets = path.join(tmp, 'assets');
  fs.mkdirSync(path.join(ep, 'build'), {recursive: true}); fs.mkdirSync(path.join(assets, 'stock-cache'), {recursive: true});
  fs.copyFileSync(moving, path.join(assets, 'stock-cache/a.mp4')); fs.copyFileSync(flat, path.join(assets, 'stock-cache/b.mp4'));
  fs.writeFileSync(path.join(ep, 'episode.json'), JSON.stringify({scenes: [{narration: 'one'}, {narration: 'two', stock: 'x'}, {narration: 'three'}]}));
  fs.writeFileSync(path.join(ep, 'build/decisions.json'), JSON.stringify({scenes: [{durSec: 1.9}, {durSec: 2}, {durSec: 1}]}));
  const cc = {license: 'CC BY 3.0 (YouTube Creative Commons)', author: 'Chan', pageUrl: 'https://youtu.be/x'};
  fs.writeFileSync(path.join(ep, 'stock.json'), JSON.stringify({items: [{scene: 0, file: 'stock-cache/a.mp4', kind: 'video', ...cc}, {scene: 1, file: 'stock-cache/b.mp4', kind: 'video', ...cc}]}));
  const c = visualsCheck(ep, {track: 'commentary', assetsDir: assets});
  assert.deepEqual(c.problems.map(p => p.split(':')[0]), ['beat 2', 'beat 3']);
  assert.ok(c.inputs.includes(path.join(assets, 'stock-cache/a.mp4')));
  assert.deepEqual(visualsCheck(ep, {track: 'stock', assetsDir: assets}).problems.map(p => p.split(':')[0]), ['beat 2']);
  assert.match(visualsCheck(ep, {track: '3d', assetsDir: assets}).problems.join(), /plan\.json missing/);
  // stock: a beat with no licensed match re-crops the nearest shot (warning); commentary still needs every beat
  fs.writeFileSync(path.join(ep, 'episode.json'), JSON.stringify({scenes: [{narration: 'one'}, {narration: 'two'}, {narration: 'three', stock: 'y'}]}));
  const s = visualsCheck(ep, {track: 'stock', assetsDir: assets});
  assert.deepEqual(s.problems, []);
  assert.match(s.warnings!.join(), /beat 3: no licensed clip matched/);
});

test('commentaryProblems: shot/footage reuse, licence + credit, average cut vs cutSec, motion peaks, checked source', () => {
  const ep = path.join(tmp, 'cmq'), media = path.join(tmp, 'media');
  fs.mkdirSync(ep, {recursive: true}); fs.mkdirSync(path.join(media, 'ok'), {recursive: true}); fs.mkdirSync(path.join(media, 'bad'), {recursive: true});
  fs.writeFileSync(path.join(media, 'ok', 'checked'), 'Creative Commons\n');
  fs.writeFileSync(path.join(ep, 'lines.json'), JSON.stringify({lines: [{shots: [1, 2]}, {shots: [3]}]}));
  fs.writeFileSync(path.join(ep, 'source.json'), JSON.stringify({videoId: 'ok'}));
  const cc = {license: 'CC BY 3.0 (YouTube Creative Commons)', author: 'Chan', pageUrl: 'https://youtu.be/ok'};
  const good = [{scene: 0, ...cc, cuts: [{start: 1, len: 1.2, motion: 9, peak: 10}, {start: 3, len: 1.1, motion: 8, peak: 8}]}, {scene: 1, ...cc, cuts: [{start: 6, len: 1.3, motion: 7, peak: 7}]}];
  assert.deepEqual(commentaryProblems(ep, good, {cutSec: 1.2, mediaDir: media}), {problems: [], warnings: [], inputs: [path.join(ep, 'lines.json'), path.join(ep, 'source.json')]});

  fs.writeFileSync(path.join(ep, 'lines.json'), JSON.stringify({lines: [{shots: [1, 2]}, {shots: [2]}]}));
  fs.writeFileSync(path.join(ep, 'source.json'), JSON.stringify([{videoId: 'ok'}, {videoId: 'bad'}, {videoId: 'gone'}]));
  const bad = [{scene: 0, ...cc, license: 'CC BY-NC 4.0', cuts: [{start: 1, len: 3, motion: 2, peak: 10}]}, {scene: 1, license: 'CC0', cuts: [{start: 2, len: 3}]}];
  const r = commentaryProblems(ep, bad, {cutSec: 1.2, mediaDir: media});
  assert.deepEqual(r.problems.map(p => p.replace(/:.*|\(.*/, '').trim()), ['beat 2', 'beat 1', 'beat 2', 'beat 2', 'cuts too slow', 'source bad']);
  assert.match(r.problems.join('\n'), /shot 2 reused[\s\S]*not CC BY[\s\S]*no credit[\s\S]*reuses source footage/);
  assert.match(r.warnings.join('\n'), /off the motion peak[\s\S]*without a motion profile[\s\S]*gone: not downloaded/);
  assert.match(commentaryProblems(ep, [{scene: 0, ...cc}], {cutSec: 1.2, mediaDir: media}).warnings.join(), /no cut data/);
  assert.match(commentaryProblems(ep, [{scene: 0, ...cc, license: 'CC BY-SA 4.0'}], {cutSec: 1.2, mediaDir: media}).problems.join(), /not CC BY/);
});

test('commentaryProblems: A5.21 warns when beat 1 (the hook) opens on a weak or below-median shot', () => {
  const ep = path.join(tmp, 'cmstop'), cc = {license: 'CC BY 3.0', author: 'Chan', pageUrl: 'https://youtu.be/ok'};
  fs.mkdirSync(ep, {recursive: true});
  const run = (stops: number[]) => commentaryProblems(ep, stops.map((stop, scene) => ({scene, ...cc, stop, cuts: [{start: scene * 2, len: 1.2}]})), {cutSec: 1.2, mediaDir: tmp}).warnings.filter(w => /hook/.test(w));
  assert.deepEqual(run([6, 4, 5]), []);
  assert.match(run([2, 6, 5]).join(), /beat 1 \(hook\) opens on a weak shot: stop 2/);
  assert.match(run([4, 6, 5, 7]).join(), /median beat 6/);
});

const epDir = (name: string, lines: string[], extra: object = {}, scene: object = {}) => {
  const d = path.join(tmp, name);
  fs.mkdirSync(path.join(d, 'build'), {recursive: true});
  fs.writeFileSync(path.join(d, 'episode.json'), JSON.stringify({id: name, title: 't', scenes: lines.map(narration => ({type: 'talk', narration, ...scene})), ...extra}));
  return d;
};
const withVerdict = (d: string, lines: string[]) => fs.writeFileSync(path.join(d, 'sentence.json'), JSON.stringify({ok: true, hash: scriptHash(lines)}));
const stockQ = {stock: {query: 'airplane window'}};

test('scriptCheck: verdict for this script, slop, unsourced numbers', () => {
  const lines = ['Why are windows round?', 'Corners crack after 9000 flights.', 'Round ones spread the stress.'];
  const d = epDir('s1', lines, {}, stockQ);
  assert.match(scriptCheck(d).problems.join(), /no one-sentence verdict/);
  fs.writeFileSync(path.join(d, 'sentence.json'), JSON.stringify({ok: false, why: 'no single takeaway', hash: scriptHash(lines)}));
  assert.match(scriptCheck(d).problems.join(), /one-sentence check failed/);
  fs.writeFileSync(path.join(d, 'sentence.json'), JSON.stringify({ok: true, hash: 'old'}));
  assert.match(scriptCheck(d).problems.join(), /older script/);
  fs.writeFileSync(path.join(d, 'sentence.json'), JSON.stringify({ok: true, hash: scriptHash(lines)}));
  assert.deepEqual(scriptCheck(d).problems, ['line 2: number with no source (episode.json "sources")']);
  fs.writeFileSync(path.join(d, 'lines.json'), JSON.stringify({lines: [{}, {source: 'https://en.wikipedia.org/wiki/X'}, {}]}));
  assert.deepEqual(scriptCheck(d).problems, []);
  const s = epDir('s2', ['Let\'s dive into windows.', 'Round.'], {style: {format: '3d', shape: 'backfire_chain'}});
  assert.ok(scriptCheck(s).problems.filter(p => !/visual intent/.test(p)).every(p => /^line 1: stock phrase .*dive into/.test(p))); // comedy: no verdict needed
});

test('scriptCheck A2: hook, visual intent per track, payoff warning, facts numbers, Shorts pace', () => {
  const slow = ['Today we look at why all airplane windows are round.', 'Square corners crack.', 'Round ones spread the stress.'];
  const a = epDir('h1', slow, {}, stockQ); withVerdict(a, slow);
  assert.deepEqual(scriptCheck(a).problems, ['hook: 10 words, max 9 ("Today we look at why all airplane windows are round.")', 'hook: slow intro ("Today we look at why all airplane windows are round."): open on the claim, question or conflict']);
  const flat = ['Airplane windows are round.', 'Square corners crack.', 'Bananas are yellow fruit.'];
  const b = epDir('h2', flat, {}, stockQ); withVerdict(b, flat);
  const cb = scriptCheck(b);
  assert.deepEqual(cb.problems, []);
  assert.equal(cb.warnings?.length, 2); // hook with no question/conflict, ending that does not echo the hook
  // 3d needs lines.json "see" per line; commentary needs "shots"
  const c = epDir('v3d', flat, {style: {format: '3d'}}); withVerdict(c, flat);
  assert.deepEqual(scriptCheck(c).problems.map(p => p.split(':')[0]), ['line 1', 'line 2', 'line 3']);
  fs.writeFileSync(path.join(c, 'lines.json'), JSON.stringify({lines: [{see: 'jet window'}, {see: 'crack grows'}, {}]}));
  assert.deepEqual(scriptCheck(c).problems, ['line 3: no visual intent (lines.json "see"): "Bananas are yellow fruit."']);
  const m = epDir('vcm', flat, {style: {format: 'commentary'}}); withVerdict(m, flat);
  fs.writeFileSync(path.join(m, 'lines.json'), JSON.stringify({lines: [{shots: [1]}, {shots: [2]}, {shots: []}]}));
  assert.deepEqual(scriptCheck(m).problems.map(p => p.split(':')[0]), ['line 3']);
  // facts.json: a number the facts do not back is a problem even with episode sources
  const fl = ['Why are windows round?', 'Corners crack after 9000 flights.', 'Round ones spread the stress.'];
  const f = epDir('f1', fl, {sources: ['https://x.org']}, stockQ); withVerdict(f, fl);
  fs.writeFileSync(path.join(f, 'facts.json'), JSON.stringify({facts: [{text: 'x', numbers: [1954]}]}));
  assert.deepEqual(scriptCheck(f).problems, ['line 2: number 9000 is not in facts.json']);
  fs.writeFileSync(path.join(f, 'facts.json'), JSON.stringify({facts: [{text: 'x', numbers: [9000]}]}));
  assert.deepEqual(scriptCheck(f).problems, []);
  // Shorts pace: 3 short lines at 190 wpm (footage default) = 20 s floor, far under 2.6 words/s; a planned 250 wpm explainer is too fast
  const p = epDir('p1', fl, {format: 'short', sources: ['https://x.org']}, stockQ); withVerdict(p, fl);
  assert.match(scriptCheck(p).problems.join(), /^pace: 15 spoken words in 20 s = 0\.75 words\/s at 190 wpm/);
  const long = Array.from({length: 20}, (_, i) => `Round window ${['one', 'two', 'three'][i % 3]} spreads the cabin stress evenly.`);
  const q = epDir('p2', long, {format: 'short', style: {format: 'footage', wpm: 250}}, stockQ); withVerdict(q, long);
  assert.match(scriptCheck(q).problems.join(), /pace: .* words\/s at 250 wpm, footage Shorts need 2\.6-3\.2/);
  const ok = epDir('p3', long, {format: 'short', style: {format: 'footage', wpm: 185}}, stockQ); withVerdict(ok, long);
  assert.deepEqual(scriptCheck(ok).problems.filter(x => x.startsWith('pace')), []);
});

test('voiceCheck: wide videos get the qa duration range (45 s - 20 min), not the Shorts 20-60 s', () => {
  const d = epDir('vw', ['a b', 'c d'], {format: 'wide'});
  fs.writeFileSync(path.join(d, 'build/decisions.json'), JSON.stringify({scenes: [{}, {}]}));
  const at = (total: number) => { fs.writeFileSync(path.join(d, 'build/timings.json'), JSON.stringify({total, scenes: [{words: [{w: 'a'}]}, {words: [{w: 'c'}]}]})); return voiceCheck(d).problems; };
  assert.deepEqual(at(472), []);
  assert.deepEqual(at(30), ['voice is 30.0 s, must be 45-1200 s']);
});

test('voiceCheck: timings + decisions per scene, 20-60 s', () => {
  const d = epDir('v1', ['a b', 'c d'], {format: 'short'});
  assert.equal(voiceCheck(d).problems.length, 2);
  fs.writeFileSync(path.join(d, 'build/timings.json'), JSON.stringify({total: 12, scenes: [{words: [{w: 'a'}]}, {words: []}]}));
  fs.writeFileSync(path.join(d, 'build/decisions.json'), JSON.stringify({scenes: [{}, {}]}));
  assert.deepEqual(voiceCheck(d).problems, ['scene 2 is not voiced (no words)', 'voice is 12.0 s, must be 20-60 s']);
  fs.writeFileSync(path.join(d, 'build/timings.json'), JSON.stringify({total: 30, scenes: [{words: [{w: 'a'}]}, {words: [{w: 'c'}]}]}));
  assert.deepEqual(voiceCheck(d).problems, []);
});

test('parseTake: duration, volumes, only silences inside the take', () => {
  const log = '  Duration: 00:00:04.50, start: 0\n[silencedetect @ 0x1] silence_end: 0.30 | silence_duration: 0.30\n[silencedetect @ 0x1] silence_end: 2.90 | silence_duration: 1.40\n' +
    '[silencedetect @ 0x1] silence_end: 4.50 | silence_duration: 0.60\n[Parsed_volumedetect_1 @ 0x2] mean_volume: -21.3 dB\n[Parsed_volumedetect_1 @ 0x2] max_volume: -3.2 dB\n';
  assert.deepEqual(parseTake(log), {dur: 4.5, meanDb: -21.3, maxDb: -3.2, silences: [1.4]});
  assert.ok(Number.isNaN(parseTake('mean_volume: -inf dB').meanDb));
});

test('takeStats on real takes: a 1.5 s gap inside, a clipped tone', () => {
  const gap = path.join(tmp, 'gap.wav'), hot = path.join(tmp, 'hot.wav');
  spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,2.5),0,0.3*sin(2*PI*300*t))':d=3.5", gap]);
  spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=sin(2*PI*300*t):d=1', hot]);
  const g = takeStats(gap), h = takeStats(hot);
  assert.equal(g.silences.length, 1);
  assert.ok(Math.abs(g.silences[0] - 1.5) < 0.05, `gap ${g.silences}`);
  assert.ok(g.maxDb < -9 && h.maxDb >= VOICE_LIMITS.clipDb, `${g.maxDb} ${h.maxDb}`);
});

test('voiceCheck: voiced engine needs every take, not clipped or too quiet; long pauses and uneven levels warn', () => {
  const d = epDir('v2', ['a b', 'c d', 'e f', 'g h'], {format: 'short'}), take = (k: number) => path.join(d, 'audio', `scene-${k}.mp3`);
  fs.mkdirSync(path.join(d, 'audio'), {recursive: true});
  [1, 2, 3].forEach(k => fs.writeFileSync(take(k), ''));
  fs.writeFileSync(path.join(d, 'build/decisions.json'), JSON.stringify({scenes: [{}, {}, {}, {}]}));
  const sc = (k: number) => ({words: [{w: 'a'}], audioFile: `/moved/away/audio/scene-${k}.mp3`});
  fs.writeFileSync(path.join(d, 'build/timings.json'), JSON.stringify({engine: 'kokoro', total: 30, scenes: [sc(1), sc(2), sc(3), sc(4)]}));
  const st: Record<string, TakeStats> = {'scene-1.mp3': {dur: 2, meanDb: -20, maxDb: -3, silences: [1.6]}, 'scene-2.mp3': {dur: 2, meanDb: -18, maxDb: 0, silences: []}, 'scene-3.mp3': {dur: 2, meanDb: -45, maxDb: -30, silences: []}};
  const c = voiceCheck(d, {stats: f => st[path.basename(f)]});
  assert.deepEqual(c.problems, ['scene 2: voice clips (peak 0.0 dBFS)', 'scene 3: voice too quiet (mean -45.0 dB, min -40)', 'scene 4: voice take missing (scene-4.mp3): re-run tts']);
  assert.deepEqual(c.warnings, ['scene 1: 1.6 s silence inside the take']);
  st['scene-2.mp3'] = {dur: 2, meanDb: -30, maxDb: -6, silences: []};
  st['scene-3.mp3'] = {dur: 2, meanDb: -19, maxDb: -6, silences: []};
  fs.writeFileSync(take(4), '');
  st['scene-4.mp3'] = {dur: 2, meanDb: -20, maxDb: -6, silences: []};
  const c2 = voiceCheck(d, {stats: f => st[path.basename(f)]});
  assert.deepEqual([c2.problems, c2.warnings], [[], ['scene 1: 1.6 s silence inside the take', 'scene 2: level -30.0 dB is 10.0 dB off the median take']]);
});

test('assembleCheck + qaCheck: final newer than its inputs, qa.json on this final and passing', () => {
  const d = epDir('a1', ['x']), fin = finalFile(d), qf = path.join(d, 'build/qa.json');
  assert.match(assembleCheck(d).problems.join(), /missing/);
  fs.writeFileSync(path.join(d, 'stock.json'), '{}');
  fs.writeFileSync(fin, 'v');
  const past = new Date(Date.now() - 60000);
  fs.utimesSync(fin, past, past);
  assert.match(assembleCheck(d).problems.join(), /older than stock\.json/);
  const soon = new Date(Date.now() + 60000);
  fs.utimesSync(fin, soon, soon);
  assert.match(assembleCheck(d).problems.join(), /a1\.srt missing/);
  fs.writeFileSync(path.join(d, 'build/a1.srt'), '1\n00:00:00,000 --> 00:00:01,000\nHello friend\n');
  assert.deepEqual(assembleCheck(d).problems, []);
  assert.match(qaCheck(d).problems.join(), /qa\.json missing/);
  fs.writeFileSync(qf, JSON.stringify({ok: false, file: fin, checks: [{name: 'pace', ok: false, value: '150 wpm'}, {name: 'loud', ok: true, value: ''}]}));
  fs.utimesSync(qf, soon, soon);
  assert.deepEqual(qaCheck(d).problems, ['pace: 150 wpm']);
  fs.writeFileSync(qf, JSON.stringify({ok: true, file: fin, checks: [], warnings: ['loop ending: x']}));
  fs.utimesSync(qf, soon, soon);
  assert.deepEqual([qaCheck(d).problems, qaCheck(d).warnings], [[], ['loop ending: x']], 'loop ending warns, never blocks');
  fs.utimesSync(qf, past, past);
  assert.match(qaCheck(d).problems.join(), /older than the final/);
});

test('captionProblems: Shorts <= 3 words per cue + the caption-styling checker on the .srt', () => {
  const srt = path.join(tmp, 'c.srt');
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:00,300\nWATCH THIS\n\n2\n00:00:00,300 --> 00:00:01,500\nfour words on screen\n\n3\n00:00:01,400 --> 00:00:02,000\noverlap\n');
  const p = captionProblems(srt, true);
  assert.equal(p.filter(x => /Shorts max 3/.test(x)).length, 1, p.join('\n'));
  assert.ok(p.some(x => /cue 2 overlap/.test(x)), p.join('\n'));
  assert.ok(!p.some(x => /cue 1 too-short/.test(x)), 'a 0.3 s punch cue is fine on Shorts');
  assert.ok(captionProblems(srt, false).some(x => /cue 1 too-short/.test(x)), 'wide subtitles stay >= 0.5 s');
  assert.match(captionProblems(path.join(tmp, 'none.srt'), true).join(), /missing/);
});
