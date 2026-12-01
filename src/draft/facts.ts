// Fact research before the outline (free, keyless): the model names Wikipedia articles, we fetch their plain text,
// the model picks 3-6 surprising facts, and only facts whose numbers and wording appear in the fetched text survive.
// The story judge kept asking for "a surprising fact" the script could not have without inventing one.
import {extractJson, type Client} from '../llm/llm.js';
import {MODEL} from './draft.js';
import {spokenNumbers} from './lint.js';

export type Fact = {text: string; numbers: number[]; source: string; title: string; /** the named thing the fact is about (photo search) */ subject?: string; /** the article sentence it came from, verbatim */ quote?: string};
export type Page = {title: string; url: string; text: string};
/** Article sentences (Wikipedia extracts: one paragraph per line, no markup). */
export const sentencesOf = (t: string) => (t.match(/(?:[^.!?\n]|[.!?](?![\s]|$))+[.!?]?/gm) ?? []).map(s => s.trim()).filter(s => s.length > 20 && !/^=/.test(s));
/** The verbatim article sentence sharing the most content words with a (paraphrased) fact. */
export function sourceSentence(fact: string, source: string): string {
  const fw = new Set(norm(fact).split(' ').filter(w => w.length >= 4));
  let best = '', score = 0;
  for (const s of sentencesOf(source)) { const k = norm(s).split(' ').filter(w => fw.has(w)).length; if (k > score) { score = k; best = s; } }
  return best;
}
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
const UA = {'User-Agent': 'MascotEngine/0.1 (local explainer-video tool)'};
const text = (r: {content: Array<{type: string; text?: string}>}) => r.content.filter(c => c.type === 'text').map(c => c.text ?? '').join('');
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9.%\s]/g, ' ').replace(/\s+/g, ' ');

/** Plain text of a whole Wikipedia article and its canonical URL; null when it does not exist. */
export async function wikiText(title: string, f: Fetcher = fetch): Promise<{title: string; url: string; text: string} | null> {
  const u = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts|info&inprop=url&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(title)}`;
  try {
    let r = await f(u, {headers: UA, signal: AbortSignal.timeout(15000)});
    // Wikimedia answers bursts with 429 (a missing article is a 200 with "missing"): back off and retry twice
    for (let k = 1; r.status === 429 && k <= 2; k++) { await new Promise(res => setTimeout(res, 1000 * Math.max(Number(r.headers.get('retry-after')) || 0, 2 * k))); r = await f(u, {headers: UA, signal: AbortSignal.timeout(15000)}); }
    if (!r.ok) return null;
    const p = Object.values(((await r.json()) as {query?: {pages?: Record<string, {title?: string; extract?: string; fullurl?: string; missing?: string}>}}).query?.pages ?? {})[0];
    return p && !('missing' in p) && p.extract && p.fullurl ? {title: p.title ?? title, url: p.fullurl, text: p.extract} : null;
  } catch { return null; }
}

/** Top article titles from Wikipedia's full-text search ([] on any failure). */
export async function wikiSearch(q: string, f: Fetcher = fetch): Promise<string[]> {
  try {
    const r = await f(`https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=3&format=json&srsearch=${encodeURIComponent(q)}`, {headers: UA, signal: AbortSignal.timeout(15000)});
    if (!r.ok) return [];
    return (((await r.json()) as {query?: {search?: {title?: string}[]}}).query?.search ?? []).map(x => String(x.title ?? '')).filter(Boolean);
  } catch { return []; }
}

/** A fact is kept only when every number it states appears in the source and most of its content words do too. */
export function grounded(fact: string, source: string, needNumber = true): boolean {
  const src = norm(source), srcNums = new Set(spokenNumbers(source));
  const nums = spokenNumbers(fact);
  if ((needNumber && !nums.length) || !nums.every(n => srcNums.has(n))) return false;
  const words = norm(fact).split(' ').filter(w => w.length >= 5);
  return words.length > 0 && words.filter(w => src.includes(w)).length / words.length >= 0.6;
}

const names = (t: string) => new Set([...t.matchAll(/(?<=[^.!?\s]\s+)([A-Z][a-z]{2,})/g)].map(m => m[1].toLowerCase())); // capitalised words inside a sentence
/** A named-subject topic (the Moon) keeps only facts about that subject: a fact naming other bodies only (Mercury, the Sun) put "Mercury's Twist" into a Moon Short (sc-moon2). */
export function onSubject(facts: Fact[], topic: string): Fact[] {
  const tw = new Set(topic.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  const subj = new Set(facts.flatMap(f => [...names(f.text)]).filter(w => tw.has(w)));
  return subj.size ? facts.filter(f => { const n = names(f.text); return !n.size || [...n].some(w => subj.has(w)); }) : facts;
}

/** `mechanism`: the script explains how or why something works (story.ts SHAPES), so a fact may be a plain sentence without a figure. */
export async function researchFacts(client: Client, topic: string, o: {model?: string; log?: (m: string) => void; fetcher?: Fetcher; mechanism?: boolean; /** filled with the fetched articles (exact-quote checks) */ pages?: Page[]} = {}): Promise<Fact[]> {
  const log = o.log ?? (() => {});
  let titles: string[] = [];
  try {
    // "Why are airplane windows round" named only "Round window" (the ear): mechanism topics ask for the object and the event that explains it
    // + one story article (user 12-01, coin Short "flat, textbook"): Newton hunting coin clippers was the story, Wikipedia's "Coin" never says it
    const want = o.mechanism ? 'that explain how or why this works: the object itself and the event, material or engineering problem behind it (e.g. for "why manhole covers are round": "Manhole cover"), and as the 4th title the most dramatic REAL story connected to it: a person, crime, disaster, trial or record (e.g. for "why coins have ridged edges": "William Chaloner")' : 'most likely to contain surprising, numeric facts about this exact topic';
    const n = o.mechanism ? 4 : 3;
    const j = extractJson(text(await client.messages.create({model: o.model ?? MODEL, max_tokens: 300, system: `Name the 3 English Wikipedia article titles ${want} (specific articles, not broad ones like "Inflation" when a narrower one exists; never a different thing with the same words). Exact article titles only. Output ONLY JSON: {"titles": [${n} strings]}`, messages: [{role: 'user', content: `Topic: ${topic}`}]}))) as {titles?: unknown};
    titles = (Array.isArray(j.titles) ? j.titles : []).map(x => String(x).trim()).filter(Boolean).slice(0, n);
  } catch (e) { log(`facts: no article titles (${(e as Error).message.slice(0, 60)})`); return []; }
  const pages = (await Promise.all(titles.map(t => wikiText(t, o.fetcher)))).filter((p): p is NonNullable<typeof p> => !!p);
  // model titles are guesses ("Shape of an airplane window" does not exist): fewer than 2 found -> Wikipedia's own search on the topic fills up
  if (pages.length < 2) for (const t of (await wikiSearch(topic, o.fetcher)).filter(t => !pages.some(p => p.title === t)).slice(0, 3 - pages.length)) { const p = await wikiText(t, o.fetcher); if (p) pages.push(p); }
  if (!pages.length) { log(`facts: none of ${titles.join(', ')} found on Wikipedia`); return []; }
  o.pages?.push(...pages);
  const out: Fact[] = [];
  for (const p of pages) {
    try {
      // only sentences with a figure go to the model: intros are mostly definitions (0 usable facts on 'Inflation' from the first 8000 characters)
      // mechanism topics: sentences naming a topic word go first (the Comet's window cracks sit deep in a long article)
      const kw = (topic.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(w => !['why', 'does', 'have', 'they', 'their', 'with', 'what'].includes(w)).map(w => w.replace(/s$/, ''));
      const sents = (p.text.match(/[^.!?\n]+[.!?]/g) ?? []).filter(x => (o.mechanism || /\d/.test(x)) && !/^\s*(\^|ISBN|doi)/i.test(x));
      const numeric = (o.mechanism ? [...sents.filter(x => kw.some(w => x.toLowerCase().includes(w))), ...sents.filter(x => !kw.some(w => x.toLowerCase().includes(w)))] : sents).join(' ').slice(0, 7000);
      if (!numeric) continue;
      const kind = o.mechanism ? 'explains the mechanism or names a concrete physical detail (a number is welcome but not required; numbers exactly as written in the text)' : 'contains at least one number exactly as written in the text';
      const j = extractJson(text(await client.messages.create({model: o.model ?? MODEL, max_tokens: 700, system: `From the article text, copy up to 3 facts that would surprise a general viewer AND directly support the point of the topic as a viewer would ask it (for "why a daily coffee costs more than you think" a world production figure does not count; a price or a habit cost does). Return an empty list when nothing fits; never stretch. Each fact is ONE sentence close to the article wording and ${kind}. "subject" is the specific named thing the fact is about, as you would search for its photo (e.g. "Empire State Building", "Lake Maracaibo"), else the article title. Output ONLY JSON: {"facts": [{"text": string, "subject": string}]}`, messages: [{role: 'user', content: `Topic: ${topic}\nArticle "${p.title}" (sentences with figures):\n${numeric}`}]}))) as {facts?: unknown};
      for (const x of Array.isArray(j.facts) ? j.facts : []) {
        const t = String(typeof x === 'object' && x ? (x as {text?: unknown}).text ?? '' : x).trim();
        // the named thing goes to facts.json so the visuals fetch the real Empire State Building, not "tall building" (wr-lightning3 "This building, 23 hits")
        const subject = String((typeof x === 'object' && x ? (x as {subject?: unknown}).subject : '') || p.title).trim().slice(0, 80);
        if (grounded(t, p.text, !o.mechanism)) out.push({text: t, numbers: spokenNumbers(t), source: p.url, title: p.title, subject, quote: sourceSentence(t, p.text)});
        else log(`facts: dropped (not in "${p.title}"): ${t.slice(0, 90)}`);
      }
    } catch (e) { log(`facts: "${p.title}" skipped (${(e as Error).message.slice(0, 80)})`); } // a spent quota read as "0 sourced facts" (wr-lightning4)
  }
  const on = onSubject(out, topic);
  if (on.length < out.length) log(`facts: ${out.length - on.length} about another subject dropped`);
  log(`facts: ${on.length} sourced facts from ${pages.map(p => p.title).join(', ')}`);
  return on.slice(0, 6);
}
