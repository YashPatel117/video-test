/**
 * Shared cache across runs (gitignored):
 *   cache/search/<hash>.json   API search responses, reused for 24 h (Pixabay requires caching ≥24 h)
 *   cache/files/<name>         downloaded media, reused forever (pruned by age)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CACHE_DIR = path.join(process.cwd(), 'cache');
const SEARCH_TTL_MS = 24 * 60 * 60 * 1000;

const hash = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

export async function cachedSearch<T>(key: string, fetcher: () => Promise<T>): Promise<{data: T; cached: boolean}> {
  const file = path.join(CACHE_DIR, 'search', `${hash(key)}.json`);
  if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < SEARCH_TTL_MS) {
    return {data: JSON.parse(fs.readFileSync(file, 'utf8')).data as T, cached: true};
  }
  const data = await fetcher();
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify({key, at: new Date().toISOString(), data}));
  return {data, cached: false};
}

export const cachedFilePath = (name: string) => path.join(CACHE_DIR, 'files', name.replace(/[^a-zA-Z0-9._-]/g, '_'));

/** Hard-link (or copy) a cached file into the run dir. */
export function placeFile(src: string, dest: string) {
  fs.mkdirSync(path.dirname(dest), {recursive: true});
  fs.rmSync(dest, {force: true});
  try {
    fs.linkSync(src, dest);
  } catch {
    fs.copyFileSync(src, dest);
  }
}

/** Deletes cached files not touched for `days` days. */
export function pruneCache(days = 21): number {
  let removed = 0;
  for (const sub of ['search', 'files']) {
    const dir = path.join(CACHE_DIR, sub);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (Date.now() - fs.statSync(p).mtimeMs > days * 86_400_000) {
        fs.rmSync(p, {force: true});
        removed++;
      }
    }
  }
  return removed;
}
