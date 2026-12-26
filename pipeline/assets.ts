/**
 * Stage 5 — assets. Resolves every stock_video / stock_image / ai_image scene to a
 * local file in <runDir>/assets/, plus a 9:16 version for scenes used in Shorts.
 *
 * Sources (no keys needed for the first two): NASA Image & Video Library, Wikimedia Commons
 * (commercial-safe licenses only); Pexels / Pixabay join automatically if their keys are in .env.
 *   stock_video → videos from all sources, best score wins; falls back to a photo (animated still)
 *   stock_image → photos from all sources (downscaled locally to <=2560 px)
 *   ai_image    → FLUX via local ComfyUI if COMFYUI_URL answers, else Cloudflare Workers AI FLUX (free tier, CF_ACCOUNT_ID +
 *                 CF_API_TOKEN), else a stock photo for `query`. Stock scenes with no archive match also fall back to an
 *                 AI illustration when either is available (marked ai → YouTube synthetic-media disclosure).
 * Providers per content type: space → NASA, Commons; history → Commons, The Met, Openverse; news → Commons, Openverse.
 *                 (or keywords from `prompt`)
 *
 * Writes assets/assets.json (render merges it) incl. credits for the description.
 * Search responses are cached 24 h and downloads forever in cache/ (shared across runs).
 *
 * Usage: npm run stage:assets -- --date 2026-11-13   (or --plan ...) [--force] [--strict]
 */
import fs from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './lib/fsx';
import {layoutSegments, longSegments} from '../remotion/src/lib/timeline';
import type {Scene} from './schema';
import {cachedFilePath, placeFile, pruneCache} from './lib/cache';
import {ROOT} from './lib/cli';
import {HttpError, download, redact} from './lib/http';
import {catalogueId, readCatalogue} from './lib/catalogue';
import {pythonExe, runPythonJob} from './lib/python';
import {applyStageOutputs, assetsManifestPath, readJson, stageContext, type AssetItem, type AssetsManifest} from './lib/run';
import {spawnSync} from 'node:child_process';
import {cfAvailable, cfGenerate, fallbackPrompt} from './providers/cloudflare';
import {comfyAvailable, comfyGenerate} from './providers/comfy';
import {commons} from './providers/commons';
import {met} from './providers/met';
import {nasa} from './providers/nasa';
import {openverse} from './providers/openverse';
import {pexels} from './providers/pexels';
import {pixabay} from './providers/pixabay';
import {isEditorial, providerContext, type Candidate, type MediaFile, type MediaKind, type Orientation, type StockProvider} from './providers/types';

const USAGE_FILE = path.join(ROOT, 'data', 'asset-usage.json');
const MODELS = {
  face: {file: path.join(ROOT, 'assets', 'models', 'face_detection_yunet_2023mar.onnx'), url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx'},
  text: {file: path.join(ROOT, 'assets', 'models', 'text_detection_en_ppocrv3_2023may.onnx'), url: 'https://github.com/opencv/opencv_zoo/raw/main/models/text_detection_ppocr/text_detection_en_ppocrv3_2023may.onnx'},
};
const MAX_VIDEO_TRIES = 5; // candidates whose preview gets checked before falling back to a photo
const MAX_VIDEO_BYTES = 150e6; // above this, take the next smaller rendition
const REUSE_COOLDOWN_DAYS = 30;
const STYLE_WORDS = new Set(
  'cinematic photo photograph photorealistic realistic ultra detailed highly hd 4k 8k 16:9 9:16 35mm 50mm 85mm lens shot wide angle close-up closeup view lighting light lit dramatic moody soft golden hour volumetric render rendering style art artwork illustration concept digital painting sharp focus depth field bokeh high quality masterpiece trending film still frame composition background foreground vivid colors color'.split(
    ' ',
  ),
);
const STOP = new Set('a an the of on in at to with and or for from by over under into onto its it is are was be as that this these those very'.split(' '));

type Usage = Record<string, string>; // "pexels:123" -> YYYY-MM-DD last used

/** Short stock query from an AI prompt: first concrete words, minus style jargon. */
export function keywordsFromPrompt(prompt: string): string {
  const words = prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w) && !STYLE_WORDS.has(w));
  return [...new Set(words)].slice(0, 4).join(' ');
}

const relaxations = (q: string) => {
  const w = q.split(/\s+/).filter(Boolean);
  return [...new Set([w.join(' '), w.slice(0, 2).join(' '), w[0]].filter((x) => x && x.length > 1))];
};

const isPortrait = (f: {width: number; height: number}) => f.height > f.width;

const stem = (w: string) => w.toLowerCase().replace(/(ies)$/, 'y').replace(/(es|s)$/, '');
/** At least min(2, #words) query words must appear in the hit's title/tags/description. */
function relevant(c: Candidate, query: string): boolean {
  if (!c.text) return true;
  const words = query.split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w.toLowerCase())).map(stem);
  if (!words.length) return true;
  const hay = c.text.toLowerCase();
  const hits = words.filter((w) => new RegExp(`\\b${w.replace(/[^a-z0-9]/g, '')}`).test(hay)).length;
  return hits >= Math.min(2, words.length);
}

/** Best rendition: right orientation, shortest side ≥ 1080 but not 4K+ if avoidable. */
function pickFile(c: Candidate, orientation: Orientation): MediaFile | undefined {
  const oriented = c.files.filter((f) => (orientation === 'portrait' ? isPortrait(f) : !isPortrait(f)));
  const pool = oriented.length ? oriented : c.files;
  const big = pool.filter((f) => Math.min(f.width, f.height) >= 1080 && Math.max(f.width, f.height) <= 2600);
  if (big.length) return big.reduce((a, b) => (b.width * b.height < a.width * a.height ? b : a));
  const capped = pool.filter((f) => Math.max(f.width, f.height) <= 4096);
  const list = capped.length ? capped : pool;
  return list.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a), list[0]);
}

function score(c: Candidate, f: MediaFile, orientation: Orientation, needSec: number, usedNow: Set<string>, usage: Usage, today: string): number {
  const key = `${c.provider}:${c.id}`;
  let s = 0;
  s += (orientation === 'portrait') === isPortrait(f) ? 3 : 0;
  s += Math.min(1, Math.min(f.width, f.height) / 1080) * 2;
  const target = orientation === 'portrait' ? 9 / 16 : 16 / 9;
  s += 1 - Math.min(1, Math.abs(Math.log(f.width / f.height / target)) / Math.log(2)); // closeness to 16:9 / 9:16
  if (c.kind === 'video') s += Math.min(1, (c.duration ?? 0) / Math.max(1, needSec)) * 2;
  s += 2 * (1 - c.rank / 30);
  if (c.provider === 'nasa') s += c.kind === 'video' ? 0.6 : 0.3; // authentic, on-topic for space
  if (c.provider === 'pexels') s += 0.4;
  if (c.provider === 'met') s += 0.3; // curated public-domain art: great for history
  if (usedNow.has(key)) s -= 10;
  const last = usage[key];
  // Penalize clips used by *other* days' videos (a same-day rerun of this video shouldn't fight itself).
  if (last && last !== today && (Date.parse(today) - Date.parse(last)) / 86_400_000 < REUSE_COOLDOWN_DAYS) s -= 3;
  return s;
}

async function main() {
  const {args, runDir, log, plan} = stageContext('assets');
  const force = !!args.force;
  // Sources per content type: NASA for space; museum / archive collections for history; open images for news.
  providerContext.contentType = plan.contentType;
  const order: Record<string, StockProvider[]> = {
    space: [nasa, commons, pexels, pixabay],
    history: [commons, met, openverse, pexels, pixabay],
    news: [commons, openverse, pexels, pixabay],
    society: [commons, met, openverse, pexels, pixabay],
  };
  const providers: StockProvider[] = order[plan.contentType].filter((p) => p.available());
  const today = plan.date;
  const usage: Usage = readJson<Usage>(USAGE_FILE) ?? {};
  const usedNow = new Set<string>();
  const catalogue = readCatalogue(runDir);
  // Images other scenes picked are taken before any search starts.
  const picked = new Set(plan.scenes.flatMap((s) => (s.visual.pick && catalogue[s.visual.pick] ? [s.visual.pick] : [])));
  const prev = force ? undefined : readJson<AssetsManifest>(assetsManifestPath(runDir));
  const useComfy = await comfyAvailable();
  const useCf = cfAvailable();

  // Scene lengths (real voice timing if the voice stage ran) → prefer clips at least that long.
  const timed = layoutSegments(longSegments(applyStageOutputs(plan, runDir, () => {}))).timed;
  const needSec = new Map(timed.map((t) => [t.key, t.durationInFrames / 30]));
  const inShorts = new Set(plan.shorts.flatMap((s) => s.sceneIds));

  const todo = plan.scenes.filter((s) => ['stock_video', 'stock_image', 'ai_image'].includes(s.visual.type) && !s.visual.src);
  log.info(
    `assets: ${todo.length} scenes need media (${plan.contentType}) · providers: ${providers.map((p) => p.name).join(', ') || 'none'} · AI images: ${useComfy ? 'local FLUX' : useCf ? 'Cloudflare FLUX (free tier)' : 'off (stock only)'}`,
  );
  if (todo.length && !providers.length && !useComfy && !useCf) {
    throw new Error('No asset source available.');
  }

  const search = async (kind: MediaKind, query: string, orientation: Orientation): Promise<Candidate[]> => {
    const all: Candidate[] = [];
    for (const p of providers) {
      if (!p.available()) continue; // e.g. a provider that switched itself off after repeated failures
      try {
        const {hits, cached} = await p.search(kind, query, orientation);
        log.info(`    ${p.name} ${kind} "${query}" (${orientation}): ${hits.length} hits${cached ? ' [cache]' : ''}`);
        all.push(...hits);
      } catch (e) {
        log.warn(`    ${p.name} ${kind} "${query}" failed: ${redact((e as Error).message)}`);
      }
    }
    return all;
  };

  /** Search with query relaxation; returns best candidate + rendition. */
  const find = async (kind: MediaKind, query: string, orientation: Orientation, need: number) => {
    for (const q of relaxations(query)) {
      const hits = await search(kind, q, orientation);
      const ranked = hits
        .filter((c) => relevant(c, q) && !picked.has(catalogueId(c)))
        .map((c) => ({c, f: pickFile(c, orientation)}))
        .filter((x): x is {c: Candidate; f: MediaFile} => !!x.f)
        .filter((x) => Math.min(x.f.width, x.f.height) >= (kind === 'video' ? 720 : isEditorial(plan.contentType) ? 370 : 900)) // no tiny files; small press photos are shown framed
        .map((x) => ({...x, s: score(x.c, x.f, orientation, need, usedNow, usage, today)}))
        .sort((a, b) => b.s - a.s);
      if (!ranked.length) continue;
      if (kind === 'image') return {...ranked[0], query: q, startSec: undefined as number | undefined};
      // Videos: check previews for faces / burned-in text and pick a clean stretch.
      for (const r of ranked.slice(0, MAX_VIDEO_TRIES)) {
        const start = await cleanStart(r.c, need);
        if (start !== null) return {...r, query: q, startSec: start};
      }
    }
    return undefined;
  };

  let checker: 'on' | 'off' | undefined;
  /** Start second of a clean window >= need, or null if the clip is unusable. */
  const cleanStart = async (c: Candidate, need: number): Promise<number | null> => {
    if (checker === undefined) checker = await prepareChecker();
    if (checker === 'off' || !c.previewUrl) return startFor(c, need) ?? 0;
    const memo = cachedFilePath(`check-${c.provider}-${c.id}.json`);
    let res: {clean: [number, number][]; faceRatio: number; textRatio: number} | undefined = readJson(memo);
    if (!res) {
      const preview = cachedFilePath(`preview-${c.provider}-${c.id}.mp4`);
      try {
        if (!fs.existsSync(preview)) await download(c.previewUrl, preview);
        const out = await runPythonJob<{items: {clean: [number, number][]; faceRatio: number; textRatio: number}[]}>(
          'frame_check.py',
          {step: 1.0, faceModel: MODELS.face.file, textModel: MODELS.text.file, items: [{key: `${c.provider}:${c.id}`, path: preview, faces: !!c.rejectFaces}]},
          () => {},
        );
        res = out.items[0];
        fs.writeFileSync(memo, JSON.stringify(res));
      } catch (e) {
        log.warn(`    check failed for ${c.provider}:${c.id} (${(e as Error).message}); skipping it`);
        return null;
      } finally {
        fs.rmSync(preview, {force: true});
      }
    }
    const skip = c.skipIntroSec ?? 0;
    const win = res.clean
      .map(([a, b]) => [Math.max(a, skip), b] as [number, number])
      .filter(([a, b]) => b - a >= need + 0.6)
      .sort((x, y) => y[1] - y[0] - (x[1] - x[0]))[0];
    const verdict = `faces ${(res.faceRatio * 100).toFixed(0)}%, text ${(res.textRatio * 100).toFixed(0)}%`;
    if (!win) {
      log.info(`    reject ${c.provider}:${c.id} — no clean ${need.toFixed(1)}s stretch (${verdict})`);
      return null;
    }
    log.info(`    accept ${c.provider}:${c.id} @ ${win[0].toFixed(1)}s (${verdict})`);
    return Math.round((win[0] + 0.3) * 10) / 10;
  };

  async function prepareChecker(): Promise<'on' | 'off'> {
    try {
      pythonExe();
      for (const m of Object.values(MODELS)) if (!fs.existsSync(m.file)) await download(m.url, m.file);
      return 'on';
    } catch (e) {
      log.warn(`assets: face/text check unavailable (${(e as Error).message.split('\n')[0]}) — clips are used unchecked`);
      return 'off';
    }
  }

  /**
   * Places a file in the run dir. For videos with a `clip`, only that stretch is fetched:
   * ffmpeg seeks inside the remote file (HTTP range requests) and re-encodes a few seconds,
   * so a 6 s scene costs a few MB instead of a 300 MB download.
   */
  const fetchTo = async (c: Candidate, f0: MediaFile, dest: string, clip?: {start: number; len: number}) => {
    let f = f0;
    if (c.kind === 'video' && clip) {
      const cachedClip = cachedFilePath(`${c.provider}-${c.id}-${f.width}x${f.height}-${clip.start}-${clip.len.toFixed(1)}.mp4`);
      if (!fs.existsSync(cachedClip)) {
        const tmp = `${cachedClip}.${process.pid}.part.mp4`;
        const r = spawnSync(
          'ffmpeg',
          ['-y', '-loglevel', 'error', '-ss', String(clip.start), '-i', f.url, '-t', clip.len.toFixed(2), '-an',
            '-vf', "scale='min(1920,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp],
          {encoding: 'utf8', timeout: 300_000},
        );
        if (r.status !== 0 || !fs.existsSync(tmp)) {
          fs.rmSync(tmp, {force: true});
          throw new Error(`ffmpeg clip failed for ${c.provider}:${c.id}: ${(r.stderr || '').trim().slice(0, 200)}`);
        }
        fs.renameSync(tmp, cachedClip);
        log.info(`    clipped ${c.provider}:${c.id} ${clip.start}s +${clip.len.toFixed(1)}s (${(fs.statSync(cachedClip).size / 1e6).toFixed(1)} MB)`);
      } else {
        const now = new Date();
        fs.utimesSync(cachedClip, now, now);
      }
      placeFile(cachedClip, path.join(runDir, dest));
      return;
    }
    if (c.kind === 'video') {
      // Very long uploads make huge files; drop to the next rendition if this one is too big.
      const size = Number((await fetch(f.url, {method: 'HEAD'}).catch(() => undefined))?.headers.get('content-length') ?? 0);
      const smaller = c.files.filter((x) => x.width * x.height < f.width * f.height && Math.min(x.width, x.height) >= 720).sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (size > MAX_VIDEO_BYTES && smaller) {
        log.info(`    ${c.provider}:${c.id} ${f.width}x${f.height} is ${(size / 1e6).toFixed(0)} MB — using ${smaller.width}x${smaller.height}`);
        f = smaller;
      }
    }
    const cached = cachedFilePath(`${c.provider}-${c.id}-${f.width}x${f.height}.${f.ext}`);
    if (fs.existsSync(cached)) {
      const now = new Date();
      fs.utimesSync(cached, now, now); // keep it out of pruning while in use
    } else {
      const bytes = await download(f.url, cached);
      log.info(`    downloaded ${c.provider}:${c.id} ${f.width}x${f.height} (${(bytes / 1e6).toFixed(1)} MB)`);
      if (c.kind === 'image' && Math.max(f.width, f.height) > 2600) shrinkImage(cached);
    }
    placeFile(cached, path.join(runDir, dest));
  };

  const manifest: AssetsManifest = {items: {}, missing: [], credits: []};

  for (const scene of todo) {
    const v = scene.visual;
    const query = (v.query ?? (v.prompt ? keywordsFromPrompt(v.prompt) : '')).trim();
    const prevItem = prev?.items[scene.id];
    const pick = v.pick && catalogue[v.pick] ? v.pick : undefined;
    if (prevItem && (pick ? `${prevItem.provider}-${prevItem.id}` === pick : relaxations(query).includes(prevItem.query)) && fs.existsSync(path.join(runDir, prevItem.file))) {
      manifest.items[scene.id] = prevItem;
      usedNow.add(`${prevItem.provider}:${prevItem.id}`);
      continue;
    }
    log.info(`  ${scene.id} [${v.type}] "${query || v.prompt}"`);
    const need = needSec.get(scene.id) ?? 6;
    let item: AssetItem | undefined;
    try {
      item = await resolveScene(scene, query, need);
    } catch (e) {
      // One bad download (rate limit, broken file) must not sink the whole stage.
      log.warn(`  ${scene.id}: ${redact((e as Error).message.split('\n')[0]).slice(0, 200)}`);
    }
    if (item) manifest.items[scene.id] = item;
    else {
      manifest.missing.push(scene.id);
      log.warn(`  ${scene.id}: nothing found for "${query}" — scene will use the animated backdrop`);
    }
  }

  async function cfImage(scene: Scene, prompt: string): Promise<AssetItem | undefined> {
    const base = `assets/${scene.id}`;
    try {
      const seed = [...scene.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0;
      await cfGenerate(prompt, seed, path.join(runDir, `${base}.jpg`));
      return {kind: 'image', file: `${base}.jpg`, provider: 'flux', id: scene.id, pageUrl: '', author: 'FLUX.1 schnell (Cloudflare Workers AI)', query: prompt.slice(0, 80), ai: true, credits: []};
    } catch (e) {
      log.warn(`    Cloudflare AI failed (${(e as Error).message})`);
      return undefined;
    }
  }

  async function resolveScene(scene: Scene, query: string, need: number): Promise<AssetItem | undefined> {
    const v = scene.visual;
    const base = `assets/${scene.id}`;

    if (v.type === 'ai_image' && useComfy && v.prompt) {
      try {
        const seed = [...scene.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0;
        await comfyGenerate(v.prompt, false, seed, path.join(runDir, `${base}.png`));
        let filePortrait: string | undefined;
        if (inShorts.has(scene.id)) {
          await comfyGenerate(v.prompt, true, seed, path.join(runDir, `${base}.portrait.png`));
          filePortrait = `${base}.portrait.png`;
        }
        return {kind: 'image', file: `${base}.png`, filePortrait, provider: 'flux', id: scene.id, pageUrl: '', author: 'FLUX.1 schnell', query, ai: true, credits: []};
      } catch (e) {
        log.warn(`    FLUX failed (${(e as Error).message}); falling back to stock`);
      }
    }
    // Cloudflare Workers AI (free tier) for ai_image scenes when there is no local GPU.
    if (v.type === 'ai_image' && !useComfy && useCf && v.prompt) {
      const ai = await cfImage(scene, v.prompt);
      if (ai) return ai;
    }
    const exact = v.pick ? catalogue[v.pick] : undefined;
    if (exact) {
      try {
        const f = pickFile(exact, 'landscape')!;
        await fetchTo(exact, f, `${base}.${f.ext}`);
        usedNow.add(`${exact.provider}:${exact.id}`);
        log.info(`    catalogue ${v.pick}: ${(exact.text ?? '').slice(0, 80)}`);
        return {kind: 'image', file: `${base}.${f.ext}`, width: f.width, height: f.height, provider: exact.provider, id: exact.id, pageUrl: exact.pageUrl, author: exact.author, query, credits: [creditLine(exact)]};
      } catch (e) {
        // A search could put someone else's face under this line: only do that when the file itself is gone.
        if (!(e instanceof HttpError && [404, 410].includes(e.status))) throw e;
        log.warn(`    ${v.pick} no longer exists; searching instead`);
      }
    }
    if (!query) return undefined;

    const kinds: MediaKind[] = v.type === 'stock_video' ? ['video', 'image'] : ['image'];
    for (const kind of kinds) {
      const best = await find(kind, query, 'landscape', need);
      if (!best) continue;
      const ext = best.f.ext;
      const clipLen = need + 1.5;
      await fetchTo(best.c, best.f, `${base}.${ext}`, kind === 'video' && best.startSec !== undefined ? {start: best.startSec, len: clipLen} : undefined);
      usedNow.add(`${best.c.provider}:${best.c.id}`);
      const item: AssetItem = {
        kind,
        file: `${base}.${ext}`,
        provider: best.c.provider,
        id: best.c.id,
        pageUrl: best.c.pageUrl,
        author: best.c.author,
        query: best.query,
        ...(kind === 'image' ? {width: best.f.width, height: best.f.height} : {}),
        credits: [creditLine(best.c)],
      };
      if (inShorts.has(scene.id)) {
        // Same subject, shot vertically, if the library has one; else Shorts center-crop the landscape file.
        const vert = await find(kind, best.query, 'portrait', need);
        if (vert && vert.f.height >= vert.f.width * 1.2) {
          await fetchTo(vert.c, vert.f, `${base}.portrait.${vert.f.ext}`, kind === 'video' && vert.startSec !== undefined ? {start: vert.startSec, len: clipLen} : undefined);
          usedNow.add(`${vert.c.provider}:${vert.c.id}`);
          item.filePortrait = `${base}.portrait.${vert.f.ext}`;
          item.credits.push(creditLine(vert.c));
        }
      }
      return item;
    }
    // Nothing usable in the archives: an AI illustration beats an empty backdrop (marked as AI for disclosure).
    if (useCf || useComfy) {
      log.info(`    ${scene.id}: no archive match — generating an illustration`);
      const prompt = v.prompt ?? fallbackPrompt(plan.contentType, query, scene.narration);
      if (useComfy) {
        try {
          const seed = [...scene.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0;
          await comfyGenerate(prompt, false, seed, path.join(runDir, `${base}.png`));
          return {kind: 'image', file: `${base}.png`, provider: 'flux', id: scene.id, pageUrl: '', author: 'FLUX.1 schnell', query, ai: true, credits: []};
        } catch (e) {
          log.warn(`    FLUX failed (${(e as Error).message})`);
        }
      }
      if (useCf) return cfImage(scene, prompt);
    }
    return undefined;
  }

  // Remove stale files of the scenes this stage manages (never touches hand-placed assets).
  const keep = new Set(Object.values(manifest.items).flatMap((i) => [i.file, i.filePortrait].filter(Boolean).map((f) => path.basename(f!))));
  const managed = new Set(todo.map((sc) => sc.id));
  const assetsDir = path.join(runDir, 'assets');
  if (fs.existsSync(assetsDir)) {
    for (const f of fs.readdirSync(assetsDir)) {
      const id = f.split('.')[0];
      if (managed.has(id) && !keep.has(f)) fs.rmSync(path.join(assetsDir, f), {force: true});
    }
  }

  // Credits for the description (Pexels asks for a link back + photographer credit).
  const providersUsed = new Set(Object.values(manifest.items).map((i) => i.provider));
  manifest.credits = [
    ...(providersUsed.has('nasa') ? ['Images and video courtesy of NASA (https://images.nasa.gov). NASA does not endorse this video.'] : []),
    ...(providersUsed.has('commons') ? ['Some images from Wikimedia Commons, used under the licenses noted below.'] : []),
    ...(providersUsed.has('pexels') ? ['Photos and videos provided by Pexels (https://www.pexels.com)'] : []),
    ...(providersUsed.has('pixabay') ? ['Media from Pixabay (https://pixabay.com)'] : []),
    ...(providersUsed.has('met') ? ['Public-domain artworks from The Metropolitan Museum of Art Open Access (https://www.metmuseum.org).'] : []),
    ...(providersUsed.has('openverse') ? ['Openly licensed images found via Openverse (https://openverse.org), licenses noted below.'] : []),
    ...new Set(Object.values(manifest.items).flatMap((i) => i.credits ?? [])),
  ];
  fs.mkdirSync(path.join(runDir, 'assets'), {recursive: true});
  writeJsonAtomic(assetsManifestPath(runDir), manifest);

  for (const it of Object.values(manifest.items)) if (it.provider !== 'flux') usage[`${it.provider}:${it.id}`] = today;
  fs.mkdirSync(path.dirname(USAGE_FILE), {recursive: true});
  writeJsonAtomic(USAGE_FILE, usage);
  const pruned = pruneCache();

  const n = Object.keys(manifest.items).length;
  const portraits = Object.values(manifest.items).filter((i) => i.filePortrait).length;
  log.info(`assets: ${n}/${todo.length} resolved (${portraits} with 9:16 versions), ${manifest.missing.length} missing${pruned ? `, pruned ${pruned} old cache files` : ''}`);
  if (manifest.missing.length && args.strict) throw new Error(`missing assets for: ${manifest.missing.join(', ')}`);
}

function creditLine(c: Candidate): string {
  const what = c.kind === 'video' ? 'Video' : 'Photo';
  const site = {nasa: 'NASA', commons: 'Wikimedia Commons', pexels: 'Pexels', pixabay: 'Pixabay', met: 'The Met Open Access', openverse: 'Openverse'}[c.provider];
  return `${what}: ${c.author || 'unknown'} via ${site} - ${c.pageUrl}`;
}

/** Where to start a clip: past any intro, early enough that the scene fits before the end. */
function startFor(c: Candidate, needSec: number): number | undefined {
  const dur = c.duration ?? 0;
  const skip = c.skipIntroSec ?? 0;
  if (!dur || dur <= needSec + 1) return undefined;
  const room = dur - needSec - 1;
  const start = Math.min(room, skip + Math.max(0, room - skip) * 0.25);
  return start > 0 ? Math.round(start * 10) / 10 : undefined;
}

/** Downscale a large still in place to <=2560 px long edge (keeps renders light). */
function shrinkImage(file: string) {
  const tmp = `${file}.tmp${path.extname(file)}`;
  const vf = "scale='if(gt(iw,ih),2560,-2)':'if(gt(iw,ih),-2,2560)'";
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-vf', vf, '-q:v', '3', tmp]);
  if (r.status === 0) fs.renameSync(tmp, file);
  else fs.rmSync(tmp, {force: true});
}

main().catch((e) => {
  console.error(`assets failed: ${(e as Error).message}`);
  process.exit(1);
});
