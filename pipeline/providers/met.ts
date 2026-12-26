/**
 * The Metropolitan Museum of Art — Open Access (no key). Public-domain artworks only (isPublicDomain), CC0.
 * Great for history: paintings, prints, manuscripts, maps, artefacts.
 *
 * Docs (checked 2026-11-15): https://metmuseum.github.io/ — /public/collection/v1/search was retired on 2026-10-01;
 * /public/collection/v1.1/search is paginated (offset / limit) and returns objectIDs; details via /v1/objects/<id>.
 * Objects have no pixel size in the API; images are large scans, so a nominal size is used for ranking.
 */
import {cachedSearch} from '../lib/cache';
import {getJson} from '../lib/http';
import {providerContext, type Candidate, type MediaKind, type Orientation, type StockProvider} from './types';

const BASE = 'https://collectionapi.metmuseum.org/public/collection';

type MetObject = {
  objectID: number;
  isPublicDomain: boolean;
  primaryImage: string;
  title: string;
  artistDisplayName?: string;
  objectDate?: string;
  culture?: string;
  objectName?: string;
  tags?: {term: string}[] | null;
  objectURL: string;
};

export const met: StockProvider = {
  name: 'met',
  // Art and artefacts fit history; not space footage.
  available: () => ['history', 'society'].includes(providerContext.contentType),
  async search(kind: MediaKind, query: string, _orientation: Orientation) {
    if (kind !== 'image') return {hits: [], cached: false};
    const {data, cached} = await cachedSearch(`met|${query.toLowerCase()}`, async () => {
      const s = await getJson<{total: number; objectIDs: number[] | null}>(`${BASE}/v1.1/search?hasImages=true&limit=20&q=${encodeURIComponent(query)}`);
      const ids = (s.data.objectIDs ?? []).slice(0, 12);
      const objs: MetObject[] = [];
      for (const id of ids) {
        try {
          objs.push((await getJson<MetObject>(`${BASE}/v1/objects/${id}`)).data);
        } catch {
          // skip broken objects
        }
      }
      return objs;
    });
    const hits: Candidate[] = data.flatMap((o, rank) => {
      if (!o.isPublicDomain || !o.primaryImage) return [];
      const who = o.artistDisplayName || o.culture || 'unknown artist';
      return [
        {
          provider: 'met' as const,
          id: String(o.objectID),
          kind: 'image' as const,
          pageUrl: o.objectURL,
          author: `${who}${o.objectDate ? `, ${o.objectDate}` : ''} (Public domain, The Met)`,
          width: 2400,
          height: 1800,
          files: [{url: o.primaryImage, width: 2400, height: 1800, ext: 'jpg'}],
          rank,
          text: [o.title, o.objectName, o.culture, ...(o.tags ?? []).map((t) => t.term)].filter(Boolean).join(' '),
        },
      ];
    });
    return {hits, cached};
  },
};
