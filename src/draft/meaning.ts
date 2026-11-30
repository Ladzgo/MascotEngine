// "Meaning first" gates (user 2026-11-29: "I watched the test videos, they make no sense"):
// - one sentence: the LLM states the script's takeaway in one sentence; no single takeaway, or one that does not answer the hook -> rewrite the script.
// - mute test: shot descriptions written by the vision model from clean frames only (no audio, no captions) are compared with the script;
//   a muted viewer must get the story (score >= MUTE_PASS) before the video counts as done.
import crypto from 'node:crypto';
import {extractJson, STAGE_MODELS, type Client} from '../llm/llm.js';

export const MUTE_PASS = 7;
const text = (r: {content: Array<{type: string; text?: string}>}) => r.content.filter(c => c.type === 'text').map(c => c.text ?? '').join('');
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** Changes whenever a narration line changes: a stored verdict for an older script is stale. */
export const scriptHash = (lines: string[]) => crypto.createHash('sha1').update(lines.join('\n')).digest('hex').slice(0, 12);

/** Render gate: a reason to refuse when a stored verdict failed for exactly this script (stale or missing verdicts never block). */
export const sentenceBlock = (v: {ok?: boolean; hash?: string; why?: string} | undefined, lines: string[]): string | null =>
  v?.ok === false && v.hash === scriptHash(lines) ? `one-sentence check failed for this script: ${v.why || 'no single takeaway'}` : null;

export type SentenceVerdict ={ok: boolean; summary: string; hookQuestion: string; answersHook: boolean; oneTakeaway: boolean; why: string; hash: string};
/** Sentences in a summary ("Rivets hold planes. They are strong." = 2); decimals and abbreviations like "U.S." are not breaks. */
export const sentenceCount = (s: string) => s.trim() ? s.trim().split(/(?<=[a-z0-9)"'][.!?])\s+(?=[A-Z])/).length : 0;
/** Pure: model JSON -> verdict. Passes only with one non-empty sentence that answers the hook and is the single takeaway. */
export function parseSentence(j: any, hash: string): SentenceVerdict {
  const summary = str(j?.summary), answersHook = j?.answers_hook === true, oneTakeaway = j?.one_takeaway === true;
  const why = !summary ? 'no single takeaway' : sentenceCount(summary) > 1 ? 'the takeaway needs more than one sentence' : !answersHook ? 'the takeaway does not answer the hook question' : !oneTakeaway ? 'the script does not build toward one takeaway' : '';
  return {ok: !why, summary, hookQuestion: str(j?.hook_question), answersHook, oneTakeaway, why: why ? `${why}${str(j?.why) ? ` (${str(j.why).slice(0, 160)})` : ''}` : str(j?.why).slice(0, 160), hash};
}

export async function oneSentence(client: Client, lines: string[], o: {model?: string} = {}): Promise<SentenceVerdict> {
  const out = text(await client.messages.create({model: o.model ?? STAGE_MODELS.judge, max_tokens: 1200, system: [
    'You check the narration of a 30-60 second explainer Short before it is produced. Line 1 is the hook: it raises the question the viewer stays for (it may be implicit, e.g. a claim that makes you ask "why?").',
    '1. hook_question: the question line 1 raises, as a question.',
    '2. summary: what the viewer has learned at the end, as ONE plain sentence of at most 25 words, the way a viewer would retell it to a friend. If the script has no single clear takeaway (a list of loosely related facts, a story that never pays off, steps that do not follow from each other), answer "".',
    '3. answers_hook: true only if the summary directly answers hook_question.',
    '4. one_takeaway: true only if every line serves that one takeaway and each step follows from the one before for a stated reason (no tangent, no unexplained jump).',
    'Be strict: a confused viewer is the failure this check exists to catch. Output ONLY JSON: {"hook_question": "...", "summary": "...", "answers_hook": true|false, "one_takeaway": true|false, "why": "max 20 words: the biggest problem, or what makes it clear"}',
  ].join('\n'), messages: [{role: 'user', content: lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}]}));
  return parseSentence(extractJson(out), scriptHash(lines));
}

export type MuteVerdict = {score: number; ok: boolean; story: string; invisible: number[]; why: string};
/** Pure: model JSON -> verdict (score clamped 0-10; invisible = 1-based script line numbers whose action the pictures do not show). */
export function parseMute(j: any, nLines: number): MuteVerdict {
  const score = Math.max(0, Math.min(10, Math.round(Number(j?.score) || 0)));
  const invisible = (Array.isArray(j?.invisible) ? j.invisible : []).map(Number).filter((n: number) => Number.isInteger(n) && n >= 1 && n <= nLines);
  return {score, ok: score >= MUTE_PASS, story: str(j?.story).slice(0, 600), invisible: [...new Set<number>(invisible)], why: str(j?.why).slice(0, 200)};
}

/** Text step of the mute test: `shots` come from the vision model (frames only), one per beat in order. */
/** One judge call scores the same shots 8 one time and 4 the next, so the verdict is the median of `runs` (default 3) calls on ONE model;
 *  a failed call waits and retries (`retries`, `waitMs`) instead of being skipped, so a rate limit cannot swap in a different judge. */
/** A spent daily quota ("free quota reached") is not worth waiting for: with `fallback` (a local Ollama judge) all runs restart on it, so the verdict still comes from ONE model. */
export async function muteJudge(client: Client, shots: string[], lines: string[], o: {model?: string; runs?: number; retries?: number; waitMs?: number; log?: (m: string) => void; fallback?: {client: Client; model: string}} = {}): Promise<MuteVerdict & {model: string; scores: number[]}> {
  try { return await judgeRuns(client, o.model ?? STAGE_MODELS.judge, shots, lines, o); } catch (e) {
    if (!o.fallback || !isQuota(e)) throw e;
    o.log?.(`mute judge: ${(e as Error).message.slice(0, 400)}; judging on ${o.fallback.model} instead`);
    return judgeRuns(o.fallback.client, o.fallback.model, shots, lines, o);
  }
}
export const isQuota = (e: unknown) => /quota reached/i.test((e as Error).message);
// qwen2.5:7b scored bl-window and cm-sandcasting 7,7,7 while its own "why" said the actions were not visible: a local verdict is a stopgap
export const provisional = (model?: string) => !!model?.startsWith('ollama:');

async function judgeRuns(client: Client, model: string, shots: string[], lines: string[], o: {runs?: number; retries?: number; waitMs?: number; log?: (m: string) => void}): Promise<MuteVerdict & {model: string; scores: number[]}> {
  const runs: MuteVerdict[] = [];
  // at the default 0.6 the same script scored 4,4,4 then 7,4,7 (cm-canallock): a judge samples at temperature 0 (LLM_TEMPERATURE overrides)
  const savedT = process.env.LLM_TEMPERATURE;
  process.env.LLM_TEMPERATURE ??= '0';
  try {
    for (let r = 0; r < (o.runs ?? 3); r++) {
      for (let k = 0; ; k++) {
        try { runs.push(await muteOnce(client, model, shots, lines)); break; } catch (e) {
          if (k >= (o.retries ?? 3) || isQuota(e)) throw e;
          o.log?.(`mute judge ${model}: ${(e as Error).message.slice(0, 80)}; retry in ${((o.waitMs ?? 30000) * (k + 1)) / 1000} s`);
          await new Promise(res => setTimeout(res, (o.waitMs ?? 30000) * (k + 1)));
        }
      }
    }
  } finally { if (savedT === undefined) delete process.env.LLM_TEMPERATURE; else process.env.LLM_TEMPERATURE = savedT; }
  const sorted = [...runs].sort((a, b) => a.score - b.score), mid = sorted[Math.floor((sorted.length - 1) / 2)];
  o.log?.(`mute judge ${model}: scores ${runs.map(x => x.score).join(', ')} -> median ${mid.score}`);
  return {...mid, model, scores: runs.map(x => x.score)};
}

async function muteOnce(client: Client, model: string, shots: string[], lines: string[]): Promise<MuteVerdict> {
  const out = text(await client.messages.create({model, max_tokens: 1500, system: [
    'A viewer watches a vertical explainer Short with the SOUND OFF and NO CAPTIONS. Below are shot-by-shot descriptions written by someone who saw only the frames, then the narration script the video was made for.',
    'First write "story": the story the pictures ALONE tell, in 2-3 sentences (use only the shot descriptions, never the script).',
    'Then score 0-10 how much of the script\'s story the muted viewer gets: 10 = the pictures alone tell the same story (where we are, each problem and fix visibly happening in order, the answer); 7 = the main story is clear with small gaps; 4 = the right objects are on screen but the actions, causes or order are not visible; 1 = pictures unrelated to the script.',
    'An object that just floats or turns, without the action its line describes visibly happening, does not count as showing that line. Be strict.',
    'Output ONLY JSON: {"story": "...", "score": integer 0-10, "invisible": [script line numbers whose action the pictures do not show], "why": "max 25 words"}',
  ].join('\n'), messages: [{role: 'user', content: `SHOTS (frames only, in order):\n${shots.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nSCRIPT:\n${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}`}]}));
  return parseMute(extractJson(out), lines.length);
}
