// Hook lab (ROADMAP B2.4): 5 opening-line variants from proven formulas, scored by the same rules as the script gate and the ledger.
import {hookScore} from '../engine/ledger.js';
import {SETUP} from '../draft/story.js';

export type Hook = {line: string; frame: string; formula: string; score: number; problems: string[]};
type Ask = (o: {system: string; messages: {role: 'user'; content: string}[]; json?: boolean; model?: string}) => Promise<string>;

export const FORMULAS = ['bold claim', 'question', 'shocking number', 'you-callout', 'contrast (X but Y)', 'mistake warning'] as const;
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** Same limits the script gate enforces: ≤ 9 words, no slow intro. */
export function hookProblems(line: string): string[] {
  const p: string[] = [];
  if (words(line) > 9) p.push(`${words(line)} words (max 9)`);
  if (SETUP.test(line.trim())) p.push('slow intro');
  return p;
}

export function rankHooks(raw: {line?: unknown; frame?: unknown; formula?: unknown}[]): Hook[] {
  const seen = new Set<string>();
  return raw.flatMap(h => {
    const line = typeof h.line === 'string' ? h.line.trim().replace(/^["“]|["”]$/g, '') : '';
    if (!line || seen.has(line.toLowerCase())) return [];
    seen.add(line.toLowerCase());
    const problems = hookProblems(line);
    return [{line, frame: typeof h.frame === 'string' ? h.frame.trim() : '', formula: typeof h.formula === 'string' ? h.formula : '', score: Math.max(0, hookScore(line) - problems.length * 3), problems}];
  }).sort((a, b) => b.score - a.score);
}

/** One LLM call: variants for the episode's topic, keeping the facts of the current script. */
export async function hookVariants(o: {title: string; lines: string[]; format?: string}, ask: Ask, model?: string): Promise<Hook[]> {
  const out = await ask({model, json: true,
    system: `You write the first spoken line + the first visual frame of a YouTube Short (English). Give 6 variants, one per formula: ${FORMULAS.join(', ')}. Each line MAX 9 words, no intro ("Did you know", "In this video", "Today"), must create a curiosity gap the script answers. Use only facts from the script. frame = what the viewer sees in the first second (concrete, one sentence). Answer JSON {"hooks":[{"formula":"...","line":"...","frame":"..."}]}.`,
    messages: [{role: 'user', content: `Title: ${o.title}\nFormat: ${o.format ?? 'short'}\nScript:\n${o.lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}`}]});
  try { return rankHooks(JSON.parse(out).hooks ?? []).slice(0, 5); } catch { return []; }
}
