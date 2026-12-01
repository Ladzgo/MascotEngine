// PDF -> plain text for the deck ingest (pdfjs-dist, Apache-2.0; text layer only, no OCR: a scanned PDF gives no text).
export async function pdfText(buf: Buffer, maxPages = 60): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({data: new Uint8Array(buf), useSystemFonts: true}), doc = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    pages.push(c.items.map(it => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join('').replace(/[ \t]+\n/g, '\n').trim());
  }
  await task.destroy();
  return pages.filter(Boolean).join('\n\n');
}
