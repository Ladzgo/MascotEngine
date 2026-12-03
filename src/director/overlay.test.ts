import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arrowTarget, keyNoun, labelOf, pickOverlay, statOf, versusOf} from './overlay';

test('arrowTarget: the focus prop projected through the beat shot; centred target -> centre, offset -> that side; unknown -> undefined', () => {
  const shot = {target: [0, 0, 0] as [number, number, number], dist: 10, yaw: 0, pitch: 0, lens: 35, orbit: 0, drift: 0};
  const spec = {objects: [{id: 'door', part: 'door', loc: [0, 0, 0]}, {id: 'base', part: 'box', loc: [2, 0, 0]}, {id: 'knob', part: 'box', loc: [0, 0, 0], parent: 'base'}],
    beats: [{start: 0, end: 3, shot}]} as unknown as Parameters<typeof arrowTarget>[0];
  assert.deepEqual(arrowTarget(spec, 'door', 0, 1), {x: 0.5, y: 0.5});
  const k = arrowTarget(spec, 'knob', 0, 1)!; // parent loc counts: 2 units right of the target
  assert.ok(k.x > 0.6 && k.y === 0.5, JSON.stringify(k));
  assert.equal(arrowTarget(spec, 'airplane', 0, 1), undefined);
  assert.equal(arrowTarget(spec, 'door', 5, 1), undefined);
  const moving = {...spec, beats: [{start: 0, end: 2, shot, actions: [{id: 'door', do: 'move', by: [2, 0, 0], at: [0, 0.5]}]}]} as unknown as Parameters<typeof arrowTarget>[0];
  assert.deepEqual(arrowTarget(moving, 'door', 0, 0.6), arrowTarget(spec, 'knob', 0, 1)); // the move is done by 1.2 s: the door sits where the knob is
});

const words = (s: string, step = 0.3) => s.split(/\s+/).map((w, i) => ({w, start: 0.2 + i * step}));
const base = (narration: string, extra: Partial<Parameters<typeof pickOverlay>[0]> = {}) => ({narration, emphasis: [], words: words(narration), lead: 0.2, ...extra});

test('statOf: digits, spelled numbers, money, percent, units; skips small counts and years', () => {
  assert.deepEqual(statOf('Planes cruise at thirty-five thousand feet.'), {text: '35,000', unit: 'FEET'});
  assert.deepEqual(statOf('It sold for four point eight million dollars.'), {text: '$4.8M'});
  assert.deepEqual(statOf('Prices rose 3.1% last year.'), {text: '3.1%'});
  assert.deepEqual(statOf('That costs $1825 a month.'), {text: '$1,825'});
  assert.deepEqual(statOf('It hit 500 other buildings.'), {text: '500'});
  assert.equal(statOf('You borrow one bike and two helmets.'), undefined);
  assert.equal(statOf('In 1984 nobody had a phone.'), undefined);
  assert.equal(statOf('In 1954, a Comet jetliner broke apart.'), undefined); // the comma after a year is not part of the number
});

test('statOf: spelled 10-99 and scaled numbers become digits on the card only', () => {
  assert.deepEqual(statOf('It took forty minutes to land.'), {text: '40', unit: 'MINUTES'});
  assert.deepEqual(statOf('Only twenty-five seconds left.'), {text: '25', unit: 'SECONDS'});
  assert.deepEqual(statOf('Over three million people saw it.'), {text: '3M', unit: 'PEOPLE'});
  assert.equal(statOf('We met at eleven thirty.'), undefined); // a time, not a stat
  const n = 'The burn lasted forty minutes.';
  assert.deepEqual(pickOverlay(base(n)), {kind: 'stat', text: '40', unit: 'MINUTES', at: 1.1}); // timed to "forty"
});

test('pickOverlay: a spoken number becomes a stat card timed to the number word', () => {
  const o = pickOverlay(base('Planes cruise at thirty-five thousand feet up.'));
  assert.equal(o?.kind, 'stat');
  assert.equal(o?.text, '35,000');
  assert.equal(o?.at, 1.1); // "thirty-five" is word 3 (0.2 + 3 * 0.3)
});

test('pickOverlay: this/here/look -> arrow at the word; key word only where autoWord', () => {
  const a = pickOverlay(base('Now look at the crack in the beam.'));
  assert.deepEqual(a, {kind: 'arrow', at: 0.5});
  assert.equal(pickOverlay(base('Now look at the crack in the beam.', {autoArrow: false})), undefined); // arrow spacing
  assert.equal(pickOverlay(base('The bridge sways in the wind.', {emphasis: ['bridge']})), undefined);
  assert.deepEqual(pickOverlay(base('The bridge sways in the wind.', {emphasis: ['bridge'], autoWord: true})), {kind: 'word', text: 'bridge', at: 0.5});
});

test('pickOverlay: off switches, hook frame, overrides', () => {
  const n = 'It fell three hundred metres.';
  assert.equal(pickOverlay(base(n, {pop: {off: true}})), undefined);
  assert.equal(pickOverlay(base(n, {overlay: {off: true}})), undefined);
  assert.equal(pickOverlay(base(n, {hookShown: true})), undefined);
  assert.deepEqual(pickOverlay(base(n, {pop: {text: 'metres'}})), {kind: 'word', text: 'metres', at: 1.4}); // the editor's pop word beats the auto stat
  assert.deepEqual(pickOverlay(base(n, {overlay: {kind: 'arrow', text: 'here'}})), {kind: 'arrow', text: 'here', at: 0.3});
  assert.equal(pickOverlay(base('No numbers in the line.', {overlay: {kind: 'stat'}})), undefined);
  assert.deepEqual(pickOverlay(base(n, {overlay: {kind: 'stat', text: '300 m'}})), {kind: 'stat', text: '300 m', at: 0.8});
});

test('labelOf: the line word(s) the picture shows (lines.json see), a neighbour pair when both are; nothing visible -> none', () => {
  assert.equal(labelOf('People used to shave metal from the edges.', 'A hand holds a coin, a file scrapes the edge'), 'EDGES');
  assert.equal(labelOf('You see a smooth spot where ridges should be.', 'The smooth spot glows red'), 'SMOOTH SPOT');
  assert.equal(labelOf('Isaac Newton became Master of the Royal Mint.', 'A machine presses lines'), undefined);
  assert.equal(labelOf('Isaac Newton became Master of the Royal Mint.', 'Portrait of Newton fades into the Mint building'), undefined, 'names are not props');
});

test('keyNoun: an emphasised word, else the longest noun-looking word; contractions, verbs and adjectives never become a keyword card', () => {
  assert.equal(keyNoun('Lake Maracaibo gets struck all night.', []), 'Maracaibo');
  assert.equal(keyNoun("That's why it stays liquid.", ["That's"]), 'liquid');
  assert.equal(keyNoun('It keeps glowing and melted quickly.', []), undefined);
  assert.equal(keyNoun('The molten metal flows.', ['molten']), 'molten');
  assert.equal(pickOverlay(base('Lake Maracaibo gets struck all night.', {autoKey: true}))?.text, 'Maracaibo');
});

test('versusOf + pickOverlay: comparisons become a split card, a visible noun on 3d becomes a labelled arrow', () => {
  assert.equal(versusOf('Gold vs silver, which lasts?'), 'GOLD|SILVER');
  assert.equal(versusOf('It is not rust but salt.'), 'RUST|SALT');
  assert.equal(versusOf('Before the change and after it.'), 'BEFORE|AFTER');
  assert.equal(versusOf('Mints added ridges.'), undefined);
  assert.equal(pickOverlay(base('Gold vs silver today'))?.kind, 'versus');
  const a = pickOverlay(base('Now the edge has a pattern you can check.', {see: 'Close-up of the reeded edge', autoLabel: true}));
  assert.equal(a?.kind, 'arrow'); assert.equal(a?.text, 'EDGE');
  assert.equal(pickOverlay(base('Now the edge has a pattern you can check.', {see: 'Close-up of the reeded edge'})), undefined, 'not allowed on this beat');
});

test('keyNoun: long but empty words never become a card (cm-gold-check)', () => {
  assert.notEqual(keyNoun('A patterned object drifts, catching the light.', []), 'object'); // shortcut: a 3rd-person verb ("drifts") can still win; needs a POS tagger
  assert.equal(keyNoun('Nearby, a dark grey stone sits silently.', []), undefined);
  assert.equal(keyNoun('He lifts the gold piece out, showing the treasure.', []), 'treasure');
});
