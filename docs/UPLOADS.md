# Uploads (Phase 5)

Checked against the official docs on 2026-11-14. APIs change — re-check the linked pages if something fails.

## How it works
| Command | What happens |
|---|---|
| `npm run daily` (or `npm run stage:upload -- --run <key>`) | YouTube: long video + thumbnail + every short uploaded **private**. Instagram: nothing yet (Reels cannot be private). |
| *(you review the private videos in YouTube Studio)* | |
| `npm run publish -- --run <key>` | Instagram Reels are published. YouTube videos are switched to public (`--yt-privacy unlisted` for unlisted). |

- Results go to `runs/<date>/upload.json`. Re-running a command skips what is already done and retries only failures.
- `--dry-run` prints the exact metadata (title, description with chapters + credits, tags, captions) without uploading.
- `--only youtube` / `--only instagram` limits to one platform. A platform without credentials is skipped with a hint.
- YouTube chapters are generated from the real audio timings (scenes with a `chapter` field), credits come from
  `assets/assets.json`, the thumbnail is `out/thumbnail.jpg` (rendered by `stage:render`).

---

## 1. YouTube (≈ 15 min)

1. Open <https://console.cloud.google.com/> → create a project (e.g. "auto-video-channel").
2. **APIs & Services → Library** → enable **YouTube Data API v3** (and **YouTube Analytics API** for Phase 7/8).
3. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - User type **External**, app name anything, your email as support + developer contact.
   - Add yourself under **Test users** while setting up.
   - Then **Publish app → In production**. ⚠ In "Testing" mode refresh tokens **expire after 7 days**. An
     unverified app in production just shows a "Google hasn't verified this app" warning to you — click
     *Advanced → Go to …* — and that is fine for a personal channel.
4. **Credentials → Create credentials → OAuth client ID → Application type: Desktop app**.
   Copy the client ID and secret into `.env`:
   ```
   YT_CLIENT_ID=...apps.googleusercontent.com
   YT_CLIENT_SECRET=...
   ```
5. Run `npm run auth:youtube` → a browser opens → sign in with the account that owns the channel → allow.
   The refresh token is written to `.env` (`YT_REFRESH_TOKEN`) and the connected channel name is printed.
6. Optional but recommended: verify the channel at <https://www.youtube.com/verify> (phone) — needed for
   **custom thumbnails** and videos longer than 15 min.
7. Test: `npm run stage:upload -- --run main/2026-11-13-space-en --only youtube` → 4 private videos appear in YouTube Studio.

### The private lock (did NOT affect this project)
Tested 2026-11-14: this project's uploads could be made public both in Studio and via `npm run publish`, so no
audit was needed. Keep this in mind if you ever switch to a new Google Cloud project — YouTube documents that
projects created after 28 Jul 2020 that have **not passed the YouTube API audit** may only upload **private**
videos that stay locked (not unlocked retroactively). Symptom: Studio shows "Locked as private". In that case:
- Use the pipeline for uploading + reviewing; `npm run publish` will report that YouTube could not be made public.
- Apply (free) via the **YouTube API Services – Audit and Quota Extension Form**
  (<https://support.google.com/youtube/contact/yt_api_form>), describing this as a tool that uploads your own
  channel's videos. Docs: <https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits>.

Quota: `videos.insert` uses the separate *Video Uploads* bucket (100/day); `thumbnails.set` ≈ 50 units of the
10,000 daily units. One daily run = 4 uploads + 1 thumbnail.

Docs: [resumable upload](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol) ·
[videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert) ·
[thumbnails.set](https://developers.google.com/youtube/v3/docs/thumbnails/set)

---

## 2. Instagram Reels (≈ 30 min)

Requirements: an Instagram **Business** (professional) account. Two setups — pick one:

### Option A (recommended): Facebook Login for Business → direct upload, no R2
The MP4 is uploaded straight from this PC (`upload_type=resumable` → `rupload.facebook.com`).
1. Instagram app → Settings → *Account type and tools* → switch to **Business**; link it to a **Facebook Page**
   (create one if needed).
2. <https://developers.facebook.com/apps> → **Create app** → use case *Manage everything on your Page* / Instagram
   (Business type). Add the **Instagram** product (API setup with Facebook Login).
3. In **Graph API Explorer** select your app, add permissions
   `instagram_basic, instagram_content_publish, pages_show_list, pages_read_engagement, business_management`
   → *Generate Access Token* → log in and select the Page + Instagram account.
4. Make it long-lived: Explorer → *Access Token Debugger* → **Extend access token** (60-day user token). Then call
   `GET /me/accounts` with it — the **Page access token** in the result does not expire. Use that one.
5. Find the IG user id: `GET /<PAGE_ID>?fields=instagram_business_account` → `instagram_business_account.id`.
6. `.env`:
   ```
   IG_USER_ID=1784...
   IG_ACCESS_TOKEN=<page access token>
   # IG_GRAPH_HOST=graph.facebook.com   (default)
   ```
7. Your own account works while the app is in Development mode (you are an admin) — no App Review needed for
   posting to your own account.

### Option B: Instagram Login → needs Cloudflare R2
Tokens from Instagram Login (`instagram_business_basic`, `instagram_business_content_publish`) only accept a
public `video_url`. Set `IG_GRAPH_HOST=graph.instagram.com` and the R2 settings:
1. Cloudflare dashboard → R2 → create bucket (e.g. `reels-temp`). The bucket can stay **private**: the pipeline
   uses a 1-hour presigned URL and deletes the file after publishing.
2. R2 → *Manage API tokens* → create a token with *Object Read & Write* on that bucket.
3. `.env`: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (`R2_PUBLIC_BASE_URL` optional).
4. The 60-day IG token is refreshed automatically on each publish (written back to `.env`).

Limits: 100 API-published posts per 24 h (`content_publishing_limit`, logged on every publish).
Docs: [content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing) ·
[resumable uploads](https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads) ·
[R2 + AWS SDK v3](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)

---

## Env vars
```
YT_CLIENT_ID=            # Google OAuth client (Desktop app)
YT_CLIENT_SECRET=
YT_REFRESH_TOKEN=        # written by `npm run auth:youtube`
IG_USER_ID=              # Instagram Business account id
IG_ACCESS_TOKEN=         # Page token (option A) or Instagram user token (option B)
IG_GRAPH_HOST=           # graph.facebook.com (A, default) | graph.instagram.com (B)
IG_API_VERSION=          # default v27.0
R2_ACCOUNT_ID= R2_ACCESS_KEY_ID= R2_SECRET_ACCESS_KEY= R2_BUCKET= R2_PUBLIC_BASE_URL=   # option B only
```

## Troubleshooting
| Symptom | Fix |
|---|---|
| `invalid_grant` on YouTube | Refresh token expired/revoked (7-day "Testing" limit) → set the app to *In production*, run `npm run auth:youtube` again. |
| `could not make … public` | Unaudited project — videos stay private; apply for the audit (above). |
| `thumbnail failed … 403` | Verify the channel (youtube.com/verify). |
| `quotaExceeded` | Wait for the daily reset (midnight Pacific). |
| Instagram `190` | Token invalid/expired → generate a new one (option A: Page token from a long-lived user token). |
| Instagram `ERROR` while processing | Reels need H.264 + AAC MP4, 9:16, 3–90 s — the renders already match; retry once. |
