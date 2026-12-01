// Downloads the CC0 assets listed in scripts/blender/assets.json into scripts/blender/cache/<name>/ (gitignored, ~1k textures to stay small).
// npx tsx src/blender/assets.ts [name ...]
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
export const CATALOG = `${ROOT}scripts/blender/assets.json`;
export const ASSET_CACHE = `${ROOT}scripts/blender/cache/`;
export type Asset = {name: string; kind: 'model' | 'character' | 'hdri' | 'texture'; tags: string[]; height?: number; source: 'polyhaven' | 'polypizza' | 'objaverse' | 'sketchfab'; id?: string; url?: string; page?: string; author: string; license: string;
  /** added by fetch.ts: footprint width (m), the worlds whose kit gets it as a prop kind; the cached model.glb is already normalised */
  fetched?: {w: number; worlds: string[]}};
export const catalog = (): Asset[] => JSON.parse(fs.readFileSync(CATALOG, 'utf8')).assets;

async function get(url: string, file: string, f: typeof fetch): Promise<void> {
  if (fs.existsSync(file)) return;
  const r = await f(url, {signal: AbortSignal.timeout(120000)});
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(`${file}.part`, Buffer.from(await r.arrayBuffer())); fs.renameSync(`${file}.part`, file);
}

/** Files to fetch for one asset: [url, path relative to its cache folder]. Poly Haven: the 1k glTF (with its .bin and textures) or 1k HDR. */
export async function assetFiles(a: Asset, f: typeof fetch = fetch): Promise<[string, string][]> {
  if (a.source !== 'polyhaven') return [[a.url!, 'model.glb']]; // one GLB (a fetched Objaverse / Sketchfab model is re-normalised by fetch.ts)
  const r = await f(`https://api.polyhaven.com/files/${a.id}`, {signal: AbortSignal.timeout(30000)});
  const j = await r.json() as any;
  if (a.kind === 'hdri') return [[j.hdri['1k'].hdr.url, 'env.hdr']];
  // PBR texture set (build.py MATERIAL_TEX: box-mapped in metres onto concrete/asphalt/rock/wood, scratches on metals)
  if (a.kind === 'texture') return [[j.Diffuse['1k'].jpg.url, 'diff.jpg'], [j.nor_gl['1k'].jpg.url, 'nor.jpg'], [j.Rough['1k'].jpg.url, 'rough.jpg']];
  const g = j.gltf['1k'].gltf;
  return [[g.url, 'model.gltf'], ...Object.entries(g.include ?? {}).map(([p, v]) => [(v as {url: string}).url, p] as [string, string])];
}

/** The local file build.py loads for an asset (model.glb / model.gltf / env.hdr), or null when it is not downloaded. */
export function assetPath(name: string, cache = ASSET_CACHE): string | null {
  for (const f of ['model.glb', 'model.gltf', 'env.hdr']) { const p = path.join(cache, name, f); if (fs.existsSync(p)) return p; }
  return null;
}

export async function fetchAssets(names?: string[], o: {fetcher?: typeof fetch; cache?: string; log?: (m: string) => void} = {}): Promise<void> {
  const f = o.fetcher ?? fetch, cache = o.cache ?? ASSET_CACHE;
  for (const a of catalog().filter(x => !names?.length || names.includes(x.name))) {
    if (!/^CC0|^CC-BY/.test(a.license)) { o.log?.(`skip ${a.name}: license ${a.license}`); continue; }
    try { for (const [url, rel] of await assetFiles(a, f)) await get(url, path.join(cache, a.name, rel), f); o.log?.(`ok ${a.name}`); }
    catch (e) { o.log?.(`failed ${a.name}: ${(e as Error).message}`); }
  }
}

// no top-level await: plan.ts imports this module and must stay loadable as CommonJS too
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) void fetchAssets(process.argv.slice(2), {log: m => console.log(m)});
