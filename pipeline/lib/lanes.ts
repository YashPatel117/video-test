/**
 * Lets several runs share this computer (used by `daily`, so it works for queued and manual runs alike).
 *
 * Every stage belongs to a lane, and a lane has a fixed number of places:
 *   web     topic, research, plan, upload   2   mostly waiting for the internet / Claude
 *   images  assets                          1   Wikimedia asks for one download at a time
 *   heavy   voice … qa                      1   CPU + memory: two renders at once are slower than one after the other
 *   learn   learn                           1   writes data/analytics.json + insights.md
 *   pick-<type>  topic + research of auto runs   1   so two runs can never choose the same story
 * LANE_WEB / LANE_HEAVY in .env change the first and third number.
 *
 * A place is a small file in runs/.lanes naming the process that holds it; a place whose process is gone is free.
 * Waiting runs leave a ticket, and the oldest run goes first, so a started video is finished before a newer one.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {writeJsonAtomic} from './fsx';
import {alive} from './proc';
import {RUNS_DIR} from './runs';
import type {StageName} from './status';

export type Lane = 'web' | 'images' | 'heavy' | 'learn' | `pick-${string}`;
export type Holder = {pid: number; run: string; at: string; order?: string; stage?: string};

const LANE: Record<StageName, Lane> = {
  topic: 'web', research: 'web', plan: 'web', upload: 'web',
  assets: 'images',
  voice: 'heavy', captions: 'heavy', music: 'heavy', render: 'heavy', qa: 'heavy',
  learn: 'learn',
};
export const laneOf = (stage: StageName): Lane => LANE[stage];

export function capacity(lane: Lane): number {
  const n = lane === 'web' ? Number(process.env.LANE_WEB || 2) : lane === 'heavy' ? Number(process.env.LANE_HEAVY || 1) : 1;
  return Number.isInteger(n) && n > 0 ? n : 1;
}

/** Is the process that wrote this still running? (A pid from before the last restart means nothing.) */
export function holds(h: Holder): boolean {
  const boot = Date.now() - os.uptime() * 1000;
  return Date.parse(h.at) > boot - 5000 && alive(h.pid);
}

function readHolder(file: string): Holder | 'busy' | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Holder;
  } catch {
    // Being written at this very moment, or left half-written by a crash.
    try {
      return Date.now() - fs.statSync(file).mtimeMs < 10_000 ? 'busy' : undefined;
    } catch {
      return undefined;
    }
  }
}

/** Creates `file` only if nobody holds it. Returns false when it is taken. */
function claim(file: string, me: Holder): boolean {
  if (fs.existsSync(file)) {
    const h = readHolder(file);
    if (h === 'busy' || (h && holds(h))) return false;
    // Take the dead holder's file aside; if another process was quicker, what we moved is its fresh claim → put it back.
    const aside = `${file}.${process.pid}.old`;
    try {
      fs.renameSync(file, aside);
    } catch {
      return false;
    }
    const moved = readHolder(aside);
    if (moved === 'busy' || (moved && holds(moved))) {
      fs.renameSync(aside, file);
      return false;
    }
    fs.rmSync(aside, {force: true});
  }
  try {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, JSON.stringify(me), {flag: 'wx'});
    return true;
  } catch (e) {
    if (['EEXIST', 'EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) return false;
    throw e;
  }
}

function drop(file: string) {
  const h = readHolder(file);
  if (h && h !== 'busy' && h.pid === process.pid) fs.rmSync(file, {force: true});
}

/** Files to give back if this process ends for any reason it can still notice. */
const mine = new Set<string>();
let hooked = false;
function remember(file: string) {
  mine.add(file);
  if (!hooked) process.on('exit', () => mine.forEach(drop));
  hooked = true;
}
const giveBack = (file: string) => {
  drop(file);
  mine.delete(file);
};

// ------------------------------------------------------------------ lanes

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits for a place in the lane; returns the function that gives it back. */
export async function enterLane(
  lane: Lane,
  who: {run: string; order: string; stage?: string},
  opts: {dir?: string; pollMs?: number; onWait?: () => void} = {},
): Promise<() => void> {
  const dir = opts.dir ?? path.join(RUNS_DIR, '.lanes');
  const me: Holder = {pid: process.pid, at: new Date().toISOString(), ...who};
  const ticket = path.join(dir, `${lane}.wait.${process.pid}.${who.run.replace(/[^\w-]/g, '_')}.json`);
  writeJsonAtomic(ticket, me);
  remember(ticket);
  const slots = Array.from({length: capacity(lane)}, (_, i) => path.join(dir, `${lane}.${i}.json`));
  let told = false;
  for (;;) {
    const waiting = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith(`${lane}.wait.`) && f.endsWith('.json'))
      .flatMap((f) => {
        const h = readHolder(path.join(dir, f));
        if (!h || h === 'busy') return [];
        if (holds(h)) return [{f, h}];
        fs.rmSync(path.join(dir, f), {force: true});
        return [];
      })
      .sort((a, b) => (a.h.order ?? '').localeCompare(b.h.order ?? '') || a.f.localeCompare(b.f));
    const place = waiting.findIndex((w) => w.f === path.basename(ticket));
    const free = slots.filter((s) => {
      const h = readHolder(s);
      return !h || (h !== 'busy' && !holds(h));
    });
    if (place < free.length) {
      const got = free.find((s) => claim(s, me));
      if (got) {
        remember(got);
        giveBack(ticket);
        return () => giveBack(got);
      }
    }
    if (!told) opts.onWait?.();
    told = true;
    await sleep(opts.pollMs ?? 1000);
  }
}

// ------------------------------------------------------------------ one process per run

const runLockFile = (key: string) => path.join(RUNS_DIR, '.locks', `${key.replace(/[^\w-]/g, '__')}.json`);

/** The process working on this run, if any. */
export function runLock(key: string): Holder | undefined {
  const h = readHolder(runLockFile(key));
  return h && h !== 'busy' && holds(h) ? h : undefined;
}

export function lockRun(key: string) {
  const file = runLockFile(key);
  if (!claim(file, {pid: process.pid, run: key, at: new Date().toISOString()})) throw new Error(`${key} is already being worked on (pid ${runLock(key)?.pid ?? '?'})`);
  remember(file);
}

/** Every run being worked on right now, oldest first. */
export function activeRuns(): Holder[] {
  const dir = path.join(RUNS_DIR, '.locks');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => {
      const h = readHolder(path.join(dir, f));
      return h && h !== 'busy' && holds(h) ? [h] : [];
    })
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** A single-instance lock at any path (the queue runner). */
export function lockFile(file: string, label: string): boolean {
  const ok = claim(file, {pid: process.pid, run: label, at: new Date().toISOString()});
  if (ok) remember(file);
  return ok;
}
export function lockHolder(file: string): Holder | undefined {
  const h = readHolder(file);
  return h && h !== 'busy' && holds(h) ? h : undefined;
}

/** Read-change-write of a shared JSON file: one process at a time (short, synchronous work only). */
export function exclusively<T>(file: string, fn: () => T): T {
  const lock = `${file}.lock`;
  const until = Date.now() + 20_000;
  while (!claim(lock, {pid: process.pid, run: '', at: new Date().toISOString()})) {
    if (Date.now() > until) throw new Error(`${path.basename(file)} is locked by another process (${lock})`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
  try {
    return fn();
  } finally {
    drop(lock);
  }
}
