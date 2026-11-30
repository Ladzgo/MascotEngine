// XLSX -> tables for the deck ingest, without a spreadsheet library: an .xlsx is a zip of XML (shared strings + one XML per sheet).
import JSZip from 'jszip';
import type {Table} from './deck.js';

const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const colIdx = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** Pure: sheet XML + shared strings -> rows (strings; formulas give their cached value). shortcut: dates stay Excel serial numbers. */
export function sheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], body = cm[2] ?? '', ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1], t = /t="(\w+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1], inline = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body)?.[1];
      const val = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? unxml(inline ?? '') : unxml(v ?? '');
      row[ref ? colIdx(ref) : row.length] = val;
    }
    rows.push(Array.from(row, x => x ?? ''));
  }
  return rows.filter(r => r.some(c => c.trim()));
}

export async function xlsxTables(buf: Buffer, name: string): Promise<Table[]> {
  const zip = await JSZip.loadAsync(buf), read = (p: string) => zip.file(p)?.async('string') ?? Promise.resolve('');
  const shared = [...(await read('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')));
  const wb = await read('xl/workbook.xml'), sheetNames = [...wb.matchAll(/<sheet\b[^>]*name="([^"]+)"/g)].map(m => unxml(m[1]));
  const files = Object.keys(zip.files).filter(f => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).sort((a, b) => Number(/(\d+)\.xml/.exec(a)![1]) - Number(/(\d+)\.xml/.exec(b)![1]));
  const base = name.replace(/\.xlsx$/i, '');
  const out: Table[] = [];
  for (const [i, f] of files.entries()) {
    const rows = sheetRows(await read(f), shared);
    if (rows.length < 2) continue;
    const w = Math.max(...rows.map(r => r.length));
    out.push({name: files.length > 1 ? `${base}-${(sheetNames[i] ?? `sheet${i + 1}`).toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : base, columns: rows[0].concat(Array(w - rows[0].length).fill('')).map((c, k) => c.trim() || `col${k + 1}`), rows: rows.slice(1).map(r => r.concat(Array(w - r.length).fill('')))});
  }
  return out;
}
