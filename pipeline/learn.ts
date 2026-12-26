/**
 * Stage 10 — learn (ROADMAP Phase 8). Closes the loop from YouTube back into planning.
 *
 * 1. Every run: pulls numbers for every uploaded video → data/analytics.json
 *      live stats (Data API) + watch time / average view % / shares / subs (Analytics API, ~2-3 day lag)
 *      + audience retention for videos with enough views, joined with what we made (format, hook, palette,
 *      voice, music, caption style, topic source, length).
 * 2. Weekly (or --insights): aggregates by each variable and asks `claude -p` (INSIGHTS_MODEL, default sonnet,
 *    no tools) to write data/insights.md — what works, what to avoid, the next experiment. With too little data
 *    it writes an "explore" brief instead of guessing. The planner (plan.ts) and topic picker read insights.md.
 *
 * Never fails the daily run for an analytics problem (logs a warning, exits 0).
 * Usage: npm run stage:learn -- [--date D] [--insights] [--days 7] [--min-videos 3]
 */
import fs from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './lib/fsx';
import {FPS, layoutSegments, longSegments, shortSegments} from '../remotion/src/lib/timeline';
import {channelTotals, liveStats, retention, videoAnalytics, type LiveStats, type Retention, type VideoAnalytics} from './lib/analytics';
import {runClaude} from './lib/claude';
import {ROOT, createLogger, parseArgs, resolveRun, todayLocal} from './lib/cli';
import {env} from './lib/env';
import {readHistory} from './lib/history';
import {loadForRender, readJson, voiceManifestPath, type VoiceManifest} from './lib/run';
import {channel, listRuns, runDirOf} from './lib/runs';
import {useYoutubeChannel, youtubeConfigured} from './lib/youtube';

export const ANALYTICS_FILE = path.join(ROOT, 'data', 'analytics.json');
export const INSIGHTS_FILE = path.join(ROOT, 'data', 'insights.md');

export type VideoRecord = {
  videoId: string;
  date: string;
  channel?: string;
  runId?: string;
  contentType?: string;
  lang?: string;
  key: string; // long | short id
  kind: 'long' | 'short';
  title: string;
  topic: string;
  format?: string;
  hook: string;
  palette?: string;
  voice?: string;
  mood?: string;
  captionStyle?: string;
  topicSource?: string;
  durationSec?: number;
  url: string;
  stats?: LiveStats;
  analytics?: VideoAnalytics;
  retention?: Retention;
};
export type AnalyticsFile = {
  updatedAt: string;
  channel?: {last28: {views: number; minutesWatched: number; subsGained: number; subsLost: number}};
  videos: Record<string, VideoRecord>;
};

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toLocaleDateString('en-CA');

/** Every uploaded video, joined with how it was made. */
function collectVideos(): VideoRecord[] {
  const hist = new Map(readHistory().runs.map((r) => [r.runId ?? r.date, r]));
  const out: VideoRecord[] = [];
  for (const meta of listRuns()) {
    const dir = runDirOf(meta.channel, meta.id);
    const date = meta.date;
    const up = readJson<{youtube?: Record<string, {videoId: string; url: string}>}>(path.join(dir, 'upload.json'));
    if (!up?.youtube || !Object.keys(up.youtube).length || !fs.existsSync(path.join(dir, 'plan.json'))) continue;
    let plan;
    try {
      plan = loadForRender(path.join(dir, 'plan.json'), () => {}).plan;
    } catch {
      continue;
    }
    const h = hist.get(meta.id);
    const spoken = readJson<VoiceManifest>(voiceManifestPath(dir));
    const topicSource = readJson<{source?: {source: string}; pickedBy?: string}>(path.join(dir, 'topic.json'));
    for (const [key, v] of Object.entries(up.youtube)) {
      const short = plan.shorts.find((s) => s.id === key);
      const frames = key === 'long' ? layoutSegments(longSegments(plan), FPS).durationInFrames : short ? layoutSegments(shortSegments(plan, key), FPS).durationInFrames : 0;
      out.push({
        videoId: v.videoId,
        date,
        channel: meta.channel,
        runId: meta.id,
        contentType: meta.contentType,
        lang: meta.lang,
        key,
        kind: key === 'long' ? 'long' : 'short',
        title: key === 'long' ? plan.long.title : short?.title ?? key,
        topic: plan.topic,
        format: plan.format ?? h?.format,
        hook: key === 'long' ? plan.scenes[0]?.narration ?? '' : short?.hook ?? '',
        palette: plan.style.palette,
        voice: spoken?.speaker ?? plan.voice.voiceId,
        mood: plan.music.mood,
        captionStyle: plan.style.captionStyle,
        topicSource: topicSource?.source?.source ?? topicSource?.pickedBy,
        durationSec: frames ? Math.round(frames / FPS) : undefined,
        url: v.url,
      });
    }
  }
  return out;
}

async function pull(log: ReturnType<typeof createLogger>): Promise<AnalyticsFile> {
  const prev = readJson<AnalyticsFile>(ANALYTICS_FILE);
  const vids = collectVideos();
  const file: AnalyticsFile = {updatedAt: new Date().toISOString(), channel: prev?.channel, videos: {}};
  if (!vids.length) {
    log.info('learn: no uploaded videos yet');
    return file;
  }
  const ids = vids.map((v) => v.videoId);
  const end = todayLocal();
  const start = vids.map((v) => v.date).sort()[0];

  const stats = await liveStats(ids);
  let an: Record<string, VideoAnalytics> = {};
  try {
    an = await videoAnalytics(ids, start, end);
  } catch (e) {
    log.warn(`learn: analytics report failed (${(e as Error).message}) — enable "YouTube Analytics API" in Google Cloud; using live stats only`);
  }
  try {
    const c = await channelTotals(daysAgo(28), end);
    if (c) file.channel = {last28: c};
  } catch {
    // keep previous
  }
  let retentionCalls = 0;
  for (const v of vids) {
    const rec: VideoRecord = {...v, stats: stats[v.videoId], analytics: an[v.videoId] ?? prev?.videos[v.videoId]?.analytics};
    // Retention needs some audience to mean anything; refresh it for recent videos only (one API call each).
    const old = prev?.videos[v.videoId]?.retention;
    if ((rec.analytics?.views ?? 0) >= 20 && retentionCalls < 40 && v.date >= daysAgo(45)) {
      try {
        rec.retention = (await retention(v.videoId, v.date, end)) ?? old;
        retentionCalls++;
      } catch {
        rec.retention = old;
      }
    } else rec.retention = old;
    file.videos[v.videoId] = rec;
  }
  const withAn = Object.values(file.videos).filter((v) => v.analytics).length;
  const views = Object.values(file.videos).reduce((n, v) => n + (v.stats?.views ?? 0), 0);
  log.info(`learn: ${vids.length} videos · ${views} views total · ${withAn} with analytics · ${retentionCalls} retention curves`);
  return file;
}

// ---------------------------------------------------------------- insights
type Agg = {n: number; views: number; medianViews: number; avgViewPct?: number; avgRet25?: number};

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : undefined);

function aggregate(vs: VideoRecord[], by: (v: VideoRecord) => string | undefined): Record<string, Agg> {
  const groups = new Map<string, VideoRecord[]>();
  for (const v of vs) {
    const k = by(v);
    if (k) groups.set(k, [...(groups.get(k) ?? []), v]);
  }
  return Object.fromEntries(
    [...groups].map(([k, g]) => [
      k,
      {
        n: g.length,
        views: g.reduce((s, v) => s + (v.stats?.views ?? 0), 0),
        medianViews: median(g.map((v) => v.stats?.views ?? 0)),
        avgViewPct: avg(g.flatMap((v) => (v.analytics ? [v.analytics.avgViewPct] : []))),
        avgRet25: avg(g.flatMap((v) => (v.retention ? [v.retention.points['0.25'] * 100] : []))),
      },
    ]),
  );
}

const hookStyle = (h: string) => (/\?\s*$/.test(h.trim()) || /\?/.test(h.split(/[.!]/)[0] ?? '') ? 'question' : /\d/.test(h) ? 'number/fact' : /^(what if|imagine)/i.test(h) ? 'what-if' : 'statement');

function buildSummary(file: AnalyticsFile) {
  const vs = Object.values(file.videos);
  const summarize = (kind: 'long' | 'short') => {
    const g = vs.filter((v) => v.kind === kind);
    return {
      count: g.length,
      byContentType: aggregate(g, (v) => v.contentType),
      byLanguage: aggregate(g, (v) => v.lang),
      byFormat: aggregate(g, (v) => v.format),
      byHookStyle: aggregate(g, (v) => hookStyle(v.hook)),
      byPalette: aggregate(g, (v) => v.palette),
      byVoice: aggregate(g, (v) => v.voice),
      byMusic: aggregate(g, (v) => v.mood),
      byCaptionStyle: aggregate(g, (v) => v.captionStyle),
      byTopicSource: aggregate(g, (v) => v.topicSource),
      byLength: aggregate(g, (v) => (v.durationSec === undefined ? undefined : kind === 'long' ? (v.durationSec < 420 ? '<7 min' : v.durationSec < 540 ? '7-9 min' : '9+ min') : v.durationSec < 40 ? '<40 s' : '40-60 s')),
      videos: g
        .map((v) => ({
          date: v.date,
          contentType: v.contentType,
          lang: v.lang,
          title: v.title,
          hook: v.hook,
          format: v.format,
          views: v.stats?.views ?? 0,
          likes: v.stats?.likes ?? 0,
          avgViewPct: v.analytics?.avgViewPct,
          avgViewDurationSec: v.analytics?.avgViewDurationSec,
          retention: v.retention?.points,
          subsGained: v.analytics?.subsGained,
        }))
        .sort((a, b) => b.views - a.views),
    };
  };
  return {channel: file.channel, long: summarize('long'), shorts: summarize('short')};
}

async function writeInsights(file: AnalyticsFile, log: ReturnType<typeof createLogger>, days: number, minVideos: number) {
  const vs = Object.values(file.videos);
  const mature = vs.filter((v) => v.date <= daysAgo(2)); // numbers settle after ~48 h
  const summary = buildSummary(file);
  const header = `<!-- generated by pipeline/learn.ts on ${todayLocal()} from data/analytics.json — regenerated weekly -->\n`;

  if (mature.length < minVideos) {
    // Not enough signal: explore deliberately instead of over-fitting to noise.
    const md = `${header}# Channel insights (${todayLocal()})

**Status: exploring** — only ${mature.length} video(s) are older than 2 days (need ${minVideos}+ before patterns mean anything).

Until then, the planner should **maximise variety** so future comparisons are possible:
- Rotate formats (top-N, explainer, story, myth-vs-fact, comparison, timeline) — avoid repeating the last run's.
- Alternate hook styles across the 3-4 Shorts of each run: one question, one surprising number/fact, one bold statement.
- Rotate palette, caption style, voice and music mood (see recent runs).
- Keep Shorts at 30-45 s and put the payoff in the first 2 s.

Current numbers: ${vs.length} videos, ${vs.reduce((n, v) => n + (v.stats?.views ?? 0), 0)} views total.
${vs
  .sort((a, b) => (b.stats?.views ?? 0) - (a.stats?.views ?? 0))
  .slice(0, 8)
  .map((v) => `- ${v.date} ${v.kind} "${v.title}" — ${v.stats?.views ?? 0} views${v.analytics ? `, ${v.analytics.avgViewPct.toFixed(0)}% viewed` : ''}`)
  .join('\n')}
`;
    fs.writeFileSync(INSIGHTS_FILE, md);
    log.info(`learn: wrote ${path.relative(ROOT, INSIGHTS_FILE)} (exploring — ${mature.length} mature videos)`);
    return;
  }

  const prompt = `You analyse a faceless YouTube channel that publishes space-science, history and news / current-affairs videos in English and Hindi (each run: one long video of 6-10 min + 3-4 Shorts), all made by an automated pipeline.
Below are aggregated performance numbers (views from the Data API; avgViewPct / retention from YouTube Analytics where available; retention values are % of starting viewers still watching at that point of the video).

Write data/insights.md for the script planner, in Markdown, max 350 words:
# Channel insights (<date>)
## What works  — 3-5 bullets, each citing the numbers and sample size (n=) behind it
## What to avoid — 2-4 bullets with numbers
## Next experiment — ONE concrete variable to test in the next runs (e.g. hook style in Shorts, format, length) and how
## Confidence — one line: how much data, what is still noise
Rules: only claim a pattern when n ≥ 3 per group AND the difference is large (≥ 30% in median views or ≥ 10 points in view %); otherwise say it is unclear. Separate long videos and Shorts. Compare content types (space / history / news) and languages (en / hi) when there is data: which earns the most views and watch time is the most important question for the channel owner. Never suggest clickbait, misleading titles or repeating the same template every day (YouTube penalises mass-produced content). Output only the Markdown.

Date: ${todayLocal()} (looking at the last ${days} days of changes, all-time data below)
DATA:
${JSON.stringify(summary, null, 1)}`;
  const res = await runClaude(prompt, {tools: [], model: env('INSIGHTS_MODEL') ?? 'sonnet', timeoutMs: 8 * 60_000});
  const md = res.text.replace(/^```(?:markdown|md)?\s*/i, '').replace(/```\s*$/, '').trim();
  fs.writeFileSync(INSIGHTS_FILE, `${header}${md}\n`);
  log.info(`learn: wrote ${path.relative(ROOT, INSIGHTS_FILE)} (claude, ${mature.length} mature videos)`);
}

async function main() {
  const args = parseArgs();
  const {runDir, meta} = resolveRun(args);
  const log = createLogger(path.join(runDir, 'log.txt'));
  useYoutubeChannel(channel(meta.channel).youtube);
  if (!youtubeConfigured()) {
    log.warn('learn: skipped — YouTube credentials not set (docs/UPLOADS.md)');
    return;
  }
  const days = Number(args.days ?? 7);
  try {
    const file = await pull(log);
    fs.mkdirSync(path.dirname(ANALYTICS_FILE), {recursive: true});
    writeJsonAtomic(ANALYTICS_FILE, file);
    log.info(`learn: wrote ${path.relative(ROOT, ANALYTICS_FILE)}`);

    const age = fs.existsSync(INSIGHTS_FILE) ? (Date.now() - fs.statSync(INSIGHTS_FILE).mtimeMs) / 86_400_000 : Infinity;
    if (args.insights || age >= days) await writeInsights(file, log, days, Number(args['min-videos'] ?? 3));
    else log.info(`learn: insights are ${age.toFixed(1)} days old — next refresh in ${(days - age).toFixed(1)} days (--insights to force)`);
  } catch (e) {
    // The learning loop must never block publishing.
    log.warn(`learn: ${(e as Error).message}`);
  }
}

main().catch((e) => {
  console.error(`learn failed: ${(e as Error).message}`);
  process.exit(1);
});
