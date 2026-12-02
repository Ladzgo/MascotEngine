// One-call drafter for the measured script shapes (story.ts SHAPES, refs A/C/D/E in docs/VISUAL-BAR.md). The model fills the shape's
// slots as JSON and the lines are assembled here, so the chain cannot drift: free-form calls wrote a linear explainer under a
// "fix chain" label (cu-lock v1: "If you insert a key, it fits into the lock. | The key has bumps and dips. | ...").
import type {Episode} from '../schema.js';
import {extractJson, type Client} from '../llm/llm.js';
import {MODEL, langNote, validate} from './draft.js';
import {allowedNumbers, unsupportedNumbers} from './outline.js';
import {fullName, type Device} from './story.js';
import {formatFor} from '../engine/formats.js';
import {toneNote} from './tone.js';

const wc = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
const text = (r: {content: Array<{type: string; text?: string}>}) => r.content.filter(c => c.type === 'text').map(c => c.text ?? '').join('');
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const lead = (line: string, re: RegExp, add: string) => (!line || re.test(line) ? line : `${add} ${line[0].toLowerCase()}${line.slice(1)}`);

type Slots = {json: string; assemble: (j: any) => string[]};
/** Per shape: the JSON the model fills, and how its slots become spoken lines in order. */
export const SLOTS: Record<string, Slots> = {
  fix_chain: {
    json: '{"title": "4-8 words", "start": "If you <simple action>, you have <simple thing>.", "show": "one line: that first version doing its job", "steps": [{"problem": "But <what goes wrong>.", "see": "what you would see go wrong", "fix": "So you <the fix>.", "name": "This is <real name>. (only when the fix has a real name, else empty)"}  (3 to 5 steps; the LAST step\'s name is the real thing the topic asks about)], "closer": "one line: where you find the finished thing"}',
    assemble: j => [str(j.start), str(j.show), ...arr(j.steps).flatMap((s: any) => [lead(str(s?.problem), /^but\b/i, 'But'), str(s?.see), lead(str(s?.fix), /^(so|then|and)\b/i, 'So'), str(s?.name)]), str(j.closer)],
  },
  question_bust: {
    json: '{"title": "4-8 words", "question": "Why do <people> <odd thing>?", "doubt": "Wouldn\'t that <obvious problem>?", "answer": "Surprisingly, <the real answer>.", "facts": [{"line": "a concrete fact", "detail": "what you would see because of it"}  (5 or 6 facts that each prove or explain THE ANSWER, never other trivia about the subject; each line and detail a whole sentence)], "closer": "a calm closing picture"}',
    assemble: j => [str(j.question), str(j.doubt), lead(str(j.answer), /^surprisingly\b/i, 'Surprisingly,'), ...arr(j.facts).flatMap((f: any) => [str(f?.line), str(f?.detail)]), str(j.closer)],
  },
  quiz_reveal: {
    json: '{"title": "4-8 words", "challenge": "Guess <what>? (max 8 words)", "clues": ["Clue one: <vague but true detail>.", "3 or 4 clues in all, vague to obvious, each a whole sentence"], "reveal": "It is <the answer>.", "why": ["5 to 7 whole sentences: how each clue fits the answer, as pictures"], "closer": "How many clues did you need?"}',
    assemble: j => [str(j.challenge), ...arr(j.clues).map(str), 'Got it?', lead(str(j.reveal), /^(it'?s|it is|this is|that'?s)\b/i, 'It is'), ...arr(j.why).map(str), str(j.closer)],
  },
  story_you_see: {
    json: '{"title": "4-8 words", "odd": ["This man is <odd action>.", "2 or 3 more lines: the odd action step by step"], "reaction": ["1 or 2 lines: others laugh or stare"], "danger": ["2 or 3 lines: the danger arrives, as pictures"], "fact": "You see, <the real fact>.", "why": ["2 or 3 lines: the mechanism, each a picture"], "payoff": ["In the morning, <the payoff image>.", "the contrast next door"]}',
    assemble: j => [...arr(j.odd).map(str), ...arr(j.reaction).map(str), ...arr(j.danger).map(str), lead(str(j.fact), /^you see\b/i, 'You see,'), ...arr(j.why).map(str), ...arr(j.payoff).map(str)],
  },
};

/** Problems the model must fix: beat count, line length, numbers not in the sourced material, names. */
export function shapeErrors(lines: string[], allowed: number[]): string[] {
  const errs: string[] = [];
  if (lines.length < 12 || lines.length > 24) errs.push(`the slots give ${lines.length} lines; fill them to give 12 to 24.`);
  const H = formatFor().hookMaxWords; // the engine script gate's cap (formats/footage.json)
  if (lines[0] && wc(lines[0]) > H) errs.push(`the first line "${lines[0]}" has ${wc(lines[0])} words; the hook is at most ${H}.`);
  lines.forEach(l => {
    if (/<[^<>]{2,40}>/.test(l)) errs.push(`"${l}" still has a template slot <...>; write the real words.`);
    if (wc(l) > 16) errs.push(`"${l}" has ${wc(l)} words; 4 to 14 per line.`);
    // zz-tone 12-02: a 9-slot shape asked for 12+ lines came back as halves ("In winter, you might find" | "A toy mouse under the couch.")
    else if (!/[.?!]["')]?$/.test(l.trim()) || /^[a-z]/.test(l.trim())) errs.push(`"${l}" is not a whole sentence; every line is one complete sentence.`);
    const bad = unsupportedNumbers(l, allowed);
    if (bad.length) errs.push(`"${l}" says ${bad.join(', ')}, which is not in the sourced facts. Drop the number or use a given one.`);
    if (fullName(l)) errs.push(`"${l}" names a person; people stay generic ("a man", "one family").`);
  });
  return errs;
}

export async function draftShape(o: {client: Client; device: Device; topic: string; id: string; angle?: string; voice: string; channel?: string; channelContext?: string; lang?: string; model?: string; sources?: string[]; log?: (m: string) => void}): Promise<{ep: Episode; allowed: number[]}> {
  const d = o.device, slots = SLOTS[d.id];
  if (!slots) throw new Error(`no slots for shape ${d.id}`);
  const allowed = allowedNumbers({title: '', sources: [], hook: '', stakes: '', sections: [], twist: '', recap: '', cta: '', badResults: [], extras: {angle: o.angle ?? ''}});
  const system = `You write the narration of a vertical Short (no host on screen; every line becomes one picture).${toneNote()}${o.channelContext ? `\n\nChannel profile:\n${o.channelContext}` : ''}

SCRIPT SHAPE (${d.name}): ${d.plan}
Reference script in this shape (rhythm and line length only, never copy its facts; "|" separates lines): ${d.example}
Every line is ONE spoken sentence of 4 to 14 words, plain spoken English, numbers spelled naturally. Every claim comes from the Material or is certain common knowledge; when unsure, leave it out. Use only numbers from the Material. Never repeat a line.${langNote(o.lang)}
Every line serves the one answer to the topic; a line about something else is cut, not padded in.
Output ONLY this JSON: ${slots.json}`;
  const messages: {role: 'user' | 'assistant'; content: string}[] = [{role: 'user', content: `Topic: ${o.topic}\n${o.angle ? `Material:\n${o.angle}` : 'No sourced facts: say only well-known, certain things and no numbers.'}`}];
  let best: {ep: Episode; n: number} | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    let out = '', j: any;
    try { out = text(await o.client.messages.create({model: o.model ?? MODEL, max_tokens: 3000, system, messages})); j = extractJson(out); } catch (e) { o.log?.(`shape: call or JSON failed (${(e as Error).message.slice(0, 80)})`); if (out) messages.push({role: 'assistant', content: out.slice(0, 4000)}, {role: 'user', content: 'Output only the JSON object.'}); continue; }
    const lines = slots.assemble(j).map(l => l.replace(/\s+/g, ' ')).filter(Boolean).filter((l, i, a) => a.indexOf(l) === i);
    // a fallback version may keep lines with no end mark: TTS phrasing and captions need one
    const scenes = lines.map((l, i) => ({type: i ? 'talk' : 'title', emotion: 'explaining', narration: /[.?!]["')]?$/.test(l) ? l : `${l.replace(/[,;:\s]+$/, '')}.`, ...(i ? {emphasis: []} : {})}));
    const raw = {format: 'short', look: 'fullbleed', device: d.id, id: o.id, title: str(j.title) || o.topic, series: 'money-myths', seed: 0, disclaimer: true, sources: o.sources ?? [], scenes};
    // zz-quiz 12-02: one style rule ("more than 2 similes") threw the whole draft away for the weak outline path: it is a retry note now
    // a shape is one picture per line, all talk beats by design: the paper-look talk-run rule does not apply; size comparisons
    // ("as heavy as an elephant") are the content of a quiz or myth-bust, not decoration (zz-quiz failed 3/3 on the simile cap)
    const v = validate(JSON.stringify(raw), o.id, o.channel, undefined, /short talk scenes in a row|"like a X" similes/), errs = [...shapeErrors(lines, allowed), ...(v.ep ? [] : v.errors)];
    // a line with an unsourced number or a name is never shipped; count/length issues are a usable fallback
    if (v.ep && !errs.some(e => /sourced facts|names a person/.test(e)) && lines.length >= 8 && (!best || errs.length < best.n)) best = {ep: v.ep, n: errs.length};
    if (!errs.length) break;
    o.log?.(`shape: retry (${errs[0]})${v.ep ? '' : ` [invalid: ${v.errors[0]}]`}`);
    messages.push({role: 'assistant', content: out.slice(0, 4000)}, {role: 'user', content: `Fix and output the full JSON again:\n- ${errs.join('\n- ')}`});
  }
  if (!best) throw new Error('shape draft failed: no valid version without unsourced numbers or names');
  return {ep: best.ep, allowed};
}
