// Ref G (docs/REF-G-COMEDY.md): absurd escalation comedy, the "fix chain that backfires". Shape: premise + hard deadline (hook) ->
// 6-8 attempt / side-effect pairs, every attempt answers the side effect before it and the scale grows -> fake win -> reversal ->
// twist that resolves the hook in an unexpected way -> callback. Second person, present tense, clean (no swearing: the escalation is the joke).
// npm run backfire -- "<premise>" --id cg-<name> [--model <groq id>]   |   npm run backfire -- --check cg-<name>
import fs from 'node:fs';
import path from 'node:path';
import {extractJson, STAGE_MODELS, type Client} from '../llm/llm.js';
import {Episode} from '../schema.js';
import {formatFor} from '../engine/formats.js';

/** One spoken line: what is said, what lane C stages (`see`), the key noun shown yellow, an optional onomatopoeia sticker. */
export type BLine = {say: string; see: string; key?: string; sticker?: string; role: string};
export type Backfire = {title: string; lines: BLine[]};

const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const wc = (t: string) => t.split(/\s+/).filter(Boolean).length;
const line = (x: any, role: string): BLine => ({say: str(x?.say), see: str(x?.see), key: str(x?.key) || undefined, sticker: str(x?.sticker).toUpperCase() || undefined, role});

/** Pure: the writer's slots -> lines in order (hook, attempt/effect pairs, fake win, reversal, twist, callback). */
export function assemble(j: any): Backfire {
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const pairs = arr(j?.pairs).flatMap((p: any, i: number) => [...arr(p?.attempt).map((x: any) => line(x, `attempt ${i + 1}`)), ...arr(p?.effect).map((x: any) => line(x, `effect ${i + 1}`))]);
  return {title: str(j?.title), lines: [...arr(j?.hook).map((x: any) => line(x, 'hook')), ...pairs, ...arr(j?.fakeWin).map((x: any) => line(x, 'fake win')), ...arr(j?.reversal).map((x: any) => line(x, 'reversal')), ...arr(j?.twist).map((x: any) => line(x, 'twist')), ...arr(j?.callback).map((x: any) => line(x, 'callback'))].filter(l => l.say)};
}

// clean for monetisation: the reference swears a lot, ours never does
const DIRTY = /\b(damn|hell|shit\w*|fuck\w*|ass(hole)?|crap|bitch\w*|piss\w*|wtf|sexy?|bastard|dick|boobs?|screw(ed)? up|kill (yourself|myself)|suicide|drugs?|cocaine|weed)\b/i;
const DEADLINE = /\b(in|by|at|before|until)\b.*\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|minutes?|hours?|days?|tomorrow|tonight|noon|morning|midnight)\b|\btomorrow\b|\btonight\b|\b\d{1,2}(:\d\d)?\s?(am|pm)\b/i;

/** Pure structure + language checks (the comedy logic itself is judged by `comedyCheck`). */
export function backfireErrors(b: Backfire): string[] {
  const e: string[] = [], L = b.lines, n = (r: string) => L.filter(l => l.role.startsWith(r)).length;
  const pairs = new Set(L.filter(l => l.role.startsWith('attempt')).map(l => l.role)).size;
  if (pairs < 6 || pairs > 8) e.push(`${pairs} attempt/side-effect pairs; write 6 to 8.`);
  for (const r of ['hook', 'fake win', 'reversal', 'twist', 'callback']) if (!n(r)) e.push(`the "${r}" part is missing.`);
  const hook = L.filter(l => l.role === 'hook').map(l => l.say).join(' ');
  if (hook && !DEADLINE.test(hook)) e.push('the hook needs a hard deadline ("in six hours you have a job interview").');
  if (hook && wc(hook) > 22) e.push(`the hook has ${wc(hook)} words; max 22 (the first 3-5 seconds).`);
  // the engine script gate checks line 1 alone (formats hookMaxWords) and caps the voice at 60 s: 250 words at 250 wpm
  const H = formatFor({format: '3d', shape: 'backfire_chain'}).hookMaxWords;
  if (L[0] && wc(L[0].say) > H) e.push(`line 1 has ${wc(L[0].say)} words; the first line of the hook is at most ${H}.`);
  const words = L.reduce((s, l) => s + wc(l.say), 0);
  if (words < 170 || words > 250) e.push(`${words} words; write 170 to 250 (40-60 s at ~250 wpm).`);
  L.forEach((l, i) => {
    if (wc(l.say) < 2 || wc(l.say) > 16) e.push(`line ${i + 1} has ${wc(l.say)} words; 2 to 14.`);
    if (DIRTY.test(l.say)) e.push(`line ${i + 1}: "${l.say.match(DIRTY)![0]}" - keep it clean, the escalation is the joke.`);
    if (wc(l.see) < 4) e.push(`line ${i + 1}: "see" is missing (what the 3D shot shows: set, the character's pose/state, the event).`);
    if (l.role.startsWith('attempt') && !/\byou\b/i.test(l.say)) e.push(`line ${i + 1}: an attempt is something YOU do ("So you...").`);
  });
  for (let i = 1; i < L.length; i++) if (L[i].say === L[i - 1].say) e.push(`line ${i + 1} repeats the line before.`);
  return e;
}

const SYSTEM = `You write an absurd escalation comedy Short (60 s, a stylised 3D cartoon, one bald mannequin hero in a blue t-shirt), like the viral "You're drunk, and in six hours you have a job interview" reel.
Shape:
1. hook (1-2 lines): a relatable problem + a hard deadline; the first line at most ${formatFor({format: '3d', shape: 'backfire_chain'}).hookMaxWords} words.
2. pairs (6 to 8): attempt -> side effect. Each attempt is the obvious "fix" for the side effect RIGHT BEFORE it (cause -> effect), and every side effect is worse, bigger or farther away than the last: home -> town -> another country -> a volcano/sea/sky. "Easy, you drink ten glasses of water." / "Now you pee every five minutes, and you're still drunk."
3. fakeWin (1 line): it finally works.
4. reversal (1-2 lines): an immediate, huge reversal that throws you back to the start state, far from the goal.
5. twist (1-2 lines): the original stakes resolve in an unexpected way that follows from the chaos (the boss sees it and wants in).
6. callback (1 line): ends on a word or image from the hook.
Language: second person, present tense, short spoken sentences of 3 to 12 words, "So you...", "Now you're...", "But...", "Then...". Clean: no swearing, no drugs, nothing sexual, nobody dies; the brutality is slapstick (soaked, sunburnt, launched, stranded).
Per line: "say"; "see" = what the 3D shot shows (set, the hero's pose and state props like spiral eyes or a headband that stay once added, the event; a new set or framing every line); "key" = the one noun to highlight in yellow (a place or object), or ""; "sticker" = an onomatopoeia for a sound on screen (GULP!, TSSS!, WHEEE!, SPLASH!, BOOM!) on at most every third line, else "".
Output ONLY JSON: {"title": "3-6 words", "hook": [L], "pairs": [{"attempt": [L], "effect": [L]}], "fakeWin": [L], "reversal": [L], "twist": [L], "callback": [L]} where L = {"say": "...", "see": "...", "key": "...", "sticker": "..."}`;

/** LLM comedic-logic check: does every attempt answer the side effect before it, does the scale escalate, does the twist resolve the hook? */
export async function comedyCheck(client: Client, b: Backfire, model = STAGE_MODELS.judge): Promise<string[]> {
  const out = String((await client.messages.create({model, max_tokens: 3000, system: 'You check the logic of an escalation comedy script. For each attempt/side-effect pair after the first: does the attempt try to fix the side effect right before it (a viewer gets the "so..." instantly)? Is each side effect bigger, worse or farther away than the one before? Does the twist resolve the hook\'s stakes in a way that follows from the events, and does the callback refer to the hook? Flag only real breaks. Output ONLY JSON: {"breaks": [{"line": n, "why": "max 20 words"}], "escalates": true|false, "twistResolvesHook": true|false}', messages: [{role: 'user', content: b.lines.map((l, i) => `${i + 1}. [${l.role}] ${l.say}`).join('\n')}]})).content.map(c => c.text ?? '').join(''));
  const j = extractJson(out) as any, e: string[] = [];
  for (const x of Array.isArray(j?.breaks) ? j.breaks : []) if (Number.isInteger(Number(x?.line)) && str(x?.why)) e.push(`line ${Number(x.line)}: logic break (${str(x.why).slice(0, 140)}).`);
  if (j?.escalates === false) e.push('the side effects do not escalate: each one bigger, worse or farther away.');
  if (j?.twistResolvesHook === false) e.push('the twist does not resolve the hook\'s stakes.');
  return e;
}

export async function writeBackfire(client: Client, premise: string, o: {model?: string; rounds?: number; log?: (m: string) => void} = {}): Promise<Backfire & {issues: string[]}> {
  const messages: {role: 'user' | 'assistant'; content: string}[] = [{role: 'user', content: `Premise: ${premise}`}];
  let best: (Backfire & {issues: string[]}) | undefined;
  for (let r = 1; r <= (o.rounds ?? 3); r++) {
    let out = '', b: Backfire = {title: '', lines: []};
    try { out = String((await client.messages.create({model: o.model ?? STAGE_MODELS.draft, max_tokens: 6000, system: SYSTEM, messages})).content.map(c => c.text ?? '').join('')); b = assemble(extractJson(out)); } catch (e) { o.log?.(`round ${r}: call/JSON failed (${(e as Error).message.slice(0, 80)})`); }
    if (!b.lines.length) { messages.push({role: 'assistant', content: out.slice(0, 3000) || '(empty)'}, {role: 'user', content: 'Output only the JSON object.'}); continue; }
    const issues = backfireErrors(b);
    try { issues.push(...await comedyCheck(client, b)); } catch (e) { issues.push(`comedy check failed to run (${(e as Error).message.slice(0, 80)})`); }
    o.log?.(`round ${r}: ${b.lines.length} lines, ${issues.length} issue(s)${issues.map(x => `\n  - ${x}`).join('')}`);
    if (!best || issues.length < best.issues.length) best = {...b, issues};
    if (!issues.length) break;
    messages.push({role: 'assistant', content: out.slice(0, 6000)}, {role: 'user', content: `Fix these and output the FULL JSON again:\n- ${issues.join('\n- ')}`});
  }
  if (!best || best.lines.length < 16) throw new Error(`backfire: best draft has ${best?.lines.length ?? 0} lines (writer failing? check the Groq quota), nothing written`);
  return best;
}

/** Draft -> episodes/<id>/{episode.json, lines.json}: 3D format, shape backfire_chain, one-word pop captions, ~250 wpm, key noun = emphasis. */
export function toFiles(id: string, b: Backfire) {
  const ep = Episode.parse({id, title: b.title || id, channel: 'comedy', series: 'backfire', seed: 0, format: 'short', look: 'fullbleed', disclaimer: false, sources: [],
    style: {format: '3d', shape: 'backfire_chain', captions: 'pop', wpm: 250, cutSec: 0},
    scenes: b.lines.map(l => ({type: 'talk', narration: l.say, emotion: 'excited', emphasis: l.key ? [l.key] : [], ...(l.sticker ? {sticker: {text: l.sticker}} : {})}))});
  const lines = {note: 'backfire_chain (docs/REF-G-COMEDY.md). Per line: its role in the chain and what the 3D shot must show (lane C stages it; state props such as spiral eyes or the headband persist once added).',
    lines: b.lines.map((l, i) => ({n: i + 1, role: l.role, see: l.see, ...(l.key ? {key: l.key} : {}), ...(l.sticker ? {sticker: l.sticker} : {})}))};
  return {ep, lines};
}

/** Pure: an existing cg- episode (episode.json + lines.json) back to the checker's form. */
export const fromFiles = (ep: {title: string; scenes: {narration: string; emphasis?: string[]; sticker?: {text: string}}[]}, meta: {lines: {role?: string; see?: string}[]}): Backfire =>
  ({title: ep.title, lines: ep.scenes.map((s, i) => ({say: s.narration, see: meta.lines[i]?.see ?? '', role: meta.lines[i]?.role ?? '', key: s.emphasis?.[0], sticker: s.sticker?.text}))});

if (process.argv[1]?.endsWith('backfire.ts')) {
  try { process.loadEnvFile(); } catch { /* .env optional */ }
  const {parseArgs} = await import('node:util');
  const {providerClient} = await import('../llm/llm.js');
  const {values: v, positionals} = parseArgs({allowPositionals: true, options: {id: {type: 'string'}, model: {type: 'string'}, check: {type: 'string'}, force: {type: 'boolean'}, 'no-llm': {type: 'boolean'}}});
  const root = new URL('../../', import.meta.url).pathname;
  if (v.check) {
    const dir = path.join(root, 'episodes', v.check), b = fromFiles(JSON.parse(fs.readFileSync(path.join(dir, 'episode.json'), 'utf8')), JSON.parse(fs.readFileSync(path.join(dir, 'lines.json'), 'utf8')));
    const issues = [...backfireErrors(b), ...(v['no-llm'] ? [] : await comedyCheck(providerClient(), b).catch(e => [`comedy check failed to run (${(e as Error).message.slice(0, 80)})`]))];
    console.log(`${v.check}: ${b.lines.length} lines, ${b.lines.reduce((s, l) => s + wc(l.say), 0)} words, ${issues.length} issue(s)${issues.map(x => `\n  - ${x}`).join('')}`);
    process.exit(issues.length ? 1 : 0);
  }
  const premise = positionals.join(' ').trim();
  if (!premise || !v.id || !/^[a-z0-9-]+$/.test(v.id)) { console.error('Usage: npm run backfire -- "<premise>" --id cg-<name> [--model <groq id>] [--force] | --check <id> [--no-llm]'); process.exit(2); }
  const dir = path.join(root, 'episodes', v.id);
  if (fs.existsSync(path.join(dir, 'episode.json')) && !v.force) { console.error(`${dir}/episode.json exists (--force overwrites)`); process.exit(2); }
  const b = await writeBackfire(providerClient(), premise, {model: v.model, log: m => console.error(m)});
  const f = toFiles(v.id, b);
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'episode.json'), `${JSON.stringify(f.ep, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'lines.json'), `${JSON.stringify({...f.lines, openIssues: b.issues}, null, 2)}\n`);
  b.lines.forEach((l, i) => console.log(`${String(i + 1).padStart(2)}. [${l.role}] ${l.say}${l.sticker ? `  (${l.sticker})` : ''}`));
  console.log(`${v.id}: ${b.lines.length} lines, ${b.issues.length} open issue(s)`);
}
