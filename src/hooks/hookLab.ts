// Hook lab (ROADMAP B2.4): 5 opening-line variants from proven formulas, scored by the same rules as the script gate and the ledger.
import fs from 'node:fs';
import path from 'node:path';
import {hookScore} from '../engine/ledger.js';
import {summarize} from '../analytics/summary.js';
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

export type Worked = {formula: string; retention: number; videos: number};

/** B2.10 hook loop: formulas ranked by mean retention right after the hook scene (best first). Videos without a known formula are skipped. */
export function topHookFormulas(hooks: {formula?: string; retentionAfterHook: number}[], n = 3): Worked[] {
  const by = new Map<string, number[]>();
  for (const h of hooks) if (h.formula && Number.isFinite(h.retentionAfterHook)) by.set(h.formula, [...(by.get(h.formula) ?? []), h.retentionAfterHook]);
  return [...by].map(([formula, xs]) => ({formula, retention: +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1), videos: xs.length})).sort((a, b) => b.retention - a.retention).slice(0, n);
}

/** The formula an episode's hook was written with: draft script-score.json, else a 3D script's lines.json punch (newest draft first). */
export function hookFormula(epDir: string): string | undefined {
  const read = (f: string) => { try { return JSON.parse(fs.readFileSync(path.join(epDir, f), 'utf8')); } catch { return undefined; } };
  const drafts = (fs.existsSync(epDir) ? fs.readdirSync(epDir) : []).filter(f => /^draft-v\d+\.lines\.json$/.test(f)).sort((a, b) => parseInt(b.slice(7)) - parseInt(a.slice(7)));
  return [read('script-score.json')?.hook?.formula, read('lines.json')?.punch?.formula, ...drafts.map(f => read(f)?.punch?.formula)].find(x => typeof x === 'string' && x) as string | undefined;
}

/** What worked on this channel, from data/retention.json (CSV import or npm run yt:analytics). [] until there is data. Never throws. */
export function workedFormulas(root: string, channel = 'default', n = 3): Worked[] {
  try {
    const chOf = (ep: string) => { try { return JSON.parse(fs.readFileSync(path.join(root, 'episodes', ep, 'episode.json'), 'utf8')).channel ?? 'default'; } catch { return undefined; } };
    return topHookFormulas(summarize(root).hooks.filter(h => chOf(h.episode) === channel).map(h => ({formula: hookFormula(path.join(root, 'episodes', h.episode)), retentionAfterHook: h.retentionAfterHook})), n);
  } catch { return []; }
}

/** Prompt hint line, '' without data. */
export const workedHint = (w: Worked[]) => w.length ? ` What worked on this channel (viewers still watching right after the hook): ${w.map(x => `${x.formula} ${x.retention}% (${x.videos} video${x.videos > 1 ? 's' : ''})`).join(', ')}. Make the variants for these formulas your strongest, and write two lines in the best one's style.` : '';

/** One LLM call: variants for the episode's topic, keeping the facts of the current script. `worked` = workedFormulas(root, channel). */
export async function hookVariants(o: {title: string; lines: string[]; format?: string; worked?: Worked[]}, ask: Ask, model?: string): Promise<Hook[]> {
  const out = await ask({model, json: true,
    system: `You write the first spoken line + the first visual frame of a YouTube Short (English). Give 6 variants, one per formula: ${FORMULAS.join(', ')}. Each line MAX 9 words, no intro ("Did you know", "In this video", "Today"), must create a curiosity gap the script answers. Use only facts from the script. frame = what the viewer sees in the first second (concrete, one sentence).${workedHint(o.worked ?? [])} Answer JSON {"hooks":[{"formula":"...","line":"...","frame":"..."}]}.`,
    messages: [{role: 'user', content: `Title: ${o.title}\nFormat: ${o.format ?? 'short'}\nScript:\n${o.lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}`}]});
  try { return rankHooks(JSON.parse(out).hooks ?? []).slice(0, 5); } catch { return []; }
}
