import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ROOT} from './cli';

/** Python from py/.venv (created per py/requirements.txt), or $PYTHON. */
export function pythonExe(): string {
  if (process.env.PYTHON) return process.env.PYTHON;
  const venv = process.platform === 'win32' ? path.join(ROOT, 'py', '.venv', 'Scripts', 'python.exe') : path.join(ROOT, 'py', '.venv', 'bin', 'python');
  if (fs.existsSync(venv)) return venv;
  throw new Error(
    'Python venv not found at py/.venv. Create it:\n' +
      '  py -3.12 -m venv py/.venv\n' +
      '  py/.venv/Scripts/python -m pip install -r py/requirements.txt',
  );
}

/**
 * Runs py/<script> with a JSON job file and returns its JSON result.
 * stderr lines are streamed to `onLine` (progress / errors).
 */
/** Separate venv for AI4Bharat Indic Parler-TTS (its pinned transformers would break the main venv). */
export function parlerPython(): string {
  const p = process.platform === 'win32' ? path.join(ROOT, 'py', '.venv-parler', 'Scripts', 'python.exe') : path.join(ROOT, 'py', '.venv-parler', 'bin', 'python');
  if (!fs.existsSync(p))
    throw new Error('Indic Parler-TTS is not installed: create py/.venv-parler (python3.12 -m venv py/.venv-parler, then pip install git+https://github.com/huggingface/parler-tts.git soundfile sentencepiece==0.2.0)');
  return p;
}

/** Hugging Face cache folder (HF_HUB_CACHE / HF_HOME respected). */
export function hfCacheDir(): string {
  if (process.env.HF_HUB_CACHE) return process.env.HF_HUB_CACHE;
  return path.join(process.env.HF_HOME ?? path.join(os.homedir(), '.cache', 'huggingface'), 'hub');
}

/** True when a model repo ("org/name") has a downloaded snapshot in the local cache. */
export function hfCached(repo: string): boolean {
  const snaps = path.join(hfCacheDir(), `models--${repo.replace(/\//g, '--')}`, 'snapshots');
  try {
    return fs.readdirSync(snaps).some((s) => fs.readdirSync(path.join(snaps, s)).length > 0);
  } catch {
    return false;
  }
}

const OFFLINE_MISS = /offline mode|HF_HUB_OFFLINE|outgoing traffic has been disabled|LocalEntryNotFound|Cannot find the requested files|not find .* in the (local )?cache|couldn't connect|local_files_only/i;

/**
 * Runs py/<script> with a JSON job file and returns its JSON result. Output lines are streamed to `onLine`.
 *
 * Models are used from the local cache without asking Hugging Face first (HF_HUB_OFFLINE=1): a run no longer
 * dies because huggingface.co dropped a connection. If a file turns out to be missing from the cache (a new
 * voice, a new model), the script is run once more with the network allowed, which downloads it.
 */
export async function runPythonJob<T>(script: string, job: unknown, onLine: (line: string) => void, python = pythonExe()): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avc-'));
  const jobFile = path.join(dir, 'job.json');
  const resultFile = path.join(dir, 'result.json');
  fs.writeFileSync(jobFile, JSON.stringify(job, null, 2));
  const once = (offline: boolean) =>
    new Promise<{code: number; cacheMiss: boolean}>((resolve, reject) => {
      const child = spawn(python, ['-X', 'utf8', path.join(ROOT, 'py', script), jobFile, resultFile], {
        cwd: ROOT,
        env: {PYTHONWARNINGS: 'ignore', ...process.env, PYTHONIOENCODING: 'utf-8', HF_HUB_DISABLE_SYMLINKS_WARNING: '1', ...(offline ? {HF_HUB_OFFLINE: '1'} : {})},
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let buf = '';
      let cacheMiss = false;
      const handle = (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const l of lines) {
          if (!l.trim()) continue;
          if (OFFLINE_MISS.test(l)) cacheMiss = true;
          onLine(l);
        }
      };
      child.stdout.on('data', handle);
      child.stderr.on('data', handle);
      child.on('error', reject);
      child.on('close', (c) => {
        if (buf.trim()) {
          if (OFFLINE_MISS.test(buf)) cacheMiss = true;
          onLine(buf);
        }
        resolve({code: c ?? 1, cacheMiss});
      });
    });
  try {
    // HF_HUB_OFFLINE set by the user (either way) wins; otherwise offline first.
    const offlineFirst = process.env.HF_HUB_OFFLINE === undefined && fs.existsSync(hfCacheDir());
    let r = await once(offlineFirst);
    if (r.code !== 0 && offlineFirst && r.cacheMiss) {
      onLine('a model file is not in the local cache yet — running again with downloads allowed');
      fs.rmSync(resultFile, {force: true});
      r = await once(false);
    }
    if (r.code !== 0 || !fs.existsSync(resultFile)) throw new Error(`py/${script} exited with code ${r.code}`);
    return JSON.parse(fs.readFileSync(resultFile, 'utf8')) as T;
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}
