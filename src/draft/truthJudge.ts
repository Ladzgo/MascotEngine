// Truth judge: every spoken line must be backed by the sourced facts (facts.json) or be common knowledge. The story judge is no truth
// signal (it gave 95-100 to word salad), so this runs on its own: deterministic checks (unsourced numbers, unlabelled invented people)
// plus an LLM verdict per line on the judge model. Unsupported lines are rewritten from the facts once, re-checked, else dropped.
// wr-lightning3 shipped "Each lightning strike costs thousands in damage", "Compared to 500 other tall buildings" and a real-sounding "Anna".
import {extractJson, STAGE_MODELS, type Client} from '../llm/llm.js';
import type {Episode} from '../schema.js';
import {digits, numbersIn} from './truth.js';
import {FIRST_NAMES} from './story.js';

const text = (r: {content: Array<{type: string; text?: string}>}) => r.content.filter(c => c.type === 'text').map(c => c.text ?? '').join('');
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.02 * Math.abs(b), 0.01);
const HYPO = /\b(say|imagine|picture|suppose|pretend|let'?s call|hypothetical(?:ly)?|what if)\b/i;

/** Numbers in the line that are neither sourced nor one operation on two sourced numbers (250 a day x 297 days = 74,250 is fine). Counts up to 3 ("two reasons") pass. */
export function unsourcedNumbers(line: string, sourced: number[]): number[] {
  const ok = (n: number) => n <= 3 || sourced.some(s => near(n, s)) || sourced.some((a, i) => sourced.some((b, k) => i !== k && [a * b, a + b, Math.abs(a - b), b ? a / b : NaN].some(v => near(n, v)))); // distinct facts: 250 + 250 made "500 other buildings" look sourced
  return numbersIn(digits(line)).filter(n => !ok(n));
}

/** First names (everyday ones) the script introduces without a hypothetical label ("Say you're Anna"), unless the facts name them. Returns line index -> name. */
export function inventedPeople(lines: string[], factText: string): Map<number, string> {
  const out = new Map<number, string>(), seen = new Set<string>();
  lines.forEach((l, i) => {
    for (const m of l.matchAll(/\b[A-Z][a-z]{2,}\b/g)) {
      const n = m[0].toLowerCase();
      if (!FIRST_NAMES.has(n) || seen.has(n)) continue;
      seen.add(n);
      if (!HYPO.test(l) && !new RegExp(`\\b${m[0]}\\b`).test(factText)) out.set(i, m[0]);
    }
  });
  return out;
}

export type Verdict = {i: number; why: string};
/** Indexes of unsupported lines with the reason: deterministic first, then the judge model. The LLM call fails open (deterministic only). */
export async function unsupportedLines(client: Client, topic: string, lines: string[], facts: string[], sourced: number[], o: {model?: string; log?: (m: string) => void} = {}): Promise<Verdict[]> {
  const out = new Map<number, string>(), factText = facts.join(' ');
  lines.forEach((l, i) => { const u = unsourcedNumbers(l, sourced); if (u.length) out.set(i, `unsourced number ${u.join(', ')}`); });
  for (const [i, n] of inventedPeople(lines, factText)) if (!out.has(i)) out.set(i, `invented person ${n} not labelled hypothetical`);
  try {
    const j = extractJson(text(await client.messages.create({model: o.model ?? STAGE_MODELS.judge, max_tokens: 1200, system: [
      'You are a strict fact-checker for a short video script. For each line decide whether its claim is SUPPORTED.',
      'Supported: stated by or directly following from the SOURCED FACTS; or common knowledge a encyclopedia states and most adults already know ("lightning is electricity", "the Moon orbits Earth"); or a question, a transition ("But there\'s a catch."), an opinion clearly framed as one, or a scenario clearly labelled hypothetical ("Say you\'re...", "Imagine...").',
      'Unsupported: any specific cost, amount, count, share, comparison, date, study result, record, event or named person that the facts do not state; a real-sounding anecdote about a person; a claim that contradicts the facts or the topic; a line that makes no sense or belongs to another topic. Vague quantities ("thousands in damage", "most people") need the facts too.',
      'The TOPIC is a vetted true statement: a line that states it, or says people believe the myth it corrects, is supported (only its own extra details need the facts).',
      'Judge each line in the context of the lines before it. Output ONLY JSON: {"unsupported": [{"n": line number, "why": "max 10 words"}]}',
    ].join('\n'), messages: [{role: 'user', content: `Topic: ${topic}\nSOURCED FACTS:\n${facts.length ? facts.map(f => `- ${f}`).join('\n') : '(none: only common knowledge counts)'}\n\nSCRIPT:\n${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}`}]}))) as {unsupported?: unknown};
    for (const v of Array.isArray(j.unsupported) ? j.unsupported : []) {
      const i = Number((v as {n?: unknown}).n) - 1;
      if (Number.isInteger(i) && i >= 0 && i < lines.length && !out.has(i)) out.set(i, String((v as {why?: unknown}).why ?? 'unsupported').slice(0, 80));
    }
  } catch (e) { o.log?.(`truth judge call failed, deterministic checks only (${(e as Error).message.slice(0, 120)})`); }
  return [...out].map(([i, why]) => ({i, why})).sort((a, b) => a.i - b.i);
}

/** Rewrites each unsupported line from the facts (or DROP), re-checks the rewrites, drops middle lines that still fail. Hook and last line are
 *  never dropped: a failed rewrite there is reported in `kept`. */
export async function truthJudge(client: Client, ep: Episode, facts: string[], sourced: number[], o: {topic?: string; model?: string; judgeModel?: string; log?: (m: string) => void} = {}): Promise<{ep: Episode; rewritten: number; dropped: string[]; kept: string[]}> {
  const log = o.log ?? (() => {}), lines = ep.scenes.map(s => s.narration), topic = o.topic ?? ep.title;
  const bad = await unsupportedLines(client, topic, lines, facts, sourced, {model: o.judgeModel, log});
  if (!bad.length) return {ep, rewritten: 0, dropped: [], kept: []};
  log(`truth judge: ${bad.length} unsupported (${bad.map(b => `"${lines[b.i]}" - ${b.why}`).join('; ').slice(0, 400)})`);
  const fixes = new Map<number, string>();
  try {
    const j = extractJson(text(await client.messages.create({model: o.model ?? STAGE_MODELS.draft, max_tokens: 800, system: 'Rewrite each flagged line of a short video script so it says only what the SOURCED FACTS state or common knowledge, keeping its job in the story and about the same length (max 14 words), spoken style. No new number, person, cost or comparison. A person may appear only as a labelled hypothetical ("Say you\'re..."). When the line cannot be saved, answer "DROP". Output ONLY JSON: {"lines": [{"n": line number, "text": "new line or DROP"}]}', messages: [{role: 'user', content: `Topic: ${topic}\nSOURCED FACTS:\n${facts.map(f => `- ${f}`).join('\n') || '(none)'}\n\nSCRIPT:\n${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}\n\nFLAGGED:\n${bad.map(b => `${b.i + 1}. (${b.why})`).join('\n')}`}]}))) as {lines?: unknown};
    for (const v of Array.isArray(j.lines) ? j.lines : []) {
      const i = Number((v as {n?: unknown}).n) - 1, t = String((v as {text?: unknown}).text ?? '').trim();
      if (bad.some(b => b.i === i) && t && !/^drop$/i.test(t)) fixes.set(i, t);
    }
  } catch { /* no rewrites: flagged middle lines drop */ }
  // re-check the rewritten script: a rewrite is kept only when that line now passes
  const next = lines.map((l, i) => fixes.get(i) ?? l);
  const still = new Set(fixes.size ? (await unsupportedLines(client, topic, next, facts, sourced, {model: o.judgeModel, log})).map(v => v.i) : []);
  const dropped: string[] = [], kept: string[] = [];
  let rewritten = 0;
  const scenes = ep.scenes.flatMap((s, i) => {
    if (!bad.some(b => b.i === i)) return [s];
    if (fixes.has(i) && !still.has(i)) { rewritten++; return [{...s, narration: fixes.get(i)!}]; }
    if (i === 0 || i === lines.length - 1) { kept.push(lines[i]); return [s]; }
    dropped.push(lines[i]); return [];
  }) as Episode['scenes'];
  log(`truth judge: ${rewritten} rewritten, ${dropped.length} dropped${kept.length ? `, ${kept.length} unsupported hook/closer kept (${kept.join(' | ')})` : ''}`);
  return {ep: {...ep, scenes}, rewritten, dropped, kept};
}
