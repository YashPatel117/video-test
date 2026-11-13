/**
 * Generates placeholder media for samples/plan.sample.json with ffmpeg's built-in
 * generators, so the sample renders with no API keys and nothing downloaded.
 * Phase 3 replaces these with real Pexels/Pixabay/FLUX assets.
 *
 * Usage: npm run samples:assets [-- --force]
 */
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.join(process.cwd(), 'samples', 'assets');
const force = process.argv.includes('--force');

type Job = {file: string; args: string[]};
const W = 1920;
const H = 1080;

const jobs: Job[] = [
  // --- video clips (8 s, h264) ---
  {
    // Deep fractal zoom — reads as "cosmic" footage.
    file: 'clip-cosmos.mp4',
    args: ['-f', 'lavfi', '-i', `mandelbrot=s=${W}x${H}:rate=30:start_scale=2.5:end_scale=0.02:end_pts=240:inner=black:bailout=10`, '-t', '8', '-vf', 'eq=saturation=0.7:brightness=-0.03,hue=h=200'],
  },
  {
    // Slowly morphing aurora gradient.
    file: 'clip-flow.mp4',
    args: ['-f', 'lavfi', '-i', `gradients=s=${W}x${H}:rate=30:n=5:speed=0.012:c0=0x0b0620:c1=0x5b2a86:c2=0xe0a458:c3=0x1b3a6b:c4=0x12091f:type=spiral`, '-t', '8', '-vf', 'noise=alls=3:allf=t'],
  },
  {
    // Drifting icy texture.
    file: 'clip-ice.mp4',
    args: [
      '-f', 'lavfi', '-i', `cellauto=s=480x270:rule=18:rate=30:random_fill_ratio=0.5`,
      '-t', '8',
      '-vf', `scale=${W}:${H}:flags=bicubic,gblur=sigma=6,colorchannelmixer=rr=0.55:gg=0.8:bb=1.0,eq=contrast=1.6:brightness=0.12:saturation=1.3`,
    ],
  },
  // --- stills ---
  {
    file: 'img-nebula.jpg',
    args: ['-f', 'lavfi', '-i', `gradients=s=${W}x${H}:n=6:c0=0x0a0614:c1=0x3b1f6e:c2=0xd76d77:c3=0x0f1e3d:c4=0xffaf7b:c5=0x07040d:type=radial:x0=1100:y0=480:x1=1900:y1=1000:seed=7`, '-frames:v', '1', '-vf', 'noise=alls=10:allf=u,gblur=sigma=2'],
  },
  {
    file: 'img-ice.jpg',
    args: ['-f', 'lavfi', '-i', `gradients=s=${W}x${H}:n=4:c0=0xe8f4ff:c1=0x7fb3d5:c2=0x1f4e79:c3=0x0a1a2f:type=linear:seed=3`, '-frames:v', '1', '-vf', 'noise=alls=24:allf=u,gblur=sigma=1.2'],
  },
  {
    file: 'img-horizon.jpg',
    args: ['-f', 'lavfi', '-i', `gradients=s=${W}x${H}:n=4:c0=0x05040a:c1=0x2b1d3a:c2=0xf2c38a:c3=0x0b0a14:type=linear:x0=960:y0=380:x1=960:y1=1080`, '-frames:v', '1', '-vf', 'noise=alls=8:allf=u'],
  },
];

const ffmpegOk = spawnSync('ffmpeg', ['-version'], {stdio: 'ignore'}).status === 0;
if (!ffmpegOk) {
  console.error('ffmpeg not found on PATH. Install it (e.g. `winget install Gyan.FFmpeg`) and retry.');
  process.exit(1);
}

fs.mkdirSync(OUT, {recursive: true});
let made = 0;
for (const job of jobs) {
  const target = path.join(OUT, job.file);
  if (!force && fs.existsSync(target)) continue;
  const isVideo = job.file.endsWith('.mp4');
  const args = [
    '-y',
    '-loglevel', 'error',
    ...job.args,
    ...(isVideo ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'veryfast', '-an'] : ['-q:v', '3']),
    target,
  ];
  process.stdout.write(`  generating ${job.file} ... `);
  const r = spawnSync('ffmpeg', args, {stdio: ['ignore', 'inherit', 'inherit']});
  if (r.status !== 0) {
    console.error(`failed (ffmpeg exit ${r.status})`);
    process.exit(1);
  }
  console.log('ok');
  made++;
}
console.log(made ? `Placeholder assets ready in ${OUT}` : 'Placeholder assets already present (use --force to regenerate).');
