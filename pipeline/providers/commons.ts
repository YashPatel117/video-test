/**
 * Wikimedia Commons (MediaWiki API) — no API key. Photos only.
 * Only licenses that allow commercial use AND modification are accepted:
 * public domain, CC0, CC BY, CC BY-SA (attribution added to credits). NC / ND / unclear → skipped,
 * as are files flagged with trademark / personality-rights restrictions.
 *
 * Wikimedia's User-Agent policy asks for contact info: set WIKIMEDIA_CONTACT in .env
 * (an email or URL you choose); otherwise a generic UA is sent.
 */
import {z} from 'zod';
import {cachedSearch} from '../lib/cache';
import {env} from '../lib/env';
import {getJson} from '../lib/http';
import {providerContext, type Candidate, type MediaKind, type Orientation, type StockProvider} from './types';

const Meta = z.record(z.string(), z.object({value: z.unknown()}).partial());
const Page = z.object({
  pageid: z.number(),
  title: z.string(),
  index: z.number().optional(),
  imageinfo: z
    .array(
      z.object({
        url: z.string(),
        width: z.number(),
        height: z.number(),
        mime: z.string().optional(),
        thumburl: z.string().optional(),
        thumbwidth: z.number().optional(),
        thumbheight: z.number().optional(),
        descriptionurl: z.string(),
        extmetadata: Meta.optional(),
      }),
    )
    .optional(),
});
const Res = z.object({query: z.object({pages: z.record(z.string(), z.unknown())}).optional()});

const OK_LICENSE = /^(pd|cc0|public domain|cc-by(-sa)?(-\d(\.\d)?)?|cc by(-sa)? \d(\.\d)?)/i;
const BAD_LICENSE = /\b(nc|nd|non-?commercial|no-?deriv|fair use|copyrighted)\b/i;
const NOT_BROLL = /\b(diagram|chart|graph|map|logo|icon|symbol|flag|coat of arms|seal|schematic|plot|table|svg|screenshot|stamp|poster|cover|signature|portrait)\b/i;

const strip = (html: unknown) =>
  String(html ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export const commons: StockProvider = {
  name: 'commons',
  available: () => true,
  async search(kind: MediaKind, query: string, _orientation: Orientation) {
    if (kind !== 'image') return {hits: [], cached: false};
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: `${query} filetype:bitmap`,
      gsrlimit: '40',
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: '2560',
      iiextmetadatafilter: 'LicenseShortName|License|Artist|Restrictions|UsageTerms',
    });
    const contact = env('WIKIMEDIA_CONTACT');
    const headers = {'User-Agent': `auto-video-channel/0.1 (${contact ?? 'local educational video pipeline'})`};
    const {data, cached} = await cachedSearch(`commons|image|${query.toLowerCase()}`, async () => (await getJson<unknown>(`https://commons.wikimedia.org/w/api.php?${params}`, headers)).data);

    const pages = Object.values(Res.parse(data).query?.pages ?? {})
      .map((p) => Page.safeParse(p))
      .flatMap((r) => (r.success ? [r.data] : []))
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

    const hits: Candidate[] = pages.flatMap((p, rank) => {
      const ii = p.imageinfo?.[0];
      if (!ii || !/image\/(jpeg|png|webp)/.test(ii.mime ?? '')) return [];
      const m = ii.extmetadata ?? {};
      const license = `${strip(m.License?.value)} ${strip(m.LicenseShortName?.value)}`.trim();
      if (!OK_LICENSE.test(strip(m.License?.value) || strip(m.LicenseShortName?.value)) || BAD_LICENSE.test(license)) return [];
      if (/trademark|personality/i.test(strip(m.Restrictions?.value))) return [];
      // Space wants B-roll; history / news want maps, portraits, posters, documents too.
      const archive = providerContext.contentType !== 'space';
      if (!archive && NOT_BROLL.test(p.title)) return [];
      if (/\b(logo|icon|coat of arms|signature|flag)\b/i.test(p.title)) return [];
      const ratio = ii.width / ii.height;
      // Skip panoramas / strips that crop badly in either format (old images are often smaller: allow 800 px).
      if (ratio > 2.4 || ratio < 0.45 || Math.max(ii.width, ii.height) < (archive ? 800 : 1280)) return [];
      const useThumb = ii.thumburl && ii.thumbwidth && ii.thumbheight && ii.thumbwidth < ii.width;
      const file = useThumb
        ? {url: ii.thumburl!, width: ii.thumbwidth!, height: ii.thumbheight!, ext: ii.mime === 'image/png' ? 'png' : 'jpg'}
        : {url: ii.url, width: ii.width, height: ii.height, ext: ii.mime === 'image/png' ? 'png' : 'jpg'};
      const artist = strip(m.Artist?.value).slice(0, 80) || 'unknown';
      const lic = strip(m.LicenseShortName?.value) || 'see source';
      return [
        {
          provider: 'commons' as const,
          id: String(p.pageid),
          kind: 'image' as const,
          pageUrl: ii.descriptionurl,
          author: `${artist} (${lic})`,
          width: ii.width,
          height: ii.height,
          files: [file],
          rank,
          text: p.title.replace(/^File:/, '').replace(/[_.-]/g, ' '),
        },
      ];
    });
    return {hits, cached};
  },
};
