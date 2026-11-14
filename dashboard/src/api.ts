import {useEffect, useRef, useState} from 'react';

export const STAGES = ['topic', 'plan', 'assets', 'voice', 'captions', 'music', 'render', 'qa', 'upload', 'learn'] as const;
export type Stage = (typeof STAGES)[number];
export type StageState = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export type RenderJob = {label: string; composition: string; shortId?: string; totalFrames: number; renderedFrames: number; encodedFrames: number; state: string};
export type QaCheck = {name: string; level: 'ok' | 'warn' | 'error'; detail: string};

export type RunState = {
  date: string;
  live: boolean;
  lock: {pid: number; date: string; startedAt: string} | null;
  status: {state: 'idle' | 'running' | 'done' | 'failed'; current?: Stage; startedAt?: string; endedAt?: string; stages: Partial<Record<Stage, {state: StageState; startedAt?: string; endedAt?: string; durationMs?: number; error?: string}>>};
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

export type RunSummary = {date: string; title: string; format?: string; state: string; hasThumb: boolean; youtube: Record<string, {videoId: string; url: string; privacy: string}>};
export type Stats = Record<string, {views: number; likes: number; comments: number}>;
export type SystemInfo = {
  schedule: string;
  disk: {free?: number; runs: number; cache: number};
  credentials: Record<string, boolean>;
  channel: string;
  niche: string;
  today: string;
};

export const media = (date: string, rel: string) => `/media/${date}/${rel.split('/').map(encodeURIComponent).join('/')}`;
export const gb = (b?: number) => (b === undefined ? '?' : `${(b / 1e9).toFixed(1)} GB`);
export const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** Live run state over Server-Sent Events (reconnects automatically). */
export function useRunState(date: string | undefined) {
  const [state, setState] = useState<RunState>();
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!date) return;
    setState(undefined);
    const es = new EventSource(`/api/events?date=${date}`);
    es.addEventListener('state', (e) => setState(JSON.parse((e as MessageEvent).data) as RunState));
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, [date]);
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

export async function act(body: Record<string, unknown>): Promise<{ok: boolean; message: string}> {
  const r = await fetch('/api/action', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  return (await r.json()) as {ok: boolean; message: string};
}
