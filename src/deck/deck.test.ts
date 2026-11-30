import test from 'node:test';
import assert from 'node:assert/strict';
import {computeChart, factsCheck, finishSlide, generateDeck, ingest, parseCsv, Brief} from './deck.js';

const csv = 'region,revenue,year\n"North, East",1200,2024\nSouth,800,2024\nNorth,300,2025\n';

test('parseCsv: quotes, commas inside quotes, ; separator', () => {
  const t = parseCsv(csv, 'sales');
  assert.deepEqual(t.columns, ['region', 'revenue', 'year']);
  assert.equal(t.rows[0][0], 'North, East');
  assert.equal(parseCsv('a;b\n1;2').rows[0][1], '2');
});

test('ingest: csv + json array -> tables, other -> text', () => {
  const s = ingest([{name: 'sales.csv', text: csv}, {name: 'p.json', text: '[{"k":"a","v":3},{"k":"b","v":5}]'}, {name: 'notes.md', text: 'Churn fell to 4.2%.'}]);
  assert.deepEqual(s.tables.map(t => t.name), ['sales', 'p']);
  assert.equal(s.texts[0].name, 'notes.md');
});

test('computeChart: group + sum sorted, count, errors name the missing column', () => {
  const src = ingest([{name: 'sales.csv', text: csv}]);
  assert.deepEqual(computeChart({type: 'bar', table: 'sales', x: 'region', y: 'revenue', agg: 'sum'}, src.tables), {labels: ['North, East', 'South', 'North'], values: [1200, 800, 300]});
  assert.deepEqual(computeChart({type: 'bar', table: 'sales', x: 'year', agg: 'count'}, src.tables), {labels: ['2024', '2025'], values: [2, 1]});
  assert.match(String(computeChart({type: 'bar', table: 'sales', x: 'city', y: 'revenue', agg: 'sum'}, src.tables)), /no column "city"/);
});

test('factsCheck: numbers from the data pass, invented ones are flagged; years/ordinals pass', () => {
  const src = ingest([{name: 'sales.csv', text: csv}, {name: 'n.md', text: 'Churn fell to 4.2%.'}]);
  assert.deepEqual(factsCheck({layout: 'stat', title: 'Churn hit 4.2% in 2025', stat: {value: '1,200', label: 'North, East'}}, src), []);
  assert.deepEqual(factsCheck({layout: 'bullets', title: 'Three wins', bullets: ['Revenue up 37%', '9,999 total']}, src), ['"37%" is not in your data', '"9,999" is not in your data']);
  assert.deepEqual(factsCheck({layout: 'bullets', title: 'Total 2,300', bullets: []}, src, [2300]), []); // a computed total counts
  assert.deepEqual(factsCheck({layout: 'bullets', title: 'Revenue 2,300 in H2 Marketing', bullets: []}, src), []); // column sum; "H2 M" is no number
});

test('generateDeck: retries an invalid answer, computes charts, marks problems', async () => {
  const src = ingest([{name: 'sales.csv', text: csv}]);
  let n = 0;
  const ask = async () => ++n === 1 ? 'nope' : JSON.stringify({title: 'Sales', slides: [{layout: 'title', title: 'Sales 2024'}, {layout: 'chart', title: 'North leads', chart: {table: 'sales', x: 'region', y: 'revenue'}}, {layout: 'stat', title: 'Up 99%', stat: {value: '99%'}}, {layout: 'weird', title: 'x'}]});
  const d = await generateDeck('d1', Brief.parse({topic: 'sales'}), src, ask);
  assert.equal(n, 2);
  assert.deepEqual(d.slides[1].chart?.data?.values, [1200, 800, 300]);
  assert.ok(d.slides[2].problems?.some(p => /99%/.test(p)));
  assert.equal(d.slides[3].layout, 'bullets'); // unknown layout falls back
  assert.ok(d.slides.every(s => s.id));
  assert.equal(finishSlide({layout: 'chart', title: 't', chart: {table: 'zzz', x: 'a', y: 'b'}}, src, 'x').problems?.length, 1);
});
