/**
 * What to do when a stage fails: decided from the last lines the stage printed.
 *   limit    → Claude usage limit: wait until it resets, then run the stage again
 *   network  → a dropped connection / busy server: wait a little, try again (a few times)
 *   fatal    → a real problem (bad plan, QA errors, a bug): stop and tell the owner
 * Pure functions, so they are covered by tests/recovery.test.ts.
 */

export type Failure = {kind: 'limit'; resumeAt: Date; detail: string} | {kind: 'network'; detail: string} | {kind: 'fatal'};

const NETWORK = [
  /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EPIPE|UND_ERR/,
  /fetch failed|socket hang up|network error/i,
  /ConnectError|ConnectTimeout|ReadTimeout|RemoteProtocolError|ProtocolError|IncompleteRead/,
  /WinError 1005[34]|WinError 10060/,
  /Server disconnected|Connection (reset|aborted|refused)|forcibly closed/i,
  /LocalEntryNotFoundError|check your internet connection/i,
  /HTTP (429|5\d\d)\b/,
  /\b(overloaded|rate.?limit(ed)?)\b/i,
  /timed out/i,
];

/** "resets 6:30pm", "resets 18:30", "resets 7am" → the next time the clock shows that (local time). */
export function parseResetTime(text: string, now = new Date()): Date | undefined {
  const m = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const ap = m[3]?.toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return undefined;
  const d = new Date(now);
  d.setHours(h, min, 0, 0);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return d;
}

export function classifyFailure(tail: string, now = new Date()): Failure {
  const limitLine = tail.split(/\r?\n/).reverse().find((l) => /(hit|reached) your .{0,40}limit|usage limit/i.test(l));
  if (limitLine) {
    // No reset time in the message → look again in 30 min. Always add 2 min so the limit is really over.
    const at = parseResetTime(limitLine, now) ?? new Date(now.getTime() + 30 * 60_000);
    return {kind: 'limit', resumeAt: new Date(at.getTime() + 2 * 60_000), detail: limitLine.trim().slice(0, 200)};
  }
  // Only the end of the output counts: an optional source's "HTTP 429" early in a stage is not why it failed.
  const lines = tail.split(/\r?\n/).filter((l) => l.trim()).slice(-20).reverse();
  for (const l of lines) {
    if (NETWORK.some((re) => re.test(l))) return {kind: 'network', detail: l.trim().slice(0, 200)};
  }
  return {kind: 'fatal'};
}

/** qa.json check name: a warning that blocks auto-publish (a human must listen first). */
export const NARRATION_CHECK = 'narration';

/** Lines whose narration was (almost) not heard back by Whisper — garbled or skipped speech. */
export const CAPTION_FLOOR: Record<string, number> = {en: 0.5, hi: 0.3};

export function captionFloor(lang: string): number {
  const v = Number(process.env[`QA_CAPTION_FLOOR_${lang.toUpperCase()}`]);
  return Number.isFinite(v) && process.env[`QA_CAPTION_FLOOR_${lang.toUpperCase()}`] ? v : (CAPTION_FLOOR[lang] ?? 0.5);
}

export function garbledLines(qa: Record<string, {match: number}> | undefined, lang: string): string[] {
  if (!qa) return [];
  const floor = captionFloor(lang);
  return Object.entries(qa)
    .filter(([, v]) => v.match < floor)
    .map(([k]) => k);
}
