/**
 * data/history.json — one entry per finished run, used to avoid repeating
 * topics, titles, formats and looks (topic dedupe + planner variety).
 */
import fs from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './fsx';
import type {Plan} from '../schema';
import {ROOT} from './cli';
import {exclusively} from './lanes';
import {listRuns, runDirOf} from './runs';

export type HistoryEntry = {
  date: string;
  channel?: string;
  runId?: string;
  contentType?: string;
  /** The part of life / subject area (niches.ts `areas`). */
  area?: string;
  lang?: string;
  topic: string;
  title: string;
  format?: string;
  palette?: string;
  captionStyle?: string;
  musicMood?: string;
  voiceId?: string;
  hook?: string;
  shorts?: string[];
  source?: string;
  experiment?: string;
};
export type History = {runs: HistoryEntry[]};

export const HISTORY_FILE = path.join(ROOT, 'data', 'history.json');

export function readHistory(): History {
  if (!fs.existsSync(HISTORY_FILE)) return {runs: []};
  const h = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')) as Partial<History>;
  return {runs: Array.isArray(h.runs) ? h.runs : []};
}

const entryOf = (plan: Plan, meta: {channel: string; id: string; contentType: string; lang: string}, source?: string, area?: string): HistoryEntry => ({
  date: plan.date,
  channel: meta.channel,
  runId: meta.id,
  contentType: meta.contentType,
  area,
  lang: meta.lang,
  topic: plan.topic,
  title: plan.long.title,
  format: plan.format,
  palette: plan.style.palette,
  captionStyle: plan.style.captionStyle,
  musicMood: plan.music.mood,
  voiceId: plan.voice.voiceId,
  hook: plan.scenes[0]?.narration,
  shorts: plan.shorts.map((s) => s.title),
  source,
  experiment: plan.experiment,
});

/** Raw file, never throws: another run may be in the middle of anything. */
function peek<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/**
 * Runs of the last two weeks that are not in history yet (being made, waiting, or failed and resumable): their
 * topics are taken too. An auto run counts once research chose its story; before that topic.json is a placeholder.
 */
export function unfinishedRuns(recorded = readHistory().runs): HistoryEntry[] {
  const known = new Set(recorded.map((r) => `${r.channel ?? 'main'}/${r.runId ?? r.date}`));
  const cutoff = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
  return listRuns().reverse().flatMap((meta): HistoryEntry[] => {
    if (meta.date < cutoff || known.has(`${meta.channel}/${meta.id}`)) return [];
    const dir = runDirOf(meta.channel, meta.id);
    const t = peek<{topic: string; angle?: string; area?: string; pickedBy: string; candidates?: unknown[]}>(path.join(dir, 'topic.json'));
    try {
      const plan = peek<Plan>(path.join(dir, 'plan.json'));
      if (plan) return [entryOf(plan, meta, undefined, t?.area)];
    } catch {
      // half-made plan: fall back to its topic
    }
    const chosen = t && !(t.pickedBy === 'score' && (t.candidates?.length ?? 0) > 1) ? t.topic : meta.topicInput;
    return chosen ? [{date: meta.date, channel: meta.channel, runId: meta.id, contentType: meta.contentType, area: t?.area, lang: meta.lang, topic: chosen, title: chosen}] : [];
  });
}

/** Finished + unfinished runs. */
function allRuns(): HistoryEntry[] {
  const {runs} = readHistory();
  // Entries without an area (recorded by an older version): the run's own topic.json knows it.
  const areaOf = (r: HistoryEntry) => r.area ?? (r.runId ? peek<{area?: string}>(path.join(runDirOf(r.channel ?? 'main', r.runId), 'topic.json'))?.area : undefined);
  return [...runs.map((r) => ({...r, area: areaOf(r)})), ...unfinishedRuns(runs)];
}

/** Newest first, excluding run `excludeRunId` itself (re-runs); optionally one channel / content type. */
export function recentRuns(n: number, excludeRunId?: string, filter: {channel?: string; contentType?: string} = {}): HistoryEntry[] {
  return allRuns()
    .filter((r) => (r.runId ?? r.date) !== excludeRunId)
    .filter((r) => !filter.channel || (r.channel ?? 'main') === filter.channel)
    .filter((r) => !filter.contentType || (r.contentType ?? 'space') === filter.contentType)
    .reverse() // both lists are oldest first within a day
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, n);
}

/** Adds or replaces the entry for this run. */
export function recordRun(plan: Plan, meta: {channel: string; id: string; contentType: string; lang: string}, source?: string, area?: string) {
  exclusively(HISTORY_FILE, () => {
    const h = readHistory();
    h.runs = [...h.runs.filter((r) => (r.runId ?? r.date) !== meta.id), entryOf(plan, meta, source, area)].sort((a, b) => a.date.localeCompare(b.date));
    writeJsonAtomic(HISTORY_FILE, h);
  });
}

const STOP = new Set(
  'a an the of in on at to for and or but is are was were be been with from by as it its this that these those how why what when where who which new nasa s'.split(' '),
);

export function keywords(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[’']/g, '')
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2 && !STOP.has(w))
      .map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)),
  );
}

/** Overlap coefficient of keyword sets (0..1). */
export function similarity(a: string, b: string): number {
  const ka = keywords(a);
  const kb = keywords(b);
  if (!ka.size || !kb.size) return 0;
  let n = 0;
  for (const w of ka) if (kb.has(w)) n++;
  return n / Math.min(ka.size, kb.size);
}

/** The most similar past run, if any is similar enough to count as a repeat. */
export function findRepeat(text: string, days = 120, threshold = 0.6, contentType?: string, excludeRunId?: string): HistoryEntry | undefined {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  let best: {r: HistoryEntry; s: number} | undefined;
  for (const r of allRuns()) {
    if (excludeRunId && (r.runId ?? r.date) === excludeRunId) continue;
    if (r.date < cutoff || (contentType && (r.contentType ?? 'space') !== contentType)) continue;
    const s = Math.max(similarity(text, r.topic), similarity(text, r.title));
    if (s >= threshold && (!best || s > best.s)) best = {r, s};
  }
  return best?.r;
}
