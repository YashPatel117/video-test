/**
 * Channels + runs.
 *
 * A run is one video job (long + Shorts) for one channel, content type and language:
 *   runs/<channel>/<YYYY-MM-DD>-<type>-<lang>[-N]/        e.g. runs/main/2026-11-15-history-hi
 *     run.json      {channel, id, date, contentType, lang, topicMode, topicInput, createdAt}
 *     topic.json, research.json, plan.json, assets/, audio/, captions.json, out/, qa.json, upload.json, status.json …
 *
 * Every stage takes `--run <channel>/<id>` (or `--plan <file>`; `--date D` still works for the default channel
 * when there is exactly one run that day). Channels are configured in data/channels.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './fsx';

export const CONTENT_TYPES = ['space', 'history', 'news'] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];
export const LANGS = ['en', 'hi'] as const;
export type Lang = (typeof LANGS)[number];

export type Channel = {id: string; name: string; youtube: string; contentTypes: ContentType[]; languages: Lang[]};
export type RunMeta = {
  channel: string;
  id: string;
  date: string;
  contentType: ContentType;
  lang: Lang;
  topicMode: 'auto' | 'manual';
  /** Manual mode: the scenario / topic the user typed. */
  topicInput?: string;
  /** Narration engine: kokoro (fast, default) or parler (AI4Bharat Indic Parler-TTS — more natural Hindi, slower). */
  voiceEngine?: 'kokoro' | 'parler';
  /** Set when Parler kept failing and the run switched to Kokoro by itself (the reason, for the dashboard / log). */
  voiceFallback?: string;
  /** Run settings, remembered so "resume" / "run from here" behave like the original start (daily.ts). */
  skipUpload?: boolean;
  autoPublish?: boolean;
  createdAt: string;
};

const ROOT = process.cwd();
export const RUNS_DIR = path.join(ROOT, 'runs');
const CHANNELS_FILE = path.join(ROOT, 'data', 'channels.json');

export function channels(): {default: string; list: Channel[]} {
  const raw = fs.existsSync(CHANNELS_FILE)
    ? (JSON.parse(fs.readFileSync(CHANNELS_FILE, 'utf8')) as {default: string; channels: Record<string, Omit<Channel, 'id'>>})
    : {default: 'main', channels: {main: {name: 'Orbit Notes', youtube: 'YT', contentTypes: [...CONTENT_TYPES], languages: [...LANGS]}}};
  return {default: raw.default, list: Object.entries(raw.channels).map(([id, c]) => ({id, ...c}))};
}

export function channel(id?: string): Channel {
  const c = channels();
  const ch = c.list.find((x) => x.id === (id ?? c.default));
  if (!ch) throw new Error(`Unknown channel "${id}" (data/channels.json has: ${c.list.map((x) => x.id).join(', ')})`);
  return ch;
}

export const runDirOf = (channelId: string, id: string) => path.join(RUNS_DIR, channelId, id);
export const runKey = (m: Pick<RunMeta, 'channel' | 'id'>) => `${m.channel}/${m.id}`;
const isRunId = (s: string) => /^\d{4}-\d{2}-\d{2}(-[a-z]+-[a-z]{2})?(-\d+)?$/.test(s);

/** run.json, or defaults inferred from the folder (older runs). */
export function readRunMeta(runDir: string): RunMeta {
  const file = path.join(runDir, 'run.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) as RunMeta;
  const id = path.basename(runDir);
  const parent = path.basename(path.dirname(runDir));
  const m = /^(\d{4}-\d{2}-\d{2})(?:-([a-z]+)-([a-z]{2}))?/.exec(id);
  return {
    channel: parent === 'runs' ? channels().default : parent,
    id,
    date: m?.[1] ?? id,
    contentType: (m?.[2] as ContentType) ?? 'space',
    lang: (m?.[3] as Lang) ?? 'en',
    topicMode: 'auto',
    createdAt: new Date(0).toISOString(),
  };
}

export function writeRunMeta(meta: RunMeta) {
  const dir = runDirOf(meta.channel, meta.id);
  fs.mkdirSync(dir, {recursive: true});
  writeJsonAtomic(path.join(dir, 'run.json'), meta);
}

/** Creates a new run folder (unique id: date-type-lang, then -2, -3 … if taken). */
export function createRun(opts: {channel?: string; contentType: ContentType; lang: Lang; topicInput?: string; date: string; voiceEngine?: 'kokoro' | 'parler'}): RunMeta {
  const ch = channel(opts.channel);
  if (!ch.contentTypes.includes(opts.contentType)) throw new Error(`Channel "${ch.id}" does not do "${opts.contentType}" (data/channels.json)`);
  if (!ch.languages.includes(opts.lang)) throw new Error(`Channel "${ch.id}" does not do language "${opts.lang}"`);
  const base = `${opts.date}-${opts.contentType}-${opts.lang}`;
  let id = base;
  for (let n = 2; fs.existsSync(runDirOf(ch.id, id)); n++) id = `${base}-${n}`;
  const meta: RunMeta = {
    channel: ch.id,
    id,
    date: opts.date,
    contentType: opts.contentType,
    lang: opts.lang,
    topicMode: opts.topicInput ? 'manual' : 'auto',
    topicInput: opts.topicInput?.trim() || undefined,
    voiceEngine: opts.voiceEngine === 'parler' ? 'parler' : undefined,
    createdAt: new Date().toISOString(),
  };
  writeRunMeta(meta);
  return meta;
}

/** All runs (newest first), optionally for one channel. Only folders that look like runs. */
export function listRuns(channelId?: string): RunMeta[] {
  if (!fs.existsSync(RUNS_DIR)) return [];
  const chans = channelId ? [channelId] : fs.readdirSync(RUNS_DIR).filter((d) => fs.statSync(path.join(RUNS_DIR, d)).isDirectory() && !d.startsWith('.'));
  const out: RunMeta[] = [];
  for (const ch of chans) {
    const dir = path.join(RUNS_DIR, ch);
    if (!fs.existsSync(dir)) continue;
    for (const id of fs.readdirSync(dir)) {
      const rd = path.join(dir, id);
      if (!isRunId(id) || !fs.statSync(rd).isDirectory()) continue;
      if (!['run.json', 'status.json', 'topic.json', 'plan.json'].some((f) => fs.existsSync(path.join(rd, f)))) continue;
      out.push(readRunMeta(rd));
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

/** `--run ch/id` | `--plan file` | `--date D` (default channel, exactly one run that day). */
export function resolveRunDir(args: Record<string, string | true>): string {
  if (typeof args.run === 'string') {
    const [a, b] = args.run.split(/[\\/]/);
    const dir = b ? runDirOf(a, b) : runDirOf(channels().default, a);
    if (!fs.existsSync(dir)) throw new Error(`Run not found: ${args.run} (${path.relative(ROOT, dir)})`);
    return dir;
  }
  if (typeof args.plan === 'string') return path.dirname(path.resolve(ROOT, args.plan));
  if (typeof args.date === 'string') {
    const ch = typeof args.channel === 'string' ? args.channel : channels().default;
    const exact = runDirOf(ch, args.date);
    if (fs.existsSync(exact)) return exact;
    const matches = listRuns(ch).filter((r) => r.date === args.date);
    if (matches.length === 1) return runDirOf(ch, matches[0].id);
    if (matches.length > 1) throw new Error(`Several runs on ${args.date}: ${matches.map((m) => m.id).join(', ')} — pass --run ${ch}/<id>`);
    throw new Error(`No run on ${args.date} for channel "${ch}"`);
  }
  throw new Error('Pass --run <channel>/<run-id> (or --plan <path/to/plan.json>)');
}
