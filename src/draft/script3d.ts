// Step-by-step 3D scriptwriter (docs/NEXT-SESSION.md priority 2): free models wrote incoherent chains in one shot, so each step is its own call
// and gets verified before the next: (a) question + one-sentence answer, (b) Wikipedia facts with URLs, (c) cause-and-effect outline where
// every step states why it follows from the previous one, (d) lines with `see` = the visible 3D action, (e) checks (local + one-sentence +
// judge: claim traced to its fact, follows from the line before, see is a renderable physical action), failing lines rewritten, max N rounds.
// Output: episodes/<id>/{episode.json, lines.json, sentence.json} in the hand-written bl-window format.
// npx tsx src/draft/script3d.ts "<topic>" --id <id> [--model <groq id>] [--judge <groq id>] [--rounds 3] [--force]
import fs from 'node:fs';
import path from 'node:path';
import {extractJson, STAGE_MODELS, type Client} from '../llm/llm.js';
import {Episode} from '../schema.js';
import {researchFacts, type Fact} from './facts.js';
import {spokenNumbers} from './lint.js';
import {oneSentence, type SentenceVerdict} from './meaning.js';

export type Line3d = {say: string; see: string; fact: string};
export type Plan = {question: string; answer: string; title: string};
type Msg = {role: 'user' | 'assistant'; content: string};
const text = (r: {content: Array<{type: string; text?: string}>}) => r.content.filter(c => c.type === 'text').map(c => c.text ?? '').join('');
const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const wc = (t: string) => t.split(/\s+/).filter(Boolean).length;
const ask = async (client: Client, model: string, system: string, messages: Msg[], max = 4000) => text(await client.messages.create({model, max_tokens: max, system, messages}));

// The quality target, hand-written and sourced (episodes/bl-window): rhythm, chain logic and `see` style only.
const EXAMPLE = `Why does every airplane window have rounded corners? | see: jet airliner from outside, camera glides to one cabin window and traces its curved corner
On every flight, the cabin is pumped full of air like a balloon. | see: cutaway fuselage swells slightly outward as air arrows fill it
Then it lands and lets the air out. Thousands of times. | see: fuselage shrinks back, swells and shrinks again quickly; a cycle counter ticks up
Now cut a square hole in that stretched metal skin. | see: zoom to a flat panel of the skin; a square hole is cut out of it
The pulling force has to flow around the hole. | see: blue force lines stretch across the panel and bend around the square hole
At each sharp corner, it piles up in one tiny spot. | see: lines bunch together at one corner; that corner glows red
Flight after flight, a crack creeps out from that corner. | see: panel flexes in and out; a thin crack grows from the red corner
In 1954, a Comet jetliner broke apart high in the sky. | see: a 1950s jetliner in clouds; its fuselage splits apart
Round the corners off, and the force spreads along the curve. | see: the hole morphs into a rounded window; force lines flow smoothly around the curve
No hot spot, so no crack. | see: panel flexes in and out again; no red spot, no crack
That's why your window has no corners. | see: pull back out to the modern airliner window with its rounded corners`;

const SEE_RULES = `"see" = what VISIBLY HAPPENS in one continuous 3D world (Blender: real objects, camera moves, cutaways, arrows, force lines, glow, a counter): a concrete physical action or change (swells, slips, cracks, rolls, morphs, splits), never "shows the concept", never text, charts, a person talking or an abstract idea. Line 1's see establishes where we are (the whole object, then the camera moves in); the last line pulls back to it.`;

/** (a) The question the viewer stays for and its one-sentence answer, decided before any line is written. */
export async function pickPlan(client: Client, model: string, topic: string): Promise<Plan> {
  const j = extractJson(await ask(client, model, `You plan a 30-45 second vertical 3D explainer Short about a physical object or mechanism. Output ONLY JSON: {"question": "the hook: one plain question, max 10 words, that a curious viewer asks", "answer": "the true answer as ONE sentence, max 25 words, a cause a 3D animation can show", "title": "4-8 words"}`, [{role: 'user', content: `Topic: ${topic}`}], 1500)) as any;
  const p = {question: str(j?.question), answer: str(j?.answer), title: str(j?.title)};
  if (!p.question || !p.answer) throw new Error('script3d: no question/answer');
  return p;
}

const factList = (facts: Fact[]) => facts.map((f, i) => `F${i + 1}: ${f.text}`).join('\n');

/** (c) Cause-and-effect outline: each step names the reason it follows from the step before. */
export async function outline(client: Client, model: string, plan: Plan, facts: Fact[]): Promise<string[]> {
  // the hand-written scripts that pass all share one arc: naive version -> it visibly fails -> why -> the fix -> why the fix works (bl-window square hole, bl-manhole square cover, bl-rivet nail)
  const j = extractJson(await ask(client, model, `You outline a 3D explainer Short as a chain of 6 to 9 steps from the question to the answer, built as a problem-and-fix story:
1. the everyday physical situation the object lives in (what it has to survive or do);
2. the NAIVE version (the obvious simpler design: flat, square, a plain nail...) and the problem it runs into, shown as a physical event (it slips, cracks, skids, falls through);
3. WHY it goes wrong, as a mechanism you can picture; optionally a real event from the facts as proof;
4. the fix (the real design the question asks about) and why it removes exactly that problem;
5. the payoff: back to the real object, answering the question.
Each step happens BECAUSE of the step before ("so...", "but then...", "that means...") and says that reason. Every step adds something new: no restating, no generic benefits list ("also reduces wear"). Use only the facts below or certain common knowledge. Output ONLY JSON: {"steps": [{"step": "what happens, one sentence", "because": "why it follows from the previous step", "fact": "F-id or -"}]}`,
    [{role: 'user', content: `Question: ${plan.question}\nAnswer: ${plan.answer}\nFacts:\n${factList(facts) || '(none: only certain common knowledge, no numbers)'}`}], 3000)) as any;
  const steps = (Array.isArray(j?.steps) ? j.steps : []).map((s: any) => `${str(s?.step)} (because: ${str(s?.because) || '-'}; ${str(s?.fact) || '-'})`).filter((s: string) => s.length > 20);
  if (steps.length < 4) throw new Error('script3d: outline too short');
  return steps;
}

export const parseLines = (j: any): Line3d[] => (Array.isArray(j?.lines) ? j.lines : []).map((l: any) => ({say: str(l?.say), see: str(l?.see).replace(/^(see:\s*)+/i, ''), fact: str(l?.fact).toUpperCase() || '-'})).filter((l: Line3d) => l.say);

/** Pure checks: line count and length, the hook is the question, fact ids exist, every spoken number is in the cited fact. */
export function localErrors(lines: Line3d[], facts: Fact[]): string[] {
  const e: string[] = [];
  if (lines.length < 9 || lines.length > 15) e.push(`${lines.length} lines; write 11 to 13 (split the problem and the fix into more steps, each its own picture).`);
  if (lines[0] && !/\?\s*$/.test(lines[0].say)) e.push('line 1 must be the question.');
  const words = lines.reduce((s, l) => s + wc(l.say), 0);
  if (words < 85 || words > 140) e.push(`${words} words in total; the Short needs 90 to 130 (30-45 s): ${words < 85 ? 'show the problem in more steps' : 'cut tangents'}.`);
  lines.forEach((l, i) => {
    const n = i + 1, f = /^F(\d+)$/.exec(l.fact), fact = f ? facts[+f[1] - 1] : undefined;
    if (wc(l.say) > 15 || wc(l.say) < 3) e.push(`line ${n} has ${wc(l.say)} words; 3 to 14.`);
    if (wc(l.see) < 5) e.push(`line ${n}: "see" is missing or too vague.`);
    // the mute test reads pictures, not words: an on-screen label is the script admitting the action is not visible
    if (/\b(label|text|caption|title|reads|displays|words?)\b|\bsign\b/i.test(l.see)) e.push(`line ${n}: "see" relies on on-screen text; show the thing physically (size next to a bus, a counter is fine).`);
    if (l.fact !== '-' && !fact) e.push(`line ${n} cites ${l.fact}, which does not exist.`);
    const bad = spokenNumbers(l.say).filter(x => x > 1 && !(fact && spokenNumbers(fact.text).includes(x)));
    if (bad.length) e.push(`line ${n} says ${bad.join(', ')}, not in its cited fact: cite the fact that has it or drop the number.`);
  });
  return e;
}

export type JudgeIssue = {n: number; why: string};
/** Pure: judge JSON -> failing lines (only real line numbers, one issue per line). */
export function parseJudge(j: any, nLines: number): JudgeIssue[] {
  const out = new Map<number, string>();
  for (const x of Array.isArray(j?.lines) ? j.lines : []) {
    const n = Number(x?.n), bad = [x?.true === false && 'claim not supported by its fact', x?.follows === false && 'does not follow from the line before', x?.visible === false && '"see" is not a visible physical action'].filter(Boolean);
    if (Number.isInteger(n) && n >= 1 && n <= nLines && bad.length && !out.has(n)) out.set(n, `${bad.join('; ')}${str(x?.why) ? ` (${str(x.why).slice(0, 140)})` : ''}`);
  }
  return [...out].map(([n, why]) => ({n, why}));
}

/** (e) Truth + logic + renderability, one judge call over the whole script. */
export async function judgeLines(client: Client, model: string, lines: Line3d[], facts: Fact[]): Promise<JudgeIssue[]> {
  const out = await ask(client, model, `You check a 3D explainer Short line by line before it is produced. For each line:
- "true": line 1 (the question) is always true. Other lines: supported by the cited fact, or (fact "-") a setup/consequence any engineer would call certainly true. Check every concrete detail (which side is bigger, a direction, a date, a name, a cause) against the fact text: a detail the fact does not state that is not textbook-certain, or a wrong mechanism, is false.
- "follows": line 1 always true; later lines follow from the line before for a reason a viewer can see (a problem it causes, a fix it needs, a consequence) AND add something new. An unexplained jump, a tangent, a line that repeats an earlier one, or a generic add-on benefit is false.
- "visible": the "see" is a concrete physical action a 3D animation can show and a muted viewer understands. ${SEE_RULES}
Be strict. Output ONLY JSON: {"lines": [{"n": 1, "true": true|false, "follows": true|false, "visible": true|false, "why": "max 15 words, only when something is false"}]}`,
    [{role: 'user', content: `FACTS:\n${factList(facts) || '(none)'}\n\nSCRIPT:\n${lines.map((l, i) => `${i + 1}. [${l.fact}] ${l.say}\n   see: ${l.see}`).join('\n')}`}], 6000);
  return parseJudge(extractJson(out), lines.length);
}

export type Draft3d = {plan: Plan; facts: Fact[]; steps: string[]; lines: Line3d[]; sentence: SentenceVerdict; issues: string[]; rounds: number};

export async function write3d(client: Client, topic: string, o: {model?: string; judge?: string; rounds?: number; log?: (m: string) => void} = {}): Promise<Draft3d> {
  const model = o.model ?? STAGE_MODELS.draft, judge = o.judge ?? STAGE_MODELS.judge, log = o.log ?? (() => {});
  const plan = await pickPlan(client, model, topic);
  log(`plan: ${plan.question} -> ${plan.answer}`);
  const facts = await researchFacts(client, `${topic}: ${plan.question}`, {model: STAGE_MODELS.facts, mechanism: true, log});
  const steps = await outline(client, model, plan, facts);
  log(`outline:\n  ${steps.join('\n  ')}`);
  const system = `You write the narration of a 30-45 second vertical 3D explainer Short, one line per shot, from the outline: 11 to 13 lines (one or two per outline step, the problem shown step by step), 90 to 130 words in total. Every line is ONE spoken sentence of 4 to 14 words, plain spoken English the way you would tell a friend (short, punchy, "you" and "now try..."; no textbook words like "simultaneously", "effective radius", "lateral"), and follows from the line before as in the outline. Line 1 is the question. The last line answers it in the viewer's terms ("That's why..."). Use only the facts (cite the F-id a line's claim comes from, "-" for setup lines with no factual claim) and only their numbers.
${SEE_RULES}
Reference (another topic; copy rhythm, chain logic and see style, never its facts):
${EXAMPLE}
Output ONLY JSON: {"lines": [{"say": "...", "see": "...", "fact": "F1 or -"}]}`;
  const messages: Msg[] = [{role: 'user', content: `Question: ${plan.question}\nAnswer: ${plan.answer}\nFacts:\n${factList(facts) || '(none)'}\nOutline:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`}];
  let best: Omit<Draft3d, 'plan' | 'facts' | 'steps'> | undefined;
  const rounds = o.rounds ?? 3;
  for (let r = 1; r <= rounds; r++) {
    let out = '', lines: Line3d[] = [];
    try { out = await ask(client, model, system, messages, 6000); lines = parseLines(extractJson(out)); } catch (e) { log(`round ${r}: call/JSON failed (${(e as Error).message.slice(0, 80)})`); }
    if (!lines.length) { messages.push({role: 'assistant', content: out.slice(0, 3000) || '(empty)'}, {role: 'user', content: 'Output only the JSON object.'}); continue; }
    const issues = localErrors(lines, facts);
    let sentence: SentenceVerdict | undefined;
    try {
      for (const x of await judgeLines(client, judge, lines, facts)) issues.push(`line ${x.n}: ${x.why}`);
      sentence = await oneSentence(client, lines.map(l => l.say), {model: judge});
      if (!sentence.ok) issues.push(`one-sentence check: ${sentence.why}`);
    } catch (e) { issues.push(`checks failed to run (${(e as Error).message.slice(0, 80)})`); }
    sentence ??= {ok: false, summary: '', hookQuestion: '', answersHook: false, oneTakeaway: false, why: 'not checked', hash: ''};
    log(`round ${r}: ${issues.length} issue(s)${issues.length ? `\n  - ${issues.join('\n  - ')}` : ''}`);
    // a passing one-sentence check outranks a few line issues: it is the render gate
    const rank = (d: {issues: string[]; sentence: SentenceVerdict}) => d.issues.length + (d.sentence.ok ? 0 : 5);
    if (!best || rank({issues, sentence}) < rank(best)) best = {lines, sentence, issues, rounds: r};
    if (!issues.length) break;
    messages.push({role: 'assistant', content: JSON.stringify({lines})}, {role: 'user', content: `Fix these problems and output the FULL JSON again (keep the lines that have no problem):\n- ${issues.join('\n- ')}`});
  }
  if (!best) throw new Error('script3d: no usable draft');
  return {plan, facts, steps, ...best};
}

/** Draft -> the hand-written file format (episode.json + lines.json); sentence.json via the meaning.ts verdict. */
export function toFiles(id: string, d: Draft3d, model: string) {
  const fact = (l: Line3d) => d.facts[+(/^F(\d+)$/.exec(l.fact)?.[1] ?? 0) - 1];
  const ep = Episode.parse({id, title: d.plan.title || d.plan.question, channel: 'default', series: 'how-things-work', seed: 0,
    sources: [...new Set(d.lines.map(l => fact(l)?.source).filter((s): s is string => !!s))], disclaimer: false, format: 'short', look: 'fullbleed',
    style: {format: '3d', shape: 'fix_chain', cutSec: 0}, scenes: d.lines.map(l => ({type: 'talk', narration: l.say, emotion: 'explaining', emphasis: []}))});
  const lines = {note: `Generated by src/draft/script3d.ts (writer ${model}, ${d.rounds} round(s), ${d.issues.length} open issue(s)). Per line: what must VISIBLY happen (mute test) and the source of its claim.`,
    question: d.plan.question, answer: d.plan.answer, outline: d.steps, openIssues: d.issues,
    lines: d.lines.map((l, i) => { const f = fact(l); return {n: i + 1, see: l.see, source: f ? `${f.source} (${f.text.slice(0, 160)})` : '-'}; })};
  return {ep, lines};
}

if (process.argv[1]?.endsWith('script3d.ts')) {
  try { process.loadEnvFile(); } catch { /* .env optional */ }
  const {parseArgs} = await import('node:util');
  const {providerClient} = await import('../llm/llm.js');
  const {values: v, positionals} = parseArgs({allowPositionals: true, options: {id: {type: 'string'}, model: {type: 'string'}, judge: {type: 'string'}, rounds: {type: 'string'}, force: {type: 'boolean'}}});
  const topic = positionals.join(' ').trim();
  if (!topic || !v.id || !/^[a-z0-9-]+$/.test(v.id)) { console.error('Usage: npx tsx src/draft/script3d.ts "<topic>" --id <id> [--model <groq id>] [--judge <groq id>] [--rounds 3] [--force]'); process.exit(2); }
  const dir = path.resolve(new URL('../../', import.meta.url).pathname, 'episodes', v.id);
  if (fs.existsSync(path.join(dir, 'episode.json')) && !v.force) { console.error(`${dir}/episode.json exists (--force overwrites)`); process.exit(2); }
  const model = v.model ?? STAGE_MODELS.draft, t0 = Date.now();
  const d = await write3d(providerClient(), topic, {model, judge: v.judge, rounds: v.rounds ? +v.rounds : undefined, log: m => console.error(m)});
  const {ep, lines} = toFiles(v.id, d, model);
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'episode.json'), `${JSON.stringify(ep, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'lines.json'), `${JSON.stringify(lines, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'sentence.json'), JSON.stringify({...d.sentence, at: new Date().toISOString()}, null, 2));
  console.log(`${v.id}: ${d.lines.length} lines, ${d.facts.length} facts, ${d.rounds} round(s), ${d.issues.length} open issue(s), one-sentence ${d.sentence.ok ? 'PASS' : 'FAIL'}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  d.lines.forEach((l, i) => console.log(`${String(i + 1).padStart(2)}. [${l.fact}] ${l.say}\n    see: ${l.see}`));
  for (const i of d.issues) console.log(`SCRIPT3D_WARN ${i}`);
  // only a failed one-sentence check stops make3d here (render --final would refuse it anyway); line issues are for the human to review in lines.json
  process.exit(d.sentence.ok ? 0 : 1);
}
