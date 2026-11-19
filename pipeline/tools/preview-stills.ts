/**
 * Renders one still per segment (mid-scene) for a quick visual check, plus a
 * contact sheet if ffmpeg is available.
 *
 * Usage: npm run preview -- --plan samples/plan.sample.json [--short short1] [--at 0.5]
 */
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {layoutSegments, longSegments, shortSegments} from '../../remotion/src/lib/timeline';
import {ROOT, parseArgs, referencedFiles, resolvePlanPath} from '../lib/cli';
import {loadForRender, stagePublicDir} from '../lib/run';

async function main() {
  const args = parseArgs();
  const planPath = resolvePlanPath(args);
  const planDir = path.dirname(planPath);
  const {plan, captions} = loadForRender(planPath, (m) => console.warn(m));
  const publicDir = stagePublicDir(planDir, referencedFiles(plan));
  const shortId = typeof args.short === 'string' ? args.short : undefined;
  const at = typeof args.at === 'string' ? Number(args.at) : 0.55;
  const outDir = path.join(planDir, 'out', 'preview', shortId ?? 'long');
  fs.rmSync(outDir, {recursive: true, force: true});
  fs.mkdirSync(outDir, {recursive: true});

  const segments = shortId ? shortSegments(plan, shortId) : longSegments(plan);
  const {timed} = layoutSegments(segments);
  const serveUrl = await bundle({entryPoint: path.join(ROOT, 'remotion', 'src', 'index.ts'), publicDir, rootDir: ROOT});
  const inputProps = {plan, captions, shortId};
  const chromiumOptions = {gl: 'angle' as const};
  const composition = await selectComposition({serveUrl, id: shortId ? 'Short' : 'LongVideo', inputProps, chromiumOptions});

  const files: string[] = [];
  for (const [i, seg] of timed.entries()) {
    const frame = Math.min(composition.durationInFrames - 1, seg.from + Math.floor(seg.durationInFrames * at));
    const file = path.join(outDir, `${String(i).padStart(2, '0')}-${seg.key.replace(/[:]/g, '_')}.jpg`);
    await renderStill({composition, serveUrl, output: file, frame, inputProps, chromiumOptions, imageFormat: 'jpeg', jpegQuality: 85});
    files.push(file);
    console.log(`  ${seg.key} (${seg.visual.type}) frame ${frame} -> ${path.relative(ROOT, file)}`);
  }

  const cols = shortId ? Math.min(files.length, 5) : 4;
  const tw = shortId ? 270 : 480;
  const th = shortId ? 480 : 270;
  const rows = Math.ceil(files.length / cols);
  const sheet = path.join(outDir, 'contact-sheet.jpg');
  const inputs = files.flatMap((f) => ['-i', f]);
  const layout = files.map((_, i) => `${(i % cols) * tw}_${Math.floor(i / cols) * th}`).join('|');
  const scaled = files.map((_, i) => `[${i}:v]scale=${tw}:${th}[v${i}]`).join(';');
  const filter = files.length > 1 ? `${scaled};${files.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${files.length}:layout=${layout}:fill=black` : `[0:v]scale=${tw}:${th}`;
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filter, '-frames:v', '1', sheet], {stdio: 'inherit'});
  fs.rmSync(serveUrl, {recursive: true, force: true}); // bundle() leaves ~230 MB in the OS temp dir
  if (r.status === 0) console.log(`contact sheet (${cols}x${rows}): ${path.relative(ROOT, sheet)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
