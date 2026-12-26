import React, {useState} from 'react';
import {LANG_LABEL, STEP, TYPE_LABEL, type ChannelInfo, type QueueInfo, type Stage} from './api';

const STATE = {queued: 'Next', running: 'Being made', done: 'Done', failed: 'Set aside'};

/** Videos one after another: the list, what repeats, and start / stop. */
export const Queue: React.FC<{q?: QueueInfo; ch?: ChannelInfo; onAction: (body: Record<string, unknown>) => Promise<void>; onOpen: (run: string) => void; onNew: () => void}> = ({q, ch, onAction, onOpen, onNew}) => {
  const [type, setType] = useState('society');
  const [lang, setLang] = useState('hi');
  if (!q) return <p className="muted">Loading…</p>;
  const saveMix = (mix: QueueInfo['mix']) => onAction({action: 'queue-mix', mix: mix.map((m) => `${m.type}:${m.lang}:${m.count}`).join(',')});
  const change = (i: number, by: number) => saveMix(q.mix.map((m, j) => (j === i ? {...m, count: Math.min(10, m.count + by)} : m)).filter((m) => m.count > 0));
  const add = () => {
    const i = q.mix.findIndex((m) => m.type === type && m.lang === lang);
    return i >= 0 ? change(i, 1) : saveMix([...q.mix, {type, lang, count: 1}]);
  };
  const waiting = q.items.some((i) => i.state === 'queued');
  return (
    <>
      <header className="title">
        <div>
          <h1>Queue</h1>
          <p className="muted">{q.hold ? `Waiting: ${q.hold}` : q.runner ? (q.stop ? 'Stopping' : 'Running') : 'Stopped'}</p>
        </div>
        <div className="actions">
          {q.runner ? (
            <>
              <button disabled={Boolean(q.stop)} onClick={() => onAction({action: 'queue-stop'})}>
                Finish current, then stop
              </button>
              <button className="danger" disabled={q.stop === 'now'} onClick={() => confirm('Stop now? The videos continue at the next start.') && onAction({action: 'queue-stop', now: true})}>
                Stop now
              </button>
            </>
          ) : (
            <button className="primary" disabled={!q.mix.length && !waiting} onClick={() => onAction({action: 'queue-start'})}>
              Start queue
            </button>
          )}
        </div>
      </header>

      <ul className="rows">
        {q.items.map((i) => (
          <li key={i.id} className="item">
            <span>
              <b>{i.title || i.topic || 'Automatic topic'}</b>
              <small>
                {TYPE_LABEL[i.type] ?? i.type} · {LANG_LABEL[i.lang] ?? i.lang}
              </small>
            </span>
            <span className="end">
              {i.stage ? `${STEP[i.stage as Stage]}${i.waiting ? ', waiting' : ''}` : STATE[i.state]}
              {i.error && <small className="qa-error">{i.error}</small>}
            </span>
            <span className="actions">
              {i.run && <button onClick={() => onOpen(i.run!)}>Open</button>}
              {i.state === 'failed' && <button onClick={() => onAction({action: 'queue-retry', id: i.id})}>Try again</button>}
              {i.state !== 'running' && <button onClick={() => onAction({action: 'queue-remove', id: i.id})}>Remove</button>}
            </span>
          </li>
        ))}
      </ul>
      {!q.items.length && (
        <p className="muted">
          Nothing in the queue. <button onClick={onNew}>Add a video</button>
        </p>
      )}
      {q.items.filter((i) => i.state === 'done').length > 1 && <button onClick={() => onAction({action: 'queue-clear'})}>Clear finished</button>}

      <h2>Keep repeating</h2>
      <p className="muted">When the queue is empty, these are added again.</p>
      <ul className="rows">
        {q.mix.map((m, i) => (
          <li key={i} className="item">
            <span>
              <b>
                {TYPE_LABEL[m.type]} · {LANG_LABEL[m.lang]}
              </b>
            </span>
            <span className="stepper">
              <button aria-label="one less" onClick={() => change(i, -1)}>
                −
              </button>
              <output>{m.count}</output>
              <button aria-label="one more" onClick={() => change(i, 1)}>
                +
              </button>
            </span>
          </li>
        ))}
      </ul>
      <div className="actions">
        <select aria-label="content type" value={type} onChange={(e) => setType(e.target.value)}>
          {(ch?.contentTypes ?? Object.keys(TYPE_LABEL)).map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t] ?? t}
            </option>
          ))}
        </select>
        <select aria-label="language" value={lang} onChange={(e) => setLang(e.target.value)}>
          {(ch?.languages ?? Object.keys(LANG_LABEL)).map((l) => (
            <option key={l} value={l}>
              {LANG_LABEL[l] ?? l}
            </option>
          ))}
        </select>
        <button onClick={add}>Add to repeat</button>
      </div>

      <h2>Limits</h2>
      <div className="rows">
        <div className="item">
          <span>
            <b>New videos a day</b>
            <small>
              {q.waitingReview} waiting for your approval; the queue pauses at {q.settings.maxReview}
            </small>
          </span>
          <span className="stepper">
            <button aria-label="one less" disabled={q.settings.perDay <= 1} onClick={() => onAction({action: 'queue-set', perDay: q.settings.perDay - 1})}>
              −
            </button>
            <output>{q.settings.perDay}</output>
            <button aria-label="one more" disabled={q.settings.perDay >= 24} onClick={() => onAction({action: 'queue-set', perDay: q.settings.perDay + 1})}>
              +
            </button>
          </span>
        </div>
      </div>
    </>
  );
};
