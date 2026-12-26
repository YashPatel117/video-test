/**
 * Openverse (WordPress Foundation) — no key. Searches millions of openly licensed images (Flickr, museums,
 * Wikimedia, …). Only licenses allowing commercial use AND modification (license_type=commercial,modification):
 * CC0, PDM, CC BY, CC BY-SA. Attribution goes to the credits.
 *
 * Docs: https://api.openverse.org/v1/ (anonymous requests are rate-limited; results cached 24 h).
 * Note (2026-11-15): the API answered HTTP 504 during development — this provider is skipped when it fails.
 */
import {cachedSearch} from '../lib/cache';
import {HttpError, getJson} from '../lib/http';
import type {Candidate, MediaKind, Orientation, StockProvider} from './types';

type OvImage = {
  id: string;
  title?: string;
  foreign_landing_url: string;
  url: string;
  creator?: string;
  license: string;
  license_version?: string;
  width?: number | null;
  height?: number | null;
  source?: string;
  tags?: {name: string}[];
  mature?: boolean;
};

// Openverse is often slow / down: one quick try per search, and after 2 failures it is skipped for the rest of the run.
let failures = 0;

export const openverse: StockProvider = {
  name: 'openverse',
  available: () => failures < 2,
  async search(kind: MediaKind, query: string, orientation: Orientation) {
    if (kind !== 'image') return {hits: [], cached: false};
    const params = new URLSearchParams({
      q: query,
      license_type: 'commercial,modification',
      page_size: '20',
      mature: 'false',
      aspect_ratio: orientation === 'portrait' ? 'tall' : 'wide',
      size: 'large',
    });
    let res;
    try {
      res = await cachedSearch(`openverse|${orientation}|${query.toLowerCase()}`, async () => (await getJson<{results: OvImage[]}>(`https://api.openverse.org/v1/images/?${params}`, {}, 1, 12_000)).data);
    } catch (e) {
      // 429 = the day's anonymous searches (10) are used up: no point in asking again in this run.
      failures += e instanceof HttpError && e.status === 429 ? 2 : 1;
      throw e;
    }
    const {data, cached} = res;
    const hits: Candidate[] = (data.results ?? []).flatMap((r, rank) => {
      if (r.mature || !r.url || !/^(cc0|pdm|by|by-sa)$/i.test(r.license)) return [];
      const w = r.width ?? 0;
      const h = r.height ?? 0;
      if (w && h && Math.max(w, h) < 1000) return [];
      const lic = r.license.toLowerCase() === 'pdm' ? 'Public domain' : r.license.toLowerCase() === 'cc0' ? 'CC0' : `CC ${r.license.toUpperCase()} ${r.license_version ?? ''}`.trim();
      return [
        {
          provider: 'openverse' as const,
          id: r.id,
          kind: 'image' as const,
          pageUrl: r.foreign_landing_url,
          author: `${(r.creator || 'unknown').slice(0, 80)} (${lic})`,
          width: w || 1600,
          height: h || 1000,
          files: [{url: r.url, width: w || 1600, height: h || 1000, ext: /\.png($|\?)/i.test(r.url) ? 'png' : 'jpg'}],
          rank,
          text: [r.title, ...(r.tags ?? []).map((t) => t.name)].filter(Boolean).join(' '),
        },
      ];
    });
    return {hits, cached};
  },
};
