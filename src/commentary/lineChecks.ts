// Instant, LLM-free checks for a hand-edited 3D / commentary script (Studio line editor): the narration (`say`, episode.json)
// against lines.json (`see`, `source` for 3d, `quote` + `shots` for commentary). Quote-in-article and mute/one-sentence stay in
// `npm run commentary -- --check` / `npm run qa:meaning` (they need the network or a model).
import {spokenNumbers} from '../draft/lint.js';

export type LineMeta = {see?: string; source?: string; quote?: string; shots?: number[]};
export const MAX_DESCRIPTIVE = 6; // commentary: middle lines without a quote (src/draft/commentary.ts MAX_BARE)

// a line that explains, compares, generalises or tells history states a fact; one that says what the footage shows does not.
// The LLM writer invented a twist in an unquoted line (docs/COMMENTARY.md "LLM vs hand"): such words need a quote behind them.
const CLAIM = /\b(because|that's why|that is why|the reason|which means|this means|so that|in order to|prevents?|stops? \w+ from|keeps? \w+ from|than|always|never|the (?:world's|only|first|largest|biggest|oldest|fastest|strongest|hottest)|invented|discovered|centuries|years ago|used to|is called|is made of|made from|percent|degrees|times (?:stronger|faster|hotter|bigger|lighter|heavier|cheaper))\b/gi;
/** Pure: the claim words in a spoken line ("because", "than", "invented", ...); [] for a line that only describes. */
export const claimWords = (t: string) => [...new Set((t.match(CLAIM) ?? []).map(w => w.toLowerCase()))];

const wc = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
const nSentences = (t: string) => t.split(/(?<=[.!?])\s+/).filter(s => s.trim()).length;
const none = (s?: string) => !s?.trim() || s.trim() === '-';

export function lineChecks(format: string | undefined, say: string[], lines: LineMeta[], shotNs?: number[]): {lines: string[][]; all: string[]} {
  const all: string[] = [], cm = format === 'commentary';
  if (lines.length !== say.length) all.push(`lines.json has ${lines.length} lines, the script has ${say.length}`);
  const out = say.map((t, i) => {
    const l = lines[i] ?? {}, p: string[] = [], w = wc(t), nums = spokenNumbers(t);
    if (w < 3 || w > 16) p.push(`${w} words (3-16)`);
    if (nSentences(t) > 1) p.push(`${nSentences(t)} sentences (one per line)`);
    if (none(l.see)) p.push('no "see": write what the camera shows (mute test)');
    if (!cm && nums.length && none(l.source)) p.push(`number ${nums[0]} without a source`);
    if (cm) {
      if (!l.shots?.length) p.push('no shot');
      const missing = (l.shots ?? []).filter(n => shotNs && !shotNs.includes(n));
      if (missing.length) p.push(`shot S${missing.join(', S')} is not in the shot list`);
      const q = none(l.quote) ? [] : spokenNumbers(l.quote!);
      const bad = nums.filter(n => !q.includes(n));
      if (bad.length) p.push(`number ${bad[0]} is not in this line's quote`);
      const cw = i > 0 && i < say.length - 1 && none(l.quote) ? claimWords(t) : [];
      if (cw.length) p.push(`claim ("${cw.join('", "')}") without a quote: add the source words or say what the shot shows`);
    }
    return p;
  });
  const desc = say.filter((_, i) => i > 0 && i < say.length - 1 && none(lines[i]?.quote)).length; // hook and payoff need none (quoteErrors)
  if (cm && desc > MAX_DESCRIPTIVE) all.push(`${desc} middle lines have no quote (max ${MAX_DESCRIPTIVE})`);
  return {lines: out, all};
}
