import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {MODEL} from '../draft/draft.js';
import {NO_PROVIDER, STAGE_MODELS, extractJson, type Client} from '../llm/llm.js';
import {grounded, wikiText, type Fetcher} from '../draft/facts.js';
import {channelContext, channelDir, type Channel} from '../channel/channel.js';

export {MODEL};
export const MISSING_KEY = NO_PROVIDER;

export type ChannelInfo = Channel;

export const Format = z.enum(['explainer', 'myth_vs_fact', 'story', 'how_to', 'comparison']);
export const Idea = z.object({
  id: z.string(), title: z.string().min(3), angle: z.string().min(3), hook: z.string().min(3),
  whyInteresting: z.string().min(3), format: Format,
  difficulty: z.number().int().min(1).max(3),
  needsSources: z.array(z.string()).default([]),
  /** Angle package: narrative device (src/draft/story.ts ids), who it is for, and 3 surprising checkable facts. */
  device: z.string().max(24).optional(),
  viewer: z.string().max(200).optional(),
  facts: z.array(z.object({fact: z.string().min(3).max(300), source: z.string().max(200).optional(), calc: z.string().max(120).optional()})).max(5).optional(),
  /** English Wikipedia article that backs the facts (checked by rankIdeas). */
  wiki: z.string().max(120).optional(),
  /** rankIdeas: judge score 0-100 (curiosity gap, surprise, broad appeal, Short fit), facts found in the wiki article, final rank. */
  judge: z.number().optional(), checked: z.number().int().optional(), score: z.number().optional(),
  status: z.enum(['new', 'drafted', 'dismissed']).default('new'),
  episodeId: z.string().optional(), createdAt: z.string(),
});
export type Idea = z.infer<typeof Idea>;
export type IdeasFile = {generatedAt: string; ideas: Idea[]};

export function slug(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'idea';
}

const ADVICE = [/guarantee/i, /risk[- ]free/i, /can'?t lose/i, /get rich/i, /you should (buy|sell|invest)/i, /sure thing/i, /will (double|triple)/i];

export function buildSystem(ch: ChannelInfo): string {
  return `You generate video ideas for a YouTube channel.
${channelContext(ch)}

What wins on YouTube Shorts / TikTok / Reels: a scroll-stopping idea is a TRUE, counter-intuitive claim about something nearly everyone has seen, used, paid for or wondered about (everyday objects, the body, food, money habits, famous places, nature). The title opens a curiosity gap: the viewer has a wrong or no answer and wants the real one, which the video gives in under 50 seconds with one mechanism and one surprising number. Prefer "Why X does Y" / "the real reason" / "X is not what you think" shapes over lists and how-tos. FUN beats worthy: at least half of the batch should be genuinely funny, absurd or weird-but-true (a law that sounds made up, an animal or object behaving ridiculously, a historical blunder, a bizarre record, an everyday thing with an embarrassing origin) - the kind of fact people send to a friend with "wait, what?". Dry textbook science is the last resort. Avoid niche jargon, insider topics and anything only an expert would care about, and stay away from politics, religion, abortion, vaccines/medical advice and tragedies. Worn-out title phrases are banned: "than you think", "the truth about", "the real cost of", "is lying to you", "hidden". The claim must be literally true as stated (no "grows every day" for a summer-heat effect).

Rules: ideas must be specific (one concrete claim, number or situation, not a broad subject), surprising, and non-clickbait (no "you won't believe", no fear-baiting). Each has a clear opinion/angle. No guaranteed-returns or advice claims, never tell viewers what to buy, sell or hold. Every idea needs an angle package: a hook that contains a number or a named person, a target viewer, and 3 surprising facts with sources (or a calc). Every idea must be checkable: list what facts must be verified in needsSources. Write every field (title, angle, hook, whyInteresting) in the channel's language; keep the JSON keys and the format/difficulty values exactly as specified. Do not repeat or lightly reword the titles listed as already used, and do not reuse their core claim in a new wrapper. Vary the formats across the batch; about a third of the titles should contain a concrete number, amount or timeframe; never write generic titles like "Everything you need to know about X".

Output ONLY one JSON object (no prose, no code fences):
{"ideas": [{"title": string, "angle": string (the opinion/take), "hook": string (first spoken sentence, 15 words max), "whyInteresting": string (1-2 lines: curiosity gap, stakes, timeliness), "format": "explainer"|"myth_vs_fact"|"story"|"how_to"|"comparison", "difficulty": 1|2|3 (production effort), "needsSources": [string], "device": "anecdote"|"myth_reality"|"simulation"|"mistake_reveal"|"countdown"|"banks_trick"|"before_after"|"question_chain"|"quiz_reveal" (the story shape that fits this idea best; vary it across the batch; quiz_reveal = the viewer guesses a surprising thing from 3-4 clues before the reveal, for a weird-but-true answer), "viewer": string (one line: who this is for and what they are doing right now), "facts": [exactly 3 surprising, checkable facts: {"fact": string with a concrete number, "source": "named official source or outlet", "calc": "simple arithmetic that produces the number, when derived"}], "wiki": string (the exact title of the English Wikipedia article that states these facts; facts are checked against it)}]}`;
}

export function buildUser(count: number, used: string[], focus?: string): string {
  return `Generate ${count} ideas.${focus ? `\nFocus: ${focus}` : ''}\nAlready used titles (avoid):\n${used.length ? used.map(t => `- ${t}`).join('\n') : '(none)'}`;
}

const STOPW = new Set(['the', 'and', 'for', 'why', 'how', 'what', 'your', 'you', 'are', 'is', 'to', 'of', 'in', 'on', 'a', 'an', 'do', 'does', 'really', 'actually']);
const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, '');
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter(w => w.length > 2 && !STOPW.has(w)).map(stem);
function similar(a: string, b: string): boolean {
  const x = new Set(norm(a)), y = new Set(norm(b));
  if (!x.size || !y.size) return false;
  let inter = 0; x.forEach(w => { if (y.has(w)) inter++; });
  return inter / (x.size + y.size - inter) >= 0.6 || (inter >= 3 && inter / Math.min(x.size, y.size) >= 0.75); // second clause: a short title mostly contained in a longer one ('Eiffel Tower Grows in Summer' / '... Grows by Inches Each Day')
}

const VAGUE = /^(everything|all about|the truth about|introduction to|a guide to|guide to|understanding|the basics of|money tips|things you)\b/i;
const CLICKBAIT = /\b(shocking|won'?t believe|secret|nobody tells|they don'?t want|insane|destroy|exposed|than you think|is lying to you)\b/i;

/** Specificity score: numbers and a real claim up, vague/clickbait titles down. < 0 is dropped as too vague. */
export function specificity(i: Pick<Idea, 'title' | 'needsSources'>): number {
  const words = i.title.trim().split(/\s+/).length;
  let s = 0;
  if (/[\d$%]/.test(i.title)) s += 2;
  if (words >= 5 && words <= 12) s += 1; else if (words <= 3) s -= 3; else if (words > 16) s -= 1;
  if (VAGUE.test(i.title.trim())) s -= 3;
  if (CLICKBAIT.test(i.title)) s -= 2;
  if (i.needsSources.length) s += 1;
  return s;
}

export function lintIdeas(ideas: Idea[], o: {banned: string[]; used: string[]}): {kept: Idea[]; dropped: string[]} {
  const kept: Idea[] = [], dropped: string[] = [];
  const seen = [...o.used];
  for (const i of ideas) {
    const text = `${i.title} ${i.angle} ${i.hook}`;
    const ban = o.banned.find(b => b.trim() && text.toLowerCase().includes(b.trim().toLowerCase()));
    if (ban) { dropped.push(`${i.title}: banned topic "${ban}"`); continue; }
    if (ADVICE.some(re => re.test(text))) { dropped.push(`${i.title}: guarantee/advice wording`); continue; }
    if (specificity(i) < 0) { dropped.push(`${i.title}: too vague or clickbait`); continue; }
    if (seen.some(t => similar(t, i.title))) { dropped.push(`${i.title}: duplicate`); continue; }
    seen.push(i.title); kept.push(i);
  }
  return {kept: kept.map((i, n) => ({i, n})).sort((a, b) => specificity(b.i) - specificity(a.i) || a.n - b.n).map(x => x.i), dropped};
}

function parse(text: string, now: string): {ideas?: Idea[]; errors: string[]} {
  let raw: any;
  try { raw = extractJson(text); } catch (e) { return {errors: [`Output is not valid JSON: ${(e as Error).message}`]}; }
  if (!raw || !Array.isArray(raw.ideas) || !raw.ideas.length) return {errors: ['Expected {"ideas": [...]} with at least one idea.']};
  const errors: string[] = [], ideas: Idea[] = [];
  raw.ideas.forEach((r: any, n: number) => {
    const res = Idea.safeParse({...r, id: slug(String(r?.title ?? '')), status: 'new', createdAt: now});
    if (res.success) ideas.push(res.data);
    else errors.push(...res.error.issues.map(i => `ideas.${n}.${i.path.join('.')}: ${i.message}`));
  });
  return ideas.length ? {ideas, errors} : {errors}; // one malformed idea (a made-up format) no longer sinks the batch
}

export async function generateIdeas(o: {
  client: Client; channel: ChannelInfo; count: number; focus?: string; used: string[]; model?: string; now?: string;
}): Promise<{ideas: Idea[]; dropped: string[]}> {
  const now = o.now ?? new Date().toISOString();
  const system = buildSystem(o.channel);
  const messages: Array<{role: 'user' | 'assistant'; content: string}> = [{role: 'user', content: buildUser(o.count, o.used, o.focus)}];
  let last: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await o.client.messages.create({model: o.model ?? MODEL, max_tokens: 6000, system, messages});
    const text = res.content.filter(c => c.type === 'text').map(c => c.text ?? '').join('');
    const {ideas, errors} = parse(text, now);
    if (ideas) {
      let {kept, dropped} = lintIdeas(ideas, {banned: o.channel.bannedTopics, used: o.used});
      // small local models repeat themselves: one top-up call for the missing ones, told what was already taken or rejected
      if (kept.length < o.count) {
        try {
          const avoid = [...o.used, ...kept.map(k => k.title), ...ideas.map(x => x.title)];
          const r2 = await o.client.messages.create({model: o.model ?? MODEL, max_tokens: 6000, system, messages: [{role: 'user', content: buildUser(o.count - kept.length, avoid, [o.focus, 'Pick clearly different subtopics from everything listed.'].filter(Boolean).join('\n'))}]});
          const p2 = parse(r2.content.filter(c => c.type === 'text').map(c => c.text ?? '').join(''), now);
          if (p2.ideas) { const l2 = lintIdeas(p2.ideas, {banned: o.channel.bannedTopics, used: [...o.used, ...kept.map(k => k.title)]}); kept = lintIdeas([...kept, ...l2.kept], {banned: [], used: []}).kept; dropped = [...dropped, ...l2.dropped]; }
        } catch { /* keep what we have */ }
      }
      return {ideas: kept.slice(0, o.count), dropped};
    }
    last = errors;
    messages.push({role: 'assistant', content: text}, {
      role: 'user', content: `The JSON failed validation. Fix these errors and output the full corrected JSON only:\n- ${errors.join('\n- ')}`,
    });
  }
  throw new Error(`Ideas failed validation after retry:\n- ${last.join('\n- ')}`);
}

export const MISCONCEPTION_LISTS = ['List of common misconceptions about science, technology, and mathematics', 'List of common misconceptions about history', 'List of common misconceptions about arts and culture'];
/** Seed material for scroll-stopping ideas: n random entries of Wikipedia's misconception lists (a popular belief + the sourced correction:
 *  broad appeal, surprise and checkability in one), skipping entries that overlap used titles. Empty when offline. */
export async function misconceptionSeeds(n: number, used: string[], o: {fetcher?: Fetcher; rand?: () => number} = {}): Promise<{wiki: string; text: string}[]> {
  const rand = o.rand ?? Math.random, all: {wiki: string; text: string}[] = [];
  for (const t of MISCONCEPTION_LISTS) {
    const p = await wikiText(t, o.fetcher);
    for (const para of (p?.text ?? '').split('\n')) if (para.length >= 140 && para.length <= 900 && !/^=|see also|references/i.test(para)) all.push({wiki: p!.title, text: para.trim()});
  }
  const fresh = all.filter(s => !used.some(u => similar(u, s.text.slice(0, 120))));
  for (let i = fresh.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [fresh[i], fresh[j]] = [fresh[j], fresh[i]]; }
  return fresh.slice(0, n);
}
/** Wikipedia's "Unusual articles" pages that list real, odd, often funny topics (other subpages exist but these four are big and stable). */
export const UNUSUAL_PAGES = ['Wikipedia:Unusual articles/Places and infrastructure', 'Wikipedia:Unusual articles/History', 'Wikipedia:Unusual articles/Science', 'Wikipedia:Unusual articles/Language'];
/** Seed material for funny / weird-but-true ideas (user 12-01: "sokkal erdekesebb es vicces temak"): the lead of n random articles linked from
 *  one Unusual articles page, used topics skipped. Some links are plain context (a country): the generator and the judge drop those. [] offline. */
export async function unusualSeeds(n: number, used: string[], o: {fetcher?: Fetcher; rand?: () => number} = {}): Promise<{wiki: string; text: string}[]> {
  const rand = o.rand ?? Math.random, f = o.fetcher ?? fetch, page = UNUSUAL_PAGES[Math.floor(rand() * UNUSUAL_PAGES.length)];
  let titles: string[] = [];
  try {
    const r = await f(`https://en.wikipedia.org/w/api.php?action=query&prop=links&plnamespace=0&pllimit=max&format=json&titles=${encodeURIComponent(page)}`, {headers: {'User-Agent': 'MascotEngine/1.0'}, signal: AbortSignal.timeout(15000)});
    titles = Object.values(((await r.json()) as {query?: {pages?: Record<string, {links?: {title: string}[]}>}}).query?.pages ?? {}).flatMap(p => p.links ?? []).map(l => l.title);
  } catch { return []; }
  for (let i = titles.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [titles[i], titles[j]] = [titles[j], titles[i]]; }
  const out: {wiki: string; text: string}[] = [];
  for (const t of titles.filter(t => !used.some(u => similar(u, t))).slice(0, n * 2)) { // one at a time: Wikimedia 429s bursts
    if (out.length >= n) break;
    const lead = (await wikiText(t, o.fetcher))?.text.split('\n').filter(x => x.length >= 80 && !x.startsWith('=')).slice(0, 2).join(' ').slice(0, 900);
    if (lead && lead.length >= 140) out.push({wiki: t, text: lead});
  }
  return out;
}
export const seedFocus = (seeds: {wiki: string; text: string}[]) => seeds.length ? `True, sourced material (Wikipedia: lists of common misconceptions, and leads of its "unusual articles" - odd, funny, true topics). Build most ideas on ONE of these entries when it fits the channel niche: the common belief (or the absurd fact) is the hook, the correction (or the explanation) is the payoff; skip an entry that is just a country, a person's biography or a dry definition; copy facts close to the entry wording and set "wiki" to the list title given in brackets. Never add claims the entry does not make. Titles stay a plain claim or a why-question about the everyday thing ("Bulls don't hate red", "Why your goldfish remembers you"), never "Topic: A or B?".\n${seeds.map((s, i) => `${i + 1}. [${s.wiki}] ${s.text}`).join('\n')}` : '';

const JUDGE_SYSTEM =`You pick topics for YouTube Shorts / TikTok / Reels. Score each idea 0-100 as the share of casual scrollers who would stop and watch to the end:
curiosity gap (0-25): the title makes the viewer feel they do not know the answer and want it;
surprise (0-20): the answer contradicts what most people believe, with one striking number;
broad appeal (0-20): about something nearly everyone has seen, used, paid for or wondered about (not niche, not jargon);
fun (0-20): funny, absurd or weird-but-true, something people forward to a friend (a dry textbook fact gets 0 here);
short fit (0-15): one claim and one mechanism, explainable and showable in under 50 seconds.
Be harsh: a plain how-to or a list is under 40; politics, religion, abortion, vaccines/medical advice, crime victims and tragedies are under 30 (they divide or upset a casual audience); only a genuine "wait, really?" scores over 80. A claim that sounds false or exaggerated scores 0.
Output ONLY JSON: {"scores": [one integer per idea, in order]}`;

/** Judge + truth check: one judge call (curiosity gap, surprise, broad appeal, Short fit), then each idea's facts are looked up in its Wikipedia article.
 *  score = judge, x0.6 when no fact is found in the article (unverifiable), x0.3 when the article does not exist. Sorted best first. */
export async function rankIdeas(client: Client, ideas: Idea[], o: {model?: string; fetcher?: Fetcher} = {}): Promise<Idea[]> {
  if (!ideas.length) return ideas;
  let js: number[] = ideas.map(() => 50);
  try {
    const list = ideas.map((x, n) => `${n + 1}. ${x.title} | hook: ${x.hook} | facts: ${(x.facts ?? []).map(f => f.fact).join(' / ')}`).join('\n');
    const raw = (extractJson((await client.messages.create({model: o.model ?? STAGE_MODELS.judge, max_tokens: 400, system: JUDGE_SYSTEM, messages: [{role: 'user', content: list}]})).content.map(c => c.text ?? '').join('')) as {scores?: unknown}).scores;
    if (Array.isArray(raw) && raw.length === ideas.length) js = raw.map(v => Math.max(0, Math.min(100, Number(v) || 0)));
  } catch { /* unjudged: 50 each, the truth check still orders them */ }
  const pages: Awaited<ReturnType<typeof wikiText>>[] = [];
  for (const x of ideas) pages.push(x.wiki ? await wikiText(x.wiki, o.fetcher) : null); // one at a time: parallel bursts get 429 from Wikimedia
  return ideas.map((x, n) => {
    const p = pages[n], checked = p ? (x.facts ?? []).filter(f => grounded(f.fact, p.text, false)).length : 0; // a fact without a figure counts by its wording
    return {...x, judge: js[n], checked, score: Math.round(js[n] * (!p ? 0.3 : checked ? 1 : 0.6))};
  }).sort((a, b) => b.score! - a.score!);
}

export function ideasPath(id: string) { return path.join(channelDir(id), 'ideas.json'); }

export function readIdeas(file: string): IdeasFile {
  if (!fs.existsSync(file)) return {generatedAt: '', ideas: []};
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return {generatedAt: raw.generatedAt ?? '', ideas: z.array(Idea).parse(raw.ideas ?? [])};
}

export function mergeIdeas(existing: IdeasFile, fresh: Idea[], now: string): IdeasFile {
  const ids = new Set(existing.ideas.map(i => i.id));
  const add = fresh.filter(i => !ids.has(i.id));
  return {generatedAt: now, ideas: [...existing.ideas, ...add]};
}

export function writeIdeas(file: string, data: IdeasFile) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

/** Titles of existing episodes in this channel (episode.channel defaults to 'default'). */
export function episodeTitles(root: string, channelId: string): string[] {
  const dir = path.join(root, 'episodes');
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const d of fs.readdirSync(dir)) {
    const f = path.join(dir, d, 'episode.json');
    if (!fs.existsSync(f)) continue;
    try {
      const e = JSON.parse(fs.readFileSync(f, 'utf8'));
      if ((e.channel ?? 'default') === channelId && e.title) out.push(String(e.title));
    } catch { /* skip unreadable */ }
  }
  return out;
}
