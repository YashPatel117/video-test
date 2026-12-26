/**
 * Content Factory dashboard — local web UI for the pipeline (ROADMAP Phase 7).
 *   npm run dashboard  →  http://localhost:4000   (bound to 127.0.0.1 only)
 *   DASHBOARD_LAN=1 in .env → also reachable from the local network (phone on the same Wi-Fi). Other devices
 *   must open the printed link once (?key=DASHBOARD_KEY, generated into .env) — it sets a cookie; requests
 *   without it get 401. This PC (loopback) never needs the key.
 *
 * - Builds dashboard/src (React) with esbuild in memory; rebuilds on change with --dev.
 * - GET  /api/runs                 runs + history + YouTube stats
 * Runs are addressed by key "<channel>/<run-id>" (lib/runs.ts), e.g. main/2026-11-15-history-hi.
 * - GET  /api/run/:ch/:id          aggregated live state of one run
 * - GET  /api/run/:ch/:id/player   plan + captions + durations for the in-browser Remotion Player
 * - GET  /api/events?run=ch/id     Server-Sent Events: state on every file change in the run folder
 * - GET  /api/queue               the continuous-run list; changed with the queue-* actions
 * - GET  /api/system               schedule, disk, credentials (configured yes/no — never values)
 * - POST /api/action               {run, action: new|resume|stage|stop|upload|publish, stage?, fresh?, skipUpload?, autoPublish?,
 *                                   channel?, type?, lang?, topic?}   ("new" creates the run and returns its key)
 * - GET  /media/:ch/:id/<path>     files of the run (Range support for video/audio)
 * Actions call the same scripts as the CLI (`daily`, `upload`), detached, logged to <run>/daily.out.
 */
import * as esbuild from 'esbuild';
import {spawn, spawnSync} from 'node:child_process';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {FPS, layoutSegments, longSegments, shortSegments} from '../remotion/src/lib/timeline';
import {ROOT, loadPlan, todayLocal} from '../pipeline/lib/cli';
import {env, reloadEnv} from '../pipeline/lib/env';
import {readHistory} from '../pipeline/lib/history';
import {assetsManifestPath, loadForRender, readJson, voiceManifestPath, type AssetsManifest, type MusicManifest, type VoiceManifest} from '../pipeline/lib/run';
import {activeRuns, runLock} from '../pipeline/lib/lanes';
import {stopRun} from '../pipeline/lib/proc';
import {editQueue, newItem, parseMix, queueRunner, readQueue, removeItem, retryItems, statusOfRun, waitingForReview} from '../pipeline/lib/queue';
import {CONTENT_TYPES, LANGS, channel, channels, createRun, listRuns, readRunMeta, runDirOf, runKey, type ContentType, type Lang} from '../pipeline/lib/runs';
import {STAGES, readStatus, renderProgressPath, type RenderProgress, type RunStatus, type StageName} from '../pipeline/lib/status';
import {accessToken, canComment, resetYoutubeToken, youtubeConfigured} from '../pipeline/lib/youtube';
import {countWords} from '../pipeline/schema';
import {setEnvValue} from '../pipeline/lib/envfile';

const PORT = Number(process.env.DASHBOARD_PORT ?? 4000);
const LAN = /^(1|true|yes)$/i.test(env('DASHBOARD_LAN') ?? '');
const LAN_KEY = LAN ? (env('DASHBOARD_KEY') ?? newLanKey()) : '';
const KEY_COOKIE = 'cf_key';
function newLanKey(): string {
  const k = randomBytes(18).toString('base64url');
  setEnvValue('DASHBOARD_KEY', k);
  return k;
}
const isLoopback = (a?: string) => !!a && (a === '::1' || a.startsWith('127.') || a.startsWith('::ffff:127.'));
const sameKey = (k?: string | null) => {
  if (!k || !LAN_KEY) return false;
  const a = Buffer.from(k);
  const b = Buffer.from(LAN_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
};
const cookieKey = (req: http.IncomingMessage) =>
  /(?:^|;\s*)cf_key=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
const RUNS = path.join(ROOT, 'runs');
const DEV = process.argv.includes('--dev');
const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
/** "ch/id" → run folder (validated: no traversal). */
const runDirFromKey = (key: string): string | undefined => {
  const m = /^([a-z0-9_-]+)\/(\d{4}-\d{2}-\d{2}[a-z0-9-]*)$/i.exec(key);
  return m ? runDirOf(m[1], m[2]) : undefined;
};

// ---------------------------------------------------------------- bundle
let bundle = {js: '', css: '', error: ''};
async function build() {
  try {
    const r = await esbuild.build({
      entryPoints: [path.join(ROOT, 'dashboard', 'src', 'main.tsx')],
      bundle: true,
      write: false,
      format: 'esm',
      target: 'es2022',
      jsx: 'automatic',
      minify: !DEV,
      sourcemap: DEV ? 'inline' : false,
      define: {'process.env.NODE_ENV': DEV ? '"development"' : '"production"'},
      loader: {'.json': 'json'},
      outdir: 'out',
      logLevel: 'silent',
    });
    bundle = {
      js: r.outputFiles.find((f) => f.path.endsWith('.js'))?.text ?? '',
      css: r.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? '',
      error: '',
    };
    console.log(`dashboard: bundled (${(bundle.js.length / 1e6).toFixed(1)} MB)`);
  } catch (e) {
    bundle.error = (e as Error).message;
    console.error(`dashboard: build failed\n${bundle.error}`);
  }
}

// ---------------------------------------------------------------- run state
const exists = (p: string) => fs.existsSync(p);
const tail = (file: string, n: number): string[] => {
  if (!exists(file)) return [];
  const st = fs.statSync(file);
  const fd = fs.openSync(file, 'r');
  const len = Math.min(st.size, 64_000);
  const buf = Buffer.alloc(len);
  fs.readSync(fd, buf, 0, len, st.size - len);
  fs.closeSync(fd);
  return buf.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-n);
};

/** Stage done-ness from output files (for runs without status.json, e.g. older ones). */
function inferredDone(dir: string, upload?: {youtube?: Record<string, unknown>}): Partial<Record<StageName, boolean>> {
  return {
    topic: exists(path.join(dir, 'topic.json')),
    research: exists(path.join(dir, 'research.json')),
    plan: exists(path.join(dir, 'plan.json')),
    assets: exists(assetsManifestPath(dir)),
    voice: exists(voiceManifestPath(dir)),
    captions: exists(path.join(dir, 'captions.json')),
    music: exists(path.join(dir, 'audio', 'music.json')),
    render: exists(path.join(dir, 'out', 'long.mp4')),
    qa: exists(path.join(dir, 'qa.json')),
    upload: Boolean(upload?.youtube && Object.keys(upload.youtube).length),
    learn: Object.values(readJson<{videos: Record<string, {runId?: string}>}>(path.join(ROOT, 'data', 'analytics.json'))?.videos ?? {}).some((v) => v.runId === path.basename(dir)),
  };
}

/** Latest log line per stage → the agent's "speech bubble". */
const STAGE_PREFIX: [RegExp, StageName][] = [
  [/^(daily: ── )?topic|^\s+(nasa|sciencedaily|reddit|google-trends|youtube:[A-Z])/, 'topic'],
  [/^plan|^\s+- /, 'plan'],
  [/^assets|^\s+(s\d+|nasa|commons)/, 'assets'],
  [/^voice|tts \|/, 'voice'],
  [/^captions|whisper \|/, 'captions'],
  [/^music/, 'music'],
  [/^(render|bundl|long video|short |thumbnail|voice: \d+\/|captions: \d+ seg)/, 'render'],
  [/^qa/, 'qa'],
  [/^(upload|youtube|instagram)/, 'upload'],
  [/^learn/, 'learn'],
];
function activity(lines: string[]): Partial<Record<StageName, string>> {
  const out: Partial<Record<StageName, string>> = {};
  for (const raw of lines) {
    const line = raw.replace(/^\[[^\]]+\] (INFO|WARN|ERROR) /, '');
    for (const [re, st] of STAGE_PREFIX) if (re.test(line)) out[st] = line.trim().slice(0, 160);
  }
  return out;
}

function runState(key: string) {
  const dir = runDirFromKey(key);
  if (!dir || !exists(dir)) throw new Error(`run not found: ${key}`);
  const meta = readRunMeta(dir);
  const date = meta.date;
  const status: RunStatus = readStatus(dir, date);
  const upload = readJson<{youtube: Record<string, {videoId: string; url: string; privacy: string; thumbnail?: string}>; instagram: Record<string, unknown>}>(
    path.join(dir, 'upload.json'),
  );
  const done = inferredDone(dir, upload);
  const lock = runLock(key);
  const live = Boolean(lock);
  for (const st of STAGES) {
    const s = status.stages[st];
    if (!s || (s.state === 'pending' && !live)) status.stages[st] = {...s, state: done[st] ? 'done' : 'pending'};
    // A "running" stage whose process is gone was interrupted (old outputs may still exist — not "done").
    if (status.stages[st]?.state === 'running' && !live) Object.assign(status.stages[st]!, {state: 'failed', error: status.stages[st]!.error ?? 'interrupted'});
  }
  if (status.state === 'running' && !live) status.state = STAGES.some((s) => status.stages[s]?.state === 'failed') ? 'failed' : 'done';
  // Runs from before status.json existed: done if every stage left its output.
  if (status.state === 'idle' && STAGES.every((s) => ['done', 'skipped'].includes(status.stages[s]?.state ?? ''))) status.state = 'done';

  const topic = readJson<{topic: string; angle: string; why: string; pickedBy: string; source?: {title: string; source: string; url: string}; candidates: {title: string; source: string; score: number}[]}>(
    path.join(dir, 'topic.json'),
  );
  let plan: Record<string, unknown> | undefined;
  try {
    if (exists(path.join(dir, 'plan.json'))) {
      const p = loadPlan(path.join(dir, 'plan.json')).plan;
      const types: Record<string, number> = {};
      for (const s of p.scenes) types[s.visual.type] = (types[s.visual.type] ?? 0) + 1;
      plan = {
        title: p.long.title,
        topic: p.topic,
        format: p.format,
        palette: p.style.palette,
        voice: p.voice.voiceId,
        mood: p.music.mood,
        thumbnailText: p.long.thumbnailText,
        words: p.scenes.reduce((n, s) => n + countWords(s.narration), 0),
        sceneCount: p.scenes.length,
        types,
        hook: p.scenes[0]?.narration,
        shorts: p.shorts.map((s) => ({id: s.id, title: s.title, hook: s.hook, scenes: s.sceneIds.length})),
        scenes: p.scenes.map((s) => ({id: s.id, role: s.role, type: s.visual.type, text: s.onScreenText, chapter: s.chapter, narration: s.narration.slice(0, 180)})),
        sources: p.sources ?? [],
      };
    }
  } catch (e) {
    plan = {error: (e as Error).message};
  }
  const plannerDir = path.join(dir, 'planner');
  const plannerAttempts = exists(plannerDir) ? fs.readdirSync(plannerDir).filter((f) => f.startsWith('attempt-')).length : 0;
  const assets = readJson<AssetsManifest>(assetsManifestPath(dir));
  const voice = readJson<VoiceManifest>(voiceManifestPath(dir));
  const capQa = readJson<Record<string, {match: number; heard: string}>>(path.join(dir, 'captions.qa.json'));
  const music = readJson<MusicManifest>(path.join(dir, 'audio', 'music.json'));
  const render = readJson<RenderProgress>(renderProgressPath(dir));
  const qa = readJson<Record<string, unknown>>(path.join(dir, 'qa.json'));
  const outDir = path.join(dir, 'out');
  const outputs = exists(outDir)
    ? fs
        .readdirSync(outDir)
        .filter((f) => /\.(mp4|jpg)$/.test(f))
        .map((f) => ({name: f, size: fs.statSync(path.join(outDir, f)).size, mtime: fs.statSync(path.join(outDir, f)).mtimeMs}))
    : [];
  const log = [...tail(path.join(dir, 'log.txt'), 80)];
  const capVals = capQa ? Object.values(capQa) : [];
  const research = readJson<{summary: string; keyFacts: unknown[]; timeline: unknown[]; quotes: unknown[]; sources: {title: string; url: string; publisher?: string}[]; disputed: string[]; storyBeats: string[]}>(
    path.join(dir, 'research.json'),
  );
  return {
    key,
    date,
    meta,
    live,
    job: jobs.get(key) ?? null,
    lock: lock ?? null,
    status,
    activity: activity(log),
    topic: topic && {...topic, candidates: (topic.candidates ?? []).slice(0, 12)},
    research: research && {
      summary: research.summary,
      facts: research.keyFacts.length,
      dates: research.timeline.length,
      quotes: research.quotes.length,
      disputed: research.disputed,
      storyBeats: research.storyBeats,
      sources: research.sources.slice(0, 12),
    },
    plan,
    plannerAttempts,
    assets: assets && {
      missing: assets.missing,
      credits: assets.credits.length,
      items: Object.entries(assets.items).map(([scene, a]) => ({scene, kind: a.kind, file: a.file, provider: a.provider, author: a.author, query: a.query, ai: a.ai ?? false})),
    },
    voice: voice && {voiceId: voice.speaker ?? voice.voiceId, speed: voice.speed, lines: Object.keys(voice.items).length, totalSec: Object.values(voice.items).reduce((s, v) => s + v.durationSec, 0)},
    captions: capQa && {
      avg: capVals.reduce((s, v) => s + v.match, 0) / Math.max(1, capVals.length),
      low: Object.entries(capQa).filter(([, v]) => v.match < 0.85).map(([k, v]) => ({key: k, match: v.match})),
      sample: capVals.slice(0, 6).map((v) => v.heard),
    },
    music,
    render,
    qa,
    upload,
    outputs,
    learn: learnState(),
    log: log.slice(-40),
    daemonOut: tail(path.join(dir, 'daily.out'), 6),
  };
}

/** Channel-wide learning loop state (data/analytics.json + data/insights.md). */
function learnState() {
  const a = readJson<{updatedAt: string; channel?: {last28: {views: number; minutesWatched: number; subsGained: number}}; videos: Record<string, {date: string; key: string; kind: string; title: string; hook: string; format?: string; url: string; stats?: {views: number; likes: number}; analytics?: {avgViewPct: number; avgViewDurationSec: number}; retention?: {points: Record<string, number>}}>}>(
    path.join(ROOT, 'data', 'analytics.json'),
  );
  const ins = path.join(ROOT, 'data', 'insights.md');
  const vids = Object.values(a?.videos ?? {}).sort((x, y) => (y.stats?.views ?? 0) - (x.stats?.views ?? 0));
  return {
    updatedAt: a?.updatedAt,
    channel: a?.channel,
    totalViews: vids.reduce((n, v) => n + (v.stats?.views ?? 0), 0),
    videos: vids.slice(0, 30).map((v) => ({date: v.date, key: v.key, kind: v.kind, title: v.title, hook: v.hook, format: v.format, url: v.url, views: v.stats?.views ?? 0, likes: v.stats?.likes ?? 0, viewPct: v.analytics?.avgViewPct, ret25: v.retention?.points['0.25']})),
    insights: exists(ins) ? fs.readFileSync(ins, 'utf8').replace(/<!--[\s\S]*?-->\n?/g, '') : '',
    insightsAt: exists(ins) ? fs.statSync(ins).mtime.toISOString() : undefined,
  };
}

function listRunSummaries(channelId?: string) {
  const hist = new Map(readHistory().runs.map((r) => [r.runId ?? r.date, r]));
  return listRuns(channelId).map((meta) => {
    const dir = runDirOf(meta.channel, meta.id);
    const st = readStatus(dir, meta.date);
    const up = readJson<{youtube?: Record<string, {videoId: string; url: string; privacy: string}>}>(path.join(dir, 'upload.json'));
    const h = hist.get(meta.id);
    return {
      key: runKey(meta),
      date: meta.date,
      channel: meta.channel,
      id: meta.id,
      contentType: meta.contentType,
      lang: meta.lang,
      topicMode: meta.topicMode,
      title: h?.title ?? titleOf(dir, meta),
      format: h?.format,
      state: st.state,
      hasThumb: exists(path.join(dir, 'out', 'thumbnail.jpg')),
      youtube: up?.youtube ?? {},
    };
  });
}

// ---------------------------------------------------------------- YouTube stats (cached 10 min)
let statsCache: {at: number; data: Record<string, {views: number; likes: number; comments: number}>} = {at: 0, data: {}};
async function youtubeStats(ids: string[]) {
  if (!youtubeConfigured() || !ids.length) return {};
  if (Date.now() - statsCache.at < 10 * 60_000 && ids.every((id) => statsCache.data[id])) return statsCache.data;
  const data: typeof statsCache.data = {};
  for (let i = 0; i < ids.length; i += 50) {
    const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.slice(i, i + 50).join(',')}`, {
      headers: {Authorization: `Bearer ${await accessToken()}`},
    });
    if (!res.ok) throw new Error(`YouTube stats ${res.status}`);
    const j = (await res.json()) as {items?: {id: string; statistics: {viewCount?: string; likeCount?: string; commentCount?: string}}[]};
    for (const it of j.items ?? []) data[it.id] = {views: Number(it.statistics.viewCount ?? 0), likes: Number(it.statistics.likeCount ?? 0), comments: Number(it.statistics.commentCount ?? 0)};
  }
  statsCache = {at: Date.now(), data};
  return data;
}

// ---------------------------------------------------------------- system
function dirSize(p: string): number {
  if (!exists(p)) return 0;
  const st = fs.lstatSync(p);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((n, f) => n + dirSize(path.join(p, f)), 0);
}
let sysCache: {at: number; data: unknown} = {at: 0, data: null};
/** Whether the stored YouTube login can post comments (refreshed every 5 min). */
let commentPerm: boolean | null = null;
let commentPermAt = 0;
async function refreshCommentPerm() {
  if (Date.now() - commentPermAt < 5 * 60_000 || !youtubeConfigured()) return;
  commentPermAt = Date.now();
  const before = commentPerm;
  try {
    commentPerm = await canComment();
  } catch {
    commentPerm = null;
  }
  if (commentPerm !== before) sysCache.at = 0; // show the new state on the next poll
}

function commentsSummary() {
  const st = readJson<{handled: Record<string, {videoId: string; author: string; comment: string; action: string; reply?: string; reason?: string; at: string}>; lastRun?: string}>(
    path.join(ROOT, 'data', 'comments.json'),
  );
  const all = Object.values(st?.handled ?? {}).sort((a, b) => b.at.localeCompare(a.at));
  return {lastRun: st?.lastRun, replied: all.filter((h) => h.action === 'replied').length, skipped: all.filter((h) => h.action === 'skipped').length, recent: all.slice(0, 25)};
}

function system() {
  void refreshCommentPerm();
  if (Date.now() - sysCache.at < 30_000 && sysCache.data) return sysCache.data;
  const sched = spawnSync(process.execPath, [TSX_CLI, 'pipeline/tools/schedule.ts', 'status'], {cwd: ROOT, encoding: 'utf8'});
  let free: number | undefined;
  try {
    const s = fs.statfsSync(ROOT);
    free = s.bavail * s.bsize;
  } catch {
    free = undefined;
  }
  const set = (k: string) => Boolean(env(k));
  sysCache = {
    at: Date.now(),
    data: {
      schedule: (sched.stdout || sched.stderr).trim(),
      disk: {free, runs: dirSize(RUNS), cache: dirSize(path.join(ROOT, 'cache'))},
      channels: channels().list.map((c) => ({
        ...c,
        youtubeConnected: set(`${c.youtube}_CLIENT_ID`) && set(`${c.youtube}_CLIENT_SECRET`) && set(`${c.youtube}_REFRESH_TOKEN`),
      })),
      defaultChannel: channels().default,
      contentTypes: CONTENT_TYPES,
      languages: LANGS,
      credentials: {
        youtube: set('YT_CLIENT_ID') && set('YT_CLIENT_SECRET') && set('YT_REFRESH_TOKEN'),
        cloudflareAi: set('CF_ACCOUNT_ID') && set('CF_API_TOKEN'),
        instagram: set('IG_USER_ID') && set('IG_ACCESS_TOKEN'),
        notify: set('NOTIFY_URL'),
        youtubeApiKey: set('YT_API_KEY'),
      },
      channel: channel().name,
      commentPermission: commentPerm,
      comments: commentsSummary(),
      globalJobs: Object.fromEntries([...jobs].filter(([k]) => k.startsWith('__'))),
      today: todayLocal(),
    },
  };
  return sysCache.data;
}

// ---------------------------------------------------------------- actions
/** Upload / publish jobs started from the UI (one at a time per run), shown as a status on the buttons. */
const jobs = new Map<string, {action: string; pid: number; startedAt: string}>();

function launch(key: string, script: string, args: string[], job?: string) {
  const dir = runDirFromKey(key)!;
  fs.mkdirSync(dir, {recursive: true});
  const out = fs.openSync(path.join(dir, 'daily.out'), 'a');
  fs.writeSync(out, `\n=== ${new Date().toISOString()} dashboard: ${script} ${args.join(' ')}\n`);
  const child = spawn(process.execPath, [TSX_CLI, script, '--run', key, ...args], {cwd: ROOT, detached: true, stdio: ['ignore', out, out], env: process.env});
  child.unref();
  if (job && child.pid) {
    jobs.set(key, {action: job, pid: child.pid, startedAt: new Date().toISOString()});
    child.on('exit', () => {
      jobs.delete(key);
      push(key);
    });
  }
  return child.pid;
}

type ActionBody = {
  run?: string;
  action?: string;
  stage?: string;
  fresh?: boolean;
  skipUpload?: boolean;
  autoPublish?: boolean;
  channel?: string;
  type?: string;
  lang?: string;
  topic?: string;
  id?: string;
  mix?: string;
  now?: boolean;
  perDay?: number;
};

/** The video's title, else its chosen story. Before research, topic.json of an auto run is only a placeholder → ''. */
function titleOf(dir: string, meta = readRunMeta(dir)): string {
  const plan = readJson<{long?: {title?: string}}>(path.join(dir, 'plan.json'))?.long?.title;
  const topic = readJson<{topic: string; pickedBy: string}>(path.join(dir, 'topic.json'));
  return plan ?? (topic && topic.pickedBy !== 'score' ? topic.topic : undefined) ?? meta.topicInput ?? '';
}

/** The continuous-run list (pipeline/queue.ts does the work; the dashboard only edits the list and starts it). */
function queueState() {
  const q = readQueue();
  const runner = queueRunner();
  return {
    ...q,
    runner: runner ?? null,
    waitingReview: waitingForReview(q),
    items: q.items.map((i) => {
      const st = i.state === 'running' && i.run ? statusOfRun(i.run) : undefined;
      const dir = i.run ? runDirFromKey(i.run) : undefined;
      return {...i, title: dir && exists(dir) ? titleOf(dir) : undefined, stage: st?.current, waiting: st?.waiting};
    }),
    active: activeRuns().map((r) => r.run),
  };
}

function queueAction(body: ActionBody): {ok: boolean; message: string} {
  const done = (message: string) => ({ok: true, message});
  const no = (message: string) => ({ok: false, message});
  try {
    switch (body.action) {
      case 'queue-add': {
        const item = newItem({type: body.type as ContentType, lang: body.lang as Lang, channel: body.channel, topic: body.topic, skipUpload: body.skipUpload, autoPublish: body.autoPublish});
        editQueue((q) => void q.items.push(item));
        return done(`added to the queue${queueRunner() ? '' : ' — press “Start queue”'}`);
      }
      case 'queue-mix': {
        const mix = parseMix(body.mix ?? '');
        editQueue((q) => void Object.assign(q, {mix, mixSkipUpload: undefined}));
        return done(mix.length ? 'repeating mix saved' : 'repeating mix is off');
      }
      case 'queue-set': {
        const n = Number(body.perDay);
        if (!Number.isInteger(n) || n < 1 || n > 24) return no('videos per day must be from 1 to 24');
        editQueue((q) => void (q.settings.perDay = n));
        return done(`up to ${n} new video(s) a day`);
      }
      case 'queue-start': {
        if (queueRunner()) return no('the queue is already running');
        const out = fs.openSync(path.join(ROOT, 'data', 'queue.out'), 'a');
        const child = spawn(process.execPath, [TSX_CLI, 'pipeline/queue.ts', 'start'], {cwd: ROOT, detached: true, windowsHide: true, stdio: ['ignore', out, out], env: process.env});
        fs.closeSync(out);
        child.unref();
        return done('queue started');
      }
      case 'queue-stop':
        if (!queueRunner()) return no('the queue is not running');
        editQueue((q) => void (q.stop = body.now ? 'now' : 'finish'));
        return done(body.now ? 'stopping the queue and its videos…' : 'the queue stops when the current videos are finished');
      case 'queue-retry':
        return editQueue((q) => retryItems(q, body.id)) ? done('back in the queue') : no('nothing to retry');
      case 'queue-remove':
        return body.id && editQueue((q) => removeItem(q, body.id!)) ? done('removed from the list') : no('not on the list, or running');
      case 'queue-clear':
        editQueue((q) => void (q.items = q.items.filter((i) => i.state !== 'done')));
        return done('finished videos cleared from the list');
      default:
        return no('unknown queue action');
    }
  } catch (e) {
    return no((e as Error).message);
  }
}

function action(body: ActionBody): {ok: boolean; message: string; run?: string} {
  if (body.action?.startsWith('queue-')) return queueAction(body);
  const stage = body.stage as StageName | undefined;
  if (stage && !STAGES.includes(stage)) return {ok: false, message: 'bad stage'};
  if (body.action === 'comments' || body.action === 'reconnect') {
    const jobKey = body.action === 'comments' ? '__comments' : '__reconnect';
    if (jobs.has(jobKey)) return {ok: false, message: body.action === 'comments' ? 'already replying to comments…' : 'a Google sign-in window is already open'};
    const script = body.action === 'comments' ? 'pipeline/comments.ts' : 'pipeline/tools/youtube-auth.ts';
    const logFile = path.join(ROOT, 'data', body.action === 'comments' ? 'comments.out' : 'auth.out');
    const out = fs.openSync(logFile, 'a');
    const child = spawn(process.execPath, [TSX_CLI, script, ...(body.channel ? ['--channel', body.channel] : [])], {cwd: ROOT, detached: true, stdio: ['ignore', out, out], env: process.env});
    child.unref();
    if (child.pid) {
      jobs.set(jobKey, {action: body.action, pid: child.pid, startedAt: new Date().toISOString()});
      child.on('exit', () => {
        jobs.delete(jobKey);
        if (jobKey === '__reconnect') {
          // The sign-in helper wrote a new refresh token into .env: pick it up without restarting.
          reloadEnv();
          resetYoutubeToken();
          commentPerm = null;
        }
        commentPermAt = 0;
        void refreshCommentPerm().then(() => (sysCache.at = 0));
        sysCache.at = 0;
      });
    }
    return {
      ok: true,
      message: body.action === 'comments' ? 'replying to unanswered comments… (results appear in History → Comments)' : 'a Google sign-in window opened in your browser — allow access, then come back',
    };
  }
  if (body.action === 'new') {
    const type = body.type as ContentType;
    const lang = body.lang as Lang;
    if (!CONTENT_TYPES.includes(type) || !LANGS.includes(lang)) return {ok: false, message: 'bad content type / language'};
    let meta;
    try {
      meta = createRun({channel: body.channel, contentType: type, lang, topicInput: body.topic, date: todayLocal()});
    } catch (e) {
      return {ok: false, message: (e as Error).message};
    }
    const key = runKey(meta);
    const pid = launch(key, 'pipeline/daily.ts', body.skipUpload ? ['--skip-upload'] : body.autoPublish ? ['--auto-publish'] : []);
    return {ok: true, message: `started ${key} (pid ${pid})`, run: key};
  }
  const key = body.run ?? '';
  const dir = runDirFromKey(key);
  if (!dir || !exists(dir)) return {ok: false, message: 'unknown run'};
  const lock = runLock(key);
  switch (body.action) {
    case 'resume':
    case 'stage': {
      if (lock) return {ok: false, message: `this run is already being worked on (pid ${lock.pid})`};
      const args: string[] = [];
      if (body.action === 'resume' && stage) args.push('--from', stage);
      if (body.action === 'stage' && stage) args.push('--only', stage);
      if (body.fresh) args.push('--fresh');
      if (body.skipUpload) args.push('--skip-upload');
      const pid = launch(key, 'pipeline/daily.ts', args);
      return {ok: true, message: `started (pid ${pid})`};
    }
    case 'upload':
    case 'publish': {
      if (lock) return {ok: false, message: 'wait for this run to finish'};
      if (jobs.has(key)) return {ok: false, message: `already ${jobs.get(key)!.action === 'publish' ? 'publishing' : 'uploading'}…`};
      const pid = launch(key, 'pipeline/upload.ts', body.action === 'publish' ? ['--approve'] : [], body.action);
      return {ok: true, message: body.action === 'publish' ? `publishing (pid ${pid})…` : `uploading to YouTube as private (pid ${pid})…`};
    }
    case 'stop': {
      if (!lock) return {ok: false, message: 'this run is not running'};
      stopRun(lock.pid);
      return {ok: true, message: `stopping run (pid ${lock.pid})…`};
    }
    default:
      return {ok: false, message: 'unknown action'};
  }
}

// ---------------------------------------------------------------- http
const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.json': 'application/json', '.glb': 'model/gltf-binary',
};

function serveFile(req: http.IncomingMessage, res: http.ServerResponse, file: string) {
  const st = fs.statSync(file);
  const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    res.writeHead(206, {'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1});
    fs.createReadStream(file, {start, end}).pipe(res);
  } else {
    res.writeHead(200, {'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache'});
    fs.createReadStream(file).pipe(res);
  }
}

const json = (res: http.ServerResponse, code: number, data: unknown) => {
  res.writeHead(code, {'Content-Type': 'application/json'});
  res.end(JSON.stringify(data));
};

const INDEX = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Content Factory</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Noto+Sans+Devanagari:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/app.css">
<script>try{const t=localStorage.getItem('theme');if(t)document.documentElement.dataset.theme=t}catch{}</script></head>
<body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`;

const clients = new Map<http.ServerResponse, string>();
const watchers = new Map<string, fs.FSWatcher>();
const pending = new Map<string, NodeJS.Timeout>();

function push(key: string) {
  if (pending.has(key)) return;
  pending.set(
    key,
    setTimeout(() => {
      pending.delete(key);
      let payload: string;
      try {
        payload = `event: state\ndata: ${JSON.stringify(runState(key))}\n\n`;
      } catch (e) {
        payload = `event: error\ndata: ${JSON.stringify({message: (e as Error).message})}\n\n`;
      }
      for (const [res, d] of clients) if (d === key) res.write(payload);
    }, 250),
  );
}

function watch(key: string) {
  if (watchers.has(key)) return;
  const dir = runDirFromKey(key);
  if (!dir) return;
  if (!exists(dir)) return; // no run yet: the 3 s heartbeat picks it up once daily creates it
  try {
    const w = fs.watch(dir, {recursive: true}, (_e, f) => {
      if (f && /\.render-public|\.tmp$|\.part$/.test(String(f))) return;
      push(key);
    });
    watchers.set(key, w);
  } catch {
    // recursive watch unsupported → the 3 s heartbeat still refreshes
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const p = decodeURIComponent(url.pathname);
  if (!isLoopback(req.socket.remoteAddress)) {
    // Only reachable at all when DASHBOARD_LAN=1. Key link → cookie → clean URL; no cookie → 401.
    const q = url.searchParams.get('key');
    if (sameKey(q)) {
      url.searchParams.delete('key');
      res.writeHead(302, {
        'Set-Cookie': `${KEY_COOKIE}=${LAN_KEY}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`,
        Location: url.pathname + url.search,
      });
      return void res.end();
    }
    if (!sameKey(cookieKey(req))) {
      res.writeHead(401, {'Content-Type': 'text/plain; charset=utf-8'});
      return void res.end('Content Factory: open the link with ?key=… that the dashboard printed on the PC.');
    }
  }
  try {
    if (p === '/' || p === '/index.html') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      return void res.end(bundle.error ? `<pre style="color:#f66;background:#111;padding:20px">${bundle.error.replace(/</g, '&lt;')}</pre>` : INDEX);
    }
    if (p === '/app.js') {
      res.writeHead(200, {'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache'});
      return void res.end(bundle.js);
    }
    if (p === '/app.css') {
      res.writeHead(200, {'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache'});
      return void res.end(bundle.css);
    }
    if (p === '/api/runs') {
      const runs = listRunSummaries(url.searchParams.get('channel') ?? undefined);
      const ids = runs.flatMap((r) => Object.values(r.youtube).map((v) => v.videoId));
      let stats = {};
      try {
        stats = await youtubeStats(ids);
      } catch (e) {
        stats = {error: (e as Error).message};
      }
      return json(res, 200, {runs, stats});
    }
    if (p === '/api/queue') return json(res, 200, queueState());
    if (p === '/api/system') return json(res, 200, system());
    let m = /^\/api\/run\/([^/]+\/[^/]+)$/.exec(p);
    if (m) return json(res, 200, runState(m[1]));
    m = /^\/api\/run\/([^/]+\/[^/]+)\/player$/.exec(p);
    if (m) {
      const dir = runDirFromKey(m[1]);
      if (!dir) return json(res, 404, {error: 'unknown run'});
      const {plan, captions} = loadForRender(path.join(dir, 'plan.json'), () => {});
      const long = layoutSegments(longSegments(plan), FPS).durationInFrames;
      const shorts = Object.fromEntries(plan.shorts.map((s) => [s.id, layoutSegments(shortSegments(plan, s.id), FPS).durationInFrames]));
      return json(res, 200, {plan, captions, brandName: channel(readRunMeta(dir).channel).name, fps: FPS, durations: {long, shorts}});
    }
    if (p === '/api/events') {
      const key = url.searchParams.get('run') ?? '';
      if (!runDirFromKey(key)) return json(res, 400, {error: 'bad run key'});
      res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive'});
      res.write(`retry: 2000\n\n`);
      clients.set(res, key);
      watch(key);
      push(key);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (p === '/api/action' && req.method === 'POST') {
      let body = '';
      for await (const c of req) body += c;
      const r = action(JSON.parse(body || '{}'));
      sysCache.at = 0;
      return json(res, r.ok ? 200 : 409, r);
    }
    m = /^\/media\/([^/]+\/[^/]+)\/(.+)$/.exec(p);
    if (m) {
      const dir = runDirFromKey(m[1]);
      if (!dir) return json(res, 404, {error: 'not found'});
      const file = path.resolve(dir, m[2]);
      if (!file.startsWith(dir + path.sep) || !exists(file) || fs.statSync(file).isDirectory()) return json(res, 404, {error: 'not found'});
      return serveFile(req, res, file);
    }
    json(res, 404, {error: 'not found'});
  } catch (e) {
    json(res, 500, {error: (e as Error).message});
  }
});

// Heartbeat: refresh every connected run every 3 s (catches anything the watcher missed, e.g. lock changes).
setInterval(() => {
  for (const d of new Set(clients.values())) {
    watch(d);
    push(d);
  }
}, 3000);

await build();
if (DEV) {
  fs.watch(path.join(ROOT, 'dashboard', 'src'), {recursive: true}, () => {
    clearTimeout((globalThis as {rb?: NodeJS.Timeout}).rb);
    (globalThis as {rb?: NodeJS.Timeout}).rb = setTimeout(build, 150);
  });
}
server.listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`Content Factory → http://localhost:${PORT}`);
  if (!LAN) return;
  const ips = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i!.address);
  for (const ip of ips) console.log(`  phone (same Wi-Fi) → http://${ip}:${PORT}/?key=${LAN_KEY}`);
  console.log('  keep this link private — anyone with it can start runs and publish.');
});
