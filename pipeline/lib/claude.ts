/**
 * Headless Claude Code (`claude -p`) runner. The prompt goes in on stdin (no
 * argv length limits); the JSON result envelope is parsed.
 *
 * Env:
 *   CLAUDE_BIN       path to the claude CLI (default: "claude" on PATH)
 */
import {spawn} from 'node:child_process';
import {ROOT} from './cli';
import {env} from './env';
import {killTree} from './proc';

export type ClaudeOptions = {
  /** Built-in tools Claude may use (auto-approved). [] = no tools. */
  tools?: string[];
  model?: string;
  effort?: string;
  /** Continue an earlier session (keeps its research + context). */
  resume?: string;
  timeoutMs?: number;
};

export type ClaudeResult = {text: string; sessionId?: string; costUsd?: number; durationMs?: number; turns?: number};

type Envelope = {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  session_id?: string;
  total_cost_usd?: number;
  duration_ms?: number;
  num_turns?: number;
};

/** Windows needs a shell for claude.cmd; quote every arg ourselves then. */
const winQuote = (a: string) => `"${a.replace(/"/g, '\\"')}"`;

export async function runClaude(prompt: string, opts: ClaudeOptions = {}): Promise<ClaudeResult> {
  const tools = opts.tools ?? [];
  const args = ['-p', '--output-format', 'json', '--tools', tools.join(',')];
  if (tools.length) args.push('--allowedTools', tools.join(','));
  if (opts.model) args.push('--model', opts.model);
  if (opts.effort) args.push('--effort', opts.effort);
  if (opts.resume) args.push('--resume', opts.resume);

  const bin = env('CLAUDE_BIN') ?? 'claude';
  const isWin = process.platform === 'win32';
  const timeoutMs = opts.timeoutMs ?? 20 * 60_000;

  const {code, stdout, stderr} = await new Promise<{code: number; stdout: string; stderr: string}>((resolve, reject) => {
    const child = spawn(isWin ? winQuote(bin) : bin, isWin ? args.map(winQuote) : args, {
      cwd: ROOT,
      shell: isWin,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      // Windows runs claude.cmd through a shell: child.kill() would only end the shell and leave claude.exe running.
      if (child.pid) void killTree(child.pid);
      else child.kill();
      reject(new Error(`claude -p timed out after ${Math.round(timeoutMs / 60_000)} min`));
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(
        (e as NodeJS.ErrnoException).code === 'ENOENT'
          ? new Error('claude CLI not found. Install Claude Code (https://claude.com/claude-code) or set CLAUDE_BIN in .env')
          : e,
      );
    });
    child.on('close', (c) => {
      clearTimeout(timer);
      resolve({code: c ?? 1, stdout, stderr});
    });
    child.stdin.end(prompt, 'utf8');
  });

  let envelope: Envelope;
  try {
    envelope = JSON.parse(stdout.trim()) as Envelope;
  } catch {
    throw new Error(`claude -p exited with code ${code} and no JSON result.\n${(stderr || stdout).slice(-1500)}`);
  }
  if (envelope.is_error || envelope.subtype !== 'success' || typeof envelope.result !== 'string') {
    throw new Error(`claude -p failed (${envelope.subtype ?? `exit ${code}`}): ${(envelope.result ?? stderr).slice(0, 1500)}`);
  }
  return {
    text: envelope.result,
    sessionId: envelope.session_id,
    costUsd: envelope.total_cost_usd,
    durationMs: envelope.duration_ms,
    turns: envelope.num_turns,
  };
}

/**
 * Pulls the JSON value out of a model reply: strips ``` fences and any prose
 * around the outermost {...} / [...].
 */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced ? fenced[1] : text).trim();
  try {
    return JSON.parse(body);
  } catch {
    const start = body.search(/[[{]/);
    const open = body[start];
    const end = body.lastIndexOf(open === '[' ? ']' : '}');
    if (start < 0 || end <= start) throw new Error('reply contains no JSON');
    return JSON.parse(body.slice(start, end + 1));
  }
}
