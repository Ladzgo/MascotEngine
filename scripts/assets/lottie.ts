// npx tsx scripts/assets/lottie.ts [--per 2] [--force]
// Curated sticker library: free LottieFiles animations (Lottie Simple License: free for commercial use, no attribution needed,
// https://lottiefiles.com/page/license) searched per tag through LottieFiles' public GraphQL API, downloaded from their CDN
// (assets*.lottiefiles.com) into assets/lottie/ (JSON files gitignored), with assets/lottie/manifest.json (committed): source page,
// author, licence, size and duration per file. Network only here; the director reads the manifest, the renderer skips missing files.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = `${path.resolve(new URL('../../', import.meta.url).pathname)}/`;
const DIR = `${ROOT}assets/lottie/`, API = 'https://graphql.lottiefiles.com/2022-08';
const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const PER = Number(arg('per') ?? 2), FORCE = process.argv.includes('--force'), PRUNE = process.argv.includes('--prune'); // --prune: drop rejected files, fetch nothing new

/** tag -> LottieFiles search query (tags are what src/director/stickers.ts maps words to) */
export const QUERIES: Record<string, string> = {
  arrow: 'arrow down', check: 'check mark success', cross: 'error cross', warning: 'warning alert', money: 'money', coin: 'coin',
  clock: 'clock', timer: 'countdown timer', fire: 'fire', explosion: 'explosion', heart: 'heart', question: 'question mark',
  lightbulb: 'idea light bulb', star: 'star', thumbsup: 'thumbs up', rocket: 'rocket', chartup: 'growth chart', chartdown: 'chart down',
  lightning: 'lightning bolt', confetti: 'confetti', search: 'magnifying glass', lock: 'lock', brain: 'brain', laugh: 'laughing emoji',
  shocked: 'shocked emoji', thinking: 'thinking emoji', sad: 'sad emoji', water: 'water drop', trophy: 'trophy', globe: 'globe',
  gear: 'gear', alarm: 'alarm bell', sparkle: 'sparkle', eyes: 'eyes emoji', skull: 'skull', battery: 'battery', speed: 'speedometer',
  snow: 'snowflake', sun: 'sun', plane: 'airplane',
};

type Node = {id: number; name: string; jsonUrl: string | null; url: string; downloads: number | null; createdBy: {username: string} | null};
type Entry = {id: string; file: string; tags: string[]; name: string; url: string; author: string; licence: string; source: string; w: number; h: number; fr: number; sec: number; bytes: number};

async function search(q: string): Promise<Node[]> {
  const query = `query($q: String!) { searchPublicAnimations(query: $q, first: 30) { edges { node { id name jsonUrl url downloads createdBy { username } } } } }`;
  const r = await fetch(API, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({query, variables: {q}}), signal: AbortSignal.timeout(30000)});
  const j = await r.json() as {data?: {searchPublicAnimations?: {edges: {node: Node}[]}}};
  return (j.data?.searchPublicAnimations?.edges ?? []).map(e => e.node).sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0));
}

/** A sticker we can play: self-contained (no external images, no fonts), short, roughly square, small. Pure, tested. */
export function usable(a: {w?: number; h?: number; fr?: number; ip?: number; op?: number; layers?: unknown[]; assets?: {p?: string; u?: string; e?: number}[]; fonts?: unknown}, bytes: number): string | null {
  if (!a.w || !a.h || !a.fr || a.op === undefined || !a.layers?.length) return 'not a lottie';
  if (bytes > 600_000) return 'too big';
  if ((a.assets ?? []).some(x => x.p && !(x.e === 1 || x.p.startsWith('data:')))) return 'external image';
  if (a.fonts && (a.fonts as {list?: unknown[]}).list?.length) return 'needs fonts';
  const sec = (a.op - (a.ip ?? 0)) / a.fr;
  if (sec < 0.4 || sec > 6) return 'duration';
  const r = a.w / a.h;
  if (r < 0.6 || r > 1.7) return 'not square-ish';
  return null;
}

async function main() {
  fs.mkdirSync(DIR, {recursive: true});
  if (!fs.existsSync(`${DIR}.gitignore`)) fs.writeFileSync(`${DIR}.gitignore`, '*.json\n!manifest.json\n');
  const old: Entry[] = fs.existsSync(`${DIR}manifest.json`) ? JSON.parse(fs.readFileSync(`${DIR}manifest.json`, 'utf8')).items : [];
  // rejected.json: sources judged by eye on the StickerSheet contact sheet (blank most of the time, white on the badge, tiny, own background)
  const rejected = new Set<string>(fs.existsSync(`${DIR}rejected.json`) ? JSON.parse(fs.readFileSync(`${DIR}rejected.json`, 'utf8')) : []);
  const out: Entry[] = [];
  for (const [tag, q] of Object.entries(QUERIES)) {
    const keep = FORCE ? [] : old.filter(e => e.tags[0] === tag && !rejected.has(e.source) && fs.existsSync(`${DIR}${e.file}`));
    for (const e of old) if (e.tags[0] === tag && rejected.has(e.source)) fs.rmSync(`${DIR}${e.file}`, {force: true});
    if (keep.length >= PER || PRUNE) { out.push(...keep.slice(0, PER)); continue; }
    let got = keep.length;
    out.push(...keep);
    let nodes: Node[] = [];
    try { nodes = await search(q); } catch (e) { console.warn(`${tag}: search failed (${(e as Error).message})`); }
    for (const n of nodes) {
      if (got >= PER) break;
      if (!n.jsonUrl || !/^https:\/\/assets[\w-]*\.lottiefiles\.com\//.test(n.jsonUrl) || rejected.has(n.jsonUrl) || out.some(e => e.source === n.jsonUrl)) continue;
      try {
        const r = await fetch(n.jsonUrl, {signal: AbortSignal.timeout(30000)});
        if (!r.ok) continue;
        const buf = Buffer.from(await r.arrayBuffer()), a = JSON.parse(buf.toString('utf8'));
        const why = usable(a, buf.length);
        if (why) { console.log(`  skip ${tag} ${n.id}: ${why}`); continue; }
        let k = 1;
        while (out.some(e => e.file === `${tag}-${k}.json`)) k++;
        const file = `${tag}-${k}.json`; got++;
        fs.writeFileSync(`${DIR}${file}`, buf);
        out.push({id: `lf-${tag}-${k}`, file, tags: [tag, ...q.split(' ').filter(w => w !== tag)], name: n.name, url: n.url, author: n.createdBy?.username?.replace(/^\//, '') ?? '', licence: 'Lottie Simple License', source: n.jsonUrl, w: a.w, h: a.h, fr: a.fr, sec: Math.round((a.op - (a.ip ?? 0)) / a.fr * 100) / 100, bytes: buf.length});
        console.log(`${tag}: ${file} <- ${n.url} (${n.downloads ?? 0} downloads)`);
      } catch (e) { console.log(`  skip ${tag} ${n.id}: ${(e as Error).message.slice(0, 80)}`); }
    }
    if (got < PER) console.warn(`${tag}: only ${got} usable`);
  }
  fs.writeFileSync(`${DIR}manifest.json`, `${JSON.stringify({licence: 'Lottie Simple License - free for commercial and personal use, no attribution required: https://lottiefiles.com/page/license', items: out}, null, 2)}\n`);
  console.log(`${out.length} stickers -> ${DIR}manifest.json`);
}

if (import.meta.url === `file://${process.argv[1]}`) void main();
