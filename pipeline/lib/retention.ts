/**
 * Disk housekeeping: old runs keep their plan, manifests, logs, qa/upload results and thumbnail,
 * but lose the heavy media (videos, stage assets, narration wavs, render staging).
 */
import fs from 'node:fs';
import path from 'node:path';
import {runLock} from './lanes';
import {listRuns, runDirOf, runKey} from './runs';

const HEAVY_KEEP = new Set(['assets.json']);

function dirSize(p: string): number {
  if (!fs.existsSync(p)) return 0;
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((n, f) => n + dirSize(path.join(p, f)), 0);
}

/** Strips media from runs older than `days` (all channels). Returns bytes freed. */
export function pruneRuns(days: number, today: string): number {
  const cutoff = new Date(new Date(`${today}T00:00:00`).getTime() - days * 86_400_000).toLocaleDateString('en-CA');
  let freed = 0;
  for (const r of listRuns()) {
    if (r.date >= cutoff || runLock(runKey(r))) continue;
    const run = runDirOf(r.channel, r.id);
    const targets = [path.join(run, '.render-public'), path.join(run, 'out', 'preview')];
    const out = path.join(run, 'out');
    if (fs.existsSync(out)) for (const f of fs.readdirSync(out)) if (f.endsWith('.mp4')) targets.push(path.join(out, f));
    for (const sub of ['assets', 'audio']) {
      const dir = path.join(run, sub);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) if (!HEAVY_KEEP.has(f) && !f.endsWith('.json')) targets.push(path.join(dir, f));
    }
    for (const t of targets) {
      freed += dirSize(t);
      fs.rmSync(t, {recursive: true, force: true});
    }
  }
  return freed;
}
