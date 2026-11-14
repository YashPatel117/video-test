import fs from 'node:fs';
import path from 'node:path';
import {CaptionsFileSchema, PlanSchema, lintPlan, type CaptionsFile, type Plan} from '../schema';
import {loadEnv} from './env';

// Every stage imports this module: load .env here so settings read via process.env
// (RENDER_GL, RENDER_CONCURRENCY, CHANNEL_NAME, PYTHON, ...) work, not only those read via env().
loadEnv();

/** Minimal `--key value` / `--key=value` / `--flag` parser. */
export function parseArgs(argv = process.argv.slice(2)): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > -1) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
    } else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) {
      out[a.slice(2)] = argv[++i];
    } else {
      out[a.slice(2)] = true;
    }
  }
  return out;
}

export const ROOT = process.cwd();

/** Resolves the plan path from --plan or --date (runs/<date>/plan.json). */
export function resolvePlanPath(args: Record<string, string | true>): string {
  if (typeof args.plan === 'string') return path.resolve(ROOT, args.plan);
  if (typeof args.date === 'string') return path.join(ROOT, 'runs', args.date, 'plan.json');
  throw new Error('Pass --plan <path/to/plan.json> or --date YYYY-MM-DD');
}

/** Today's date on this machine's clock, YYYY-MM-DD. */
export const todayLocal = () => new Date().toLocaleDateString('en-CA');

/** --date (validated) or today; plus its run dir. For stages that run before plan.json exists. */
export function resolveRun(args: Record<string, string | true>): {date: string; runDir: string} {
  const date = typeof args.date === 'string' ? args.date : todayLocal();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`--date must be YYYY-MM-DD (got "${date}")`);
  return {date, runDir: path.join(ROOT, 'runs', date)};
}

export function createLogger(logFile: string) {
  fs.mkdirSync(path.dirname(logFile), {recursive: true});
  const write = (level: string, msg: string) => {
    const line = `[${new Date().toISOString()}] ${level} ${msg}`;
    fs.appendFileSync(logFile, line + '\n');
    (level === 'ERROR' ? console.error : console.log)(level === 'INFO' ? msg : `${level} ${msg}`);
  };
  return {
    info: (m: string) => write('INFO', m),
    warn: (m: string) => write('WARN', m),
    error: (m: string) => write('ERROR', m),
  };
}

export type Loaded = {plan: Plan; warnings: string[]};

/** Reads + zod-validates a plan. Throws a readable error listing every issue. */
export function loadPlan(file: string): Loaded {
  if (!fs.existsSync(file)) throw new Error(`Plan not found: ${file}`);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`Plan is not valid JSON (${file}): ${(e as Error).message}`);
  }
  const res = PlanSchema.safeParse(raw);
  if (!res.success) {
    const lines = res.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Plan failed validation (${file}):\n${lines.join('\n')}`);
  }
  return {plan: res.data, warnings: lintPlan(res.data)};
}

export function loadCaptions(file: string): CaptionsFile | undefined {
  if (!fs.existsSync(file)) return undefined;
  const res = CaptionsFileSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!res.success) throw new Error(`captions.json failed validation: ${res.error.message}`);
  return res.data;
}

/** Every local file the plan references (relative to the public dir). */
export function referencedFiles(plan: Plan): string[] {
  const files = new Set<string>();
  for (const s of plan.scenes) {
    if (s.visual.src) files.add(s.visual.src);
    if (s.visual.srcPortrait) files.add(s.visual.srcPortrait);
    if (s.audio) files.add(s.audio);
    if (s.visual.type === 'three' && typeof s.visual.params?.src === 'string') files.add(s.visual.params.src);
  }
  for (const sh of plan.shorts) {
    if (sh.hookAudio) files.add(sh.hookAudio);
    if (sh.extraAudio) files.add(sh.extraAudio);
  }
  if (plan.music.src) files.add(plan.music.src);
  return [...files];
}
