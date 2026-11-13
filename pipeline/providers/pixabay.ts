/**
 * Pixabay API (https://pixabay.com/api/docs/). Key travels as `?key=`.
 * Limits: 100 requests / 60 s; search results must be cached for 24 h (lib/cache does that);
 * media must be downloaded, not hotlinked. Free API images max out at 1280 px wide
 * (largeImageURL), so Pexels is preferred for stills.
 *
 * NOTE: field names follow Pixabay's long-standing public response format; parsing
 * is lenient (per-item safeParse) — verify against a live response once a key exists.
 */
import {z} from 'zod';
import {cachedSearch} from '../lib/cache';
import {env} from '../lib/env';
import {getJson} from '../lib/http';
import type {Candidate, MediaFile, MediaKind, Orientation, StockProvider} from './types';

const ImageHit = z.object({
  id: z.number(),
  pageURL: z.string(),
  user: z.string().default(''),
  tags: z.string().default(''),
  imageWidth: z.number(),
  imageHeight: z.number(),
  largeImageURL: z.string(),
});
const Rendition = z.object({url: z.string(), width: z.number(), height: z.number(), size: z.number().optional()});
const VideoHit = z.object({
  id: z.number(),
  pageURL: z.string(),
  user: z.string().default(''),
  tags: z.string().default(''),
  duration: z.number().default(0),
  videos: z.record(z.string(), z.unknown()),
});
const Res = z.object({hits: z.array(z.unknown()).default([])});

export const pixabay: StockProvider = {
  name: 'pixabay',
  available: () => !!env('PIXABAY_API_KEY'),
  async search(kind: MediaKind, query: string, orientation: Orientation) {
    const key = env('PIXABAY_API_KEY')!;
    const q = encodeURIComponent(query.slice(0, 100));
    const url =
      kind === 'video'
        ? `https://pixabay.com/api/videos/?key=${key}&q=${q}&video_type=film&safesearch=true&per_page=30`
        : `https://pixabay.com/api/?key=${key}&q=${q}&image_type=photo&orientation=${orientation === 'landscape' ? 'horizontal' : 'vertical'}&safesearch=true&per_page=30&min_width=1280`;
    const {data, cached} = await cachedSearch(`pixabay|${kind}|${orientation}|${query.toLowerCase()}`, async () => (await getJson<unknown>(url)).data);
    const raw = Res.parse(data).hits;

    if (kind === 'image') {
      const hits: Candidate[] = raw.flatMap((it, rank) => {
        const r = ImageHit.safeParse(it);
        if (!r.success) return [];
        const h = r.data;
        // largeImageURL is scaled to max 1280 px on the long edge.
        const scale = Math.min(1, 1280 / Math.max(h.imageWidth, h.imageHeight));
        const file: MediaFile = {url: h.largeImageURL, width: Math.round(h.imageWidth * scale), height: Math.round(h.imageHeight * scale), ext: 'jpg'};
        return [{provider: 'pixabay', id: String(h.id), kind, pageUrl: h.pageURL, author: h.user, width: file.width, height: file.height, files: [file], rank, text: h.tags}];
      });
      return {hits, cached};
    }

    const hits: Candidate[] = raw.flatMap((it, rank) => {
      const r = VideoHit.safeParse(it);
      if (!r.success) return [];
      const h = r.data;
      const files: MediaFile[] = Object.values(h.videos).flatMap((v) => {
        const f = Rendition.safeParse(v);
        return f.success && f.data.url && f.data.width > 0 ? [{url: f.data.url, width: f.data.width, height: f.data.height, bytes: f.data.size, ext: 'mp4'}] : [];
      });
      if (!files.length) return [];
      const biggest = files.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
      const smallest = files.reduce((a, b) => (b.width * b.height < a.width * a.height ? b : a));
      return [{provider: 'pixabay', id: String(h.id), kind, pageUrl: h.pageURL, author: h.user, width: biggest.width, height: biggest.height, duration: h.duration, files, rank, text: h.tags, previewUrl: smallest.url}];
    });
    return {hits, cached};
  },
};
