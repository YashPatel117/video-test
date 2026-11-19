/**
 * YouTube comments (Data API v3). Needs the youtube.force-ssl scope (reconnect once after it was added).
 * Docs (checked 2026-11-15): commentThreads.list (1 unit / page), comments.insert (50 units; reply =
 * snippet.parentId + snippet.textOriginal), commentThreads.insert (top-level comment, 50 units).
 */
import {accessToken} from './youtube';

const API = 'https://www.googleapis.com/youtube/v3';

async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {...init, headers: {Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json', ...(init.headers ?? {})}});
  const body = (await res.json().catch(() => ({}))) as T & {error?: {message?: string; errors?: {reason?: string}[]}};
  if (!res.ok) {
    const reason = body.error?.errors?.[0]?.reason ?? '';
    const hint = res.status === 403 && /insufficient|scope/i.test(`${reason} ${body.error?.message}`) ? ' — reconnect YouTube (dashboard button) to grant the comment permission' : '';
    throw new Error(`YouTube comments ${res.status} ${reason}: ${body.error?.message ?? ''}${hint}`);
  }
  return body;
}

export async function myChannelId(): Promise<string> {
  const j = await call<{items?: {id: string}[]}>(`${API}/channels?part=id&mine=true`);
  if (!j.items?.[0]) throw new Error('no YouTube channel on this account');
  return j.items[0].id;
}

export type Thread = {
  threadId: string;
  commentId: string;
  videoId: string;
  author: string;
  authorChannelId?: string;
  text: string;
  publishedAt: string;
  likeCount: number;
  /** True if the channel already replied in this thread. */
  answered: boolean;
};

type ApiThread = {
  id: string;
  snippet: {
    videoId?: string;
    totalReplyCount: number;
    topLevelComment: {id: string; snippet: {authorDisplayName: string; authorChannelId?: {value: string}; textOriginal: string; publishedAt: string; likeCount: number}};
  };
  replies?: {comments: {snippet: {authorChannelId?: {value: string}}}[]};
};

/** Recent top-level comments on all of the channel's videos (newest first), with "answered" computed. */
export async function recentThreads(channelId: string, maxPages = 5): Promise<Thread[]> {
  const out: Thread[] = [];
  let page: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const q = new URLSearchParams({part: 'snippet,replies', allThreadsRelatedToChannelId: channelId, maxResults: '100', order: 'time', textFormat: 'plainText'});
    if (page) q.set('pageToken', page);
    const j = await call<{items?: ApiThread[]; nextPageToken?: string}>(`${API}/commentThreads?${q}`);
    for (const t of j.items ?? []) {
      const top = t.snippet.topLevelComment.snippet;
      const fromUs = top.authorChannelId?.value === channelId;
      const weReplied = (t.replies?.comments ?? []).some((c) => c.snippet.authorChannelId?.value === channelId);
      if (fromUs || !t.snippet.videoId) continue;
      out.push({
        threadId: t.id,
        commentId: t.snippet.topLevelComment.id,
        videoId: t.snippet.videoId,
        author: top.authorDisplayName,
        authorChannelId: top.authorChannelId?.value,
        text: top.textOriginal,
        publishedAt: top.publishedAt,
        likeCount: top.likeCount,
        // replies[] holds at most a few replies; more than that and none of ours visible → treat as unanswered.
        answered: weReplied,
      });
    }
    page = j.nextPageToken;
    if (!page) break;
  }
  return out;
}

export async function reply(parentId: string, text: string): Promise<string> {
  const j = await call<{id: string}>(`${API}/comments?part=snippet`, {method: 'POST', body: JSON.stringify({snippet: {parentId, textOriginal: text}})});
  return j.id;
}

/** Top-level comment by the channel (e.g. on a Short: "Full video → link"). Pinning is not available in the API. */
export async function comment(videoId: string, text: string): Promise<string> {
  const j = await call<{id: string}>(`${API}/commentThreads?part=snippet`, {
    method: 'POST',
    body: JSON.stringify({snippet: {videoId, topLevelComment: {snippet: {textOriginal: text}}}}),
  });
  return j.id;
}
