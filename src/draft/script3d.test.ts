import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adversary, claimErrors, expand, expandPlan, fillerHits, localErrors, mergeInserts, moreFacts, names, parseAdversary, parseJudge, parseLines, quoteErrors, toFiles, type Draft3d, type Line3d} from './script3d.js';
import {sourceSentence, type Fact} from './facts.js';

const facts: Fact[] = [{text: 'The Comet was tested over 16,000 pressurisation cycles.', numbers: [16000], source: 'https://en.wikipedia.org/wiki/De_Havilland_Comet', title: 'De Havilland Comet'}];
const say = (s: string, fact = '-', quote = '-'): Line3d => ({say: s, see: 'panel flexes in and out, a crack grows', fact, quote});

const WIKI = `== Wheel geometry and flange ==\nThe running surface ("tread" or "rim") of most train wheels is conical, which serves as the primary means of keeping the train aligned centrally on the track while in motion. On curves, the wheelset becomes "self-steering" because of this coning: when one wheel is pushed closer to the adjacent (outer) rail, it presents a bigger circumference to the rail than when centred on the track. It weighs 1.5 tonnes.`;
const pages = [{title: 'Train wheel', url: 'https://en.wikipedia.org/wiki/Train_wheel', text: WIKI}];

test('quoteErrors: a quote must be in the article word for word and about the line', () => {
  const lines = [say('Why are train wheels cones?'), say('The tread of a train wheel is conical.', 'F1', 'The running surface ("tread" or "rim") of most train wheels is conical'),
    say('Pushed over, the wheel rolls on a bigger circle.', 'F1', 'it presents a BIGGER circumference to the rail'), say('That is why.')];
  assert.deepEqual(quoteErrors(lines, pages), []);
  assert.deepEqual(quoteErrors(lines, []), [], 'no article fetched: nothing to match');
  const bad = quoteErrors([lines[0], say('The cone grows outward.', 'F1', 'the tread radius increases outward from the flange'), say('Wheels weigh tons.', 'F1', 'keeping the train aligned centrally on the track'), say('Fine.', 'F1', 'conical'), ...Array.from({length: 5}, () => say('Now picture it.')), lines[3]], pages).join('\n');
  assert.match(bad, /line 2: quote .* is not in the source text/);
  assert.match(bad, /line 3: its quote is about something else/);
  assert.match(bad, /line 4: quote "conical" is too short/);
  assert.match(bad, /line 9 has no quote/, 'the 5th unquoted staging line is one too many');
  assert.match(quoteErrors([lines[0], say('On curves, the wheelset becomes self-steering because of this coning.', 'F1', 'On curves, the wheelset becomes "self-steering" because of this coning'), lines[3]], pages).join(), /reads the article aloud/);
});

test('quoteErrors: an unquoted line that explains or compares is an invented claim, a describing one is fine', () => {
  const e = quoteErrors([say('Why cones?'), say('The wheel rolls along the rail.'), say('The shaking builds up because it matches the rhythm.'), say('Steel wheels were invented by miners.'), say('Done.')], pages).join('\n');
  assert.doesNotMatch(e, /line 2/);
  assert.match(e, /line 3 makes a claim \("because"\)/);
  assert.match(e, /line 4 makes a claim \("invented"\)/);
});

// regression: gpt-oss-120b wrote this twice (s3-trainwheel before c97cb03), its judge passed it, and every free model asked blind got the
// direction wrong 3 times in 4; the source never states which way the cone grows, so the direction check must flag line 6, not line 7
test('the reversed train-wheel cone line is caught: its direction is not in its quote', () => {
  const conical = 'The running surface ("tread" or "rim") of most train wheels is conical';
  const script = [say('Why do train wheels look like tiny cones?'), say('If they were flat, both wheels would roll the same.'), say('The wheels are locked on one axle, so they spin together.'),
    say("That's why the tread is made conical, increasing radius outward.", 'F1', conical),
    say('When the set shifts toward the outer rail, that wheel gets a bigger circumference.', 'F1', 'when one wheel is pushed closer to the adjacent (outer) rail, it presents a bigger circumference'),
    say("That's why train wheels are conical.")];
  const e = quoteErrors(script, pages);
  assert.equal(e.length, 1, e.join('\n'));
  assert.match(e[0], /^line 4 claims bigger, outward but its quote does not state that/);
  // dodging the quote does not help: a direction with quote "-" is flagged too
  assert.match(quoteErrors(script.map((l, i) => i === 3 ? {...l, fact: '-', quote: '-'} : l), pages).join(), /line 4 claims a direction or size \(bigger, outward\) with no quote/);
});

// regression: s3-damper v2's hook (gpt-oss-120b punch step) gave the Hancock Tower a swinging ball; the ball is Taipei 101's
const TMD = `Tuned mass dampers stabilize against violent motion caused by harmonic vibration. John Hancock Tower in Boston (1976) – the first building to use a tuned mass damper, which was added after the building was completed. Taipei 101 hangs a giant steel ball, a pendulum that swings against the sway of the tower.`;
const tmdPages = [{title: 'Tuned mass damper', url: 'https://en.wikipedia.org/wiki/Tuned_mass_damper', text: TMD}];
test('claimErrors: a named building in the hook must come with what the source says about it', () => {
  assert.deepEqual(names("Why does Boston's Hancock Tower have a giant swinging ball?"), ['Boston', 'Hancock Tower']);
  assert.deepEqual(names('Round the corners off. In 1954, a Comet jetliner broke apart.'), ['Comet']);
  const hook = (s: string) => [say(s), say('That is why.')];
  const e = claimErrors(hook("Why does Boston's Hancock Tower have a giant swinging ball?"), tmdPages);
  assert.equal(e.length, 2, e.join('\n'));
  assert.match(e.join('\n'), /line 1 says something about "Hancock Tower" \(giant, swing, ball\)/);
  assert.deepEqual(claimErrors(hook('Why does Taipei 101 hide a giant swinging ball?'), tmdPages), []);
  assert.deepEqual(claimErrors(hook("Why did Boston's Hancock Tower get a damper?"), tmdPages), []);
  assert.deepEqual(claimErrors(hook('Why do tall towers hide a giant swinging ball?'), tmdPages), [], 'generic hook: nothing to check');
  assert.match(claimErrors(hook('Why did the Empire State Building sway?'), tmdPages).join(), /names "Empire State Building", which no source sentence mentions/);
  assert.deepEqual(claimErrors([say('Why?'), say("Hancock Tower got a ball.", 'F1', 'John Hancock Tower in Boston (1976)'), say('Done.')], tmdPages), [], 'quoted lines are left to quoteErrors');
  // s3-trainwheel-v3 punch hook: Eschede was a cracked wheel tyre, not coning; the article sentence shares only crash + wheel
  const eschede = [{title: 'Train wheel', url: 'u', text: 'Failure of this type of wheel was one of the causes leading to the Eschede high-speed train crash.'}];
  assert.match(claimErrors(hook('The Eschede crash started with this wheel shape. Why is it conical?'), eschede).join(), /says something about "Eschede"/);
  assert.deepEqual(claimErrors(hook('Why did a wheel failure cause the Eschede crash?'), eschede), []);
});

test('expandPlan spreads the missing lines over the middle; mergeInserts keeps every old line in order', () => {
  const short = [say('Why do airplane windows have round corners?'), ...Array.from({length: 7}, (_, i) => say(`Step ${i} happens to the skin here.`)), say('That is why.')];
  const p = expandPlan(short, [...facts, facts[0]])!;
  assert.equal(p.need, 4, '59 words: ceil((94-59)/9) = 4 lines');
  assert.ok(p.after.every(a => a >= 1 && a < short.length), p.after.join());
  assert.equal(expandPlan(ok, facts), null, 'in range: nothing to do');
  const m = mergeInserts(short, [{after: 2, line: say('NEW A happens.')}, {after: 2, line: say('NEW B happens.')}]);
  assert.deepEqual(m.map(l => l.say).slice(1, 5), ['Step 0 happens to the skin here.', 'NEW A happens.', 'NEW B happens.', 'Step 1 happens to the skin here.']);
  assert.equal(m.length, short.length + 2);
});

test('expand inserts quoted lines at the planned slots and drops a line whose quote is not in the article', async () => {
  const f: Fact[] = [{text: WIKI.split('\n')[1].slice(0, 100), quote: 'The running surface ("tread" or "rim") of most train wheels is conical', numbers: [], source: 'u', title: 't'}];
  const short = [say('Why are train wheels cones?'), ...Array.from({length: 8}, (_, i) => say(`Step ${i} of the wheel story goes on here.`)), say('That is why.')];
  const reply = {lines: [{slot: 1, say: 'Zoom in: the tread on train wheels is conical.', see: 'camera slides along the wheel, its tread tapers like a cone', fact: 'F1', quote: 'most train wheels is conical'},
    {slot: 2, say: 'It is made of cheese, of course.', see: 'the wheel turns yellow and soft like cheese', fact: 'F1', quote: 'train wheels are made of cheese'}]};
  const client = {messages: {create: async () => ({content: [{type: 'text', text: JSON.stringify(reply)}]})}};
  const out = await expand(client, 'm', short, f, pages, {tries: 1});
  assert.equal(out.length, short.length + 1);
  assert.ok(out.some(l => l.say.startsWith('Zoom in')) && !out.some(l => /cheese/.test(l.say)));
  assert.deepEqual(out.filter(l => short.includes(l)), short, 'old lines unchanged, same order');
});

test('moreFacts adds on-topic article sentences verbatim, skips ones already a fact', () => {
  const f: Fact[] = [{text: 'x', quote: 'Tuned mass dampers stabilize against violent motion caused by harmonic vibration.', numbers: [], source: 'u', title: 't'}];
  const out = moreFacts(f, tmdPages, 'why do towers have a tuned mass damper pendulum');
  assert.equal(out.length, 3);
  assert.equal(out[1].quote, out[1].text);
  assert.ok(out.slice(1).every(x => TMD.includes(x.quote!)));
  assert.equal(moreFacts(f, tmdPages, 'tuned mass damper tower', 1).length, 1, 'max respected');
});

test('sourceSentence picks the verbatim article sentence behind a paraphrase, decimals intact', () => {
  assert.match(sourceSentence('Most train wheel treads are conical to keep the train centred.', WIKI), /^The running surface/);
  assert.equal(sourceSentence('The wheel weighs 1.5 tonnes.', WIKI), 'It weighs 1.5 tonnes.');
});

test('fillerHits flags textbook register; localErrors caps the hook at hookMaxWords (9, the script gate)', () => {
  assert.deepEqual(fillerHits('This ensures the wheels simultaneously reduce wear.'), ['ensures', 'simultaneously', 'reduce wear']);
  assert.deepEqual(fillerHits('The outer wheel has to slip.'), []);
  assert.match(localErrors([say('Why on earth do all of these big heavy train wheels look like cones?'), ...ok.slice(1)], facts).join(), /hook\) has 14 words/);
  assert.match(localErrors([say('Why do all the big train wheels look like cones?'), ...ok.slice(1)], facts).join(), /hook\) has 10 words; max 9/);
});

test('parseAdversary needs wrong:true and a concrete reason', () => {
  assert.deepEqual(parseAdversary({lines: [{n: 1, wrong: false}, {n: 6, wrong: true, why: 'the cone is widest at the flange, not outward', fix: 'widest next to the flange'}, {n: 7, wrong: true, why: 'no'}, {n: 40, wrong: true, why: 'out of range line'}]}, 11),
    [{n: 6, why: 'physics check: the cone is widest at the flange, not outward (fix: widest next to the flange)'}]);
});

test('adversary sends the lines with see and quote to the given model', async () => {
  let seen: any;
  const client = {messages: {create: async (a: any) => { seen = a; return {content: [{type: 'text', text: '{"lines": [{"n": 2, "wrong": true, "why": "radius grows toward the flange, not outward"}]}'}]}; }}};
  const r = await adversary(client, 'qwen/x', [say('Why cones?'), say('The tread grows outward.', 'F1', 'tread is conical')]);
  assert.equal(seen.model, 'qwen/x');
  assert.match(seen.messages[0].content, /2\. \[F1\] The tread grows outward\.\n {3}see: .*\n {3}quote: "tread is conical"/);
  assert.equal(r[0].n, 2);
});
const ok = [say('Why do airplane windows have round corners?'), ...Array.from({length: 9}, (_, i) => say(`Step number line here ${'abcdefghi'[i]} happens and then it goes on.`)), say('It survived 16,000 cycles in the tank.', 'F1')];

test('parseLines strips a "see:" prefix and defaults the fact', () => {
  assert.deepEqual(parseLines({lines: [{say: ' Hi  there ', see: 'see: see: a crack', fact: ''}, {say: ''}]}), [{say: 'Hi there', see: 'a crack', fact: '-', quote: '-'}]);
});

test('localErrors: clean script passes; numbers must be in the cited fact', () => {
  assert.deepEqual(localErrors(ok, facts), []);
  const bad = [...ok.slice(0, -1), say('It survived 20,000 cycles in the tank.', 'F1'), say('More.', 'F9')];
  const e = localErrors(bad, facts).join('\n');
  assert.match(e, /20000, not in its cited fact/);
  assert.match(e, /cites F9/);
  assert.match(localErrors([say('Not a question.'), ...ok.slice(1)], facts).join(), /line 1 must be the question/);
  assert.match(localErrors(ok.slice(0, 5), facts).join(), /5 lines/);
  assert.match(localErrors(ok.slice(0, 5), facts).join(), /words in total/);
  assert.match(localErrors([...ok.slice(0, -1), {...ok[1], see: 'a label appears showing 800 tons'}], facts).join(), /on-screen text/);
});

test('parseJudge keeps real line numbers with a false flag, one per line', () => {
  const r = parseJudge({lines: [{n: 1, true: true, follows: true, visible: true}, {n: 2, follows: false, why: 'jump'}, {n: 2, visible: false}, {n: 3, visible: false}, {n: 99, true: false}]}, 3);
  assert.deepEqual(r, [{n: 2, why: 'does not follow from the line before (jump)'}, {n: 3, why: '"see" is not a visible physical action'}]);
});

test('toFiles writes the bl-window format with sources from cited facts', () => {
  const d: Draft3d = {plan: {question: 'Q?', answer: 'A.', title: 'T'}, facts, steps: ['s'], punch: null, lines: ok, sentence: {ok: true, summary: '', hookQuestion: '', answersHook: true, oneTakeaway: true, why: '', hash: 'h'}, issues: [], rounds: 1};
  const {ep, lines} = toFiles('s3-x', d, 'm');
  assert.equal(ep.style?.format, '3d');
  assert.equal(ep.channel, 'how-it-works');
  assert.deepEqual(ep.sources, [facts[0].source]);
  assert.equal(ep.scenes.length, ok.length);
  assert.match(lines.lines.at(-1)!.source, /^https:\/\/en\.wikipedia\.org\/wiki\/De_Havilland_Comet \(/);
  assert.equal(lines.lines[0].source, '-');
  const withHooks = toFiles('s3-x', {...d, punch: {event: '', quote: '', hook: 'Why round?', hookSee: '', formula: '', hooks: ['Why round?', 'Not a question.', 'Why did 1954 change windows?']}}, 'm').lines.hooks;
  assert.deepEqual(withHooks, ok[0].say.endsWith('?') ? [ok[0].say, 'Why round?', 'Why did 1954 change windows?'] : ['Why round?', 'Why did 1954 change windows?']);
});

test('physicalChange: camera-only / static "see" fails, a visible object change passes; localErrors notes middle lines only', async () => {
  const {physicalChange, localErrors} = await import('./script3d.js');
  assert.equal(physicalChange('camera pushes in on a stack of coins'), false);
  assert.equal(physicalChange('a wand hovers above the coins'), false);
  assert.equal(physicalChange('camera orbits; a file scrapes silver off the rim and dust piles up'), true);
  const l = (see: string) => ({say: 'A short spoken line here.', see, fact: '-', quote: '-'});
  const lines = [l('establishing: the whole coin on a table, camera glides in'), l('camera pushes in on a stack of coins'), l('the coin cracks in half on the anvil'), l('camera pulls back to the whole table')];
  const notes = localErrors(lines, []).filter(e => /visibly change/.test(e));
  assert.deepEqual(notes.map(e => e.slice(0, 6)), ['line 2']);
  assert.equal(localErrors(lines, [], {action: false}).filter(e => /visibly change/.test(e)).length, 0);
});
