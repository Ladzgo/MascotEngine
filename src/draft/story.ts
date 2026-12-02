// Story engine: a rotating set of narrative devices (each with its own outline extras and section roles) and a hook generator
// that writes 5 candidates, judges them against a rubric and keeps the best.
import fs from 'node:fs';
import path from 'node:path';
import {extractJson, STAGE_MODELS, type Client} from '../llm/llm.js';
import {MODEL} from './draft.js';
import {isHu, LANG_RULES} from './lang.js';
import {slopHits} from './critic.js';
import {spokenNumbers} from './lint.js';
import type {Episode} from '../schema.js';

export type Device = {
  id: string; name: string;
  /** added to the outline prompt: how to plan this kind of video */
  plan: string;
  /** device-specific outline fields: the JSON fragment for "extras" */
  extras: string;
  /** one brief per section (cycled): the job of that section in this device */
  roles: string[];
  opening: string;
  /** script shapes measured on pro Shorts (docs/VISUAL-BAR.md reference set 2): topics this shape is picked for, the hook's fixed shape and the closing brief */
  topic?: RegExp; hook?: string; closing?: string;
  /** a measured reference script in this shape: rhythm and line length only (src/draft/shape.ts) */
  example?: string;
};

// lines become 3D scenes (agent C's spec generator) or a matching clip: each one must be renderable as object + action + place
const FILMABLE = 'Every line describes one concrete, renderable action or state: an object (or a generic person), what it does or how it looks, and where ("the nail\'s tail squashes flat against the second sheet"). The picture is the sentence. No abstract-only lines ("this is important", "safety matters").';
/** The 3 measured shapes (refs A, C/E, D). Picked by topic before the rotation; `--device <id>` overrides. */
export const SHAPES: Device[] = [
  {id: 'fix_chain', name: 'Fix chain (problem -> fix -> name the term)', topic: /\b(how (does|do|is|are|did)|works?|built|engine|machine|shaped?|round|square|windows?|bridges?|rivets?|bunkers?|locks?|valves?|tyres?|tires?|wheels?|air ?planes?|planes?|ships?|towers?|doors?|screws?|nails?|knots?|zippers?|bolts?|hinges?|dams?|tunnels?)\b/i,
    plan: `Explain how the thing works by building it from scratch as a chain of problems and fixes, the way its inventor would: every fix is a part the builder ADDS or changes on the object (never a user, thief or tool working on it). Start from a cruder, older thing that is NOT yet the topic's object (for a lock: a plain bolt on a door), and only the last fix turns it into the real thing. Start from the simplest version ("If you X, you have Y."). Each section: "But <the concrete problem that version has>. So you <the concrete fix>." End by naming the real thing: "This is a <term>." ${FILMABLE}`,
    extras: '{"term": "the real name of the finished thing", "chain": ["each step as problem -> fix, 4 to 8 words"]}',
    roles: ['start with "But" and the concrete problem of the current version, then "So you" and the fix, on a part you can see', 'the fix brings a new problem: "But ..." then "So ..." again, naming the part and its state', 'the last fix: what the part looks like now and why it holds'],
    opening: 'Beat 1 is the simplest version as "If you <do X>, you have <Y>." Beat 2 shows it working, beat 3 starts the first "But".',
    hook: '"If you <do one simple physical action>, you have <a simple thing>." The most basic version of the object BEFORE any fix, never the answer (rivet video: "If you hammer a nail through two sheets, you join them."); no number needed.',
    closing: 'Name the term in one beat: "This is a <term>." (the real name of the finished thing), then one beat with a concrete picture of where it is used.',
    example: 'If you nail two sheets of aluminum together, you have the skin of an airplane. | But nails only hold by friction. | The plane shakes and they slide right out. | So you use screws with a nut on the back. | But the shaking slowly turns the nuts until they fall off. | So you melt the two sheets into one. | This is welding. | But the strong aluminum in an airplane\'s skin can\'t take that heat. | The seam cracks. | So you go back to the nail, a soft one with no point. | Push it through a hole and hammer the tail. | The tail spreads into a second head, pinching the sheets. | This is a rivet.'},
  {id: 'question_bust', name: 'Question myth-bust (two questions -> Surprisingly -> facts)', topic: /^\s*why\b|\bwhy (do|does|did|are|is|was|were)\b/i,
    plan: `Answer one curiosity question: two short questions the viewer would ask, then "Surprisingly, ..." with the real answer, then 4 to 6 concrete facts that each explain that answer (each a whole sentence plus what you would see because of it), then a soft closer that leaves one image. ${FILMABLE}`,
    extras: '{"question": "the first question", "doubt": "the follow-up doubt question", "answer": "the real answer in one sentence"}',
    roles: ['one concrete fact: name the material or object and what it does', 'the next fact: how people build or use it, a thing you can film', 'the fact that surprises most, shown as one concrete picture'],
    opening: 'Beat 1 is the first question ("Why do <people> <do the odd thing>?"). Beat 2 is the doubt question ("Wouldn\'t that <obvious problem>?"). Beat 3 starts with "Surprisingly," and gives the answer.',
    hook: 'a plain "Why do ..." question about the odd thing, under 12 words, ending in a question mark.',
    closing: 'a soft closer: one calm beat with a concrete picture (the people, the place, the object) that sums it up; no recap list, no "follow" line.',
    example: 'Why do <people> <do the odd thing>? | Wouldn\'t that <obvious problem>? | Surprisingly, <the real answer in one line>. | <material or part> does <what it does>. | <what you would see because of it>. | <the next fact behind the answer>. | <what that looks like>. | <the most surprising fact>. | <that fact as one picture>. | <one concrete detail of how it is built>. | <a calm closing picture of the place>.'},
  {id: 'story_you_see', name: 'Story + "You see" (odd act -> reaction -> danger -> fact -> payoff)', topic: /\b(wrap(s|ped|ping)?|cover(s|ed|ing)?|spray(s|ed|ing)?|bur(y|ies|ied)|paint(s|ed|ing)?|soak(s|ed|ing)?|hang(s|ing)?)\b/i,
    plan: `Tell it as one short scene. A person who is always generic and hypothetical ("a man", "one family", "a cabin owner"; never a first name, never told as a real event) does something that looks odd. Others laugh or stare. Then the danger arrives. Then "You see, <the real sourced fact that explains it>." End on the payoff image: what is still standing, still safe, still working. No invented numbers or statistics. ${FILMABLE}`,
    extras: '{"person": "a generic role, e.g. a cabin owner", "odd_action": "one sentence", "danger": "one sentence", "fact": "the real fact"}',
    roles: ['the odd action in detail, one filmable step per beat', 'the danger arrives: what you would see and hear', 'start with "You see," and give the real fact that explains the odd action'],
    opening: 'Beat 1 shows the generic person doing the odd thing ("This man is wrapping his whole cabin in foil."). Beat 2: others react (they laugh, they stare).',
    hook: 'a generic person doing the odd thing, as a picture: "This man is wrapping his cabin in foil." Never a name, no number needed.',
    closing: 'the payoff image: one beat showing the result (the thing still standing or safe), then one short line that lands the point.',
    example: 'Picture a man on a ladder, <doing the odd thing>. | Everyone else on the street is <doing the normal thing>. | A neighbour rolls down a window and laughs. | He keeps going: <the next concrete step>. | By sunset, <how odd it looks>. | That night, <the danger arrives, as a picture>. | <what the danger does to the houses around>. | You see, <the real fact>. | <the mechanism in one plain line>. | <the mechanism, second line>. | In the morning, <the payoff image>. | Next door, <the contrast picture>.'},
  // 12-02 user: "many more kinds of videos" - a guess-it Short: the viewer plays along until the reveal (watch time to the end)
  {id: 'quiz_reveal', name: 'Quiz: guess it from clues -> reveal', topic: /\b(guess|quiz|which (one|of these)|can you tell|what is this)\b/i,
    plan: `A guessing game with the viewer: open with a challenge question, give 3 or 4 clues from vague to obvious (each a concrete thing you can film), pause on "Got it?", then reveal the answer and explain in 3 or 4 lines why the clues point to it. Every clue and reason is a true fact from the Material or certain common knowledge. ${FILMABLE}`,
    extras: '{"answer": "the thing to guess", "clues": ["clue from vague to obvious"]}',
    roles: ['a clue: one concrete, filmable detail, vaguer clues first', 'the reveal: "It is <answer>." and the first reason a clue fits', 'why the hardest clue fits, as one picture'],
    opening: 'Beat 1 is the challenge ("Can you guess what <odd description> is?"). Beats 2-5 are the clues, vague to obvious.',
    hook: 'a challenge question to the viewer, under 10 words, ending in a question mark ("Can you guess what this sound is?").',
    closing: 'one beat that ties the hardest clue to the answer, then a short line inviting the viewer to say how many clues they needed.',
    example: 'Can you guess what weighs more than a car? | Clue one: it lives in the ocean. | Clue two: it eats tiny shrimp. | Clue three: its heart is as big as a sofa. | Got it? | It is a blue whale\'s tongue. | It weighs about as much as an elephant. | The whale opens its mouth and fills it with water. | The tongue pushes the water out through its baleen. | The shrimp stay inside. | How many clues did you need?'},
];

export const DEVICES: Device[] = [
  {id: 'anecdote', name: 'Cold-open anecdote', plan: 'Open INSIDE a short true-to-life story of one named person (first name, age, one concrete situation, 2 or 3 amounts). The sections follow what happened to them step by step and explain the money mechanics behind each step. The twist is what Anna (or whoever) could have done differently. The person\'s first line labels them as a hypothetical ("Say you\'re Anna, 34..."); never tell it as a real anecdote.',
    extras: '{"name": "first name", "age": number, "situation": "one sentence", "numbers": [amounts used]}',
    roles: ['show the next moment of the person\'s story with the amount, then explain the mechanism in one plain sentence', 'what the numbers did to the person; say the number, then what it means to them', 'the turning point: what they noticed or changed'], opening: 'Beat 1 introduces the named person and the situation with a number. Beats 2-3 raise the stakes in their life.'},
  {id: 'myth_reality', name: 'Myth vs reality', plan: 'State the popular belief in the viewer\'s own words, then test it piece by piece against numbers. Each section is one claim of the myth and the fact that breaks (or confirms) it. The twist is the part of the myth that is actually true.',
    extras: '{"myth": "the belief in one sentence", "truth": "what is really the case, one sentence"}',
    roles: ['say what people believe about this part, then the number that checks it', 'the evidence: a worked example with named amounts', 'what is left standing of the myth'], opening: 'Beat 1 says the myth as what people believe ("You were told...", "Everyone thinks..."), never as a fact in the narrator\'s own voice. Beats 2-3 say why everybody believes it and what it would cost to be wrong.'},
  {id: 'simulation', name: 'What if you did X for 10 years', plan: 'Pick one habit or choice and simulate it over time with a fixed starting point (amount, rate, period). Sections are checkpoints on the timeline (year 1, year 5, year 10 or similar) with the running total. The twist compares with a small change. Keep every calc to one or two simple operations (multiplication, division, percent of an amount), no exponents or compounding formulas; use round numbers.',
    extras: '{"start": "starting amount or action", "years": number, "rate": "rate or assumption in words"}',
    roles: ['the first checkpoint: what you put in and what you have', 'the middle checkpoint: the total and what drove it', 'the final checkpoint and the gap versus the alternative'], opening: 'Beat 1 poses the what-if with the exact amount and period. Beats 2-3 set the rules of the simulation.'},
  {id: 'mistake_reveal', name: 'The mistake you are probably making', plan: 'Name a very common mistake early without explaining it yet. Walk through the typical thinking that leads to it, then reveal what it really costs with a worked example, then what to do instead (as an option, no advice).',
    extras: '{"mistake": "the mistake in 8 words", "cost": "what it costs, with a number"}',
    roles: ['the reasonable-sounding thinking behind the mistake', 'the reveal: the worked example showing the cost', 'the alternative, said as what some people do'], opening: 'Beat 1 teases the mistake and that most people make it. Beats 2-3 make it feel personal.'},
  {id: 'countdown', name: 'Countdown / ranking', plan: 'A ranked list counted down from the smallest effect to the biggest (3 to 5 items). Each section is one rank with a number attached and one surprising reason. Number 1 is the twist.',
    extras: '{"items": ["rank label with its number"]}',
    roles: ['say the rank out loud ("Number three"), the item and its number', 'say the rank, the item, and the surprising reason it ranks here', 'save the strongest for last: the biggest number and why it beats the others'], opening: 'Beat 1 promises the countdown and the biggest number is still to come. Beat 2 says how it was measured.'},
  {id: 'banks_trick', name: 'The trick the fine print hides', plan: 'Explain one pricing or product mechanism that works against the customer by showing the fine print in numbers: what is advertised, what is charged, who profits. Neutral tone, no accusations.',
    extras: '{"advertised": "what the ad says", "actual": "what the numbers say"}',
    roles: ['what is advertised, in the offer\'s own words and numbers', 'what is charged in practice, as a worked example', 'who gains from the gap and how large it is'], opening: 'Beat 1 shows the offer. Beats 2-3 ask what the catch could be.'},
  {id: 'before_after', name: 'Before and after', plan: 'Show two versions of the same person or budget: before a change and after, with exact amounts. Sections alternate before-state, the change, the after-state.',
    extras: '{"before": "state with a number", "after": "state with a number", "change": "what changed"}',
    roles: ['the before state with its numbers', 'the one change and what it did', 'the after state and the difference'], opening: 'Beat 1 shows the before picture in one number. Beats 2-3 make the viewer wonder what changed.'},
  {id: 'question_chain', name: 'Question chain', plan: 'The video is a chain of questions where each answer leads to the next question, ending on the question the viewer did not know to ask. Each section starts with its question.',
    extras: '{"questions": ["the question chain, 3 to 5 questions"]}',
    roles: ['ask the question, answer it with a number', 'the answer raises the next question: ask it and answer it', 'the last question, the one that matters most, and its answer'], opening: 'Beat 1 is the first question, short. Beats 2-3 say why it matters.'},
];
export const deviceById = (id?: string) => [...DEVICES, ...SHAPES].find(d => d.id === id);

/** Devices used by the most recent episodes (episode.json `device`), newest first. */
export function recentDevices(epsRoot: string, n = 3): string[] {
  try {
    return fs.readdirSync(epsRoot).map(d => path.join(epsRoot, d, 'episode.json')).filter(f => fs.existsSync(f))
      .map(f => ({m: fs.statSync(f).mtimeMs, d: (JSON.parse(fs.readFileSync(f, 'utf8')) as {device?: string}).device})).filter(x => x.d)
      .sort((a, b) => b.m - a.m).slice(0, n).map(x => x.d as string);
  } catch { return []; }
}
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
/** Retention loop: mean audience retention (%) per story device from data/retention.json (YouTube curves imported by `npm run analytics`); {} below 3 videos. */
export function deviceRetention(root = new URL('../../', import.meta.url).pathname): Record<string, number> {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(root, 'data/retention.json'), 'utf8')) as {videos?: Record<string, {curve?: number[]; episode?: string}>};
    const acc: Record<string, number[]> = {};
    for (const v of Object.values(data.videos ?? {})) {
      if (!v.curve?.length || !v.episode) continue;
      const dev = (JSON.parse(fs.readFileSync(path.join(root, 'episodes', v.episode, 'episode.json'), 'utf8')) as {device?: string}).device;
      if (dev) (acc[dev] ??= []).push(v.curve.reduce((a, b) => a + b, 0) / v.curve.length);
    }
    if (Object.values(acc).flat().length < 3) return {};
    return Object.fromEntries(Object.entries(acc).map(([k, xs]) => [k, xs.reduce((a, b) => a + b, 0) / xs.length]));
  } catch { return {}; }
}
/** One device not used in the last N episodes; the topic picks among the rest deterministically (same topic, same device). Devices whose measured retention is more than 5 points under the median sit out. */
const MONEY_DEVICES = ['simulation', 'banks_trick', 'before_after'];
const MONEY_TOPIC = /[$€£%]|\b(money|price|cost|pay|paid|loan|debt|sav(e|ing)|invest|interest|budget|fee|tax|salary|wage|bill|card|bank|mortgage|rent|inflation|subscription|insurance|stock|fund|cash|dollar|spend)/i;
export function pickDevice(topic: string, recent: string[], force?: string, retention: Record<string, number> = deviceRetention()): Device {
  const f = deviceById(force); if (f) return f;
  // measured shapes by topic (story > fix chain > question), money topics keep the rotation: "Why is rent so high" is not a myth-bust Short
  const shape = MONEY_TOPIC.test(topic) ? undefined : SHAPES.find(s => s.id === 'story_you_see' && s.topic!.test(topic)) ?? SHAPES.find(s => s.topic!.test(topic));
  if (shape) return shape;
  // money-shaped devices only for money topics: "Bats are not blind" as a 10-year simulation opened "If you did bat eyes for 10 years" (wr-bats)
  const fits = MONEY_TOPIC.test(topic) ? DEVICES : DEVICES.filter(d => !MONEY_DEVICES.includes(d.id));
  const free = fits.filter(d => !recent.includes(d.id));
  let pool = free.length ? free : fits.filter(d => d.id !== recent[0]);
  const known = Object.values(retention).sort((a, b) => a - b);
  if (known.length >= 2) { const med = known[Math.floor(known.length / 2)], kept = pool.filter(d => !(d.id in retention) || retention[d.id] >= med - 5); if (kept.length) pool = kept; }
  return pool[hash(topic) % pool.length];
}

/** Every number in an extras object (numbers and digits in strings): they are facts the narration may use. */
export function extraNumbers(x: unknown): number[] {
  const out: number[] = [];
  const walk = (v: unknown) => { if (typeof v === 'number' && Number.isFinite(v)) out.push(v); else if (typeof v === 'string') (v.match(/\d[\d,]*\.?\d*/g) ?? []).forEach(m => { const n = Number(m.replace(/,/g, '')); if (Number.isFinite(n)) out.push(n); }); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(x); return out;
}

/** "Elon Musk noticed...": a first + last name in a hook is a claim about a real person the facts do not support. */
const STARTERS = new Set(['imagine', 'meet', 'say', 'take', 'picture', 'when', 'if', 'so', 'but', 'and', 'then', 'now', 'ask', 'like', 'even', 'only', 'today', 'every']);
export const fullName = (h: string) => [...h.matchAll(/\b([A-Z][a-z]+) ([A-Z][a-z]{2,})\b/g)].some(m => !STARTERS.has(m[1].toLowerCase())); // "Imagine Jane saves" is a first name, not "Elon Musk"

const NUMW = /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|million|billion|half|double|egy|kettő|két|három|négy|öt|hat|hét|nyolc|kilenc|tíz|száz|ezer|millió)\b/i;
const wcount = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
export const SETUP = /^(did you know|have you ever|hey|hi|welcome|in this video|today|let'?s talk|let me|here'?s (a|the) (thing|story)|so |well |imagine|ever wonder)/i;
/** Deterministic part of the hook rubric (0-10): under 12 words, a number, no stock phrases or setup opener, a person or a stake. */
export function hookHeuristic(h: string): number {
  let s = 0;
  if (wcount(h) < 12) s += 3; else if (wcount(h) <= 14) s += 1;
  if (NUMW.test(h)) s += 3;
  if (!slopHits(h).length && !SETUP.test(h.trim())) s += 2;
  if (/[$€£]|\b[A-Z][a-z]+,? \d{2}\b|\b(you|your|te|neked)\b/i.test(h)) s += 2;
  return s;
}

/** The six short-form hook formulas (video-hook-writer skill); every candidate uses a different one. */
export const HOOK_FORMULAS = {
  callout: 'addresses the viewer directly: "If you do X, stop."',
  curiosity_gap: '"The reason X happens is not what you think" (best on Shorts)',
  transformation: 'a result with a number and a timeframe: "X became Y in Z"',
  controversy: 'a genuinely contested take, said flatly',
  list_tease: '"Three things ..." with the count',
  visual_first: 'names a result the picture already shows ("This [thing] costs [number].")',
} as const;
export type HookPick = {hook: string; score: number; formula?: string; overlay?: string; tried: number};
// shortcut: the outline (other agent's lane) only takes the hook string; the CLI reads the score from here. Pass a callback if this goes concurrent.
export let lastHookPick: HookPick | undefined;
export const HOOK_TARGET = 75;

const text = (r: {content: Array<{type: string; text?: string}>}) => r.content.filter(c => c.type === 'text').map(c => c.text ?? '').join('');
type Cand = {h: string; formula?: string; overlay?: string};
/** Judge 0-100 per line (specific claim 25, open question 25, stakes 15, signal first 15, under 12 words 10, number or name 10), blended 60/40 with the heuristic (x10). */
export async function judgeHooks(client: Client, lines: string[], model?: string): Promise<number[]> {
  let judged = lines.map(() => 50);
  try {
    const j = extractJson(text(await client.messages.create({model: model ?? STAGE_MODELS.judge, max_tokens: 500, system: 'You are a strict short-form video editor. Score each spoken opening line 0-100: specific claim, not a vague one (25); opens a question the viewer needs answered (25); stakes for the viewer (15); signal first, no setup, greeting or backstory before the point (15); under 12 words (10, zero if 12 or more); a concrete number or name (10). Hollow shock ("you won\'t believe") scores under 40. Output ONLY JSON: {"scores": [one number per line, same order]}', messages: [{role: 'user', content: lines.map((h, i) => `${i + 1}. ${h}`).join('\n')}]}))) as {scores?: unknown};
    if (Array.isArray(j.scores) && j.scores.length === lines.length) judged = j.scores.map(x => Math.max(0, Math.min(100, Number(x) || 50)));
  } catch { /* heuristic only */ }
  return lines.map((h, i) => Math.round(judged[i] * 0.6 + hookHeuristic(h) * 10 * 0.4));
}

/** 5 hook candidates, one per formula, judged; below HOOK_TARGET one more round gets the judge's best as the bar to beat. Numbers must pass `allowedOk`. */
export async function pickHook(o: {client: Client; topic: string; outlineHook: string; stakes: string; device?: Device; lang?: string; model?: string; allowedOk: (h: string) => boolean; log?: (m: string) => void}): Promise<string> {
  const formulas = Object.entries(HOOK_FORMULAS).map(([k, v]) => `${k}: ${v}`).join('\n');
  const how = o.device?.hook
    ? `It must stop a scroll in 3 seconds: under 12 words, signal first: no greeting, no "in this video", no "did you know", no hollow shock, no symbols like = or + (it is spoken), no names of people. Use only numbers that appear in the given facts. Write 5 different lines, every one in this fixed shape: ${o.device.hook}\nUse "formula": "shape".`
    : `It must stop a scroll in 3 seconds: under 12 words, a specific claim (a number or an everyday first-name person; never a real celebrity or public figure), opens a question the video answers, signal first: no greeting, no "in this video", no "did you know", no backstory, no hollow shock, no symbols like = or + (it is spoken). Use only numbers that appear in the given facts. Write 5 lines, each from a DIFFERENT formula:\n${formulas}`;
  const sys = `You write the first spoken line of a vertical Short.${isHu(o.lang) ? `\n${LANG_RULES.hu}` : ''} ${how}\nAlso give a 5-7 word on-screen overlay per line that says the same promise in different words. Output ONLY JSON: {"hooks": [{"formula": "curiosity_gap", "line": "...", "overlay": "..."}, ... 5 items]}`;
  let pool: (Cand & {s: number})[] = [], tried = 0, bar = '';
  for (let round = 0; round < 2; round++) {
    let cands: Cand[] = [];
    try {
      const j = extractJson(text(await o.client.messages.create({model: o.model ?? MODEL, max_tokens: 900, system: sys, messages: [{role: 'user', content: `Topic: ${o.topic}\nDevice: ${o.device?.name ?? 'any'}\nCurrent hook: ${o.outlineHook}\nStakes: ${o.stakes}${bar}`}]}))) as {hooks?: unknown};
      cands = (Array.isArray(j.hooks) ? j.hooks : []).map(x => typeof x === 'string' ? {h: x} : {h: String((x as {line?: unknown}).line ?? ''), formula: String((x as {formula?: unknown}).formula ?? '') || undefined, overlay: String((x as {overlay?: unknown}).overlay ?? '') || undefined}).map(c => ({...c, h: c.h.trim()})).filter(c => c.h);
    } catch (e) { o.log?.(`hook candidates failed (${(e as Error).message.slice(0, 60)})`); }
    if (round === 0) cands.unshift({h: o.outlineHook});
    cands = cands.filter((c, i, a) => wcount(c.h) <= 14 && !/[=+→<>|]/.test(c.h) && !badHookShape(c.h) && o.allowedOk(c.h) && !fullName(c.h) && !pool.some(p => p.h === c.h) && a.findIndex(x => x.h === c.h) === i);
    tried += cands.length;
    // grammar first ("A cracked window became 10 million loss in seconds." passed the judge at 85), judged in parallel
    if (cands.length) {
      // judges/checks run on their own stage model (STAGE_MODELS), never the drafter's: o.model here is the draft model
      const [g, s] = await Promise.all([grammarScores(o.client, cands.map(c => c.h)), judgeHooks(o.client, cands.map(c => c.h))]);
      const ok = cands.map((c, i) => ({...c, s: s[i], g: g[i]})).filter(c => c.g >= 7 || c.h === o.outlineHook && cands.length === 1);
      if (ok.length < cands.length) o.log?.(`hooks: ${cands.length - ok.length} dropped for grammar`);
      pool.push(...ok.map(({g: _g, ...c}) => c));
    }
    pool.sort((a, b) => b.s - a.s);
    if (pool[0] && pool[0].s >= HOOK_TARGET) break;
    if (pool[0]) bar = `\nThe best line so far scored ${pool[0].s}/100: "${pool[0].h}". Write 5 sharper lines that beat it: more specific, shorter, a clearer open question.`;
  }
  const best = pool[0] ?? {h: o.outlineHook, s: 0};
  const overlay = await makeOverlay(o.client, best.h, best.overlay, o.model);
  lastHookPick = {hook: best.h, score: best.s, formula: best.formula, overlay, tried};
  o.log?.(`hook chosen from ${tried} (${best.formula ?? 'outline'}, ${best.s}/100${best.s < HOOK_TARGET ? `, under ${HOOK_TARGET}` : ''}): "${best.h}"`);
  return best.h;
}

/** "...isn't what you think—why?", "Coffee? Costs?", "...double in 10.": a dangling question, a mid-line question mark, or a number that lost its unit. */
export const badHookShape = (h: string) => /[—–-]\s*\w{1,8}\?\s*$/.test(h) || /\?\s*\S/.test(h.trim()) || /\?\s*\?/.test(h) || /\b(in|by|for|over|within|after)\s+\d[\d,.]*[.!?]?\s*$/i.test(h.trim()); // "...double in 10." has lost its unit
/** Overlay rules: 4-7 words, no filler tags ("explained", "today", "revealed"), no bare number word glued to a noun ("fifty loss"), no trailing question fragment. */
export const overlayOk = (t: string) => {
  const w = wcount(t);
  return w >= 4 && w <= 7 && !/\b(explained|today|revealed|here'?s why|must see|shocking)\b/i.test(t) && !/\b(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred|thousand)\s+(loss|gain|cost|fee|drop|rise)\b/i.test(t) && !badHookShape(t) && !/\?$/.test(t);
};
/** 0-10 per line: grammatical English a native speaker would write (5) + makes sense on its own (5). Shared by hooks and overlays; 7 when the call fails. */
export async function grammarScores(client: Client, lines: string[], model?: string): Promise<number[]> {
  if (!lines.length) return [];
  try {
    // scales were noise: 0-10 came back 5 for every clean line, 0-5 + 0-5 gave "The Moon spins once every 27 days." 6/10 and dropped all 11 sc-moon hooks; flagging errors is stable
    const j = extractJson(text(await client.messages.create({model: model ?? STAGE_MODELS.check, max_tokens: 300, system: 'Flag the lines a careful native English editor would reject: a real grammar error, or nonsense on its own ("A cracked window became 10 million loss" is both). Short, punchy or informal lines are fine. Output ONLY JSON: {"bad": [line numbers], "fatal": [line numbers that are pure nonsense]}', messages: [{role: 'user', content: lines.map((c, i) => `${i + 1}. ${c}`).join('\n')}]}))) as {bad?: unknown; fatal?: unknown};
    const set = (v: unknown) => new Set((Array.isArray(v) ? v : []).map(Number)), bad = set(j.bad), fatal = set(j.fatal);
    return lines.map((_, i) => fatal.has(i + 1) ? 2 : bad.has(i + 1) ? 5 : 10);
  } catch { return lines.map(() => 7); }
}

/** 5-7 word on-screen line for muted viewers: the hook candidate's own overlay plus 3 fresh ones, rule-checked, then judged for grammar and sense (>= 7/10). */
export async function makeOverlay(client: Client, hook: string, own: string | undefined, model?: string): Promise<string | undefined> {
  let cands = own ? [own] : [];
  try {
    const j = extractJson(text(await client.messages.create({model: model ?? MODEL, max_tokens: 300, system: 'You write the on-screen text for the first second of a vertical Short. Each is a complete, grammatical phrase of 4 to 7 words that says the same promise as the spoken line in different words, e.g. "Your [thing] costs [number] a year". No filler like "explained" or "today", no question marks. Output ONLY JSON: {"overlays": [3 strings]}', messages: [{role: 'user', content: `Spoken line: ${hook}`}]}))) as {overlays?: unknown};
    cands.push(...(Array.isArray(j.overlays) ? j.overlays.map(x => String(x).trim()) : []));
  } catch { /* own only */ }
  cands = [...new Set(cands.map(c => c.replace(/[.!]+$/, '')))].filter(overlayOk);
  if (!cands.length) return undefined;
  const sc = await grammarScores(client, cands);
  const best = cands.map((c, i) => ({c, s: sc[i] || 0})).sort((a, b) => b.s - a.s)[0];
  return best.s >= 7 ? best.c : undefined;
}

// first names the concreteness check accepts at a sentence start (elsewhere any capitalised word counts as a name)
export const FIRST_NAMES = new Set('anna alex ben clara david emma finn grace hugo ivy jack kate leo mia noah olivia paul quinn rosa sam sarah tara tom uma victor wendy zoe adam bella carl diana eric fiona george hana ian julia kevin lena mark maria nina oscar lisa john mike jane amy chris dan josh laura lucy max nick ryan sophie'.split(' '));
const SENT_START = /(^|[.!?]\s+)$/;
/** A number (digits or number words) or a name (a capitalised word mid-sentence, or a known first name). */
export function concrete(t: string): boolean {
  if (NUMW.test(t)) return true;
  for (const m of t.matchAll(/\b[A-Z][a-z]{2,}\b/g)) { if (!SENT_START.test(t.slice(0, m.index)) || FIRST_NAMES.has(m[0].toLowerCase())) return true; }
  return false;
}
/** Beat pairs (i, i+1) from beat 1 on where neither beat carries a number or a name: "a number or a name in every 2nd beat". Returns i. */
/** Indexes of lines that belong to another topic or state something false: the story judge scored a retell with "Mia bets $10 on red" in a banana Short at 95 (sd-banana). Fails open. */
export async function strayLines(client: Client, topic: string, lines: string[], model?: string): Promise<number[]> {
  try {
    const j = extractJson(text(await client.messages.create({model: model ?? STAGE_MODELS.check, max_tokens: 300, system: 'You fact-check a short video script. List the numbers of the lines that belong to a different topic than the video, or state something false or physically impossible, or (when sourced facts are given) state a number, share or comparison those facts do not support. Questions and figures of speech ("felt like a zombie") are fine. Output ONLY JSON: {"bad": [line numbers]}', messages: [{role: 'user', content: `Video: ${topic}\n${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}`}]}))) as {bad?: unknown};
    return (Array.isArray(j.bad) ? j.bad : []).map(x => Number(x) - 1).filter(i => Number.isInteger(i) && i >= 0 && i < lines.length);
  } catch { return []; }
}
/** The line names an everyday first-name person ("Alex visits a casino..."). */
export const namesPerson = (t: string) => [...t.matchAll(/\b[A-Z][a-z]{2,}\b/g)].some(m => FIRST_NAMES.has(m[0].toLowerCase()));
export function concreteGaps(narr: string[]): number[] {
  const out: number[] = [];
  for (let i = 1; i + 1 < narr.length; i += 2) if (!concrete(narr[i]) && !concrete(narr[i + 1])) out.push(i);
  return out;
}

/** Rewrites one talk beat per gap so it carries a figure (number + unit) the script already says; kept per line only when valid. */
export async function fillConcrete(client: Client, ep: Episode, o: {model?: string; maxWords?: number; log?: (m: string) => void}): Promise<Episode> {
  const narr = ep.scenes.map(s => s.narration), gaps = concreteGaps(narr);
  const targets = gaps.map(i => [i + 1, i].find(k => k < narr.length - 2 && ep.scenes[k].type === 'talk' && !/follow|subscribe|channel/i.test(narr[k]))).filter((k): k is number => k !== undefined); // never the CTA or the closing line ("Follow Sam for more" happened)
  if (!targets.length) return ep;
  // only a figure WITH its unit, copied from the script ("80%", "$5", "0 degrees"): bare numbers and forced names read as nonsense ("It's 2 physics", "Sam's chemistry")
  const figures = [...new Set(narr.join(' ').match(/\$\d[\d,.]*(?:\s?(?:k|million|billion))?|\d[\d,.]*\s?(?:%|percent|degrees|°[CF]|dollars|hours|minutes|years|days|months|weeks|times)/gi) ?? [])];
  if (!figures.length) return ep;
  const max = o.maxWords ?? 14;
  try {
    const r = await client.messages.create({model: o.model ?? MODEL, max_tokens: 900, system: `You edit lines of a spoken explainer script. Rewrite each numbered line so it naturally carries one of these figures from the script, copied exactly: ${figures.join(', ')}. The sentence must make sense on its own and fit the line before it. Plain spoken, contractions are fine, ${max} words or fewer. No other numbers. If no figure fits naturally, return the line unchanged. Output ONLY JSON: {"rewrites": [{"i": number, "narration": string}]}`, messages: [{role: 'user', content: targets.map(i => `${i}: ${narr[i]}\n(before: ${narr[i - 1]})`).join('\n')}]});
    const j = extractJson(text(r)) as {rewrites?: {i: number; narration: string}[]};
    const scenes = ep.scenes.map(s => ({...s}));
    let n = 0;
    for (const w of j.rewrites ?? []) {
      if (!targets.includes(w.i) || typeof w.narration !== 'string') continue;
      const t = w.narration.trim();
      if (t === narr[w.i]) continue;
      const why = wcount(t) > max ? `${wcount(t)} words` : !figures.some(f => t.includes(f)) ? 'no script figure' : !spokenNumbers(t).every(x => spokenNumbers(narr.join(' ')).includes(x)) ? 'new number' : slopHits(t).length ? 'stock phrase' : '';
      if (why) { o.log?.(`concrete: beat ${w.i + 1} rewrite rejected (${why}): ${t}`); continue; }
      scenes[w.i].narration = t; n++;
    }
    o.log?.(`concrete: ${gaps.length} beat pairs without a number or name, ${n} lines rewritten`);
    return {...ep, scenes: scenes as Episode['scenes']};
  } catch (e) { o.log?.(`concrete pass skipped (${(e as Error).message.slice(0, 60)})`); return ep; }
}

const keyWords = (t: string) => t.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length >= 4 && !/^(that|this|with|your|from|they|have|what|when|will|about|than|then|into|were|been|does|more|most|every|there|their|which|would|could|should)$/.test(w));
/** Closing line that loops back to the hook (reuses one of its key words) instead of a stock closer; null when the model cannot give a valid one. */
export async function closeLoop(o: {client: Client; hook: string; topic: string; lang?: string; model?: string; log?: (m: string) => void}): Promise<string | null> {
  if (isHu(o.lang)) return null; // shortcut: English only (the product is English-only now), Hungarian keeps the stock closer
  const hookKeys = keyWords(o.hook);
  if (!hookKeys.length) return null;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await o.client.messages.create({model: o.model ?? MODEL, max_tokens: 300, system: `You write the last spoken line of a short explainer video. One complete, grammatical sentence of 6 to 12 words, plain spoken English, starting with "So" or "Next time". It MUST contain one of these words from the opening line, so the video loops: ${hookKeys.join(', ')}. It lands the one thing to remember, and it must agree with the topic: when the opening line states a myth or a popular belief, the last line states the truth that breaks it, never the myth again (wr-spacepen opened "Pencils worked, pens failed." and closed "Pencils worked, so choose wisely"). No advice or guarantee wording, no numbers, no "follow" or "subscribe". Output ONLY JSON: {"lines": [3 different lines]}`, messages: [{role: 'user', content: `Topic: ${o.topic}\nOpening line: ${o.hook}`}]});
      const j = extractJson(r.content.filter(c => c.type === 'text').map(c => (c as {text?: string}).text ?? '').join('')) as {lines?: unknown};
      const ok = (Array.isArray(j.lines) ? j.lines : []).map(x => String(x).trim()).find(l => wcount(l) >= 5 && wcount(l) <= 14 && !/\d/.test(l) && !slopHits(l).length && !/follow|subscribe/i.test(l) && keyWords(l).some(w => hookKeys.includes(w)));
      if (ok) { o.log?.(`closing line loops to the hook: "${ok}"`); return ok; }
    }
    o.log?.('no closing line reused the hook; keeping the stock closer');
    return null;
  } catch (e) { o.log?.(`closing line skipped (${(e as Error).message.slice(0, 60)})`); return null; }
}

// anchors keep the judge honest: without them a 7B-120B model gave a weak, invented-fact script 100
const STORY_ANCHORS = `ANCHOR WEAK (about 35): general statements ("X is important", "it is a problem"), no person, no surprising fact, an analogy instead of evidence, a generic ending.
ANCHOR OK (about 62): one real fact with its number and the mechanism behind it, but no person, no turn, and an ending that only repeats the advice.
ANCHOR STRONG (about 88): a named everyday person at one concrete moment; one surprising fact with its number; a turn where the obvious explanation is wrong; the last line answers the opening line; a viewer could retell it in one sentence.`;
/** "Would a friend repeat this?" judge, 0-100, calibrated with weak/ok/strong anchors; it must quote the weakest line. */
/** Mean of two judge calls: one call moved +-15 on a one-line change (zzb-u3 62 -> 45), too noisy to keep or drop a rewrite on. */
export async function judgeStory(client: Client, ep: Pick<Episode, 'scenes'>, model?: string): Promise<{score: number; weakest?: string; fix?: string}> {
  let a = await judgeOnce(client, ep, model);
  if (!a.score && !a.weakest) a = await judgeOnce(client, ep, model); // a failed call reads as 0 (sd-fees started its rewrites from "0")
  if (a.score >= 80 || a.score <= 40) return a; // clear verdicts need no second opinion (saves a call per judge on most drafts)
  const b = await judgeOnce(client, ep, model);
  return {...(a.score <= b.score ? a : b), score: Math.round((a.score + b.score) / 2)}; // the harsher call's weakest line and fix
}
async function judgeOnce(client: Client, ep: Pick<Episode, 'scenes'>, model?: string): Promise<{score: number; weakest?: string; fix?: string}> {
  const lines = ep.scenes.map(s => s.narration).filter(l => !/\b(follow|subscribe)\b/i.test(l)); // the CTA is required, not story: it kept being quoted as the weakest line
  try {
    const j = extractJson(text(await client.messages.create({model: model ?? STAGE_MODELS.judge, max_tokens: 500, system: `You are a tough YouTube Shorts editor. Score the script 0-100 against these anchors:\n${STORY_ANCHORS}\nCriteria: one genuinely surprising fact (25); a concrete worked example, documented case or labelled hypothetical person ("Say you're...") in the middle (20; a made-up person told as a real anecdote is an invented claim); a counter-intuitive turn (20); the ending pays off the opening line (20); a viewer could retell it to a friend in one sentence (15). Lines that state an invented-sounding figure, a vague claim, or a filler sentence pull the score down. A line that belongs to another topic, a line said twice, a story that does not follow from line to line, or a claim that is false caps the whole script at 40 (give the points accordingly).Quote the weakest line of THIS script exactly. The anchors only calibrate the scale: never quote them or reuse their people, numbers or topic in your fix; the fix must be about this script's topic. Give points per criterion first, then the total. Output ONLY JSON: {"points": {"surprise": 0-25, "person": 0-20, "turn": 0-20, "payoff": 0-20, "retell": 0-15}, "weakest": "exact line", "score": number, "fix": "the single change that would raise the score most, one sentence"}`, messages: [{role: 'user', content: lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}]}))) as {score?: unknown; fix?: unknown; weakest?: unknown; points?: Record<string, unknown>};
    // a bare total sat on the OK anchor ("about 62") for every script; the per-criterion sum moves with the content and names what is missing
    const MAXP: Record<string, number> = {surprise: 25, person: 20, turn: 20, payoff: 20, retell: 15}, pts = Object.entries(MAXP).map(([k, m]) => [k, Math.max(0, Math.min(m, Number(j.points?.[k])))] as const);
    const summed = pts.every(([, v]) => Number.isFinite(v)), low = summed ? [...pts].sort((a, b) => a[1] / MAXP[a[0]] - b[1] / MAXP[b[0]])[0] : undefined;
    let score = Math.max(0, Math.min(100, summed ? pts.reduce((a, [, v]) => a + v, 0) : Number(j.score) || 0));
    if (low && typeof j.fix === 'string') j.fix = `${j.fix} (weakest criterion: ${low[0]} ${low[1]}/${MAXP[low[0]]})`;
    const weakest = typeof j.weakest === 'string' ? j.weakest.trim() : '';
    // a judge that cannot point at a real line has not read the script: cap it
    if (!weakest || !lines.some(l => l.includes(weakest.replace(/^"|"$/g, '').slice(0, 25)))) score = Math.min(score, 60);
    return {score, ...(weakest ? {weakest} : {}), ...(typeof j.fix === 'string' && j.fix ? {fix: j.fix.slice(0, 260)} : {})};
  } catch { return {score: 0}; }
}

/** 5 title candidates (<= 50 characters), judged on curiosity + clarity; the outline title competes too. Numbers must already be in the script. */
export async function pickTitle(client: Client, ep: Pick<Episode, 'title' | 'scenes'>, o: {model?: string; log?: (m: string) => void} = {}): Promise<{title: string; score: number}> {
  const heard = new Set(ep.scenes.flatMap(s => spokenNumbers(s.narration)));
  try {
    const j = extractJson(text(await client.messages.create({model: o.model ?? MODEL, max_tokens: 500, system: 'You write YouTube Shorts titles. 5 different titles, each 50 characters or fewer, plain words, a specific promise the script keeps, curiosity without clickbait, no emoji, no hashtags, no ALL CAPS, numbers only if the script says them. Output ONLY JSON: {"titles": [5 strings]}', messages: [{role: 'user', content: `Current title: ${ep.title}\nScript: ${ep.scenes.map(s => s.narration).join(' ').slice(0, 1500)}`}]}))) as {titles?: unknown};
    const cands = [...new Set([ep.title, ...(Array.isArray(j.titles) ? j.titles.map(x => String(x).trim()) : [])])].filter(t => t && t.length <= 60 && !/#|[\u{1F300}-\u{1FAFF}]/u.test(t) && spokenNumbers(t).every(n => heard.has(n)));
    if (cands.length < 2) return {title: ep.title, score: 0};
    const s = extractJson(text(await client.messages.create({model: o.model ?? MODEL, max_tokens: 300, system: 'Score each YouTube Shorts title 0-100: curiosity (would you tap?) 40, clarity (you know what you get) 40, 50 characters or fewer 20 (zero if longer). Output ONLY JSON: {"scores": [one number per title, same order]}', messages: [{role: 'user', content: cands.map((t, i) => `${i + 1}. ${t}`).join('\n')}]}))) as {scores?: unknown};
    const sc = Array.isArray(s.scores) && s.scores.length === cands.length ? s.scores.map(x => Number(x) || 0) : cands.map(() => 0);
    const best = cands.map((t, i) => ({t, s: sc[i] - (t.length > 50 ? 30 : 0)})).sort((a, b) => b.s - a.s)[0];
    o.log?.(`title chosen from ${cands.length} (${best.s}/100): "${best.t}"`);
    return {title: best.t, score: best.s};
  } catch (e) { o.log?.(`title pick skipped (${(e as Error).message.slice(0, 60)})`); return {title: ep.title, score: 0}; }
}

/** Gaps the rewrite could not fill: drop a plain talk beat of the pair (never the hook or the last two) while the Short stays >= `minSec` (estimate). */
export function dropFlat(ep: Episode, est: (s: {narration: string}) => number, minSec = 36): {ep: Episode; dropped: number} {
  let scenes = [...ep.scenes], dropped = 0;
  const total = () => scenes.reduce((a, s) => a + est(s) + 0.36, 0);
  for (let guard = 0; guard < 4; guard++) {
    const g = concreteGaps(scenes.map(s => s.narration))[0];
    if (g === undefined) break;
    const cand = [g, g + 1].filter(k => k > 0 && k < scenes.length - 2 && scenes[k].type === 'talk').sort((a, b) => wcount(scenes[a].narration) - wcount(scenes[b].narration))[0];
    if (cand === undefined || total() - est(scenes[cand]) - 0.36 < minSec) break;
    scenes = scenes.filter((_, k) => k !== cand); dropped++;
  }
  return {ep: {...ep, scenes: scenes as Episode['scenes']}, dropped};
}

/** Story pass driven by the judge: rewrites up to 3 lines (always the quoted weakest one) by its note, re-judges, keeps only a gain. Numbers must already be in the script. */
export async function improveStory(client: Client, ep: Episode, first: {score: number; weakest?: string; fix?: string}, o: {model?: string; rounds?: number; target?: number; maxWords?: number; log?: (m: string) => void; /** sourced outline numbers the rewrite may also use */ facts?: number[]; /** researched fact sentences (facts.json) a rewrite may quote */ factLines?: string[]; /** Shorts: spoken-length estimate and cap per beat */ est?: (s: {narration: string}) => number; maxSec?: number} = {}): Promise<{ep: Episode; score: number; history: number[]}> {
  let cur = ep, j = first;
  const history = [first.score];
  // sourced facts are the only new material a rewrite may bring (their numbers are in o.facts)
  const factText = (o.factLines ?? []).join(' '), nameOk = (l: string) => !fullName(l) || [...l.matchAll(/\b([A-Z][a-z]+ [A-Z][a-z]{2,})\b/g)].every(m => factText.includes(m[1])); // a real name is fine when a sourced fact names it
  const factBlock = o.factLines?.length ? `\nSourced facts you may use (copy their numbers exactly): ${o.factLines.join(' | ')}` : '';
  // under the target, one whole-body retell first: hook and last line stay, every middle line may change, line jobs kept, script + outline numbers only
  // (line-level rewrites plateaued at 59-62 on zzb-v1..v3: the missing person and turn need several lines at once)
  if (j.score < (o.target ?? 75)) {
    const narr = cur.scenes.map(s => s.narration), heard = [...new Set([...narr.flatMap(spokenNumbers), ...(o.facts ?? [])])], max = o.maxWords ?? 14;
    try {
      const out = text(await client.messages.create({model: o.model ?? MODEL, max_tokens: 1500, system: `You are the story editor of a spoken vertical Short. Retell the middle of the script (lines 1 to ${narr.length - 2}) as a story: a concrete example (a person only as a labelled hypothetical, "Say you're Sam..."), one surprising fact from the sourced facts, a counter-intuitive turn, and a setup the last line pays off. Return exactly ${narr.length - 2} lines in order, one per numbered line, each ${max} words or fewer, plain spoken. Keep each line's job (a line with a number keeps that number). Use only numbers already in the script (${heard.join(', ') || 'none'}). Output ONLY JSON: {"lines": [strings]}`, messages: [{role: 'user', content: `Editor's note: ${j.fix ?? ''}${factBlock}\n${narr.map((l, i) => `${i}: ${l}`).join('\n')}`}]}));
      const raw = (extractJson(out) as {lines?: unknown}).lines, arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
      // sometimes all lines come back as one newline-joined string (sd-fees: "1/9 lines")
      const lines = (arr.length === 1 ? String(arr[0]).split(/\n+/) : arr).map(x => String(x).trim().replace(/^\d+\s*[:.]\s*/, '')).filter(Boolean);
      // the model often hands back the hook or the last line too (89/88 lines on lf-inflation): those two stay anyway, so drop the echo
      const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 30) === b.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 30);
      if (lines.length > narr.length - 2 && same(lines[0], narr[0])) lines.shift();
      if (lines.length > narr.length - 2 && same(lines.at(-1)!, narr.at(-1)!)) lines.pop();
      const bad = (l: string, k: number) => !l ? 'empty' : wcount(l) > max ? `${wcount(l)} words` : o.est && o.est({narration: l}) > (o.maxSec ?? 4.4) ? 'too long to say' : !spokenNumbers(l).every(x => heard.includes(x)) ? 'new number' : slopHits(l).length ? 'stock phrase' : !nameOk(l) ? 'full name' : cur.scenes[k + 1]?.type !== 'talk' && spokenNumbers(narr[k + 1]).length && !spokenNumbers(l).length ? 'lost its number' : '';
      // talk lines may hand their number to a neighbour (the person needs a line of setup; sd-roulette retell died on "lost its number"); data beats keep theirs, and no number may vanish
      const said = new Set(lines.flatMap(spokenNumbers)), gone = narr.slice(1, -1).flatMap(spokenNumbers).filter(x => !said.has(x));
      const why = lines.length !== narr.length - 2 ? `${lines.length}/${narr.length - 2} lines` : gone.length > 1 ? `dropped ${gone.slice(0, 3).join(', ')}` : lines.map((l, k) => bad(l, k) && `line ${k + 2}: ${bad(l, k)}`).filter(Boolean).slice(0, 2).join('; ');
      const stray = why ? [] : (await strayLines(client, `${cur.title}\n${narr[0]}`, lines)).filter(i => !narr.includes(lines[i])); // only lines the retell wrote
      const ok = !why && !stray.length;
      if (!why && stray.length) o.log?.(`story retell rejected (off-topic or false: ${stray.slice(0, 2).map(i => `"${lines[i]}"`).join(', ')})`);
      else if (ok) {
        const next = {...cur, scenes: cur.scenes.map((s, i) => i > 0 && i < narr.length - 1 ? {...s, narration: lines[i - 1]} : s) as Episode['scenes']}, nj = await judgeStory(client, next);
        history.push(nj.score);
        o.log?.(`story retell: judge ${j.score} -> ${nj.score}`);
        if (nj.score > j.score) { cur = next; j = nj; }
      } else if (why) o.log?.(`story retell rejected (${why})`);
    } catch (e) { o.log?.(`story retell skipped (${(e as Error).message.slice(0, 60)})`); }
  }
  for (let r = 0; r < (o.rounds ?? 2) && j.score < (o.target ?? 75); r++) {
    const narr = cur.scenes.map(s => s.narration), key = (j.weakest ?? '').replace(/^"|"$/g, '').slice(0, 25);
    const weak = key ? narr.findIndex((l, i) => i > 0 && l.includes(key)) : -1;
    const heard = [...new Set([...narr.flatMap(spokenNumbers), ...(o.facts ?? [])])], max = o.maxWords ?? 14, last = narr.length - 1;
    try {
      const out = text(await client.messages.create({model: o.model ?? MODEL, max_tokens: 900, system: `You are the story editor of a spoken vertical Short. Rewrite at most 3 lines so the script gains what the editor's note asks for: a concrete everyday person or example in the middle, a counter-intuitive turn, a payoff of the opening line. ${weak > 0 ? `Line ${weak} must be one of them. ` : ''}Never touch line 0 (the hook) or line ${last} (the last line). Each new line: ${max} words or fewer, plain spoken, fits the lines around it. Use only numbers already in the script (${heard.join(', ') || 'none'}); an example person gets a first name only and is introduced as a hypothetical ("Say you're Sam..."), never as a real anecdote. Output ONLY JSON: {"rewrites": [{"i": number, "line": string}]}`, messages: [{role: 'user', content: `Editor's note: ${j.fix ?? 'add a concrete person and a surprising turn'}${factBlock}\n${narr.map((l, i) => `${i}: ${l}`).join('\n')}`}]}));
      const rw = ((extractJson(out) as {rewrites?: {i: number; line: string}[]}).rewrites ?? []).slice(0, 3);
      const scenes = cur.scenes.map(s => ({...s}));
      let n = 0;
      for (const w of rw) {
        const line = String(w.line ?? '').trim(), i = Number(w.i);
        const why = !(i > 0 && i < last) ? 'hook or last line' : !line ? 'empty' : wcount(line) > max ? `${wcount(line)} words` : o.est && o.est({narration: line}) > (o.maxSec ?? 4.4) ? `${o.est({narration: line}).toFixed(1)} s to say` : !spokenNumbers(line).every(x => heard.includes(x)) ? 'new number' : slopHits(line).length ? 'stock phrase' : !nameOk(line) ? 'full name' : '';
        if (why) { o.log?.(`story: line ${i + 1} rejected (${why}): ${line}`); continue; }
        scenes[i].narration = line; n++;
      }
      if (!n) break;
      const next = {...cur, scenes: scenes as Episode['scenes']}, nj = await judgeStory(client, next);
      history.push(nj.score);
      o.log?.(`story round ${r + 1}: ${n} lines rewritten, judge ${j.score} -> ${nj.score}`);
      if (nj.score <= j.score) break;
      cur = next; j = nj;
    } catch (e) { o.log?.(`story rewrite skipped (${(e as Error).message.slice(0, 60)})`); break; }
  }
  return {ep: cur, score: j.score, history};
}
