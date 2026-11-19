/**
 * Installs / removes / shows the daily run in the OS scheduler.
 *   macOS   → launchd agent ~/Library/LaunchAgents/<label>.plist (runs a missed run after the Mac wakes)
 *   Windows → Task Scheduler task via PowerShell Register-ScheduledTask (-StartWhenAvailable)
 * The job runs `node <tsx> pipeline/daily.ts [args]` in this folder with a PATH that includes the
 * node, ffmpeg and claude binaries found at install time. Output: runs/scheduler.log.
 *
 * Usage:
 *   npm run schedule -- install --time 07:00 [--args "--skip-upload"]
 *   npm run schedule -- status
 *   npm run schedule -- remove
 */
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ROOT, parseArgs} from '../lib/cli';

const LABEL = 'com.autovideochannel.daily';
const TASK = 'AutoVideoChannel Daily';
const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const LOG = path.join(ROOT, 'runs', 'scheduler.log');

const which = (bin: string): string | undefined => {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], {encoding: 'utf8'});
  return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() || undefined : undefined;
};

function toolPath(): string {
  const dirs = new Set<string>([path.dirname(process.execPath)]);
  for (const b of ['ffmpeg', 'ffprobe', 'claude']) {
    const p = which(b);
    if (!p) throw new Error(`"${b}" not found on PATH — install it before scheduling`);
    dirs.add(path.dirname(p));
  }
  const sys = process.platform === 'win32' ? [] : ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  return [...dirs, ...sys].join(path.delimiter);
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------------- macOS (launchd) ----------------
const plistPath = () => path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const domain = () => `gui/${process.getuid?.() ?? 501}`;

function macInstall(hour: number, minute: number, extra: string[]) {
  const argv = [process.execPath, TSX_CLI, 'pipeline/daily.ts', ...extra];
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${argv.map((a) => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>WorkingDirectory</key><string>${xml(ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${xml(toolPath())}</string>
    <key>HOME</key><string>${xml(os.homedir())}</string>
    <!-- claude CLI finds its login (keychain) by user name: without USER/LOGNAME it reports "Not logged in". -->
    <key>USER</key><string>${xml(os.userInfo().username)}</string>
    <key>LOGNAME</key><string>${xml(os.userInfo().username)}</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>${hour}</integer><key>Minute</key><integer>${minute}</integer></dict>
  <key>StandardOutPath</key><string>${xml(LOG)}</string>
  <key>StandardErrorPath</key><string>${xml(LOG)}</string>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
`;
  fs.mkdirSync(path.dirname(plistPath()), {recursive: true});
  fs.mkdirSync(path.dirname(LOG), {recursive: true});
  spawnSync('launchctl', ['bootout', `${domain()}/${LABEL}`], {stdio: 'ignore'}); // replace if present
  fs.writeFileSync(plistPath(), plist);
  const r = spawnSync('launchctl', ['bootstrap', domain(), plistPath()], {encoding: 'utf8'});
  if (r.status !== 0) throw new Error(`launchctl bootstrap failed: ${r.stderr || r.stdout}`);
}

function macStatus(): string {
  if (!fs.existsSync(plistPath())) return 'not installed';
  const r = spawnSync('launchctl', ['print', `${domain()}/${LABEL}`], {encoding: 'utf8'});
  if (r.status !== 0) return `plist exists (${plistPath()}) but the job is not loaded — run install again`;
  const pick = (k: string) => new RegExp(`\\n\\s*${k} = ([^\\n]+)`).exec(r.stdout)?.[1]?.trim();
  const plist = fs.readFileSync(plistPath(), 'utf8');
  const h = /<key>Hour<\/key><integer>(\d+)/.exec(plist)?.[1];
  const m = /<key>Minute<\/key><integer>(\d+)/.exec(plist)?.[1];
  return `installed: daily at ${h?.padStart(2, '0')}:${m?.padStart(2, '0')} · state ${pick('state') ?? '?'} · runs ${pick('runs') ?? '0'} · last exit ${pick('last exit code') ?? '-'}`;
}

function macRemove() {
  spawnSync('launchctl', ['bootout', `${domain()}/${LABEL}`], {stdio: 'ignore'});
  fs.rmSync(plistPath(), {force: true});
}

// ---------------- Windows (Task Scheduler) ----------------
const ps = (script: string) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {encoding: 'utf8'});
const psq = (s: string) => `'${s.replace(/'/g, "''")}'`;

function winInstall(hour: number, minute: number, extra: string[]) {
  // A small .cmd wrapper keeps the working dir, PATH and log redirection in one place.
  const cmdFile = path.join(ROOT, 'runs', '.scheduler', 'run-daily.cmd');
  fs.mkdirSync(path.dirname(cmdFile), {recursive: true});
  const q = (s: string) => `"${s}"`;
  fs.writeFileSync(
    cmdFile,
    ['@echo off', `cd /d ${q(ROOT)}`, `set "PATH=${toolPath()};%PATH%"`, `${q(process.execPath)} ${q(TSX_CLI)} pipeline\\daily.ts ${extra.map(q).join(' ')} >> ${q(LOG)} 2>&1`, ''].join('\r\n'),
  );
  const at = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const r = ps(
    [
      `$a = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ${psq(`/c "${cmdFile}"`)} -WorkingDirectory ${psq(ROOT)}`,
      `$t = New-ScheduledTaskTrigger -Daily -At ${psq(at)}`,
      '$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 4) -AllowStartIfOnBatteries',
      `Register-ScheduledTask -TaskName ${psq(TASK)} -Action $a -Trigger $t -Settings $s -Force | Out-Null`,
    ].join('; '),
  );
  if (r.status !== 0) throw new Error(`Register-ScheduledTask failed: ${r.stderr || r.stdout}`);
}

function winStatus(): string {
  const r = ps(`$t = Get-ScheduledTask -TaskName ${psq(TASK)} -ErrorAction SilentlyContinue; if (-not $t) { 'not installed' } else { $i = $t | Get-ScheduledTaskInfo; "installed: state $($t.State) · next $($i.NextRunTime) · last $($i.LastRunTime) · last result $($i.LastTaskResult)" }`);
  return (r.stdout || r.stderr).trim();
}

function winRemove() {
  ps(`Unregister-ScheduledTask -TaskName ${psq(TASK)} -Confirm:$false -ErrorAction SilentlyContinue`);
}

// ---------------- CLI ----------------
function main() {
  const cmd = process.argv[2];
  const args = parseArgs(process.argv.slice(3));
  const isMac = process.platform === 'darwin';
  const isWin = process.platform === 'win32';
  if (!isMac && !isWin) throw new Error('Scheduling is implemented for macOS (launchd) and Windows (Task Scheduler). On Linux, add a cron entry that runs `npm run daily` in this folder.');

  if (cmd === 'install') {
    const time = typeof args.time === 'string' ? args.time : '07:00';
    const m = /^(\d{1,2}):(\d{2})$/.exec(time);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`--time must be HH:MM (got "${time}")`);
    const extra = typeof args.args === 'string' ? args.args.split(/\s+/).filter(Boolean) : [];
    (isMac ? macInstall : winInstall)(Number(m[1]), Number(m[2]), extra);
    console.log(`Scheduled: daily at ${time}${extra.length ? ` with ${extra.join(' ')}` : ''}. Log: ${path.relative(ROOT, LOG)}`);
    console.log(isMac ? macStatus() : winStatus());
  } else if (cmd === 'status') {
    console.log(isMac ? macStatus() : winStatus());
  } else if (cmd === 'remove') {
    (isMac ? macRemove : winRemove)();
    console.log('Removed the daily schedule.');
  } else {
    console.log('Usage: npm run schedule -- install --time HH:MM [--args "--skip-upload"] | status | remove');
  }
}

try {
  main();
} catch (e) {
  console.error(`schedule failed: ${(e as Error).message}`);
  process.exit(1);
}
