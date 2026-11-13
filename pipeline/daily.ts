/**
 * Daily pipeline: topic → plan → assets → voice → captions → music → render → qa → upload
 * (YouTube private; publishing waits for `npm run publish`). Each stage is its own process (same scripts as
 * `npm run stage:<name>`), so a failed run can be resumed with --from.
 *
 * Unattended-run extras (Phase 6): a lock so two runs never overlap, a notification on failure and when the
 * videos are ready (desktop + optional NOTIFY_URL webhook), the run is recorded in data/history.json once
 * rendered, and old runs / cache are pruned (KEEP_RUNS_DAYS, default 14).
 *
 * Usage: npm run daily -- [--date YYYY-MM-DD] [--skip-upload] [--from <stage>] [--fresh]
 *                         [--topic "manual topic"]
 *   --fresh   pick a new topic and write a new plan even if they exist for the date
 */
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pruneCache} from './lib/cache';
import {ROOT, createLogger, loadPlan, parseArgs, resolveRun} from './lib/cli';
import {env} from './lib/env';
import {recordRun} from './lib/history';
import {notify} from './lib/notify';
import {pruneRuns} from './lib/retention';
import type {TopicFile} from './topic';

const STAGES = ['topic', 'plan', 'assets', 'voice', 'captions', 'music', 'render', 'qa', 'upload'] as const;
type Stage = (typeof STAGES)[number];

const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const LOCK = path.join(ROOT, 'runs', '.daily.lock');

function runStage(script: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, path.join('pipeline', script), ...args], {cwd: ROOT, stdio: 'inherit'});
    child.on('error', reject);
    child.on('close', (c) => resolve(c ?? 1));
  });
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function acquireLock(date: string) {
  if (fs.existsSync(LOCK)) {
    const l = JSON.parse(fs.readFileSync(LOCK, 'utf8')) as {pid: number; date: string; startedAt: string};
    if (alive(l.pid)) throw new Error(`another daily run is in progress (pid ${l.pid}, ${l.date}, started ${l.startedAt}); delete ${path.relative(ROOT, LOCK)} if that is wrong`);
  }
  fs.mkdirSync(path.dirname(LOCK), {recursive: true});
  fs.writeFileSync(LOCK, JSON.stringify({pid: process.pid, date, startedAt: new Date().toISOString()}));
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

function record(runDir: string) {
  const {plan} = loadPlan(path.join(runDir, 'plan.json'));
  const topicFile = path.join(runDir, 'topic.json');
  const topic = fs.existsSync(topicFile) ? (JSON.parse(fs.readFileSync(topicFile, 'utf8')) as TopicFile) : undefined;
  recordRun(plan, topic?.source?.url);
  return plan;
}

async function main() {
  const args = parseArgs();
  const {date, runDir} = resolveRun(args);
  const log = createLogger(path.join(runDir, 'log.txt'));
  const from = (typeof args.from === 'string' ? args.from : 'topic') as Stage;
  if (!STAGES.includes(from)) throw new Error(`--from must be one of ${STAGES.join(', ')}`);
  acquireLock(date);

  const t0 = Date.now();
  log.info(`daily: ${date} (from ${from}${args['skip-upload'] ? ', skip upload' : ''}) pid ${process.pid}`);

  for (const stage of STAGES.slice(STAGES.indexOf(from))) {
    if (stage === 'upload' && args['skip-upload']) {
      log.info('daily: upload skipped (--skip-upload)');
      continue;
    }
    const extra: string[] = [];
    if ((stage === 'topic' || stage === 'plan') && args.fresh) extra.push('--force');
    if (stage === 'topic' && typeof args.topic === 'string') extra.push('--topic', args.topic);
    const s0 = Date.now();
    log.info(`daily: ── ${stage} ──`);
    const code = await runStage(`${stage}.ts`, ['--date', date, ...extra]);
    if (code !== 0) {
      const resume = `npm run daily -- --date ${date} --from ${stage}`;
      log.error(`daily: stage "${stage}" failed (exit ${code}). Fix it, then resume: ${resume}`);
      await notify(`Video pipeline failed: ${stage}`, `${date}: stage "${stage}" failed. See runs/${date}/log.txt, then: ${resume}`, {error: true});
      process.exit(code);
    }
    log.info(`daily: ${stage} done in ${((Date.now() - s0) / 1000).toFixed(0)} s`);
    // Record as soon as the videos exist, so a failed upload still counts the topic as used.
    if (stage === 'render') {
      record(runDir);
      log.info('daily: recorded in data/history.json');
    }
  }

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
    `"${plan.long.title}"${link ? ` — private on YouTube: ${link}` : ''}. Approve with: npm run publish -- --date ${date}`,
  );
}

main().catch(async (e) => {
  console.error(`daily failed: ${(e as Error).message}`);
  await notify('Video pipeline failed', (e as Error).message.slice(0, 200), {error: true});
  process.exit(1);
});
