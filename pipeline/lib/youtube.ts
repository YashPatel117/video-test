/**
 * YouTube Data API v3 client (no SDK): OAuth refresh, resumable videos.insert,
 * thumbnails.set, videos.update (privacy).
 *
 * Docs (checked 2026-11-14):
 *   resumable upload  https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
 *   videos.insert     https://developers.google.com/youtube/v3/docs/videos/insert  (Video Uploads bucket, 100/day)
 *   thumbnails.set    https://developers.google.com/youtube/v3/docs/thumbnails/set (≈50 units, ≤ 50 MB jpeg/png)
 * Unverified API projects (created after 2020-07-28): uploads are locked to PRIVATE until the project passes
 * the free YouTube API audit — and the lock is not lifted retroactively.
 */
import fs from 'node:fs';
import {Readable} from 'node:stream';
import {env} from './env';

/** youtube: upload / update / thumbnails; force-ssl: comments (replies, Short → long-video comment); analytics: learning loop. */
export const YT_SCOPES = [
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
];

/** Scopes the stored refresh token actually has (to tell the user when a reconnect is needed). */
export async function grantedScopes(): Promise<string[]> {
  const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${await accessToken()}`);
  const j = (await r.json()) as {scope?: string};
  return (j.scope ?? '').split(' ').filter(Boolean);
}
export const canComment = async () => (await grantedScopes()).includes('https://www.googleapis.com/auth/youtube.force-ssl');
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Credentials prefix of the channel being worked on (data/channels.json "youtube"): "YT" → YT_CLIENT_ID,
 * YT_CLIENT_SECRET, YT_REFRESH_TOKEN; a second channel can use e.g. "YT2".
 */
let prefix = 'YT';
export function useYoutubeChannel(credPrefix: string) {
  if (credPrefix !== prefix) cached = undefined;
  prefix = credPrefix;
}
export const ytEnv = (name: 'CLIENT_ID' | 'CLIENT_SECRET' | 'REFRESH_TOKEN') => env(`${prefix}_${name}`);
export const youtubeConfigured = () => Boolean(ytEnv('CLIENT_ID') && ytEnv('CLIENT_SECRET') && ytEnv('REFRESH_TOKEN'));

let cached: {token: string; exp: number} | undefined;
/** Forget the cached access token (after the refresh token changed). */
export const resetYoutubeToken = () => void (cached = undefined);

export async function accessToken(): Promise<string> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      client_id: ytEnv('CLIENT_ID') ?? '',
      client_secret: ytEnv('CLIENT_SECRET') ?? '',
      refresh_token: ytEnv('REFRESH_TOKEN') ?? '',
      grant_type: 'refresh_token',
    }),
  });
  const body = (await res.json()) as {access_token?: string; expires_in?: number; error?: string; error_description?: string};
  if (!res.ok || !body.access_token) {
    const hint = body.error === 'invalid_grant' ? ' — refresh token expired/revoked: run `npm run auth:youtube` again (and set the OAuth app to "In production" so tokens stop expiring after 7 days)' : '';
    throw new Error(`YouTube token refresh failed: ${body.error ?? res.status} ${body.error_description ?? ''}${hint}`);
  }
  cached = {token: body.access_token, exp: Date.now() + (body.expires_in ?? 3600) * 1000};
  return cached.token;
}

async function apiError(res: Response): Promise<Error> {
  const text = await res.text();
  let reason = '';
  try {
    const j = JSON.parse(text) as {error?: {message?: string; errors?: {reason?: string}[]}};
    reason = `${j.error?.errors?.[0]?.reason ?? ''}: ${j.error?.message ?? ''}`;
  } catch {
    reason = text.slice(0, 300);
  }
  return new Error(`YouTube API ${res.status} ${reason}`);
}

export type VideoResource = {
  snippet: {title: string; description: string; tags?: string[]; categoryId: string; defaultLanguage?: string; defaultAudioLanguage?: string};
  status: {privacyStatus: 'private' | 'unlisted' | 'public'; selfDeclaredMadeForKids: boolean; containsSyntheticMedia?: boolean; embeddable?: boolean};
};

/** Resumable upload; resumes from the server's offset after network errors / 5xx. Returns the video id. */
export async function uploadVideo(file: string, video: VideoResource, onProgress?: (pct: number) => void): Promise<string> {
  const size = fs.statSync(file).size;
  const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(size),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify(video),
  });
  if (!init.ok) throw await apiError(init);
  const session = init.headers.get('location');
  if (!session) throw new Error('YouTube did not return an upload session URL');

  let offset = 0;
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const stream = fs.createReadStream(file, {start: offset});
      let sent = offset;
      let lastPct = -1;
      stream.on('data', (c) => {
        sent += c.length;
        const pct = Math.floor((sent / size) * 10) * 10;
        if (pct !== lastPct) onProgress?.((lastPct = pct));
      });
      const res = await fetch(session, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${await accessToken()}`,
          'Content-Type': 'video/mp4',
          'Content-Length': String(size - offset),
          ...(offset ? {'Content-Range': `bytes ${offset}-${size - 1}/${size}`} : {}),
        },
        body: Readable.toWeb(stream) as unknown as BodyInit,
        duplex: 'half',
      } as RequestInit);
      if (res.status === 200 || res.status === 201) return ((await res.json()) as {id: string}).id;
      if (res.status === 404) throw new Error('upload session expired (404) — run the upload again');
      if (res.status < 500) throw await apiError(res);
    } catch (e) {
      if (/expired|YouTube API 4/.test((e as Error).message)) throw e;
    }
    // Interrupted / 5xx: ask how much arrived, then resume from there.
    await sleep(2000 * 2 ** (attempt - 1));
    const st = await fetch(session, {
      method: 'PUT',
      headers: {Authorization: `Bearer ${await accessToken()}`, 'Content-Length': '0', 'Content-Range': `bytes */${size}`},
    });
    if (st.status === 200 || st.status === 201) return ((await st.json()) as {id: string}).id;
    if (st.status !== 308) throw await apiError(st);
    const range = st.headers.get('range'); // e.g. "bytes=0-999999"
    offset = range ? Number(range.split('-')[1]) + 1 : 0;
  }
  throw new Error('YouTube upload failed after 6 attempts');
}

export async function setThumbnail(videoId: string, jpeg: string): Promise<void> {
  const res = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`, {
    method: 'POST',
    headers: {Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'image/jpeg'},
    body: fs.readFileSync(jpeg),
  });
  if (!res.ok) throw await apiError(res);
}

const WRITABLE_STATUS = ['embeddable', 'license', 'publicStatsViewable', 'selfDeclaredMadeForKids', 'containsSyntheticMedia'];
const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));

export async function setPrivacy(videoId: string, privacyStatus: 'private' | 'unlisted' | 'public'): Promise<void> {
  // videos.update replaces the whole `status` part, so read it first and change only privacyStatus.
  const get = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=status&id=${encodeURIComponent(videoId)}`, {
    headers: {Authorization: `Bearer ${await accessToken()}`},
  });
  if (!get.ok) throw await apiError(get);
  const item = ((await get.json()) as {items?: {status: Record<string, unknown>}[]}).items?.[0];
  if (!item) throw new Error(`video ${videoId} not found`);
  const res = await fetch('https://www.googleapis.com/youtube/v3/videos?part=status', {
    method: 'PUT',
    headers: {Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({id: videoId, status: {...pick(item.status, WRITABLE_STATUS), privacyStatus}}),
  });
  if (!res.ok) throw await apiError(res);
}

/** Replaces only the description; title, tags, category and languages are read first and sent back unchanged. */
export async function setDescription(videoId: string, description: string): Promise<void> {
  const get = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${encodeURIComponent(videoId)}`, {headers: {Authorization: `Bearer ${await accessToken()}`}});
  if (!get.ok) throw await apiError(get);
  const item = ((await get.json()) as {items?: {snippet: Record<string, unknown>}[]}).items?.[0];
  if (!item) throw new Error(`video ${videoId} not found`);
  const res = await fetch('https://www.googleapis.com/youtube/v3/videos?part=snippet', {
    method: 'PUT',
    headers: {Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({id: videoId, snippet: {...pick(item.snippet, ['title', 'tags', 'categoryId', 'defaultLanguage', 'defaultAudioLanguage']), description}}),
  });
  if (!res.ok) throw await apiError(res);
}
