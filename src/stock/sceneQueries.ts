// Footage queries written as concrete scenes: an LLM (free provider chain, src/llm) names what a camera would film for each sentence
// ("woman paying grocery checkout"), not the sentence's own words ("prices rose sixfold" -> a rose), and the real named thing the sentence is about
// ("This building, 23 hits." with the facts -> "Empire State Building"), searched on Wikimedia Commons too. Cached per sentence in <epDir>/build/scene-queries.json.
import fs from 'node:fs';
import path from 'node:path';
import {chat, STAGE_MODELS} from '../llm/llm.js';
import {extractJson} from '../llm/json.js';

const SYS = `You pick real photos and stock footage for an explainer video. For every numbered sentence:
- "name": the real, specific thing the sentence is about, if there is one (a named place, building, landmark, event, natural phenomenon, species, spacecraft), as its proper name a photo archive like Wikimedia Commons would use, e.g. "Empire State Building lightning", "Catatumbo lightning", "Lake Maracaibo". Use the facts to resolve "this building" or "the lake", and keep the name while the following sentences still talk about the same thing ("250 bolts daily," after "Lake Maracaibo" -> "Catatumbo lightning"). null when there is none.
- "queries": 2 search queries for a stock video site (Pixabay, Pexels): 2-4 plain lowercase English words naming a concrete scene a camera can film, the scene a viewer accepts as showing that sentence: who + doing what + where, or an object in use. Good: "woman grocery checkout", "hands counting cash", "frozen phone snow", "lightning over city". For an abstract sentence pick the everyday situation it implies.
Never numbers, charts, graphs, arrows, text, signs, logos, brands, famous people, maps or flags. Output ONLY JSON: {"q": [{"i": 1, "name": null, "queries": ["...", "..."]}]}`;
const BAD = /\b(chart|graph|arrows?|icons?|symbols?|signs?|text|logo|brand|maps?|flags?|percent\w*|numbers?|digital|abstract|concept|3d|infographic)\b/;
export const cleanScene = (q: unknown): string | null => { const t = String(q ?? '').toLowerCase().replace(/[^a-z' -]/g, ' ').replace(/\s+/g, ' ').trim(); const n = t.split(' ').length; return n >= 2 && n <= 4 && !BAD.test(t) ? t : null; };
const cleanName = (q: unknown): string | undefined => { const t = String(q ?? '').replace(/[^A-Za-z0-9' -]/g, ' ').replace(/\s+/g, ' ').trim(); return t && t !== 'null' && t.split(' ').length <= 5 ? t : undefined; };

export type SceneQ = {name?: string; queries: string[]};
type Chat = (o: {system: string; messages: {role: 'user'; content: string}[]; json: boolean; model?: string}) => Promise<string>;
/** Per sentence (index-aligned with `sentences`): the real named subject (if any) and up to 2 scene queries. Never throws: a failed batch leaves its beats empty. */
export async function sceneQueries(epDir: string, title: string, sentences: string[], o: {chat?: Chat; log?: (m: string) => void; facts?: string[]} = {}): Promise<SceneQ[]> {
  const cf = path.join(epDir, 'build', 'scene-queries.json');
  let cache: Record<string, SceneQ | string[]> = {};
  try { cache = JSON.parse(fs.readFileSync(cf, 'utf8')); } catch { /* none yet */ }
  const todo = [...new Set(sentences.filter(s => s && (!cache[s] || Array.isArray(cache[s]))))]; // string[] = an entry from before names were asked
  for (let k = 0; k < todo.length; k += 12) {
    const batch = todo.slice(k, k + 12);
    try {
      const facts = o.facts?.length ? `Facts behind the script:\n${o.facts.slice(0, 8).map(f => `- ${f}`).join('\n')}\n\n` : '';
      const txt = await (o.chat ?? chat)({system: SYS, json: true, model: STAGE_MODELS.check, messages: [{role: 'user', content: `Video topic: ${title}\n${facts}${batch.map((s, j) => `${j + 1}. ${s}`).join('\n')}`}]});
      const j = extractJson(txt) as {q?: {i?: unknown; name?: unknown; queries?: unknown[]}[]};
      for (const x of j.q ?? []) if (batch[Number(x.i) - 1]) cache[batch[Number(x.i) - 1]] = {...(cleanName(x.name) ? {name: cleanName(x.name)} : {}), queries: (x.queries ?? []).map(cleanScene).filter((q): q is string => !!q).slice(0, 2)};
    } catch (e) { o.log?.(`scene queries batch ${k / 12 + 1} failed: ${(e as Error).message.slice(0, 80)}`); }
  }
  if (todo.length) { fs.mkdirSync(path.dirname(cf), {recursive: true}); fs.writeFileSync(cf, JSON.stringify(cache, null, 2)); }
  return sentences.map(s => { const c = cache[s]; return !c ? {queries: []} : Array.isArray(c) ? {queries: c} : c; });
}
