/**
 * Free AI images: FLUX.1 schnell on Cloudflare Workers AI (needs a free Cloudflare account).
 * Free allocation: 10,000 Neurons / day ≈ 170 images at 4 steps (4.8 Neurons per 512² tile + 9.6 per step).
 *
 * Docs (checked 2026-11-15): https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/ and /platform/pricing/
 *   POST https://api.cloudflare.com/client/v4/accounts/<CF_ACCOUNT_ID>/ai/run/@cf/black-forest-labs/flux-1-schnell
 *   {prompt (≤ 2048 chars), steps (≤ 8, default 4), seed} → {result: {image: <base64 JPEG>}}. Output size is fixed by
 *   the model (square); scenes crop / pan it.
 * .env: CF_ACCOUNT_ID, CF_API_TOKEN (token permission "Workers AI: Read").
 */
import fs from 'node:fs';
import path from 'node:path';
import {env} from '../lib/env';

export const cfAvailable = () => Boolean(env('CF_ACCOUNT_ID') && env('CF_API_TOKEN'));

export async function cfGenerate(prompt: string, seed: number, outFile: string): Promise<void> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${env('CF_ACCOUNT_ID')}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {Authorization: `Bearer ${env('CF_API_TOKEN')}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({prompt: prompt.slice(0, 2000), steps: 6, seed: seed % 2147483647}),
    signal: AbortSignal.timeout(120_000),
  });
  const body = (await res.json().catch(() => ({}))) as {result?: {image?: string}; errors?: {message?: string}[]; success?: boolean};
  if (!res.ok || !body.result?.image) throw new Error(`Cloudflare AI ${res.status}: ${body.errors?.[0]?.message ?? 'no image'}`);
  fs.mkdirSync(path.dirname(outFile), {recursive: true});
  fs.writeFileSync(outFile, Buffer.from(body.result.image, 'base64'));
}

/** Prompt for an illustration when no archive image fits (never a fake photo of real news). */
export function fallbackPrompt(contentType: string, query: string, narration: string): string {
  const style =
    contentType === 'history'
      ? 'historical illustration in the style of a detailed oil painting, period-accurate clothing and architecture, dramatic natural light'
      : contentType === 'news' || contentType === 'society'
        ? 'clean editorial illustration, flat shapes, muted colors, symbolic, no text, no real people, not photorealistic'
        : 'cinematic space illustration, realistic lighting, deep blacks';
  return `${query}. ${narration.slice(0, 300)}. ${style}. 16:9 composition, no text, no watermark.`;
}
