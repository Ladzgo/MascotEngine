import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pickOverlay, statOf} from './overlay';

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
