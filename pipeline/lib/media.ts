/**
 * ffprobe / ffmpeg helpers for QA and loudness normalization.
 */
import {spawn} from 'node:child_process';
import fs from 'node:fs';

function run(cmd: string, args: string[]): Promise<{code: number; stdout: string; stderr: string}> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {stdio: ['ignore', 'pipe', 'pipe']});
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.on('error', (e) => reject((e as NodeJS.ErrnoException).code === 'ENOENT' ? new Error(`${cmd} not found on PATH`) : e));
    child.on('close', (code) => resolve({code: code ?? 1, stdout, stderr}));
  });
}

export type Probe = {
  durationSec: number;
  sizeBytes: number;
  video?: {codec: string; width: number; height: number; fps: number; pixFmt: string};
  audio?: {codec: string; sampleRate: number; channels: number};
};

export async function probe(file: string): Promise<Probe> {
  const r = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  if (r.code !== 0) throw new Error(`ffprobe failed for ${file}: ${r.stderr.slice(0, 300)}`);
  const j = JSON.parse(r.stdout) as {
    format: {duration?: string; size?: string};
    streams: {codec_type: string; codec_name: string; width?: number; height?: number; avg_frame_rate?: string; pix_fmt?: string; sample_rate?: string; channels?: number}[];
  };
  const v = j.streams.find((s) => s.codec_type === 'video');
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const [num, den] = (v?.avg_frame_rate ?? '0/1').split('/').map(Number);
  return {
    durationSec: Number(j.format.duration ?? 0),
    sizeBytes: Number(j.format.size ?? fs.statSync(file).size),
    video: v ? {codec: v.codec_name, width: v.width ?? 0, height: v.height ?? 0, fps: den ? num / den : 0, pixFmt: v.pix_fmt ?? ''} : undefined,
    audio: a ? {codec: a.codec_name, sampleRate: Number(a.sample_rate ?? 0), channels: a.channels ?? 0} : undefined,
  };
}

export type Span = {start: number; end: number};
export type Analysis = {black: Span[]; silence: Span[]; lufs?: number; truePeak?: number; lra?: number};

/** One decode pass: black frames (≥ 1 s), silences (≥ 2 s below -45 dB), EBU R128 loudness + true peak. */
export async function analyze(file: string, hasAudio = true): Promise<Analysis> {
  const args = ['-hide_banner', '-nostats', '-i', file, '-vf', 'blackdetect=d=1:pix_th=0.10'];
  if (hasAudio) args.push('-af', 'silencedetect=n=-45dB:d=2,ebur128=peak=true');
  args.push('-f', 'null', '-');
  const r = await run('ffmpeg', args);
  if (r.code !== 0) throw new Error(`ffmpeg analysis failed for ${file}: ${r.stderr.slice(-300)}`);
  const black = [...r.stderr.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => ({start: Number(m[1]), end: Number(m[2])}));
  const starts = [...r.stderr.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...r.stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const silence = starts.map((s, i) => ({start: s, end: ends[i] ?? Number.NaN}));
  // The ebur128 summary is printed last.
  const summary = r.stderr.slice(r.stderr.lastIndexOf('Summary:'));
  const num = (re: RegExp) => {
    const m = re.exec(summary);
    return m ? Number(m[1]) : undefined;
  };
  return {black, silence, lufs: num(/I:\s+(-?[\d.]+) LUFS/), lra: num(/LRA:\s+(-?[\d.]+) LU/), truePeak: num(/Peak:\s+(-?[\d.]+) dBFS/)};
}

/**
 * Two-pass loudnorm on the audio only (video stream copied): integrated `target` LUFS, true peak ≤ `tp` dBTP.
 * Replaces `file` in place. Returns the measured input loudness.
 */
export async function normalizeLoudness(file: string, target = -14, tp = -1.5, lra = 11): Promise<{inputI: number; outputI?: number}> {
  const filter = `loudnorm=I=${target}:TP=${tp}:LRA=${lra}`;
  const m = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', `${filter}:print_format=json`, '-vn', '-f', 'null', '-']);
  const json = /\{[\s\S]*?"input_i"[\s\S]*?\}/.exec(m.stderr)?.[0];
  if (m.code !== 0 || !json) throw new Error(`loudnorm measure failed: ${m.stderr.slice(-300)}`);
  const s = JSON.parse(json) as Record<string, string>;
  const tmp = file.replace(/\.mp4$/, '.loudnorm.mp4');
  const second = `${filter}:measured_I=${s.input_i}:measured_TP=${s.input_tp}:measured_LRA=${s.input_lra}:measured_thresh=${s.input_thresh}:offset=${s.target_offset}:linear=true:print_format=json`;
  const r = await run('ffmpeg', [
    '-hide_banner', '-nostats', '-y', '-i', file,
    '-map', '0', '-c:v', 'copy', '-af', second, '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', tmp,
  ]);
  if (r.code !== 0) {
    fs.rmSync(tmp, {force: true});
    throw new Error(`loudnorm apply failed: ${r.stderr.slice(-300)}`);
  }
  fs.renameSync(tmp, file);
  const out = /"output_i"\s*:\s*"(-?[\d.]+)"/.exec(r.stderr)?.[1];
  return {inputI: Number(s.input_i), outputI: out ? Number(out) : undefined};
}
