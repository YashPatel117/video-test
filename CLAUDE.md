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
| Voice | **Kokoro TTS** (open source, local, Python) |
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
3. voice      -> runs/<date>/audio/*.wav          (Kokoro, one file per scene + merged)
4. captions   -> runs/<date>/captions.json        (word timestamps from Whisper)
5. assets     -> runs/<date>/assets/*             (NASA/Commons clips + photos, optional FLUX; assets.json with credits)
6. render     -> runs/<date>/out/long.mp4, out/short-*.mp4   (Remotion)
7. qa         -> runs/<date>/qa.json              (duration, resolution, audio levels, black frames)
8. upload     -> runs/<date>/upload.json          (YouTube + IG ids/urls)
```

## Folder structure (target)
```
/CLAUDE.md                 this file
/docs/                     SETUP (Windows + macOS), ROADMAP, SCENE_SCHEMA, UPLOADS, CONTENT_RULES
/.claude/skills/scene-planner/SKILL.md
/remotion/                 Remotion project (compositions: LongVideo, Short)
  src/scenes/              StockScene, ImageMotionScene, ThreeScene, TextScene, StatScene...
  src/components/          Captions (word-highlight), Transitions, ProgressBar, Watermark
/pipeline/                 TS stage scripts: topic.ts plan.ts voice.ts captions.ts assets.ts render.ts qa.ts upload.ts daily.ts
/py/                       tts_kokoro.py, transcribe.py (+ requirements.txt)
/assets/                   music/, fonts/, models/ (gltf), sfx/
/dashboard/                 local monitoring UI + API (ROADMAP Phase 7)
/runs/<date>/              per-day outputs (gitignored)
/data/history.json         past topics/titles to avoid repeats
/.env.example
```

## Conventions
- Every stage: `npm run stage:<name> -- --date=YYYY-MM-DD`; `npm run daily` runs all in order.
- Validate `plan.json` with **zod** before rendering.
- Remotion compositions take the plan as `inputProps`; durations are computed from audio length, not hardcoded.
- Shorts are built from the **same plan** (`plan.shorts[]` references scene ids) — re-layout to 9:16, bigger captions, hook in first 2s.
- Logging: one log file per run in `runs/<date>/log.txt`.
- Keep it simple and working first; add polish after the end-to-end path renders.

## Content rules (important for monetization)
See `docs/CONTENT_RULES.md`. Avoid "inauthentic / mass-produced" patterns: vary formats, hooks,
visuals and structure; every video must give real value. Uploads go **private first**; human approves.

## Current status
**Phase 3 (assets) — done, awaiting review (2026-11-13).** Phases 1–2 done. Next: Phase 4 (topic + plan generation).
Remaining after that: 5 (upload), 6 (automation + QA), 7 (dashboard), 8 (learning loop).

Works today (no API keys needed):
- `npm run render:sample` → placeholders → voice → captions → music → render: `samples/out/long.mp4` (1920x1080)
  + `short-short1..3.mp4` (1080x1920), 30 fps h264 + AAC, narrated, word-synced captions, ducked music.
- `npm run render:live` → same script but every visual fetched live (`samples/live/plan.json`, queries only).
- Stages (each takes `--plan <file>` or `--date YYYY-MM-DD`, reruns independently):
  `stage:assets` (NASA + Commons [+ Pexels/Pixabay if keys] → `assets/<scene>.*` + `assets/assets.json`; `--force`, `--strict`),
  `stage:voice` (Kokoro → `audio/<key>.wav` + `audio/voice.json`; unchanged lines are cached, `--force` redoes all),
  `stage:captions` (faster-whisper → `captions.json` + `captions.qa.json`; `--model small.en`),
  `stage:music` (`assets/music/<mood>/` track, else synthesized pad; `--generate` forces synth),
  `stage:render` / `render` (`--only long|shorts|<id>`, `--frames a-b`).
- `npm run preview -- --plan <file> [--short <id>] [--at 0.5]` → one still per scene + contact sheet.
- `npm run validate`, `npm run typecheck`, `npm run studio` (serves `samples/.render-public`, created by a render/preview).

Python (`py/.venv`, Python 3.12, CPU only — no NVIDIA GPU on this PC):
- Setup: `py -3.12 -m venv py/.venv` then `py/.venv/Scripts/python -m pip install -r py/requirements.txt`.
  First run downloads Kokoro-82M (~330 MB) + whisper base.en (~145 MB) + spaCy en_core_web_sm; all cached after.
- espeak-ng comes bundled via the `espeakng-loader` wheel (no MSI install needed); OOV words verified to phonemize.
- `frame_check.py`: OpenCV **4.x** (v5 dropped Haar/legacy APIs) with YuNet face + PP-OCRv3 text detectors
  (`assets/models/*.onnx`, auto-downloaded from opencv_zoo, MIT / Apache-2.0).
- Speed here: TTS ~1.8x realtime (8 min script ≈ 5 min), whisper base.en ~1 s per clip.
- `transcribe.py` decodes WAVs with soundfile, NOT PyAV: PyAV 17+ breaks faster-whisper 1.2.1's `decode_audio`.
- Caption alignment compares spoken forms (num2words for digits/years, British→American -tre/-isation), so
  `captions.qa.json` match <85% means a real pronunciation/skip problem. Sample: 99.7% avg.

Key implementation facts:
- Pinned: remotion / @remotion/* 4.0.543, three 0.187, @react-three/fiber 9.8, react 19.3, zod 4, kokoro 0.9.4, faster-whisper 1.2.1.
- **plan.json is planner-only.** Stages write manifests (`audio/voice.json`, `audio/music.json`, `captions.json`);
  `pipeline/lib/run.ts#applyStageOutputs` merges them at render time and refuses stale audio (text/voice/speed changed).
- **Paths** in plans/manifests are relative to the run dir (`assets/x.mp4`, `audio/s1.wav`). Render hard-links only the
  referenced files into `<runDir>/.render-public/` (Remotion's public dir).
- Timing: `remotion/src/lib/timeline.ts` is the single source of truth. Scene length = 0.25 s lead + voice length +
  0.45 s tail + outgoing transition. Measured sync on the final MP4: median 0 ms, p90 100 ms caption-vs-voice.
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

Known gaps / TODO:
- Synthesized music is a simple ambient pad — drop real copyright-safe tracks into `assets/music/<mood>/` (ambient,
  epic, upbeat, mysterious) from YouTube Audio Library / Pixabay Music for better quality; they are picked automatically.
- `sfx` field is not rendered yet. `three/model` GLTF loading untested (no sample model).
- `samples/plan.sample.json` keeps ffmpeg placeholders (renders offline); it is short (16 scenes → lint warnings expected).
- Asset quality depends on queries matching NASA/Commons vocabulary (planner skill updated); weak matches still slip
  through (e.g. a data-map segment). Videos with only small text/no faces pass; there is no semantic image check.
- Commons portrait versions are often off-subject; NASA has almost no vertical media → Shorts mostly center-crop.
- FLUX/ComfyUI client written but untested (no GPU on this PC).
- Fonts need network; vendor into `assets/fonts` before relying on offline runs.
