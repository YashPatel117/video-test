import React, {useEffect, useState} from 'react';
import {LANG_LABEL, TYPE_LABEL, type QueueInfo} from './api';

/** Continuous runs: the list, the repeating mix and start / stop. */
export const QueuePage: React.FC<{q?: QueueInfo; onAction: (body: Record<string, unknown>) => Promise<void>; onOpen: (run: string) => void}> = ({q, onAction, onOpen}) => {
  const [mix, setMix] = useState<string>();
  const [perDay, setPerDay] = useState<string>();
  const saved = q?.mix.map((m) => `${m.type}:${m.lang}:${m.count}`).join(',') ?? '';
  useEffect(() => setMix(undefined), [saved]);
  useEffect(() => setPerDay(undefined), [q?.settings.perDay]);
  if (!q) return <div className="page muted">connecting…</div>;
  const chip = {queued: 'idle', running: 'running', done: 'done', failed: 'failed'};
  return (
    <div className="page">
      <div className="card" style={{marginBottom: 16}}>
        <h3>
          Continuous runs
          <span className={`chip ${q.runner ? 'running' : 'idle'}`}>{q.runner ? (q.stop ? 'stopping' : 'running') : 'stopped'}</span>
        </h3>
        <p className="muted">One video uses the CPU at a time; the next ones get their research, script and images meanwhile.</p>
        {q.hold && <p className="qa-warn">Waiting: {q.hold}</p>}
        <div className="actions">
          {q.runner ? (
            <>
              <button disabled={Boolean(q.stop)} onClick={() => onAction({action: 'queue-stop'})}>
                stop after current videos
              </button>
              <button className="danger" disabled={q.stop === 'now'} onClick={() => confirm('Stop the queue and the videos it is making? They continue at the next start.') && onAction({action: 'queue-stop', now: true})}>
                ■ stop now
              </button>
            </>
          ) : (
            <button className="primary" disabled={!q.mix.length && !q.items.some((i) => i.state === 'queued')} onClick={() => onAction({action: 'queue-start'})}>
              ▶ start queue
            </button>
          )}
        </div>
        <label className="field">
          <span>Repeat this mix (type:language:count, or empty for none)</span>
          <input className="text" value={mix ?? saved} placeholder="society:hi:2,history:hi:1" onChange={(e) => setMix(e.target.value)} />{' '}
          <button disabled={mix === undefined || mix === saved} onClick={() => onAction({action: 'queue-mix', mix})}>
            save
          </button>
        </label>
        <label className="field">
          <span>New videos per day</span>
          <input className="text" style={{width: 80}} type="number" min={1} max={24} value={perDay ?? q.settings.perDay} onChange={(e) => setPerDay(e.target.value)} />{' '}
          <button disabled={perDay === undefined || Number(perDay) === q.settings.perDay} onClick={() => onAction({action: 'queue-set', perDay: Number(perDay)})}>
            save
          </button>
        </label>
        <p className="muted">
          {q.waitingReview} waiting for your approval; the queue pauses at {q.settings.maxReview}.
        </p>
      </div>
      <div className="card" style={{overflowX: 'auto'}}>
        <h3>
          Videos
          <span style={{flex: 1}} />
          {q.items.some((i) => i.state === 'done') && <button onClick={() => onAction({action: 'queue-clear'})}>clear finished</button>}
        </h3>
        {!q.items.length && <p className="muted">The list is empty. Use “+ new run” → “add to queue”.</p>}
        {q.items.length > 0 && (
          <table>
            <tbody>
              {q.items.map((i) => (
                <tr key={i.id}>
                  <td>
                    <span className={`chip ${chip[i.state]}`}>{i.state}</span>
                  </td>
                  <td>
                    {TYPE_LABEL[i.type] ?? i.type} · {LANG_LABEL[i.lang] ?? i.lang}
                    <div className="muted">{i.topic ?? 'auto topic'}</div>
                  </td>
                  <td>
                    {i.stage && `${i.stage}${i.waiting ? ' — waiting for its turn' : ''}`}
                    {i.error && <span className="qa-error">{i.error}</span>}
                  </td>
                  <td>
                    {i.run && <button onClick={() => onOpen(i.run!)}>open</button>}{' '}
                    {i.state === 'failed' && <button onClick={() => onAction({action: 'queue-retry', id: i.id})}>retry</button>}{' '}
                    {i.state !== 'running' && <button onClick={() => onAction({action: 'queue-remove', id: i.id})}>remove</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
