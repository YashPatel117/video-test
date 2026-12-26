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

export type ClaudeUsage = {context: number; output: number};
export type ClaudeResult = {usage?: ClaudeUsage; text: string; sessionId?: string; costUsd?: number; durationMs?: number; turns?: number};

type Envelope = {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  session_id?: string;
  total_cost_usd?: number;
  duration_ms?: number;
  num_turns?: number;
  usage?: {input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number};
};

/**
 * Every call is self-contained, so it runs without Claude Code's own system prompt, CLAUDE.md, skills, settings and MCP servers:
 * ~500 tokens of overhead instead of ~19,000 (measured 2026-12-26), on every turn.
 */
const LEAN = ['--system-prompt', 'You are one step of an automated video pipeline. Follow the instructions in the user message exactly.', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands'];
let leanSupported = true;

export const usageText = (u?: ClaudeUsage) => (u ? `${(u.context / 1000).toFixed(1)}k tokens read, ${(u.output / 1000).toFixed(1)}k written` : 'usage unknown');

/** Windows needs a shell for claude.cmd; quote every arg ourselves then. */
const winQuote = (a: string) => `"${a.replace(/"/g, '\\"')}"`;

/** The account can't use this model right now (needs credits / not on the plan) — a different model will work. */
export const MODEL_UNAVAILABLE = /requires usage credits|switch to another model|not available on your plan|model .{0,40}(not found|not available|unavailable)/i;
const FALLBACK_MODEL = 'sonnet';

export async function runClaude(prompt: string, opts: ClaudeOptions = {}): Promise<ClaudeResult> {
  try {
    return await runClaudeOnce(prompt, opts);
  } catch (e) {
    const msg = (e as Error).message;
    if (!MODEL_UNAVAILABLE.test(msg) || opts.model === FALLBACK_MODEL) throw e;
    console.error(`claude: model "${opts.model ?? 'default'}" is not available (${msg.split('\n')[0].slice(0, 160)}) — using ${FALLBACK_MODEL} instead`);
    // A resumed session belongs to the old model's conversation; it still resumes fine with another model.
    return runClaudeOnce(prompt, {...opts, model: FALLBACK_MODEL});
  }
}

async function runClaudeOnce(prompt: string, opts: ClaudeOptions): Promise<ClaudeResult> {
  const tools = opts.tools ?? [];
  const args = ['-p', '--output-format', 'json', '--tools', tools.join(',')];
  if (tools.length) args.push('--allowedTools', tools.join(','));
  if (leanSupported) args.push(...LEAN);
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
    if (leanSupported && /unknown option/i.test(stderr)) {
      leanSupported = false; // an older Claude Code: works, only with more overhead
      return runClaudeOnce(prompt, opts);
    }
    throw new Error(`claude -p exited with code ${code} and no JSON result.\n${(stderr || stdout).slice(-1500)}`);
  }
  if (envelope.is_error || envelope.subtype !== 'success' || typeof envelope.result !== 'string') {
    throw new Error(`claude -p failed (${envelope.subtype ?? `exit ${code}`}): ${(envelope.result ?? stderr).slice(0, 1500)}`);
  }
  return {
    text: envelope.result,
    usage: envelope.usage && {
      context: (envelope.usage.input_tokens ?? 0) + (envelope.usage.cache_creation_input_tokens ?? 0) + (envelope.usage.cache_read_input_tokens ?? 0),
      output: envelope.usage.output_tokens ?? 0,
    },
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
