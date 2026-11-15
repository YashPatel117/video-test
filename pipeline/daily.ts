/**
 * The pipeline for one run: topic → research → plan → assets → voice → captions → music → render → qa → upload → learn
 * (YouTube private; publishing waits for `npm run publish`). Each stage is its own process (same scripts as
 * `npm run stage:<name>`), so a failed run can be resumed with --from.
 *
 * New run (folder runs/<channel>/<date>-<type>-<lang>, see lib/runs.ts):
 *   npm run daily -- [--type space|history|news] [--lang en|hi] [--topic "manual topic / scenario"] [--voice parler]
 *                    [--channel main] [--skip-upload]
 *   Without --topic the Scout picks a trending topic for the content type (auto); with it, the run is "manual".
 * Resume / retry an existing run:
 *   npm run daily -- --run main/2026-11-15-history-hi [--from <stage> | --only <stage>] [--fresh] [--skip-upload]
 *   --fresh   pick a new topic / redo research + plan even if they exist
 *   --only    run just that stage (dashboard "retry"); no final notification / cleanup
 *   --auto-publish   after the upload, make the videos public right away if QA passed (no manual approval)
 *
 * Extras: a lock so two runs never overlap, a notification on failure and when the videos are ready (desktop +
 * optional NOTIFY_URL webhook), the run is recorded in data/history.json once rendered, old runs / cache pruned
 * (KEEP_RUNS_DAYS, default 14). Live state for the dashboard: <run>/status.json (lib/status.ts).
 */
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pruneCache} from './lib/cache';
import {ROOT, createLogger, loadPlan, parseArgs, resolveRun, todayLocal} from './lib/cli';
import {env} from './lib/env';
import {recordRun} from './lib/history';
import {notify} from './lib/notify';
import {alive, killTree} from './lib/proc';
import {pruneRuns} from './lib/retention';
import {CONTENT_TYPES, LANGS, createRun, readRunMeta, runDirOf, runKey, writeRunMeta, type ContentType, type Lang, type RunMeta} from './lib/runs';
import {STAGES, updateStatus, type StageName} from './lib/status';
import type {TopicFile} from './topic';

type Stage = StageName;

const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const LOCK = path.join(ROOT, 'runs', '.daily.lock');

let currentChild: number | undefined;
let stopping = false;

function runStage(script: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, path.join('pipeline', script), ...args], {cwd: ROOT, stdio: 'inherit'});
    currentChild = child.pid;
    child.on('error', reject);
    child.on('close', (c) => {
      currentChild = undefined;
      resolve(c ?? 1);
    });
  });
}

function checkLock() {
  if (fs.existsSync(LOCK)) {
    const l = JSON.parse(fs.readFileSync(LOCK, 'utf8')) as {pid: number; run: string; startedAt: string};
    if (alive(l.pid)) throw new Error(`another run is in progress (pid ${l.pid}, ${l.run}, started ${l.startedAt}); delete ${path.relative(ROOT, LOCK)} if that is wrong`);
  }
}

function acquireLock(run: string) {
  checkLock();
  fs.mkdirSync(path.dirname(LOCK), {recursive: true});
  fs.writeFileSync(LOCK, JSON.stringify({pid: process.pid, run, startedAt: new Date().toISOString()}));
  const release = () => {
    try {
      const l = JSON.parse(fs.readFileSync(LOCK, 'utf8')) as {pid: number};
      if (l.pid === process.pid) fs.rmSync(LOCK, {force: true});
    } catch {
      // already gone
    }
  };
  process.on('exit', release);
}

function record(runDir: string, meta: RunMeta) {
  const {plan} = loadPlan(path.join(runDir, 'plan.json'));
  const topicFile = path.join(runDir, 'topic.json');
  const topic = fs.existsSync(topicFile) ? (JSON.parse(fs.readFileSync(topicFile, 'utf8')) as TopicFile) : undefined;
  recordRun(plan, meta, topic?.source?.url);
  return plan;
}

/** --run/--date → existing run; otherwise a new run from --type / --lang / --topic / --channel. */
function openRun(args: Record<string, string | true>): {runDir: string; meta: RunMeta; created: boolean} {
  if (typeof args.run === 'string' || typeof args.date === 'string') {
    const {runDir, meta} = resolveRun(args);
    if (typeof args.topic === 'string' && args.topic.trim()) {
      Object.assign(meta, {topicMode: 'manual', topicInput: args.topic.trim()});
      writeRunMeta(meta);
    }
    return {runDir, meta, created: false};
  }
  const type = (typeof args.type === 'string' ? args.type : 'space') as ContentType;
  const lang = (typeof args.lang === 'string' ? args.lang : 'en') as Lang;
  if (!CONTENT_TYPES.includes(type)) throw new Error(`--type must be one of ${CONTENT_TYPES.join(', ')}`);
  if (!LANGS.includes(lang)) throw new Error(`--lang must be one of ${LANGS.join(', ')}`);
  checkLock();
  const meta = createRun({
    channel: typeof args.channel === 'string' ? args.channel : undefined,
    contentType: type,
    lang,
    topicInput: typeof args.topic === 'string' ? args.topic : undefined,
    date: todayLocal(),
    voiceEngine: args.voice === 'parler' ? 'parler' : undefined,
  });
  return {runDir: runDirOf(meta.channel, meta.id), meta: readRunMeta(runDirOf(meta.channel, meta.id)), created: true};
}

async function main() {
  const args = parseArgs();
  const from = (typeof args.from === 'string' ? args.from : 'topic') as Stage;
  if (!STAGES.includes(from)) throw new Error(`--from must be one of ${STAGES.join(', ')}`);
  const {runDir, meta, created} = openRun(args);
  const date = meta.date;
  const key = runKey(meta);
  const log = createLogger(path.join(runDir, 'log.txt'));
  acquireLock(key);
  if (created) log.info(`daily: new run ${key} (${meta.contentType}, ${meta.lang}, topic ${meta.topicMode}${meta.topicInput ? `: "${meta.topicInput}"` : ''})`);

  const only = typeof args.only === 'string' ? (args.only as Stage) : undefined;
  if (only && !STAGES.includes(only)) throw new Error(`--only must be one of ${STAGES.join(', ')}`);
  const todo = only ? [only] : STAGES.slice(STAGES.indexOf(from));

  const t0 = Date.now();
  log.info(`daily: ${key} (${only ? `only ${only}` : `from ${from}`}${args['skip-upload'] ? ', skip upload' : ''}) pid ${process.pid}`);
  const now = () => new Date().toISOString();
  updateStatus(runDir, date, (s) => {
    Object.assign(s, {state: 'running', pid: process.pid, startedAt: now(), endedAt: undefined, current: undefined});
    for (const st of todo) s.stages[st] = {state: 'pending'};
  });
  process.on('exit', (code) => {
    if (code !== 0)
      updateStatus(runDir, date, (s) => {
        s.state = 'failed';
        s.endedAt = now();
      });
  });
  // Stop (dashboard button / Ctrl-C): take the running stage and everything it started down too.
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.on(sig, async () => {
      if (stopping) return;
      stopping = true;
      log.warn(`daily: ${sig} — stopping`);
      if (currentChild) await killTree(currentChild);
      updateStatus(runDir, date, (s) => {
        const st = s.current && s.stages[s.current];
        if (st && st.state === 'running') Object.assign(st, {state: 'failed', endedAt: now(), error: 'stopped by user'});
      });
      process.exit(143);
    });
  }

  for (const stage of todo) {
    if (stage === 'upload' && args['skip-upload']) {
      log.info('daily: upload skipped (--skip-upload)');
      updateStatus(runDir, date, (s) => void (s.stages.upload = {state: 'skipped'}));
      continue;
    }
    const extra: string[] = [];
    if ((stage === 'topic' || stage === 'research' || stage === 'plan') && args.fresh) extra.push('--force');
    const s0 = Date.now();
    log.info(`daily: ── ${stage} ──`);
    updateStatus(runDir, date, (s) => {
      s.current = stage;
      s.stages[stage] = {state: 'running', startedAt: now()};
    });
    const code = await runStage(`${stage}.ts`, ['--run', key, ...extra]);
    if (stopping) await new Promise(() => undefined); // the signal handler finishes up and exits
    updateStatus(runDir, date, (s) => {
      const st = s.stages[stage]!;
      Object.assign(st, {state: code === 0 ? 'done' : 'failed', endedAt: now(), durationMs: Date.now() - s0});
      if (code !== 0) st.error = `exit ${code} — see log`;
    });
    if (code !== 0) {
      const resume = `npm run daily -- --run ${key} --from ${stage}`;
      log.error(`daily: stage "${stage}" failed (exit ${code}). Fix it, then resume: ${resume}`);
      await notify(`Video pipeline failed: ${stage}`, `${key}: stage "${stage}" failed. See ${path.relative(ROOT, runDir)}/log.txt, then: ${resume}`, {error: true});
      process.exit(code);
    }
    log.info(`daily: ${stage} done in ${((Date.now() - s0) / 1000).toFixed(0)} s`);
    // Record as soon as the videos exist, so a failed upload still counts the topic as used.
    if (stage === 'render') {
      record(runDir, meta);
      log.info('daily: recorded in data/history.json');
    }
  }

  // Optional: publish immediately when QA passed (the owner chose "publish automatically" for this run).
  if (args['auto-publish'] && !args['skip-upload'] && !only) {
    const qa = fs.existsSync(path.join(runDir, 'qa.json')) ? (JSON.parse(fs.readFileSync(path.join(runDir, 'qa.json'), 'utf8')) as {ok: boolean}) : undefined;
    if (qa?.ok) {
      log.info('daily: auto-publish — QA passed, making the videos public');
      const code = await runStage('upload.ts', ['--run', key, '--approve']);
      if (code !== 0) log.error(`daily: auto-publish failed (exit ${code}) — publish from the dashboard Review tab`);
    } else log.warn('daily: auto-publish skipped — QA did not pass; review and publish from the dashboard');
  }
  updateStatus(runDir, date, (s) => {
    Object.assign(s, {state: 'done', endedAt: now(), current: undefined});
  });
  if (only) return;

  const {plan} = loadPlan(path.join(runDir, 'plan.json'));
  const upload = fs.existsSync(path.join(runDir, 'upload.json'))
    ? (JSON.parse(fs.readFileSync(path.join(runDir, 'upload.json'), 'utf8')) as {youtube?: Record<string, {url: string}>})
    : undefined;
  const link = upload?.youtube?.long?.url;
  log.info(`daily: finished in ${((Date.now() - t0) / 60_000).toFixed(1)} min → ${path.relative(ROOT, path.join(runDir, 'out'))}/`);

  // Housekeeping (never fails the run).
  try {
    const keep = Number(env('KEEP_RUNS_DAYS') ?? 14);
    const freed = pruneRuns(keep, date);
    const cached = pruneCache(21);
    if (freed || cached) log.info(`daily: cleanup freed ${(freed / 1e9).toFixed(2)} GB from runs older than ${keep} days, ${cached} cache file(s)`);
  } catch (e) {
    log.warn(`daily: cleanup failed: ${(e as Error).message}`);
  }

  await notify(
    'Videos ready for review',
    `"${plan.long.title}"${link ? ` — private on YouTube: ${link}` : ''}. Approve with: npm run publish -- --run ${key}`,
  );
}

main().catch(async (e) => {
  console.error(`daily failed: ${(e as Error).message}`);
  await notify('Video pipeline failed', (e as Error).message.slice(0, 200), {error: true});
  process.exit(1);
});
