/**
 * Process-tree helpers. Stopping a run must also stop the stage it spawned and that
 * stage's own children (tsx → node → Remotion's Chrome, which puppeteer starts in its own
 * process group, so killing a process group is not enough).
 */
import {spawnSync} from 'node:child_process';

/** Stops a `daily` process: it cleans up after itself on unix; Windows has no such signal, so take the tree down. */
export function stopRun(pid: number) {
  if (process.platform === 'win32') return void killTree(pid);
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // already gone
  }
  setTimeout(() => void killTree(pid, 2000), 6000);
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** `pid` and all its descendants (unix: from `ps`; Windows: taskkill /T handles the tree itself). */
export function descendants(pid: number): number[] {
  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], {encoding: 'utf8'});
  if (r.status !== 0) return [pid];
  const kids = new Map<number, number[]>();
  for (const line of r.stdout.split('\n')) {
    const [p, pp] = line.trim().split(/\s+/).map(Number);
    if (p && pp) kids.set(pp, [...(kids.get(pp) ?? []), p]);
  }
  const out: number[] = [];
  const walk = (p: number) => {
    out.push(p);
    for (const k of kids.get(p) ?? []) walk(k);
  };
  walk(pid);
  return out;
}

/** SIGTERM the whole tree, then SIGKILL whatever is still alive after `graceMs`. */
export async function killTree(pid: number, graceMs = 3000): Promise<void> {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
    return;
  }
  const tree = descendants(pid);
  for (const p of tree) {
    try {
      process.kill(p, 'SIGTERM');
    } catch {
      // already gone
    }
  }
  const until = Date.now() + graceMs;
  while (Date.now() < until && tree.some(alive)) await new Promise((r) => setTimeout(r, 200));
  for (const p of tree) {
    try {
      if (alive(p)) process.kill(p, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}
