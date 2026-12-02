import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {loadChannel, channelContext, DEFAULT_CHANNEL_ID} from '../channel/channel.js';
import {requireClient, STAGE_MODELS} from '../llm/llm.js';
import {splitBeats} from './beats.js';
import {researchFacts, type Fact} from './facts.js';
import {closeLoop, concreteGaps, deviceById, pickDevice, recentDevices, dropFlat, extraNumbers, fillConcrete, improveStory, judgeStory, lastHookPick, namesPerson, pickTitle} from './story.js';
import {truthJudge} from './truthJudge.js';
import {oneSentence} from './meaning.js';
import {criticNotes, criticPass, ensurePayoff} from './critic.js';
import {editPass, fixEpisode} from './editor.js';
import {isHu} from './lang.js';
import {numeralize, sourceFlags} from './lint.js';
import {draftByOutline, lastAllowed} from './outline.js';
import {draftShape} from './shape.js';
import {autoStyle} from './style.js';
import {VIDEO_FORMATS, type StyleProfile} from '../schema.js';
import {mergeFragments, truthGates} from './truth.js';
import {rewriteWeak, scoreScript, SCORE_REWRITE_BELOW} from './score.js';
import {storyboard} from './storyboard.js';
import {estSec, fitDuration, SCENE_PAD, spreadVisuals} from '../director/shortsPro.js';
import {addScenes, fixCta, topicFitsChannel, tightenLong, expandThin, punchUpHook, draftEpisode, loadVoice, buildSystem, buildUser, writeDraft, MODEL} from './draft.js';

const root = path.resolve(new URL('../../', import.meta.url).pathname);
const {values, positionals} = parseArgs({
  allowPositionals: true,
  options: {id: {type: 'string'}, angle: {type: 'string'}, dry: {type: 'boolean'}, channel: {type: 'string'}, 'no-punchup': {type: 'boolean'}, 'no-expand': {type: 'boolean'}, 'no-edit': {type: 'boolean'}, legacy: {type: 'boolean'}, short: {type: 'boolean'}, device: {type: 'string'}, 'no-storyboard': {type: 'boolean'}, 'no-rewrite': {type: 'boolean'}, 'no-facts': {type: 'boolean'}, format: {type: 'string'}},
});
const topic = positionals.join(' ').trim();
const id = values.id;

function die(msg: string): never { console.error(msg); process.exit(1); }

if (!topic || !id) die('Usage: npm run draft -- "<topic>" --id <episode-id> [--channel <id>] [--angle "<text>"] [--dry]');
if (!/^[a-z0-9-]+$/.test(id)) die('Episode id must match [a-z0-9-]+');

const channelId = values.channel ?? DEFAULT_CHANNEL_ID;
let ctx: string, lang = 'en', chanName = '', fits = true, chanStyle: StyleProfile | undefined;
try { const chan = loadChannel(channelId); ctx = channelContext(chan); lang = chan.language; chanName = chan.name; fits = topicFitsChannel(topic, chan); chanStyle = chan.style; } catch (e) { die((e as Error).message); }
let voice = loadVoice(path.join(root, 'docs/VOICE.md'));
// zz-quiz 12-02: a whale topic on the Money Myths channel wrote "it's not about you buying a bigger wallet": off-niche topics keep the
// channel's tone and language but lose its finance niche (voice guide line 1, niche/audience/description/banned lines)
if (!fits) {
  voice = voice.replace(/about personal finance myths/i, 'about surprising everyday topics');
  ctx = ctx!.split('\n').filter(l => !/^(Niche|Audience|Description|Banned topics):/.test(l)).join('\n');
}
if (values.dry) {
  console.log(buildSystem(voice, ctx, lang) + '\n\n---\n' + buildUser(topic, id, values.angle));
  process.exit(0);
}
const dir = path.join(root, 'episodes', id);
if (fs.existsSync(path.join(dir, 'episode.json'))) die(`Episode ${id} already exists; refusing to overwrite.`);

const client = await requireClient(die);
if (/^hu/i.test(lang) && !/gemma3|14b|27b|32b|70b/i.test(process.env.DRAFT_MODEL ?? process.env.OLLAMA_MODEL ?? '')) console.log('DRAFT_WARN Hungarian from small local models (7B and below) is often ungrammatical. For real use set OLLAMA_MODEL to gemma3:12b or larger (ollama pull gemma3:12b), or a hosted model.');
try {
  const model = process.env.DRAFT_MODEL ?? MODEL, log = (m: string) => console.log(`DRAFT_NOTE ${m}`);
  // the Studio appends an idea's "Fact: ..." lines: the ideas model wrote them ("bacteria in up to 50% of healthy individuals [National Institutes of Health]"), nobody fetched them, so they never seed or source a script
  const userAngle = (values.angle ?? '').split('\n').filter(l => !/^\s*Fact:/i.test(l)).join('\n').trim();
  const legacy = () => draftEpisode({client, topic, id, angle: userAngle || undefined, voice, channel: channelId, channelContext: ctx, lang, model});
  // outline first, then one call per section (progress lines feed the Studio); the one-shot storyboard prompt is the fallback
  // free fact research (Wikipedia) first: the outline and the story rewrites may use these sourced numbers
  // the device is picked first: a measured shape (fix chain, myth-bust, story) explains a mechanism, so its facts may be sentences without a figure
  const device = values.legacy || values.device?.startsWith('none') ? values.device : pickDevice(topic, recentDevices(path.join(root, 'episodes')), values.device).id;
  const shaped = !!deviceById(device)?.hook; // shapes write their own ending and are not rewritten toward numbers and first-name people (score/concrete passes)
  const facts: Fact[] = !values.legacy && !values['no-facts'] ? await researchFacts(client, topic, {model: STAGE_MODELS.facts, log, mechanism: shaped}) : [];
  const angle = [userAngle, facts.length ?`Sourced facts (use their exact numbers where they fit the topic's point; never bend the story to fit one in, and never mix their units with the viewer's own numbers):${facts.map(f => f.text).join(' ')}` : '', values.short && (userAngle || facts.length) ? 'Numbers: use ONLY the numbers in this material (and simple arithmetic on them); invent no other number, count, share or statistic.' : ''].filter(Boolean).join('\n') || undefined;
  const byOutline = () => draftByOutline({client, topic, id, angle, voice, channel: channelId, channelContext: ctx, lang, model, log, short: values.short, device, epsRoot: path.join(root, 'episodes'), progress: (d, n, label) => console.log(`DRAFT_PROGRESS ${d}/${n} ${label}`)}).catch(e => { log(`outline draft failed (${(e as Error).message.replace(/\s*\n- /g, ' | ').slice(0, 300)}); using the one-shot prompt`); return legacy(); });
  // a measured shape is one chain: written whole in one call (shape.ts); the outline path is its fallback
  let shapeAllowed: number[] | undefined;
  const shapeDev = values.short && shaped ? deviceById(device) : undefined;
  if (shapeDev) log(`story device: ${shapeDev.name} (one-call shape draft)`);
  const ep0 = values.legacy && !values.short ? await legacy() : shapeDev
    ? await draftShape({client, device: shapeDev, topic, id, angle, voice, channel: channelId, channelContext: ctx, lang, model, sources: [...new Set(facts.map(f => f.source))], log}).then(r => { shapeAllowed = r.allowed; return r.ep; }).catch(e => { log(`${(e as Error).message.slice(0, 200)}; using the outline`); return byOutline(); })
    : await byOutline();
  const allowedNums = () => shapeAllowed ?? lastAllowed;
  log(`first draft: ${ep0.scenes.length} beats, ${ep0.scenes.reduce((n, s) => n + s.narration.split(/\s+/).length, 0)} words`);
  // the one-shot fallback knows nothing about Shorts: a --short draft is a 9:16 full-bleed episode whichever path wrote it (ep014 came out 16:9)
  if (values.short) Object.assign(ep0, {format: 'short', look: 'fullbleed'});
  // the opening part call sometimes rewrites beat 1; the judged hook is the one that ships
  if (lastHookPick && ep0.scenes[0] && ep0.scenes[0].narration.trim() !== lastHookPick.hook) { log(`beat 1 reset to the judged hook (was: ${ep0.scenes[0].narration})`); const old = ep0.scenes[0].narration; ep0.scenes[0] = {...ep0.scenes[0], narration: lastHookPick.hook};
    // the replaced line was often the story's only person ("Alex visits a casino...": sd-roulette judged person 0/20): it stays as beat 2
    if (namesPerson(old) && !ep0.scenes.slice(1).some(s => namesPerson(s.narration))) ep0.scenes.splice(1, 0, {type: 'talk', emotion: 'neutral', emphasis: [], narration: old} as (typeof ep0.scenes)[number]); }
  // long-form target ~950 words (6-7 min at 140-160 wpm); zzb-long1 stopped at 567 because both passes quit at 560-600
  const ep1 = (values['no-expand'] || values.short) ? ep0 : await expandThin(client, ep0, {model: process.env.DRAFT_MODEL ?? MODEL, lang, targetWords: 950, log: m => console.log(`DRAFT_NOTE ${m}`)});
  const ep1b = (values['no-expand'] || values.short) ? ep1 : await addScenes(client, ep1, {model: process.env.DRAFT_MODEL ?? MODEL, lang, minWords: 950, max: 16, spread: true, log: m => console.log(`DRAFT_NOTE ${m}`)});
  const storyOn = !values.legacy && !values.device?.startsWith('none');
  // the story engine already picked a judged hook, so the old punch-up is skipped
  const ep2 = values['no-punchup'] || storyOn ? ep1b : await punchUpHook(client, ep1b, process.env.DRAFT_MODEL ?? MODEL, lang);
  const ep3 = await criticPass(client, ep2, {model: process.env.DRAFT_MODEL ?? MODEL, log: m => console.log(`DRAFT_NOTE ${m}`)});
  // editor pass: grammar/word-form repair with the local model (on by default for Hungarian, DRAFT_EDIT=1 for other languages), then deterministic fixers
  let ep4 = ep3;
  if (!values['no-edit'] && (isHu(lang) || process.env.DRAFT_EDIT === '1')) {
    const r = await editPass(client, ep3, {model: process.env.DRAFT_MODEL ?? MODEL, lang, log: m => console.log(`DRAFT_NOTE ${m}`)});
    ep4 = r.ep; console.log(`DRAFT_NOTE editor pass: ${r.changed}/${r.tried} scenes rewritten`);
  }
  const fixed = fixEpisode(ep4, lang);
  // the last line loops back to the hook; the stock closer is only the fallback
  const closer = storyOn && !shaped ? await closeLoop({client, hook: fixed.scenes[0]?.narration ?? '', topic, lang, model, log}) : null;
  const closed = shaped ? fixed : closer ? {...fixed, scenes: [...fixed.scenes, {type: 'talk', emotion: 'neutral', emphasis: [], narration: closer}] as typeof fixed.scenes} : ensurePayoff(fixed, lang);
  // Shorts come back from the part calls at 25-35 s; below 40 s estimated, add plain beats (no new numbers) before recap + CTA up to ~48 s
  const secs = (e: typeof closed) => e.scenes.reduce((a, s) => a + estSec(s) + SCENE_PAD, 0);
  const padded = values.short && !shaped && secs(closed) < 40 ? await addScenes(client, closed, {model, lang, log, minWords: closed.scenes.reduce((n, s) => n + s.narration.split(/\s+/).length, 0) + Math.round((46 - secs(closed)) * 3), max: 3, before: 2}) : closed;
  if (padded !== closed) log(`short length: est ${secs(closed).toFixed(1)} s -> ${secs(padded).toFixed(1)} s`);
  const split = splitBeats(padded, values.short ? {max: 11, clauses: true} : {max: 16, clauses: true}); // beats last: the fixers above merge short talk runs; caps keep a Short beat under 5 s (12 words at 168 wpm + padding was 5.02 s)
  // a data or talk beat over ~5 s ("3000 mAh ... 600 mAh at zero degrees" read 7.4 s) becomes two sentences, then splits again
  const tight = values.short ? splitBeats(await tightenLong(client, split, {model, est: estSec, maxSec: 4.4, log}), {max: 11, clauses: true}) : split;
  const spread = values.short ? spreadVisuals(tight) : {ep: tight, fixed: 0};
  const fit = values.short ? fitDuration(spread.ep) : {ep: spread.ep, dropped: 0};
  let ep = fit.ep;
  for (let round = 0; round < 2 && !values['no-rewrite'] && !shaped && scoreScript(ep).total < SCORE_REWRITE_BELOW; round++) { const next = await rewriteWeak(client, ep, {model, lang, log}); if (next === ep) break; ep = next; } // up to 2 rounds while under 75
  if (storyOn && !values['no-rewrite'] && !shaped && concreteGaps(ep.scenes.map(s => s.narration)).length) ep = await fillConcrete(client, ep, {model, log, maxWords: values.short ? 12 : 20});
  if (values.short && !shaped && concreteGaps(ep.scenes.map(s => s.narration)).length) { const d = dropFlat(ep, estSec); if (d.dropped) { log(`concrete: ${d.dropped} flat beats dropped`); ep = d.ep; } }
  ep = fixCta(ep, chanName, fits); // never "Follow Money Myths" on a battery video
  // title and the first story verdict do not depend on each other: run them together
  const [titled, story0] = storyOn ? await Promise.all([pickTitle(client, ep, {model, log}), judgeStory(client, ep)]) : [{title: ep.title, score: 0}, {score: 0}];
  ep = {...ep, title: titled.title};
  // the judge quotes its weakest line: rewrite that line by its note, re-judge, keep only a gain (2 rounds)
  const improved = storyOn && !values['no-rewrite'] && !shaped ? await improveStory(client, ep, story0, {model, log, maxWords: values.short ? 14 : 28, facts: [...facts.flatMap(f => f.numbers), ...lastAllowed.filter(n => Number.isInteger(n) || n < 100).slice(0, 40)], factLines: facts.map(f => f.text), ...(values.short ? {est: estSec, maxSec: 6.5} : {})}) : {ep, score: story0.score, history: [story0.score]};
  ep = improved.ep;
  const story = {...story0, score: improved.score, history: improved.history};
  // story rewrites may run long; Shorts re-tighten and re-split before the storyboard sees the final text
  if (values.short && improved.history.length > 1) ep = splitBeats(await tightenLong(client, ep, {model, est: estSec, maxSec: 4.4, log}), {max: 11, clauses: true});
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
  ep = {...ep, scenes: ep.scenes.map(s => ({...s, narration: numeralize(s.narration)})).filter((s, i, a) => i === 0 || norm(s.narration) !== norm(a[i - 1].narration)) as typeof ep.scenes}; // a line said twice in a row (sd-banana hook twice) goes // story/tighten rewrites run after autoFix and can spell amounts out again (ep011-v3 "one thousand eight hundred twenty five dollars")
  if (values.short) { const m = mergeFragments(ep, estSec); if (m.merged) { log(`fragments: ${m.merged} continuation beats joined`); ep = m.ep; } } // before the gates: "365 times 25." + "Equals 9125 days." is checkable only as one line
  // truth judge (replaces the old 20b stray-line drop): every line must be backed by facts.json, the user's own angle or common knowledge;
  // unsupported lines are rewritten from the facts or dropped, whatever the length (wr-lightning3: "costs thousands in damage", "500 other buildings", a real-sounding Anna)
  if (storyOn) for (let round = 0; round < 2; round++) {
    // the user's own topic is material like the angle (zz-quiz: "the blue whale tongue weighs as much as an elephant" was dropped as unsupported)
    const r = await truthJudge(client, ep, [...facts.map(f => f.text), `The video's owner states this as a fact (it counts as sourced): ${topic.replace(/^\s*(quiz|guess)\s*:\s*/i, '')}`, ...(userAngle ? [userAngle] : [])], [...facts.flatMap(f => f.numbers), ...extraNumbers(userAngle)], {topic, model, log});
    ep = r.ep;
    if (!r.kept.length) break; // an unsupported hook/closer gets one more rewrite round
    if (round) for (const k of r.kept) console.log(`DRAFT_WARN unsupported line kept (hook/closer): ${k}`);
  }
  const gated = truthGates(ep, [...facts.flatMap(f => f.numbers), ...allowedNums()], [...facts.flatMap(f => f.numbers), ...extraNumbers(userAngle)]); // deterministic: wrong/unsaid arithmetic, dangling She/He, unsourced "N times as fast" (sc-moon2)
  if (gated.dropped.length) { log(`truth gates: ${gated.dropped.length} beats dropped (${gated.dropped.join('; ').slice(0, 300)})`); ep = gated.ep; }
  // zz-quiz 12-02: the outline copied a template slot verbatim ("It is the <answer>."): a placeholder line is never spoken
  { const kept = ep.scenes.filter((s, i) => i === 0 || !/<[^<>]{2,40}>/.test(s.narration)); if (kept.length < ep.scenes.length) { log(`placeholders: ${ep.scenes.length - kept.length} template lines dropped`); ep = {...ep, scenes: kept}; } }
  if (values.short) ep = splitBeats(ep, {max: 11, clauses: true, est: estSec, maxSec: 4.4}); // last word: a beat over 4.4 s spoken splits at a sentence end even under 11 words (sc-honey compare beat read 5.0 s, QA max 5 s)
  if (!values['no-storyboard']) ep = await storyboard(client, ep, {model, log: m => console.log(`DRAFT_NOTE ${m}`)});
  if (storyOn) log(`story judge ${story.score}/100${story.score < 75 && story.fix ? ` (fix: ${story.fix})` : ''}`);
  const sc = scoreScript(ep);
  console.log(`DRAFT_NOTE script score ${sc.total}/100 (${sc.items.map(i => `${i.name} ${i.got}/${i.max}`).join(', ')})`);
  if (fit.dropped) console.log(`DRAFT_NOTE ${fit.dropped} beats dropped to fit a 50 s (est.) Short`);
  if (spread.fixed) console.log(`DRAFT_NOTE ${spread.fixed} repeated visual kinds changed`);
  for (const n of criticNotes(ep)) console.log(`DRAFT_WARN ${n}`);
  if (ep2 !== ep1b) console.log(`DRAFT_NOTE hook sharpened: ${ep.scenes[0].narration}`);
  const flags = sourceFlags(ep);
  // style profile: --format, then the channel default (channel.json "style"), then shape -> format defaults (style.ts)
  const fmt = VIDEO_FORMATS.find(f => f === values.format);
  // this drafter writes stock/footage Shorts: a fix_chain shape's 3D default sent "Why the Eiffel Tower grows in summer" (picked as a stock
  // Short) to Blender with no lines.json (real e2e 12-02); only an explicit --format or the channel's own format overrides footage
  const style = values.short ? autoStyle(ep.device ?? device, fmt ? {format: fmt} : undefined, chanStyle, {format: 'footage'}) : undefined;
  if (style) log(`style: ${style.format}, ${style.wpm} wpm, ${style.captions} captions, cut ${style.cutSec || 'continuous'}`);
  const file = writeDraft(path.join(root, 'episodes'), {...ep, ...(style ? {style} : {}), sources: flags.vetted, ...(lastHookPick?.overlay ? {hookOverlay: lastHookPick.overlay} : {})}); // 5-7 word on-screen line for muted viewers (renderer: beat 1)
  fs.writeFileSync(path.join(path.dirname(file), 'facts.json'), JSON.stringify({topic, ...(userAngle ? {angle: userAngle} : {}), facts}, null, 2)); // also with no facts: the truth measure needs the topic
  fs.writeFileSync(path.join(path.dirname(file), 'script-score.json'), JSON.stringify({...sc, hook: lastHookPick, story, title: titled, concreteGaps: concreteGaps(ep.scenes.map(s => s.narration))}, null, 2));
  if (Object.keys(flags.notes).length) fs.writeFileSync(path.join(path.dirname(file), 'notes.json'), JSON.stringify({notes: flags.notes}, null, 2));
  for (const n of Object.values(flags.notes).flat()) console.log(`DRAFT_WARN ${n}`);
  // pre-render gate (meaning first): the takeaway must fit one sentence that answers the hook; sentence.json is read again by QA and the render gate
  try {
    const v = await oneSentence(client, ep.scenes.map(s => s.narration), {model: STAGE_MODELS.judge});
    fs.writeFileSync(path.join(path.dirname(file), 'sentence.json'), JSON.stringify({...v, at: new Date().toISOString()}, null, 2));
    console.log(v.ok ? `DRAFT_NOTE one sentence: ${v.summary}` : `DRAFT_WARN REWRITE SCRIPT (one-sentence check): ${v.why}`);
  } catch (e) { log(`one-sentence check skipped (${(e as Error).message.slice(0, 120)})`); }
  console.log(`DRAFT_OK ${file}`);
} catch (e) {
  die(`Draft failed: ${(e as Error).message}`);
}
