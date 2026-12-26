import {Player, type PlayerRef} from '@remotion/player';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {LongVideo, Short} from '../../remotion/src/compositions';
import {media, type RunState, type Stats} from './api';

type PlayerData = {plan: unknown; captions: unknown; brandName: string; fps: number; durations: {long: number; shorts: Record<string, number>}};

/**
 * Live render monitor: the in-browser Remotion Player runs the same composition code that the
 * renderer is rendering, and (in "follow" mode) jumps to the frame Chrome headless just rendered.
 * Off-render it can play the composition freely or the final MP4.
 */
export const Preview: React.FC<{s: RunState; stats?: Stats}> = ({s, stats}) => {
  const [data, setData] = useState<PlayerData>();
  const [err, setErr] = useState<string>();
  const [target, setTarget] = useState<string>('long');
  const ref = useRef<PlayerRef>(null);
  const planReady = s.status.stages.plan?.state === 'done';
  const voiceStamp = s.voice?.lines ?? 0;

  useEffect(() => {
    if (!planReady) return;
    // staticFile() in the compositions resolves media against this base → served from runs/<date>/.
    (window as unknown as {remotion_staticBase: string}).remotion_staticBase = `/media/${s.key}`;
    fetch(`/api/run/${s.key}/player`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        setData(j as PlayerData);
        setErr(undefined);
      })
      .catch((e) => setErr((e as Error).message));
  }, [s.key, planReady, voiceStamp, s.assets?.items.length, s.music?.durationSec]);

  const jobs = s.render?.jobs ?? [];
  const live = jobs.find((j) => j.state === 'rendering' || j.state === 'mastering');
  const rendering = Boolean(live && s.live);

  const isShort = target !== 'long';
  const mp4 = isShort ? `out/short-${target}.mp4` : 'out/long.mp4';
  const mp4Info = s.outputs.find((o) => o.name === mp4.slice(4));
  // The frame being rendered if this video is rendering now, else the finished file, else the unrendered draft.
  const follow = rendering && (live?.shortId ?? 'long') === target;
  const mode = follow ? 'follow' : mp4Info ? 'mp4' : 'composition';

  // Move on to the next video when its render starts.
  useEffect(() => {
    if (rendering && live) setTarget(live.shortId ?? 'long');
  }, [rendering, live?.label]);

  useEffect(() => {
    if (mode !== 'follow' || !live || !ref.current) return;
    ref.current.pause();
    ref.current.seekTo(Math.max(0, live.renderedFrames - 1));
  }, [live?.renderedFrames, mode]);

  const duration = data ? (isShort ? data.durations.shorts[target] : data.durations.long) : 0;
  const inputProps = useMemo(() => (data ? {plan: data.plan, captions: data.captions, brandName: data.brandName, shortId: isShort ? target : undefined} : {}), [data, target, isShort]);
  const pct = live ? Math.round((live.renderedFrames / Math.max(1, live.totalFrames)) * 100) : 0;

  const shorts = s.plan?.shorts.map((x) => x.id) ?? [];
  const title = isShort ? s.plan?.shorts.find((x) => x.id === target)?.title : undefined;
  const link = s.upload?.youtube?.[target];
  /** This one video's views, once it is public. */
  const views = (t: string) => {
    const v = s.upload?.youtube?.[t];
    const n = v?.privacy === 'public' ? stats?.[v.videoId]?.views : undefined;
    return n === undefined ? undefined : `${n.toLocaleString()} ${n === 1 ? 'view' : 'views'}`;
  };

  return (
    <section className="preview">
      <div className={`frame ${isShort ? 'tall' : ''}`}>
        {mode === 'mp4' && mp4Info ? (
          <video
            key={mp4 + mp4Info.mtime}
            src={`${media(s.key, mp4)}?v=${mp4Info.mtime}`}
            poster={!isShort && s.outputs.some((o) => o.name === 'thumbnail.jpg') ? media(s.key, 'out/thumbnail.jpg') : undefined}
            controls
            playsInline
            preload="metadata"
          />
        ) : data && duration > 0 ? (
          <Player
            key={`${s.key}-${target}`}
            ref={ref}
            component={(isShort ? Short : LongVideo) as React.ComponentType<Record<string, unknown>>}
            inputProps={inputProps as Record<string, unknown>}
            durationInFrames={duration}
            compositionWidth={isShort ? 1080 : 1920}
            compositionHeight={isShort ? 1920 : 1080}
            fps={data.fps}
            controls={!follow}
            acknowledgeRemotionLicense
            style={{width: '100%', height: '100%'}}
          />
        ) : (
          <p>{err ? `No preview: ${err}` : planReady ? 'Loading the preview…' : 'The preview appears when the script is ready.'}</p>
        )}
      </div>
      {follow && live && (
        <div className="progress" role="progressbar" aria-valuenow={pct}>
          <i style={{width: `${pct}%`}} />
          <span>
            {live.state === 'mastering' ? 'Finishing the sound' : 'Rendering'} · {pct}%
          </span>
        </div>
      )}
      {shorts.length > 0 && (
        <div className="seg">
          {['long', ...shorts].map((t, i) => (
            <button key={t} className={target === t ? 'on' : ''} onClick={() => setTarget(t)}>
              {i ? `Short ${i}` : 'Long video'}
              {views(t) && <small>{views(t)}</small>}
            </button>
          ))}
        </div>
      )}
      {(title || link) && (
        <p className="muted">
          {title}{' '}
          {link && (
            <a href={link.url} target="_blank" rel="noreferrer">
              {link.privacy === 'public' ? 'Watch on YouTube' : `On YouTube (${link.privacy})`}
            </a>
          )}
        </p>
      )}
    </section>
  );
};
