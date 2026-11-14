/**
 * YouTube numbers for the learning loop.
 *   Data API videos.list statistics      — real-time views / likes / comments
 *   Analytics API v2 reports (dimensions=video) — watch time, average view %, shares, subscribers (lags ~2-3 days)
 *   Analytics API audience retention (elapsedVideoTimeRatio) — one video per call
 * Docs (checked 2026-11-14): https://developers.google.com/youtube/analytics/reference/reports/query
 *   and https://developers.google.com/youtube/analytics/channel_reports (top videos: maxResults ≤ 200 + sort;
 *   `video` filter takes up to 500 ids; retention takes a single id).
 */
import {accessToken} from './youtube';

const API = 'https://youtubeanalytics.googleapis.com/v2/reports';

async function report(params: Record<string, string>): Promise<{headers: string[]; rows: (string | number)[][]}> {
  const res = await fetch(`${API}?${new URLSearchParams({ids: 'channel==MINE', ...params})}`, {headers: {Authorization: `Bearer ${await accessToken()}`}});
  const body = (await res.json()) as {columnHeaders?: {name: string}[]; rows?: (string | number)[][]; error?: {message?: string}};
  if (!res.ok) throw new Error(`YouTube Analytics ${res.status}: ${body.error?.message ?? 'error'}`);
  return {headers: (body.columnHeaders ?? []).map((h) => h.name), rows: body.rows ?? []};
}

export type LiveStats = {views: number; likes: number; comments: number; publishedAt?: string; privacy?: string};

export async function liveStats(ids: string[]): Promise<Record<string, LiveStats>> {
  const out: Record<string, LiveStats> = {};
  for (let i = 0; i < ids.length; i += 50) {
    const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics,status,snippet&id=${ids.slice(i, i + 50).join(',')}`, {
      headers: {Authorization: `Bearer ${await accessToken()}`},
    });
    if (!res.ok) throw new Error(`YouTube videos.list ${res.status}`);
    const j = (await res.json()) as {
      items?: {id: string; statistics: {viewCount?: string; likeCount?: string; commentCount?: string}; status?: {privacyStatus?: string}; snippet?: {publishedAt?: string}}[];
    };
    for (const it of j.items ?? []) {
      out[it.id] = {
        views: Number(it.statistics.viewCount ?? 0),
        likes: Number(it.statistics.likeCount ?? 0),
        comments: Number(it.statistics.commentCount ?? 0),
        publishedAt: it.snippet?.publishedAt,
        privacy: it.status?.privacyStatus,
      };
    }
  }
  return out;
}

export type VideoAnalytics = {
  views: number;
  minutesWatched: number;
  avgViewDurationSec: number;
  avgViewPct: number;
  likes: number;
  comments: number;
  shares: number;
  subsGained: number;
};

const METRICS = ['views', 'estimatedMinutesWatched', 'averageViewDuration', 'averageViewPercentage', 'likes', 'comments', 'shares', 'subscribersGained'];

/** Lifetime-to-date analytics per video (rows only for videos that already have processed data). */
export async function videoAnalytics(ids: string[], startDate: string, endDate: string): Promise<Record<string, VideoAnalytics>> {
  const out: Record<string, VideoAnalytics> = {};
  for (let i = 0; i < ids.length; i += 200) {
    const r = await report({
      startDate,
      endDate,
      metrics: METRICS.join(','),
      dimensions: 'video',
      filters: `video==${ids.slice(i, i + 200).join(',')}`,
      sort: '-views',
      maxResults: '200',
    });
    for (const row of r.rows) {
      const v = Object.fromEntries(r.headers.map((h, k) => [h, row[k]]));
      out[String(v.video)] = {
        views: Number(v.views),
        minutesWatched: Number(v.estimatedMinutesWatched),
        avgViewDurationSec: Number(v.averageViewDuration),
        avgViewPct: Number(v.averageViewPercentage),
        likes: Number(v.likes),
        comments: Number(v.comments),
        shares: Number(v.shares),
        subsGained: Number(v.subscribersGained),
      };
    }
  }
  return out;
}

export type Retention = {
  /** audienceWatchRatio at 0%, 10%, 25%, 50%, 75%, 100% of the video (1.0 = everyone who started). */
  points: Record<string, number>;
  /** YouTube's comparison vs. similar videos at 25% (0.5 = typical). */
  relativeAt25?: number;
};

export async function retention(id: string, startDate: string, endDate: string): Promise<Retention | undefined> {
  const r = await report({startDate, endDate, metrics: 'audienceWatchRatio,relativeRetentionPerformance', dimensions: 'elapsedVideoTimeRatio', filters: `video==${id}`});
  if (!r.rows.length) return undefined;
  const rows = r.rows.map((row) => ({t: Number(row[0]), watch: Number(row[1]), rel: Number(row[2])}));
  const at = (t: number) => rows.reduce((best, x) => (Math.abs(x.t - t) < Math.abs(best.t - t) ? x : best), rows[0]);
  const points: Record<string, number> = {};
  for (const t of [0, 0.1, 0.25, 0.5, 0.75, 1]) points[String(t)] = Math.round(at(t).watch * 1000) / 1000;
  return {points, relativeAt25: Math.round(at(0.25).rel * 1000) / 1000};
}

export async function channelTotals(startDate: string, endDate: string): Promise<{views: number; minutesWatched: number; subsGained: number; subsLost: number} | undefined> {
  const r = await report({startDate, endDate, metrics: 'views,estimatedMinutesWatched,subscribersGained,subscribersLost'});
  const row = r.rows[0];
  return row ? {views: Number(row[0]), minutesWatched: Number(row[1]), subsGained: Number(row[2]), subsLost: Number(row[3])} : undefined;
}
