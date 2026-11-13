/**
 * Pexels API (https://www.pexels.com/api/documentation/).
 * Auth: `Authorization: <key>`. Free: 200 req/hour, 20k/month.
 * Terms: link back to Pexels and credit photographers where possible.
 */
import {z} from 'zod';
import {cachedSearch} from '../lib/cache';
import {env} from '../lib/env';
import {getJson} from '../lib/http';
import type {Candidate, MediaKind, Orientation, StockProvider} from './types';

const PhotoSchema = z.object({
  id: z.number(),
  width: z.number(),
  height: z.number(),
  url: z.string(),
  photographer: z.string().default(''),
  src: z.object({original: z.string(), large2x: z.string().optional()}),
});
const VideoSchema = z.object({
  id: z.number(),
  width: z.number(),
  height: z.number(),
  url: z.string(),
  duration: z.number().default(0),
  user: z.object({name: z.string().default('')}).partial().default({}),
  video_files: z.array(
    z.object({
      quality: z.string().nullable().optional(),
      file_type: z.string().nullable().optional(),
      width: z.number().nullable(),
      height: z.number().nullable(),
      fps: z.number().nullable().optional(),
      link: z.string(),
    }),
  ),
});
const PhotoRes = z.object({photos: z.array(z.unknown()).default([])});
const VideoRes = z.object({videos: z.array(z.unknown()).default([])});

/** Parse items one by one so a single odd item doesn't sink the search. */
function parseEach<T>(items: unknown[], schema: z.ZodType<T>): T[] {
  return items.flatMap((it) => {
    const r = schema.safeParse(it);
    return r.success ? [r.data] : [];
  });
}

/** "https://www.pexels.com/video/rain-drops-falling-2491284/" -> "rain drops falling" */
const slugText = (url: string) => (url.split('/').filter(Boolean).pop() ?? '').replace(/-?\d+$/, '').replace(/-/g, ' ');

export const pexels: StockProvider = {
  name: 'pexels',
  available: () => !!env('PEXELS_API_KEY'),
  async search(kind: MediaKind, query: string, orientation: Orientation) {
    const key = env('PEXELS_API_KEY')!;
    const base = kind === 'video' ? 'https://api.pexels.com/v1/videos/search' : 'https://api.pexels.com/v1/search';
    const url = `${base}?query=${encodeURIComponent(query)}&orientation=${orientation}&per_page=30&locale=en-US${kind === 'image' ? '&size=large' : ''}`;
    const {data, cached} = await cachedSearch(`pexels|${kind}|${orientation}|${query.toLowerCase()}`, async () => (await getJson<unknown>(url, {Authorization: key})).data);

    if (kind === 'image') {
      const photos = parseEach(PhotoRes.parse(data).photos, PhotoSchema);
      const hits: Candidate[] = photos.map((p, rank) => {
        // Pexels image URLs accept resize params; ask for a ~2560 px long edge instead of the multi-MB original.
        const long = orientation === 'landscape' ? 'w=2560' : 'h=2560';
        const scale = Math.min(1, 2560 / (orientation === 'landscape' ? p.width : p.height));
        return {
          provider: 'pexels',
          id: String(p.id),
          kind,
          pageUrl: p.url,
          author: p.photographer,
          width: p.width,
          height: p.height,
          files: [{url: `${p.src.original}?auto=compress&cs=tinysrgb&${long}`, width: Math.round(p.width * scale), height: Math.round(p.height * scale), ext: 'jpg'}],
          rank,
          text: slugText(p.url),
        };
      });
      return {hits, cached};
    }

    const videos = parseEach(VideoRes.parse(data).videos, VideoSchema);
    const hits: Candidate[] = videos.map((v, rank) => ({
      provider: 'pexels',
      id: String(v.id),
      kind,
      pageUrl: v.url,
      author: v.user.name ?? '',
      width: v.width,
      height: v.height,
      duration: v.duration,
      files: v.video_files
        .filter((f) => f.width && f.height && (f.file_type ?? 'video/mp4').includes('mp4'))
        .map((f) => ({url: f.link, width: f.width!, height: f.height!, fps: f.fps ?? undefined, ext: 'mp4'})),
      rank,
      text: slugText(v.url),
    }));
    for (const h of hits) h.previewUrl = [...h.files].sort((a, b) => a.width * a.height - b.width * b.height)[0]?.url;
    return {hits: hits.filter((h) => h.files.length), cached};
  },
};
