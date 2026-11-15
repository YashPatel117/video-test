# Moving to the Windows PC — handoff

Written 2026-11-14, when production moves from the MacBook Air M1 (8 GB) to the Windows PC
(i7, 16 GB RAM, GTX 1050 4 GB). Everything below is what the Windows machine needs to know.
**Claude Code on Windows: read this file and `CLAUDE.md` first.**

---

## 1. Where the project stands

All 8 roadmap phases are built and were tested on the Mac:

| Phase | What | Status |
|---|---|---|
| 1–3 | Render engine (Remotion + Three.js), Kokoro voice, Whisper captions, NASA/Commons footage | done |
| 4 | Topic picking (feeds + Claude) and script/scene plan (`claude -p` + scene-planner skill) | done |
| 5 | YouTube upload (private → `npm run publish` → public) | **done, verified live** on channel "Yash Patel" |
| 5 | Instagram Reels | code written, **skipped** (no Business/Creator account yet) |
| 6 | QA stage, -14 LUFS audio mastering, scheduler, notifications, cleanup | done (scheduler + notifications tested on **macOS only**) |
| 7 | Dashboard "The Content Factory" (`npm run dashboard` → http://localhost:4000) | done |
| 8 | Learning loop (`stage:learn`, `data/analytics.json`, weekly `data/insights.md`) | done |

The only real run so far is **2026-11-13** ("Earth May Have Made Its Own Oceans"): long video + 3 Shorts, all public.
Its videos stay on the Mac (`runs/` is not in git). Its history, analytics and insights **are** in git (`data/`).

Code lives on branch **`phases-4-6`** of the private repo `YashPatel117/video-test` (`main` only has Phases 1–3).

---

## 2. Before switching: stop the Mac

Only one machine may run the daily job, or videos get made and uploaded twice.

On the **Mac**, in `video-test/`:
```bash
npm run schedule -- remove      # removes the 22:00 launchd job
npm run schedule -- status      # → "not installed"
```
Then copy the Mac's **`.env`** to the PC by USB stick, AirDrop to a phone, or a password manager — **never through
git, chat or email**. It contains the YouTube OAuth client + refresh token (they keep working on the PC; no new
login needed).

---

## 3. Set up the PC (≈ 30–45 min, mostly downloads)

Full detail: `docs/SETUP.md` section 2. Short version in **PowerShell**:

```powershell
winget install --id Git.Git -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Python.Python.3.12 -e      # NOT 3.13 — Kokoro needs < 3.13
winget install --id Gyan.FFmpeg -e
# close + reopen PowerShell, then:
git --version; node -v; py -3.12 --version; ffmpeg -version; ffprobe -version
```

Get the code — use a folder **outside OneDrive** (OneDrive sync fights with `node_modules` and renders):
```powershell
cd C:\Projects        # or D:\
gh auth login         # or use a GitHub token when git asks (repo is private)
git clone -b phases-4-6 https://github.com/YashPatel117/video-test.git
cd video-test
npm install
py -3.12 -m venv py\.venv
py\.venv\Scripts\python -m pip install --upgrade pip
py\.venv\Scripts\python -m pip install -r py\requirements.txt
```
Put the copied **`.env`** into `video-test\` (next to `package.json`).

**Claude Code** (used by the topic, plan and insights stages):
```powershell
# install Claude Code (https://claude.com/claude-code), then:
claude                # log in once with the same Claude account, then exit
claude -p "reply ok"  # must print a reply without asking to log in
```
If PowerShell refuses scripts: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

**Power settings:** Settings → System → Power → *Sleep: Never* while plugged in (or at least not around 22:00).
The run takes ~30–45 min.

**Disk:** keep **≥ 20 GB free** (models ~0.6 GB, venv ~2 GB, each run ~0.5 GB before cleanup).

---

## 4. Verify, in this order

```powershell
npm run typecheck
npm run check:youtube                    # → "channel: Yash Patel (UClVq3zU...)" — proves .env moved correctly
npm run render:sample                    # offline sample; first run downloads Kokoro + Whisper + Chrome (~10 min)
npm run daily -- --skip-upload           # full real run without uploading (~30–45 min)
npm run dashboard                        # open http://localhost:4000 and look at the run
```
If all of that works:
```powershell
npm run schedule -- install --time 22:00
npm run schedule -- status
```
Daily routine afterwards: notification at ~22:45 → review in the dashboard *Review* tab or YouTube Studio
(videos are **private**) → `npm run publish -- --run main/<run-id>` (or "approve & publish" in the dashboard).

---

## 5. Windows-specific code paths — written but NOT yet tested

Everything was developed and tested on macOS. These parts have Windows branches that have never run. If something
breaks, look here first:

| Feature | File | Windows behaviour | If it fails |
|---|---|---|---|
| Calling Claude | `pipeline/lib/claude.ts` | runs `claude.cmd` through a shell, args quoted by `winQuote`; prompt goes via stdin | set `CLAUDE_BIN` in `.env` to the full path of `claude.cmd`; check quoting of `--tools ""` |
| Scheduler | `pipeline/tools/schedule.ts` | PowerShell `Register-ScheduledTask` (daily, `-StartWhenAvailable`, 4 h limit) running `runs\.scheduler\run-daily.cmd` (sets PATH, cd, logs to `runs\scheduler.log`) | check Task Scheduler → "AutoVideoChannel Daily" → History; run the .cmd by hand |
| Notifications | `pipeline/lib/notify.ts` | Windows PowerShell toast (WinRT) | optional — or set `NOTIFY_URL` (ntfy.sh / Discord) which works everywhere |
| Stop button / Ctrl-C | `pipeline/lib/proc.ts` | `taskkill /PID … /T /F` | check Task Manager for leftover `node` / `chrome-headless-shell` |
| Python | `pipeline/lib/python.ts` | `py\.venv\Scripts\python.exe` (or `$env:PYTHON`) | recreate the venv with Python 3.12 |
| Render GL | `pipeline/render.ts` | `chromiumOptions.gl = 'angle'` (D3D11 on Windows) | black 3D scenes → `RENDER_GL=swangle` in `.env` |

macOS-only lessons that may matter on Windows too:
- The scheduled job runs with a minimal environment. On macOS `claude` needed `USER`/`LOGNAME` to find its login.
  On Windows the task runs as your user, so it should be fine. If `scheduler.log` shows "Not logged in", that's the cause.
- Remotion's `bundle()` leaves ~230 MB in the temp folder; render/preview now delete it. If `%TEMP%` fills with
  `remotion-webpack-bundle-*` folders, a render crashed — they are safe to delete.

---

## 6. What the PC's hardware means

- **16 GB RAM:** renders without swapping (the 8 GB Mac hit ~5 GB swap). Optionally try `RENDER_CONCURRENCY=6`
  (or `75%`) in `.env` for speed. Lower it if the PC becomes unresponsive.
- **GTX 1050 (4 GB):** fine for the Three.js scenes (via ANGLE). **Too small for FLUX** AI images (needs ~12 GB VRAM).
  Keep stock footage (default; `COMFYUI_URL` stays unset).
- **Whisper on the GPU** (optional, later): `faster-whisper` can use CUDA (the 1050 is supported) via `device="cuda"` in
  `py/transcribe.py` + the CUDA/cuDNN runtime. Captions already take < 1 min on CPU, so it isn't needed.

Expected timing (Mac M1 reference): plan ~6 min, assets ~6, voice ~2, captions ~1, music ~1.5, render ~22, qa ~0.3,
upload ~1, learn ~0.5. The i7's render time depends on its generation.

---

## 7. Accounts, keys and cost

| What | Where | Notes |
|---|---|---|
| YouTube upload + analytics | `.env`: `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN` | Google Cloud project has YouTube Data API v3 + YouTube Analytics API enabled; this project is **not** private-locked (publishing works) |
| Claude | Claude Code login on the PC | topic pick + insights: Sonnet; plan: Claude Code's default model (Opus) ≈ $3.4/plan at API list price, or `PLANNER_MODEL=sonnet` to save usage |
| Instagram | `IG_USER_ID`, `IG_ACCESS_TOKEN` (empty) | needs a Business/Creator account → `docs/UPLOADS.md` |
| Optional | `YT_API_KEY` (YouTube trending as topic source), `NOTIFY_URL` (phone alerts), `KEEP_RUNS_DAYS` (14) | |

Never commit `.env`. Credentials are shown in the dashboard as ✓/✗ only.

---

## 8. Quick reference

```powershell
npm run dashboard                                   # http://localhost:4000 (agents, live render, review, history)
npm run daily -- --type space|history|news --lang en|hi [--topic "scenario"] [--skip-upload]   # new run
npm run daily -- --run main/<run-id> [--from <stage> | --only <stage>] [--fresh]              # resume / retry
npm run publish -- --run main/<run-id>              # make that run's videos public (+ Instagram when set up)
npm run stage:<topic|research|plan|assets|voice|captions|music|render|qa|upload|learn> -- --run main/<run-id>
npm run insights                                    # rewrite data/insights.md now
npm run schedule -- install --time 22:00 | status | remove
npm run check:youtube
```
Stages, file formats and design decisions: `CLAUDE.md`. Setup: `docs/SETUP.md`. Uploads: `docs/UPLOADS.md`.
