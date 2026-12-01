// Grows the 3D prop catalog: an object a topic needs that the catalog lacks ("perfume bottle") is searched in free sources - Poly Haven
// models (CC0), then Objaverse (allenai/objaverse on Hugging Face: LVIS category -> Sketchfab uids, licence + author from the public Sketchfab
// API, CC0 / CC-BY only), then Sketchfab search when SKETCHFAB_TOKEN is set - downloaded (< 20 MB) into scripts/blender/cache/<name>/
// (gitignored, like every catalog asset), normalised in Blender (scripts/blender/normalize.py) and appended to scripts/blender/assets.json
// with `fetched`: plan.ts then registers it as a prop kind in its worlds' kits (planPrompt, lint, formatFit see it).
// npx tsx src/blender/fetch.ts "<object>" [--height 0.15] [--world lab] [--name perfume_bottle]
try { process.loadEnvFile(); } catch { /* .env optional */ }
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {ASSET_CACHE, CATALOG, assetFiles, catalog, type Asset} from './assets.js';
import {registerFetched} from './plan.js';

/** fetch every object of a topic the catalog lacks (formatFit's "objects"), for one world; returns the catalog names it has now */
export async function ensureModels(objects: string[], o: {world?: string; log?: (m: string) => void} = {}): Promise<string[]> {
  const out: string[] = [];
  for (const q of objects) try { const n = await ensureModel(q, o); if (n) out.push(n); } catch (e) { o.log?.(`fetch ${q}: ${(e as Error).message}`); }
  return out;
}

export const MAX_BYTES = 20 * 1024 * 1024;
const OV = 'https://huggingface.co/datasets/allenai/objaverse/resolve/main/';
const LICENSES: Record<string, string> = {cc0: 'CC0', by: 'CC-BY 4.0'}; // nc / nd / sa are not free enough for a monetised channel
type Found = {name: string; source: Asset['source']; id?: string; url?: string; page: string; author: string; license: string; tags: string[]};

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length > 2);
const stem = (w: string) => w.replace(/(?<=(ch|sh|x))es$|s$/, ''); // bottles -> bottle, boxes -> box
export const slug = (q: string) => words(q).join('_').slice(0, 24) || 'model';
/** how well a candidate's words cover the query (0..1): every query word that some candidate word starts with (stems) */
export const cover = (q: string, cand: string[]) => { const qs = words(q).map(stem), cs = cand.flatMap(words).map(stem); return qs.length ? qs.filter(w => cs.some(c => c === w || c.startsWith(w))).length / qs.length : 0; };

/** typical standing height (m) of common objects: Objaverse models have arbitrary scale. Whole phrase first, then the words from the last
 *  (the head noun: "glass jar" -> jar); unknown = 0.3 */
const HEIGHTS: Record<string, number> = {
  'perfume bottle': 0.12, perfume: 0.12, bottle: 0.25, 'wine bottle': 0.3, 'water bottle': 0.22, jar: 0.15, dropper: 0.09, pipette: 0.09, vial: 0.07, flask: 0.2, beaker: 0.14,
  cup: 0.1, mug: 0.1, glass: 0.12, can: 0.12, bowl: 0.08, plate: 0.03, pan: 0.08, pot: 0.2, kettle: 0.25, teapot: 0.18, knife: 0.03, spoon: 0.02, fork: 0.02,
  apple: 0.08, orange: 0.08, banana: 0.04, lemon: 0.09, egg: 0.06, bread: 0.12, cake: 0.12, pizza: 0.03, burger: 0.1, candle: 0.2, soap: 0.04, lipstick: 0.08,
  phone: 0.15, smartphone: 0.15, laptop: 0.25, keyboard: 0.03, mouse: 0.04, camera: 0.1, headphones: 0.2, watch: 0.01, clock: 0.3, book: 0.24, pen: 0.14, pencil: 0.18,
  lamp: 0.5, plant: 0.5, vase: 0.3, flower: 0.4, chair: 0.9, table: 0.75, desk: 0.75, bed: 0.6, sofa: 0.85, door: 2.1, window: 1.2, shelf: 1.8, fridge: 1.8,
  hand: 0.19, skull: 0.2, shoe: 0.12, hat: 0.15, bag: 0.35, backpack: 0.45, ball: 0.22, guitar: 1.0, drum: 0.5, toy: 0.2, robot: 0.5,
  dog: 0.6, cat: 0.3, bird: 0.15, fish: 0.08, person: 1.75, car: 1.5, bicycle: 1.0, motorcycle: 1.1, boat: 1.6, tire: 0.65, barrel: 0.9, box: 0.4, crate: 0.5,
};
export const guessHeight = (q: string): number => HEIGHTS[words(q).join(' ')] ?? words(q).map(stem).reverse().map(w => HEIGHTS[w]).find(h => h !== undefined) ?? 0.3;
/** the catalog entry that already is this object (name or tag), if any */
export const inCatalog = (q: string, cat: Asset[] = catalog()) => cat.find(a => a.kind === 'model' && (a.name === slug(q) || cover(q, [a.name.replace(/_/g, ' '), ...a.tags]) === 1));

async function json(url: string, f: typeof fetch, headers: Record<string, string> = {}): Promise<any> {
  const r = await f(url, {headers, signal: AbortSignal.timeout(60000)});
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.json();
}
/** a cached download (the Objaverse indexes: 1 MB LVIS + 20 MB object paths, once) */
async function cached(url: string, file: string, f: typeof fetch): Promise<Buffer> {
  if (!fs.existsSync(file)) {
    const r = await f(url, {signal: AbortSignal.timeout(300000)});
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
    fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  }
  return fs.readFileSync(file);
}

async function polyhaven(q: string, f: typeof fetch): Promise<Found | undefined> {
  const all = await json('https://api.polyhaven.com/assets?t=models', f) as Record<string, {name: string; tags?: string[]; categories?: string[]}>;
  const best = Object.entries(all).map(([id, a]) => ({id, a, s: cover(q, [id.replace(/_/g, ' '), a.name, ...(a.tags ?? [])])})).sort((x, y) => y.s - x.s)[0];
  if (!best || best.s < 1) return undefined;
  return {name: slug(q), source: 'polyhaven', id: best.id, page: `https://polyhaven.com/a/${best.id}`, author: 'Poly Haven', license: 'CC0', tags: [...new Set([...words(q), ...(best.a.tags ?? []).slice(0, 4)])]};
}

/** Sketchfab model metadata (public, no token): what Objaverse's uids are */
type SfModel = {uid: string; name: string; license?: {slug: string}; faceCount: number; likeCount: number; user?: {username: string}; viewerUrl?: string};
/** rank free models: name match first, then likes; packs / scenes and huge meshes out */
export function rankModels(q: string, ms: SfModel[]): SfModel[] {
  return ms.filter(m => m.license && LICENSES[m.license.slug] && m.faceCount > 200 && m.faceCount < 300000 && !/\b(pack|set|collection|scene|kit)\b/i.test(m.name))
    .sort((a, b) => (cover(q, [b.name]) * 50 + b.likeCount) - (cover(q, [a.name]) * 50 + a.likeCount));
}

async function objaverse(q: string, f: typeof fetch): Promise<Found | undefined> {
  const dir = path.join(ASSET_CACHE, '_objaverse');
  const lvis = JSON.parse(zlib.gunzipSync(await cached(`${OV}lvis-annotations.json.gz`, path.join(dir, 'lvis.json.gz'), f)).toString()) as Record<string, string[]>;
  // the LVIS category the query names best ("perfume bottle" -> perfume, "glass dropper" -> none): every category word in the query
  const cat = Object.keys(lvis).map(k => ({k, s: cover(k.replace(/\(.*\)/, '').replace(/_/g, ' '), [q])})).filter(c => c.s === 1).sort((a, b) => b.k.length - a.k.length)[0]?.k;
  if (!cat) return undefined;
  const ms: SfModel[] = [];
  for (const uid of lvis[cat].slice(0, 30)) try { ms.push(await json(`https://api.sketchfab.com/v3/models/${uid}`, f)); } catch { /* removed from Sketchfab */ }
  const pick = rankModels(q, ms)[0];
  if (!pick) return undefined;
  const paths = JSON.parse(zlib.gunzipSync(await cached(`${OV}object-paths.json.gz`, path.join(dir, 'object-paths.json.gz'), f)).toString()) as Record<string, string>;
  if (!paths[pick.uid]) return undefined;
  return {name: slug(q), source: 'objaverse', id: pick.uid, url: `${OV}${paths[pick.uid]}`, page: pick.viewerUrl ?? `https://sketchfab.com/3d-models/${pick.uid}`,
    author: pick.user?.username ?? 'unknown', license: LICENSES[pick.license!.slug], tags: [...new Set([...words(q), ...words(cat.replace(/_/g, ' '))])]};
}

async function sketchfab(q: string, token: string, f: typeof fetch): Promise<Found | undefined> {
  const h = {Authorization: `Token ${token}`};
  const r = await json(`https://api.sketchfab.com/v3/search?type=models&downloadable=true&q=${encodeURIComponent(q)}&license=cc0&license=by&count=24`, f, h) as {results: SfModel[]};
  for (const m of rankModels(q, r.results ?? [])) {
    const d = await json(`https://api.sketchfab.com/v3/models/${m.uid}/download`, f, h).catch(() => undefined) as {glb?: {url: string; size?: number}} | undefined;
    if (d?.glb && (d.glb.size ?? 0) <= MAX_BYTES) return {name: slug(q), source: 'sketchfab', id: m.uid, url: d.glb.url, page: m.viewerUrl ?? `https://sketchfab.com/3d-models/${m.uid}`,
      author: m.user?.username ?? 'unknown', license: LICENSES[m.license!.slug], tags: words(q)};
  }
  return undefined;
}

async function download(url: string, file: string, f: typeof fetch): Promise<number> {
  const r = await f(url, {signal: AbortSignal.timeout(300000)});
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  if (Number(r.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error(`${url}: over 20 MB`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > MAX_BYTES) throw new Error(`${url}: over 20 MB`);
  fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, b); return b.length;
}

/** add one entry as its own line before the closing bracket (the catalog is hand-formatted, one model per line) */
export function appendCatalog(entry: Asset, file = CATALOG): void {
  const txt = fs.readFileSync(file, 'utf8'), out = txt.replace(/\}\s*\n(\s*)\]\s*\n\}\s*$/, (_m, ind: string) => `},\n${ind}  ${JSON.stringify(entry).replace(/,"/g, ', "').replace(/":/g, '": ')}\n${ind}]\n}\n`);
  if (out === txt) throw new Error(`${file}: closing "]}" not found`);
  JSON.parse(out); fs.writeFileSync(file, out);
}

const blenderRunning = () => spawnSync('pgrep', ['-f', 'MacOS/Blender -b'], {encoding: 'utf8'}).stdout.trim().length > 0;

/** Find, download, normalise and catalogue a model for object q; returns its catalog name (an existing entry when the catalog has it), or
 *  undefined when no free source has one. height = its real height in metres (Objaverse scales are arbitrary). */
export async function ensureModel(q: string, o: {height?: number; world?: string; name?: string; fetcher?: typeof fetch; log?: (m: string) => void} = {}): Promise<string | undefined> {
  const have = inCatalog(q); if (have) return have.name;
  const f = o.fetcher ?? fetch, log = o.log ?? (() => {}), token = process.env.SKETCHFAB_TOKEN;
  let found: Found | undefined;
  for (const [src, find] of [['polyhaven', polyhaven], ['objaverse', objaverse], ...(token ? [['sketchfab', (x: string, g: typeof fetch) => sketchfab(x, token, g)]] : [])] as [string, (x: string, g: typeof fetch) => Promise<Found | undefined>][]) {
    try { found = await find(q, f); } catch (e) { log(`${src}: ${(e as Error).message}`); }
    if (found) break;
  }
  if (!found) { log(`no free model for "${q}"`); return undefined; }
  const name = o.name ?? found.name, dir = path.join(ASSET_CACHE, name);
  let height = o.height ?? guessHeight(q);
  if (found.source === 'polyhaven') { // Poly Haven: the 1k glTF at its real size
    for (const [url, rel] of await assetFiles({...found, name, kind: 'model'} as Asset, f)) await download(url, path.join(dir, rel), f);
    const info = await json(`https://api.polyhaven.com/info/${found.id}`, f) as {dimensions?: number[]};
    if (!o.height && info.dimensions) height = info.dimensions[2] / 1000;
  } else await download(found.url!, path.join(dir, 'raw.glb'), f);
  // normalise (one Blender at a time: wait for a running render)
  for (let t = 0; t < 120 && blenderRunning(); t++) { log('waiting for a running Blender'); spawnSync('sleep', ['10']); }
  const src = found.source === 'polyhaven' ? path.join(dir, 'model.gltf') : path.join(dir, 'raw.glb');
  const {blenderBin} = await import('./index.js');
  const r = spawnSync(blenderBin(), ['-b', '-P', path.join(path.dirname(CATALOG), 'normalize.py'), '--', src, path.join(dir, 'model.glb'), String(height)], {encoding: 'utf8', maxBuffer: 1 << 26});
  const m = r.stdout.match(/NORMALIZED (\{.*\})/);
  if (!m) throw new Error(`normalize failed for ${name}: ${(r.stderr || r.stdout).slice(-400)}`);
  if (found.source === 'polyhaven') fs.rmSync(path.join(dir, 'model.gltf')); // build.py loads model.glb first; textures stay packed in the glb
  const n = JSON.parse(m[1]) as {w: number; d: number; h: number};
  const entry: Asset = {name, kind: 'model', tags: found.tags, height: n.h, source: found.source, ...(found.id ? {id: found.id} : {}), ...(found.url && found.source !== 'sketchfab' ? {url: found.url} : {}),
    page: found.page, author: found.author, license: found.license, fetched: {w: Math.max(n.w, n.d), worlds: o.world ? [o.world] : []}};
  appendCatalog(entry); registerFetched(entry); // a prop kind from now on, in this process too
  log(`fetched ${name} from ${found.source} (${found.license}, ${found.author}): ${n.w} x ${n.d} x ${n.h} m`);
  return name;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const a = process.argv.slice(2), opt = (k: string) => { const i = a.indexOf(`--${k}`); return i >= 0 ? a.splice(i, 2)[1] : undefined; };
  const height = opt('height'), world = opt('world'), name = opt('name');
  const got = await ensureModel(a.join(' '), {height: height ? Number(height) : undefined, world, name, log: m => console.log(m)});
  console.log(got ?? 'not found'); process.exit(got ? 0 : 3);
}
