/**
 * Cloudflare R2 (S3 API) — temporary public URL for Instagram's video_url.
 * Only needed with Instagram Login (graph.instagram.com); Facebook Login apps
 * upload the file directly (resumable) and skip R2.
 *
 * Docs (checked 2026-11-14): https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/
 * Uses a presigned GET URL (1 h), so the bucket can stay private. If R2_PUBLIC_BASE_URL
 * (r2.dev or custom domain) is set, that public URL is used instead.
 */
import {DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client} from '@aws-sdk/client-s3';
import {getSignedUrl} from '@aws-sdk/s3-request-presigner';
import fs from 'node:fs';
import {env} from './env';

export const r2Configured = () => Boolean(env('R2_ACCOUNT_ID') && env('R2_ACCESS_KEY_ID') && env('R2_SECRET_ACCESS_KEY') && env('R2_BUCKET'));

let client: S3Client | undefined;
const s3 = () =>
  (client ??= new S3Client({
    region: 'auto',
    endpoint: `https://${env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
    credentials: {accessKeyId: env('R2_ACCESS_KEY_ID') ?? '', secretAccessKey: env('R2_SECRET_ACCESS_KEY') ?? ''},
  }));

/** Uploads `file` as `key` and returns a URL Instagram can fetch. */
export async function putPublic(file: string, key: string): Promise<string> {
  const Bucket = env('R2_BUCKET')!;
  await s3().send(new PutObjectCommand({Bucket, Key: key, Body: fs.readFileSync(file), ContentType: 'video/mp4'}));
  const base = env('R2_PUBLIC_BASE_URL');
  if (base) return `${base.replace(/\/+$/, '')}/${key.split('/').map(encodeURIComponent).join('/')}`;
  return getSignedUrl(s3(), new GetObjectCommand({Bucket, Key: key}), {expiresIn: 3600});
}

export async function remove(key: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({Bucket: env('R2_BUCKET')!, Key: key}));
}
