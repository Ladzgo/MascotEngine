// 16:9 footage queries written as concrete scenes: an LLM (free provider chain, src/llm) names what a camera would film for each sentence
// ("woman paying grocery checkout"), not the sentence's own words ("prices rose sixfold" -> a rose). Cached per sentence in <epDir>/build/scene-queries.json.
import fs from 'node:fs';
import path from 'node:path';
import {chat, STAGE_MODELS} from '../llm/llm.js';
import {extractJson} from '../llm/json.js';

const SYS = `You pick real stock footage for an explainer video. For every numbered sentence write 2 search queries for a stock video site (Pixabay, Pexels).
Each query: 2-4 plain lowercase English words naming a concrete scene a camera can film, the scene a viewer accepts as showing that sentence: who + doing what + where, or an object in use.
Good: "woman grocery checkout", "hands counting cash", "empty wallet", "farmer planting seeds", "frozen phone snow". For an abstract sentence pick the everyday situation it implies.
Never numbers, charts, graphs, arrows, text, signs, logos, brands, famous people, maps or flags. Output ONLY JSON: {"q": [{"i": 1, "queries": ["...", "..."]}]}`;
const BAD = /\b(chart|graph|arrows?|icons?|symbols?|signs?|text|logo|brand|maps?|flags?|percent\w*|numbers?|digital|abstract|concept|3d|infographic)\b/;
export const cleanScene = (q: unknown): string | null => { const t = String(q ?? '').toLowerCase().replace(/[^a-z' -]/g, ' ').replace(/\s+/g, ' ').trim(); const n = t.split(' ').length; return n >= 2 && n <= 4 && !BAD.test(t) ? t : null; };

type Chat = (o: {system: string; messages: {role: 'user'; content: string}[]; json: boolean; model?: string}) => Promise<string>;
/** Up to 2 scene queries per sentence (index-aligned with `sentences`; [] when the model gave none). Never throws: a failed batch leaves its beats empty. */
export async function sceneQueries(epDir: string, title: string, sentences: string[], o: {chat?: Chat; log?: (m: string) => void} = {}): Promise<string[][]> {
  const cf = path.join(epDir, 'build', 'scene-queries.json');
  let cache: Record<string, string[]> = {};
  try { cache = JSON.parse(fs.readFileSync(cf, 'utf8')); } catch { /* none yet */ }
  const todo = [...new Set(sentences.filter(s => s && !cache[s]))];
  for (let k = 0; k < todo.length; k += 12) {
    const batch = todo.slice(k, k + 12);
    try {
      const txt = await (o.chat ?? chat)({system: SYS, json: true, model: STAGE_MODELS.check, messages: [{role: 'user', content: `Video topic: ${title}\n\n${batch.map((s, j) => `${j + 1}. ${s}`).join('\n')}`}]});
      const j = extractJson(txt) as {q?: {i?: number; queries?: unknown[]}[]};
      for (const x of j.q ?? []) if (typeof x.i === 'number' && batch[x.i - 1]) cache[batch[x.i - 1]] = (x.queries ?? []).map(cleanScene).filter((q): q is string => !!q).slice(0, 2);
    } catch (e) { o.log?.(`scene queries batch ${k / 12 + 1} failed: ${(e as Error).message.slice(0, 80)}`); }
  }
  if (todo.length) { fs.mkdirSync(path.dirname(cf), {recursive: true}); fs.writeFileSync(cf, JSON.stringify(cache, null, 2)); }
  return sentences.map(s => cache[s] ?? []);
}
