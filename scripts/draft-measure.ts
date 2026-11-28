// Draft check without TTS: estimated Short length and pace, script score, and the share of beat pairs that carry a number or a name.
// Usage: npx tsx scripts/draft-measure.ts [--truth] <episode-id>...
// --truth adds the fixed-judge truth numbers (drafter bake-off): unsupported lines vs facts.json (truth judge), unsourced numbers,
// grammar/nonsense flags (check model) and the story judge, all on STAGE_MODELS judges whatever model drafted.
import fs from 'node:fs';
import {estSec, SCENE_PAD} from '../src/director/shortsPro.js';
import {spokenWords} from '../src/draft/lint.js';
import {scoreScript} from '../src/draft/score.js';
import {concreteGaps, extraNumbers, grammarScores, judgeStory} from '../src/draft/story.js';
import {unsourcedNumbers, unsupportedLines} from '../src/draft/truthJudge.js';
import {providerClient} from '../src/llm/llm.js';

const truth = process.argv.includes('--truth'), ids = process.argv.slice(2).filter(a => a !== '--truth');
for (const id of ids) {
  const ep = JSON.parse(fs.readFileSync(`episodes/${id}/episode.json`, 'utf8'));
  const words = ep.scenes.reduce((a: number, s: {narration: string}) => a + spokenWords(s.narration), 0);
  const sec = ep.scenes.reduce((a: number, s: {narration: string}) => a + estSec(s) + SCENE_PAD, 0);
  const sc = scoreScript(ep), hookScore = fs.existsSync(`episodes/${id}/script-score.json`) ? JSON.parse(fs.readFileSync(`episodes/${id}/script-score.json`, 'utf8')).hook : undefined;
  console.log(`${id}: ${ep.scenes.length} beats, ${words} spoken words, est ${sec.toFixed(1)} s, ${(words / sec * 60).toFixed(0)} wpm overall, score ${sc.total}, hook judge ${hookScore?.score ?? '-'}, concrete gaps ${concreteGaps(ep.scenes.map((s: {narration: string}) => s.narration)).length}, device ${ep.device}`);
  console.log(`  hook: ${ep.scenes[0].narration}`);
  if (!truth) continue;
  const lines: string[] = ep.scenes.map((s: {narration: string}) => s.narration), client = providerClient();
  const fj: {topic?: string; angle?: string; facts: {text: string; numbers: number[]}[]} = fs.existsSync(`episodes/${id}/facts.json`) ? JSON.parse(fs.readFileSync(`episodes/${id}/facts.json`, 'utf8')) : {facts: []};
  const facts = fj.facts, sourced = [...facts.flatMap(f => f.numbers), ...extraNumbers(fj.angle ?? '')];
  // one call at a time: parallel calls tripped Groq's 8k tokens/min and the fail-open checks then read as clean (story 0, grammar 7 = failed call)
  const bad = await unsupportedLines(client, fj.topic ?? ep.title, lines, [...facts.map(f => f.text), ...(fj.angle ? [fj.angle] : [])], sourced, {log: m => console.log(`  FAIL ${m}`)});
  const gram = await grammarScores(client, lines), story = await judgeStory(client, ep);
  if (gram.every(g => g === 7) || !story.score) console.log(`  FAIL grammar or story call failed (grammar ${gram.join(',')}, story ${story.score})`);
  const nums = lines.reduce((a, l) => a + unsourcedNumbers(l, sourced).length, 0);
  console.log(`  TRUTH ${id}: unsupported ${bad.length}/${lines.length} lines, unsourced numbers ${nums}, grammar bad ${gram.filter(g => g < 10).length} (nonsense ${gram.filter(g => g <= 2).length}), story ${story.score}, facts ${facts.length}`);
  for (const b of bad) console.log(`    x ${b.i + 1}. ${lines[b.i]} -- ${b.why}`);
}
