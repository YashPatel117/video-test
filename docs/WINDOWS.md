# Windows PC setup — complete step-by-step

For: setting up this project on the Windows PC (i7, 16 GB RAM, GTX 1050 4 GB). Every step is a command or a click.
**Claude Code on Windows: read this file and `CLAUDE.md` first, then walk the user through it in order.**

The only file that is NOT in git is **`.env`** (secrets). The user copies it from the Mac by hand (USB / password manager —
never git, chat or email). Everything else comes from GitHub or is downloaded below.

Use **PowerShell** (not cmd). Lines starting with `#` are comments.

---

## 0. What you end up with
- `C:\Projects\video-test` — the code (branch `phases-4-6`).
- Node packages and one Python environment (`py\.venv`).
- Models downloaded once: Supertonic voice (~0.13 GB), Whisper (~0.6 GB), Remotion's Chrome (~0.3 GB).
- Logins: Claude Code, GitHub (to clone). YouTube login comes from `.env`.
- The dashboard at http://localhost:4000.

Disk needed: **≥ 15 GB free.**

---

## 1. Windows settings (once)

1. **Power:** Settings → System → Power & battery → Screen and sleep → *When plugged in, put my device to sleep after:*
   **Never** (a run takes 40-70 min).
2. **PowerShell scripts allowed** (npm needs it). Open PowerShell and run:
   ```powershell
   Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
   ```
   Answer `Y`.

---

## 2. Install the tools (≈ 10 min)

```powershell
winget install --id Git.Git -e
winget install --id GitHub.cli -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Python.Python.3.12 -e      # 3.12 exactly (the pinned packages were tested with it)
winget install --id Gyan.FFmpeg -e
```
**Close PowerShell and open a new one** (so PATH updates), then check — every line must print a version:
```powershell
git --version
git lfs version          # Git for Windows includes Git LFS
gh --version
node -v                  # v20 or newer
npm -v
py -3.12 --version
ffmpeg -version
ffprobe -version
```
Git settings (long paths, LFS):
```powershell
git config --global core.longpaths true
git lfs install
```

---

## 3. Claude Code (the topic / research / plan / comments stages use it)

```powershell
npm install -g @anthropic-ai/claude-code
claude
```
In Claude Code, log in with the **same Claude account** as on the Mac (`/login` if it does not ask), then exit with `/exit`.
Check it works headless (must print a reply, not "Not logged in"):
```powershell
claude -p "reply with ok"
```

---

## 4. Get the code

Use a folder **outside OneDrive** (OneDrive sync breaks `node_modules` and renders).
```powershell
gh auth login            # GitHub.com → HTTPS → login with a web browser (account YashPatel117)
mkdir C:\Projects -Force
cd C:\Projects
git clone -b phases-4-6 https://github.com/YashPatel117/video-test.git
cd video-test
```

---

## 5. Put the `.env` file in place

Copy the Mac's `video-test/.env` to `C:\Projects\video-test\.env` (next to `package.json`).
Check it is there (prints True):
```powershell
Test-Path .env
```
It contains the YouTube login (`YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN` — this already has the comment
permission, no new YouTube login needed), `CHANNEL_NAME`, and optional keys (`CF_ACCOUNT_ID` / `CF_API_TOKEN`,
`WIKIMEDIA_CONTACT`, …).

---

## 6. Node packages (≈ 2 min)

```powershell
npm install
npm run typecheck        # must finish without errors
```
(An `npm warn ... esbuild` notice is harmless.)

---

## 7. Python environment — Supertonic voice, Whisper captions, OpenCV (≈ 5 min, ~0.4 GB)

```powershell
py -3.12 -m venv py\.venv
py\.venv\Scripts\python -m pip install --upgrade pip
py\.venv\Scripts\python -m pip install --default-timeout=180 --retries 10 -r py\requirements.txt -c py\constraints.txt
```
`-c py\constraints.txt` installs the exact versions that are known to work together (never "the newest").
If pip is extremely slow or says `from versions: none`: this network's IPv6 route to PyPI is broken — put the
IPv4-first file into the venv, then rerun:
```powershell
Set-Content -Encoding ascii py\.venv\Lib\site-packages\zz_prefer_ipv4.pth "import socket; socket.__dict__.setdefault('_gai_orig', socket.getaddrinfo); socket.getaddrinfo = lambda *a, **k: sorted(__import__('socket')._gai_orig(*a, **k), key=lambda r: r[0] != __import__('socket').AF_INET)"
```
Check:
```powershell
py\.venv\Scripts\python -c "import sherpa_onnx, faster_whisper, cv2; print('main venv ok')"
```

---

## 8. The voice — Supertonic 3 (nothing to install)

Every video, Hindi and English, is spoken by **Supertonic 3** on the CPU: free, no key, no limit, offline. The model
(~130 MB) downloads into `assets\models\supertonic-3` on the first run or with `npm run doctor -- --fix`.

- The narrator is **speaker 0**. To hear all ten: `npm run voice:samples` (Hindi) or `npm run voice:samples -- --lang en`
  → `samples\voices`. To change it, put `SUPERTONIC_SPEAKER=4` (0-9) in `.env`.
- Licence of the model: OpenRAIL-M. Commercial use is allowed; published videos must say the voice is machine generated.
  The upload stage adds that line to every description and caption. Do not remove it.

**This PC had the old voices (Google Chirp, Kokoro, Indic Parler)?** After `git pull`, run the pip command of step 7 again.
To free ~5 GB you can then delete `py\.venv-parler` and, in `%USERPROFILE%\.cache\huggingface\hub`, the folders
`models--hexgrad--Kokoro-82M`, `models--ai4bharat--indic-parler-tts` and `models--google--flan-t5-large` (only if nothing
else on the PC uses them). Remove `GOOGLE_TTS_*`, `CHIRP_*`, `HINDI_TTS` and `HF_TOKEN` from `.env`, and delete the Google
API key in the Google Cloud console if you made one.

---

## 9. Verify everything (in this order)

```powershell
npm run doctor -- --fix        # checks EVERYTHING (tools, Python, models, Claude + YouTube login), downloads
                               # missing models, and prints the exact fix for anything that is wrong. Must end "All good".
npm test                       # the project's own tests (seconds)
npm run check:youtube          # → "channel: Nuvantar (UClVq3zUUyVLAFdk_NTSLjgg)"  (proves .env + YouTube login)
npm run render:sample          # offline sample video; first run downloads the voice, Whisper and Remotion's Chrome (~10 min)
npm run dashboard              # open http://localhost:4000 — leave this PowerShell window open
```
Output of the sample: `samples\out\long.mp4` and `samples\out\short-short1..3.mp4`.

Then a real test run **without uploading** (from the dashboard: **+ new run** → e.g. 🏛 history · हिन्दी ·
auto topic · ✅ *skip upload*), or in a second PowerShell window:
```powershell
npm run daily -- --type history --lang hi --skip-upload
```
Watch it in the dashboard. A run takes ~40-70 min. When it works, use the dashboard normally (uploads on).

---

## 10. Daily use (all from the dashboard, http://localhost:4000)

Start the dashboard each time you want to work: open PowerShell →
```powershell
cd C:\Projects\video-test
npm run dashboard
```
- **+ new run** → content type (space / history / news / society), language (English / हिन्दी),
  topic auto or manual, *skip upload*, *publish automatically when QA passes*.
- **Review** tab → **⬆ upload to YouTube (private)** / **✓ approve & publish**.
- **💬 reply to comments** → replies to all unanswered comments (History tab shows what was posted / skipped).
- Click any robot to see its work; *retry this stage* / *run from here* fix a failed stage.

- **Queue** tab → videos one after another: add them with **+ new run → add to queue**, or save a repeating mix such as
  `society:hi:2,history:hi:1`, then **▶ start queue**. Keep the PC awake (Settings → System → Power → sleep: Never).

There is no automatic schedule (you start runs or the queue). Keep only ONE machine doing runs for the channel.

**On your phone (same Wi-Fi):** add `DASHBOARD_LAN=1` to `.env` and restart the dashboard. It prints
`phone (same Wi-Fi) → http://192.168.x.x:4000/?key=…` — open that link on the phone once (a cookie remembers it;
bookmark `http://192.168.x.x:4000`). Windows Firewall asks the first time: allow **Private networks** only. Keep the
link private — anyone with it can start runs and publish. New key: delete the `DASHBOARD_KEY=` line from `.env` and
restart (the phone needs the new link).

---

## 11. Getting updates later

```powershell
cd C:\Projects\video-test
git pull
npm install
py\.venv\Scripts\python -m pip install -r py\requirements.txt -c py\constraints.txt
```
(Stop the dashboard with Ctrl+C first and start it again afterwards.)

---

## 12. Windows-specific parts that have NOT been tested yet

Everything was built and tested on the Mac. These Windows branches have never run — if something fails, look here first:

| Feature | File | What it does on Windows | If it fails |
|---|---|---|---|
| Calling Claude | `pipeline/lib/claude.ts` | runs `claude.cmd` through a shell, args quoted by `winQuote`, prompt on stdin | set `CLAUDE_BIN` in `.env` to the full path of `claude.cmd` (`where.exe claude`) |
| Stop button | `pipeline/lib/proc.ts` | `taskkill /PID … /T /F` | check Task Manager for leftover `node` / `chrome-headless-shell` |
| Queue + overlapping runs | `pipeline/queue.ts`, `pipeline/lib/lanes.ts` | starts `daily` processes; locks are small files in `runs\.lanes` and `runs\.locks` | `npm run queue -- status`, `runs\queue.log`; with nothing running, both folders can be deleted |
| Python paths | `pipeline/lib/python.ts` | `py\.venv\Scripts\python.exe` | recreate the venv (step 7) |
| Notifications | `pipeline/lib/notify.ts` | PowerShell toast | optional; or set `NOTIFY_URL` (ntfy.sh / Discord) |
| 3D scenes | `pipeline/render.ts` | Chrome `gl = angle` (Direct3D) | black 3D scenes → `RENDER_GL=swangle` in `.env` |
| Dashboard file watching | `dashboard/server.ts` | `fs.watch` recursive | the dashboard also refreshes every 3 s anyway |

Speed tip once things work: add `RENDER_CONCURRENCY=6` (or `75%`) to `.env` for faster renders (lower it if the PC lags).

---

## 13. Troubleshooting

| Symptom | Fix |
|---|---|
| `winget` not found | Install "App Installer" from the Microsoft Store, reopen PowerShell. |
| `running scripts is disabled` | Step 1.2 (`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`). |
| `py -3.12` not found | Reinstall Python 3.12 (step 2) and reopen PowerShell. |
| `pip` "Read timed out" / "No matching distribution" | Slow network — run the same command again (all pip lines have retries). |
| `claude` says "Not logged in" | Run `claude`, `/login`, then `claude -p "reply with ok"` again. |
| `check:youtube` → `invalid_grant` | The refresh token in `.env` expired/revoked: dashboard → **🔑 reconnect YouTube** (or `npm run auth:youtube`). |
| Render very slow / PC freezes | Lower `RENDER_CONCURRENCY` (e.g. `2`) in `.env`. |
| Wikimedia `HTTP 429` in the assets stage | Set `WIKIMEDIA_CONTACT=` (your email or website) in `.env`; the stage retries and continues anyway. |
| Port 4000 in use | `$env:DASHBOARD_PORT=4100; npm run dashboard` → http://localhost:4100 |

More background: `CLAUDE.md` (architecture + status), `docs/SETUP.md`, `docs/UPLOADS.md`.
