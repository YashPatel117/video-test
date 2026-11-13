# Upload Notes (verify against current docs before implementing)

## YouTube Data API v3
- Google Cloud project → enable YouTube Data API v3 → OAuth client (Desktop app) → get refresh token once, store in `.env`.
- Scope: `https://www.googleapis.com/auth/youtube.upload` (+ `youtube` for thumbnails/updates).
- Upload: `videos.insert` resumable. Required: `snippet.title`, `snippet.categoryId`, `status.privacyStatus`.
- **Unverified projects created after 28 Jul 2020 upload as PRIVATE only** until the project passes YouTube's API audit (free). Plan: upload private → human publishes, apply for audit later.
- Quota: uploads have their own daily bucket (check current quota table).
- Shorts: vertical, ≤ 3 min; add `#Shorts` in title/description.
- Thumbnail: `thumbnails.set` (channel must be verified for custom thumbnails).

## Instagram Graph API (Reels)
- Needs Instagram **Business** account (Creator may not work for API publishing) + Meta developer app with content publish permission.
- Flow: `POST /{ig-user-id}/media` (media_type=REELS, video_url, caption) → poll `GET /{container-id}?fields=status_code` until `FINISHED` → `POST /{ig-user-id}/media_publish` (creation_id).
- `video_url` must be publicly reachable → upload MP4 to Cloudflare R2 (free tier) with a public URL, delete after publish.
- Limit: ~100 API posts per 24h per account (check `content_publishing_limit`).
- Long-lived token (60 days) → add a refresh step.

## Env vars (.env.example)
```
PEXELS_API_KEY=
PIXABAY_API_KEY=
YT_CLIENT_ID=
YT_CLIENT_SECRET=
YT_REFRESH_TOKEN=
IG_USER_ID=
IG_ACCESS_TOKEN=
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
R2_PUBLIC_BASE_URL=
CHANNEL_NICHE=
```
