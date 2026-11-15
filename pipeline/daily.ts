/**
 * The pipeline for one run: topic â†’ research â†’ plan â†’ assets â†’ voice â†’ captions â†’ music â†’ render â†’ qa â†’ upload â†’ learn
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
 * Self-defence (so a run needs no babysitting):
 *   - preflight: the quick health checks of `npm run doctor` run first; a missing tool stops the run in seconds
 *   - a stage that fails on a dropped connection is tried again (3 tries); a Claude usage limit is waited out
 *   - Parler voice keeps failing â†’ the run switches to the Kokoro voice and carries on
 *   - a narration line Whisper could barely hear back is spoken again (Parler), up to 2 rounds
 *   - --skip-upload / --auto-publish are remembered in run.json, so a resume behaves like the first start
 *     (--no-skip-upload / --no-auto-publish switch them off again)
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
import {printChecks, quickChecks} from './lib/doctor';
import {env} from './lib/env';
import {recordRun} from './lib/history';
import {notify} from './lib/notify';
import {alive, killTree} from './lib/proc';
import {NARRATION_CHECK, classifyFailure, garbledLines} from './lib/recovery';
import {pruneRuns} from './lib/retention';
import {readJson, voiceManifestPath, type VoiceManifest} from './lib/run';
import {CONTENT_TYPES, LANGS, createRun, readRunMeta, runDirOf, runKey, writeRunMeta, type ContentType, type Lang, type RunMeta} from './lib/runs';
import {STAGES, updateStatus, type StageName} from './lib/status';
import type {TopicFile} from './topic';

type Stage = StageName;

const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const LOCK = path.join(ROOT, 'runs', '.daily.lock');

let currentChild: number | undefined;
let stopping = false;

/** Runs one stage script. Its output is passed through; the last part is kept to see why it failed. */
function runStage(script: string, args: string[]): Promise<{code: number; tail: string}> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, path.join('pipeline', script), ...args], {cwd: ROOT, stdio: ['inherit', 'pipe', 'pipe']});
    currentChild = child.pid;
    let tail = '';
    const keep = (out: NodeJS.WriteStream) => (d: Buffer) => {
      out.write(d);
      tail = (tail + d.toString('utf8')).slice(-6000);
    };
    child.stdout.on('data', keep(process.stdout));
    child.stderr.on('data', keep(process.stderr));
    child.on('error', reject);
    child.on('close', (c) => {
      currentChild = undefined;
      resolve({code: c ?? 1, tail});
    });
  });
}

type Log = ReturnType<typeof createLogger>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clock = (d: Date) => d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
const NETWORK_WAITS_SEC = [30, 180];
const MAX_LIMIT_WAITS = 3;
const MAX_LIMIT_WAIT_MS = 8 * 3600_000;

/**
 * A stage with self-repair: network failure â†’ wait and retry; Claude limit â†’ wait for the reset;
 * Parler voice failing twice â†’ switch this run to Kokoro. Anything else is returned as a failure.
 */
async function runStageResilient(stage: Stage, args: string[], runDir: string, log: Log): Promise<number> {
  let networkTries = 0;
  let limitWaits = 0;
  let voiceTries = 0;
  for (;;) {
    const {code, tail} = await runStage(`${stage}.ts`, args);
    if (code === 0 || stopping) return code;
    const f = classifyFailure(tail);
    if (f.kind === 'limit' && limitWaits < MAX_LIMIT_WAITS) {
      limitWaits++;
      const waitMs = Math.min(Math.max(f.resumeAt.getTime() - Date.now(), 60_000), MAX_LIMIT_WAIT_MS);
      const until = new Date(Date.now() + waitMs);
      log.warn(`daily: ${stage} hit the Claude usage limit â€” waiting until ${clock(until)}, then it continues by itself`);
      await notify('Video pipeline is waiting', `Claude usage limit reached. The run continues by itself at ${clock(until)}.`);
      await sleep(waitMs);
      continue;
    }
    if (f.kind === 'network' && networkTries < NETWORK_WAITS_SEC.length) {
      const wait = NETWORK_WAITS_SEC[networkTries++];
      log.warn(`daily: ${stage} failed on a connection problem (${f.detail}) â€” trying again in ${wait} s (try ${networkTries + 1} of ${NETWORK_WAITS_SEC.length + 1})`);
      await sleep(wait * 1000);
      continue;
    }
    if (stage === 'voice' && f.kind === 'fatal') {
      const meta = readRunMeta(runDir);
      if (meta.voiceEngine === 'parler') {
        if (++voiceTries < 2) {
          log.warn('daily: the Parler voice failed â€” trying once more (finished lines are kept)');
          continue;
        }
        const why = tail
          .split(/\r?\n/)
          .filter((l) => l.trim())
          .slice(-3)
          .join(' | ')
          .slice(0, 300);
        writeRunMeta({...meta, voiceEngine: 'kokoro', voiceFallback: why});
        log.warn(`daily: the Parler voice failed twice â€” this run switches to the Kokoro voice (${why})`);
        await notify('Video pipeline: voice switched', 'The Parler voice failed twice; this run uses the Kokoro voice instead.');
        continue;
      }
    }
    return code;
  }
}

/**
 * After captions: lines Whisper could barely hear back were probably skipped or garbled by the voice.
 * Parler speaks a little differently every time, so say those lines again (max 2 rounds), then re-caption.
 * Kokoro always says a line the same way â€” nothing to retry; QA flags it for a listen instead.
 */
async function healNarration(runDir: string, key: string, lang: string, log: Log): Promise<void> {
  const qaFile = path.join(runDir, 'captions.qa.json');
  for (let round = 1; round <= 2; round++) {
    const bad = garbledLines(readJson<Record<string, {match: number}>>(qaFile), lang);
    if (!bad.length) return;
    const voice = readJson<VoiceManifest>(voiceManifestPath(runDir));
    if (!voice || voice.engine !== 'parler') {
      log.warn(`daily: narration may be garbled in ${bad.join(', ')} â€” listen to these before publishing`);
      return;
    }
    log.warn(`daily: narration barely understood in ${bad.join(', ')} â€” speaking ${bad.length === 1 ? 'that line' : 'those lines'} again (round ${round} of 2)`);
    for (const k of bad) {
      const file = voice.items[k]?.file;
      if (!file) continue;
      fs.rmSync(path.join(runDir, file), {force: true});
      fs.rmSync(path.join(runDir, `${file}.json`), {force: true});
    }
    if ((await runStage('voice.ts', ['--run', key])).code !== 0 || stopping) return;
    if ((await runStage('captions.ts', ['--run', key])).code !== 0 || stopping) return;
  }
  const still = garbledLines(readJson<Record<string, {match: number}>>(qaFile), lang);
  if (still.length) log.warn(`daily: still unclear after 2 retries: ${still.join(', ')} â€” listen to these before publishing`);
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

/** --run/--date â†’ existing run; otherwise a new run from --type / --lang / --topic / --channel. */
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

  // Run settings live in run.json: a resume / "run from here" keeps what the run was started with.
  const setting = (flag: 'skip-upload' | 'auto-publish', field: 'skipUpload' | 'autoPublish') => {
    const before = meta[field];
    if (args[flag]) meta[field] = true;
    else if (args[`no-${flag}`]) meta[field] = false;
    if (meta[field] !== before) writeRunMeta(meta);
    return Boolean(meta[field]);
  };
  const skipUpload = setting('skip-upload', 'skipUpload');
  const autoPublish = setting('auto-publish', 'autoPublish');

  // Preflight: stop in seconds, with the fix, instead of failing 40 minutes into the run.
  const checks = quickChecks({
    claude: todo.some((s) => ['topic', 'research', 'plan', 'learn'].includes(s)),
    parler: meta.lang === 'hi' && meta.voiceEngine === 'parler' && todo.includes('voice'),
    lang: meta.lang,
    upload: todo.includes('upload') && !skipUpload,
    channel: meta.channel,
  });
  const problems = checks.filter((c) => c.level !== 'ok');
  if (problems.length) printChecks(problems, (l) => log.warn(`preflight: ${l}`));
  if (problems.some((c) => c.level === 'error')) throw new Error('this PC is not ready for a run â€” fix the ERROR lines above (details: npm run doctor)');

  const t0 = Date.now();
  log.info(`daily: ${key} (${only ? `only ${only}` : `from ${from}`}${skipUpload ? ', skip upload' : ''}${autoPublish ? ', auto-publish' : ''}) pid ${process.pid}`);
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
      log.warn(`daily: ${sig} â€” stopping`);
      if (currentChild) await killTree(currentChild);
      updateStatus(runDir, date, (s) => {
        const st = s.current && s.stages[s.current];
        if (st && st.state === 'running') Object.assign(st, {state: 'failed', endedAt: now(), error: 'stopped by user'});
      });
      process.exit(143);
    });
  }

  for (const stage of todo) {
    if (stage === 'upload' && skipUpload) {
      log.info('daily: upload skipped (--skip-upload)');
      updateStatus(runDir, date, (s) => void (s.stages.upload = {state: 'skipped'}));
      continue;
    }
    const extra: string[] = [];
    if ((stage === 'topic' || stage === 'research' || stage === 'plan') && args.fresh) extra.push('--force');
    const s0 = Date.now();
    log.info(`daily: â”€â”€ ${stage} â”€â”€`);
    updateStatus(runDir, date, (s) => {
      s.current = stage;
      s.stages[stage] = {state: 'running', startedAt: now()};
    });
    const code = await runStageResilient(stage, ['--run', key, ...extra], runDir, log);
    if (code === 0 && stage === 'captions' && !stopping) await healNarration(runDir, key, meta.lang, log);
    if (stopping) await new Promise(() => undefined); // the signal handler finishes up and exits
    updateStatus(runDir, date, (s) => {
      const st = s.stages[stage]!;
      Object.assign(st, {state: code === 0 ? 'done' : 'failed', endedAt: now(), durationMs: Date.now() - s0});
      if (code !== 0) st.error = `exit ${code} â€” see log`;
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
  type Qa = {ok: boolean; files?: Record<string, {name: string; level: string; detail: string}[]>};
  const qa = readJson<Qa>(path.join(runDir, 'qa.json'));
  const listenFirst = Object.values(qa?.files ?? {})
    .flat()
    .find((c) => c.name === NARRATION_CHECK && c.level !== 'ok')?.detail;
  if (autoPublish && !skipUpload && !only) {
    if (qa?.ok && listenFirst) log.warn(`daily: auto-publish skipped â€” ${listenFirst}. The videos stay private until you approve them.`);
    else if (qa?.ok) {
      log.info('daily: auto-publish â€” QA passed, making the videos public');
      const {code} = await runStage('upload.ts', ['--run', key, '--approve']);
      if (code !== 0) log.error(`daily: auto-publish failed (exit ${code}) â€” publish from the dashboard Review tab`);
    } else log.warn('daily: auto-publish skipped â€” QA did not pass; review and publish from the dashboard');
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
  log.info(`daily: finished in ${((Date.now() - t0) / 60_000).toFixed(1)} min â†’ ${path.relative(ROOT, path.join(runDir, 'out'))}/`);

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
    `"${plan.long.title}"${link ? ` â€” on YouTube: ${link}` : ''}.${listenFirst ? ` Before publishing: ${listenFirst}.` : ''} Approve in the dashboard (Review tab).`,
  );
}

main().catch(async (e) => {
  console.error(`daily failed: ${(e as Error).message}`);
  await notify('Video pipeline failed', (e as Error).message.slice(0, 200), {error: true});
  process.exit(1);
});
