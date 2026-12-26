/**
 * Continuous runs: works through a list of videos until you stop it. While one video renders, the next ones get their
 * research, script and images (lanes: lib/lanes.ts). Each video is a normal `daily` run; uploads stay private until approved.
 *
 *   npm run queue -- add --type society --lang hi [--topic "..."] [--count 2] [--skip-upload | --auto-publish]
 *   npm run queue -- mix society:hi:2,history:hi:1 [--skip-upload]     repeat this mix for ever ("mix off" ends it)
 *   npm run queue -- start                       work through the list (keeps running; Ctrl-C = stop now)
 *   npm run queue -- status
 *   npm run queue -- stop [--now]                finish the current videos, then stop (--now: stop them, resume later)
 *   npm run queue -- retry [id] | remove <id> | clear       failed ones again | take one off | forget finished ones
 *   npm run queue -- set [--per-day 2] [--max-review 4] [--min-free-gb 5]
 *
 * A failed video is set aside and the others go on; two failures in a row stop the queue and tell you.
 */
import {spawn, type ChildProcess} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {keepAwake} from './lib/awake';
import {ROOT, createLogger, parseArgs, todayLocal} from './lib/cli';
import {RUNNER_LOCK, MAX_FAIL_STREAK, decide, editQueue, mixRound, newItem, parseMix, queueRunner, readQueue, removeItem, resumeStage, retryItems, runDirOfKey, statusOfRun, waitingForReview, type Queue, type QueueItem} from './lib/queue';
import {lockFile, runLock} from './lib/lanes';
import {notify} from './lib/notify';
import {stopRun} from './lib/proc';
import {RUNS_DIR, createRun, runKey, type ContentType, type Lang} from './lib/runs';

const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const label = (i: QueueItem) => `${i.type} · ${i.lang}${i.topic ? ` · "${i.topic.slice(0, 60)}"` : ''}`;

function freeGb(): number {
  const s = fs.statfsSync(ROOT);
  return (s.bavail * s.bsize) / 1e9;
}

function show(q: Queue) {
  const r = queueRunner();
  console.log(r ? `queue: running (pid ${r.pid})${q.stop ? ', stopping' : ''}` : 'queue: not running — npm run queue -- start');
  if (r && q.hold) console.log(`  waiting: ${q.hold}`);
  console.log(`  up to ${q.settings.perDay} new video(s) a day · pauses at ${q.settings.maxReview} waiting for approval (now ${waitingForReview(q)}) · needs ${q.settings.minFreeGb} GB free`);
  if (q.mix.length) console.log(`  repeating mix: ${q.mix.map((m) => `${m.count} × ${m.type} ${m.lang}`).join(', ')}`);
  for (const i of q.items) {
    const st = i.state === 'running' && i.run ? statusOfRun(i.run) : undefined;
    const doing = st?.current ? ` (${st.current}${st.waiting ? ', waiting for its turn' : ''})` : '';
    console.log(`  ${i.id}  ${i.state.padEnd(7)} ${label(i)}${i.run ? `  ${i.run}` : ''}${doing}${i.error ? `  — ${i.error}` : ''}`);
  }
  if (!q.items.length) console.log('  the list is empty');
}

async function work() {
  if (!lockFile(RUNNER_LOCK, 'queue')) throw new Error(`the queue is already running (pid ${queueRunner()?.pid ?? '?'})`);
  keepAwake();
  const log = createLogger(path.join(RUNS_DIR, 'queue.log'));
  const children = new Map<string, ChildProcess>();
  editQueue((q) => {
    q.stop = undefined;
    q.hold = undefined;
    q.failStreak = 0;
  });
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => editQueue((q) => void (q.stop = 'now')));
  log.info(`queue: started (pid ${process.pid})`);

  const busy = (i: QueueItem) => {
    const c = children.get(i.id);
    return Boolean((c && c.exitCode === null && c.signalCode === null) || (i.run && runLock(i.run)));
  };

  const start = (item: QueueItem) => {
    let key = item.run;
    if (!key) {
      key = runKey(createRun({channel: item.channel, contentType: item.type, lang: item.lang, topicInput: item.topic, date: todayLocal()}));
      const run = key;
      // Written down before the run begins, so a crash here never makes the same video twice.
      editQueue((q) => {
        const i = q.items.find((x) => x.id === item.id);
        if (i) i.run = run;
        const today = todayLocal();
        q.startedToday = {date: today, count: (q.startedToday.date === today ? q.startedToday.count : 0) + 1};
      });
    }
    const dir = runDirOfKey(key);
    if (!fs.existsSync(dir)) throw new Error(`its folder is gone (${path.relative(ROOT, dir)})`);
    const from = resumeStage(statusOfRun(key));
    const args = [TSX_CLI, 'pipeline/daily.ts', '--run', key, ...(from ? ['--from', from] : ['--only', 'qa']), ...(item.skipUpload ? ['--skip-upload'] : item.autoPublish ? ['--auto-publish'] : [])];
    const out = fs.openSync(path.join(dir, 'daily.out'), 'a');
    // Its own process group: Ctrl-C reaches only the queue, which then stops its runs properly.
    const child = spawn(process.execPath, args, {cwd: ROOT, detached: true, windowsHide: true, stdio: ['ignore', out, out], env: process.env});
    fs.closeSync(out);
    child.on('error', (e) => log.error(`queue: ${key}: ${e.message}`));
    children.set(item.id, child);
    editQueue((q) => {
      const i = q.items.find((x) => x.id === item.id);
      if (i) i.state = 'running';
    });
    log.info(`queue: ${from && from !== 'topic' ? `continuing from ${from}` : 'started'} ${key} (${label(item)})`);
  };

  const settle = (item: QueueItem) => {
    const st = item.run ? statusOfRun(item.run) : undefined;
    const ok = st?.state === 'done';
    const failed = Object.entries(st?.stages ?? {}).find(([, v]) => v?.state === 'failed');
    const byUser = failed?.[1]?.error === 'stopped by user';
    children.delete(item.id);
    const streak = editQueue((q) => {
      const i = q.items.find((x) => x.id === item.id);
      if (i) Object.assign(i, {state: ok ? 'done' : 'failed', endedAt: new Date().toISOString(), error: ok ? undefined : byUser ? 'stopped by you' : failed ? `stage "${failed[0]}" failed` : 'did not start — see daily.out'});
      if (ok) q.failStreak = 0;
      else if (!byUser) q.failStreak++;
      // Keep the list short: old finished entries go first.
      const old = q.items.filter((x) => x.state === 'done').slice(0, -50);
      q.items = q.items.filter((x) => !old.includes(x));
      return q.failStreak;
    });
    if (ok) log.info(`queue: finished ${item.run}`);
    else log.warn(`queue: ${item.run ?? label(item)} set aside (npm run queue -- retry ${item.id})`);
    return streak;
  };

  let saidHold = '';
  for (;;) {
    let q = readQueue();
    if (q.stop === 'now') {
      const live = q.items.filter((i) => i.state === 'running');
      log.info(`queue: stopping ${live.length} run(s); they continue at the next start`);
      for (const i of live) {
        const pid = (i.run && runLock(i.run)?.pid) || children.get(i.id)?.pid;
        if (pid) stopRun(pid);
      }
      for (let t = 0; t < 60 && live.some(busy); t++) await sleep(250);
      editQueue((x) => {
        for (const i of x.items) if (i.state === 'running') i.state = 'queued';
      });
      break;
    }
    let streak = q.failStreak;
    for (const i of q.items.filter((x) => x.state === 'running')) {
      if (busy(i)) continue;
      // Not started by this process and not finished: the queue itself was interrupted → put it back in line.
      if (!children.has(i.id) && i.run && statusOfRun(i.run).state !== 'done' && !Object.values(statusOfRun(i.run).stages).some((s) => s?.state === 'failed')) {
        editQueue((x) => void Object.assign(x.items.find((y) => y.id === i.id) ?? {}, {state: 'queued'}));
        continue;
      }
      streak = settle(i);
    }
    if (streak >= MAX_FAIL_STREAK && !readQueue().stop) {
      const why = `${streak} videos in a row failed — check the last log, then start the queue again`;
      log.error(`queue: ${why}`);
      editQueue((x) => void Object.assign(x, {stop: 'finish', hold: why}));
      await notify('Video queue stopped', why, {error: true});
    }

    q = readQueue();
    const d = decide(q, {today: todayLocal(), freeGb: freeGb(), waitingReview: waitingForReview(q)});
    const hold = d.do === 'hold' ? d.why : '';
    if (!q.stop && (q.hold ?? '') !== hold) editQueue((x) => void (x.hold = hold || undefined));
    if (hold && hold !== saidHold) {
      log.info(`queue: nothing new for now — ${hold}`);
      if (/approval|disk/.test(hold)) await notify('Video queue is waiting', hold);
    }
    saidHold = hold;
    if (d.do === 'finished') {
      if (!q.stop) await notify('Video queue is empty', 'Every video on the list is done. Add more, or set a repeating mix.');
      break;
    }
    if (d.do === 'refill') {
      editQueue((x) => void x.items.push(...mixRound(x.mix).map((m) => newItem({...m, skipUpload: x.mixSkipUpload}))));
      continue;
    }
    if (d.do === 'start') {
      try {
        start(d.item);
      } catch (e) {
        log.error(`queue: could not start ${label(d.item)}: ${(e as Error).message}`);
        editQueue((x) => {
          Object.assign(x.items.find((i) => i.id === d.item.id) ?? {}, {state: 'failed', error: (e as Error).message});
          x.failStreak++;
        });
      }
      continue;
    }
    await sleep(hold ? 5000 : 2000);
  }
  editQueue((q) => void (q.stop = undefined));
  log.info('queue: stopped');
  process.exit(0);
}

async function main() {
  const [cmd = 'status', arg] = process.argv.slice(2);
  const args = parseArgs();
  const word = arg && !arg.startsWith('--') ? arg : undefined;
  const num = (k: string, min: number, max: number) => {
    if (args[k] === undefined) return undefined;
    const n = Number(args[k]);
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`--${k} must be a number from ${min} to ${max}`);
    return n;
  };
  switch (cmd) {
    case 'start':
      return work();
    case 'status':
      break;
    case 'add': {
      const n = Math.floor(num('count', 1, 20) ?? 1);
      if (n > 1 && typeof args.topic === 'string') throw new Error('--count is for automatic topics; add each typed topic on its own');
      const items = Array.from({length: n}, () =>
        newItem({type: String(args.type) as ContentType, lang: String(args.lang) as Lang, channel: typeof args.channel === 'string' ? args.channel : undefined, topic: typeof args.topic === 'string' ? args.topic : undefined, skipUpload: Boolean(args['skip-upload']), autoPublish: Boolean(args['auto-publish'])}),
      );
      editQueue((q) => void q.items.push(...items));
      break;
    }
    case 'mix': {
      if (!word) throw new Error('say which mix, e.g. npm run queue -- mix society:hi:2,history:hi:1   (or: mix off)');
      const mix = parseMix(word);
      editQueue((q) => void Object.assign(q, {mix, mixSkipUpload: Boolean(args['skip-upload']) || undefined}));
      break;
    }
    case 'set': {
      const s = {perDay: num('per-day', 1, 24), maxReview: num('max-review', 1, 100), minFreeGb: num('min-free-gb', 1, 1000)};
      editQueue((q) => void Object.assign(q.settings, JSON.parse(JSON.stringify(s))));
      break;
    }
    case 'stop':
      if (!queueRunner()) throw new Error('the queue is not running');
      editQueue((q) => void (q.stop = args.now ? 'now' : 'finish'));
      break;
    case 'retry':
      if (!editQueue((q) => retryItems(q, word))) throw new Error('no failed video to retry');
      break;
    case 'remove':
      if (!word || !editQueue((q) => removeItem(q, word))) throw new Error('no such video on the list (or it is running: stop it first)');
      break;
    case 'clear':
      editQueue((q) => void (q.items = q.items.filter((i) => i.state !== 'done')));
      break;
    default:
      throw new Error(`unknown command "${cmd}" (start, status, add, mix, set, stop, retry, remove, clear)`);
  }
  show(readQueue());
}

main().catch((e) => {
  console.error(`queue: ${(e as Error).message}`);
  process.exit(1);
});
