import {test} from 'node:test';
import assert from 'node:assert/strict';
import {comfy, comfyWorkflow} from './comfy.js';

test('comfy: workflow uses SDXL-Lightning settings; a queued prompt becomes a photo hit served by /view', async () => {
  const g = comfyWorkflow('a perfume bottle', 768, 1344, 1) as Record<string, {inputs: Record<string, unknown>}>;
  assert.deepEqual([g[3].inputs.steps, g[3].inputs.cfg, g[3].inputs.scheduler, g[5].inputs.height], [4, 1, 'sgm_uniform', 1344]);
  let polls = 0;
  const f = async (url: string) => new Response(JSON.stringify(url.endsWith('/prompt') ? {prompt_id: 'p1'}
    : ++polls < 2 ? {} : {p1: {outputs: {9: {images: [{filename: 'mascot_1.png', subfolder: '', type: 'output'}]}}}}));
  const [hit] = await comfy(f, {query: 'a perfume bottle', kind: 'photo', orientation: 'portrait'}, {COMFY_URL: 'http://pc:8188/'}, {pollMs: 1});
  assert.equal(hit.url, 'http://pc:8188/view?filename=mascot_1.png&subfolder=&type=output');
  assert.equal(hit.provider, 'comfy');
  assert.deepEqual(await comfy(f, {query: 'x', kind: 'video', orientation: 'portrait'}, {COMFY_URL: 'http://pc:8188'}), []); // photos only
  assert.deepEqual(await comfy(f, {query: 'x', kind: 'photo', orientation: 'portrait'}, {}), []); // off without COMFY_URL
  assert.deepEqual(await comfy(f, {query: 'x', kind: 'photo', orientation: 'portrait'}, {COMFY_URL: 'http://pc:8188'}, {busy: async () => true}), []); // PC GPU busy with Blender
});
