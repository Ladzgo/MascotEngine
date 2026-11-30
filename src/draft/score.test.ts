import test from 'node:test';
import assert from 'node:assert/strict';
import {SCORE_FAIL_BELOW, scoreScript} from './score.js';

const mk = (format: '3d' | 'commentary' | undefined, n: string[]) => ({style: format ? {format} : undefined, scenes: n.map(narration => ({type: 'talk', narration}))}) as unknown as Parameters<typeof scoreScript>[0];

// hand-written, shipped scripts (episodes/bl-window, episodes/cm-canallock): the footage rubric gave them 56 and 47
const WINDOW = ['Why does every airplane window have rounded corners?', 'On every flight, the cabin is pumped full of air like a balloon.', 'Then it lands and lets the air out. Thousands of times.', 'Now cut a square hole in that stretched metal skin.', 'The pulling force has to flow around the hole.', 'At each sharp corner, it piles up in one tiny spot.', 'Flight after flight, a crack creeps out from that corner.', 'In 1954, a Comet jetliner broke apart high in the sky.', 'The crack started at the corner of a small square window on its roof.', 'Round the corners off, and the force spreads along the curve.', 'No hot spot, so no crack.', "That's why your window has no corners."];
const CANAL = ['How do you lift a boat uphill using nothing but water?', 'First, the crew heaves the heavy gate open by hand.', 'The boat glides into a watertight stone chamber.', 'The gates swing shut behind it.', 'Now someone winds up a little paddle.', 'Water rushes in and fills the chamber.', 'The boat floats on that water, so it rises with it.', 'Inch by inch, it climbs the wet stone walls.', 'Once the levels match, the top gates open.', 'Then they push the heavy beam.', 'The whole lift takes 10 to 20 minutes.', 'Water flows down, so your boat goes up.'];
const JUMBLED = ['Engineering is a fascinating world of innovation.', 'In many situations, the solution depends on various important factors and considerations that experts discuss at length today.', 'Bananas are yellow.', 'Communication and collaboration are essential for success in every organization.', 'The economy has seen significant fluctuation and uncertainty.', 'Music brings people together across cultures.', 'Furthermore, sustainability remains a key consideration moving forward into the future of our society and planet.', 'Elephants never forget anything at all.', 'Ultimately, it is all about perspective and motivation.'];

test('3D/commentary script score: shipped hand-written scripts pass, a jumbled abstract one fails', () => {
  for (const [name, s, f] of [['bl-window', WINDOW, '3d'], ['cm-canallock', CANAL, 'commentary']] as const) {
    const r = scoreScript(mk(f, s));
    assert.ok(r.total >= SCORE_FAIL_BELOW, `${name}: ${r.total} ${JSON.stringify(r.items)}`);
    assert.ok(!r.items.some(i => /voice|variety/.test(i.name)), 'no "you"/scene-type quota');
  }
  const bad = scoreScript(mk('3d', JUMBLED));
  assert.ok(bad.total < SCORE_FAIL_BELOW, `jumbled: ${bad.total} ${JSON.stringify(bad.items)}`);
  assert.ok(scoreScript(mk('3d', WINDOW)).total > bad.total + 20);
});

test('footage scripts keep the old rubric', () => {
  assert.ok(scoreScript(mk(undefined, WINDOW)).items.some(i => i.name === 'voice'));
});
