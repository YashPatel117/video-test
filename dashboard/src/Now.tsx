import React, {useEffect, useRef} from 'react';
import {STEP, kind, type RunState, type Stats} from './api';
import {Preview} from './Preview';
import {Steps} from './Steps';

/** The one thing to do next with a finished video: upload it privately, then make it public. */
const NextAction: React.FC<{s: RunState; onAction: (b: Record<string, unknown>) => void}> = ({s, onAction}) => {
  const yt = Object.values(s.upload?.youtube ?? {});
  const expected = 1 + (s.plan?.shorts.length ?? 0);
  if (s.job) return <button disabled>{s.job.action === 'publish' ? 'Publishing…' : 'Uploading…'}</button>;
  if (s.live)
    return (
      <button className="danger" onClick={() => confirm('Stop this video? You can continue it later.') && onAction({action: 'stop'})}>
        Stop
      </button>
    );
  if (!s.outputs.some((o) => o.name.endsWith('.mp4'))) return null;
  return (
    <>
      {yt.length < expected && (
        <button className={yt.length ? '' : 'primary'} onClick={() => onAction({action: 'upload'})}>
          {yt.length ? 'Upload the rest' : 'Upload as private'}
        </button>
      )}
      {yt.length > 0 && yt.some((v) => v.privacy !== 'public') && (
        <button className="primary" onClick={() => confirm('Make these videos public on YouTube?') && onAction({action: 'publish'})}>
          Approve and publish
        </button>
      )}
    </>
  );
};

function headline(s: RunState): string {
  const at = s.status.current ? STEP[s.status.current].toLowerCase() : '';
  if (s.live) return s.status.waiting ? `Waiting for its turn (${at})` : `Working on ${at}`;
  const yt = Object.values(s.upload?.youtube ?? {});
  if (s.status.state === 'failed') return 'Stopped before it was finished';
  if (yt.length) return yt.every((v) => v.privacy === 'public') ? 'Public on YouTube' : 'Private on YouTube, waiting for your approval';
  if (s.outputs.some((o) => o.name === 'long.mp4')) return s.qa && !s.qa.ok ? 'Made, but the quality check found errors' : 'Ready, not uploaded';
  return 'Not finished';
}

/** One video: what it is, how far it is, and what you can do with it. */
export const Now: React.FC<{s: RunState; stats?: Stats; onAction: (b: Record<string, unknown>) => void}> = ({s, stats, onAction}) => {
  const log = useRef<HTMLPreElement>(null);
  useEffect(() => {
    // Braces matter: newer Chrome returns a promise from scrollTo, which React would take for a clean-up function.
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [s.log[s.log.length - 1]]);
  const chosen = s.topic && (s.topic.pickedBy !== 'score' || s.research);
  return (
    <>
      <header className="title">
        <div>
          <h1>{s.plan?.title ?? (chosen ? s.topic!.topic : (s.meta.topicInput ?? 'Choosing a topic'))}</h1>
          <p className="muted">
            {headline(s)} · {kind(s.meta)}
          </p>
        </div>
        <div className="actions">
          <NextAction s={s} onAction={onAction} />
        </div>
      </header>
      <div className="split">
        <Preview key={s.key} s={s} stats={stats} />
        <Steps key={`steps-${s.key}`} s={s} onAction={onAction} />
      </div>
      <details>
        <summary>Log</summary>
        <pre className="log" ref={log}>
          {s.log.map((l) => l.replace(/^\[(\d{4}-\d\d-\d\dT)?([\d:]+)[^\]]*\] (INFO )?/, '$2  ')).join('\n')}
        </pre>
      </details>
    </>
  );
};
