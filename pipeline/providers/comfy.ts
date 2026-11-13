/**
 * Optional local AI images: FLUX.1 schnell through a running ComfyUI (http API).
 * Enabled only when COMFYUI_URL is set and the server answers; otherwise the
 * assets stage falls back to stock photos. Needs a GPU in practice.
 *
 * UNTESTED on this PC (no NVIDIA GPU / ComfyUI). Expects the single-file FP8
 * checkpoint `flux1-schnell-fp8.safetensors` in ComfyUI/models/checkpoints
 * (override with COMFYUI_CHECKPOINT).
 */
import fs from 'node:fs';
import {env} from '../lib/env';
import {getJson} from '../lib/http';

export async function comfyAvailable(): Promise<boolean> {
  const base = env('COMFYUI_URL');
  if (!base) return false;
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/system_stats`, {signal: AbortSignal.timeout(3000)});
    return res.ok;
  } catch {
    return false;
  }
}

/** Standard FLUX schnell text-to-image graph (4 steps, cfg 1). */
function workflow(prompt: string, width: number, height: number, seed: number) {
  return {
    '1': {class_type: 'CheckpointLoaderSimple', inputs: {ckpt_name: env('COMFYUI_CHECKPOINT') ?? 'flux1-schnell-fp8.safetensors'}},
    '2': {class_type: 'CLIPTextEncode', inputs: {text: prompt, clip: ['1', 1]}},
    '3': {class_type: 'CLIPTextEncode', inputs: {text: '', clip: ['1', 1]}},
    '4': {class_type: 'EmptySD3LatentImage', inputs: {width, height, batch_size: 1}},
    '5': {
      class_type: 'KSampler',
      inputs: {model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0], seed, steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', denoise: 1},
    },
    '6': {class_type: 'VAEDecode', inputs: {samples: ['5', 0], vae: ['1', 2]}},
    '7': {class_type: 'SaveImage', inputs: {images: ['6', 0], filename_prefix: 'avc'}},
  };
}

export async function comfyGenerate(prompt: string, portrait: boolean, seed: number, dest: string, timeoutMs = 300_000): Promise<void> {
  const base = env('COMFYUI_URL')!.replace(/\/$/, '');
  const [w, h] = portrait ? [768, 1344] : [1344, 768];
  const res = await fetch(`${base}/prompt`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({prompt: workflow(prompt, w, h, seed)}),
  });
  if (!res.ok) throw new Error(`ComfyUI /prompt failed: ${res.status} ${await res.text()}`);
  const {prompt_id: id} = (await res.json()) as {prompt_id: string};
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 2000));
    const {data} = await getJson<Record<string, {outputs?: Record<string, {images?: {filename: string; subfolder: string; type: string}[]}>}>>(`${base}/history/${id}`);
    const img = Object.values(data[id]?.outputs ?? {}).flatMap((o) => o.images ?? [])[0];
    if (img) {
      const q = new URLSearchParams({filename: img.filename, subfolder: img.subfolder, type: img.type});
      const file = await fetch(`${base}/view?${q}`);
      if (!file.ok) throw new Error(`ComfyUI /view failed: ${file.status}`);
      fs.writeFileSync(dest, Buffer.from(await file.arrayBuffer()));
      return;
    }
  }
  throw new Error('ComfyUI generation timed out');
}
