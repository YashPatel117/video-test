import {useEffect, useRef, useState} from 'react';

export const STAGES = ['topic', 'research', 'plan', 'assets', 'voice', 'captions', 'music', 'render', 'qa', 'upload', 'learn'] as const;
export type Stage = (typeof STAGES)[number];
export type StageState = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export type RenderJob = {label: string; composition: string; shortId?: string; totalFrames: number; renderedFrames: number; encodedFrames: number; state: string};
export type QaCheck = {name: string; level: 'ok' | 'warn' | 'error'; detail: string};

export type RunMeta = {channel: string; id: string; date: string; contentType: 'space' | 'history' | 'news' | 'society'; lang: 'en' | 'hi'; topicMode: 'auto' | 'manual'; topicInput?: string; createdAt: string};

export type RunState = {
  key: string;
  date: string;
  meta: RunMeta;
  live: boolean;
  /** Upload / publish started from the UI and still running. */
  job: {action: string; pid: number; startedAt: string} | null;
  lock: {pid: number; run: string; startedAt: string} | null;
  status: {state: 'idle' | 'running' | 'done' | 'failed'; current?: Stage; waiting?: string; startedAt?: string; endedAt?: string; stages: Partial<Record<Stage, {state: StageState; startedAt?: string; endedAt?: string; durationMs?: number; error?: string}>>};
  activity: Partial<Record<Stage, string>>;
  topic?: {topic: string; angle: string; why: string; pickedBy: string; source?: {title: string; source: string; url: string}; candidates: {title: string; source: string; score: number}[]};
  plan?: {
    error?: string;
    title: string;
    topic: string;
    format?: string;
    palette: string;
    voice: string;
    mood: string;
    thumbnailText: string;
    words: number;
    sceneCount: number;
    types: Record<string, number>;
    hook: string;
    shorts: {id: string; title: string; hook: string; scenes: number}[];
    scenes: {id: string; role: string; type: string; text?: string; chapter?: string; narration: string}[];
    sources: string[];
  };
  plannerAttempts: number;
  research?: {summary: string; facts: number; dates: number; quotes: number; disputed: string[]; storyBeats: string[]; sources: {title: string; url: string; publisher?: string}[]};
  assets?: {missing: string[]; credits: number; items: {scene: string; kind: 'video' | 'image'; file: string; provider: string; author: string; query: string; ai: boolean}[]};
  voice?: {voiceId: string; speed: number; lines: number; totalSec: number};
  captions?: {avg: number; low: {key: string; match: number}[]; sample: string[]};
  music?: {file: string; source: string; durationSec: number};
  render?: {updatedAt: string; current?: string; jobs: RenderJob[]};
  qa?: {ok: boolean; errors: number; warnings: number; files: Record<string, QaCheck[]>};
  upload?: {youtube: Record<string, {videoId: string; url: string; privacy: string; thumbnail?: string}>; instagram: Record<string, {permalink?: string}>};
  outputs: {name: string; size: number; mtime: number}[];
  learn: {
    updatedAt?: string;
    channel?: {last28: {views: number; minutesWatched: number; subsGained: number}};
    totalViews: number;
    videos: {date: string; key: string; kind: string; title: string; hook: string; format?: string; url: string; views: number; likes: number; viewPct?: number; ret25?: number}[];
    insights: string;
    insightsAt?: string;
  };
  log: string[];
  daemonOut: string[];
};

export type RunSummary = {
  key: string;
  date: string;
  channel: string;
  id: string;
  contentType: string;
  lang: string;
  topicMode: string;
  title: string;
  format?: string;
  state: string;
  hasThumb: boolean;
  youtube: Record<string, {videoId: string; url: string; privacy: string}>;
};
export type QueueInfo = {
  settings: {perDay: number; maxReview: number; minFreeGb: number};
  mix: {type: string; lang: string; count: number}[];
  items: {id: string; type: string; lang: string; topic?: string; title?: string; state: 'queued' | 'running' | 'done' | 'failed'; run?: string; error?: string; stage?: string; waiting?: string}[];
  stop?: 'finish' | 'now';
  hold?: string;
  runner: {pid: number} | null;
  waitingReview: number;
  /** Runs being worked on now, queued or started by hand. */
  active: string[];
};
export type ChannelInfo = {id: string; name: string; youtube: string; contentTypes: string[]; languages: string[]; youtubeConnected: boolean};
export type Stats = Record<string, {views: number; likes: number; comments: number}>;
export type SystemInfo = {
  schedule: string;
  channels: ChannelInfo[];
  defaultChannel: string;
  contentTypes: string[];
  languages: string[];
  disk: {free?: number; runs: number; cache: number};
  credentials: Record<string, boolean>;
  channel: string;
  today: string;
  /** null = unknown (YouTube not connected); false = reconnect needed to post comments. */
  commentPermission: boolean | null;
  comments: {lastRun?: string; replied: number; skipped: number; recent: {videoId: string; author: string; comment: string; action: string; reply?: string; reason?: string; at: string}[]};
  globalJobs: Record<string, {action: string; pid: number; startedAt: string}>;
};

/** URL of a file inside a run folder (run key = "channel/run-id"). */
export const media = (run: string, rel: string) => `/media/${run}/${rel.split('/').map(encodeURIComponent).join('/')}`;
export const TYPE_LABEL: Record<string, string> = {space: 'Space', history: 'History', news: 'News', society: 'Society'};
export const LANG_LABEL: Record<string, string> = {en: 'English', hi: 'हिन्दी'};
/** What each stage is called on screen. */
export const STEP: Record<Stage, string> = {
  topic: 'Topic', research: 'Research', plan: 'Script', assets: 'Images', voice: 'Voice', captions: 'Captions',
  music: 'Music', render: 'Render', qa: 'Quality check', upload: 'Upload', learn: 'Learn from views',
};
export const kind = (r: {contentType: string; lang: string}) => `${TYPE_LABEL[r.contentType] ?? r.contentType} · ${LANG_LABEL[r.lang] ?? r.lang}`;
export const gb = (b?: number) => (b === undefined ? '?' : `${(b / 1e9).toFixed(1)} GB`);
export const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** Live run state over Server-Sent Events (reconnects automatically). */
export function useRunState(run: string | undefined) {
  const [state, setState] = useState<RunState>();
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!run) return;
    setState(undefined);
    const es = new EventSource(`/api/events?run=${encodeURIComponent(run)}`);
    es.addEventListener('state', (e) => setState(JSON.parse((e as MessageEvent).data) as RunState));
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, [run]);
  return {state, connected};
}

export function usePoll<T>(url: string, ms: number): T | undefined {
  const [data, setData] = useState<T>();
  const urlRef = useRef(url);
  urlRef.current = url;
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch(urlRef.current)
        .then((r) => r.json() as Promise<T>)
        .then((d) => alive && setData(d))
        .catch(() => undefined);
    load();
    const t = setInterval(load, ms);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [url, ms]);
  return data;
}

export async function act(body: Record<string, unknown>): Promise<{ok: boolean; message: string; run?: string}> {
  const r = await fetch('/api/action', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  return (await r.json()) as {ok: boolean; message: string; run?: string};
}

export const readLocal = (k: string) => {
  try {
    return localStorage.getItem(k) ?? undefined;
  } catch {
    return undefined;
  }
};
export const writeLocal = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // private mode
  }
};
