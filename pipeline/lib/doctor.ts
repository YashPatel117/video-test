/**
 * Health checks for this PC: is everything a run needs installed, logged in and downloaded?
 *   quick  (seconds; `daily` runs it before every run)  tools on PATH, disk space, venvs, .env, model cache
 *   deep   (`npm run doctor`, ~1-2 min)                  also imports the Python packages, tests the GPU, the Claude
 *                                                       login and the YouTube token
 * Every problem comes with the exact command that fixes it.
 */
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from './cli';
import {env} from './env';
import {hfCached} from './python';
import {channel} from './runs';
import {accessToken, useYoutubeChannel, youtubeConfigured} from './youtube';

export type Level = 'ok' | 'warn' | 'error';
export type Check = {name: string; level: Level; detail: string; fix?: string};
export type Needs = {claude?: boolean; parler?: boolean; lang?: 'en' | 'hi'; upload?: boolean; channel?: string};

const isWin = process.platform === 'win32';
const venvPy = (name: string) => (isWin ? path.join(ROOT, 'py', name, 'Scripts', 'python.exe') : path.join(ROOT, 'py', name, 'bin', 'python'));
const PIP = (name: string) => (isWin ? `py\\${name}\\Scripts\\python -m pip` : `py/${name}/bin/python -m pip`);

function run(cmd: string, args: string[], opts: {shell?: boolean; timeoutMs?: number} = {}): {ok: boolean; out: string; stdout: string} {
  // With a shell, pass one command string (the args here are fixed words, nothing to escape).
  const r = opts.shell
    ? spawnSync([cmd, ...args].join(' '), {encoding: 'utf8', shell: true, timeout: opts.timeoutMs ?? 30_000, windowsHide: true})
    : spawnSync(cmd, args, {encoding: 'utf8', timeout: opts.timeoutMs ?? 30_000, windowsHide: true});
  return {ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), stdout: (r.stdout ?? '').trim()};
}

function tool(name: string, fix: string): Check {
  const r = run(name, ['-version']);
  return r.ok ? {name, level: 'ok', detail: r.out.split('\n')[0].slice(0, 60)} : {name, level: 'error', detail: 'not found on PATH', fix};
}

function disk(): Check {
  try {
    const s = fs.statfsSync(ROOT);
    const gb = (Number(s.bavail) * Number(s.bsize)) / 1e9;
    const detail = `${gb.toFixed(0)} GB free`;
    if (gb < 4) return {name: 'disk space', level: 'error', detail, fix: 'free up disk space (a run needs ~3 GB; old runs: delete folders in runs/)'};
    return {name: 'disk space', level: gb < 10 ? 'warn' : 'ok', detail};
  } catch {
    return {name: 'disk space', level: 'warn', detail: 'could not measure'};
  }
}

function models(needs: Needs): Check[] {
  const want: [string, string, boolean][] = [
    ['hexgrad/Kokoro-82M', 'Kokoro voice', true],
    ['Systran/faster-whisper-base.en', 'Whisper (English captions)', needs.lang !== 'hi'],
    [`Systran/faster-whisper-${process.env.WHISPER_MODEL_HI || 'small'}`, 'Whisper (Hindi captions)', needs.lang !== 'en'],
    ['ai4bharat/indic-parler-tts', 'Indic Parler voice', Boolean(needs.parler)],
    ['google/flan-t5-large', 'Indic Parler text encoder', Boolean(needs.parler)],
  ];
  return want
    .filter(([, , needed]) => needed)
    .map(([repo, label]) =>
      hfCached(repo)
        ? {name: `model: ${label}`, level: 'ok' as Level, detail: 'downloaded'}
        : {name: `model: ${label}`, level: 'warn' as Level, detail: 'not downloaded yet — the first run will download it (needs a good connection)', fix: 'npm run doctor -- --fix'},
    );
}

/** Seconds. Safe to run before every pipeline run. */
export function quickChecks(needs: Needs = {}): Check[] {
  const c: Check[] = [];
  const major = Number(process.versions.node.split('.')[0]);
  c.push({name: 'node', level: major >= 20 ? 'ok' : 'error', detail: `v${process.versions.node}`, fix: major >= 20 ? undefined : 'winget install --id OpenJS.NodeJS.LTS -e'});
  c.push(tool('ffmpeg', 'winget install --id Gyan.FFmpeg -e   (then open a NEW PowerShell window)'));
  c.push(tool('ffprobe', 'winget install --id Gyan.FFmpeg -e   (then open a NEW PowerShell window)'));
  c.push(disk());
  c.push(
    fs.existsSync(path.join(ROOT, '.env'))
      ? {name: '.env', level: 'ok', detail: 'present'}
      : {name: '.env', level: 'warn', detail: 'missing — no YouTube upload, no optional keys', fix: 'copy your .env file next to package.json (docs/WINDOWS.md step 5)'},
  );
  c.push(
    fs.existsSync(venvPy('.venv'))
      ? {name: 'python (main)', level: 'ok', detail: 'py/.venv'}
      : {name: 'python (main)', level: 'error', detail: 'py/.venv missing', fix: 'docs/WINDOWS.md step 7'},
  );
  if (needs.parler)
    c.push(
      fs.existsSync(venvPy('.venv-parler'))
        ? {name: 'python (Parler)', level: 'ok', detail: 'py/.venv-parler'}
        : {name: 'python (Parler)', level: 'error', detail: 'py/.venv-parler missing', fix: 'docs/WINDOWS.md step 8 — or start the run with the Kokoro voice'},
    );
  if (needs.claude !== false) {
    const r = run(env('CLAUDE_BIN') ?? 'claude', ['--version'], {shell: isWin});
    c.push(r.ok ? {name: 'claude CLI', level: 'ok', detail: r.out.split('\n')[0].slice(0, 40)} : {name: 'claude CLI', level: 'error', detail: 'not found', fix: 'npm install -g @anthropic-ai/claude-code   then run: claude   and log in'});
  }
  c.push(...models(needs));
  if (needs.upload !== false) {
    try {
      useYoutubeChannel(channel(needs.channel).youtube);
      c.push(youtubeConfigured() ? {name: 'YouTube keys', level: 'ok', detail: 'in .env'} : {name: 'YouTube keys', level: 'warn', detail: 'not in .env — the upload will be skipped', fix: 'npm run auth:youtube'});
    } catch (e) {
      c.push({name: 'YouTube keys', level: 'warn', detail: (e as Error).message});
    }
  }
  return c;
}

function pyImport(venv: string, label: string, code: string, fix: string): Check {
  const py = venvPy(venv);
  if (!fs.existsSync(py)) return {name: label, level: 'error', detail: `py/${venv} missing`, fix};
  const r = run(py, ['-X', 'utf8', '-c', code], {timeoutMs: 180_000});
  // ok → what the script printed; failed → the last line of the error.
  const last = ((r.ok ? r.stdout : r.out).split(/\r?\n/).filter(Boolean).pop() ?? '').trim();
  return r.ok ? {name: label, level: 'ok', detail: last.slice(0, 90)} : {name: label, level: 'error', detail: last.slice(0, 160), fix};
}

/** ~1-2 minutes: really loads things. `claude: false` skips the Claude login test (it uses a little quota). */
export async function deepChecks(opts: {claude?: boolean} = {}): Promise<Check[]> {
  const c: Check[] = [];
  c.push(
    pyImport(
      '.venv',
      'python packages (main)',
      "import kokoro, faster_whisper, cv2, torch, soundfile; print('kokoro, whisper, opencv', cv2.__version__, 'torch', torch.__version__)",
      `${PIP('.venv')} install -r py/requirements.txt -c py/constraints.txt`,
    ),
  );
  if (fs.existsSync(venvPy('.venv-parler'))) {
    c.push(
      pyImport(
        '.venv-parler',
        'python packages (Parler)',
        // sentencepiece_model_pb2 is the import that broke with protobuf < 5 (sentencepiece 0.2.1+).
        "import parler_tts, torch, soundfile; from sentencepiece import sentencepiece_model_pb2; print('parler ok, torch', torch.__version__)",
        `${PIP('.venv-parler')} install -c py/constraints-parler.txt "sentencepiece==0.2.0" "protobuf<5"`,
      ),
    );
    const gpu = pyImport('.venv-parler', 'GPU for the Parler voice', "import torch; assert torch.cuda.is_available(), 'CUDA not available'; print(torch.cuda.get_device_name(0), '-', (torch.zeros(2).cuda() + 1).device)", 'docs/WINDOWS.md step 8a (reinstall CUDA torch)');
    // No GPU is not fatal: Parler also runs on the CPU, only much slower.
    c.push(gpu.level === 'error' ? {...gpu, level: 'warn', detail: `${gpu.detail} — Parler will run on the CPU (very slow)`} : gpu);
  }
  if (youtubeConfigured()) {
    try {
      const token = await accessToken();
      const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {headers: {Authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(30_000)});
      const body = (await res.json()) as {items?: {snippet: {title: string}}[]; error?: {message: string}};
      c.push(res.ok && body.items?.[0] ? {name: 'YouTube login', level: 'ok', detail: `channel "${body.items[0].snippet.title}"`} : {name: 'YouTube login', level: 'error', detail: body.error?.message ?? 'no channel on this account', fix: 'npm run auth:youtube   (or dashboard → reconnect YouTube)'});
    } catch (e) {
      const msg = (e as Error).message;
      c.push({name: 'YouTube login', level: /invalid_grant|unauthorized|401|400/i.test(msg) ? 'error' : 'warn', detail: msg.slice(0, 160), fix: 'npm run auth:youtube   (or dashboard → reconnect YouTube)'});
    }
  }
  if (opts.claude !== false) {
    const {runClaude} = await import('./claude');
    try {
      const r = await runClaude('Reply with the single word: ok', {tools: [], model: 'haiku', timeoutMs: 120_000});
      c.push({name: 'claude login', level: 'ok', detail: `replied "${r.text.trim().slice(0, 20)}"`});
    } catch (e) {
      const msg = (e as Error).message;
      const limit = /limit/i.test(msg);
      c.push({name: 'claude login', level: limit ? 'warn' : 'error', detail: msg.split('\n')[0].slice(0, 160), fix: limit ? 'wait for the limit to reset (runs wait by themselves)' : 'run: claude   then /login'});
    }
  }
  return c;
}

export function printChecks(checks: Check[], print: (line: string) => void = console.log): {errors: number; warnings: number} {
  const icon = {ok: ' ok  ', warn: 'WARN ', error: 'ERROR'};
  for (const k of checks) {
    print(`${icon[k.level]} ${k.name.padEnd(28)} ${k.detail}`);
    if (k.level !== 'ok' && k.fix) print(`      ${''.padEnd(28)} fix: ${k.fix}`);
  }
  return {errors: checks.filter((k) => k.level === 'error').length, warnings: checks.filter((k) => k.level === 'warn').length};
}
