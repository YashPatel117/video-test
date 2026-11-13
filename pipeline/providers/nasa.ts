/**
 * NASA Image and Video Library (https://images.nasa.gov) — no API key.
 *   search:   https://images-api.nasa.gov/search?q=&media_type=video|image
 *   files:    item.href → collection.json (list of renditions + metadata.json)
 *   metadata: metadata.json (EXIF/QuickTime: dimensions, duration, rights)
 *
 * Usage rules (nasa.gov/nasa-brand-center/images-and-media): NASA media is generally not
 * copyrighted; credit NASA; never imply endorsement; NASA insignia/logos are not public domain;
 * identifiable people need care; third-party material is copyrighted. So we skip logo /
 * portrait / third-party items and penalize talking-head content.
 */
import {z} from 'zod';
import {cachedSearch} from '../lib/cache';
import {getJson} from '../lib/http';
import type {Candidate, MediaFile, MediaKind, Orientation, StockProvider} from './types';

const SearchRes = z.object({
  collection: z.object({
    items: z
      .array(
        z.object({
          href: z.string(),
          data: z.array(
            z.object({
              nasa_id: z.string(),
              title: z.string().default(''),
              center: z.string().optional(),
              description: z.string().optional(),
              keywords: z.array(z.string()).optional(),
              secondary_creator: z.string().optional(),
              photographer: z.string().optional(),
              media_type: z.string(),
            }),
          ),
        }),
      )
      .default([]),
  }),
});

/** Never use these (rights / insignia / people). */
const BLOCK = /\b(logo|insignia|emblem|meatball|patch|official portrait|portrait|headshot|crew photo|mugshot|nft)\b/i;
/** Likely talking heads, briefings or graphics-heavy edits — poor B-roll. */
const TALKY = /\b(interview|briefing|press conference|news conference|town hall|podcast|panel|discussion|webinar|lecture|talk|q&a|live|broadcast|update|event|ceremony|reel)\b/i;
/** Likely clean visuals. */
const BROLL = /\b(b-roll|broll|animation|visualization|visualisation|time-?lapse|footage|flyover|fly-?through|simulation|render|clip)\b/i;
const THIRD_PARTY = /©|copyright|all rights reserved/i;

const MAX_DETAIL = 12; // resolve files/metadata for the top N hits only
const https = (u: string) => u.replace(/^http:\/\//, 'https://');

type Meta = Record<string, unknown>;
const numOf = (m: Meta, keys: string[]) => {
  for (const k of keys) {
    const n = Number(m[k]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
};
/** "0:01:44", "1:02:03", "12.5 s" → seconds */
function durationOf(m: Meta): number {
  const raw = String(m['QuickTime:Duration'] ?? m['QuickTime:TrackDuration'] ?? m['QuickTime:MediaDuration'] ?? '');
  const hms = raw.match(/^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/);
  if (hms) return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
  const s = raw.match(/^([\d.]+)\s*s$/);
  return s ? Number(s[1]) : 0;
}
function rightsText(m: Meta): string {
  return Object.entries(m)
    .filter(([k]) => /copyright|rights|usageterms/i.test(k))
    .map(([, v]) => String(v))
    .join(' ');
}

async function detail(item: z.infer<typeof SearchRes>['collection']['items'][number], kind: MediaKind, rank: number): Promise<Candidate | undefined> {
  const d = item.data[0];
  const text = `${d.title} ${(d.keywords ?? []).join(' ')}`;
  if (BLOCK.test(text) || THIRD_PARTY.test(d.description ?? '')) return undefined;

  const {data: list} = await getJson<string[]>(https(item.href));
  const files = list.map(https);
  const metaUrl = files.find((f) => f.endsWith('/metadata.json'));
  const meta: Meta = metaUrl ? (await getJson<Meta>(metaUrl).catch(() => ({data: {} as Meta}))).data : {};
  const rights = rightsText(meta);
  if (rights && THIRD_PARTY.test(rights) && !/nasa|public domain/i.test(rights)) return undefined;

  const w = numOf(meta, ['QuickTime:ImageWidth', 'QuickTime:SourceImageWidth', 'File:ImageWidth', 'EXIF:ExifImageWidth', 'EXIF:ImageWidth']);
  const h = numOf(meta, ['QuickTime:ImageHeight', 'QuickTime:SourceImageHeight', 'File:ImageHeight', 'EXIF:ExifImageHeight', 'EXIF:ImageHeight']);
  if (!w || !h) return undefined;

  let renditions: MediaFile[] = [];
  if (kind === 'video') {
    // ~large is the full frame size at a lower bitrate (capped at 1920 long edge); ~medium ≈ 1280.
    const fit = (edge: number) => {
      const s = Math.min(1, edge / Math.max(w, h));
      return {width: Math.round(w * s), height: Math.round(h * s)};
    };
    const large = files.find((f) => /~large\.mp4$/.test(f));
    const medium = files.find((f) => /~medium\.mp4$/.test(f));
    const orig = files.find((f) => /~orig\.mp4$/.test(f));
    if (large) renditions.push({url: large, ...fit(1920), ext: 'mp4'});
    else if (orig && Math.max(w, h) <= 1920) renditions.push({url: orig, width: w, height: h, ext: 'mp4'});
    if (medium) renditions.push({url: medium, ...fit(1280), ext: 'mp4'});
  } else {
    const orig = files.find((f) => /~orig\.(jpe?g|png)$/i.test(f));
    if (orig) renditions = [{url: orig, width: w, height: h, ext: orig.toLowerCase().endsWith('.png') ? 'png' : 'jpg'}];
  }
  if (!renditions.length) return undefined;

  const duration = kind === 'video' ? durationOf(meta) : undefined;
  // Fold content hints into the rank so the shared scorer prefers clean B-roll.
  let adj = rank;
  if (kind === 'video') {
    if (TALKY.test(text)) adj += 15;
    if (BROLL.test(text)) adj -= 4;
    if (duration && duration > 600) adj += 8; // long uploads are usually briefings
  }
  return {
    provider: 'nasa',
    id: d.nasa_id,
    kind,
    pageUrl: `https://images.nasa.gov/details/${encodeURIComponent(d.nasa_id)}`,
    author: d.secondary_creator || d.photographer || (d.center ? `NASA/${d.center}` : 'NASA'),
    width: w,
    height: h,
    duration,
    files: renditions,
    rank: Math.max(0, adj),
    skipIntroSec: kind === 'video' ? 6 : 0,
    previewUrl: kind === 'video' ? files.find((f) => /~mobile\.mp4$/.test(f)) ?? files.find((f) => /~small\.mp4$/.test(f)) ?? files.find((f) => /~medium\.mp4$/.test(f)) : undefined,
    text: `${d.title} ${(d.keywords ?? []).join(' ')} ${(d.description ?? '').slice(0, 400)}`,
    rejectFaces: true,
  };
}

export const nasa: StockProvider = {
  name: 'nasa',
  available: () => true,
  async search(kind: MediaKind, query: string, _orientation: Orientation) {
    const url = `https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=${kind}&page_size=40`;
    // Cache the fully resolved candidates (search + per-item files/metadata) for 24 h.
    const {data, cached} = await cachedSearch(`nasa|${kind}|${query.toLowerCase()}`, async () => {
      const res = SearchRes.parse((await getJson<unknown>(url)).data);
      const items = res.collection.items.filter((it) => it.data[0]?.media_type === kind).slice(0, MAX_DETAIL);
      const out: Candidate[] = [];
      for (let i = 0; i < items.length; i += 4) {
        const batch = await Promise.all(items.slice(i, i + 4).map((it, j) => detail(it, kind, i + j).catch(() => undefined)));
        out.push(...batch.filter((c): c is Candidate => !!c));
      }
      return out;
    });
    return {hits: data, cached};
  },
};
