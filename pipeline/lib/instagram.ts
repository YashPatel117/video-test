/**
 * Instagram Reels publishing (Graph API, no SDK).
 *
 * Docs (checked 2026-11-14):
 *   https://developers.facebook.com/docs/instagram-platform/content-publishing
 *   https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads
 *
 * Two setups, chosen by IG_GRAPH_HOST:
 *   graph.facebook.com (default) — Facebook Login for Business (IG Business account linked to a Facebook Page,
 *     permissions instagram_basic + instagram_content_publish). The MP4 is uploaded directly
 *     (upload_type=resumable → rupload.facebook.com). No public hosting needed.
 *   graph.instagram.com — Instagram Login (instagram_business_basic + instagram_business_content_publish).
 *     Needs a public video_url → the MP4 goes to Cloudflare R2 first (lib/r2.ts), deleted after publishing.
 * Flow: create REELS container → upload → poll status_code until FINISHED → media_publish.
 * Limit: 100 API-published posts per 24 h (GET /<IG_ID>/content_publishing_limit).
 */
import fs from 'node:fs';
import path from 'node:path';
import {env} from './env';
import {setEnvValue} from './envfile';
import {putPublic, r2Configured, remove} from './r2';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const igHost = () => env('IG_GRAPH_HOST') ?? 'graph.facebook.com';
export const igVersion = () => env('IG_API_VERSION') ?? 'v27.0';
const base = () => `https://${igHost()}/${igVersion()}`;
const direct = () => igHost() === 'graph.facebook.com';

export function instagramConfigured(): {ok: boolean; why?: string} {
  if (!env('IG_USER_ID') || !env('IG_ACCESS_TOKEN')) return {ok: false, why: 'IG_USER_ID / IG_ACCESS_TOKEN not set'};
  if (!direct() && !r2Configured()) return {ok: false, why: `IG_GRAPH_HOST=${igHost()} needs R2_* settings for a public video_url`};
  return {ok: true};
}

async function graph<T>(method: 'GET' | 'POST', p: string, params: Record<string, string> = {}): Promise<T> {
  const q = new URLSearchParams({...params, access_token: env('IG_ACCESS_TOKEN') ?? ''});
  const url = method === 'GET' ? `${base()}/${p}?${q}` : `${base()}/${p}`;
  const res = await fetch(url, {
    method,
    headers: method === 'POST' ? {'Content-Type': 'application/x-www-form-urlencoded'} : undefined,
    body: method === 'POST' ? q : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const body = (await res.json()) as T & {error?: {message?: string; code?: number; error_subcode?: number}};
  if (!res.ok || body.error) {
    const e = body.error;
    const hint = e?.code === 190 ? ' — access token invalid/expired: create a new one (docs/UPLOADS.md)' : '';
    throw new Error(`Instagram API ${res.status} ${e?.code ?? ''}: ${e?.message ?? 'unknown error'}${hint}`);
  }
  return body;
}

/** Instagram Login tokens last 60 days; refreshing (allowed once the token is ≥ 24 h old) extends them. */
export async function maybeRefreshToken(log: (m: string) => void) {
  if (direct()) return; // Facebook Page tokens from a long-lived user token do not expire
  try {
    const res = await fetch(
      `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(env('IG_ACCESS_TOKEN') ?? '')}`,
    );
    const body = (await res.json()) as {access_token?: string; expires_in?: number};
    if (res.ok && body.access_token) {
      setEnvValue('IG_ACCESS_TOKEN', body.access_token);
      log(`instagram: access token refreshed (valid ${Math.round((body.expires_in ?? 0) / 86400)} more days)`);
    }
  } catch {
    // Not fatal: the current token may still be valid.
  }
}

export async function publishingQuota(): Promise<{used: number; total: number} | undefined> {
  try {
    const r = await graph<{data?: {quota_usage?: number; config?: {quota_total?: number}}[]}>('GET', `${env('IG_USER_ID')}/content_publishing_limit`, {
      fields: 'quota_usage,config',
    });
    const d = r.data?.[0];
    return d ? {used: d.quota_usage ?? 0, total: d.config?.quota_total ?? 100} : undefined;
  } catch {
    return undefined;
  }
}

export type ReelResult = {containerId: string; mediaId: string; permalink?: string};

/** Uploads + publishes one Reel. `onStep` gets human-readable progress. */
export async function publishReel(file: string, opts: {caption: string; aiGenerated?: boolean; r2Key: string}, onStep: (m: string) => void): Promise<ReelResult> {
  const ig = env('IG_USER_ID')!;
  const size = fs.statSync(file).size;
  let containerId: string;
  let r2Key: string | undefined;

  if (direct()) {
    const c = await graph<{id: string; uri?: string}>('POST', `${ig}/media`, {
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: opts.caption,
      ...(opts.aiGenerated ? {is_ai_generated: 'true'} : {}),
    });
    containerId = c.id;
    const uri = c.uri ?? `https://rupload.facebook.com/ig-api-upload/${igVersion()}/${c.id}`;
    onStep(`container ${c.id}; uploading ${(size / 1e6).toFixed(1)} MB`);
    const up = await fetch(uri, {
      method: 'POST',
      headers: {Authorization: `OAuth ${env('IG_ACCESS_TOKEN')}`, offset: '0', file_size: String(size)},
      body: fs.readFileSync(file),
      signal: AbortSignal.timeout(10 * 60_000),
    });
    const ub = (await up.json().catch(() => ({}))) as {success?: boolean; debug_info?: {message?: string}};
    if (!up.ok || !ub.success) throw new Error(`Instagram upload failed (${up.status}): ${JSON.stringify(ub).slice(0, 300)}`);
  } else {
    r2Key = opts.r2Key;
    onStep(`uploading ${(size / 1e6).toFixed(1)} MB to R2`);
    const videoUrl = await putPublic(file, r2Key);
    const c = await graph<{id: string}>('POST', `${ig}/media`, {
      media_type: 'REELS',
      video_url: videoUrl,
      caption: opts.caption,
      share_to_feed: 'true',
    });
    containerId = c.id;
    onStep(`container ${c.id}`);
  }

  try {
    // Processing: poll every 20 s for up to 10 min.
    for (let i = 0; ; i++) {
      const st = await graph<{status_code?: string; status?: string}>('GET', containerId, {fields: 'status_code,status'});
      if (st.status_code === 'FINISHED') break;
      if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') throw new Error(`Instagram processing ${st.status_code}: ${st.status ?? ''}`);
      if (i >= 30) throw new Error(`Instagram processing still ${st.status_code} after 10 min (container ${containerId})`);
      if (i % 3 === 0) onStep(`processing (${st.status_code ?? '?'})`);
      await sleep(20_000);
    }
    const pub = await graph<{id: string}>('POST', `${ig}/media_publish`, {creation_id: containerId});
    const info = await graph<{permalink?: string}>('GET', pub.id, {fields: 'permalink'}).catch(() => ({}) as {permalink?: string});
    return {containerId, mediaId: pub.id, permalink: info.permalink};
  } finally {
    if (r2Key) await remove(r2Key).catch(() => undefined);
  }
}

export const r2KeyFor = (date: string, file: string) => `reels/${date}/${path.basename(file)}`;
