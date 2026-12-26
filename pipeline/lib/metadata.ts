/**
 * Upload metadata built from the plan + real render timings: YouTube title /
 * description (with chapters from actual scene start times + credits),
 * Shorts metadata and Instagram captions.
 */
import {FPS, layoutSegments, longSegments} from '../../remotion/src/lib/timeline';
import type {Plan} from '../schema';
import type {AssetsManifest} from './run';
import type {VideoResource} from './youtube';

const YT_DESC_MAX_BYTES = 5000;
/** YouTube category per content type: 28 Science & Technology, 27 Education, 25 News & Politics. */
const CATEGORY: Record<string, string> = {space: '28', history: '27', news: '25'};
const YT_TAGS_MAX_CHARS = 500;
const IG_CAPTION_MAX = 2200;

/** YouTube rejects "<" and ">" in titles and descriptions. */
const ytSafe = (s: string) => s.replace(/[<>]/g, '');
const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
const ts = (sec: number) => {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
};
const CHAPTER_LINE = /^\s*(?:\d+:)?\d{1,2}:\d{2}\s+(.+)$/;

/**
 * Chapter start times (s) from the real timeline, built from scenes' `chapter` field.
 * Plans without it get no chapters (timestamps guessed by the planner before voicing are wrong).
 */
export function chapters(plan: Plan): {sec: number; title: string}[] {
  const {timed} = layoutSegments(longSegments(plan), FPS);
  const start = (i: number) => Math.max(0, timed[i].from / FPS);
  const list: {i: number; title: string}[] = plan.scenes.flatMap((s, i) => (s.chapter ? [{i, title: s.chapter}] : []));
  if (!list.length) return [];
  if (list[0].i !== 0) list.unshift({i: 0, title: 'Intro'});
  // YouTube: first at 0:00, at least 3, each at least 10 s long.
  const out: {sec: number; title: string}[] = [];
  for (const c of list) {
    const sec = start(c.i);
    if (out.length && sec - out[out.length - 1].sec < 10) continue;
    out.push({sec, title: c.title.replace(/\*/g, '')});
  }
  return out.length >= 3 ? out : [];
}

/** Replaces the planner's chapter block (or inserts one before trailing hashtags). */
function withChapters(description: string, ch: {sec: number; title: string}[]): string {
  const lines = description.split('\n').filter((l) => !CHAPTER_LINE.test(l));
  const block = ch.map((c) => `${ts(c.sec)} ${c.title}`);
  const hdr = lines.findIndex((l) => /^\s*chapters\s*:?\s*$/i.test(l));
  if (hdr >= 0) {
    if (block.length) lines.splice(hdr + 1, 0, ...block);
    else lines.splice(hdr, 1);
  } else if (block.length) {
    const tagLine = lines.findIndex((l) => /^\s*#\w/.test(l));
    lines.splice(tagLine >= 0 ? tagLine : lines.length, 0, 'Chapters', ...block, '');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const usesAi = (assets?: AssetsManifest) => Object.values(assets?.items ?? {}).some((a) => a.ai);

/** The Supertonic licence (OpenRAIL-M) requires published output to be labelled as machine generated. */
const AI_VOICE = {en: 'The narration in this video is an AI-generated voice.', hi: 'इस वीडियो की आवाज़ AI से बनाई गई है। (AI-generated voice)'};

function fitTags(tags: string[]): string[] {
  const out: string[] = [];
  let len = 0;
  for (const t of tags.map((t) => t.replace(/[<>,]/g, '').trim()).filter(Boolean)) {
    // Tags with spaces count their quotes too.
    const cost = t.length + (t.includes(' ') ? 2 : 0) + (out.length ? 1 : 0);
    if (len + cost > YT_TAGS_MAX_CHARS) break;
    out.push(t);
    len += cost;
  }
  return out;
}

export function longVideoResource(plan: Plan, assets?: AssetsManifest): VideoResource {
  let desc = withChapters(ytSafe(plan.long.description), chapters(plan));
  const ai = usesAi(assets);
  desc += `\n\n${AI_VOICE[plan.language]}`;
  if (ai) desc += '\n\nSome images in this video are AI-generated illustrations.';
  const credits = (assets?.credits ?? []).map(ytSafe);
  if (credits.length) {
    let block = `\n\nCredits\n${credits.join('\n')}`;
    // Keep within YouTube's 5,000-byte limit: drop individual credit lines (the summary lines stay first).
    while (bytes(desc + block) > YT_DESC_MAX_BYTES && credits.length > 2) {
      credits.pop();
      block = `\n\nCredits\n${credits.join('\n')}\n(more credits available on request)`;
    }
    desc += block;
  }
  while (bytes(desc) > YT_DESC_MAX_BYTES) desc = desc.slice(0, -100);
  return {
    snippet: {
      title: ytSafe(plan.long.title).slice(0, 100),
      description: desc,
      tags: fitTags(plan.long.tags),
      categoryId: CATEGORY[plan.contentType] ?? '28',
      defaultLanguage: plan.language,
      defaultAudioLanguage: plan.language,
    },
    status: {privacyStatus: 'private', selfDeclaredMadeForKids: false, containsSyntheticMedia: ai, embeddable: true},
  };
}

const footageLine = (assets?: AssetsManifest) => {
  const providers = new Set(Object.values(assets?.items ?? {}).map((a) => a.provider));
  const parts = [
    providers.has('nasa') ? 'NASA (NASA does not endorse this video)' : '',
    providers.has('commons') ? 'Wikimedia Commons' : '',
    providers.has('met') ? 'The Met Open Access' : '',
    providers.has('openverse') ? 'Openverse (CC)' : '',
  ].filter(Boolean);
  return parts.length ? `Footage: ${parts.join(', ')}. Full credits in the long video's description.` : '';
};

export function shortVideoResource(plan: Plan, shortId: string, longVideoId: string | undefined, assets?: AssetsManifest): VideoResource {
  const sh = plan.shorts.find((s) => s.id === shortId)!;
  const title = ytSafe(sh.title);
  const desc = [ytSafe(sh.caption), longVideoId ? `Full video: https://youtu.be/${longVideoId}` : '', AI_VOICE[plan.language], footageLine(assets), '#Shorts'].filter(Boolean).join('\n\n');
  return {
    snippet: {
      title: (title.length + 8 <= 100 ? `${title} #Shorts` : title).slice(0, 100),
      description: desc.slice(0, 4900),
      tags: fitTags(plan.long.tags),
      categoryId: CATEGORY[plan.contentType] ?? '28',
      defaultLanguage: plan.language,
      defaultAudioLanguage: plan.language,
    },
    status: {privacyStatus: 'private', selfDeclaredMadeForKids: false, containsSyntheticMedia: usesAi(assets), embeddable: true},
  };
}

export function reelCaption(plan: Plan, shortId: string, assets?: AssetsManifest): string {
  const sh = plan.shorts.find((s) => s.id === shortId)!;
  let caption = [sh.caption, AI_VOICE[plan.language], footageLine(assets).replace("the long video's description", 'our YouTube video')].filter(Boolean).join('\n\n');
  // Instagram: max 30 hashtags, 2,200 characters.
  let n = 0;
  caption = caption.replace(/#\w+/g, (h) => (++n > 30 ? '' : h));
  return caption.slice(0, IG_CAPTION_MAX);
}

export const reelUsesAi = usesAi;
