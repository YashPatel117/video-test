/**
 * Stage 8 — upload. Results in runs/<date>/upload.json; re-runs skip what is already done.
 *
 *   npm run stage:upload -- --run C/ID    YouTube: long video (+ thumbnail) and every short, all PRIVATE.
 *                                        Instagram: nothing yet — Reels cannot be private, so they wait for approval.
 *   npm run publish -- --run C/ID         (= --approve) after a human review: Instagram Reels are published, and
 *                                        YouTube videos are switched to --yt-privacy (default public).
 *
 * Options: --only youtube|instagram   --dry-run (print metadata, no network)   --force (upload again)
 *          --yt-privacy public|unlisted|private (with --approve)
 * A platform without credentials is skipped with a hint (see docs/UPLOADS.md).
 */
import fs from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './lib/fsx';
import {ROOT, createLogger, parseArgs, resolveRun} from './lib/cli';
import {instagramConfigured, maybeRefreshToken, publishReel, publishingQuota, r2KeyFor} from './lib/instagram';
import {longVideoResource, reelCaption, reelUsesAi, shortVideoResource} from './lib/metadata';
import {assetsManifestPath, loadForRender, readJson, type AssetsManifest} from './lib/run';
import {channel, listRuns, runDirOf} from './lib/runs';
import {comment} from './lib/comments';
import {canComment, setPrivacy, setThumbnail, uploadVideo, useYoutubeChannel, youtubeConfigured} from './lib/youtube';

type YtItem = {videoId: string; url: string; privacy: string; thumbnail?: 'set' | 'failed'; uploadedAt: string; privacyChangedAt?: string; linkComment?: string};
type IgItem = {mediaId: string; permalink?: string; containerId: string; publishedAt: string};
type UploadManifest = {youtube: Record<string, YtItem>; instagram: Record<string, IgItem>};

async function main() {
  const args = parseArgs();
  // `npm run publish` with no run: use the one run whose YouTube videos are still private (else list the choices).
  if (args.approve && !args.run && !args.plan && !args.date) {
    const waiting = listRuns().filter((r) => {
      const up = readJson<UploadManifest>(path.join(runDirOf(r.channel, r.id), 'upload.json'));
      return Object.values(up?.youtube ?? {}).some((v) => v.privacy !== 'public');
    });
    if (waiting.length !== 1) {
      throw new Error(
        waiting.length
          ? `Several runs have private videos — pick one:\n${waiting.map((r) => `  npm run publish -- --run ${r.channel}/${r.id}`).join('\n')}`
          : 'No run has private videos waiting. Upload first: npm run stage:upload -- --run <channel>/<run-id>',
      );
    }
    args.run = `${waiting[0].channel}/${waiting[0].id}`;
    console.log(`publish: the only run with private videos is ${args.run}`);
  }
  const {date, runDir, meta, key} = resolveRun(args);
  useYoutubeChannel(channel(meta.channel).youtube);
  const log = createLogger(path.join(runDir, 'log.txt'));
  const planPath = path.join(runDir, 'plan.json');
  const outDir = path.join(runDir, 'out');
  const manifestFile = path.join(runDir, 'upload.json');
  const approve = Boolean(args.approve);
  const dry = Boolean(args['dry-run']);
  const only = typeof args.only === 'string' ? args.only : undefined;
  const ytPrivacy = (typeof args['yt-privacy'] === 'string' ? args['yt-privacy'] : 'public') as 'public' | 'unlisted' | 'private';

  const {plan} = loadForRender(planPath, (m) => log.warn(m));
  const assets = readJson<AssetsManifest>(assetsManifestPath(runDir));
  const m: UploadManifest = (!args.force && readJson<UploadManifest>(manifestFile)) || {youtube: {}, instagram: {}};
  const save = () => !dry && writeJsonAtomic(manifestFile, m);

  const files = {
    long: path.join(outDir, 'long.mp4'),
    thumb: path.join(outDir, 'thumbnail.jpg'),
    short: (id: string) => path.join(outDir, `short-${id}.mp4`),
  };
  // Files are only needed for what still has to be uploaded (publishing uploaded videos needs just their ids).
  const igWillPublish = approve && only !== 'youtube' && instagramConfigured().ok;
  const needed = [
    ...(m.youtube.long ? [] : [files.long]),
    ...plan.shorts.filter((s) => !m.youtube[s.id] || (igWillPublish && !m.instagram[s.id])).map((s) => files.short(s.id)),
  ];
  const missing = needed.filter((f) => !fs.existsSync(f));
  if (missing.length) throw new Error(`Missing rendered files (run stage:render first):\n${missing.map((f) => `  - ${path.relative(ROOT, f)}`).join('\n')}`);

  log.info(`upload: ${date}${approve ? ' — APPROVED: publishing' : ''}${dry ? ' (dry run)' : ''}`);
  let failures = 0;

  // ---------------- YouTube ----------------
  if (!only || only === 'youtube') {
    if (!youtubeConfigured() && !dry) {
      log.warn('youtube: skipped — set YT_CLIENT_ID / YT_CLIENT_SECRET in .env, then run `npm run auth:youtube` (docs/UPLOADS.md)');
    } else {
      const jobs = [
        {key: 'long', file: files.long, res: () => longVideoResource(plan, assets)},
        ...plan.shorts.map((s) => ({key: s.id, file: files.short(s.id), res: () => shortVideoResource(plan, s.id, m.youtube.long?.videoId, assets)})),
      ];
      for (const j of jobs) {
        const done = m.youtube[j.key];
        try {
          if (!done) {
            const res = j.res();
            if (dry) {
              log.info(`youtube: [dry] ${j.key} ← ${path.relative(ROOT, j.file)}\n${JSON.stringify(res, null, 2)}`);
              continue;
            }
            log.info(`youtube: uploading ${j.key} (${(fs.statSync(j.file).size / 1e6).toFixed(0)} MB, private)`);
            const videoId = await uploadVideo(j.file, res, (pct) => process.stdout.write(`  ${j.key}: ${pct}%\n`));
            m.youtube[j.key] = {videoId, url: j.key === 'long' ? `https://youtu.be/${videoId}` : `https://youtube.com/shorts/${videoId}`, privacy: 'private', uploadedAt: new Date().toISOString()};
            save();
            log.info(`youtube: ${j.key} uploaded → ${m.youtube[j.key].url}`);
          }
          const item = m.youtube[j.key];
          if (j.key === 'long' && item && item.thumbnail !== 'set' && fs.existsSync(files.thumb) && !dry) {
            try {
              await setThumbnail(item.videoId, files.thumb);
              item.thumbnail = 'set';
              log.info('youtube: thumbnail set');
            } catch (e) {
              item.thumbnail = 'failed';
              log.warn(`youtube: thumbnail failed (${(e as Error).message}). Custom thumbnails need a verified channel (youtube.com/verify).`);
            }
            save();
          }
          if (approve && item && item.privacy !== ytPrivacy && !dry) {
            try {
              await setPrivacy(item.videoId, ytPrivacy);
              item.privacy = ytPrivacy;
              item.privacyChangedAt = new Date().toISOString();
              save();
              log.info(`youtube: ${j.key} is now ${ytPrivacy}`);
            } catch (e) {
              log.warn(
                `youtube: could not make ${j.key} ${ytPrivacy} (${(e as Error).message}). Uploads from an unaudited API project stay ` +
                  'locked private — apply for the YouTube API audit (docs/UPLOADS.md).',
              );
            }
          }
          // Shorts → long video: a channel comment with the link (the Studio "related video" field has no API).
          const longId = m.youtube.long?.videoId;
          if (approve && !dry && item && j.key !== 'long' && longId && item.privacy === 'public' && !item.linkComment) {
            try {
              if (await canComment()) {
                const text = meta.lang === 'hi' ? `🎬 पूरी कहानी यहाँ देखें 👉 https://youtu.be/${longId}` : `🎬 Watch the full story 👉 https://youtu.be/${longId}`;
                item.linkComment = await comment(item.videoId, text);
                save();
                log.info(`youtube: ${j.key} — posted "full video" comment (pin it in Studio if you like)`);
              } else log.warn('youtube: no comment permission yet — reconnect YouTube in the dashboard to auto-link Shorts to the long video');
            } catch (e) {
              log.warn(`youtube: could not post the full-video comment on ${j.key}: ${(e as Error).message}`);
            }
          }
        } catch (e) {
          failures++;
          log.error(`youtube: ${j.key} failed: ${(e as Error).message}`);
          if (/token refresh failed/.test((e as Error).message)) break; // credentials problem: the rest would fail too
        }
      }
    }
  }

  // ---------------- Instagram ----------------
  if (!only || only === 'instagram') {
    const cfg = instagramConfigured();
    if (!approve && !dry) {
      log.info(`instagram: ${plan.shorts.length} reel(s) waiting for approval (Reels cannot be private) → npm run publish -- --run ${key}`);
    } else if (!cfg.ok && !dry) {
      log.warn(`instagram: skipped — ${cfg.why} (docs/UPLOADS.md)`);
    } else {
      if (!dry) {
        await maybeRefreshToken(log.info);
        const q = await publishingQuota();
        if (q) log.info(`instagram: publishing quota ${q.used}/${q.total} used in the last 24 h`);
      }
      for (const sh of plan.shorts) {
        if (m.instagram[sh.id]) continue;
        const caption = reelCaption(plan, sh.id, assets);
        if (dry) {
          log.info(`instagram: [dry] ${sh.id} ← ${path.relative(ROOT, files.short(sh.id))}\n${caption}\n`);
          continue;
        }
        try {
          log.info(`instagram: publishing ${sh.id}`);
          const r = await publishReel(files.short(sh.id), {caption, aiGenerated: reelUsesAi(assets), r2Key: r2KeyFor(date, files.short(sh.id))}, (s) =>
            log.info(`  ${sh.id}: ${s}`),
          );
          m.instagram[sh.id] = {...r, publishedAt: new Date().toISOString()};
          save();
          log.info(`instagram: ${sh.id} published → ${r.permalink ?? r.mediaId}`);
        } catch (e) {
          failures++;
          log.error(`instagram: ${sh.id} failed: ${(e as Error).message}`);
          if (/API \d+ 190:/.test((e as Error).message)) break; // invalid token: the rest would fail too
        }
      }
    }
  }

  save();
  if (failures) throw new Error(`${failures} upload(s) failed — rerun the same command to retry only those`);
  log.info(`upload: done → ${path.relative(ROOT, manifestFile)}`);
}

main().catch((e) => {
  console.error(`upload failed: ${(e as Error).message}`);
  process.exit(1);
});
