/** Supertonic 3 (local, free, offline after the first download): the pipeline's only narration voice. */
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from './cli';
import {env} from './env';
import {pythonExe} from './python';

const NAME = 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11';
const URL_ = `https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${NAME}.tar.bz2`;
const SHA256 = '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427';
const FILES = ['duration_predictor.int8.onnx', 'text_encoder.int8.onnx', 'vector_estimator.int8.onnx', 'vocoder.int8.onnx', 'tts.json', 'unicode_indexer.bin', 'voice.bin'];

export const MODEL_DIR = path.join(ROOT, 'assets', 'models', 'supertonic-3');
export const SPEAKERS = 10;
/** Diffusion steps; 8 is what the model's published samples use. */
export const STEPS = 8;

/** The channel's speaker (0-9): SUPERTONIC_SPEAKER in .env, else 0. */
export function defaultSpeaker(): number {
  const v = env('SUPERTONIC_SPEAKER');
  if (v === undefined) return 0;
  if (!/^\d$/.test(v)) throw new Error(`SUPERTONIC_SPEAKER must be 0-${SPEAKERS - 1}, not "${v}"`);
  return Number(v);
}

export const voiceIdOf = (speaker: number) => `supertonic-${speaker}`;

/** Speaker for a plan's voiceId. Plans from before Supertonic carry other ids: they get the channel's speaker. */
export function speakerOf(voiceId: string): number {
  const m = /^supertonic-(\d)$/.exec(voiceId);
  return m ? Number(m[1]) : defaultSpeaker();
}

export const modelInstalled = () => FILES.every((f) => fs.existsSync(path.join(MODEL_DIR, f)));

const STALL_MS = 60_000;

/** Reports progress (a slow line needs minutes) and gives up only when no data arrives for a minute. */
export async function download(url: string, log: (line: string) => void, stallMs = STALL_MS): Promise<Buffer> {
  const stop = new AbortController();
  const stalled = () => stop.abort(new Error('voice model download timed out: no data received'));
  let timer = setTimeout(stalled, stallMs);
  try {
    const res = await fetch(url, {signal: stop.signal});
    if (!res.ok || !res.body) throw new Error(`voice model download failed: HTTP ${res.status} for ${url}`);
    const total = Number(res.headers.get('content-length')) || 0;
    const chunks: Uint8Array[] = [];
    let got = 0;
    let next = 10;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(timer);
      timer = setTimeout(stalled, stallMs);
      chunks.push(chunk);
      got += chunk.length;
      if (total && (got / total) * 100 >= next) {
        log(`  ${Math.floor((got / total) * 100)} % of ${(total / 1e6).toFixed(0)} MB`);
        while ((got / total) * 100 >= next) next += 10;
      }
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timer);
  }
}

/** Downloads the voice model (~130 MB, checksum verified) if it is not there yet. */
export async function ensureModel(log: (line: string) => void): Promise<void> {
  if (modelInstalled()) return;
  log('downloading the Supertonic 3 voice model (~130 MB, once)…');
  const parent = path.dirname(MODEL_DIR);
  fs.mkdirSync(parent, {recursive: true});
  const tmp = fs.mkdtempSync(path.join(parent, '.supertonic-'));
  try {
    const data = await download(URL_, log);
    const sha = crypto.createHash('sha256').update(data).digest('hex');
    if (sha !== SHA256) throw new Error(`voice model download is damaged or was changed (sha256 ${sha})`);
    const archive = path.join(tmp, 'model.tar.bz2');
    fs.writeFileSync(archive, data);
    // Python unpacks it: Windows has no guaranteed bzip2.
    const r = spawnSync(pythonExe(), ['-c', "import sys, tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter='data')", archive, tmp], {encoding: 'utf8', windowsHide: true});
    if (r.status !== 0) throw new Error(`could not unpack the voice model: ${r.stderr.trim().split('\n').pop()}`);
    fs.mkdirSync(MODEL_DIR, {recursive: true});
    for (const f of fs.readdirSync(path.join(tmp, NAME))) fs.renameSync(path.join(tmp, NAME, f), path.join(MODEL_DIR, f));
    if (!modelInstalled()) throw new Error(`the voice model archive did not contain every file (${MODEL_DIR})`);
    log('voice model ready');
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
}
