import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const UA = 'auto-video-channel/0.1 (+local pipeline)';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class HttpError extends Error {
  constructor(
    public status: number,
    public url: string,
    body: string,
  ) {
    super(`HTTP ${status} for ${redact(url)}: ${body.slice(0, 200)}`);
  }
}

/** Never print API keys that travel in query strings. */
export const redact = (url: string) => url.replace(/([?&]key=)[^&]+/i, '$1***');

/** Longest wait a server may ask of a search. Openverse once said "retry in 23.5 hours", which froze every run. */
export const MAX_RETRY_AFTER_SEC = 120;

/** GET JSON with timeout + retries on 429 / 5xx / network errors. Asked to wait longer than that, it gives up at once. */
export async function getJson<T>(url: string, headers: Record<string, string> = {}, tries = 4, timeoutMs = 30_000): Promise<{data: T; headers: Headers}> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, {headers: {'User-Agent': UA, Accept: 'application/json', ...headers}, signal: AbortSignal.timeout(timeoutMs)});
      if (res.ok) return {data: (await res.json()) as T, headers: res.headers};
      const body = await res.text();
      if (res.status === 429 || res.status >= 500) {
        lastErr = new HttpError(res.status, url, body);
        const retryAfter = Number(res.headers.get('retry-after'));
        if (retryAfter > MAX_RETRY_AFTER_SEC) break;
        if (attempt < tries) await sleep(retryAfter > 0 ? retryAfter * 1000 : 1500 * attempt);
        continue;
      }
      throw new HttpError(res.status, url, body);
    } catch (e) {
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw e;
      lastErr = e;
      if (attempt < tries) await sleep(1500 * attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** GET text (RSS / HTML) with timeout + retries on 429 / 5xx / network errors. */
export async function getText(url: string, headers: Record<string, string> = {}, tries = 3): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, {headers: {'User-Agent': UA, ...headers}, signal: AbortSignal.timeout(30_000)});
      const body = await res.text();
      if (res.ok) return body;
      lastErr = new HttpError(res.status, url, body);
      if (res.status !== 429 && res.status < 500) throw lastErr;
    } catch (e) {
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw e;
      lastErr = e;
    }
    await sleep(1500 * attempt);
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** Streams a URL to `dest` (atomic: temp file then rename). Returns bytes written. */
/** Wikimedia asks for a descriptive User-Agent with contact info and rate-limits anonymous-looking clients. */
export function uaFor(url: string): string {
  const contact = process.env.WIKIMEDIA_CONTACT?.trim();
  return /wikimedia\.org|wikipedia\.org/.test(url) ? `auto-video-channel/0.1 (${contact || 'local educational video pipeline'})` : UA;
}

/** Streams a URL to `dest` (atomic: temp file then rename). Returns bytes written.
 *  429 / 5xx: waits (Retry-After if given, else 10 s, 20 s, 40 s …) and retries. */
export async function download(url: string, dest: string, tries = 4): Promise<number> {
  const wikimedia = /upload\.wikimedia\.org/.test(url);
  // One file at a time, with a gap, keeps us under Wikimedia's limit; when hit, it asks for a 10-minute pause.
  if (wikimedia) await sleep(1500);
  fs.mkdirSync(path.dirname(dest), {recursive: true});
  const tmp = `${dest}.${process.pid}.part`; // two runs may fetch the same file
  let lastErr: unknown;
  for (let attempt = 1; attempt <= tries; attempt++) {
    let wait = 2000 * attempt;
    try {
      const res = await fetch(url, {headers: {'User-Agent': uaFor(url)}, signal: AbortSignal.timeout(180_000)});
      if (!res.ok || !res.body) {
        if (res.status === 429 || res.status >= 500) {
          const ra = Number(res.headers.get('retry-after'));
          wait = Number.isFinite(ra) && ra > 0 ? Math.min(ra, wikimedia ? 660 : 120) * 1000 : 10_000 * 2 ** (attempt - 1);
        }
        throw new HttpError(res.status, url, await res.text().catch(() => ''));
      }
      await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), fs.createWriteStream(tmp));
      fs.renameSync(tmp, dest);
      return fs.statSync(dest).size;
    } catch (e) {
      lastErr = e;
      fs.rmSync(tmp, {force: true});
      if (e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429) break;
      if (attempt < tries) await sleep(wait);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
