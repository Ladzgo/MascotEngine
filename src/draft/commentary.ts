// Commentary scriptwriter (refs B/D: real footage + a narrator explaining what you see). Input: the vision shot list of ONE CC BY video.
// Every line is anchored to 1-3 shots (line <-> source time range) and says what those shots show plus, where it claims a fact, a quote copied
// word for word from the fetched Wikipedia text (script3d's checks). Gates per round: local + quote + claim checks, shot checks (exist, usable,
// not reused, enough footage), one-sentence takeaway, and the mute test at script time: the shot descriptions alone vs the script (>= 7).
import {extractJson, STAGE_MODELS, type Client} from '../llm/llm.js';
import {Episode} from '../schema.js';
import {FORMATS} from '../engine/formats.js';
import {toneNote} from './tone.js';
import {researchFacts, type Fact, type Page} from './facts.js';
import {claimErrors, hookChoices, localErrors, moreFacts, quoteErrors, totalWords, MIN_WORDS, type Line3d} from './script3d.js';
import {isQuota, muteJudge, oneSentence, type MuteVerdict, type SentenceVerdict} from './meaning.js';
import {strongest, WEAK_STOP, type Shot} from '../commentary/shots.js';

export type LineCm = {say: string; shots: number[]; fact: string; quote: string};
export type DraftCm = {lines: LineCm[]; facts: Fact[]; sentence: SentenceVerdict; mute: MuteVerdict; issues: string[]; rounds: number; title: string; hooks: string[]};
/** Pure: the writer's alternative hooks (questions, max hookMaxWords words), line 1 first, no duplicates: the user picks one in lines.json / Studio. */
export const parseHooks = (j: any, line1: string): string[] => hookChoices(line1, (Array.isArray(j?.hooks) ? j.hooks : []).map(str));
const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const wc = (t: string) => t.split(/\s+/).filter(Boolean).length;
/** Kokoro am_fenrir at the Short pace speaks ~3.4 words a second (205 wpm). */
export const WPS = 3.4;
/** Lines that only say what the footage shows ("He just dug a trench") need no quote: ref B is half such lines. */
export const MAX_BARE = 6;
export const usable =(s: Shot) => !s.text && s.quality >= 4 && !!s.desc && s.desc !== '(not described)';

export const parseLinesCm = (j: any): LineCm[] => (Array.isArray(j?.lines) ? j.lines : []).map((l: any) => ({say: str(l?.say), shots: (Array.isArray(l?.shots) ? l.shots : [l?.shot]).map(Number).filter((n: number) => Number.isInteger(n)), fact: str(l?.fact).toUpperCase() || '-', quote: str(l?.quote).replace(/^["“]|["”]$/g, '') || '-'})).filter((l: LineCm) => l.say);

/** Pure: each line has 1-3 shots that exist and are usable, no shot twice in the video, and its shots hold at least half the time the line is spoken. */
export function shotErrors(lines: LineCm[], shots: Shot[]): string[] {
  const e: string[] = [], used = new Map<number, number>();
  lines.forEach((l, i) => {
    const n = i + 1, ss = l.shots.map(k => shots.find(s => s.n === k));
    if (!l.shots.length || l.shots.length > 3) e.push(`line ${n}: anchor it to 1-3 shots (has ${l.shots.length}).`);
    l.shots.forEach((k, j) => {
      const s = ss[j];
      if (!s) e.push(`line ${n}: shot ${k} does not exist.`);
      else if (!usable(s)) e.push(`line ${n}: shot ${k} is not usable (${s.text ? 'burned-in text' : 'low quality'}); pick another.`);
      if (used.has(k)) e.push(`line ${n}: shot ${k} is already used by line ${used.get(k)}; every shot once.`); else used.set(k, n);
    });
    // cm-gold-check 12-03: "A white rock rests on the riverbed, untouched." - filler over shots where nothing happens; a line with no fact
    // must show something happening (the last line may rest on a calm picture)
    if (i > 0 && i < lines.length - 1 && l.fact === '-' && ss.length && ss.every(s => s && /\bstays still\b/i.test(s.desc))) e.push(`line ${n}: its shots show nothing happening (${l.shots.join(', ')} "stays still") and it states no fact: anchor it to a shot where something moves or changes, or cut the line.`);
    const have = ss.reduce((a, s) => a + (s ? s.end - s.start : 0), 0), need = wc(l.say) / WPS;
    if (ss.every(Boolean) && l.shots.length && have < need * 0.5) e.push(`line ${n}: its shots last ${have.toFixed(1)} s but the line takes ~${need.toFixed(1)} s to say; add a shot or shorten the line.`);
  });
  // the hook may flash the most striking shot from anywhere; after it the footage tells its own story in source order (one step back allowed)
  const back = lines.slice(2).map((l, i) => (l.shots[0] ?? 0) < (lines[i + 1].shots[0] ?? 0) ? i + 3 : 0).filter(Boolean);
  if (back.length > 1) e.push(`lines ${back.join(', ')} jump back in the footage: after the hook, keep the shots in source order so the muted story makes sense.`);
  // A5.21: the hook plays a strong shot (stop >= WEAK_STOP) whenever the footage has one
  const hook = strongest(lines[0]?.shots.map(k => shots.find(s => s.n === k)).filter((s): s is Shot => !!s) ?? []), top = strongest(shots.filter(usable));
  if (hook?.stop !== undefined && hook.stop < WEAK_STOP && top?.stop !== undefined && top.stop >= WEAK_STOP) e.push(`line 1: the hook's shots are weak (stop ${hook.stop}); anchor the hook to a striking shot such as S${top.n} (stop ${top.stop}).`);
  return e;
}

/** The checks in script3d expect a `see`; here the picture is the anchored shot, checked by shotErrors and the mute test instead. */
const as3d = (l: LineCm): Line3d => ({say: l.say, see: 'the anchored real footage shot plays here', fact: l.fact, quote: l.quote});
const shotText = (shots: Shot[]) => shots.filter(usable).map(s => `S${s.n} (${(s.end - s.start).toFixed(1)} s${s.motion !== undefined ? `, motion ${Math.round(s.motion)}` : ''}${s.stop !== undefined ? `, stop ${s.stop}` : ''}): ${s.desc}`).join('\n');
/** --mix footage (shots tagged `v`): cm-wildweather's first draft told lightning, then surfers, no link (one-sentence FAIL) and skipped clip 3. */
export const mixNote = (shots: Shot[]): string => {
  const clips = [...new Set(shots.map(s => s.v).filter(Boolean))].map(v => shots.filter(s => s.v === v && usable(s)).map(s => s.n)).filter(ns => ns.length);
  if (clips.length < 2) return '';
  return `\nMIX: this footage is ${clips.length} different clips around one theme (${clips.map((ns, i) => `clip ${'ABCDE'[i]} = S${Math.min(...ns)}-S${Math.max(...ns)}`).join(', ')}). Use shots from EVERY clip, about the same number of lines each, clip by clip. Shape "escalation": line 1 asks ONE question every clip helps answer (which is the most extreme / what do they share); each clip opens with a transition line that links it to the one before ("but that's nothing next to this", "and here it gets worse"); the payoff compares them; the last line answers line 1. Never jump to a new clip without a link.`;
};
const factList = (facts: Fact[]) => facts.map((f, i) => `F${i + 1}: ${f.quote || f.text}`).join('\n');
/** What a muted viewer sees during line i: its shots' vision descriptions. */
export const lineShots = (l: LineCm, shots: Shot[]) => l.shots.map(k => shots.find(s => s.n === k)?.desc ?? '(missing shot)').join(' / ');

const SYSTEM = `You write the narration of a 25-40 second vertical Short that comments on REAL FOOTAGE (one Creative Commons video), like the viral "real footage + narrator" Shorts: the viewer watches the real thing happen while you explain it.
Shape (pick what fits the footage):
- "question" (ref: "Why do people in Norway grow grass on their roofs? Wouldn't that make them too heavy? Surprisingly, ... The layer of soil acts as natural insulation ..."): line 1 asks the question the footage raises, then the surprising answer, 2-4 facts, a short closer that answers line 1.
- "this guy" (ref: "This guy discovered the ultimate cheat code for backyard farming. He just dug a simple trench, lined it ... Here is why it's pure genius. ..."): describes what happens on screen step by step, then why it is clever.
Story first: hook (the most striking moment, line 1) -> setup (where we are, what they are trying to do) -> escalation (each step harder, hotter, bigger or riskier than the last) -> payoff or twist (the surprising why) -> the answer. Every line follows from the line before (so / but / then / that's why), and a viewer can retell the whole Short in one sentence.
Voice: a friend pointing at the screen, not a textbook. Present tense, short words, "this", "watch", "here's the trick", "and that's the genius part". Never a definition line ("A lock is a device that..."), never "In this video", never filler (ensures, utilizes, various, process of). Never narrate like a manual: no line starts with "First", "Then", "Next", "After that" or "Finally" (cm-how-gold-is-mined read "First, workers sort... Then, they heat... Finally, they weigh..."); instead react to what is happening right now ("Look at that glow.", "Now it's liquid.", "Here's the wild part:"). Every line is a full sentence with its subject ("He presses the block flat.", never "Presses the block flat.").
Rules:
- 9 to 13 lines, ${MIN_WORDS} to 130 words in total. Each line ONE spoken sentence of 4 to 14 words.
- Line 1 is the hook: a question of max ${FORMATS.commentary.hookMaxWords} words about what the viewer sees, anchored to the single most STRIKING shot (biggest action or the end result; a high "motion" number means something is moving, a high "stop" (0-10 scroll-stop: motion + contrast + colour) means it grabs the eye; never a shot with stop under ${WEAK_STOP}), even if it comes late in the footage: the first second decides if people stay.
- After line 1 the shots follow the footage in source order (S-numbers rising), so a muted viewer still follows the story.
- One line near the end is the twist or payoff: the surprising "why it works" or "but here's the catch" (from a fact), not a summary. The last line answers line 1 in plain words.
- Every line is anchored to 1-3 shots ("shots": [S-numbers], 2 when you can: the edit cuts every ~1.2 s) that SHOW what the line says; every shot at most once in the whole video; the shots of a line must last at least as long as the line takes to say (~${WPS} words per second). A line that names an action ("the water rushes in", "the gates swing open") needs a shot whose description shows exactly that.
- Facts only from the list: each line between the first and the last that claims a fact cites its F-id and a "quote" COPIED WORD FOR WORD from that fact (4-20 words, only what the line claims); the line itself says it in your own short spoken words. Lines that only describe the footage use fact "-" and quote "-" (max ${MAX_BARE}). Never claim a direction, size or number the quote does not state. Never name a place, person or brand the footage and facts do not. Never invent how it works: if no fact says it, describe what the shot shows instead.
- "hooks": 3 alternative line-1 hooks for the same shot, max ${FORMATS.commentary.hookMaxWords} words each, each a question: (a) curiosity gap like ref D ("Why do people in Norway grow grass on their roofs?"), (b) a callout on the people like ref B ("Why did this guy fill his trench with fish?"), (c) visual-first, naming the action on screen ("How is this boat climbing a hill of water?"). Line 1 is the strongest of them.
Output ONLY JSON: {"title": "4-8 words", "hooks": ["...", "...", "..."], "lines": [{"say": "...", "shots": [3, 4], "fact": "F1 or -", "quote": "exact words or -"}]}`;

/** All gates on one script (the writer's rounds, and `npm run commentary -- --check <id>` on a hand-edited one). */
/** `fallback`: a local judge used when Groq's daily quota is spent (sentence and mute then name its model, see `provisional`). */
export async function checkLines(client: Client, lines: LineCm[], shots: Shot[], facts: Fact[], pages: Page[], o: {judge?: string; runs?: number; log?: (m: string) => void; fallback?: {client: Client; model: string}} = {}): Promise<{issues: string[]; sentence: SentenceVerdict & {model?: string}; mute: MuteVerdict & {model?: string}}> {
  const judge = o.judge ?? STAGE_MODELS.judge, l3 = lines.map(as3d), issues = [...localErrors(l3, facts, {action: false}), ...quoteErrors(l3, pages, MAX_BARE), ...claimErrors(l3, pages), ...shotErrors(lines, shots)];
  let sentence: SentenceVerdict & {model?: string} = {ok: false, summary: '', hookQuestion: '', answersHook: false, oneTakeaway: false, why: 'not checked', hash: ''}, mute: MuteVerdict & {model?: string} = {score: 0, ok: false, story: '', invisible: [], why: 'not checked'};
  try {
    const say = lines.map(l => l.say), fb = o.fallback;
    sentence = await oneSentence(client, say, {model: judge}).then(v => ({...v, model: judge}), e => {
      if (!fb || !isQuota(e)) throw e;
      o.log?.(`one-sentence: ${(e as Error).message.slice(0, 80)}; judging on ${fb.model} instead`);
      return oneSentence(fb.client, say).then(v => ({...v, model: fb.model}));
    });
    if (!sentence.ok) issues.push(`one-sentence check: ${sentence.why}`);
    // mute test on the script: what a muted viewer sees per line (its shots' descriptions) against what is said
    mute = await muteJudge(client, lines.map(l => lineShots(l, shots)), lines.map(l => l.say), {model: judge, runs: o.runs ?? 1, log: o.log, fallback: o.fallback});
    if (!mute.ok) issues.push(`mute test ${mute.score}/10: lines ${mute.invisible.join(', ') || '?'} say something their shots do not show (${mute.why}); re-anchor them to shots that show it or say what the shots show.`);
  } catch (e) { issues.push(`checks failed to run (${(e as Error).message.slice(0, 80)})`); }
  return {issues, sentence, mute};
}

export async function writeCommentary(client: Client, topic: string, shots: Shot[], o: {model?: string; judge?: string; rounds?: number; log?: (m: string) => void; /** the source video's title */ footage?: string} = {}): Promise<DraftCm> {
  const model = o.model ?? STAGE_MODELS.draft, judge = o.judge ?? STAGE_MODELS.judge, log = o.log ?? (() => {});
  if (shots.filter(usable).length < 6) throw new Error(`commentary: only ${shots.filter(usable).length} usable shots (need 6+): pick another source video`);
  const pages: Page[] = [];
  // the topic alone ("glowing steel die forging") got Adiabatic process + Alec Steele; the video title names the process ("closed-impression die forging")
  const found = await researchFacts(client, o.footage ? `${topic} (the video: "${o.footage}")` : topic, {model: STAGE_MODELS.facts, mechanism: true, log, pages});
  const facts = moreFacts(found, pages, topic);
  const messages: {role: 'user' | 'assistant'; content: string}[] = [{role: 'user', content: `Topic: ${topic}\nSHOTS of the footage (vision descriptions, in source order):\n${shotText(shots)}${mixNote(shots)}\nFACTS:\n${factList(facts) || '(none: describe only, no numbers)'}`}];
  type Best = Omit<DraftCm, 'facts'>;
  let best: Best | undefined;
  const rank = (d: Best) => d.issues.reduce((s, x) => s + (/not in the source|no source sentence|words in total|mute test/.test(x) ? 3 : 1), 0) + (d.sentence.ok ? 0 : 5) + Math.max(0, MIN_WORDS - totalWords(d.lines.map(as3d))) / 3;
  for (let r = 1; r <= (o.rounds ?? 3); r++) {
    let out = '', lines: LineCm[] = [], title = '', hooks: string[] = [];
    try { out = String((await client.messages.create({model, max_tokens: 6000, system: SYSTEM + toneNote(), messages})).content.filter(c => c.type === 'text').map(c => c.text ?? '').join('')); const j = extractJson(out) as any; lines = parseLinesCm(j); title = str(j?.title); hooks = parseHooks(j, lines[0]?.say ?? ''); } catch (e) { log(`round ${r}: call/JSON failed (${(e as Error).message.slice(0, 80)})`); }
    if (!lines.length) { messages.push({role: 'assistant', content: out.slice(0, 3000) || '(empty)'}, {role: 'user', content: 'Output only the JSON object.'}); continue; }
    const {issues, sentence, mute} = await checkLines(client, lines, shots, facts, pages, {judge, log});
    log(`round ${r}: mute ${mute.score}/10, one-sentence ${sentence.ok ? 'PASS' : 'FAIL'}, ${issues.length} issue(s)${issues.length ? `\n  - ${issues.join('\n  - ')}` : ''}`);
    const d: Best = {lines, sentence, mute, issues, rounds: r, title, hooks};
    if (!best || rank(d) < rank(best)) best = d;
    if (!issues.length) break;
    messages.push({role: 'assistant', content: JSON.stringify({title: best.title, lines: best.lines})}, {role: 'user', content: `Fix these problems and output the FULL JSON again (keep the lines that have no problem word for word):\n- ${best.issues.join('\n- ')}`});
  }
  if (!best || best.lines.length < 9) throw new Error(`commentary: best draft has ${best?.lines.length ?? 0} lines (writer model failing? check the Groq quota), nothing written`);
  return {...best, facts};
}

/** Draft -> episodes/<id>/{episode.json, lines.json}: style commentary (one word per caption, cut ~1.3 s), sources = articles + the footage. */
/** Pure: every shot once (the visuals gate refuses a reused shot). A later line drops a shot an earlier line has; a line left with none gets
 *  the nearest unused shot by number (zz-cm-gold 12-03: the writer gave shot 1 to lines 1 and 2, an open issue the render would refuse). */
export function dedupeShots(lineShots: number[][], available: number[]): number[][] {
  const used = new Set<number>();
  return lineShots.map(ss => {
    let keep = ss.filter(n => !used.has(n));
    if (!keep.length && ss.length) {
      const free = available.filter(n => !used.has(n) && !lineShots.some(o => o.includes(n))).sort((a, b) => Math.abs(a - ss[0]) - Math.abs(b - ss[0]));
      keep = free.length ? [free[0]] : ss;
    }
    keep.forEach(n => used.add(n));
    return keep;
  });
}

export function commentaryFiles(id: string, topic: string, d: DraftCm, shots: Shot[], source: {url: string; title: string; channel: string; license: string}) {
  const fixed = dedupeShots(d.lines.map(l => l.shots), shots.filter(usable).map(s => s.n));
  d = {...d, lines: d.lines.map((l, i) => ({...l, shots: fixed[i]}))};
  const fact = (l: LineCm) => d.facts[+(/^F(\d+)$/.exec(l.fact)?.[1] ?? 0) - 1];
  const ep = Episode.parse({id, title: d.title || topic, channel: 'how-it-works', series: 'how-things-work', seed: 0, format: 'short', look: 'fullbleed', disclaimer: false,
    sources: [...new Set([...d.lines.map(l => fact(l)?.source).filter((s): s is string => !!s), source.url])],
    style: {format: 'commentary', shape: 'commentary', captions: 'word', cutSec: 1.2}, scenes: d.lines.map(l => ({type: 'talk', narration: l.say, emotion: 'explaining', emphasis: []}))});
  const lines = {note: `Generated by src/draft/commentary.ts (${d.rounds} round(s), ${d.issues.length} open issue(s)). Per line: the source shots it plays (shotlist.json) and the quote behind its claim.`,
    topic, footage: source, hooks: d.hooks, mute: d.mute, openIssues: d.issues,
    lines: d.lines.map((l, i) => { const f = fact(l); return {n: i + 1, shots: l.shots, see: lineShots(l, shots), source: f ? `${f.source} (${f.text.slice(0, 160)})` : '-', quote: l.quote}; })};
  return {ep, lines};
}
