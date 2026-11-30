import test from 'node:test';
import assert from 'node:assert/strict';
import {deckPptx} from './pptx.js';
import {Brief} from './deck.js';

test('deckPptx: every layout -> a valid pptx zip with one slide each, chart + notes included', async () => {
  const slides = [
    {layout: 'title', title: 'Sales 2025', subtitle: 'Q4'}, {layout: 'bullets', title: 'Wins', bullets: ['a', 'b'], notes: 'say hi'},
    {layout: 'stat', title: 'Growth', stat: {value: '37%', label: 'yoy'}}, {layout: 'chart', title: 'By region', chart: {type: 'bar', table: 't', x: 'r', y: 'v', agg: 'sum', data: {labels: ['N', 'S'], values: [3, 2]}}},
    {layout: 'compare', title: 'A vs B', left: {title: 'A', bullets: ['x']}, right: {title: 'B', bullets: ['y']}}, {layout: 'timeline', title: 'Plan', steps: [{label: 'Q1', text: 'a'}, {label: 'Q2', text: 'b'}]},
    {layout: 'quote', title: 'q', quote: {text: 'Ship it', by: 'Ops'}},
  ] as never[];
  const buf = await deckPptx({id: 'd', title: 'Sales', brief: Brief.parse({topic: 'sales', theme: 'paper'}), slides, createdAt: 0, updatedAt: 0});
  assert.equal(buf.subarray(0, 2).toString(), 'PK');
  const s = buf.toString('latin1');
  assert.ok(s.includes('ppt/slides/slide7.xml') && !s.includes('ppt/slides/slide8.xml'));
  assert.ok(s.includes('ppt/charts/chart'));
  assert.ok(s.includes('ppt/notesSlides/'));
});

test('deckPptx: brand kit colours override the theme', async () => {
  const buf = await deckPptx({id: 'd', title: 'B', brief: Brief.parse({topic: 'b'}), slides: [{layout: 'title', title: 'Hi'}] as never[], createdAt: 0, updatedAt: 0}, {colors: {bg: '#102030', ink: '#fafafa', accent: '#ff7700'}});
  const JSZip = (await import('jszip')).default, xml = await (await JSZip.loadAsync(buf)).file('ppt/slides/slide1.xml')!.async('string');
  assert.ok(xml.includes('102030') && xml.includes('FF7700'));
});
