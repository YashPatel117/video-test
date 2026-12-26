/**
 * Stage 6 — render. Bundles the Remotion project once, then renders the long
 * video and every short in the plan.
 *
 * Usage:
 *   npm run render -- --plan samples/plan.sample.json
 *   npm run stage:render -- --date=2026-11-13
 *
 * Options:
 *   --plan <file>        plan.json (or --date → runs/<date>/plan.json)
 *   --out <dir>          output dir (default: <planDir>/out)
 * Merges stage outputs from the run dir: audio/voice.json (narration + real durations),
 * audio/music.json (music bed) and captions.json (word timings). All optional.
 *   --only long|shorts|thumbnail|<shortId>   render a subset (thumbnail.jpg is rendered with every full render)
 *   --frames 0-89        render a frame range only (quick checks)
 *   --no-loudnorm        skip the -14 LUFS / -1.5 dBTP audio mastering pass
 *   --concurrency <n|%>  parallel browser tabs (default: env RENDER_CONCURRENCY or Remotion's default)
 */
import {bundle} from '@remotion/bundler';
import {renderMedia, renderStill, selectComposition, type ChromiumOptions} from '@remotion/renderer';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {ROOT, createLogger, parseArgs, referencedFiles, resolvePlanPath} from './lib/cli';
import {normalizeLoudness} from './lib/media';
import {writeRenderProgress, type RenderJobProgress} from './lib/status';
import {loadForRender, stagePublicDir} from './lib/run';
import {channel, readRunMeta} from './lib/runs';
import type {Plan} from './schema';

/** The name on the video: the run's channel in data/channels.json (sample plans: the default channel). */
const brandFor = (dir: string) => channel(fs.existsSync(path.join(dir, 'run.json')) ? readRunMeta(dir).channel : undefined).name;

/**
 * Background for the thumbnail: a still of the first hook/intro asset (images preferred),
 * written to <runDir>/assets/thumb-bg.jpg with ffmpeg. Returns its run-relative path.
 */
function thumbnailBackground(plan: Plan, runDir: string): string | undefined {
  const visualScenes = plan.scenes.filter((s) => s.visual.src && ['stock_image', 'ai_image', 'stock_video'].includes(s.visual.type));
  const early = (s: (typeof visualScenes)[number]) => (['hook', 'intro'].includes(s.role) ? 0 : 1);
  const isImg = (s: (typeof visualScenes)[number]) => (s.visual.type === 'stock_video' ? 1 : 0);
  const pick = [...visualScenes].sort((a, b) => early(a) - early(b) || isImg(a) - isImg(b))[0];
  if (!pick?.visual.src) return undefined;
  const rel = 'assets/thumb-bg.jpg';
  // Seek only in videos: `-ss` on a single image yields zero frames (and exit code 0).
  const seek = pick.visual.type === 'stock_video' ? ['-ss', String((pick.visual.startSec ?? 0) + 1)] : [];
  fs.rmSync(path.join(runDir, rel), {force: true});
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...seek, '-i', path.join(runDir, pick.visual.src), '-frames:v', '1', '-update', '1', '-vf', 'scale=1920:-2', '-q:v', '2', path.join(runDir, rel)]);
  return r.status === 0 && fs.existsSync(path.join(runDir, rel)) ? rel : undefined;
}

type Job = {compositionId: 'LongVideo' | 'Short'; shortId?: string; output: string};

async function main() {
  const args = parseArgs();
  const planPath = resolvePlanPath(args);
  const planDir = path.dirname(planPath);
  const outDir = path.resolve(ROOT, typeof args.out === 'string' ? args.out : path.join(planDir, 'out'));
  const log = createLogger(path.join(planDir, 'log.txt'));

  log.info(`render: plan=${path.relative(ROOT, planPath)} out=${path.relative(ROOT, outDir)}`);

  const {plan, warnings, captions} = loadForRender(planPath, (m) => log.warn(m));
  for (const w of warnings) log.warn(`plan: ${w}`);
  const voiced = plan.scenes.filter((s) => s.audio).length;
  log.info(`voice: ${voiced}/${plan.scenes.length} scenes have narration audio${voiced ? '' : ' (silent render, estimated timings)'}`);
  log.info(plan.music.src ? `music: ${plan.music.src}` : 'music: none (run stage:music)');
  log.info(captions ? `captions: ${Object.keys(captions).length} segments from captions.json` : 'captions: none found, using estimated word timings');
  const only = typeof args.only === 'string' ? args.only : undefined;
  const wantThumb = !only || only === 'thumbnail';
  const thumbBg = wantThumb ? thumbnailBackground(plan, planDir) : undefined;
  const publicDir = stagePublicDir(planDir, [...referencedFiles(plan), ...(thumbBg ? [thumbBg] : [])]);

  const jobs: Job[] = [];
  if (!only || only === 'long') jobs.push({compositionId: 'LongVideo', output: path.join(outDir, 'long.mp4')});
  for (const sh of plan.shorts) {
    if (!only || only === 'shorts' || only === sh.id) jobs.push({compositionId: 'Short', shortId: sh.id, output: path.join(outDir, `short-${sh.id}.mp4`)});
  }
  if (!jobs.length && !wantThumb) throw new Error(`--only ${only} matched nothing`);
  fs.mkdirSync(outDir, {recursive: true});

  const t0 = Date.now();
  log.info('bundling remotion project...');
  let lastPct = -1;
  const serveUrl = await bundle({
    entryPoint: path.join(ROOT, 'remotion', 'src', 'index.ts'),
    publicDir,
    rootDir: ROOT,
    onProgress: (p) => {
      const pct = Math.floor(p / 25) * 25;
      if (pct !== lastPct) {
        lastPct = pct;
        process.stdout.write(`  bundle ${p}%\r`);
      }
    },
  });
  // Stopped from the dashboard / Ctrl-C: remove the temp bundle and exit (Remotion's handlers would keep running).
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.on(sig, () => {
      fs.rmSync(serveUrl, {recursive: true, force: true});
      process.exit(143);
    });
  }
  log.info(`bundled in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // Three.js needs a real GL backend (remotion.config.ts is not read by SSR APIs).
  const chromiumOptions: ChromiumOptions = {gl: (process.env.RENDER_GL as ChromiumOptions['gl']) ?? 'angle'};
  const concurrencyArg = typeof args.concurrency === 'string' ? args.concurrency : process.env.RENDER_CONCURRENCY;
  const concurrency = concurrencyArg ? (concurrencyArg.endsWith('%') ? concurrencyArg : Number(concurrencyArg)) : null;
  const frameRange = typeof args.frames === 'string' ? (args.frames.split('-').map(Number) as [number, number]) : undefined;
  const brandName = brandFor(planDir);

  // Live progress for the dashboard (runs/<date>/render-progress.json).
  const progress: RenderJobProgress[] = jobs.map((j) => ({
    label: j.shortId ? `short ${j.shortId}` : 'long video',
    composition: j.compositionId,
    shortId: j.shortId,
    totalFrames: 0,
    renderedFrames: 0,
    encodedFrames: 0,
    state: 'pending',
  }));
  if (wantThumb && !frameRange) progress.push({label: 'thumbnail', composition: 'Thumbnail', totalFrames: 1, renderedFrames: 0, encodedFrames: 0, state: 'pending'});
  let lastWrite = 0;
  const report = (current?: string, force = false) => {
    if (!force && Date.now() - lastWrite < 400) return;
    lastWrite = Date.now();
    try {
      writeRenderProgress(planDir, {updatedAt: '', current, jobs: progress});
    } catch {
      // progress is best-effort
    }
  };
  report(undefined, true);

  for (const [ji, job] of jobs.entries()) {
    const label = job.shortId ? `short ${job.shortId}` : 'long video';
    const prog = progress[ji];
    const inputProps = {plan, captions, brandName, shortId: job.shortId};
    const composition = await selectComposition({serveUrl, id: job.compositionId, inputProps, chromiumOptions});
    log.info(`${label}: ${composition.width}x${composition.height}, ${(composition.durationInFrames / composition.fps).toFixed(1)}s (${composition.durationInFrames} frames)`);
    const sec = composition.durationInFrames / composition.fps;
    if (job.shortId && (sec < 30 || sec > 60)) log.warn(`${label} is ${sec.toFixed(1)}s (target 30-60s for Shorts/Reels)`);
    if (!job.shortId && voiced && (sec < 360 || sec > 600)) log.warn(`${label} is ${(sec / 60).toFixed(1)} min (target 6-10 min)`);
    const started = Date.now();
    Object.assign(prog, {totalFrames: frameRange ? frameRange[1] - frameRange[0] + 1 : composition.durationInFrames, state: 'rendering', startedAt: new Date().toISOString()});
    report(label, true);
    let lastLogged = -1;
    await renderMedia({
      composition,
      serveUrl,
      codec: 'h264',
      crf: 18,
      pixelFormat: 'yuv420p',
      // JPEG frames are full range (0-255); without this the MP4 comes out yuvj420p / color_range=pc (QA error,
      // crushed blacks in players that ignore the flag). bt709 = zscale to limited range + bt709 tags (Remotion 5 default).
      colorSpace: 'bt709',
      imageFormat: 'jpeg',
      jpegQuality: 92,
      outputLocation: job.output,
      inputProps,
      chromiumOptions,
      concurrency,
      frameRange,
      overwrite: true,
      onProgress: ({progress, renderedFrames, encodedFrames}) => {
        prog.renderedFrames = renderedFrames;
        prog.encodedFrames = encodedFrames;
        report(label);
        const pct = Math.floor(progress * 10) * 10;
        if (pct !== lastLogged) {
          lastLogged = pct;
          process.stdout.write(`  ${label}: ${pct}%\n`);
        }
      },
    });
    log.info(`${label}: wrote ${path.relative(ROOT, job.output)} in ${((Date.now() - started) / 1000).toFixed(0)}s`);
    // Platforms normalize playback to about -14 LUFS (and only turn loud videos down), so master to that.
    if (!frameRange && !args['no-loudnorm']) {
      prog.state = 'mastering';
      report(label, true);
      const ln = await normalizeLoudness(job.output);
      log.info(`${label}: loudness ${ln.inputI.toFixed(1)} → ${ln.outputI?.toFixed(1) ?? '?'} LUFS (true peak ≤ -1.5 dBTP)`);
    }
    Object.assign(prog, {state: 'done', renderedFrames: prog.totalFrames, encodedFrames: prog.totalFrames, endedAt: new Date().toISOString()});
    report(undefined, true);
  }
  if (wantThumb && !frameRange) {
    const inputProps = {plan, bgSrc: thumbBg, brandName};
    const composition = await selectComposition({serveUrl, id: 'Thumbnail', inputProps, chromiumOptions});
    const output = path.join(outDir, 'thumbnail.jpg');
    await renderStill({composition, serveUrl, output, inputProps, chromiumOptions, imageFormat: 'jpeg', jpegQuality: 90, overwrite: true});
    const tp = progress[progress.length - 1];
    Object.assign(tp, {state: 'done', renderedFrames: 1, encodedFrames: 1, startedAt: new Date().toISOString(), endedAt: new Date().toISOString()});
    report(undefined, true);
    log.info(`thumbnail: wrote ${path.relative(ROOT, output)}${thumbBg ? '' : ' (no image asset — backdrop only)'}`);
  }
  // bundle() writes ~230 MB to the OS temp dir and never removes it.
  fs.rmSync(serveUrl, {recursive: true, force: true});
  log.info(`render done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

main().catch((e) => {
  console.error(`\nrender failed: ${(e as Error).stack ?? e}`);
  process.exit(1);
});
