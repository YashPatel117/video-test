/**
 * Stage 1 — topic. Gathers candidates from trend + news feeds, keeps on-niche
 * ones, drops repeats of data/history.json, and picks one → runs/<date>/topic.json.
 *
 * Sources (no keys): Google Trends daily RSS (US, IN), NASA news RSS, ScienceDaily,
 * Reddit top-of-day RSS for niche subs. Plus YouTube mostPopular (Science & Tech)
 * when YT_API_KEY is set. Feeds are configured per niche in pipeline/niches.ts.
 *
 * No Claude call here: the research stage picks from the top candidates and researches the choice in one call.
 *
 * The run's content type (run.json) chooses the sources + pick rules (pipeline/niches.ts). Manual runs (topicInput in
 * run.json, or --topic) skip the feeds: the typed scenario becomes the topic and the research stage digs in.
 *
 * Usage: npm run stage:topic -- --run <channel>/<id> [--topic "manual topic"] [--force]
 * Env:   YT_API_KEY (optional)
 */
import fs from 'node:fs';
import path from 'node:path';
import {createLogger, parseArgs, resolveRun} from './lib/cli';
import {env} from './lib/env';
import {fetchFeed, type FeedItem} from './lib/feeds';
import {findRepeat, similarity} from './lib/history';
import {getJson} from './lib/http';
import {openAreasFor} from './lib/variety';
import {keywordHits, nicheConfig, type NicheConfig} from './niches';

export type Candidate = {
  title: string;
  summary: string;
  source: string;
  url: string;
  date?: string;
  score: number;
  hits: string[];
  /** Set when the feed is about one area of life. */
  area?: string;
  /** Other sources that carry the same story. */
  alsoIn?: string[];
};

export type TopicFile = {
  date: string;
  niche: string;
  contentType?: string;
  lang?: string;
  /** What the video is about (one line). */
  topic: string;
  /** The specific angle / question the video answers. */
  angle: string;
  why: string;
  /** The area this video belongs to (niches.ts), set by the research stage. */
  area?: string;
  pickedBy: 'manual' | 'claude' | 'score' | 'evergreen';
  source?: Candidate;
  candidates: Candidate[];
  errors: string[];
};

const DAY = 86_400_000;

/** Wikipedia "On this day" (REST, no key): anniversaries of notable events → feed items. */
async function onThisDay(urlTemplate: string): Promise<FeedItem[]> {
  const now = new Date();
  const url = urlTemplate.replace('{MM}', String(now.getMonth() + 1).padStart(2, '0')).replace('{DD}', String(now.getDate()).padStart(2, '0'));
  const {data} = await getJson<{events?: {text: string; year: number; pages?: {title: string; extract?: string; content_urls?: {desktop?: {page?: string}}}[]}[]}>(url);
  return (data.events ?? []).map((e) => ({
    title: `${e.year}: ${e.text}`,
    link: e.pages?.[0]?.content_urls?.desktop?.page ?? '',
    summary: (e.pages?.[0]?.extract ?? '').slice(0, 400),
    extra: {},
  }));
}

async function gatherFeeds(cfg: NicheConfig, log: (m: string) => void, errors: string[]): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const results = await Promise.allSettled(cfg.feeds.map(async (f) => ({f, items: f.kind === 'onthisday' ? await onThisDay(f.url) : await fetchFeed(f.url)})));
  results.forEach((r, i) => {
    const f = cfg.feeds[i];
    if (r.status === 'rejected') {
      errors.push(`${f.id}: ${(r.reason as Error).message.slice(0, 160)}`);
      return;
    }
    let kept = 0;
    for (const it of r.value.items) {
      // Google Trends items are bare search terms — the news headlines carry the story.
      const news = it.extra['ht:news_item_title'] ?? [];
      const text = `${it.title} ${news.join(' ')} ${f.niche ? it.summary : ''}`;
      const hits = keywordHits(cfg, text);
      if (!f.niche && hits.length === 0) continue;
      const maxAge = f.maxAgeDays ?? 7;
      if (it.date && Date.now() - it.date.getTime() > maxAge * DAY) continue;
      const ageDays = it.date ? (Date.now() - it.date.getTime()) / DAY : maxAge / 2;
      const traffic = Number((it.extra['ht:approx_traffic']?.[0] ?? '').replace(/[^0-9]/g, '')) || 0;
      const score = f.weight * (1 + Math.min(hits.filter((h) => h !== '*').length, 4) * 0.25) * Math.max(0.4, 1 - ageDays / maxAge) + (traffic ? Math.log10(traffic) * 0.2 : 0);
      out.push({
        title: news.length ? `${it.title} — ${news[0]}` : it.title,
        summary: (news.slice(1, 3).join(' · ') || it.summary).slice(0, 300),
        source: f.id,
        url: it.link,
        date: it.date?.toISOString(),
        score: Math.round(score * 100) / 100,
        hits,
        area: f.area,
      });
      kept++;
    }
    log(`  ${f.id}: ${r.value.items.length} items, ${kept} on-niche`);
  });
  return out;
}

type YtList = {items?: {id: string; snippet: {title: string; description: string; channelTitle: string; publishedAt: string}}[]};

async function gatherYouTube(cfg: NicheConfig, log: (m: string) => void, errors: string[]): Promise<Candidate[]> {
  const key = env('YT_API_KEY');
  if (!key) {
    log('  youtube: skipped (set YT_API_KEY to include YouTube mostPopular)');
    return [];
  }
  const out: Candidate[] = [];
  for (const region of ['IN', 'US']) {
    const url =
      `https://www.googleapis.com/youtube/v3/videos?part=snippet&chart=mostPopular&maxResults=50&regionCode=${region}` +
      (cfg.youtubeCategory ? `&videoCategoryId=${cfg.youtubeCategory}` : '') +
      `&key=${encodeURIComponent(key)}`;
    try {
      const {data} = await getJson<YtList>(url);
      let kept = 0;
      for (const v of data.items ?? []) {
        const hits = keywordHits(cfg, `${v.snippet.title} ${v.snippet.description.slice(0, 300)}`);
        if (!hits.length) continue;
        out.push({
          title: v.snippet.title,
          summary: v.snippet.description.slice(0, 300),
          source: `youtube:${region}`,
          url: `https://www.youtube.com/watch?v=${v.id}`,
          date: v.snippet.publishedAt,
          score: 1.3 * (1 + Math.min(hits.length, 4) * 0.25),
          hits,
        });
        kept++;
      }
      log(`  youtube:${region}: ${data.items?.length ?? 0} videos, ${kept} on-niche`);
    } catch (e) {
      errors.push(`youtube:${region}: ${(e as Error).message.slice(0, 160)}`);
    }
  }
  return out;
}

/** Merge near-duplicate stories across sources (boosts the survivor). */
function cluster(cands: Candidate[]): Candidate[] {
  const sorted = [...cands].sort((a, b) => b.score - a.score);
  const kept: Candidate[] = [];
  for (const c of sorted) {
    const same = kept.find((k) => similarity(k.title, c.title) >= 0.6);
    if (!same) {
      kept.push({...c});
      continue;
    }
    if (same.source !== c.source && !(same.alsoIn ?? []).includes(c.source)) {
      same.alsoIn = [...(same.alsoIn ?? []), c.source];
      same.score = Math.round((same.score + c.score * 0.5) * 100) / 100;
    }
  }
  return kept.sort((a, b) => b.score - a.score);
}

async function main() {
  const args = parseArgs();
  const {date, runDir, meta} = resolveRun(args);
  const out = path.join(runDir, 'topic.json');
  const log = createLogger(path.join(runDir, 'log.txt'));
  const niche = meta.contentType;
  const cfg = nicheConfig(meta.contentType);
  const manual = typeof args.topic === 'string' ? args.topic : meta.topicInput;

  if (fs.existsSync(out) && !args.force && typeof args.topic !== 'string') {
    const t = JSON.parse(fs.readFileSync(out, 'utf8')) as TopicFile;
    log.info(`topic: kept existing ${path.relative(process.cwd(), out)} → "${t.topic}" (--force to pick again)`);
    return;
  }

  const base = {date, niche, contentType: meta.contentType, lang: meta.lang, candidates: [] as Candidate[], errors: [] as string[]};
  let result: TopicFile | undefined;

  if (manual) {
    // The research stage expands the scenario into facts + sources.
    result = {...base, topic: manual, angle: typeof args.angle === 'string' ? args.angle : '', why: 'set manually', pickedBy: 'manual'};
  } else {
    log.info(`topic: gathering ${meta.contentType} candidates (${meta.lang})`);
    const open = openAreasFor(cfg.areas, meta.id, {channel: meta.channel, contentType: meta.contentType});
    const resting = cfg.areas.filter((a) => !open.includes(a));
    if (resting.length) log.info(`topic: resting after recent videos: ${resting.join(', ')}`);
    const raw = [...(await gatherFeeds({...cfg, feeds: cfg.feeds.filter((f) => !f.area || open.includes(f.area))}, log.info, base.errors)), ...(await gatherYouTube(cfg, log.info, base.errors))];
    for (const e of base.errors) log.warn(`topic source failed: ${e}`);
    const fresh = cluster(raw).filter((c) => !findRepeat(c.title, 120, 0.6, meta.contentType, meta.id));
    const seen: Record<string, number> = {};
    const top = fresh.filter((c) => (seen[c.source] = (seen[c.source] ?? 0) + 1) <= (cfg.perFeed ?? Infinity)).slice(0, 40);
    base.candidates = top;
    log.info(`topic: ${raw.length} on-niche items → ${fresh.length} distinct new stories`);

    // The best-scored story is only a placeholder: the research stage chooses among the candidates in the same call.
    result = top.length
      ? {...base, topic: top[0].title, angle: '', why: `highest score (${top[0].score})`, pickedBy: 'score', source: top[0]}
      : (() => {
          const idea = cfg.evergreen.find((t) => !findRepeat(t, 365, 0.6, meta.contentType, meta.id)) ?? cfg.evergreen[0];
          log.warn('topic: no usable candidates; using an evergreen idea');
          return {...base, topic: idea, angle: '', why: 'no fresh candidates', pickedBy: 'evergreen' as const};
        })();
  }

  const rep = findRepeat(`${result.topic} ${result.angle}`, 120, 0.6, meta.contentType, meta.id);
  if (rep) log.warn(`topic: similar to ${rep.date} "${rep.title}"`);

  fs.mkdirSync(runDir, {recursive: true});
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  log.info(`topic: "${result.topic}" (${result.pickedBy}${result.source ? `, from ${result.source.source}` : ''})`);
  if (result.angle) log.info(`  angle: ${result.angle}`);
  log.info(`topic: wrote ${path.relative(process.cwd(), out)}`);
}

main().catch((e) => {
  console.error(`topic failed: ${(e as Error).message}`);
  process.exit(1);
});
