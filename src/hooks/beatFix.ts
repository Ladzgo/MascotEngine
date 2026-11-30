// Per-beat fix (ROADMAP B2.5): "not good" + a note -> one LLM call -> a small patch for that beat only (line, pop-up word, emphasis, sticker).
import {SETUP} from '../draft/story.js';

export type BeatPatch = {narration?: string; pop?: {text?: string; off?: boolean}; emphasis?: string[]; sticker?: {text: string} | null; why: string};
type Ask = (o: {system: string; messages: {role: 'user'; content: string}[]; json?: boolean; model?: string}) => Promise<string>;
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** Pure: validate the model's answer; unknown/invalid fields dropped, a first line keeps the hook rules (≤ 9 words, no slow intro). */
export function cleanPatch(raw: unknown, o: {first: boolean; old: string}): BeatPatch {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, p: BeatPatch = {why: typeof r.why === 'string' ? r.why.slice(0, 200) : ''};
  const n = typeof r.narration === 'string' ? r.narration.trim() : '';
  if (n && n !== o.old && words(n) <= 45 && !(o.first && (words(n) > 9 || SETUP.test(n)))) p.narration = n;
  if (typeof r.pop === 'string' && r.pop.trim()) p.pop = {text: r.pop.trim().slice(0, 40)};
  if (r.hidePop === true) p.pop = {off: true}; // only an explicit flag hides it: models send pop: null for 'unchanged'
  if (Array.isArray(r.emphasis)) p.emphasis = r.emphasis.filter((x): x is string => typeof x === 'string').map(x => x.trim()).filter(Boolean).slice(0, 4);
  if (typeof r.sticker === 'string') p.sticker = r.sticker.trim() ? {text: r.sticker.trim().slice(0, 14).toUpperCase()} : null;
  return p;
}

export async function fixBeat(o: {title: string; lines: string[]; n: number; note: string}, ask: Ask, model?: string): Promise<BeatPatch> {
  const i = o.n - 1, out = await ask({model, json: true,
    system: 'You fix ONE beat of a YouTube Short (English) following the viewer note. Change only what the note asks; omit every field you do not change. Fields you may return: narration (the spoken line; keep EVERY fact and number of the old line, keep it about as long unless asked; line 1 must stay a hook of max 9 words), pop (the big on-screen word, 1-3 words), hidePop (true only if the note asks to remove the on-screen word), emphasis (words to stress), sticker (an onomatopoeia like WHOOSH!, "" to remove), why (one short sentence). JSON only.',
    messages: [{role: 'user', content: `Video: ${o.title}\n${o.lines.map((l, k) => `${k + 1}${k === i ? ' (THIS BEAT)' : ''}. ${l}`).join('\n')}\n\nNote for beat ${o.n}: ${o.note}`}]});
  try { return cleanPatch(JSON.parse(out), {first: i === 0, old: o.lines[i]}); } catch { return {why: 'The model answer was not usable. Try a clearer note.'}; }
}
