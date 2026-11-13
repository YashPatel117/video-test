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

/** GET JSON with timeout + retries on 429 / 5xx / network errors. */
export async function getJson<T>(url: string, headers: Record<string, string> = {}, tries = 4): Promise<{data: T; headers: Headers}> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, {headers: {'User-Agent': UA, Accept: 'application/json', ...headers}, signal: AbortSignal.timeout(30_000)});
      if (res.ok) return {data: (await res.json()) as T, headers: res.headers};
      const body = await res.text();
      if (res.status === 429 || res.status >= 500) {
        lastErr = new HttpError(res.status, url, body);
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1500 * attempt);
        continue;
      }
      throw new HttpError(res.status, url, body);
    } catch (e) {
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw e;
      lastErr = e;
      await sleep(1500 * attempt);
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
export async function download(url: string, dest: string, tries = 3): Promise<number> {
  fs.mkdirSync(path.dirname(dest), {recursive: true});
  const tmp = `${dest}.part`;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, {headers: {'User-Agent': UA}, signal: AbortSignal.timeout(180_000)});
      if (!res.ok || !res.body) throw new HttpError(res.status, url, await res.text().catch(() => ''));
      await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), fs.createWriteStream(tmp));
      fs.renameSync(tmp, dest);
      return fs.statSync(dest).size;
    } catch (e) {
      lastErr = e;
      fs.rmSync(tmp, {force: true});
      if (e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429) break;
      await sleep(2000 * attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
