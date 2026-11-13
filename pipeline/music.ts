/**
 * Music bed. Picks a track from assets/music/<mood>/ (copyright-safe tracks you
 * downloaded from YouTube Audio Library / Pixabay Music), rotating by date.
 * If none exist, synthesizes an original ambient pad with ffmpeg (no licensing
 * questions) long enough for the long video.
 *
 * Output: <runDir>/audio/music.<ext> + audio/music.json
 * Usage: npm run stage:music -- --date 2026-11-13   (or --plan ...) [--generate]
 */
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {layoutSegments, longSegments} from '../remotion/src/lib/timeline';
import {ROOT} from './lib/cli';
import {applyStageOutputs, musicManifestPath, stageContext, type MusicManifest} from './lib/run';

const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac']);

// Four chords per mood; each fades in and out on a 32 s cycle (crossfaded, no clicks).
const CHORDS: Record<string, number[][]> = {
  ambient: [
    [130.81, 196.0, 329.63],
    [110.0, 164.81, 261.63],
    [87.31, 130.81, 220.0],
    [98.0, 146.83, 246.94],
  ],
  mysterious: [
    [110.0, 164.81, 261.63],
    [87.31, 130.81, 207.65],
    [98.0, 146.83, 233.08],
    [82.41, 123.47, 196.0],
  ],
  epic: [
    [73.42, 110.0, 174.61],
    [58.27, 87.31, 146.83],
    [65.41, 98.0, 164.81],
    [55.0, 82.41, 138.59],
  ],
  upbeat: [
    [130.81, 164.81, 196.0],
    [110.0, 130.81, 164.81],
    [87.31, 110.0, 130.81],
    [98.0, 123.47, 146.83],
  ],
};

function listTracks(mood: string): string[] {
  const dirs = [path.join(ROOT, 'assets', 'music', mood), path.join(ROOT, 'assets', 'music')];
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    const files = fs
      .readdirSync(d)
      .filter((f) => AUDIO_EXT.has(path.extname(f).toLowerCase()))
      .filter((f) => d.endsWith(mood) || f.toLowerCase().includes(mood))
      .sort();
    if (files.length) return files.map((f) => path.join(d, f));
  }
  return [];
}

function probeDuration(file: string): number {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {encoding: 'utf8'});
  return Number(r.stdout.trim()) || 0;
}

function synthesize(mood: string, seconds: number, out: string) {
  const chords = CHORDS[mood] ?? CHORDS.ambient;
  const terms: string[] = [];
  chords.forEach((notes, k) => {
    // Weight peaks at t = 8k (mod 32); the four weights always sum to 2.
    const w = `(0.5-0.5*cos(2*PI*(t-${8 * k})/32))`;
    notes.forEach((f, n) => {
      const amp = (0.055 / (1 + n * 0.35)).toFixed(4);
      // Two slightly detuned voices per note for a chorus-like shimmer.
      terms.push(`${amp}*${w}*(sin(2*PI*${f}*t)+0.6*sin(2*PI*${(f * 1.004).toFixed(3)}*t+1.3))`);
      // Octave-up shimmer with its own slow swell gives the pad some air above the voice range.
      terms.push(`${(Number(amp) * 0.35).toFixed(4)}*${w}*(0.5+0.5*sin(2*PI*0.07*t+${n + k}))*sin(2*PI*${(f * 4).toFixed(2)}*t)`);
    });
  });
  const pulse = mood === 'upbeat' ? '*(0.75+0.25*sin(2*PI*2*t))' : mood === 'epic' ? '*(0.85+0.15*sin(2*PI*0.5*t))' : '';
  const expr = `(${terms.join('+')})${pulse}`;
  const fadeOut = Math.max(0, seconds - 4).toFixed(2);
  const r = spawnSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=44100:d=${seconds.toFixed(2)}`,
      '-af', `highpass=f=70,equalizer=f=220:t=q:w=1:g=-4,lowpass=f=4500,aecho=0.8:0.88:420|730:0.32|0.22,afade=t=in:d=3,afade=t=out:st=${fadeOut}:d=4,loudnorm=I=-20:TP=-2:LRA=7`,
      '-ac', '2', '-ar', '44100',
      out,
    ],
    {stdio: ['ignore', 'inherit', 'inherit']},
  );
  if (r.status !== 0) throw new Error(`ffmpeg music synthesis failed (exit ${r.status})`);
}

async function main() {
  const {args, runDir, log, plan} = stageContext('music');
  const mood = plan.music.mood;
  const audioDir = path.join(runDir, 'audio');
  fs.mkdirSync(audioDir, {recursive: true});

  // Long-video length with real voice timings when available.
  const merged = applyStageOutputs(plan, runDir, () => {});
  const needSec = layoutSegments(longSegments(merged)).durationInFrames / 30 + 2;

  for (const f of fs.readdirSync(audioDir)) if (f.startsWith('music.') && f !== 'music.json') fs.rmSync(path.join(audioDir, f));

  const tracks = args.generate ? [] : listTracks(mood);
  let manifest: MusicManifest;
  if (tracks.length) {
    const idx = parseInt(crypto.createHash('sha1').update(plan.date + plan.topic).digest('hex').slice(0, 8), 16) % tracks.length;
    const src = tracks[idx];
    const ext = path.extname(src).toLowerCase();
    const out = path.join(audioDir, `music${ext}`);
    fs.copyFileSync(src, out);
    const dur = probeDuration(out);
    manifest = {file: `audio/music${ext}`, source: path.relative(ROOT, src).split(path.sep).join('/'), durationSec: dur};
    if (dur < needSec) log.info(`music: track is ${dur.toFixed(0)}s, video ~${needSec.toFixed(0)}s — it will loop`);
  } else {
    log.info(`music: no tracks in assets/music/${mood}/ — synthesizing a ${needSec.toFixed(0)}s "${mood}" pad`);
    const out = path.join(audioDir, 'music.wav');
    synthesize(mood, needSec, out);
    manifest = {file: 'audio/music.wav', source: `generated:${mood}`, durationSec: probeDuration(out)};
  }
  fs.writeFileSync(musicManifestPath(runDir), JSON.stringify(manifest, null, 2));
  log.info(`music: ${manifest.source} → ${manifest.file} (${manifest.durationSec.toFixed(1)}s)`);
}

main().catch((e) => {
  console.error(`music failed: ${(e as Error).message}`);
  process.exit(1);
});
