import {Player, type PlayerRef} from '@remotion/player';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {LongVideo, Short} from '../../remotion/src/compositions';
import {media, type RunState} from './api';

type PlayerData = {plan: unknown; captions: unknown; brandName: string; fps: number; durations: {long: number; shorts: Record<string, number>}};

/**
 * Live render monitor: the in-browser Remotion Player runs the same composition code that the
 * renderer is rendering, and (in "follow" mode) jumps to the frame Chrome headless just rendered.
 * Off-render it can play the composition freely or the final MP4.
 */
export const RenderMonitor: React.FC<{s: RunState}> = ({s}) => {
  const [data, setData] = useState<PlayerData>();
  const [err, setErr] = useState<string>();
  const [target, setTarget] = useState<string>('long');
  const [mode, setMode] = useState<'follow' | 'composition' | 'mp4'>('follow');
  const ref = useRef<PlayerRef>(null);
  const planReady = s.status.stages.plan?.state === 'done';
  const voiceStamp = s.voice?.lines ?? 0;

  useEffect(() => {
    if (!planReady) return;
    // staticFile() in the compositions resolves media against this base → served from runs/<date>/.
    (window as unknown as {remotion_staticBase: string}).remotion_staticBase = `/media/${s.date}`;
    fetch(`/api/run/${s.date}/player`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        setData(j as PlayerData);
        setErr(undefined);
      })
      .catch((e) => setErr((e as Error).message));
  }, [s.date, planReady, voiceStamp, s.assets?.items.length, s.music?.durationSec]);

  const jobs = s.render?.jobs ?? [];
  const live = jobs.find((j) => j.state === 'rendering' || j.state === 'mastering');
  const rendering = Boolean(live && s.live);

  // Follow the job being rendered.
  useEffect(() => {
    if (rendering && mode === 'follow' && live) setTarget(live.shortId ?? 'long');
  }, [rendering, live?.label, mode]);

  useEffect(() => {
    if (mode !== 'follow' || !live || !ref.current) return;
    ref.current.pause();
    ref.current.seekTo(Math.max(0, live.renderedFrames - 1));
  }, [live?.renderedFrames, mode]);

  const isShort = target !== 'long';
  const duration = data ? (isShort ? data.durations.shorts[target] : data.durations.long) : 0;
  const inputProps = useMemo(() => (data ? {plan: data.plan, captions: data.captions, brandName: data.brandName, shortId: isShort ? target : undefined} : {}), [data, target, isShort]);
  const mp4 = isShort ? `out/short-${target}.mp4` : 'out/long.mp4';
  const mp4Info = s.outputs.find((o) => o.name === mp4.slice(4));
  const pct = live ? Math.round((live.renderedFrames / Math.max(1, live.totalFrames)) * 100) : 0;

  return (
    <div className="card">
      <h3>
        {rendering ? <span className="rec">●</span> : '◼'} Render monitor
      </h3>
      <div className="seg">
        {['long', ...(data ? Object.keys(data.durations.shorts) : [])].map((t) => (
          <button key={t} className={target === t ? 'on' : ''} onClick={() => setTarget(t)}>
            {t}
          </button>
        ))}
        <span className="spacer" style={{flex: 1}} />
        {(['follow', 'composition', 'mp4'] as const).map((m) => (
          <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)} title={m === 'follow' ? 'jump to the frame being rendered' : m === 'composition' ? 'play the live Remotion composition' : 'play the finished file'}>
            {m}
          </button>
        ))}
      </div>
      <div className="monitor" style={{aspectRatio: isShort ? '9 / 16' : '16 / 9', maxHeight: isShort ? 520 : undefined, margin: isShort ? '0 auto' : undefined}}>
        {mode !== 'mp4' && data && duration > 0 && (
          <>
            <div className="hud">
              {rendering && mode === 'follow' && live
                ? `RENDERING ${live.label} · frame ${live.renderedFrames}/${live.totalFrames} · ${pct}%${live.state === 'mastering' ? ' · mastering audio' : ''}`
                : `composition · ${(duration / data.fps).toFixed(1)} s · ${isShort ? '1080×1920' : '1920×1080'}`}
            </div>
            <Player
              key={`${s.date}-${target}`}
              ref={ref}
              component={(isShort ? Short : LongVideo) as React.ComponentType<Record<string, unknown>>}
              inputProps={inputProps as Record<string, unknown>}
              durationInFrames={duration}
              compositionWidth={isShort ? 1080 : 1920}
              compositionHeight={isShort ? 1920 : 1080}
              fps={data.fps}
              controls={mode !== 'follow' || !rendering}
              acknowledgeRemotionLicense
              style={{width: '100%', height: '100%'}}
            />
          </>
        )}
        {mode === 'mp4' &&
          (mp4Info ? (
            <video key={mp4 + mp4Info.mtime} src={`${media(s.date, mp4)}?v=${mp4Info.mtime}`} controls style={{width: '100%', height: '100%'}} />
          ) : (
            <div className="hud">not rendered yet</div>
          ))}
        {mode !== 'mp4' && !data && <div className="hud">{err ? `player: ${err}` : planReady ? 'loading composition…' : 'waiting for the plan'}</div>}
      </div>
      <div style={{marginTop: 10}}>
        {jobs.map((j) => {
          const p = Math.round((j.renderedFrames / Math.max(1, j.totalFrames)) * 100);
          return (
            <div key={j.label} className="prog">
              <span>{j.label}</span>
              <div className="bar">
                <i className={j.state === 'mastering' ? 'mastering' : ''} style={{width: `${p}%`}} />
              </div>
              <span className="muted">
                {j.state === 'done' ? 'done' : !s.live ? 'stopped' : j.state === 'mastering' ? 'mastering' : j.state === 'pending' ? 'queued' : `${p}%`}
              </span>
            </div>
          );
        })}
        {!jobs.length && <div className="muted">No render yet for this run.</div>}
      </div>
    </div>
  );
};
