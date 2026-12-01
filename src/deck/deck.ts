// Deck Studio: uploaded data -> a pro presentation (docs/ROADMAP-V2.md B1).
// The LLM writes the story and picks layouts; charts are computed here from the uploaded tables (never invented),
// and every number on a slide is checked against the data (factsCheck), so a slide can't show a made-up figure.
import {z} from 'zod';
import {extractJson} from '../llm/json.js';

export type Table = {name: string; columns: string[]; rows: string[][]};
export type Sources = {texts: {name: string; text: string}[]; tables: Table[]};

const Chart = z.object({type: z.enum(['bar', 'line', 'donut']).default('bar'), table: z.string(), x: z.string(), y: z.string().optional(), agg: z.enum(['sum', 'avg', 'count', 'none']).default('sum'), top: z.number().int().min(2).max(12).optional(),
  data: z.object({labels: z.array(z.string()), values: z.array(z.number())}).optional()});
const Side = z.object({title: z.string().default(''), bullets: z.array(z.string()).default([])});
export const Slide = z.object({
  id: z.string().optional(),
  layout: z.enum(['title', 'agenda', 'bullets', 'stat', 'chart', 'compare', 'timeline', 'quote', 'summary']).catch('bullets'),
  // LLM answers are often half-filled: a broken part is dropped (catch), never the whole deck
  title: z.coerce.string().default(''), subtitle: z.coerce.string().optional().catch(undefined), bullets: z.array(z.coerce.string()).optional().catch(undefined),
  stat: z.object({value: z.coerce.string(), label: z.coerce.string().default('')}).optional().catch(undefined),
  chart: Chart.optional().catch(undefined), left: Side.optional().catch(undefined), right: Side.optional().catch(undefined),
  steps: z.array(z.object({label: z.coerce.string(), text: z.coerce.string().default('')})).optional().catch(undefined),
  quote: z.object({text: z.coerce.string(), by: z.coerce.string().default('')}).optional().catch(undefined),
  notes: z.coerce.string().optional().catch(undefined),
  problems: z.array(z.string()).optional(),
});
export type Slide = z.infer<typeof Slide>;
export const Brief = z.object({topic: z.string().min(1).max(300), audience: z.string().max(200).default('general'), goal: z.string().max(300).default('inform'),
  slides: z.number().int().min(3).max(30).default(10), tone: z.string().max(60).default('confident, clear'), theme: z.enum(['vhs', 'paper', 'bold', 'mono']).default('vhs'), brand: z.string().regex(/^[a-z0-9-]+$/).optional()});
export type Brief = z.infer<typeof Brief>;
export const Deck = z.object({id: z.string(), title: z.string(), brief: Brief, slides: z.array(Slide), createdAt: z.number(), updatedAt: z.number()});
export type Deck = z.infer<typeof Deck>;

/** RFC-4180-ish CSV (quotes, "" escapes, CRLF); `;` or tab when the header has more of them than commas. */
export function parseCsv(txt: string, name = 'table'): Table {
  const head = txt.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"' && txt[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(x => x.trim())) rows.push(row); row = []; } else cell += c;
  }
  row.push(cell); if (row.some(x => x.trim())) rows.push(row);
  const [columns = [], ...body] = rows;
  return {name, columns: columns.map(c => c.trim()), rows: body.slice(0, 5000).map(r => r.map(c => c.trim()))};
}

/** One upload -> sources. JSON arrays of objects become tables; everything else is text. */
export function ingest(files: {name: string; text: string}[]): Sources {
  const out: Sources = {texts: [], tables: []};
  for (const f of files) {
    const base = f.name.replace(/\.[^.]+$/, '');
    if (/\.(csv|tsv)$/i.test(f.name)) { out.tables.push(parseCsv(f.text, base)); continue; }
    if (/\.json$/i.test(f.name)) {
      try {
        const v = JSON.parse(f.text);
        const arr = Array.isArray(v) ? v : Object.values(v).find(Array.isArray);
        if (Array.isArray(arr) && arr.length && arr.every(r => r && typeof r === 'object' && !Array.isArray(r))) {
          const columns = [...new Set(arr.flatMap(r => Object.keys(r)))];
          out.tables.push({name: base, columns, rows: arr.slice(0, 5000).map(r => columns.map(c => r[c] == null ? '' : String(r[c])))}); continue;
        }
      } catch { /* not JSON: keep as text */ }
    }
    out.texts.push({name: f.name, text: f.text.slice(0, 60_000)});
  }
  return out;
}

export const num = (s: string) => { const t = s.replace(/[\s,$€£%]/g, ''); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN; };

/** Chart data from a table: group by x, aggregate y (count needs no y), largest `top` groups (line charts keep table order). */
export function computeChart(c: z.infer<typeof Chart>, tables: Table[]): {labels: string[]; values: number[]} | string {
  const t = tables.find(x => x.name === c.table) ?? (tables.length === 1 ? tables[0] : undefined);
  if (!t) return `chart: no table "${c.table}" (have ${tables.map(x => x.name).join(', ') || 'none'})`;
  const xi = t.columns.indexOf(c.x), yi = c.y ? t.columns.indexOf(c.y) : -1;
  if (xi < 0) return `chart: no column "${c.x}" in ${t.name}`;
  if (c.agg !== 'count' && yi < 0) return `chart: no numeric column "${c.y ?? ''}" in ${t.name}`;
  const groups = new Map<string, number[]>();
  for (const r of t.rows) { const v = c.agg === 'count' ? 1 : num(r[yi] ?? ''); if (Number.isNaN(v)) continue; groups.set(r[xi], [...(groups.get(r[xi]) ?? []), v]); }
  let pairs = [...groups].map(([k, vs]) => [k, c.agg === 'avg' ? vs.reduce((a, b) => a + b, 0) / vs.length : c.agg === 'none' ? vs[0] : vs.reduce((a, b) => a + b, 0)] as const);
  if (!pairs.length) return `chart: no numbers in ${t.name}.${c.y}`;
  // one row per label (a series: months, years) keeps the table order; grouped categories are ranked
  if (c.type !== 'line' && groups.size < t.rows.length) pairs = [...pairs].sort((a, b) => b[1] - a[1]);
  pairs = pairs.slice(0, c.top ?? (c.type === 'donut' ? 6 : 10));
  return {labels: pairs.map(p => p[0]), values: pairs.map(p => Math.round(p[1] * 100) / 100)};
}

/** Numbers written on the slide that appear nowhere in the data or the computed charts. Years and list ordinals pass. */
export function factsCheck(s: Slide, src: Sources, known: number[] = []): string[] {
  const words = [s.title, s.subtitle, s.stat?.value, s.stat?.label, ...(s.bullets ?? []), ...(s.steps ?? []).flatMap(x => [x.label, x.text]), s.left?.title, ...(s.left?.bullets ?? []), s.right?.title, ...(s.right?.bullets ?? []), s.quote?.text].filter(Boolean).join(' ');
  const pool = new Set<number>(known.map(n => Math.round(n * 100) / 100));
  const blob = [...src.texts.map(t => t.text), ...src.tables.flatMap(t => t.rows.flat())].join(' ');
  for (const m of blob.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) { const v = num(m[0]); if (!Number.isNaN(v)) pool.add(Math.round(v * 100) / 100); }
  for (const t of src.tables) t.columns.forEach((_, i) => { // column totals / averages / min / max are facts of the data too
    const vs = t.rows.map(r => num(r[i] ?? '')).filter(v => !Number.isNaN(v));
    if (vs.length) { const sum = vs.reduce((a, b) => a + b, 0); for (const x of [sum, sum / vs.length, Math.min(...vs), Math.max(...vs)]) pool.add(Math.round(x * 100) / 100); }
  });
  const bad: string[] = [];
  for (const m of words.matchAll(/(?<![A-Za-z\d])-?\d[\d,]*(?:\.\d+)?(?:\s*(%|k|m|bn|million|billion)(?![A-Za-z]))?/gi)) {
    const v = num(m[0].replace(/\s*(%|k|m|bn|million|billion)$/i, '')), unit = (m[1] ?? '').toLowerCase();
    if (Number.isNaN(v) || (v >= 1900 && v <= 2100 && !unit) || (Number.isInteger(v) && v >= 0 && v <= 12 && !unit)) continue;
    const scaled = unit === 'k' ? v * 1e3 : unit === 'm' || unit === 'million' ? v * 1e6 : unit === 'bn' || unit === 'billion' ? v * 1e9 : v;
    const near = (x: number) => [...pool].some(p => p !== 0 && Math.abs(p - x) / Math.abs(p) < 0.006);
    if (!pool.has(v) && !near(v) && !near(scaled)) bad.push(`"${m[0].trim()}" is not in your data`);
  }
  return bad;
}

/** What the LLM sees of the data: per table its columns, size, numeric ranges and the first rows; texts truncated. */
export function dataSummary(src: Sources, budget = 14_000): string {
  const parts = src.tables.map(t => {
    const stats = t.columns.map((c, i) => { const vs = t.rows.map(r => num(r[i] ?? '')).filter(v => !Number.isNaN(v)); return vs.length > t.rows.length / 2 ? `${c}: numeric ${Math.min(...vs)}..${Math.max(...vs)}, sum ${Math.round(vs.reduce((a, b) => a + b, 0) * 100) / 100}` : `${c}: text, ${new Set(t.rows.map(r => r[i])).size} distinct`; });
    return `TABLE "${t.name}" (${t.rows.length} rows)\n${stats.join('\n')}\nfirst rows:\n${[t.columns, ...t.rows.slice(0, 12)].map(r => r.join(' | ')).join('\n')}`;
  });
  const text = src.texts.map(t => `TEXT "${t.name}":\n${t.text}`).join('\n\n');
  return [...parts, text].join('\n\n').slice(0, budget);
}

const LAYOUTS = `Layouts (pick the one that fits the point; vary them, never 3 bullet slides in a row):
- title {title, subtitle} (first slide only)
- agenda {title, bullets: 3-5 short items}
- bullets {title, bullets: 2-4, each <= 12 words}
- stat {title, stat: {value, label}} one big number from the data
- chart {title, chart: {type: bar|line|donut, table, x: column, y: numeric column, agg: sum|avg|count|none, top?}} the server computes the values from the table
- compare {title, left: {title, bullets}, right: {title, bullets}}
- timeline {title, steps: [{label, text}] 3-6}
- quote {quote: {text, by}} only a real quote from the texts
- summary {title, bullets: 2-3 takeaways} (last slide, with a clear next step)
Every slide may have "notes": what the speaker says (2-3 sentences).`;

export function deckPrompt(b: Brief, data: string): {system: string; user: string} {
  return {
    system: `You are a top presentation designer and storyteller (McKinsey clarity, Apple-keynote restraint). Write a ${b.slides}-slide deck as JSON {"title", "slides": [...]}.
Story: one clear message; slide titles are full-sentence takeaways ("Revenue doubled after the price change"), not labels ("Revenue").
Use ONLY numbers that appear in the data; for charts name the table and columns, never write the values yourself. No filler, no "In conclusion", no emojis.
${LAYOUTS}
Answer with JSON only.`,
    user: `Topic: ${b.topic}\nAudience: ${b.audience}\nGoal: ${b.goal}\nTone: ${b.tone}\nSlides: ${b.slides}\n\nDATA:\n${data || '(no data uploaded: use no numbers at all)'}`,
  };
}

export function rewritePrompt(deck: Deck, i: number, instruction: string, data: string): {system: string; user: string} {
  return {
    system: `You rewrite ONE slide of a presentation. Keep the deck's story and tone; follow the instruction; use only numbers from the data (charts: table + columns, never values).
${LAYOUTS}
Answer with the slide JSON only.`,
    user: `Deck: ${deck.title}\nOutline: ${deck.slides.map((s, k) => `${k + 1}. ${s.title}`).join(' / ')}\nSlide ${i + 1} now: ${JSON.stringify({...deck.slides[i], problems: undefined, id: undefined})}\nInstruction: ${instruction}\n\nDATA:\n${data}`,
  };
}

/** Validate one slide, compute its chart, check its numbers. */
export function finishSlide(raw: unknown, src: Sources, id: string): Slide {
  const s = Slide.parse(raw), problems: string[] = [];
  if (s.chart) { const d = computeChart(s.chart, src.tables); if (typeof d === 'string') { problems.push(d); s.chart.data = undefined; } else s.chart.data = d; }
  if (s.chart?.data && ['bullets', 'agenda', 'summary'].includes(s.layout) && !(s.bullets?.length)) s.layout = 'chart';
  else if (s.stat?.value && s.layout === 'bullets' && !(s.bullets?.length)) s.layout = 'stat'; // same for a big number // the model sent a chart but forgot the layout: show the chart
  problems.push(...factsCheck(s, src, s.chart?.data?.values ?? []));
  return {...s, id, problems};
}

export type Ask = (o: {system: string; messages: {role: 'user'; content: string}[]; json?: boolean; model?: string}) => Promise<string>;
export async function generateDeck(id: string, b: Brief, src: Sources, ask: Ask, model?: string): Promise<Deck> {
  const p = deckPrompt(b, dataSummary(src));
  let err = '';
  for (let k = 0; k < 2; k++) {
    const txt = await ask({system: p.system, json: true, model, messages: [{role: 'user', content: err ? `${p.user}\n\nYour last answer was invalid: ${err}. Answer again.` : p.user}]});
    try {
      let v = extractJson(txt) as {title?: unknown; slides?: unknown[]; deck?: unknown; presentation?: unknown};
      v = (v.deck ?? v.presentation ?? v) as typeof v; // some models wrap the answer
      if (!Array.isArray(v.slides) || v.slides.length < 2) throw new Error('"slides" must be a list');
      const slides = v.slides.map(s => (s && typeof s === 'object' && 'slide' in s ? (s as {slide: unknown}).slide : s) as Record<string, unknown>);
      if (slides.filter(s => typeof s?.title === 'string' && s.title).length < slides.length / 2) throw new Error('every slide needs "layout" and a "title" string at its top level');
      const now = Date.now();
      return {id, title: typeof v.title === 'string' && v.title ? v.title : b.topic, brief: b, slides: slides.map((s, n) => finishSlide(s, src, `s${n + 1}-${now.toString(36)}`)), createdAt: now, updatedAt: now};
    } catch (e) { err = (e as Error).message.slice(0, 300); }
  }
  throw new Error(`deck generation failed: ${err}`);
}

export async function rewriteSlide(deck: Deck, i: number, instruction: string, src: Sources, ask: Ask, model?: string): Promise<Slide> {
  const p = rewritePrompt(deck, i, instruction, dataSummary(src));
  const txt = await ask({system: p.system, json: true, model, messages: [{role: 'user', content: p.user}]});
  return finishSlide(extractJson(txt), src, deck.slides[i].id ?? `s${i + 1}`);
}
