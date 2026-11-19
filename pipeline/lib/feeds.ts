/**
 * Tiny RSS 2.0 / Atom reader (no dependencies). Good enough for news and trend
 * feeds: title, link, date, summary per item.
 */
import {getText} from './http';

export type FeedItem = {title: string; link: string; date?: Date; summary: string; extra: Record<string, string[]>};

const ENTITIES: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Text content of an XML fragment: CDATA unwrapped, tags stripped, entities decoded, whitespace collapsed. */
export function xmlText(s: string): string {
  const unwrapped = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  // Entity-decode first so escaped HTML (Atom `type="html"`) can be stripped too.
  return decodeEntities(decodeEntities(unwrapped).replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

const tagRe = (tag: string) => new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi');

function first(block: string, tags: string[]): string {
  for (const t of tags) {
    const m = tagRe(t).exec(block);
    if (m) return m[1];
  }
  return '';
}

export function parseFeed(xml: string): FeedItem[] {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? [];
  return blocks.map((b) => {
    let link = xmlText(first(b, ['link']));
    if (!link) link = /<link[^>]*href="([^"]+)"/i.exec(b)?.[1] ?? '';
    const dateStr = xmlText(first(b, ['pubDate', 'published', 'updated', 'dc:date']));
    const date = dateStr ? new Date(dateStr) : undefined;
    // Namespaced extras (e.g. Google Trends ht:approx_traffic, ht:news_item_title).
    const extra: Record<string, string[]> = {};
    for (const m of b.matchAll(/<(ht:[a-z_]+)>([\s\S]*?)<\/\1>/gi)) {
      (extra[m[1]] ??= []).push(xmlText(m[2]));
    }
    return {
      title: xmlText(first(b, ['title'])),
      link: decodeEntities(link),
      date: date && !Number.isNaN(date.getTime()) ? date : undefined,
      summary: xmlText(first(b, ['description', 'summary', 'content'])).slice(0, 600),
      extra,
    };
  });
}

export async function fetchFeed(url: string): Promise<FeedItem[]> {
  return parseFeed(await getText(url, {Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml'}));
}
