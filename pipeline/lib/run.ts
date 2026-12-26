/**
 * Shared per-run helpers: which texts get narrated, the stage manifests, and
 * merging stage outputs back into the plan before rendering.
 *
 * Path convention: every local path stored in a plan or manifest is relative to
 * the run dir (the folder holding plan.json), e.g. "assets/clip.mp4", "audio/s1.wav".
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {Plan} from '../schema';
import type {PACES} from '../schema';
import {createLogger, loadCaptions, loadPlan, parseArgs, resolvePlanPath} from './cli';

export type NarrationItem = {key: string; text: string; pace: Pace};
type Pace = (typeof PACES)[number];

/** Every spoken line: scenes, plus each short's hook (fast, punchy) and optional outro. */
export function narrationItems(plan: Plan): NarrationItem[] {
  const items: NarrationItem[] = plan.scenes.map((s) => ({key: s.id, text: s.narration, pace: s.pace ?? 'normal'}));
  for (const sh of plan.shorts) {
    items.push({key: `${sh.id}:hook`, text: sh.hook, pace: 'normal'});
    if (sh.extraNarration) items.push({key: `${sh.id}:extra`, text: sh.extraNarration, pace: 'normal'});
  }
  return items;
}

export const fileSafe = (key: string) => key.replace(/[^a-zA-Z0-9_-]/g, '__');

/** Identity of a narration line's audio: text + voice + speed (+ pace / language when not the defaults). */
export const voiceHash = (text: string, voiceId: string, speed: number, pace: Pace = 'normal') =>
  crypto
    .createHash('sha1')
    .update(`${voiceId}|${speed}|${pace === 'normal' ? '' : `${pace}|`}${text}`)
    .digest('hex')
    .slice(0, 12);

export type VoiceManifest = {
  engine: string;
  /** The speaker really used (plans from before Supertonic carry other voiceIds). */
  speaker?: string;
  /** Delivery tuning version (e.g. "supertonic3-v1:0"); a different value re-synthesizes. */
  tuning?: string;
  voiceId: string;
  speed: number;
  items: Record<string, {file: string; durationSec: number; hash: string}>;
};
export type MusicManifest = {file: string; source: string; durationSec: number};

export type AssetItem = {
  kind: 'video' | 'image';
  file: string;
  /** 9:16 version for Shorts, when one was found. */
  filePortrait?: string;
  provider: string;
  id: string;
  pageUrl: string;
  author: string;
  query: string;
  /** Pixel size of `file` (images). */
  width?: number;
  height?: number;
  /** Video only: start playback here (skips intro bumpers). */
  startSec?: number;
  /** True for locally generated AI images (needs platform AI disclosure). */
  ai?: boolean;
  /** Attribution lines for every file this item uses. */
  credits: string[];
};
export type AssetsManifest = {items: Record<string, AssetItem>; missing: string[]; credits: string[]};
export const assetsManifestPath = (runDir: string) => path.join(runDir, 'assets', 'assets.json');

export const voiceManifestPath = (runDir: string) => path.join(runDir, 'audio', 'voice.json');
export const musicManifestPath = (runDir: string) => path.join(runDir, 'audio', 'music.json');
export const captionsPath = (runDir: string) => path.join(runDir, 'captions.json');

export function readJson<T>(file: string): T | undefined {
  // A leading BOM (Notepad / PowerShell add one) is not valid JSON — drop it.
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) as T) : undefined;
}

/** Common stage boilerplate: args, plan, run dir, logger. */
export function stageContext(stage: string) {
  const args = parseArgs();
  const planPath = resolvePlanPath(args);
  const runDir = path.dirname(planPath);
  const log = createLogger(path.join(runDir, 'log.txt'));
  const {plan, warnings} = loadPlan(planPath);
  log.info(`${stage}: plan=${path.relative(process.cwd(), planPath)}`);
  return {args, planPath, runDir, log, plan, warnings};
}

/**
 * Fills plan fields from stage outputs (voice durations/audio, music) so the
 * render uses real timings. Throws if narration changed after the voice stage.
 */
export function applyStageOutputs(plan: Plan, runDir: string, warn: (m: string) => void): Plan {
  const out: Plan = structuredClone(plan);
  const voice = readJson<VoiceManifest>(voiceManifestPath(runDir));
  if (voice) {
    const stale: string[] = [];
    const get = (key: string, text: string, pace: Pace = 'normal') => {
      const v = voice.items[key];
      if (!v) {
        warn(`voice: no audio for "${key}" (estimated timing used)`);
        return undefined;
      }
      if (v.hash !== voiceHash(text, voice.voiceId, voice.speed, pace)) stale.push(key);
      return v;
    };
    for (const s of out.scenes) {
      const v = get(s.id, s.narration, s.pace ?? 'normal');
      if (v) Object.assign(s, {audio: v.file, durationSec: v.durationSec});
    }
    for (const sh of out.shorts) {
      const h = get(`${sh.id}:hook`, sh.hook);
      if (h) Object.assign(sh, {hookAudio: h.file, hookDurationSec: h.durationSec});
      if (sh.extraNarration) {
        const x = get(`${sh.id}:extra`, sh.extraNarration);
        if (x) Object.assign(sh, {extraAudio: x.file, extraDurationSec: x.durationSec});
      }
    }
    if (voice.voiceId !== plan.voice.voiceId || voice.speed !== plan.voice.speed) stale.push('(voice settings)');
    if (stale.length) throw new Error(`Voice audio is stale for: ${stale.join(', ')}. Re-run the voice + captions stages.`);
  }
  const assets = readJson<AssetsManifest>(assetsManifestPath(runDir));
  if (assets) {
    for (const s of out.scenes) {
      const a = assets.items[s.id];
      if (!a || s.visual.src) continue; // a hand-set src in the plan wins
      s.visual.src = a.file;
      if (a.filePortrait) s.visual.srcPortrait = a.filePortrait;
      if (a.startSec) s.visual.startSec = a.startSec;
      if (a.kind === 'image' && a.width && a.height) Object.assign(s.visual, {aspect: a.width / a.height, small: Math.min(a.width, a.height) < 800});
      s.visual.credit = a.ai ? 'AI-generated (FLUX.1 schnell)' : `${a.author} / ${a.provider}`;
      // A stock_video scene that only found a photo is shown as an animated still.
      if (a.kind === 'image' && s.visual.type === 'stock_video') s.visual.type = 'stock_image';
    }
  }
  const music = readJson<MusicManifest>(musicManifestPath(runDir));
  if (music) out.music.src = music.file;
  return out;
}

/** Plan + stage outputs + captions, ready for Remotion. */
export function loadForRender(planPath: string, warn: (m: string) => void) {
  const runDir = path.dirname(planPath);
  const {plan, warnings} = loadPlan(planPath);
  const merged = applyStageOutputs(plan, runDir, warn);
  const captions = loadCaptions(captionsPath(runDir));
  return {runDir, plan: merged, warnings, captions};
}

/**
 * Builds the Remotion public dir: hard links (copy as fallback) of exactly the
 * files the plan references, so outputs and caches never get bundled.
 */
export function stagePublicDir(runDir: string, files: string[]): string {
  const dir = path.join(runDir, '.render-public');
  fs.rmSync(dir, {recursive: true, force: true});
  const missing: string[] = [];
  for (const rel of files) {
    const src = path.join(runDir, rel);
    if (!fs.existsSync(src)) {
      missing.push(rel);
      continue;
    }
    const dst = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dst), {recursive: true});
    try {
      fs.linkSync(src, dst);
    } catch {
      fs.copyFileSync(src, dst);
    }
  }
  if (missing.length) {
    throw new Error(
      `Missing files in ${runDir}:\n${missing.map((m) => `  - ${m}`).join('\n')}\n` +
        (runDir.endsWith('samples') ? 'Run `npm run samples:assets` to generate the sample placeholders.' : 'Run the earlier stages first.'),
    );
  }
  fs.mkdirSync(dir, {recursive: true});
  return dir;
}
