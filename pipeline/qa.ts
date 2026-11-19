/**
 * Stage 7 — qa. Checks every rendered file before upload → runs/<date>/qa.json.
 * Errors stop `npm run daily` before the upload stage; warnings are only reported.
 *
 * Per video (ffprobe + one ffmpeg decode pass):
 *   streams h264/yuv420p + aac, expected resolution (1920x1080 long, 1080x1920 shorts), 30 fps,
 *   duration (long 6-10 min, shorts 30-60 s, hard limit 3 min for Shorts / 90 s for Reels),
 *   black frames ≥ 1 s, silence > 2 s (< -45 dB), loudness (-14 LUFS target) and true peak.
 * Also: thumbnail (1280x720, < 2 MB), caption alignment (captions.qa.json), missing assets.
 *
 * Usage: npm run stage:qa -- --date YYYY-MM-DD
 */
import fs from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './lib/fsx';
import {ROOT, createLogger, loadPlan, parseArgs, resolveRun} from './lib/cli';
import {analyze, probe} from './lib/media';
import {assetsManifestPath, readJson, type AssetsManifest} from './lib/run';
import {NARRATION_CHECK, garbledLines} from './lib/recovery';

type Level = 'error' | 'warn' | 'ok';
type Check = {name: string; level: Level; detail: string};
type QaFile = {date: string; ok: boolean; errors: number; warnings: number; files: Record<string, Check[]>; checkedAt: string};

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

async function checkVideo(file: string, kind: 'long' | 'short'): Promise<Check[]> {
  const c: Check[] = [];
  const add = (name: string, level: Level, detail: string) => c.push({name, level, detail});
  if (!fs.existsSync(file)) return [{name: 'exists', level: 'error', detail: 'file missing — run stage:render'}];

  const p = await probe(file);
  const [w, h] = kind === 'long' ? [1920, 1080] : [1080, 1920];
  if (!p.video) add('video stream', 'error', 'no video stream');
  else {
    add('codec', p.video.codec === 'h264' && p.video.pixFmt === 'yuv420p' ? 'ok' : 'error', `${p.video.codec} ${p.video.pixFmt}`);
    add('resolution', p.video.width === w && p.video.height === h ? 'ok' : 'error', `${p.video.width}x${p.video.height} (want ${w}x${h})`);
    add('fps', Math.abs(p.video.fps - 30) < 0.1 ? 'ok' : 'warn', `${p.video.fps.toFixed(2)}`);
  }
  if (!p.audio) add('audio stream', 'error', 'no audio stream');
  else add('audio codec', p.audio.codec === 'aac' ? 'ok' : 'warn', `${p.audio.codec} ${p.audio.sampleRate} Hz ${p.audio.channels} ch`);

  const d = p.durationSec;
  if (kind === 'long') add('duration', d < 60 ? 'error' : d < 360 || d > 600 ? 'warn' : 'ok', `${fmt(d)} (target 6-10 min)`);
  else add('duration', d > 90 || d < 5 ? 'error' : d < 30 || d > 60 ? 'warn' : 'ok', `${d.toFixed(1)} s (target 30-60 s; Reels max 90 s)`);

  const a = await analyze(file, Boolean(p.audio));
  const black = a.black.filter((b) => b.end - b.start >= 1);
  add('black frames', black.length ? 'error' : 'ok', black.length ? black.map((b) => `${fmt(b.start)}-${fmt(b.end)}`).join(', ') : 'none ≥ 1 s');
  if (p.audio) {
    // Silence at the very end (music fade-out) is fine.
    const sil = a.silence.filter((s) => (Number.isNaN(s.end) ? d : s.end) < d - 0.5);
    add('silence', sil.length ? 'error' : 'ok', sil.length ? sil.map((s) => `${fmt(s.start)}-${fmt(s.end)}`).join(', ') : 'no gaps > 2 s');
    if (a.lufs === undefined) add('loudness', 'warn', 'could not measure');
    else add('loudness', a.lufs < -24 ? 'error' : a.lufs < -16 || a.lufs > -12 ? 'warn' : 'ok', `${a.lufs.toFixed(1)} LUFS (target -14)`);
    if (a.truePeak !== undefined) add('true peak', a.truePeak > -1 ? 'warn' : 'ok', `${a.truePeak.toFixed(1)} dBFS (max -1)`);
  }
  add('size', p.sizeBytes > 1e9 ? 'warn' : 'ok', `${(p.sizeBytes / 1e6).toFixed(0)} MB`);
  return c;
}

async function checkThumbnail(file: string): Promise<Check[]> {
  if (!fs.existsSync(file)) return [{name: 'exists', level: 'warn', detail: 'no thumbnail.jpg — YouTube will pick a frame'}];
  const p = await probe(file);
  return [
    {name: 'resolution', level: p.video?.width === 1280 && p.video?.height === 720 ? 'ok' : 'warn', detail: `${p.video?.width}x${p.video?.height}`},
    {name: 'size', level: p.sizeBytes < 2e6 ? 'ok' : 'error', detail: `${(p.sizeBytes / 1e3).toFixed(0)} KB (YouTube max 2 MB)`},
  ];
}

function checkInputs(runDir: string, language: string): Check[] {
  const minMatch = language === 'hi' ? 0.45 : 0.85;
  const c: Check[] = [];
  const cap = readJson<Record<string, {match: number}>>(path.join(runDir, 'captions.qa.json'));
  if (cap) {
    const low = Object.entries(cap).filter(([, v]) => v.match < minMatch);
    const avg = Object.values(cap).reduce((s, v) => s + v.match, 0) / Math.max(1, Object.keys(cap).length);
    c.push({name: 'captions', level: low.length ? 'warn' : 'ok', detail: `avg match ${(avg * 100).toFixed(1)}%${low.length ? `; low: ${low.map(([k, v]) => `${k} ${(v.match * 100).toFixed(0)}%`).join(', ')}` : ''}`});
    // Far below the normal range = the voice probably skipped or garbled the line. Never auto-published (daily.ts).
    const bad = garbledLines(cap, language);
    if (bad.length) c.push({name: NARRATION_CHECK, level: 'warn', detail: `listen before publishing — probably garbled: ${bad.map((k) => `${k} ${(cap[k].match * 100).toFixed(0)}%`).join(', ')}`});
  } else c.push({name: 'captions', level: 'warn', detail: 'no captions.qa.json'});
  const assets = readJson<AssetsManifest>(assetsManifestPath(runDir));
  if (assets) c.push({name: 'assets', level: assets.missing.length ? 'warn' : 'ok', detail: assets.missing.length ? `missing: ${assets.missing.join(', ')}` : 'all resolved'});
  return c;
}

async function main() {
  const args = parseArgs();
  const {date, runDir} = resolveRun(args);
  const log = createLogger(path.join(runDir, 'log.txt'));
  const {plan} = loadPlan(path.join(runDir, 'plan.json'));
  const out = path.join(runDir, 'out');

  const files: QaFile['files'] = {};
  files['long.mp4'] = await checkVideo(path.join(out, 'long.mp4'), 'long');
  for (const sh of plan.shorts) files[`short-${sh.id}.mp4`] = await checkVideo(path.join(out, `short-${sh.id}.mp4`), 'short');
  files['thumbnail.jpg'] = await checkThumbnail(path.join(out, 'thumbnail.jpg'));
  files['inputs'] = checkInputs(runDir, plan.language);

  let errors = 0;
  let warnings = 0;
  for (const [name, checks] of Object.entries(files)) {
    const bad = checks.filter((c) => c.level !== 'ok');
    errors += bad.filter((c) => c.level === 'error').length;
    warnings += bad.filter((c) => c.level === 'warn').length;
    log.info(`qa: ${name}: ${bad.length ? bad.map((c) => `${c.level.toUpperCase()} ${c.name} (${c.detail})`).join('; ') : 'ok'}`);
  }
  const qa: QaFile = {date, ok: errors === 0, errors, warnings, files, checkedAt: new Date().toISOString()};
  writeJsonAtomic(path.join(runDir, 'qa.json'), qa);
  log.info(`qa: ${errors} error(s), ${warnings} warning(s) → ${path.relative(ROOT, path.join(runDir, 'qa.json'))}`);
  if (errors) throw new Error(`${errors} QA error(s) — fix and re-render before uploading`);
}

main().catch((e) => {
  console.error(`qa failed: ${(e as Error).message}`);
  process.exit(1);
});
