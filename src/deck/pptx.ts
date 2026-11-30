// Deck -> .pptx (pptxgenjs, MIT). Same 9 layouts and 4 themes as the Studio view; charts are native PowerPoint charts (editable data).
import PptxGenJS from 'pptxgenjs';
import type {Deck, Slide} from './deck.js';

const THEMES = {
  vhs: {bg: '0B0B0D', ink: 'F6F5EE', ink2: 'B9B6AD', acc: '74FF52', rule: '2A2A2F', head: 'Georgia'},
  paper: {bg: 'F3EFE4', ink: '1B1A17', ink2: '5D5A52', acc: 'D2361F', rule: 'D6D0C0', head: 'Georgia'},
  bold: {bg: '14123A', ink: 'FFFFFF', ink2: 'B9B7E6', acc: 'FFD400', rule: '2D2A6B', head: 'Arial'},
  mono: {bg: 'FFFFFF', ink: '0D0D0D', ink2: '555555', acc: 'FF2D00', rule: 'E3E3E3', head: 'Arial'},
} as const;
type Th = {bg: string; ink: string; ink2: string; acc: string; rule: string; head: string};
export type BrandKit = {colors?: {bg: string; ink: string; accent: string}; logo?: string}; // logo: a PNG file path
const hex = (c: string) => c.replace('#', '').toUpperCase();
const mix = (a: string, b: string, t: number) => { const p = (c: string, i: number) => parseInt(hex(c).slice(i, i + 2), 16); return [0, 2, 4].map(i => Math.round(p(a, i) * t + p(b, i) * (1 - t)).toString(16).padStart(2, '0')).join('').toUpperCase(); };

const W = 13.333, X = 0.9, CW = W - 2 * X; // 16:9 inches, side margin, content width

function slideBody(p: PptxGenJS, s: Slide, t: Th, n: number, total: number, logo?: string) {
  const sl = p.addSlide();
  sl.background = {color: t.bg};
  const txt = (text: string, o: PptxGenJS.TextPropsOptions) => sl.addText(text, {fontFace: 'Arial', color: t.ink, margin: 0, valign: 'top', ...o});
  const head = (y = 0.9, size = 36) => s.title && txt(s.title, {x: X, y, w: CW, h: 1.3, fontSize: size, fontFace: t.head, bold: t.head === 'Arial', fit: 'shrink'});
  const list = (items: string[], x: number, y: number, w: number, h: number) => items.length && sl.addText(items.map(b => ({text: b, options: {bullet: {code: '25A0'}, breakLine: true}})), {x, y, w, h, fontSize: 20, color: t.ink, fontFace: 'Arial', valign: 'top', paraSpaceAfter: 10, fit: 'shrink'});
  switch (s.layout) {
    case 'title':
      txt(s.title, {x: X, y: 2.3, w: CW, h: 2, fontSize: 54, fontFace: t.head, bold: t.head === 'Arial', valign: 'bottom', fit: 'shrink'});
      if (s.subtitle) txt(s.subtitle, {x: X, y: 4.5, w: CW, h: 0.9, fontSize: 22, color: t.ink2});
      sl.addShape(p.ShapeType.rect, {x: X, y: 4.35, w: 1.2, h: 0.06, fill: {color: t.acc}, line: {color: t.acc}});
      break;
    case 'stat':
      head(0.8, 28);
      txt(s.stat?.value ?? '', {x: X, y: 2.1, w: CW, h: 2.6, fontSize: 120, color: t.acc, fontFace: t.head, bold: true, fit: 'shrink'});
      txt(s.stat?.label ?? '', {x: X, y: 4.9, w: CW, h: 1, fontSize: 24, color: t.ink2});
      break;
    case 'chart': {
      head(0.7, 30);
      const d = s.chart?.data;
      if (d?.labels.length) {
        const type = s.chart!.type === 'line' ? p.ChartType.line : s.chart!.type === 'donut' ? p.ChartType.doughnut : p.ChartType.bar;
        sl.addChart(type, [{name: s.chart!.y ?? s.chart!.x, labels: d.labels, values: d.values}], {x: X, y: 2, w: CW, h: 4.7, chartColors: [t.acc, t.ink2, t.rule], catAxisLabelColor: t.ink2, valAxisLabelColor: t.ink2, valGridLine: {color: t.rule, size: 0.5}, showLegend: s.chart!.type === 'donut', legendColor: t.ink, dataLabelColor: t.ink, showValue: d.labels.length <= 8, holeSize: 60});
      }
      break;
    }
    case 'compare':
      head();
      [s.left, s.right].forEach((side, i) => {
        if (!side) return;
        const x = X + i * (CW / 2 + 0.2), w = CW / 2 - 0.2;
        txt(side.title, {x, y: 2.4, w, h: 0.6, fontSize: 24, bold: true, color: i ? t.acc : t.ink});
        list(side.bullets, x, 3.1, w, 3.6);
      });
      break;
    case 'timeline':
      head();
      (s.steps ?? []).slice(0, 6).forEach((st, i, a) => {
        const w = CW / a.length, x = X + i * w;
        sl.addShape(p.ShapeType.ellipse, {x, y: 2.75, w: 0.22, h: 0.22, fill: {color: t.acc}, line: {color: t.acc}});
        txt(st.label, {x, y: 3.15, w: w - 0.2, h: 0.6, fontSize: 18, bold: true, color: t.acc});
        txt(st.text, {x, y: 3.8, w: w - 0.2, h: 2.6, fontSize: 15, color: t.ink2, fit: 'shrink'});
      });
      sl.addShape(p.ShapeType.line, {x: X, y: 2.86, w: CW, h: 0, line: {color: t.rule, width: 1.5}});
      break;
    case 'quote':
      txt(`“${s.quote?.text ?? s.title}”`, {x: X, y: 1.6, w: CW, h: 3.6, fontSize: 40, fontFace: t.head, italic: t.head !== 'Arial', fit: 'shrink', valign: 'middle'});
      if (s.quote?.by) txt(`— ${s.quote.by}`, {x: X, y: 5.4, w: CW, h: 0.6, fontSize: 20, color: t.acc});
      break;
    default: // agenda, bullets, summary
      head();
      list(s.bullets ?? [], X, 2.4, CW, 4.4);
  }
  if (s.layout !== 'title') txt(`${n} / ${total}`, {x: W - X - 1.5, y: 7.0, w: 1.5, h: 0.3, fontSize: 10, color: t.ink2, align: 'right'});
  if (logo) sl.addImage({path: logo, x: W - X - 1.1, y: 0.35, w: 1.1, h: 0.55, sizing: {type: 'contain', w: 1.1, h: 0.55}});
  if (s.notes) sl.addNotes(s.notes);
}

/** The .pptx as a Buffer (no file on disk). */
export async function deckPptx(deck: Deck, brand?: BrandKit): Promise<Buffer> {
  const p = new PptxGenJS();
  p.layout = 'LAYOUT_WIDE';
  p.title = deck.title;
  const base: Th = THEMES[deck.brief.theme] ?? THEMES.vhs, c = brand?.colors;
  const t: Th = c ? {...base, bg: hex(c.bg), ink: hex(c.ink), acc: hex(c.accent), ink2: mix(c.ink, c.bg, 0.68), rule: mix(c.ink, c.bg, 0.18)} : base;
  deck.slides.forEach((s, i) => slideBody(p, s, t, i + 1, deck.slides.length, brand?.logo));
  return (await p.write({outputType: 'nodebuffer'})) as Buffer;
}
