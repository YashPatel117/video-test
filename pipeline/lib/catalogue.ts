/**
 * Image catalogue: real, licence-checked images found for the research stage's imageIdeas, written to <run>/images.json.
 * The planner sees their titles and picks exact ones (visual.pick), instead of guessing search words.
 */
import path from 'node:path';
import {commons} from '../providers/commons';
import {met} from '../providers/met';
import {providerContext, type Candidate} from '../providers/types';
import {writeJsonAtomic} from './fsx';
import {readJson} from './run';
import type {ContentType} from './runs';

export type Catalogue = Record<string, Candidate>;
export const cataloguePath = (runDir: string) => path.join(runDir, 'images.json');
export const readCatalogue = (runDir: string): Catalogue => readJson<Catalogue>(cataloguePath(runDir)) ?? {};
export const catalogueId = (c: Pick<Candidate, 'provider' | 'id'>) => `${c.provider}-${c.id}`;

const PER_IDEA = 7;
const MAX = 110;

export async function buildCatalogue(runDir: string, contentType: ContentType, queries: string[], log: (m: string) => void): Promise<Catalogue> {
  providerContext.contentType = contentType;
  const perQuery: Candidate[][] = [];
  const titles = new Set<string>();
  for (const q of [...new Set(queries.map((x) => x.trim()).filter(Boolean))]) {
    let added = 0;
    const found: Candidate[] = [];
    perQuery.push(found);
    const category = /^category:/i.test(q);
    const limit = category ? 14 : PER_IDEA;
    for (const p of [commons, met]) {
      if (!p.available() || (p === met && (category || added >= 3))) continue;
      try {
        for (const c of (await p.search('image', q, 'landscape')).hits) {
          // "X (cropped)" is the same photo again.
          const title = (c.text ?? '').toLowerCase().replace(/\(cropped\)|\d+|\b(jpe?g|png)\b|\W+/g, ' ').trim();
          if (added >= limit) break;
          if (/\(cropped\)/i.test(c.text ?? '') || titles.has(title)) continue;
          titles.add(title);
          found.push(c);
          added++;
        }
      } catch (e) {
        log(`  ${p.name} "${q}": ${(e as Error).message.slice(0, 120)}`);
      }
    }
    log(`  images "${q}": ${added}`);
  }
  // Taken in turns, so the size limit never drops the last searches completely.
  const out: Catalogue = {};
  for (let i = 0; perQuery.some((f) => i < f.length); i++) for (const f of perQuery) if (f[i] && Object.keys(out).length < MAX) out[catalogueId(f[i])] = f[i];
  writeJsonAtomic(cataloguePath(runDir), out);
  return out;
}

/** One line per image for the planner prompt. */
export const catalogueLines = (cat: Catalogue) =>
  Object.entries(cat)
    .map(([id, c]) => `${id} | ${(c.text ?? '').replace(/\s+(jpe?g|png)$/i, '').slice(0, 90)} | ${c.width}x${c.height}`)
    .join('\n');
