/**
 * Notifications for unattended runs: a desktop notification (macOS / Windows / Linux)
 * and, if NOTIFY_URL is set, a push to your phone via a free webhook:
 *   - ntfy.sh topic (e.g. https://ntfy.sh/my-secret-topic, app "ntfy")  — plain-text POST
 *   - Discord channel webhook (https://discord.com/api/webhooks/...)    — JSON {content}
 * Never throws: a failed notification must not fail the pipeline.
 */
import {spawnSync} from 'node:child_process';
import {env} from './env';

function desktop(title: string, message: string) {
  try {
    if (process.platform === 'darwin') {
      const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
      spawnSync('osascript', ['-e', `display notification ${q(message)} with title ${q(title)} sound name "Glass"`], {timeout: 10_000});
    } else if (process.platform === 'win32') {
      const ps = (s: string) => s.replace(/'/g, "''");
      const script = [
        "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null",
        '$x = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
        `$x.GetElementsByTagName('text')[0].AppendChild($x.CreateTextNode('${ps(title)}')) > $null`,
        `$x.GetElementsByTagName('text')[1].AppendChild($x.CreateTextNode('${ps(message)}')) > $null`,
        "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($x))",
      ].join('; ');
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {timeout: 15_000});
    } else {
      spawnSync('notify-send', [title, message], {timeout: 10_000});
    }
  } catch {
    // ignore
  }
}

async function webhook(title: string, message: string, priority: 'default' | 'high') {
  const url = env('NOTIFY_URL');
  if (!url) return;
  try {
    if (/discord(app)?\.com\/api\/webhooks/.test(url)) {
      await fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({content: `**${title}**\n${message}`}), signal: AbortSignal.timeout(15_000)});
    } else {
      // ntfy: header values must be ASCII.
      await fetch(url, {
        method: 'POST',
        headers: {Title: title.replace(/[^\x20-\x7e]/g, ''), Priority: priority, Tags: priority === 'high' ? 'warning' : 'clapper'},
        body: message,
        signal: AbortSignal.timeout(15_000),
      });
    }
  } catch {
    // ignore
  }
}

export async function notify(title: string, message: string, opts: {error?: boolean} = {}) {
  desktop(title, message);
  await webhook(title, message, opts.error ? 'high' : 'default');
}
