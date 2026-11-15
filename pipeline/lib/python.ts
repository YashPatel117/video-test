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

export async function runPythonJob<T>(script: string, job: unknown, onLine: (line: string) => void, python = pythonExe()): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avc-'));
  const jobFile = path.join(dir, 'job.json');
  const resultFile = path.join(dir, 'result.json');
  fs.writeFileSync(jobFile, JSON.stringify(job, null, 2));
  try {
    const code = await new Promise<number>((resolve, reject) => {
      const child = spawn(python, ['-X', 'utf8', path.join(ROOT, 'py', script), jobFile, resultFile], {
        cwd: ROOT,
        env: {PYTHONWARNINGS: 'ignore', ...process.env, PYTHONIOENCODING: 'utf-8', HF_HUB_DISABLE_SYMLINKS_WARNING: '1'},
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let buf = '';
      const handle = (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const l of lines) if (l.trim()) onLine(l);
      };
      child.stdout.on('data', handle);
      child.stderr.on('data', handle);
      child.on('error', reject);
      child.on('close', (c) => {
        if (buf.trim()) onLine(buf);
        resolve(c ?? 1);
      });
    });
    if (code !== 0 || !fs.existsSync(resultFile)) throw new Error(`py/${script} exited with code ${code}`);
    return JSON.parse(fs.readFileSync(resultFile, 'utf8')) as T;
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}
