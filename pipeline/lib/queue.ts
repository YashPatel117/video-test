/**
 * The to-do list for continuous runs: runs/.queue.json. Changed by the CLI (`npm run queue`), the dashboard and the
 * queue runner, always through `editQueue`. The decisions are pure functions, covered by tests/queue.test.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './fsx';
import {exclusively, lockHolder} from './lanes';
import {CONTENT_TYPES, LANGS, RUNS_DIR, runDirOf, type ContentType, type Lang} from './runs';
import {STAGES, readStatus, type RunStatus, type StageName} from './status';

export const QUEUE_FILE = path.join(RUNS_DIR, '.queue.json');
export const RUNNER_LOCK = path.join(RUNS_DIR, '.queue.lock');

export type QueueItem = {
  id: string;
  type: ContentType;
  lang: Lang;
  channel?: string;
  topic?: string;
  skipUpload?: boolean;
  autoPublish?: boolean;
  /** failed = set aside; `retry` puts it back and it continues where it stopped. */
  state: 'queued' | 'running' | 'done' | 'failed';
  /** Run key, once started. */
  run?: string;
  addedAt: string;
  endedAt?: string;
  error?: string;
};
export type MixEntry = {type: ContentType; lang: Lang; count: number};
export type Queue = {
  /** New videos per day, how many may wait for your approval, and the free disk space (GB) needed to start one. */
  settings: {perDay: number; maxReview: number; minFreeGb: number};
  /** Added again and again whenever the list is empty. */
  mix: MixEntry[];
  mixSkipUpload?: boolean;
  items: QueueItem[];
  startedToday: {date: string; count: number};
  /** finish = start nothing new and end when the current videos are done; now = stop them (they resume later). */
  stop?: 'finish' | 'now';
  failStreak: number;
  /** Why nothing new is being started. */
  hold?: string;
};

/** Videos in progress at once: one in the heavy lane and two being prepared. */
export const MAX_ACTIVE = 3;
/** Two failures in a row usually mean the computer or a login is the problem, not the video. */
export const MAX_FAIL_STREAK = 2;

const EMPTY = (): Queue => ({settings: {perDay: 2, maxReview: 4, minFreeGb: 5}, mix: [], items: [], startedToday: {date: '', count: 0}, failStreak: 0});

export function readQueue(file = QUEUE_FILE): Queue {
  if (!fs.existsSync(file)) return EMPTY();
  const q = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Queue>;
  return {...EMPTY(), ...q, settings: {...EMPTY().settings, ...q.settings}};
}

export function editQueue<T>(fn: (q: Queue) => T, file = QUEUE_FILE): T {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  return exclusively(file, () => {
    const q = readQueue(file);
    const out = fn(q);
    writeJsonAtomic(file, q);
    return out;
  });
}

export const queueRunner = () => lockHolder(RUNNER_LOCK);

let seq = 0;
export function newItem(o: Pick<QueueItem, 'type' | 'lang'> & Partial<QueueItem>): QueueItem {
  if (!CONTENT_TYPES.includes(o.type)) throw new Error(`type must be one of ${CONTENT_TYPES.join(', ')}`);
  if (!LANGS.includes(o.lang)) throw new Error(`language must be one of ${LANGS.join(', ')}`);
  const id = `${Date.now().toString(36).slice(-5)}${(process.pid % 1296).toString(36)}${(seq++).toString(36)}`;
  return {id, type: o.type, lang: o.lang, channel: o.channel, topic: o.topic?.trim() || undefined, skipUpload: o.skipUpload || undefined, autoPublish: (!o.skipUpload && o.autoPublish) || undefined, state: 'queued', addedAt: new Date().toISOString()};
}

/** "society:hi:2,history:hi" → entries. "off" → none. */
export function parseMix(text: string): MixEntry[] {
  if (/^(off|none|)$/i.test(text.trim())) return [];
  return text.split(',').map((part) => {
    const [type, lang, n = '1'] = part.trim().split(':');
    const count = Number(n);
    if (!CONTENT_TYPES.includes(type as ContentType) || !LANGS.includes(lang as Lang) || !Number.isInteger(count) || count < 1 || count > 10)
      throw new Error(`bad mix "${part.trim()}" — write type:language:count, e.g. society:hi:2,history:hi:1 (types ${CONTENT_TYPES.join(', ')}; languages ${LANGS.join(', ')})`);
    return {type: type as ContentType, lang: lang as Lang, count};
  });
}

/** One round of the mix, alternating so the same kind does not come twice in a row when avoidable. */
export function mixRound(mix: MixEntry[]): Pick<QueueItem, 'type' | 'lang'>[] {
  const out: Pick<QueueItem, 'type' | 'lang'>[] = [];
  for (let i = 0; i < Math.max(0, ...mix.map((m) => m.count)); i++) for (const m of mix) if (i < m.count) out.push({type: m.type, lang: m.lang});
  return out;
}

export type Situation = {today: string; freeGb: number; waitingReview: number};
export type Decision = {do: 'start'; item: QueueItem} | {do: 'refill'} | {do: 'hold'; why: string} | {do: 'wait'} | {do: 'finished'};

/** What the runner should do next. */
export function decide(q: Queue, s: Situation): Decision {
  const running = q.items.filter((i) => i.state === 'running').length;
  if (q.stop) return running ? {do: 'wait'} : {do: 'finished'};
  if (running >= MAX_ACTIVE) return {do: 'wait'};
  const next = q.items.find((i) => i.state === 'queued' && i.run) ?? q.items.find((i) => i.state === 'queued');
  if (!next && !q.mix.length) return running ? {do: 'wait'} : {do: 'finished'};
  if (s.freeGb < q.settings.minFreeGb) return {do: 'hold', why: `only ${s.freeGb.toFixed(1)} GB of disk space is free (needs ${q.settings.minFreeGb} GB)`};
  if (next?.run) return {do: 'start', item: next}; // already begun: finishing it costs no new video
  if (s.waitingReview >= q.settings.maxReview) return {do: 'hold', why: `${s.waitingReview} videos are waiting for your approval (limit ${q.settings.maxReview})`};
  const today = q.startedToday.date === s.today ? q.startedToday.count : 0;
  if (today >= q.settings.perDay) return {do: 'hold', why: `today's ${q.settings.perDay} video(s) are started; the next one starts tomorrow`};
  return next ? {do: 'start', item: next} : {do: 'refill'};
}

/** Where a started run goes on: its first stage that is not finished. */
export function resumeStage(status: Pick<RunStatus, 'stages'>): StageName | undefined {
  return STAGES.find((s) => !['done', 'skipped'].includes(status.stages[s]?.state ?? 'pending'));
}

export function runDirOfKey(key: string): string {
  const [ch, id] = key.split('/');
  return runDirOf(ch, id);
}
export const statusOfRun = (key: string) => readStatus(runDirOfKey(key), '');

/** Finished queue videos that are not public yet (uploaded private, or not uploaded). `clear` takes them off the list. */
export function waitingForReview(q: Queue): number {
  return q.items.filter((i) => {
    if (i.state !== 'done' || !i.run || !fs.existsSync(runDirOfKey(i.run))) return false;
    try {
      const up = JSON.parse(fs.readFileSync(path.join(runDirOfKey(i.run), 'upload.json'), 'utf8')) as {youtube?: Record<string, {privacy: string}>};
      const vids = Object.values(up.youtube ?? {});
      return !vids.length || vids.some((v) => v.privacy === 'private');
    } catch {
      return true;
    }
  }).length;
}

/** `retry`: failed items go back in line; with no id, all of them. */
export function retryItems(q: Queue, id?: string): number {
  const back = q.items.filter((i) => i.state === 'failed' && (!id || i.id === id));
  for (const i of back) Object.assign(i, {state: 'queued', error: undefined, endedAt: undefined});
  return back.length;
}
/** Takes an item that is not running off the list (its run folder stays). */
export function removeItem(q: Queue, id: string): boolean {
  const n = q.items.length;
  q.items = q.items.filter((i) => i.id !== id || i.state === 'running');
  return q.items.length < n;
}
