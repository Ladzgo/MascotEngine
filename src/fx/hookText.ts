// Pure hook text helpers shared by the director (end card) and the renderer (hook title card).
/** The hook text: the line's first sentence, at most 9 words (the script gate's hook limit). */
export const hookLine = (narration: string) => (narration.match(/^[^.?!]*[.?!]?/)?.[0] ?? narration).trim().split(/\s+/).slice(0, 9).join(' ');
/** the word that carries the hook: one with a digit, else the longest */
export const keyWord = (text: string) => { const ws = text.split(/\s+/); return ws.find(x => /\d/.test(x)) ?? [...ws].sort((a, b) => b.replace(/\W/g, '').length - a.replace(/\W/g, '').length)[0] ?? ''; };
