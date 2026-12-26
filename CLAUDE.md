# Auto Video Channel — Project Context

## What we are building
A fully automated, **free** daily video pipeline that:
1. Picks a trending / interesting topic for the channel niche.
2. Writes a script + a structured **scene plan (JSON)**.
3. Generates voiceover, captions and visuals.
4. Renders **1 long video (16:9, 6–10 min)** + **3–4 Shorts/Reels (9:16, 30–60s)**.
5. Uploads to **YouTube** (long + Shorts) and **Instagram** (Reels).
6. Runs daily on this Windows PC via Task Scheduler.
7. A **local dashboard** to monitor runs live, review/approve videos before publishing, and track views (ROADMAP Phase 7).
8. A **learning loop**: analytics feed back into topics, hooks and formats (ROADMAP Phase 8).

Quality bar: must look like real, polished faceless-channel content (3D scenes, real footage,
cinematic AI images with motion, animated captions). NOT stickman / basic slideshow.

## Hard constraints
- **₹0 per video.** Only free tools, free tiers, local open-source models. No paid AI video APIs.
- Runs on **Windows** (this PC). Use cross-platform Node/Python; paths via `path.join`, no bash-only scripts
  (use PowerShell `.ps1` or Node scripts for orchestration).
- Secrets only in `.env` (gitignored). Never commit tokens.
- Before using any external API/library, **check its current docs** (APIs and licenses change). Don't guess.

## Tech stack (decided)
| Stage | Tool |
|---|---|
| Language | TypeScript (Node 20+), Python 3.10+ only where needed (TTS, Whisper) |
| Script + scene plan | Claude Code headless (`claude -p`) using the `scene-planner` skill |
| Video engine / compositor | **Remotion** (React → MP4) |
| 3D scenes | **Three.js** via `@remotion/three` (+ free GLTF models: Poly Pizza / Sketchfab CC) |
| Real footage / photos | **NASA Image & Video Library** + **Wikimedia Commons** (no keys; Pexels/Pixabay optional if keys exist — new Pexels keys are no longer issued) |
| AI images | **FLUX.1 schnell** local (ComfyUI API) — optional, fallback to stock |
| Image motion | Ken Burns / parallax / zoom done in Remotion |
| Voice | **Supertonic 3** (local, CPU, Hindi + English) via sherpa-onnx. The only engine |
| Captions / word timing | **whisper.cpp** or **faster-whisper** (local) → word-level timestamps |
| Music | YouTube Audio Library / Pixabay Music (copyright-safe), stored in `assets/music` |
| Hosting for Instagram | **Cloudflare R2** free tier (IG needs a public `video_url`) |
| Upload | YouTube Data API v3 (`videos.insert`, OAuth) + Instagram Graph API (Reels container → publish) |
| Scheduler | Windows Task Scheduler → `npm run daily` |

## Architecture (pipeline stages)
Each stage is an independent, re-runnable step that reads/writes files under `runs/<YYYY-MM-DD>/`.
If a stage fails, rerun only that stage.

```
1. topic      -> runs/<date>/topic.json          (trending sources + niche filter + dedupe vs history)
2. plan       -> runs/<date>/plan.json           (scene plan, see docs/SCENE_SCHEMA.md)
3. voice      -> runs/<date>/audio/*.wav          (Supertonic 3, one file per line)
4. captions   -> runs/<date>/captions.json        (word timestamps from Whisper)
5. assets     -> runs/<date>/assets/*             (NASA/Commons clips + photos, optional FLUX; assets.json with credits)
6. render     -> runs/<date>/out/long.mp4, out/short-*.mp4   (Remotion)
7. qa         -> runs/<date>/qa.json              (duration, resolution, audio levels, black frames)
8. upload     -> runs/<date>/upload.json          (YouTube + IG ids/urls)
```

## Folder structure (target)
```
/CLAUDE.md                 this file
/docs/                     SETUP (Windows + macOS), WINDOWS (handoff), ROADMAP, SCENE_SCHEMA, UPLOADS, CONTENT_RULES
/.claude/skills/scene-planner/SKILL.md
/remotion/                 Remotion project (compositions: LongVideo, Short)
  src/scenes/              StockScene, ImageMotionScene, ThreeScene, TextScene, StatScene...
  src/components/          Captions (word-highlight), Transitions, ProgressBar, Watermark
/pipeline/                 TS stage scripts: topic.ts plan.ts voice.ts captions.ts assets.ts render.ts qa.ts upload.ts daily.ts
/py/                       tts_supertonic.py, transcribe.py (+ requirements.txt)
/assets/                   music/, fonts/, models/ (gltf), sfx/
/dashboard/                 local monitoring UI + API (ROADMAP Phase 7)
/runs/<date>/              per-day outputs (gitignored)
/data/history.json         past topics/titles to avoid repeats
/.env.example
```

## Conventions
- Every stage: `npm run stage:<name> -- --run <channel>/<run-id>`; `npm run daily` runs all in order (see top of status).
- Validate `plan.json` with **zod** before rendering.
- Remotion compositions take the plan as `inputProps`; durations are computed from audio length, not hardcoded.
- Shorts are built from the **same plan** (`plan.shorts[]` references scene ids) — re-layout to 9:16, bigger captions, hook in first 2s.
- Logging: one log file per run in `runs/<date>/log.txt`.
- Keep it simple and working first; add polish after the end-to-end path renders.

## Content rules (important for monetization)
See `docs/CONTENT_RULES.md`. Avoid "inauthentic / mass-produced" patterns: vary formats, hooks,
visuals and structure; every video must give real value. Uploads go **private first**; human approves.

## Current status
**Production runs on the Windows PC since 2026-11-15** (`C:\Projects\video-test`; first real run: news · hi · Parler,
uploaded). Windows note: PyPI over IPv6 stalls on this network (the venv has `zz_prefer_ipv4.pth`).

**Voice = Supertonic 3 only (2026-12-26).** Chirp, Kokoro and Indic Parler were removed at the owner's request; notes below
that mention them are history. `lib/supertonic.ts` (speaker, model download with a pinned sha256 → `assets/models/supertonic-3`,
gitignored) + `py/tts_supertonic.py` (sherpa-onnx, CPU, 44.1 kHz, 8 steps, sentence by sentence with pauses, `<wav>.json` per
finished line). One narrator for every video: speaker 0 at speed 1.0 (the sound the owner picked), `SUPERTONIC_SPEAKER` 0-9
overrides, `npm run voice:samples` to compare. No engine fallback: a failed voice stage is retried once. Output varies a
little per generation, so narration self-repair can re-speak lines. Old plans (`engine: kokoro`) still load. Model licence is
OpenRAIL-M: published videos must say the voice is machine generated → `AI_VOICE` in `lib/metadata.ts`, never remove it.

**Fewer, leaner agents + society videos (2026-12-26).**
- `lib/claude.ts` runs every `claude -p` without Claude Code's own prompt, CLAUDE.md, skills, settings and MCP servers
  (`LEAN`): ~0.5k tokens of overhead per turn instead of ~19k (24k with web tools). So prompts must be self-contained.
- The topic stage makes no Claude call; `research` chooses among topic.json's candidates and researches the choice in one call.
- The planner has no web tools when research.json exists, reads ONE rulebook (`.claude/skills/scene-planner/SKILL.md`, which
  replaces SCENE_SCHEMA / CONTENT_RULES / the sample plan in the prompt: keep it in step with `schema.ts`), and corrections
  come back as a small patch (`lib/plan-patch.ts`), not a second full plan. Logs show tokens read / written per call.
- Image catalogue (`lib/catalogue.ts` → `<run>/images.json`): research's imageIdeas are searched on Commons / The Met first; the
  planner picks exact photos by id (`visual.pick`, `query` = backup). Not for space.
- Hindi scripts are planned in Hindi, not translated (owner's feedback 2026-12-26): research gives bare facts + `hindiTerms` (no
  storyBeats), the planner never sees the English summary / angle, writes a Hindi `outline` first, follows `docs/styles/hindi.md`
  (itself in Hindi), and `lib/hindi.ts` sends translated-sounding lines back in the correction round.
- Content type `society` (ideas behind pop culture; `docs/styles/society.md`). News + society accept freely licensed photos of public
  figures and small press photos (≥ 560 px); images under 800 px, or tall ones in 16:9, are drawn as a framed print.

**Continuous runs (2026-12-26).** `npm run queue` (`pipeline/queue.ts`, list + decisions in `lib/queue.ts`, state in
`runs/.queue.json`) or the dashboard's Queue tab: add videos or a repeating mix, start, stop. It only starts `daily` runs (≤ 3 at once).
- Sharing the machine is done inside `daily`, stage by stage (`lib/lanes.ts`), so manual runs may overlap too: `web` ×2, `images` ×1
  (Wikimedia limits), `heavy` ×1 (voice → qa of one video run through), `learn` ×1, `pick-<type>` ×1 (auto topic + research, so two
  runs cannot choose the same story). Oldest run first. A run waiting out a Claude limit gives its place back.
- Locks are files naming a pid (`runs/.lanes`, `runs/.locks/<run>`); dead pids are free. Shared JSON is changed under `exclusively()`.
- **Variety (owner's rule, 2026-12-26):** every video belongs to one of its type's `areas` (`niches.ts`); an area rests for the next 2-5
  videos (`lib/variety.ts`), its feeds are skipped, and research must choose from the open areas and never reuse a recent show, person
  or idea. Society has one news search per area. The planner's side is "Be versatile" in the scene-planner skill.
- Topics of unfinished / failed runs of the last 14 days count as taken (`unfinishedRuns` in `lib/history.ts`).
- Limits: 2 new videos a day, pause at 4 waiting for approval or < 5 GB disk, stop after 2 failures in a row.
- `daily` and the queue keep a Mac awake (`lib/awake.ts`, caffeinate): on battery it idle-slept and froze every stage (gaps in all logs at
  once = sleep; check `pmset -g log`). A closed lid still sleeps; Windows relies on its power setting (docs/WINDOWS.md).
- YouTube allows 100 `videos.insert` a day by default (own bucket, docs checked 2026-12-26); a run uses 4.

**Self-defence layer (2026-11-15) — how runs survive without a human.**
- `npm run doctor [-- --fix | --quick | --no-claude]` (`pipeline/lib/doctor.ts`): tools, disk, venvs, package imports,
  voice test, model cache, Claude + YouTube login; prints the fix command per problem; `--fix` downloads missing models.
  `daily` runs the quick checks first (preflight) and stops in seconds if the PC is not ready.
- `daily` (`runStageResilient`, rules in `pipeline/lib/recovery.ts`, tested): stage output tail is classified —
  connection errors → retry after 30 s / 180 s; Claude usage limit → sleep until the reset time in the message
  (+2 min, ≤ 3 waits), then continue; a failed
  voice stage is retried once. Everything else fails as before.
- Narration self-repair: after captions, lines under the floor (`CAPTION_FLOOR` hi 0.30 / en 0.50, env
  `QA_CAPTION_FLOOR_HI|EN`) are deleted and re-spoken (max 2 rounds). Lines
  still under the floor become QA warning `narration`, which **blocks auto-publish** (upload stays private).
- `tts_supertonic.py`: one-word sentences are joined to a neighbour, empty/silent generations retried 3×, every finished
  WAV gets `<wav>.json` (hash|tuning) so a crash keeps the finished lines.
- Run settings `skipUpload` / `autoPublish` live in run.json (resume keeps them; `--no-skip-upload`,
  `--no-auto-publish` clear them).
- Python jobs run with `HF_HUB_OFFLINE=1` (models from the local cache; one automatic online retry if a file is
  missing). State files are written atomically (`lib/fsx.ts`); JSON readers accept a BOM.
- Python versions are pinned: `py/constraints.txt` (pip `-c`).
- Render: `colorSpace: 'bt709'` (without it the MP4s are full-range yuvj420p and QA rejects them).
- `npm test` (node:test via tsx, `tests/`): recovery rules, atomic writes, JSON extraction, timeline, voice.
- Dashboard on the phone: `DASHBOARD_LAN=1` + key link (docs/WINDOWS.md §10).

**Channels, content types, languages (2026-11-15) — read this first.**
- Runs are no longer one-per-date. A run = channel + content type + language:
  `runs/<channel>/<YYYY-MM-DD>-<type>-<lang>[-N]/` with `run.json` (`lib/runs.ts`). Run key: `main/2026-11-15-history-hi`.
  Every stage takes `--run <key>` (or `--plan`; `--date D` still resolves when that day has exactly one run).
  Channels: `data/channels.json` (only `main` for now; `youtube` = credentials prefix, e.g. YT → YT_CLIENT_ID…).
- Content types `space | history | news | society`, languages `en | hi`. No schedule — the owner starts runs manually:
  `npm run daily -- --type history --lang hi [--topic "scenario"] [--skip-upload]` or dashboard "New video".
- Topic: auto (per-type sources + pick rules in `pipeline/niches.ts`: space = NASA/ScienceDaily/Reddit/Trends;
  history = Wikipedia "On this day" REST + Reddit + Trends; news = Google News RSS en-IN / hi-IN / world + Trends
  (down-weighted) + Reddit) or manual (`run.json.topicInput`).
- New stage **research** (`pipeline/research.ts`, after topic): `claude -p` (RESEARCH_MODEL, default sonnet,
  WebSearch/WebFetch) → `research.json` (summary, storyBeats, keyFacts with source URLs, timeline, numbers, quotes,
  disputed, imageIdeas, sources; zod + one fix retry). The planner writes only from it.
- Narration: `docs/styles/narration.md` (writing for TTS: rhythm, pauses, cliffhangers) + `docs/styles/<type>.md` +
  `docs/styles/hindi.md` go into the planner prompt. Scenes have `pace` (slow 0.9× / normal / fast 1.08×; `PACE_SPEED`
  in schema; part of the voice hash only when not normal). `py/tts_supertonic.py` synthesizes sentence by sentence with
  pauses (. । 0.32 s, ? ! 0.4 s, … 0.55 s). Plans need ≥ 3 paced scenes.
- Hindi: Narration must be all Devanagari (planner check). Captions: faster-whisper multilingual `small`
  (WHISPER_MODEL_HI), alignment on a Devanagari consonant skeleton (marks/nukta/vowel signs dropped), digits as
  single tokens; caption warn threshold 45 % for hi (85 % en). Font fallback Hind (Devanagari) in `lib/fonts.ts`.
- Images: providers per type (assets.ts): space NASA+Commons; history Commons (maps/portraits allowed via
  `providerContext`) + **The Met Open Access** (v1.1 search — v1 retired 2026-10-01) + **Openverse** (was HTTP 504 on
  2026-11-15, skipped on failure); news Commons + Openverse. AI fallback: local ComfyUI, else **Cloudflare Workers AI
  FLUX schnell** (free 10k neurons/day ≈ 170 images; CF_ACCOUNT_ID + CF_API_TOKEN) for ai_image scenes AND for stock
  scenes with no archive match (illustration style; news never photorealistic; marked ai → synthetic-media flag).
- YouTube category per type (28 / 27 Education / 25 News). learn + insights segment by content type and language.
- Dashboard API keyed by run (`/api/run/:ch/:id`, `/api/events?run=`, `/media/:ch/:id/…`, action "new" creates the run server-side
  and returns its key).

**Moving production to the Windows PC (2026-11-14): read `docs/WINDOWS.md` first** — setup, verification order,
and the Windows code paths that have never run yet (scheduler, toast, claude.cmd spawn, taskkill).

**Phase 8 (learning loop) — done, awaiting review (2026-11-14). All 8 phases built.** Instagram skipped for now
(no Business/Creator account). No schedule (removed 2026-11-15 — runs are started manually). Branch `phases-4-6` (main = Phases 1-3).

Phase 8 — learning loop:
- `stage:learn` (`pipeline/learn.ts`, 10th stage of `daily`, after upload; analytics errors only warn): joins every
  uploaded video (runs/*/upload.json) with how it was made (format, hook, palette, voice, music, caption style,
  topic source, length from the timeline) and pulls `lib/analytics.ts`: Data API statistics (real-time) + Analytics
  API v2 `dimensions=video` (watch time, avg view %, shares, subs; data lags ~2-3 days — rows are empty for new
  videos) + retention (`elapsedVideoTimeRatio`, one video per call, only ≥ 20 views, ≤ 40 calls) → `data/analytics.json`.
- Weekly (insights.md older than `--days` 7, or `npm run insights`): aggregates per variable (separately for long /
  Shorts; median views, avg view %, retention at 25 %) → `claude -p` (INSIGHTS_MODEL, default sonnet) writes
  `data/insights.md` (What works / avoid / Next experiment / Confidence; claims need n ≥ 3 and big differences).
  Fewer than `--min-videos` (3) videos older than 2 days → a deterministic "exploring" brief instead.
- Consumers: `plan.ts` prompt (apply backed insights, run the experiment, fill plan `experiment` — new schema field,
  saved in history) and `topic.ts` pick prompt. Dashboard: ANALYST robot (step 10, room at grid 3,1) with a
  feedback pipe to the Scout; panel shows insights + per-video views / % viewed / retention; History tab shows insights.
- OAuth scopes already include `yt-analytics.readonly` (YouTube Analytics API must be enabled in the Cloud project — it is).

Phase 7 (dashboard) — "The Content Factory" (`npm run dashboard` → http://localhost:4000, `dashboard:dev` rebuilds on change):
- `dashboard/server.ts`: plain node http on 127.0.0.1, esbuild bundles `dashboard/src` in memory (no Vite). SSE
  `/api/events?date=` pushes the aggregated run state on every file change in `runs/<date>/` (fs.watch recursive)
  + 3 s heartbeat. `/media/<date>/…` serves run files with Range. Actions (`POST /api/action`: run / resume /
  stage / stop / publish) spawn the same scripts detached (`daily --from|--only`, `upload --approve`), output in
  `runs/<date>/daily.out`. YouTube views via `videos.list statistics` (cached 10 min). Credentials shown yes/no only.
- State files: `daily` writes `runs/<date>/status.json` (`lib/status.ts`; per-stage state/timings), render writes
  `render-progress.json` (frames rendered/encoded per job, mastering). Runs without status.json are inferred from
  their output files; a "running" stage whose process is gone shows failed/interrupted.
- UI (`dashboard/src`), redesigned 2026-12-26 at the owner's request: minimal, black and white, dark + light (follows the device until
  chosen; red only for problems; no emoji, no small capitals, no extra colours). Three pages: `Now.tsx` (one video: `Preview.tsx` = the
  frame being rendered via `@remotion/player`, else the MP4, else the draft; `Steps.tsx` = the stages, click for details / redo),
  `Queue.tsx`, `Library.tsx`; `NewVideo.tsx` is the form. The robot factory is gone (in git before this date). Effects need braces: newer
  Chrome returns a promise from `scrollTo`, which React takes for a clean-up function and crashes.
- Stop = SIGTERM to daily, which kills its stage's whole process tree (`lib/proc.ts` — Remotion's Chrome runs in its
  own process group) and marks the stage "stopped by user"; the server tree-kills leftovers after 6 s.
- render/preview now delete Remotion's ~230 MB temp bundle (it was leaking one per render into the OS temp dir).
- Memory: a render + dashboard Player + extra Chrome pushed this 8-GB-class Mac to ~5 GB swap; disk free is only a
  few GB, so keep an eye on it (swap lives on the same disk).

Phase 6:
- `daily` order: topic → plan → assets → voice → captions → music → render → **qa** → upload. A lock
  per run stops two processes working on the same one (overlap: `lib/lanes.ts`); history is recorded right after render; on failure / success a
  notification (`lib/notify.ts`: macOS osascript, Windows PowerShell toast, Linux notify-send, plus `NOTIFY_URL`
  ntfy.sh or Discord webhook); housekeeping `lib/retention.ts` strips media from runs older than `KEEP_RUNS_DAYS`
  (14) and prunes `cache/` (21 days).
- `stage:qa` (`pipeline/qa.ts` + `lib/media.ts`): ffprobe streams/resolution/fps/duration + one ffmpeg pass
  (blackdetect ≥ 1 s, silencedetect > 2 s at -45 dB, ebur128 loudness + true peak), thumbnail ≤ 2 MB, captions
  match, missing assets → `qa.json`. Errors stop the run before upload. ~18 s for a full run.
- `stage:render` masters audio: two-pass `loudnorm` to -14 LUFS / -1.5 dBTP, video stream copied (~4 s/short).
  Renders before 2026-11-14 are -16.8 LUFS with peaks near 0 dBFS (QA warns).
- `npm run schedule -- install --time HH:MM [--args "..."] | status | remove` (`pipeline/tools/schedule.ts`):
  macOS launchd agent `com.autovideochannel.daily` (missed runs start after wake; tested install/remove), Windows
  Task Scheduler via Register-ScheduledTask -StartWhenAvailable (written, untested — no Windows here). Job PATH =
  node + ffmpeg + claude dirs found at install. **claude needs USER/LOGNAME in the env to find its login**
  (otherwise "Not logged in") — the plist sets them. Log: `runs/scheduler.log`.

YouTube upload verified live (2026-11-14): 2026-11-13 run uploaded private (long + thumbnail + 3 shorts) to channel
"Yash Patel", then `npm run publish` made all 4 public (read back: public + processed). This project is NOT
private-locked. `npm run check:youtube` checks credentials.

Phase 5:
- `stage:upload` (`pipeline/upload.ts`): YouTube long + thumbnail + shorts, **private**; Instagram waits.
  `npm run publish -- --date D` (= `--approve`): publishes IG Reels + sets YouTube to `--yt-privacy` (public).
  `--dry-run` prints all metadata; `--only youtube|instagram`; results/idempotency in `runs/<date>/upload.json`.
  `daily` runs it unless `--skip-upload`; platforms without credentials are skipped (exit 0).
- `lib/youtube.ts`: plain fetch, OAuth refresh, resumable `videos.insert` (resumes via `Content-Range: bytes */N`
  → 308 Range), `thumbnails.set`, `setPrivacy` (reads status, sends writable fields only). Scopes: `youtube` +
  `yt-analytics.readonly` (Phase 7/8). `npm run auth:youtube` = loopback OAuth + PKCE, writes `YT_REFRESH_TOKEN`
  to `.env` via `lib/envfile.ts` (never printed). Unaudited projects → uploads locked private (needs API audit).
- `lib/instagram.ts`: `IG_GRAPH_HOST=graph.facebook.com` (default; Facebook Login for Business) uploads the file
  directly (`upload_type=resumable` → rupload.facebook.com, no R2). `graph.instagram.com` (Instagram Login) →
  `lib/r2.ts` puts the MP4 in R2 and passes a 1-h presigned URL, deleted after publish; IG token auto-refreshed.
  Polls `status_code` every 20 s (≤ 10 min), `media_publish`, then reads `permalink`.
- `lib/metadata.ts`: YouTube description = planner text + chapters from real timings (scene `chapter` field, new in
  the schema; plans without it get none) + AI note + credits (trimmed to 5,000 bytes, `<>` removed), tags ≤ 500
  chars, category 28, `containsSyntheticMedia` if any AI asset. Shorts: `#Shorts`, link to the long video.
  Reels caption ≤ 2,200 chars / 30 hashtags.
- `stage:render` now also writes `out/thumbnail.jpg` (Remotion `Thumbnail` still, 1280x720, background = ffmpeg
  still of the first hook/intro asset; `--only thumbnail`).

Phase 4 (needs the `claude` CLI logged in; no other keys):
- `npm run daily -- [--date D] --skip-upload [--from <stage>] [--fresh] [--topic "..."]` runs
  topic → plan → assets → voice → captions → music → render (each stage = its own process, same scripts as `stage:*`),
  then records the run in `data/history.json`. Resume a failed run with `--from <stage>`. First real run
  (2026-11-13, "Earth May Have Made Its Own Oceans"): 38 min on an M-series Mac CPU (plan 6 min, assets 6, voice 2,
  captions 1, music 1.5, render 22) → 6.5 min long video + 3 shorts (43–48 s).
- `stage:topic` (`pipeline/topic.ts`, sources in `pipeline/niches.ts`): Google Trends daily RSS (US, IN; only
  on-niche items survive the keyword filter), NASA RSS, ScienceDaily space RSS, Reddit top-of-day RSS
  (one multi-sub request — `.json` returns 403 and separate requests hit 429), YouTube `mostPopular` cat. 28 if
  `YT_API_KEY` is set. Near-duplicates clustered, repeats of history (120 days) dropped, then `claude -p`
  (`TOPIC_MODEL`, default sonnet, no tools) picks topic + angle; falls back to top score, then an evergreen list.
  `--topic "..."` sets it manually. Output `topic.json` (chosen + candidates + source errors).
- `stage:plan` (`pipeline/plan.ts`): prompt = scene-planner skill + SCENE_SCHEMA + CONTENT_RULES + topic + last 10
  runs (+ `data/insights.md` if present) → `claude -p` (tools: WebSearch, WebFetch, Read; `PLANNER_MODEL`,
  `PLANNER_EFFORT`) replies with JSON only. zod + `planProblems()` (25–60 scenes, 950–1600 words, shorts 30–60 s
  estimated, the channel's voice, bar3d label lengths, stat params, …) → problems are sent back by resuming the same
  session (`--attempts`, default 3). Prompt and every reply kept in `runs/<date>/planner/`.
- `lib/claude.ts` runs `claude -p --output-format json` (prompt on stdin; Windows goes through a shell for
  claude.cmd). Each call carries ~49k tokens of Claude Code context; one plan ≈ $3.4 at API list price, covered by a
  Claude subscription login.

Works today (no API keys needed):
- `npm run render:sample` → placeholders → voice → captions → music → render: `samples/out/long.mp4` (1920x1080)
  + `short-short1..3.mp4` (1080x1920), 30 fps h264 + AAC, narrated, word-synced captions, ducked music.
- `npm run render:live` → same script but every visual fetched live (`samples/live/plan.json`, queries only).
- Stages (each takes `--plan <file>` or `--date YYYY-MM-DD`, reruns independently):
  `stage:assets` (NASA + Commons [+ Pexels/Pixabay if keys] → `assets/<scene>.*` + `assets/assets.json`; `--force`, `--strict`),
  `stage:voice` (Supertonic → `audio/<key>.wav` + `audio/voice.json`; unchanged lines are cached, `--force` redoes all),
  `stage:captions` (faster-whisper → `captions.json` + `captions.qa.json`; `--model small.en`),
  `stage:music` (`assets/music/<mood>/` track, else synthesized pad; `--generate` forces synth),
  `stage:render` / `render` (`--only long|shorts|<id>`, `--frames a-b`).
- `npm run preview -- --plan <file> [--short <id>] [--at 0.5]` → one still per scene + contact sheet.
- `npm run validate`, `npm run typecheck`, `npm run studio` (serves `samples/.render-public`, created by a render/preview).

Python (`py/.venv`, Python 3.12, CPU only — no NVIDIA GPU on this PC):
- Setup: `py -3.12 -m venv py/.venv` then `py/.venv/Scripts/python -m pip install -r py/requirements.txt`.
  First run downloads the voice (~130 MB) + whisper base.en (~145 MB); cached after. No PyTorch needed.
- `frame_check.py`: OpenCV **4.x** (v5 dropped Haar/legacy APIs) with YuNet face + PP-OCRv3 text detectors
  (`assets/models/*.onnx`, auto-downloaded from opencv_zoo, MIT / Apache-2.0).
- Speed (M1 CPU): TTS ~3x realtime, whisper base.en ~1 s per clip.
- `transcribe.py` decodes WAVs with soundfile, NOT PyAV: PyAV 17+ breaks faster-whisper 1.2.1's `decode_audio`.
- Caption alignment compares spoken forms (num2words for digits/years, British→American -tre/-isation), so
  `captions.qa.json` match <85% means a real pronunciation/skip problem. Sample: 99.7% avg.

Key implementation facts:
- Pinned: remotion / @remotion/* 4.0.543, three 0.187, @react-three/fiber 9.8, react 19.3, zod 4, sherpa-onnx 2.0.4, faster-whisper 1.2.1.
- **plan.json is planner-only.** Stages write manifests (`audio/voice.json`, `audio/music.json`, `captions.json`);
  `pipeline/lib/run.ts#applyStageOutputs` merges them at render time and refuses stale audio (text/voice/speed changed).
- **Paths** in plans/manifests are relative to the run dir (`assets/x.mp4`, `audio/s1.wav`). Render hard-links only the
  referenced files into `<runDir>/.render-public/` (Remotion's public dir).
- Timing: `remotion/src/lib/timeline.ts` is the single source of truth. Scene length = 0.25 s lead + voice length +
  0.45 s tail + outgoing transition. Measured sync on the final MP4: median 0 ms, p90 100 ms caption-vs-voice.
- Music cues: planner sets `scenes[].music` (off / low / normal / swell; gains + fades in `remotion/src/lib/music.ts`),
  so music drops out or rises per scene; no cue = normal. New plans need ≥ 3 cued scenes.
- Music: `components/MusicBed.tsx` ducks to `plan.music.volume` under speech and rises to ~2.2x in gaps; fades at edges.
  Final mix ≈ -17 LUFS integrated (YouTube normalizes to -14; consider loudnorm in Phase 6 QA).
- Assets (`pipeline/assets.ts`, providers in `pipeline/providers/`): Pexels stopped issuing API keys and Pixabay
  rate-limited signup, so sources are **NASA Image & Video Library** (no key; generally not copyrighted; skip logos,
  portraits, third-party ©) and **Wikimedia Commons** (no key; only PD / CC0 / CC BY / CC BY-SA, no trademark /
  personality restrictions). Relevance guard: ≥2 query words must appear in title/keywords. Videos: the small preview
  is checked for faces (NASA only) and big burned-in text; only a clean stretch is used, cut remotely with ffmpeg
  (few MB per clip). NASA ~large.mp4 = full 1080p; ~mobile.mp4 is the preview. Search results cached 24 h, files
  in `cache/` (pruned after 21 days); `data/asset-usage.json` avoids reusing a clip within 30 days (other days only).
  Credits for the description in `assets/assets.json#credits` (incl. "NASA does not endorse this video").
- Rendering uses `chromiumOptions.gl = 'angle'` (required for Three.js); fonts come from Google Fonts at render time.
- In Three.js templates never `useMemo` on arrays rebuilt per render (textures were recreated every frame → missing labels).
- Render warns if a short is outside 30-60 s or the long video outside 6-10 min.

- Captions: the active word is highlighted only, never scaled or moved (owner's choice, 2026-12-26).
- `onScreenText` emphasis `*word*` works in headlines (also inside quotes/punctuation) and in lower thirds.
- `render --frames` writes to the normal `out/` files — don't use it on a run whose videos you want to keep.

Known gaps / TODO:
- Topic: Reddit RSS rate-limits quickly (429) — it is optional; Google Trends rarely has space items.
- Some stock picks are still loosely related (e.g. recovery divers for "scientists", the VAB for a number) —
  a semantic image check (CLIP) or stricter planner queries would help.
- Synthesized music is a simple ambient pad — drop real copyright-safe tracks into `assets/music/<mood>/` (ambient,
  epic, upbeat, mysterious) from YouTube Audio Library / Pixabay Music for better quality; they are picked automatically.
- `sfx` field is not rendered yet. `three/model` GLTF loading untested (no sample model).
- `samples/plan.sample.json` keeps ffmpeg placeholders (renders offline); it is short (16 scenes → lint warnings expected).
- Asset quality depends on queries matching NASA/Commons vocabulary (planner skill updated); weak matches still slip
  through (e.g. a data-map segment). Videos with only small text/no faces pass; there is no semantic image check.
- Commons portrait versions are often off-subject; NASA has almost no vertical media → Shorts mostly center-crop.
- FLUX/ComfyUI client written but untested (no GPU on this PC).
- Fonts need network; vendor into `assets/fonts` before relying on offline runs.
