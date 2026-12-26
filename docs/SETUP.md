# Setup — Windows & macOS

Everything needed to run the pipeline on a fresh machine. All tools are free; no API keys are needed
for Phases 1–3 (render, voice, captions, music, NASA/Wikimedia assets).

- [1. What you need](#1-what-you-need)
- [2. Windows setup](#2-windows-setup)
- [3. macOS setup](#3-macos-setup)
- [4. First run (both platforms)](#4-first-run-both-platforms)
- [5. Moving to another PC](#5-moving-to-another-pc)
- [6. Troubleshooting](#6-troubleshooting)
- [7. Command cheat sheet](#7-command-cheat-sheet)

---

## 1. What you need

| Tool | Version | Why |
|---|---|---|
| **Git** | any recent | clone / commit |
| **Node.js** | **20 or newer** (tested on 26.5; LTS 22/24 fine) | Remotion renderer + all pipeline stages (TypeScript via `tsx`) |
| **Python** | **3.12** (the version the pinned packages were tested with) | Supertonic voice, faster-whisper, OpenCV checks |
| **FFmpeg + ffprobe** | 6 or 7 (tested 7.1) | placeholder media, music synthesis, clip cutting, probing |
| Internet | — | first-run model downloads, Google Fonts at render time, NASA/Commons assets |
| Disk | **~6 GB free** | node_modules ≈ 0.7 GB, Python venv ≈ 0.4 GB, models ≈ 0.6 GB, Remotion's Chrome ≈ 0.3 GB, plus runs/cache |
| GPU | not required | everything runs on CPU (an NVIDIA GPU would only matter for optional FLUX images) |

Optional: **Claude Code** (CLI or VS Code extension) — used from Phase 4 for script/plan generation (`claude -p`).

---

## 2. Windows setup

Use **PowerShell** (Windows 10/11). `winget` ships with Windows 11.

### 2.1 Install the tools
```powershell
winget install --id Git.Git -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Python.Python.3.12 -e
winget install --id Gyan.FFmpeg -e
```
**Close and reopen PowerShell** (so PATH updates), then check:
```powershell
git --version
node -v          # v20+ 
npm -v
py -3.12 --version
ffmpeg -version  # first line shows the version
ffprobe -version
```

If `npm` fails with *"running scripts is disabled on this system"*:
```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### 2.2 Get the code
```powershell
cd D:\           # or wherever you keep projects
git clone <your-repo-url> video-test
cd video-test
```

### 2.3 Node dependencies
```powershell
npm install
```
(An `npm warn allow-scripts ... esbuild` notice is harmless.)

### 2.4 Python environment
```powershell
py -3.12 -m venv py\.venv
py\.venv\Scripts\python -m pip install --upgrade pip
py\.venv\Scripts\python -m pip install -r py\requirements.txt -c py\constraints.txt
```
- The pipeline finds the venv automatically at `py\.venv`. To use another Python, set `PYTHON=C:\path\to\python.exe`.

### 2.5 Config
```powershell
Copy-Item .env.example .env
```
Edit `.env` if you want (all optional for now): `CHANNEL_NAME`, `CHANNEL_NICHE`, `WIKIMEDIA_CONTACT`.

Continue with [4. First run](#4-first-run-both-platforms).

---

## 3. macOS setup

Works on Apple Silicon (M1–M4) and Intel Macs. Use **Terminal** (zsh).

### 3.1 Install Homebrew (skip if you have it)
```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```
Follow the "Next steps" it prints (adds `brew` to your PATH), then open a new Terminal tab.

### 3.2 Install the tools
```bash
brew install git node python@3.12 ffmpeg
```
Check:
```bash
git --version
node -v               # v20+
python3.12 --version
ffmpeg -version
ffprobe -version
```
> If Homebrew's `node` is newer than you want, `brew install node@22` also works (follow its PATH hint).

### 3.3 Get the code
```bash
cd ~/Projects        # or wherever you keep projects
git clone <your-repo-url> video-test
cd video-test
```

### 3.4 Node dependencies
```bash
npm install
```

### 3.5 Python environment
```bash
python3.12 -m venv py/.venv
py/.venv/bin/python -m pip install --upgrade pip
py/.venv/bin/python -m pip install -r py/requirements.txt -c py/constraints.txt
```
- Intel Macs: pip may pick a slightly older `onnxruntime` (newest builds are Apple-Silicon only) — that's fine.
- The pipeline finds `py/.venv/bin/python` automatically.

### 3.6 Config
```bash
cp .env.example .env
```

Continue with [4. First run](#4-first-run-both-platforms).

---

## 4. First run (both platforms)

### 4.1 Sanity checks (fast)
```bash
npm run typecheck                                   # TypeScript compiles
npm run validate -- --plan samples/plan.sample.json # plan schema OK (2 "warn" lines are expected)
```

### 4.2 Render the offline sample (no internet media needed)
```bash
npm run render:sample
```
This runs: placeholder media → voice (Supertonic 3) → captions (Whisper) → music → render.
Output: `samples/out/long.mp4` + `samples/out/short-short1..3.mp4`.

**The first run downloads (one time, then cached):**

| What | Size | Where it goes |
|---|---|---|
| Remotion's Chrome Headless Shell | ~130 MB | inside `node_modules` |
| Supertonic 3 voice model | ~130 MB | `assets/models/supertonic-3` (not in git) |
| faster-whisper `base.en` | ~145 MB | Hugging Face cache |

Expect ~10 minutes on a typical laptop CPU for the first full sample (renders ~4–5 min for the long video).

### 4.3 Render with live NASA / Wikimedia visuals
```bash
npm run render:live
```
Uses `samples/live/plan.json` (queries only). Also downloads, once, two small OpenCV models
(face + text detection, ~2.7 MB) into `assets/models/`. Output: `samples/live/out/`.

### 4.4 Optional: better music
Drop copyright-safe tracks (YouTube Audio Library, Pixabay Music) into
`assets/music/<mood>/` where mood is `ambient`, `epic`, `upbeat` or `mysterious`. They're picked
automatically; otherwise a simple ambient pad is synthesized.

### 4.5 Optional: preview / studio
```bash
npm run preview -- --plan samples/plan.sample.json   # one still per scene + contact sheet
npm run studio                                       # Remotion Studio (run a render/preview first)
```

---

## 5. Moving to another PC

**In git (comes with `git clone`):** all source, docs, `CLAUDE.md`, the `scene-planner` skill, sample plans,
`data/history.json`, `data/asset-usage.json`.

**Not in git (recreate on each machine):**

| Item | How to get it back |
|---|---|
| `.env` (secrets) | copy `.env.example` → `.env`, re-enter values (never commit it) |
| `node_modules/` | `npm install` |
| `py/.venv/` | steps 2.4 / 3.5 |
| model weights | downloaded automatically on first run |
| `cache/`, `runs/`, `samples/out/`, `samples/audio/`, `samples/live/*` outputs | regenerated by running the pipeline |
| music tracks you added in `assets/music/` | they *are* tracked by git unless you exclude them; large files may be better copied manually |

**Continuing with Claude Code on the new PC:** Claude Code conversation history stays on the machine
where it happened, but the project context lives in the repo. Open the folder in VS Code / Claude Code
and say e.g. *"Read CLAUDE.md and docs/, then continue with Phase 4."* — `CLAUDE.md` → "Current status"
always describes what's done and what's next.

---

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| `Python venv not found at py/.venv` | Create it (2.4 / 3.5) or set `PYTHON` to a Python 3.12 with the requirements installed. |
| `ffmpeg not found on PATH` | Install FFmpeg (2.1 / 3.2) and open a **new** terminal. `ffprobe` must also be on PATH. |
| `AttributeError: module 'cv2' has no attribute ...` | OpenCV 5 got installed; `requirements.txt` pins `<5`: `python -m pip install "opencv-python-headless>=4.10,<5"`. |
| Whisper error mentioning `metadata_errors` / PyAV | Already worked around in `py/transcribe.py` (decodes with soundfile). Make sure you have the current repo. |
| `Voice audio is stale for: ...` on render | Narration text/voice changed after the voice stage → `npm run stage:voice` then `stage:captions` for that plan. |
| Black / empty 3D scenes | Rendering must use the `angle` GL backend (default in `pipeline/render.ts`); try `RENDER_GL=swangle` in `.env` on unusual GPUs. |
| Fonts look wrong | Fonts load from Google Fonts at render time — check internet. |
| Renders are slow / PC unresponsive | Set `RENDER_CONCURRENCY=2` (or `50%`) in `.env`. |
| `THREE.Clock: This module has been deprecated` | Harmless warning from a dependency. |
| Windows: `running scripts is disabled` | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| macOS: `xcrun: error: invalid active developer path` | `xcode-select --install` |
| Wikimedia requests blocked | Set `WIKIMEDIA_CONTACT=` in `.env` to an email or URL you choose (their User-Agent policy). |

---

## 7. Command cheat sheet

```bash
# full daily video from nothing (needs `claude` CLI logged in)
# a run = one channel + content type + language: runs/<channel>/<date>-<type>-<lang>  (key: main/2026-11-15-history-hi)
npm run daily -- --type history --lang hi [--topic "manual scenario"] [--skip-upload]   # new run (auto topic without --topic)
npm run daily -- --run main/2026-11-15-history-hi --from render                         # resume / --only <stage> / --fresh
npm run stage:topic    -- --run <key> [--force] [--no-llm]
npm run stage:research -- --run <key> [--force]
npm run stage:plan     -- --run <key> [--force] [--attempts 3]

# uploads / publishing (docs/UPLOADS.md)
npm run auth:youtube                              # one-time YouTube login
npm run check:youtube                             # which channel the credentials point to
npm run stage:upload -- --run <key> [--dry-run]   # private upload
npm run publish -- --run <key>                    # after review: make public (+ Instagram Reels)

# automation
npm run stage:qa -- --run <key>                   # checks the rendered files → qa.json
npm run schedule -- install --time 07:00          # daily run (macOS launchd / Windows Task Scheduler)
npm run schedule -- status                        # or: remove

# continuous runs (or the dashboard's Queue tab); one video uses the CPU while the next ones are researched and written
npm run queue -- add --type society --lang hi [--topic "..."] [--count 2] [--skip-upload]
npm run queue -- mix society:hi:2,history:hi:1    # repeat this for ever ("mix off" ends it)
npm run queue -- start                            # works until stopped; computer must stay awake
npm run queue -- status                           # also: stop [--now], retry [id], remove <id>, clear
npm run queue -- set --per-day 2 --max-review 4   # new videos a day; pause when this many wait for approval

# dashboard
npm run dashboard                                 # http://localhost:4000 — Now (progress, preview, publish), Queue, Library

# whole sample pipelines
npm run render:sample            # offline placeholders
npm run render:live              # live NASA/Commons assets

# individual stages (each: --run <channel>/<id>, or --plan <file>; --date D works when that day has one run)
npm run stage:assets  -- --plan samples/live/plan.json [--force] [--strict]
npm run stage:voice   -- --plan samples/live/plan.json [--force]
npm run stage:captions -- --plan samples/live/plan.json [--model small.en]
npm run stage:music   -- --plan samples/live/plan.json [--generate]
npm run render        -- --plan samples/live/plan.json [--only long|shorts|short1] [--frames 0-299]

# checks
npm run validate -- --plan <file>
npm run typecheck
npm run preview  -- --plan <file> [--short short1]
```
Windows note: the same commands work in PowerShell; only the venv path differs
(`py\.venv\Scripts\python` vs `py/.venv/bin/python`), and the pipeline handles that itself.
