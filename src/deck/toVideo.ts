// Deck -> narrated explainer episode (B1 "deck -> video"): one slide = one scene, the slide's numbers/chart carried over exactly,
// narration = the speaker notes, else one LLM call that writes a spoken line per slide from the slide content only.
import {Episode, type Scene} from '../schema.js';
import {num, type Ask, type Deck, type Slide} from './deck.js';

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Pure: a slide as a scene (the visual part; narration is filled in by toEpisode). */
export function slideScene(s: Slide, narration: string): Scene {
  const base = {narration, emotion: 'explaining' as const, emphasis: []};
  const m = s.stat?.value.match(/-?\d[\d,]*(?:\.\d+)?/), n = m ? num(m[0]) : NaN; // '$112.7k' -> 112.7 (prefix/suffix kept below)
  if (s.layout === 'title') return {type: 'title', ...base} as Scene;
  if (s.layout === 'stat' && Number.isFinite(n)) {
    const v = s.stat!.value.trim(), pre = v.slice(0, v.indexOf(m![0])).trim(), suf = v.slice(v.indexOf(m![0]) + m![0].length).trim();
    return {type: 'big_number', ...base, value: n, prefix: cut(pre, 4), suffix: cut(suf, 6), label: cut(s.stat!.label || s.title, 40), decimals: m![0].split('.')[1]?.length ?? 0} as Scene;
  }
  const d = s.chart?.data;
  if (s.layout === 'chart' && d && d.labels.length >= 2) return {type: 'chart', ...base, chart: {kind: s.chart!.type === 'line' ? 'line' : 'bar', labels: d.labels.slice(0, 8).map(l => cut(l, 14)), values: d.values.slice(0, 8), yLabel: s.chart!.y ?? ''}} as Scene;
  if (s.layout === 'compare' && s.left && s.right) return {type: 'compare', ...base, left: {title: cut(s.left.title, 24), value: cut(s.left.bullets[0] ?? '', 40)}, right: {title: cut(s.right.title, 24), value: cut(s.right.bullets[0] ?? '', 40)}} as Scene;
  if (s.layout === 'timeline' && (s.steps?.length ?? 0) >= 2) return {type: 'timeline', ...base, events: s.steps!.slice(0, 5).map(x => ({when: cut(x.label, 16), what: cut(x.text || x.label, 60)}))} as Scene;
  if (s.layout === 'quote' && s.quote) return {type: 'talk', ...base, quote: {text: cut(s.quote.text, 140), by: s.quote.by ? cut(s.quote.by, 60) : undefined}} as Scene;
  if (s.bullets?.length) return {type: 'list', ...base, items: s.bullets.slice(0, 6).map(b => cut(b, 60))} as Scene;
  return {type: 'talk', ...base} as Scene;
}

/** Pure: deck + one line per slide -> a valid episode (zod-checked). */
export function toEpisode(deck: Deck, lines: string[], o: {id: string; format: 'short' | 'wide'; channel?: string}): Episode {
  // a Short is a full-bleed (tall) episode: the drawn 'paper' look is laid out for 16:9 and came out cut off in 9:16 (title, chart axis)
  return Episode.parse({id: o.id, title: deck.title, channel: o.channel ?? 'default', series: 'decks', format: o.format, ...(o.format === 'short' ? {look: 'fullbleed'} : {}),
    scenes: deck.slides.map((s, i) => slideScene(s, (lines[i] || s.notes || s.title || '…').trim()))});
}

/** Spoken lines: notes when the slide has them, else the LLM (one call for all missing slides). Facts only from the slide text. */
/** maxWords per slide: a Short must stay under 60 s (6 slides x 30 words read 73 s), so the caller passes ~14 for short. */
export async function narrate(deck: Deck, ask: Ask, model?: string, maxWords = 30): Promise<string[]> {
  const need = deck.slides.map((s, i) => (s.notes?.trim() ? null : i)).filter((i): i is number => i !== null);
  const lines = deck.slides.map(s => s.notes?.trim() ?? '');
  if (!need.length) return lines;
  const show = (s: Slide) => JSON.stringify({layout: s.layout, title: s.title, subtitle: s.subtitle, bullets: s.bullets, stat: s.stat, chart: s.chart?.data, left: s.left, right: s.right, steps: s.steps, quote: s.quote});
  const out = await ask({model, json: true, system: `You write the voice-over for an explainer video made from slides. English. Per slide ${maxWords < 20 ? 'ONE short spoken sentence' : 'ONE or TWO short spoken sentences'} (max ${maxWords} words), punchy,` + ' never say deck, slide, chart or "we will review" (viewers only hear a video). Use only facts and numbers that appear on that slide. The first slide opens with a hook. Answer JSON {"lines": [{"slide": n, "text": "..."}]}.',
    messages: [{role: 'user', content: `Deck: ${deck.title} (audience: ${deck.brief.audience}; goal: ${deck.brief.goal}; tone: ${deck.brief.tone})\n${need.map(i => `slide ${i + 1}: ${show(deck.slides[i])}`).join('\n')}`}]});
  try {
    for (const l of (JSON.parse(out).lines ?? []) as {slide: number; text: string}[]) if (need.includes(l.slide - 1) && typeof l.text === 'string') lines[l.slide - 1] = l.text.trim();
  } catch { /* unparsable: titles stand in below */ }
  return lines.map((l, i) => l || deck.slides[i].title);
}
