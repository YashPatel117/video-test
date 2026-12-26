import {spawn} from 'node:child_process';

/**
 * Keeps a Mac from idle-sleeping while process `pid` lives (the screen may still turn off). On battery macOS sleeps after
 * a minute without input, and every stage freezes with it. caffeinate ends by itself with `pid`; closing the lid still sleeps.
 * Windows: the power setting in docs/WINDOWS.md covers this.
 */
export function keepAwake(pid = process.pid): number | undefined {
  if (process.platform !== 'darwin') return undefined;
  const child = spawn('/usr/bin/caffeinate', ['-i', '-w', String(pid)], {stdio: 'ignore', detached: true});
  child.on('error', () => undefined); // never a reason to fail a run
  child.unref();
  return child.pid;
}
