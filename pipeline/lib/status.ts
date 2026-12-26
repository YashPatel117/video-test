/**
 * <runDir>/status.json — live state of a run, written by `daily` (and read by the dashboard).
 * Render progress lives in <runDir>/render-progress.json (written by render.ts).
 */
import fs from 'node:fs';
import path from 'node:path';

export const STAGES = ['topic', 'research', 'plan', 'assets', 'voice', 'captions', 'music', 'render', 'qa', 'upload', 'learn'] as const;
export type StageName = (typeof STAGES)[number];
export type StageState = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export type StageStatus = {state: StageState; startedAt?: string; endedAt?: string; durationMs?: number; error?: string};
export type RunStatus = {
  date: string;
  state: 'idle' | 'running' | 'done' | 'failed';
  pid?: number;
  current?: StageName;
  /** The current stage waits for its turn: other runs hold this lane (lib/lanes.ts). */
  waiting?: string;
  startedAt?: string;
  endedAt?: string;
  stages: Partial<Record<StageName, StageStatus>>;
};

export const statusPath = (runDir: string) => path.join(runDir, 'status.json');

export function readStatus(runDir: string, date: string): RunStatus {
  try {
    return JSON.parse(fs.readFileSync(statusPath(runDir), 'utf8')) as RunStatus;
  } catch {
    return {date, state: 'idle', stages: {}};
  }
}

/** Read-modify-write (atomic rename so readers never see half a file). */
export function updateStatus(runDir: string, date: string, fn: (s: RunStatus) => void): RunStatus {
  const s = readStatus(runDir, date);
  fn(s);
  fs.mkdirSync(runDir, {recursive: true});
  const tmp = `${statusPath(runDir)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, statusPath(runDir));
  return s;
}

export type RenderJobProgress = {
  label: string;
  composition: 'LongVideo' | 'Short' | 'Thumbnail';
  shortId?: string;
  totalFrames: number;
  renderedFrames: number;
  encodedFrames: number;
  state: 'pending' | 'rendering' | 'mastering' | 'done';
  startedAt?: string;
  endedAt?: string;
};
export type RenderProgress = {updatedAt: string; current?: string; jobs: RenderJobProgress[]};
export const renderProgressPath = (runDir: string) => path.join(runDir, 'render-progress.json');

export function writeRenderProgress(runDir: string, p: RenderProgress) {
  const file = renderProgressPath(runDir);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({...p, updatedAt: new Date().toISOString()}));
  fs.renameSync(tmp, file);
}
