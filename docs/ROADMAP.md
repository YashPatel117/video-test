# Roadmap

Build in phases. Each phase must end with something that **actually runs** on this Windows PC.

## Phase 1 — Render engine (no AI yet)
- Init Remotion project in `/remotion` (TypeScript).
- Compositions: `LongVideo` (1920x1080, 30fps) and `Short` (1080x1920, 30fps).
- Scene components: `TextScene`, `ImageMotionScene` (Ken Burns/parallax), `StockScene` (video clip), `ThreeScene` (simple 3D: rotating model / animated objects / camera move), `StatScene` (animated numbers/bars).
- `Captions` component: word-by-word highlight from `captions.json`.
- Load a hand-written `samples/plan.sample.json` and render it.
- ✅ Done when: `npm run render -- --plan samples/plan.sample.json` produces a good-looking long.mp4 and one short.mp4.

## Phase 2 — Voice + captions
- `py/tts_kokoro.py`: text → wav per scene (check Kokoro install on Windows, incl. espeak-ng if needed).
- `py/transcribe.py`: wav → word timestamps (faster-whisper or whisper.cpp).
- Scene durations driven by audio length.
- Background music with ducking under voice.
- ✅ Done when: sample plan renders with natural voice and synced captions.

## Phase 3 — Assets
- Sources (no keys): **NASA Image & Video Library** (space/science footage + photos) and **Wikimedia Commons**
  (photos; commercial-safe licenses only: PD, CC0, CC BY, CC BY-SA). Pexels/Pixabay plug in automatically if keys
  are ever added (new Pexels API keys are no longer issued; Pixabay rate-limited at signup).
- Search by `visual.query`, relevance guard, best orientation per format (9:16 versions for scenes used in Shorts),
  cache search results 24 h + downloads; avoid reusing a clip within 30 days.
- Videos: face + burned-in-text check on a small preview (OpenCV YuNet + PP-OCR) → use only a clean stretch,
  cut remotely with ffmpeg (a few MB per clip). Credits written for the description.
- Optional FLUX via local ComfyUI API; fallback to stock if not running (no GPU on this PC → stock).
- ✅ Done when: a plan with only queries/prompts renders with real visuals.

## Phase 4 — Topic + plan generation
- `topic.ts`: gather candidates (YouTube Data API `videos.list chart=mostPopular` regionCode=IN/US, Google Trends, Reddit top for niche subs), filter by niche, dedupe vs `data/history.json`.
- `plan.ts`: call `claude -p` headless with the `scene-planner` skill → `plan.json`, validate with zod, retry on invalid.
- ✅ Done when: `npm run daily -- --skip-upload` creates a full video from nothing.
- Status: done 2026-11-14 (first run 2026-11-13). Reddit uses RSS (JSON API blocked); YouTube candidates need `YT_API_KEY`.

## Phase 5 — Upload
- YouTube: OAuth (desktop app flow, refresh token in `.env`), resumable `videos.insert`, privacyStatus=private, title/desc/tags from plan, thumbnail via `thumbnails.set`. Shorts = vertical ≤ 3 min with #Shorts.
- Instagram: Business account + Meta app; upload MP4 to Cloudflare R2 → create REELS container with `video_url` → poll `status_code` until FINISHED → `media_publish`.
- See `docs/UPLOADS.md`.
- ✅ Done when: one run uploads long + shorts to YT (private) and reels to IG.
- Status (2026-11-14): code done + dry-run/error paths tested; real upload pending credentials. IG publishing waits for
  `npm run publish` (Reels can't be private). R2 only needed with Instagram Login (Facebook Login uploads directly).
  YouTube verified live: upload private → `npm run publish` → public worked (no audit needed for this project).

## Phase 6 — Automation + QA
- `qa.ts`: ffprobe checks (duration, resolution, audio present, no silence > 2s, no black frames).
- Windows Task Scheduler task running `npm run daily` at a fixed time; notify on failure (e.g. email or desktop toast).
- `data/history.json` + simple analytics pull later.
- Status (2026-11-14): done. `stage:qa` (+ loudness mastering in render), `npm run schedule` (launchd on macOS /
  Task Scheduler on Windows), lock file, desktop + ntfy/Discord notifications, retention of old runs.

## Phase 7 — Monitoring dashboard (local web UI)
A local web app in `/dashboard` (React + Vite, plus a small Node/Express API that reads `runs/` and `data/`),
so everything can be watched and controlled without the terminal. Runs at `http://localhost:4000`.

Pages:
- **Today / Live run:** each stage (topic → plan → voice → captions → music → assets → render → qa → upload) with
  state (pending / running / done / failed), time taken, live log tail, and a "retry this stage" button.
- **Review queue:** play the long video + each short in the browser, see/edit title, description, tags, captions;
  **Approve & publish** or **Reject & regenerate**. Uploads stay private until approved here.
- **History:** all runs by date with thumbnail, topic, format, YouTube/Instagram links, errors.
- **Analytics:** views, watch time, likes, followers gained per video and per day (YouTube Analytics API +
  Instagram Insights, pulled daily into `data/analytics.json`); best/worst topics, formats, hooks.
- **Content calendar:** upcoming topics; add/skip a topic or force a format.
- **Settings:** niche, voice, music mood, schedule time, number of shorts, upload targets on/off,
  API key status (configured yes/no — never show values).
- **Health:** last successful run, disk usage of `runs/` + `cache/`, quota usage (YouTube uploads, IG posts in 24h),
  Task Scheduler status.

Backend rules:
- Every stage writes/updates `<runDir>/status.json` (stage, state, startedAt, endedAt, durationMs, error) — add this
  to the existing stage scripts first; the dashboard only reads it.
- Live updates via Server-Sent Events (fallback: polling).
- Dashboard actions call the same `npm run stage:<name>` scripts — no duplicated pipeline logic.
- Bind to localhost only.
- ✅ Done when: I can watch a full daily run live, review and approve videos, and see views per video — all in the browser.
- Status (2026-11-14): done as "The Content Factory" (isometric agents + live Remotion render monitor). Backend is plain
  node http + esbuild (no Express/Vite). Not yet: analytics beyond views/likes, content calendar, settings editing.

## Phase 8 — Learning loop
- Weekly job reads `data/analytics.json` and writes `data/insights.md` (which topics, hooks, formats, lengths,
  posting times perform best).
- `scene-planner` skill reads `data/insights.md` before planning, so content improves over time.
- A/B test hooks or thumbnails where possible; record the results.
- Status (2026-11-14): done. `stage:learn` (10th daily stage, never fails the run) pulls Data API stats + Analytics
  API (watch time, avg view %, shares, subs; ~2-3 day lag) + retention curves into `data/analytics.json` every
  run, and weekly writes `data/insights.md` (claude, sonnet; "exploring" brief below 3 mature videos). Topic picker +
  planner read it; plans record their `experiment`. A/B: YouTube's thumbnail "Test & Compare" has no API, so
  experiments run across Shorts within a run (e.g. hook styles) and across days (format, length), compared in insights.
