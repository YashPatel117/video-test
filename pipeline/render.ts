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
 *   --only long|shorts|<shortId>   render a subset
 *   --frames 0-89        render a frame range only (quick checks)
 *   --concurrency <n|%>  parallel browser tabs (default: env RENDER_CONCURRENCY or Remotion's default)
 */
import {bundle} from '@remotion/bundler';
import {renderMedia, selectComposition, type ChromiumOptions} from '@remotion/renderer';
import fs from 'node:fs';
import path from 'node:path';
import {ROOT, createLogger, parseArgs, referencedFiles, resolvePlanPath} from './lib/cli';
import {loadForRender, stagePublicDir} from './lib/run';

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
  const publicDir = stagePublicDir(planDir, referencedFiles(plan));

  const only = typeof args.only === 'string' ? args.only : undefined;
  const jobs: Job[] = [];
  if (!only || only === 'long') jobs.push({compositionId: 'LongVideo', output: path.join(outDir, 'long.mp4')});
  for (const sh of plan.shorts) {
    if (!only || only === 'shorts' || only === sh.id) jobs.push({compositionId: 'Short', shortId: sh.id, output: path.join(outDir, `short-${sh.id}.mp4`)});
  }
  if (!jobs.length) throw new Error(`--only ${only} matched nothing`);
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
  log.info(`bundled in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // Three.js needs a real GL backend (remotion.config.ts is not read by SSR APIs).
  const chromiumOptions: ChromiumOptions = {gl: (process.env.RENDER_GL as ChromiumOptions['gl']) ?? 'angle'};
  const concurrencyArg = typeof args.concurrency === 'string' ? args.concurrency : process.env.RENDER_CONCURRENCY;
  const concurrency = concurrencyArg ? (concurrencyArg.endsWith('%') ? concurrencyArg : Number(concurrencyArg)) : null;
  const frameRange = typeof args.frames === 'string' ? (args.frames.split('-').map(Number) as [number, number]) : undefined;
  const brandName = process.env.CHANNEL_NAME || 'Orbit Notes';

  for (const job of jobs) {
    const label = job.shortId ? `short ${job.shortId}` : 'long video';
    const inputProps = {plan, captions, brandName, shortId: job.shortId};
    const composition = await selectComposition({serveUrl, id: job.compositionId, inputProps, chromiumOptions});
    log.info(`${label}: ${composition.width}x${composition.height}, ${(composition.durationInFrames / composition.fps).toFixed(1)}s (${composition.durationInFrames} frames)`);
    const sec = composition.durationInFrames / composition.fps;
    if (job.shortId && (sec < 30 || sec > 60)) log.warn(`${label} is ${sec.toFixed(1)}s (target 30-60s for Shorts/Reels)`);
    if (!job.shortId && voiced && (sec < 360 || sec > 600)) log.warn(`${label} is ${(sec / 60).toFixed(1)} min (target 6-10 min)`);
    const started = Date.now();
    let lastLogged = -1;
    await renderMedia({
      composition,
      serveUrl,
      codec: 'h264',
      crf: 18,
      pixelFormat: 'yuv420p',
      imageFormat: 'jpeg',
      jpegQuality: 92,
      outputLocation: job.output,
      inputProps,
      chromiumOptions,
      concurrency,
      frameRange,
      overwrite: true,
      onProgress: ({progress}) => {
        const pct = Math.floor(progress * 10) * 10;
        if (pct !== lastLogged) {
          lastLogged = pct;
          process.stdout.write(`  ${label}: ${pct}%\n`);
        }
      },
    });
    log.info(`${label}: wrote ${path.relative(ROOT, job.output)} in ${((Date.now() - started) / 1000).toFixed(0)}s`);
  }
  log.info(`render done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

main().catch((e) => {
  console.error(`\nrender failed: ${(e as Error).stack ?? e}`);
  process.exit(1);
});
