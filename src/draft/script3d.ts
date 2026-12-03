// Step-by-step 3D scriptwriter (docs/NEXT-SESSION.md priority 2): free models wrote incoherent chains in one shot, so each step is its own call
// and gets verified before the next: (a) question + one-sentence answer, (b) Wikipedia facts with URLs, (c) cause-and-effect outline where
// every step states why it follows from the previous one, (d) lines with `see` = the visible 3D action, (e) checks (local + one-sentence +
// judge: claim traced to its fact, follows from the line before, see is a renderable physical action), failing lines rewritten, max N rounds.
// Output: episodes/<id>/{episode.json, lines.json, sentence.json} in the hand-written bl-window format.
// npx tsx src/draft/script3d.ts "<topic>" --id <id> [--model <groq id>] [--judge <groq id>] [--rounds 3] [--force]
import fs from 'node:fs';
import path from 'node:path';
import {extractJson, STAGE_MODELS, type Client} from '../llm/llm.js';
import {Episode} from '../schema.js';
import {researchFacts, sentencesOf, type Fact, type Page} from './facts.js';
import {slopHits} from './critic.js';
import {spokenNumbers} from './lint.js';
import {claimWords} from '../commentary/lineChecks.js';
import {oneSentence, type SentenceVerdict} from './meaning.js';
import {FORMATS} from '../engine/formats.js';
import {toneNote} from './tone.js';

/** the engine script gate's hook cap (formats/3d.json hookMaxWords): a drafter allowing more wrote hooks the gate always refused */
const HOOK_MAX = FORMATS['3d'].hookMaxWords;

/** `quote`: words copied verbatim from the fetched Wikipedia text that back the line's claim ("-" for a pure staging line). */
export type Line3d = {say: string; see: string; fact: string; quote: string};
export type Plan = {question: string; answer: string; title: string};
/** The one concrete real event/record/name the hook and payoff are built around (bl-window's 1954 Comet). */
export type Punch = {event: string; quote: string; hook: string; hookSee: string; formula: string; /** all 3 formula hooks (the user may pick another) */ hooks?: string[]};
type Msg = {role: 'user' | 'assistant'; content: string};
const text = (r: {content: Array<{type: string; text?: string}>}) => r.content.filter(c => c.type === 'text').map(c => c.text ?? '').join('');
const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const wc = (t: string) => t.split(/\s+/).filter(Boolean).length;
const ask = async (client: Client, model: string, system: string, messages: Msg[], max = 4000) => text(await client.messages.create({model, max_tokens: max, system, messages}));

// The quality target, hand-written and sourced (episodes/bl-window): rhythm, chain logic and `see` style only.
const EXAMPLE = `Why does every airplane window have rounded corners? | see: jet airliner from outside, camera glides to one cabin window and traces its curved corner
On every flight, the cabin is pumped full of air like a balloon. | see: cutaway fuselage swells slightly outward as air arrows fill it
Then it lands and lets the air out. Thousands of times. | see: fuselage shrinks back, swells and shrinks again quickly; a cycle counter ticks up
Now cut a square hole in that stretched metal skin. | see: zoom to a flat panel of the skin; a square hole is cut out of it
The pulling force has to flow around the hole. | see: blue force lines stretch across the panel and bend around the square hole
At each sharp corner, it piles up in one tiny spot. | see: lines bunch together at one corner; that corner glows red
Flight after flight, a crack creeps out from that corner. | see: panel flexes in and out; a thin crack grows from the red corner
In 1954, a Comet jetliner broke apart high in the sky. | see: a 1950s jetliner in clouds; its fuselage splits apart
Round the corners off, and the force spreads along the curve. | see: the hole morphs into a rounded window; force lines flow smoothly around the curve
No hot spot, so no crack. | see: panel flexes in and out again; no red spot, no crack
That's why your window has no corners. | see: pull back out to the modern airliner window with its rounded corners`;

const SEE_RULES = `"see" = what VISIBLY HAPPENS in one continuous 3D world (Blender: real objects, camera moves, cutaways, arrows, force lines, glow, a counter): a concrete physical action or change (swells, slips, cracks, rolls, morphs, splits), never "shows the concept", never text, charts, a person talking or an abstract idea. Line 1's see establishes where we are (the whole object, then the camera moves in); the last line pulls back to it.`;

/** (a) The question the viewer stays for and its one-sentence answer, decided before any line is written. */
export async function pickPlan(client: Client, model: string, topic: string): Promise<Plan> {
  const j = extractJson(await ask(client, model, `You plan a 30-45 second vertical 3D explainer Short about a physical object or mechanism. Output ONLY JSON: {"question": "the hook: one plain question, max ${HOOK_MAX} words, that a curious viewer asks", "answer": "the true answer as ONE sentence, max 25 words, a cause a 3D animation can show", "title": "4-8 words"}`, [{role: 'user', content: `Topic: ${topic}`}], 1500)) as any;
  const p = {question: str(j?.question), answer: str(j?.answer), title: str(j?.title)};
  if (!p.question || !p.answer) throw new Error('script3d: no question/answer');
  return p;
}

// the verbatim article sentence, not the model's paraphrase: the writer copies its quote from here
const factList = (facts: Fact[]) => facts.map((f, i) => `F${i + 1}: ${f.quote || f.text}`).join('\n');

/** Quote matching ignores case, punctuation and spacing only; every word must be in the source in the same order. */
export const qnorm = (t: string) => ` ${t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const STOP = new Set(['that', 'this', 'with', 'when', 'then', 'they', 'them', 'from', 'your', 'just', 'there', 'their', 'have', 'what', 'into', 'each', 'every', 'more', 'than', 'would', 'could', 'will', 'were', 'does', 'only', 'same', 'like', 'now']);
const stems = (t: string) => (t.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(w => !STOP.has(w)).map(w => w.slice(0, 5));
/** The 3 staging lines a chain needs ("Now cut a square hole..."); more unquoted lines = claims dodging the source. */
export const MAX_UNQUOTED = 4;
/** Pure: every line between the hook and the payoff carries a quote found word for word in the fetched article text, about what the line says. */
/** `maxBare`: commentary lines that only say what the footage shows need no quote, so it allows more (src/draft/commentary.ts). */
export function quoteErrors(lines: Line3d[], pages: Page[], maxBare = MAX_UNQUOTED): string[] {
  if (!pages.length) return []; // no article fetched: there is nothing to match against (facts are empty too)
  const src = pages.map(p => qnorm(p.text)), e: string[] = [];
  let bare = 0;
  lines.forEach((l, i) => {
    const n = i + 1;
    if (i === 0 || i === lines.length - 1) return; // the hook asks, the payoff restates; the claims sit in between
    const dirs = directions(l.say);
    if (l.quote === '-') {
      const cw = claimWords(l.say);
      if (dirs.length) e.push(`line ${n} claims a direction or size (${dirs.join(', ')}) with no quote: quote the source sentence that states it, or drop the direction.`);
      else if (cw.length) e.push(`line ${n} makes a claim ("${cw.join('", "')}") with no quote: back it with words copied exactly from a fact, or say only what the picture shows.`);
      else if (++bare > maxBare) e.push(`line ${n} has no quote: back its claim with words copied exactly from a fact, or cut it (max ${maxBare} unquoted staging lines).`);
      return;
    }
    const q = qnorm(l.quote), say = new Set(stems(l.say)), qd = new Set(directions(l.quote));
    if (wc(q) < 4) e.push(`line ${n}: quote "${l.quote.slice(0, 60)}" is too short; copy 4+ words exactly from a fact.`);
    else if (!src.some(s => s.includes(q))) e.push(`line ${n}: quote "${l.quote.slice(0, 70)}" is not in the source text word for word: copy it exactly, or rewrite the line to say only what a fact says.`);
    else if (!stems(l.quote).some(w => say.has(w))) e.push(`line ${n}: its quote is about something else than the line says.`);
    // quote-backed lines drifted into reading the article aloud ("On curves, the wheelset becomes self-steering because of this coning")
    else if (stems(l.say).length >= 5 && stems(l.say).filter(w => !stems(l.quote).includes(w)).length <= 1) e.push(`line ${n} reads the article aloud: keep the claim, but say it in your own short spoken words (the quote is only the evidence).`);
    else if (dirs.some(d => !qd.has(d))) e.push(`line ${n} claims ${dirs.filter(d => !qd.has(d)).join(', ')} but its quote does not state that: the direction is not in the source, drop it or quote the sentence that says it.`);
  });
  return e;
}

// Every free model (gpt-oss-120b/20b, qwen3.8-27b) answered "where is a train wheel's tread widest?" wrong 3 times in 4, so no model check can
// be trusted with a direction. A direction/size/side word in a line must be backed by the same kind of word in its source quote.
const DIRS: [string, RegExp][] = [
  ['bigger', /\b(bigger|biggest|larger|largest|greater|wider|widest|increas\w*|grows?|growing|thicker|longer|higher|taller)\b/i],
  ['smaller', /\b(smaller|smallest|narrower|narrowest|decreas\w*|shrinks?|shrinking|thinner|shorter|lower)\b/i],
  ['outward', /\b(outwards?|outer|outside|away from)\b/i],
  ['inward', /\b(inwards?|inner|inside|towards?|closer|nearer|next to|adjacent)\b/i],
];
export const directions = (t: string) => DIRS.filter(([, re]) => re.test(t)).map(([k]) => k);

// filler and textbook register the hand-written bl-* scripts never use (slopHits covers the generic AI stock phrases)
const TEXTBOOK = /\b(simultaneously|effective radius|laterally|lateral|in order to|plays? an? (?:key|crucial|vital|important) role|it is important|utili[sz]e[sd]?|thereby|furthermore|additionally|moreover|various|significantly|ensures?|allows? for|is known as|this means that|in conclusion|due to the fact|a variety of|optimal|enhanc\w*|facilitat\w*|mitigat\w*|reduces? wear|improves? (?:safety|efficiency|stability|performance)|in summary|essentially|basically)\b/gi;
export const fillerHits = (t: string) => [...new Set([...slopHits(t), ...(t.match(TEXTBOOK) ?? []).map(m => m.toLowerCase())])];

// sentence starters and pronouns that are capitalised without being a name
const NOT_NAME = new Set(['I', 'Why', 'How', 'What', 'When', 'Where', 'Which', 'Who', 'The', 'A', 'An', 'This', 'That', 'These', 'Those', 'So', 'But', 'And', 'Now', 'Then', 'If', 'It', 'On', 'In', 'At', 'Each', 'Every', 'Your', 'You', 'No', 'Yes', 'Its', 'Our', 'We', 'They', 'Round', 'Imagine', 'Picture', 'Try', 'Here', 'There', 'Flight', 'After', 'Before']);
/** Pure: proper names in a spoken line ("Boston's Hancock Tower" -> Boston, Hancock Tower); a sentence's first word only when possessive or part of a longer name. */
export function names(t: string): string[] {
  const out: string[] = [];
  for (const sent of t.split(/(?<=[.!?])\s+/)) {
    const toks = sent.split(/\s+/).map(w => w.replace(/^[^\w]+|[^\w']+$/g, ''));
    let cur: string[] = [];
    const flush = () => { if (cur.length) out.push(cur.join(' ')); cur = []; };
    toks.forEach((w, i) => {
      const poss = /'s$/.test(w), base = w.replace(/'s$/, '');
      const cap = /^[A-Z][a-zA-Z]+$/.test(base) && !(cur.length === 0 && NOT_NAME.has(base));
      const first = i === 0 && !poss && !/^[A-Z]/.test(toks[1] ?? '');
      if (!cap || (first && !cur.length)) { flush(); return; }
      cur.push(base);
      if (poss) flush();
    });
    flush();
  }
  return [...new Set(out)];
}
// plural-insensitive stem (ball/balls), only for the claim check
const cstems = (t: string) => stems(t).map(w => w.replace(/(es|s)$/, ''));
/** Pure: hook, payoff and staging lines (no quote) may only name a real building/vehicle/person/event together with a claim the source states
 *  ABOUT that name (s3-damper v2 hook: "Boston's Hancock Tower ... giant swinging ball"; the ball is Taipei 101's, Hancock has sliding blocks).
 *  The name must appear in a source sentence, and that same sentence must share a content word with the rest of the line. Numbers in these
 *  lines are already checked by localErrors (fact "-" = no number allowed). */
export function claimErrors(lines: Line3d[], pages: Page[]): string[] {
  if (!pages.length) return [];
  const sents = pages.flatMap(p => sentencesOf(p.text)), e: string[] = [];
  lines.forEach((l, i) => {
    if (l.quote !== '-' && i !== 0 && i !== lines.length - 1) return; // quoted lines are checked against their quote
    const ns = names(l.say), nameStems = new Set(ns.flatMap(cstems));
    const claim = cstems(l.say).filter(w => !nameStems.has(w));
    for (const n of ns) {
      const re = new RegExp(`\\b${n.replace(/ /g, '\\s+')}\\b`, 'i'), about = sents.filter(s => re.test(s));
      if (!about.length) e.push(`line ${i + 1} names "${n}", which no source sentence mentions: drop the name (say it generically) or use a named example from the facts.`);
      // half the line's content words must sit in ONE sentence about the name: "Eschede crash started with this wheel shape" shares only
      // crash + wheel (2 of 5) with "Failure of this type of wheel was one of the causes leading to the Eschede ... crash"
      else if (claim.length && !about.some(s => { const ss = new Set(cstems(s)); return claim.filter(w => ss.has(w)).length >= Math.ceil(claim.length / 2); })) e.push(`line ${i + 1} says something about "${n}" (${claim.join(', ')}) that no source sentence about ${n} states: the detail may belong to another ${/tower|building/i.test(n) ? 'building' : 'example'}; say only what the source says about ${n}, or drop the name.`);
    }
  });
  return e;
}

/** (b2) Punch: one concrete real event/record/name from the articles (verified verbatim) + a 3-second hook built on it. */
export async function findPunch(client: Client, model: string, plan: Plan, pages: Page[], o: {verify?: string; log?: (m: string) => void} = {}): Promise<Punch | null> {
  const kw = stems(`${plan.question} ${plan.answer}`);
  const DRAMA = /\b(1[5-9]\d\d|20[0-2]\d)\b|disaster|crash|collaps|fail|accident|killed|died|record|first|famous|explo|derail|broke|sank|fire|tested|largest|heaviest|fastest|hanged|execut|convict|trial|arrest|prison|counterfeit|forg|fraud|stole|theft|smuggl|scandal/i;
  // round robin over the articles: a long "Coin" article's dated sentences filled the whole budget and the story article (William
  // Chaloner, hanged after Newton hunted him) never reached the model (coin Short 12-01)
  const per = pages.map(p => { const c = sentencesOf(p.text).filter(x => DRAMA.test(x)); return [...c.filter(x => stems(x).some(w => kw.includes(w))), ...c.filter(x => !stems(x).some(w => kw.includes(w)))]; });
  const mixed: string[] = []; for (let i = 0; per.some(c => i < c.length); i++) for (const c of per) if (c[i]) mixed.push(c[i]);
  const ranked = mixed.join('\n').slice(0, 4500);
  const out = extractJson(await ask(client, model, `You find the PUNCH of a 30-45 second 3D explainer Short: ONE concrete real event, record, number or name from the source sentences that makes the question dramatic AND is caused by (or proves) the mechanism in the answer, like "In 1954 a Comet jetliner broke apart" for rounded airplane windows. A famous failure or disaster beats a record, a record beats a dry number. Copy "quote" WORD FOR WORD from one sentence (8-30 words). Leave event and quote "" when no sentence is a real event tied to this mechanism; never stretch.
Then write 3 hooks for the first 3 seconds, each from a different formula: "curiosity gap" (the reason is not what you think), "visual-first" (the dramatic action is on screen before a word; the line names it), "callout" (talks to the viewer: "you sit next to one every flight"). Every hook: ONE spoken line, max ${HOOK_MAX} words, specific (the event, a name, a year, a number) not vague, ends with a question mark (a short claim + "Why?" is fine), opens exactly the question the answer closes, no greetings or "in this video". "see" = the first frame, already in motion, works with the sound off. Pick the strongest.
Output ONLY JSON: {"event": "...", "quote": "...", "hooks": [{"formula": "...", "line": "...", "see": "..."}], "best": 0}`,
  [{role: 'user', content: `Question: ${plan.question}\nAnswer: ${plan.answer}\nSource sentences:\n${ranked || '(none)'}`}], 3000)) as any;
  const hooks = (Array.isArray(out?.hooks) ? out.hooks : []).map((h: any) => ({formula: str(h?.formula), line: str(h?.line), see: str(h?.see)}))
    .filter((h: {line: string}) => /\?$/.test(h.line) && wc(h.line) <= HOOK_MAX && !claimErrors([{say: h.line, see: '', fact: '-', quote: '-'}], pages).length);
  const h = hooks[Number(out?.best)] ?? hooks[0];
  let event = str(out?.event), quote = str(out?.quote).replace(/^["“]|["”]$/g, '');
  if (quote && !pages.some(p => qnorm(p.text).includes(qnorm(quote)))) event = quote = ''; // a model-invented event is worse than none
  // the writer happily blamed Eschede (a cracked wheel tyre) on wheel coning: a second model must confirm the causal link from the quote alone
  if (event && o.verify) {
    const v = extractJson(await ask(client, o.verify, `Does the quoted source sentence show that this real event was caused by the exact problem that the answer's mechanism solves, is a real case of that exact problem (a person committing it, a trial or punishment for it), or that the mechanism prevented it? A different failure of the same object does not count. Output ONLY JSON: {"linked": true|false, "why": "max 20 words"}`,
      [{role: 'user', content: `Question: ${plan.question}\nAnswer: ${plan.answer}\nEvent: ${event}\nQuote: "${quote}"`}], 1500)) as any;
    if (v?.linked !== true) { o.log?.(`punch: dropped "${event}" (${str(v?.why) || 'not linked to the mechanism'})`); return null; }
  }
  if (!event && !h) return null;
  return {event, quote, hook: h?.line ?? '', hookSee: h?.see ?? '', formula: h?.formula ?? '', hooks: hooks.map((x: {line: string}) => x.line)};
}

/** Pure: the fact step keeps only 2-6 facts, too few quotes for 11-13 quoted lines (the expand step ran out of "unused" quotes), so the
 *  fetched article sentences that share the most topic words become extra citable facts (verbatim, so every quote check still holds). */
export function moreFacts(facts: Fact[], pages: Page[], topic: string, max = 14): Fact[] {
  const kw = new Set(stems(topic)), have = facts.map(f => qnorm(f.quote || f.text));
  const cand = pages.flatMap(p => sentencesOf(p.text).map(s => ({s, p, score: new Set(stems(s).filter(w => kw.has(w))).size})))
    .filter(c => c.score >= 2 && c.s.length >= 40 && c.s.length <= 260 && !have.some(h => h.includes(qnorm(c.s)) || qnorm(c.s).includes(h)))
    .sort((a, b) => b.score - a.score);
  const extra: Fact[] = [];
  for (const c of cand) {
    if (facts.length + extra.length >= max) break;
    if (!extra.some(f => f.quote === c.s)) extra.push({text: c.s, quote: c.s, numbers: spokenNumbers(c.s), source: c.p.url, title: c.p.title});
  }
  return [...facts, ...extra];
}

/** (c) Cause-and-effect outline: each step names the reason it follows from the step before. */
export async function outline(client: Client, model: string, plan: Plan, facts: Fact[], punchNote = ''): Promise<string[]> {
  // the hand-written scripts that pass all share one arc: naive version -> it visibly fails -> why -> the fix -> why the fix works (bl-window square hole, bl-manhole square cover, bl-rivet nail)
  const j = extractJson(await ask(client, model, `You outline a 3D explainer Short as a chain of 6 to 9 steps from the question to the answer, built as a problem-and-fix story:
1. the everyday physical situation the object lives in (what it has to survive or do);
2. the NAIVE version (the obvious simpler design: flat, square, a plain nail...) and the problem it runs into, shown as a physical event (it slips, cracks, skids, falls through);
3. WHY it goes wrong, as a mechanism you can picture; optionally a real event from the facts as proof;
4. the fix (the real design the question asks about) and why it removes exactly that problem;
5. the payoff: back to the real object, answering the question.
Each step happens BECAUSE of the step before ("so...", "but then...", "that means...") and says that reason. Every step adds something new: no restating, no generic benefits list ("also reduces wear"). Use only the facts below or certain common knowledge. Output ONLY JSON: {"steps": [{"step": "what happens, one sentence", "because": "why it follows from the previous step", "fact": "F-id or -"}]}`,
    [{role: 'user', content: `Question: ${plan.question}\nAnswer: ${plan.answer}${punchNote}\nFacts:\n${factList(facts) || '(none: only certain common knowledge, no numbers)'}`}], 3000)) as any;
  const steps = (Array.isArray(j?.steps) ? j.steps : []).map((s: any) => `${str(s?.step)} (because: ${str(s?.because) || '-'}; ${str(s?.fact) || '-'})`).filter((s: string) => s.length > 20);
  if (steps.length < 4) throw new Error('script3d: outline too short');
  return steps;
}

export const parseLines = (j: any): Line3d[] => (Array.isArray(j?.lines) ? j.lines : []).map((l: any) => ({say: str(l?.say), see: str(l?.see).replace(/^(see:\s*)+/i, ''), fact: str(l?.fact).toUpperCase() || '-', quote: str(l?.quote).replace(/^["“]|["”]$/g, '') || '-'})).filter((l: Line3d) => l.say);

/** Pure checks: line count and length, the hook is the question, fact ids exist, every spoken number is in the cited fact. */
export function localErrors(lines: Line3d[], facts: Fact[], o: {action?: boolean} = {}): string[] {
  const e: string[] = [];
  if (lines.length < 9 || lines.length > 15) e.push(`${lines.length} lines; write 11 to 13 (split the problem and the fix into more steps, each its own picture).`);
  if (lines[0] && !/\?\s*$/.test(lines[0].say)) e.push('line 1 must be the question.');
  if (lines[0] && wc(lines[0].say) > HOOK_MAX) e.push(`line 1 (the hook) has ${wc(lines[0].say)} words; max ${HOOK_MAX} to fit the first 3 seconds.`);
  const words = totalWords(lines);
  if (words < MIN_WORDS || words > MAX_WORDS) e.push(`${words} words in total; the Short needs ${MIN_WORDS} to 130 (30-45 s): ${words < MIN_WORDS ? 'show the problem in more steps' : 'cut tangents'}.`);
  lines.forEach((l, i) => e.push(...lineErrors(l, i + 1, facts)));
  // a rewrite note, not an expand reject; line 1 establishes and the last pulls back (SEE_RULES), the lines between must show a change
  if (o.action !== false) lines.forEach((l, i) => { if (i > 0 && i < lines.length - 1 && wc(l.see) >= 5 && !physicalChange(l.see)) e.push(`line ${i + 1}: "see" only moves the camera or shows objects standing there; an object must visibly change (cracks, slides, fills, scrapes, bends...) or the mute test cannot see the line.`); });
  return e;
}
export const MIN_WORDS = 90, MAX_WORDS = 140;
export const totalWords = (lines: Line3d[]) => lines.reduce((s, l) => s + wc(l.say), 0);

/** Pure: the per-line part of localErrors (length, see, fact id, filler, numbers only from the cited fact). */
// s3-coins mute test 1/10: "stack of coins, camera pushes in", "a wand hovers above coins, no visible change" - camera moves are not actions
const CHANGE = /\b(crack|split|snap|break|bend|buckl|warp|tear|rip|shatter|crumbl|slid|slip|roll|fall|fell|drop|tip|topple|sink|rise|rose|lift|float|spin|turn|twist|rotat|swing|swung|open|close|shut|push|pull|press|squeez|crush|flatten|stretch|swell|expand|shrink|contract|grow|fill|drain|pour|flow|spill|leak|drip|melt|freez|boil|burn|glow|heat|cool|light|flash|spark|scrap|shav|fil(e|ing)s?\b|grind|cut|slic|carv|drill|stamp|strik|hit|smash|bounc|stack|pile|slam|blow|inflat|deflat|vibrat|shak|wobbl|clip|chip|wear|rust|corrod|peel|appear|vanish|morph|join|lock|unlock|seal|pump|cross|race|shoot|fly|flies|flew|land|collid|unroll|unfold|fold|rain|sway|crawl|hammer|weld|bolt|screw|tighten|loosen|drive|drove|move)\w*/i;
/** Pure: does `see` name a physical change of an object (camera phrases removed first)? */
export const physicalChange = (see: string) => CHANGE.test(see.replace(/\b(the )?camera\b[^,.;]*(?=[,.;]|$)/gi, ' '));

export function lineErrors(l: Line3d, n: number, facts: Fact[]): string[] {
  const e: string[] = [], f = /^F(\d+)$/.exec(l.fact), fact = f ? facts[+f[1] - 1] : undefined;
  if (wc(l.say) > 15 || wc(l.say) < 3) e.push(`line ${n} has ${wc(l.say)} words; 3 to 14.`);
  if (wc(l.see) < 5) e.push(`line ${n}: "see" is missing or too vague.`);
  // the mute test reads pictures, not words: an on-screen label is the script admitting the action is not visible
  if (/\b(label|text|caption|title|reads|displays|words?)\b|\bsign\b/i.test(l.see)) e.push(`line ${n}: "see" relies on on-screen text; show the thing physically (size next to a bus, a counter is fine).`);
  if (l.fact !== '-' && !fact) e.push(`line ${n} cites ${l.fact}, which does not exist.`);
  const filler = fillerHits(l.say);
  if (filler.length) e.push(`line ${n}: filler/textbook wording "${filler.join('", "')}": say it the way you would tell a friend, or cut the line.`);
  const bad = spokenNumbers(l.say).filter(x => x > 1 && !(fact && spokenNumbers(`${fact.text} ${fact.quote ?? ''}`).includes(x)));
  if (bad.length) e.push(`line ${n} says ${bad.join(', ')}, not in its cited fact: cite the fact that has it or drop the number.`);
  return e;
}

export type Insert = {after: number; line: Line3d};
/** Pure: how many lines an expand round asks for (~9 words each, up to 11 lines at least) and after which current lines they go: spread
 *  evenly over the middle, never before the hook or after the payoff, so the existing chain stays intact and only gains steps. */
export function expandPlan(lines: Line3d[], facts: Fact[]): {need: number; after: number[]; unused: string[]} | null {
  const words = totalWords(lines);
  if (words >= MIN_WORDS && lines.length >= 11) return null;
  const need = Math.min(5, Math.max(Math.ceil((MIN_WORDS + 4 - words) / 9), 11 - lines.length, 1));
  const after = Array.from({length: need}, (_, j) => Math.max(1, Math.min(lines.length - 1, Math.round(((j + 1) * (lines.length - 1)) / (need + 1)))));
  const used = new Set(lines.map(l => l.fact));
  return {need, after, unused: facts.map((_, i) => `F${i + 1}`).filter(id => !used.has(id))};
}

/** Pure: inserts (after = 1-based line number of the CURRENT script) merged in; later inserts at the same spot keep their order. */
export function mergeInserts(lines: Line3d[], ins: Insert[]): Line3d[] {
  const out: Line3d[] = [];
  lines.forEach((l, i) => { out.push(l); for (const x of ins) if (x.after === i + 1) out.push(x.line); });
  return out;
}

/** (d2) Deterministic length fix: the writer stops at 75-80 words and ignores "write more" feedback, so ask for exactly N new lines at named
 *  positions, each backed by a not-yet-used fact quoted word for word; keep only inserts that pass the line + quote checks; repeat until
 *  the script is in range (or `tries` runs out). Existing lines are never touched, so the causal steps survive. */
export async function expand(client: Client, model: string, lines: Line3d[], facts: Fact[], pages: Page[], o: {tries?: number; log?: (m: string) => void} = {}): Promise<Line3d[]> {
  let cur = lines;
  for (let t = 1; t <= (o.tries ?? 3); t++) {
    const p = expandPlan(cur, facts);
    if (!p) break;
    const pool = p.unused.length ? p.unused : facts.map((_, i) => `F${i + 1}`);
    const slots = p.after.map((a, j) => `${j + 1}. right after line ${a} ("${cur[a - 1].say}") and before line ${a + 1} ("${cur[a]?.say ?? ''}")`).join('\n');
    let raw = '';
    try {
      raw = await ask(client, model, `You lengthen a 3D explainer Short that is too short (${totalWords(cur)} words, needs ${MIN_WORDS}+). Write EXACTLY ${p.need} new line(s), one per slot below. Each new line is one more visible step BETWEEN its two neighbours: it follows from the line before and leads into the line after (a consequence, a closer look, the next physical event), never a summary, a benefit list or a repeat. 7 to 13 spoken words, plain words you would tell a friend. Each cites one of these facts: ${pool.join(', ')} (prefer a different fact per line) and a "quote" COPIED WORD FOR WORD from it (4-20 words that say what the line claims); the line claims nothing beyond its quote, and no direction or size word the quote does not state. ${SEE_RULES}
Output ONLY JSON: {"lines": [{"slot": 1, "say": "<spoken line>", "see": "<visible action>", "fact": "<F-id>", "quote": "<words copied from that fact>"}]}`,
      [{role: 'user', content: `Facts:\n${factList(facts)}\n\nScript:\n${scriptText(cur)}\n\nSlots:\n${slots}`}], 3000);
    } catch (e) { o.log?.(`expand ${t}: call failed (${(e as Error).message.slice(0, 80)})`); continue; }
    let j: any = null;
    try { j = extractJson(raw); } catch { /* counted as zero inserts */ }
    // parseLines drops empty lines, so read the slot from the same filtered list
    const rawLines = (Array.isArray(j?.lines) ? j.lines : []).filter((x: any) => str(x?.say)), got = parseLines({lines: rawLines}), slotOf = rawLines.map((x: any) => Number(x?.slot));
    const usedQuotes = new Set(cur.map(l => qnorm(l.quote)));
    const ins: Insert[] = [], drop: string[] = [];
    got.slice(0, p.need).forEach((l, j) => {
      const s = Number.isInteger(slotOf[j]) && slotOf[j] >= 1 && slotOf[j] <= p.need ? slotOf[j] - 1 : j;
      // a bridge line that brings in a new name ("Citigroup Center was among the first...") is a tangent, not a step
      const fresh = names(l.say).filter(nm => !cur.some(c => c.say.includes(nm)));
      const errs = l.quote === '-' ? ['no quote'] : usedQuotes.has(qnorm(l.quote)) ? ['quote already used'] : fresh.length ? [`new name ${fresh[0]} (tangent)`] : [...lineErrors(l, 2, facts), ...quoteErrors([cur[0], l, cur.at(-1)!], pages)];
      if (errs.length) drop.push(`"${l.say}": ${errs[0]}`); else { ins.push({after: p.after[s], line: l}); usedQuotes.add(qnorm(l.quote)); }
    });
    cur = mergeInserts(cur, ins);
    o.log?.(`expand ${t}: +${ins.length}/${p.need} line(s) -> ${cur.length} lines, ${totalWords(cur)} words${drop.length ? `; dropped ${drop.join(' | ')}` : ''}`);
  }
  return cur;
}

export type JudgeIssue = {n: number; why: string};
/** Pure: judge JSON -> failing lines (only real line numbers, one issue per line). */
export function parseJudge(j: any, nLines: number): JudgeIssue[] {
  const out = new Map<number, string>();
  for (const x of Array.isArray(j?.lines) ? j.lines : []) {
    const n = Number(x?.n), bad = [x?.true === false && 'claim not supported by its fact', x?.follows === false && 'does not follow from the line before', x?.visible === false && '"see" is not a visible physical action'].filter(Boolean);
    if (Number.isInteger(n) && n >= 1 && n <= nLines && bad.length && !out.has(n)) out.set(n, `${bad.join('; ')}${str(x?.why) ? ` (${str(x.why).slice(0, 140)})` : ''}`);
  }
  return [...out].map(([n, why]) => ({n, why}));
}

/** (e) Truth + logic + renderability, one judge call over the whole script. */
export async function judgeLines(client: Client, model: string, lines: Line3d[], facts: Fact[]): Promise<JudgeIssue[]> {
  const out = await ask(client, model, `You check a 3D explainer Short line by line before it is produced. For each line:
- "true": line 1 (the question) is always true. Other lines: supported by the cited fact AND its quote (the quote must say what the line claims, not just share a topic), or (fact "-") a staging line with no factual claim or a setup/consequence any engineer would call certainly true. Check every concrete detail (which side is bigger, a direction, a date, a name, a cause) against the fact text: a detail the fact does not state that is not textbook-certain, or a wrong mechanism, is false.
- "follows": line 1 always true; later lines follow from the line before for a reason a viewer can see (a problem it causes, a fix it needs, a consequence) AND add something new. An unexplained jump, a tangent, a line that repeats an earlier one, or a generic add-on benefit is false.
- "visible": the "see" is a concrete physical action a 3D animation can show and a muted viewer understands. ${SEE_RULES}
Be strict. Output ONLY JSON: {"lines": [{"n": 1, "true": true|false, "follows": true|false, "visible": true|false, "why": "max 15 words, only when something is false"}]}`,
    [{role: 'user', content: `FACTS:\n${factList(facts) || '(none)'}\n\nSCRIPT:\n${scriptText(lines)}`}], 6000);
  return parseJudge(extractJson(out), lines.length);
}
const scriptText = (lines: Line3d[]) => lines.map((l, i) => `${i + 1}. [${l.fact}] ${l.say}\n   see: ${l.see}${l.quote && l.quote !== '-' ? `\n   quote: "${l.quote}"` : ''}`).join('\n');

/** Pure: adversary JSON -> lines it calls physically wrong (needs a concrete reason; a bare flag is noise). */
export function parseAdversary(j: any, nLines: number): JudgeIssue[] {
  const out = new Map<number, string>();
  for (const x of Array.isArray(j?.lines) ? j.lines : []) {
    const n = Number(x?.n), why = str(x?.why);
    if (Number.isInteger(n) && n >= 1 && n <= nLines && x?.wrong === true && why.length > 8 && !out.has(n)) out.set(n, `physics check: ${why.slice(0, 200)}${str(x?.fix) ? ` (fix: ${str(x.fix).slice(0, 120)})` : ''}`);
  }
  return [...out].map(([n, why]) => ({n, why}));
}

/** (e2) Adversarial physics check on a DIFFERENT model than the judge (gpt-oss-120b judged "radius grows outward" true twice):
 *  asked only "what is physically wrong or reversed here?". Any line it flags is rewritten, also when the judge passed it. */
export async function adversary(client: Client, model: string, lines: Line3d[]): Promise<JudgeIssue[]> {
  const out = await ask(client, model, `You are a sharp physicist and mechanical engineer. Another AI wrote this 3D explainer script, and such scripts often hide one subtle physics error: a reversed direction (bigger/smaller, inner/outer, toward/away from, up/down, wider/narrower), the wrong part doing the work, cause and effect swapped, tension vs compression, a wrong number, a false real-world detail (which building/vehicle has which device, its shape, a date, a "first"), or a "see" picture that shows the physics the wrong way round.
For EACH line ask: what is physically wrong or reversed here? First restate the line's physical claim precisely in "claim" (which part, which side, which direction: e.g. "outward" on a wheel means away from the flange, toward the outer edge), then write in "real" what is actually true, worked out from the real geometry and physics yourself, then compare. Flag "wrong": true when claim and real disagree on any concrete detail (direction, side, size, cause), and say what is wrong in "why" and the correct statement in "fix". Simplifications a physicist accepts in a 45-second Short, and lines with no physical claim, are fine. Do not flag style.
Output ONLY JSON: {"lines": [{"n": 1, "claim": "...", "real": "...", "wrong": false, "why": "", "fix": ""}]}`,
    [{role: 'user', content: `SCRIPT:\n${scriptText(lines)}`}], 6000);
  return parseAdversary(extractJson(out), lines.length);
}

export type Draft3d = {plan: Plan; facts: Fact[]; steps: string[]; punch: Punch | null; lines: Line3d[]; sentence: SentenceVerdict; issues: string[]; rounds: number};

export async function write3d(client: Client, topic: string, o: {model?: string; judge?: string; adversary?: string; rounds?: number; log?: (m: string) => void} = {}): Promise<Draft3d> {
  const model = o.model ?? STAGE_MODELS.draft, judge = o.judge ?? STAGE_MODELS.judge, adv = o.adversary ?? STAGE_MODELS.adversary, log = o.log ?? (() => {});
  const plan = await pickPlan(client, model, topic);
  log(`plan: ${plan.question} -> ${plan.answer}`);
  const pages: Page[] = [];
  const found = await researchFacts(client, `${topic}: ${plan.question}`, {model: STAGE_MODELS.facts, mechanism: true, log, pages});
  const facts = moreFacts(found, pages, `${topic} ${plan.question} ${plan.answer}`);
  if (facts.length > found.length) log(`facts: +${facts.length - found.length} verbatim article sentences as extra citable facts`);
  let punch: Punch | null = null;
  try { punch = await findPunch(client, model, plan, pages, {verify: adv, log}); } catch (e) { log(`punch: failed (${(e as Error).message.slice(0, 80)})`); }
  log(`punch: ${punch?.event || '(no real event)'} | hook [${punch?.formula || '-'}]: ${punch?.hook || '-'}`);
  // the punch sentence is a fact like the others, so the writer can cite and quote it
  if (punch?.quote && !facts.some(f => f.quote && qnorm(f.quote).includes(qnorm(punch!.quote)))) facts.push({text: punch.quote, quote: punch.quote, numbers: spokenNumbers(punch.quote), source: pages.find(p => qnorm(p.text).includes(qnorm(punch!.quote)))?.url ?? '', title: 'punch'});
  const punchNote = punch ? `${punch.event ? `\nReal event (the punch; use it as proof where the problem shows, like the Comet in the reference, and tie the last line back to it): ${punch.event}` : ''}${punch.hook ? `\nHook for line 1 (keep it, or make it tighter; max ${HOOK_MAX} words, a question): ${punch.hook}\nHook see: ${punch.hookSee}` : ''}` : '';
  const steps = await outline(client, model, plan, facts, punchNote);
  log(`outline:\n  ${steps.join('\n  ')}`);
  const system = `You write the narration of a 30-45 second vertical 3D explainer Short, one line per shot, from the outline: 11 to 13 lines (one or two per outline step, the problem shown step by step), 90 to 130 words in total. Every line is ONE spoken sentence of 4 to 14 words, plain spoken English the way you would tell a friend (short, punchy, "you" and "now try..."; no textbook or filler words: "simultaneously", "effective radius", "lateral", "ensures", "in order to", "significantly", "reduces wear"), and follows from the line before as in the outline. Every line must earn its place: a new step, a visible event, or the payoff; no generic benefit lines. Line 1 is the hook: a question of max ${HOOK_MAX} words, specific (the real event, a name, a number) when there is one, but a name (a building, vehicle, person, event) only together with what a fact says about THAT name (never give one example another one's device or shape), otherwise keep it generic. The last line answers it in the viewer's terms ("That's why..."). One of the last 3 lines is the twist a viewer would retell: the surprising consequence, the "but here's the catch", or the real event, from a fact, never a summary of earlier lines. Talk, don't recite: contractions (it's, that's, you'd), "watch", "now", "here's", and never a sentence a textbook would print. Use only the facts and only their numbers: each line between the first and the last cites the F-id its claim comes from and a "quote" COPIED WORD FOR WORD from that fact (only the 4-20 words that say what the line claims, not the whole sentence); the quote is the evidence, the line itself stays short spoken words, never the article's wording; the line may only claim what its quote says, never more: a direction, side or size word (bigger, wider, outer, inward, toward, longer...) needs a quote that states it, otherwise leave the direction out. Max ${MAX_UNQUOTED} staging lines with fact "-" and quote "-" (e.g. "Now cut a square hole in it.").
${SEE_RULES}
Reference (another topic; copy rhythm, chain logic and see style, never its facts):
${EXAMPLE}
Output ONLY JSON: {"lines": [{"say": "...", "see": "...", "fact": "F1 or -", "quote": "exact words from F1 or -"}]}${toneNote()}`;
  const messages: Msg[] = [{role: 'user', content: `Question: ${plan.question}\nAnswer: ${plan.answer}${punchNote}\nFacts:\n${factList(facts) || '(none)'}\nOutline:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`}];
  let best: Omit<Draft3d, 'plan' | 'facts' | 'steps' | 'punch'> | undefined;
  const rounds = o.rounds ?? 3;
  for (let r = 1; r <= rounds; r++) {
    let out = '', lines: Line3d[] = [];
    try { out = await ask(client, model, system, messages, 6000); lines = parseLines(extractJson(out)); } catch (e) { log(`round ${r}: call/JSON failed (${(e as Error).message.slice(0, 80)})`); }
    if (!lines.length) { messages.push({role: 'assistant', content: out.slice(0, 3000) || '(empty)'}, {role: 'user', content: 'Output only the JSON object.'}); continue; }
    if (expandPlan(lines, facts)) lines = await expand(client, model, lines, facts, pages, {log});
    const issues = [...localErrors(lines, facts), ...quoteErrors(lines, pages), ...claimErrors(lines, pages)];
    let sentence: SentenceVerdict | undefined;
    try {
      for (const x of await judgeLines(client, judge, lines, facts)) issues.push(`line ${x.n}: ${x.why}`);
      // the adversary's flags count even where the judge passed the line: disagreement on physics means rewrite
      for (const x of await adversary(client, adv, lines)) issues.push(`line ${x.n}: ${x.why}`);
      sentence = await oneSentence(client, lines.map(l => l.say), {model: judge});
      if (!sentence.ok) issues.push(`one-sentence check: ${sentence.why}`);
    } catch (e) { issues.push(`checks failed to run (${(e as Error).message.slice(0, 80)})`); }
    sentence ??= {ok: false, summary: '', hookQuestion: '', answersHook: false, oneTakeaway: false, why: 'not checked', hash: ''};
    log(`round ${r}: ${issues.length} issue(s)${issues.length ? `\n  - ${issues.join('\n  - ')}` : ''}`);
    // a passing one-sentence check outranks a few line issues: it is the render gate
    // a physics error or a quote not in the source is worse than a long line
    // too short is as bad as an unsourced claim: a 64-word draft with few issues beat a 90-word one before
    // and a rewrite that collapsed to 5 lines / 38 words must never win on a lower issue count: 1 point per missing 3 words
    const rank = (d: {issues: string[]; sentence: SentenceVerdict; lines: Line3d[]}) => d.issues.reduce((s, x) => s + (/physics check|not in the source|claim not supported|words in total|no source sentence/.test(x) ? 3 : 1), 0) + (d.sentence.ok ? 0 : 5) + Math.max(0, MIN_WORDS - totalWords(d.lines)) / 3;
    if (!best || rank({issues, sentence, lines}) < rank(best)) best = {lines, sentence, issues, rounds: r};
    if (!issues.length) break;
    // always fix the best draft so far: s3-trainwheel-v3 round 3 rewrote a collapsed 4-line reply into an even worse one
    messages.push({role: 'assistant', content: JSON.stringify({lines: best.lines})}, {role: 'user', content: `Fix these problems and output the FULL JSON again, ALL ${best.lines.length}+ lines (keep the lines that have no problem word for word):\n- ${best.issues.join('\n- ')}`});
  }
  if (!best) throw new Error('script3d: no usable draft');
  // with the Groq day quota spent the local fallback wrote 4-line scripts; writing those files would only hide the failure from make3d
  if (best.lines.length < 9) throw new Error(`script3d: best draft has ${best.lines.length} lines (writer model failing? check the Groq quota), nothing written`);
  return {plan, facts, steps, punch, ...best};
}

/** Draft -> the hand-written file format (episode.json + lines.json); sentence.json via the meaning.ts verdict. */
/** Generated 3D Shorts belong to the 3D channel (channels/how-it-works), not 'default'. */
export const CHANNEL_3D = 'how-it-works';
/** Pure: hook alternatives for lines.json `hooks` (Studio offers them for line 1): the script's own line 1 first, questions of max HOOK_MAX words, unique. */
export const hookChoices = (line1: string, alts: string[] = []): string[] => [...new Set([line1, ...alts].map(str))].filter(h => h && /\?$/.test(h) && wc(h) <= HOOK_MAX).slice(0, 4);
export function toFiles(id: string, d: Draft3d, model: string, channel = CHANNEL_3D) {
  const fact = (l: Line3d) => d.facts[+(/^F(\d+)$/.exec(l.fact)?.[1] ?? 0) - 1];
  const ep = Episode.parse({id, title: d.plan.title || d.plan.question, channel, series: 'how-things-work', seed: 0,
    sources: [...new Set(d.lines.map(l => fact(l)?.source).filter((s): s is string => !!s))], disclaimer: false, format: 'short', look: 'fullbleed',
    style: {format: '3d', shape: 'fix_chain', cutSec: 0}, scenes: d.lines.map(l => ({type: 'talk', narration: l.say, emotion: 'explaining', emphasis: []}))});
  const lines = {note: `Generated by src/draft/script3d.ts (writer ${model}, ${d.rounds} round(s), ${d.issues.length} open issue(s)). Per line: what must VISIBLY happen (mute test) and the source of its claim.`,
    question: d.plan.question, answer: d.plan.answer, punch: d.punch, hooks: hookChoices(d.lines[0]?.say ?? '', d.punch?.hooks), outline: d.steps, openIssues: d.issues,
    lines: d.lines.map((l, i) => { const f = fact(l); return {n: i + 1, see: l.see, source: f ? `${f.source} (${f.text.slice(0, 160)})` : '-', quote: l.quote}; })};
  return {ep, lines};
}

if (process.argv[1]?.endsWith('script3d.ts')) {
  try { process.loadEnvFile(); } catch { /* .env optional */ }
  process.env.LLM_NO_LOCAL ??= '1'; // the local fallback cannot write a 3D script: fail in seconds, not after 5 minutes of 4-line drafts
  const {parseArgs} = await import('node:util');
  const {providerClient} = await import('../llm/llm.js');
  const {values: v, positionals} = parseArgs({allowPositionals: true, options: {id: {type: 'string'}, model: {type: 'string'}, judge: {type: 'string'}, adversary: {type: 'string'}, rounds: {type: 'string'}, force: {type: 'boolean'}, check: {type: 'string'}, channel: {type: 'string'}, 'fix-sentence': {type: 'string'}}});
  if (v.check) { // physics check of an existing (hand-written or generated) script: --check <id>
    const ep = JSON.parse(fs.readFileSync(path.resolve(new URL('../../', import.meta.url).pathname, 'episodes', v.check, 'episode.json'), 'utf8'));
    const lf = path.resolve(new URL('../../', import.meta.url).pathname, 'episodes', v.check, 'lines.json'), meta = fs.existsSync(lf) ? JSON.parse(fs.readFileSync(lf, 'utf8')) : {lines: []};
    const lines: Line3d[] = ep.scenes.map((s: {narration: string}, i: number) => ({say: s.narration, see: meta.lines?.[i]?.see ?? '', fact: '-', quote: meta.lines?.[i]?.quote ?? '-'}));
    const issues = await adversary(providerClient(), v.adversary ?? STAGE_MODELS.adversary, lines);
    for (const x of issues) console.log(`line ${x.n}: ${lines[x.n - 1].say}\n  ${x.why}`);
    console.log(`${v.check}: ${issues.length} physics issue(s) (${v.adversary ?? STAGE_MODELS.adversary})`);
    process.exit(issues.length ? 1 : 0);
  }
  if (v['fix-sentence']) { // self-heal before a Studio run: rewrite a script whose one-sentence check failed; files change only on a pass
    const dir = path.resolve(new URL('../../', import.meta.url).pathname, 'episodes', v['fix-sentence']);
    const ep = JSON.parse(fs.readFileSync(path.join(dir, 'episode.json'), 'utf8')), lf = path.join(dir, 'lines.json'), meta = fs.existsSync(lf) ? JSON.parse(fs.readFileSync(lf, 'utf8')) : {lines: []};
    // a commentary script anchors each line to source shots: this rewrite keeps only see/quote and would drop them (glassblowing e2e 12-02)
    if ((meta.lines ?? []).some((l: {shots?: unknown}) => Array.isArray(l.shots))) { console.log(`${v['fix-sentence']}: commentary script (lines anchored to shots): not rewritten here, re-draft it with npm run commentary`); process.exit(1); }
    let lines: Line3d[] = ep.scenes.map((s: {narration: string}, i: number) => ({say: s.narration, see: meta.lines?.[i]?.see ?? '', fact: '-', quote: meta.lines?.[i]?.quote ?? '-'}));
    const client = providerClient(), judge = STAGE_MODELS.judge;
    let verdict = await oneSentence(client, lines.map(l => l.say), {model: judge});
    const system = `You fix the narration of a 30-45 second vertical 3D explainer Short so a viewer can retell it in ONE sentence that answers the hook (line 1). Keep the hook question, the facts and every "quote" word for word; keep 11 to 13 lines of 4 to 14 spoken words; every line must follow from the one before for a stated reason and serve the single takeaway; cut or rewrite the tangent the problem names; the last line answers the hook ("That's why..."). Keep "see" (what is visibly shown) for kept lines, write a new one for a new line. Output ONLY JSON: {"lines": [{"say": "...", "see": "...", "quote": "... or -"}]}`;
    for (let r = 1; r <= 3 && !verdict.ok; r++) {
      console.log(`fix-sentence round ${r}: ${verdict.why}`);
      let next: Line3d[] = [];
      try { next = parseLines(extractJson(await ask(client, STAGE_MODELS.draft, system, [{role: 'user', content: `Question: ${meta.question ?? ''}\nAnswer: ${meta.answer ?? ''}\nProblem: ${verdict.why}\n${JSON.stringify({lines: lines.map(({say, see, quote}) => ({say, see, quote}))})}`}], 6000))); } catch (e) { console.log(`round ${r}: ${(e as Error).message.slice(0, 120)}`); }
      if (next.length < 9) continue;
      const cand = await oneSentence(client, next.map(l => l.say), {model: judge});
      lines = next; verdict = cand;
    }
    if (verdict.ok) {
      const old = (meta.lines ?? []) as {quote?: string; source?: string}[];
      ep.scenes = lines.map((l, i) => ({...(ep.scenes[i] ?? ep.scenes.at(-1)), narration: l.say}));
      meta.lines = lines.map((l, i) => ({n: i + 1, see: l.see, quote: l.quote, source: old.find(o => o.quote && o.quote === l.quote)?.source ?? '-'}));
      fs.writeFileSync(path.join(dir, 'episode.json'), `${JSON.stringify(ep, null, 2)}\n`);
      fs.writeFileSync(lf, `${JSON.stringify(meta, null, 2)}\n`);
      fs.writeFileSync(path.join(dir, 'sentence.json'), JSON.stringify({...verdict, at: new Date().toISOString()}, null, 2));
    }
    console.log(`${v['fix-sentence']}: one-sentence ${verdict.ok ? 'PASS' : `FAIL (${verdict.why})`}`);
    process.exit(verdict.ok ? 0 : 1);
  }
  const topic = positionals.join(' ').trim();
  if (!topic || !v.id || !/^[a-z0-9-]+$/.test(v.id)) { console.error('Usage: npx tsx src/draft/script3d.ts "<topic>" --id <id> [--model <groq id>] [--judge <groq id>] [--rounds 3] [--force]'); process.exit(2); }
  const dir = path.resolve(new URL('../../', import.meta.url).pathname, 'episodes', v.id);
  if (fs.existsSync(path.join(dir, 'episode.json')) && !v.force) { console.error(`${dir}/episode.json exists (--force overwrites)`); process.exit(2); }
  const model = v.model ?? STAGE_MODELS.draft, t0 = Date.now();
  console.log('DRAFT_PROGRESS 0/1 Researching facts and writing the 3D script'); // Studio progress line (studio/server.ts runScript3d)
  const d = await write3d(providerClient(), topic, {model, judge: v.judge, adversary: v.adversary, rounds: v.rounds ? +v.rounds : undefined, log: m => console.error(m)});
  const {ep, lines} = toFiles(v.id, d, model, v.channel);
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'episode.json'), `${JSON.stringify(ep, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'lines.json'), `${JSON.stringify(lines, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'sentence.json'), JSON.stringify({...d.sentence, at: new Date().toISOString()}, null, 2));
  console.log(`${v.id}: ${d.lines.length} lines, ${d.facts.length} facts, ${d.rounds} round(s), ${d.issues.length} open issue(s), one-sentence ${d.sentence.ok ? 'PASS' : 'FAIL'}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  d.lines.forEach((l, i) => console.log(`${String(i + 1).padStart(2)}. [${l.fact}] ${l.say}\n    see: ${l.see}\n    quote: ${l.quote}`));
  for (const i of d.issues) console.log(`SCRIPT3D_WARN ${i}`);
  console.log(`DRAFT_OK ${path.join(dir, 'episode.json')}`);
  // only a failed one-sentence check stops make3d here (render --final would refuse it anyway); line issues are for the human to review in lines.json
  process.exit(d.sentence.ok ? 0 : 1);
}
