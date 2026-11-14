/**
 * Content Factory dashboard — local web UI for the pipeline (ROADMAP Phase 7).
 *   npm run dashboard  →  http://localhost:4000   (bound to 127.0.0.1 only)
 *
 * - Builds dashboard/src (React) with esbuild in memory; rebuilds on change with --dev.
 * - GET  /api/runs                 runs + history + YouTube stats
 * - GET  /api/run/:date            aggregated live state of one run
 * - GET  /api/run/:date/player     plan + captions + durations for the in-browser Remotion Player
 * - GET  /api/events?date=D        Server-Sent Events: state on every file change in runs/<date>/
 * - GET  /api/system               schedule, disk, credentials (configured yes/no — never values)
 * - POST /api/action               {date, action: run|resume|stage|stop|publish, stage?, fresh?, skipUpload?}
 * - GET  /media/:date/<path>       files of the run (Range support for video/audio)
 * Actions call the same scripts as the CLI (`daily`, `upload`), detached, logged to runs/<date>/daily.out.
 */
import * as esbuild from 'esbuild';
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {FPS, layoutSegments, longSegments, shortSegments} from '../remotion/src/lib/timeline';
import {ROOT, loadPlan, todayLocal} from '../pipeline/lib/cli';
import {env} from '../pipeline/lib/env';
import {readHistory} from '../pipeline/lib/history';
import {assetsManifestPath, loadForRender, readJson, voiceManifestPath, type AssetsManifest, type MusicManifest, type VoiceManifest} from '../pipeline/lib/run';
import {killTree} from '../pipeline/lib/proc';
import {STAGES, readStatus, renderProgressPath, type RenderProgress, type RunStatus, type StageName} from '../pipeline/lib/status';
import {accessToken, youtubeConfigured} from '../pipeline/lib/youtube';
import {countWords} from '../pipeline/schema';

const PORT = Number(process.env.DASHBOARD_PORT ?? 4000);
const RUNS = path.join(ROOT, 'runs');
const DEV = process.argv.includes('--dev');
const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const runDirOf = (date: string) => path.join(RUNS, date);
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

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

const lockInfo = (): {pid: number; date: string; startedAt: string} | undefined => {
  const l = readJson<{pid: number; date: string; startedAt: string}>(path.join(RUNS, '.daily.lock'));
  if (!l) return undefined;
  try {
    process.kill(l.pid, 0);
    return l;
  } catch {
    return undefined;
  }
};

/** Stage done-ness from output files (for runs without status.json, e.g. older ones). */
function inferredDone(dir: string, upload?: {youtube?: Record<string, unknown>}): Partial<Record<StageName, boolean>> {
  return {
    topic: exists(path.join(dir, 'topic.json')),
    plan: exists(path.join(dir, 'plan.json')),
    assets: exists(assetsManifestPath(dir)),
    voice: exists(voiceManifestPath(dir)),
    captions: exists(path.join(dir, 'captions.json')),
    music: exists(path.join(dir, 'audio', 'music.json')),
    render: exists(path.join(dir, 'out', 'long.mp4')),
    qa: exists(path.join(dir, 'qa.json')),
    upload: Boolean(upload?.youtube && Object.keys(upload.youtube).length),
    learn: Object.values(readJson<{videos: Record<string, {date: string}>}>(path.join(ROOT, 'data', 'analytics.json'))?.videos ?? {}).some((v) => v.date === path.basename(dir)),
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

function runState(date: string) {
  const dir = runDirOf(date);
  const status: RunStatus = readStatus(dir, date);
  const upload = readJson<{youtube: Record<string, {videoId: string; url: string; privacy: string; thumbnail?: string}>; instagram: Record<string, unknown>}>(
    path.join(dir, 'upload.json'),
  );
  const done = inferredDone(dir, upload);
  const lock = lockInfo();
  const live = Boolean(lock && lock.date === date);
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
  return {
    date,
    live,
    lock: lock ?? null,
    status,
    activity: activity(log),
    topic: topic && {...topic, candidates: (topic.candidates ?? []).slice(0, 12)},
    plan,
    plannerAttempts,
    assets: assets && {
      missing: assets.missing,
      credits: assets.credits.length,
      items: Object.entries(assets.items).map(([scene, a]) => ({scene, kind: a.kind, file: a.file, provider: a.provider, author: a.author, query: a.query, ai: a.ai ?? false})),
    },
    voice: voice && {voiceId: voice.voiceId, speed: voice.speed, lines: Object.keys(voice.items).length, totalSec: Object.values(voice.items).reduce((s, v) => s + v.durationSec, 0)},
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

function listRuns() {
  const hist = new Map(readHistory().runs.map((r) => [r.date, r]));
  const dates = exists(RUNS) ? fs.readdirSync(RUNS).filter((d) => isDate(d) && ['status.json', 'topic.json', 'plan.json'].some((f) => exists(path.join(RUNS, d, f)))) : [];
  return dates
    .sort()
    .reverse()
    .map((date) => {
      const dir = runDirOf(date);
      const st = readStatus(dir, date);
      const up = readJson<{youtube?: Record<string, {videoId: string; url: string; privacy: string}>}>(path.join(dir, 'upload.json'));
      const h = hist.get(date);
      return {
        date,
        title: h?.title ?? readJson<{topic: string}>(path.join(dir, 'topic.json'))?.topic ?? '',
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
function system() {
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
      credentials: {
        youtube: set('YT_CLIENT_ID') && set('YT_CLIENT_SECRET') && set('YT_REFRESH_TOKEN'),
        instagram: set('IG_USER_ID') && set('IG_ACCESS_TOKEN'),
        notify: set('NOTIFY_URL'),
        youtubeApiKey: set('YT_API_KEY'),
      },
      channel: env('CHANNEL_NAME') ?? 'Orbit Notes',
      niche: env('CHANNEL_NICHE') ?? 'space-science',
      lastRuns: readHistory().runs.slice(-1)[0]?.date,
      today: todayLocal(),
    },
  };
  return sysCache.data;
}

// ---------------------------------------------------------------- actions
function launch(date: string, script: string, args: string[]) {
  const dir = runDirOf(date);
  fs.mkdirSync(dir, {recursive: true});
  const out = fs.openSync(path.join(dir, 'daily.out'), 'a');
  fs.writeSync(out, `\n=== ${new Date().toISOString()} dashboard: ${script} ${args.join(' ')}\n`);
  const child = spawn(process.execPath, [TSX_CLI, script, '--date', date, ...args], {cwd: ROOT, detached: true, stdio: ['ignore', out, out], env: process.env});
  child.unref();
  return child.pid;
}

function action(body: {date?: string; action?: string; stage?: string; fresh?: boolean; skipUpload?: boolean}): {ok: boolean; message: string} {
  const date = body.date ?? todayLocal();
  if (!isDate(date)) return {ok: false, message: 'bad date'};
  const lock = lockInfo();
  const stage = body.stage as StageName | undefined;
  if (stage && !STAGES.includes(stage)) return {ok: false, message: 'bad stage'};
  switch (body.action) {
    case 'run':
    case 'resume':
    case 'stage': {
      if (lock) return {ok: false, message: `a run is already in progress (${lock.date}, pid ${lock.pid})`};
      const args: string[] = [];
      if (body.action === 'resume' && stage) args.push('--from', stage);
      if (body.action === 'stage' && stage) args.push('--only', stage);
      if (body.fresh) args.push('--fresh');
      if (body.skipUpload) args.push('--skip-upload');
      const pid = launch(date, 'pipeline/daily.ts', args);
      return {ok: true, message: `started (pid ${pid})`};
    }
    case 'publish': {
      if (lock) return {ok: false, message: 'wait for the running pipeline to finish'};
      const pid = launch(date, 'pipeline/upload.ts', ['--approve']);
      return {ok: true, message: `publishing (pid ${pid})`};
    }
    case 'stop': {
      if (!lock) return {ok: false, message: 'nothing is running'};
      // daily handles SIGTERM itself (kills its stage tree, marks the stage stopped); the tree kill
      // afterwards catches anything left, e.g. a daily started before this handler existed.
      try {
        process.kill(lock.pid, 'SIGTERM');
      } catch {
        // already gone
      }
      setTimeout(() => void killTree(lock.pid, 2000), 6000);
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

const INDEX = (css: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Content Factory</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600&family=Space+Grotesk:wght@500;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/app.css"><style>${css ? '' : ''}</style></head>
<body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`;

const clients = new Map<http.ServerResponse, string>();
const watchers = new Map<string, fs.FSWatcher>();
const pending = new Map<string, NodeJS.Timeout>();

function push(date: string) {
  if (pending.has(date)) return;
  pending.set(
    date,
    setTimeout(() => {
      pending.delete(date);
      let payload: string;
      try {
        payload = `event: state\ndata: ${JSON.stringify(runState(date))}\n\n`;
      } catch (e) {
        payload = `event: error\ndata: ${JSON.stringify({message: (e as Error).message})}\n\n`;
      }
      for (const [res, d] of clients) if (d === date) res.write(payload);
    }, 250),
  );
}

function watch(date: string) {
  if (watchers.has(date)) return;
  const dir = runDirOf(date);
  if (!exists(dir)) return; // no run yet: the 3 s heartbeat picks it up once daily creates it
  try {
    const w = fs.watch(dir, {recursive: true}, (_e, f) => {
      if (f && /\.render-public|\.tmp$|\.part$/.test(String(f))) return;
      push(date);
    });
    watchers.set(date, w);
  } catch {
    // recursive watch unsupported → the 3 s heartbeat still refreshes
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const p = decodeURIComponent(url.pathname);
  try {
    if (p === '/' || p === '/index.html') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      return void res.end(bundle.error ? `<pre style="color:#f66;background:#111;padding:20px">${bundle.error.replace(/</g, '&lt;')}</pre>` : INDEX(bundle.css));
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
      const runs = listRuns();
      const ids = runs.flatMap((r) => Object.values(r.youtube).map((v) => v.videoId));
      let stats = {};
      try {
        stats = await youtubeStats(ids);
      } catch (e) {
        stats = {error: (e as Error).message};
      }
      return json(res, 200, {runs, stats});
    }
    if (p === '/api/system') return json(res, 200, system());
    let m = /^\/api\/run\/(\d{4}-\d{2}-\d{2})$/.exec(p);
    if (m) return json(res, 200, runState(m[1]));
    m = /^\/api\/run\/(\d{4}-\d{2}-\d{2})\/player$/.exec(p);
    if (m) {
      const dir = runDirOf(m[1]);
      const {plan, captions} = loadForRender(path.join(dir, 'plan.json'), () => {});
      const long = layoutSegments(longSegments(plan), FPS).durationInFrames;
      const shorts = Object.fromEntries(plan.shorts.map((s) => [s.id, layoutSegments(shortSegments(plan, s.id), FPS).durationInFrames]));
      return json(res, 200, {plan, captions, brandName: env('CHANNEL_NAME') ?? 'Orbit Notes', fps: FPS, durations: {long, shorts}});
    }
    if (p === '/api/events') {
      const date = url.searchParams.get('date') ?? todayLocal();
      if (!isDate(date)) return json(res, 400, {error: 'bad date'});
      res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive'});
      res.write(`retry: 2000\n\n`);
      clients.set(res, date);
      watch(date);
      push(date);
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
    m = /^\/media\/(\d{4}-\d{2}-\d{2})\/(.+)$/.exec(p);
    if (m) {
      const dir = runDirOf(m[1]);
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
server.listen(PORT, '127.0.0.1', () => console.log(`Content Factory → http://localhost:${PORT}`));
