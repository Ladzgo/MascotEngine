// AI image fallback, free and local: ComfyUI on the PC render box (COMFY_URL, e.g. http://ladzgo-pc:8188; setup docs/COMFY.md),
// SDXL-Lightning 4-step (ByteDance, OpenRAIL++ = commercial use allowed; SDXL-Turbo is non-commercial, so not used).
// Registered last in PROVIDERS: only a photo query no licensed provider could answer reaches it.
import type {Fetcher, Query, StockHit} from './providers.js';

export const COMFY_CKPT = 'sdxl_lightning_4step.safetensors';
const STYLE = 'photorealistic, cinematic lighting, sharp focus, high detail, 35mm photo';
const NEGATIVE = 'text, watermark, logo, letters, blurry, deformed, extra fingers, cartoon, lowres';

/** Pure: ComfyUI API-format graph for one image (SDXL-Lightning wants 4 steps, cfg 1, euler + sgm_uniform). */
export function comfyWorkflow(prompt: string, w: number, h: number, seed: number, ckpt = COMFY_CKPT) {
  return {
    4: {class_type: 'CheckpointLoaderSimple', inputs: {ckpt_name: ckpt}},
    5: {class_type: 'EmptyLatentImage', inputs: {width: w, height: h, batch_size: 1}},
    6: {class_type: 'CLIPTextEncode', inputs: {text: `${prompt}, ${STYLE}`, clip: ['4', 1]}},
    7: {class_type: 'CLIPTextEncode', inputs: {text: NEGATIVE, clip: ['4', 1]}},
    3: {class_type: 'KSampler', inputs: {seed, steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'sgm_uniform', denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0]}},
    8: {class_type: 'VAEDecode', inputs: {samples: ['3', 0], vae: ['4', 2]}},
    9: {class_type: 'SaveImage', inputs: {filename_prefix: 'mascot', images: ['8', 0]}},
  };
}

type Env = Record<string, string | undefined>;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** One generated photo for the query (portrait 768x1344 / landscape 1344x768), or [] when ComfyUI is down or slow. */
export async function comfy(f: Fetcher, a: Query, env: Env, o: {pollMs?: number; timeoutMs?: number; busy?: () => Promise<boolean>} = {}): Promise<StockHit[]> {
  if (a.kind !== 'photo' || !env.COMFY_URL) return [];
  if (await o.busy?.()) return []; // the PC GPU is rendering Blender (8 GB VRAM shared): no picture rather than an out-of-memory crash
  const base = env.COMFY_URL.replace(/\/+$/, ''), [w, h] = a.orientation === 'portrait' ? [768, 1344] : [1344, 768];
  const seed = [...a.query].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7); // same query = same picture (cache-friendly)
  const r = await f(`${base}/prompt`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({prompt: comfyWorkflow(a.query, w, h, seed)})});
  if (!r.ok) throw new Error(`ComfyUI HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const {prompt_id: id} = (await r.json()) as {prompt_id: string};
  const end = Date.now() + (o.timeoutMs ?? 240000);
  while (Date.now() < end) {
    const hist = (await (await f(`${base}/history/${id}`)).json()) as Record<string, {outputs?: Record<string, {images?: {filename: string; subfolder: string; type: string}[]}>; status?: {status_str?: string}}>;
    const job = hist[id];
    if (job?.status?.status_str === 'error') throw new Error('ComfyUI: generation failed (see the ComfyUI console on the PC)');
    const img = job?.outputs?.['9']?.images?.[0];
    // unload the model after the picture: it pins ~7 GB of the PC's 16 GB RAM / VRAM that the next Blender render needs
    if (img) await f(`${base}/free`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({unload_models: true, free_memory: true})}).catch(() => undefined);
    if (img) return [{id: `comfy-${id}`, provider: 'comfy', kind: 'photo', width: w, height: h, title: a.query, tags: a.query, pageUrl: base,
      url: `${base}/view?${new URLSearchParams({filename: img.filename, subfolder: img.subfolder, type: img.type})}`,
      author: 'AI image (SDXL-Lightning, generated locally)', license: 'AI-generated (OpenRAIL++)'}];
    await sleep(o.pollMs ?? 2000);
  }
  return [];
}
