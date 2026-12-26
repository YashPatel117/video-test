import React from 'react';
import {gb, kind, media, usePoll, type RunSummary, type Stats, type SystemInfo} from './api';
import {Markdown} from './Steps';

const STATE: Record<string, string> = {running: 'Being made', failed: 'Failed', done: 'Ready', idle: 'Not started'};

/** Every video with its views; comments, insights and the computer's state folded away below. */
export const Library: React.FC<{onOpen: (run: string) => void; onAction: (b: Record<string, unknown>) => void; insights?: string; channel?: string; sys?: SystemInfo}> = ({onOpen, onAction, insights, channel, sys}) => {
  const data = usePoll<{runs: RunSummary[]; stats: Stats & {error?: string}}>(`/api/runs${channel ? `?channel=${channel}` : ''}`, 60_000);
  if (!data) return <p className="muted">Loading…</p>;
  const views = (r: RunSummary) => Object.values(r.youtube).reduce((n, v) => n + (data.stats[v.videoId]?.views ?? 0), 0);
  const likes = data.runs.reduce((n, r) => n + Object.values(r.youtube).reduce((m, v) => m + (data.stats[v.videoId]?.likes ?? 0), 0), 0);
  const comments = sys?.comments;
  const ch = sys?.channels.find((c) => c.id === channel);
  return (
    <>
      <h1>Library</h1>
      <dl className="figures">
        <div>
          <dd>{data.runs.reduce((n, r) => n + views(r), 0).toLocaleString()}</dd>
          <dt>views</dt>
        </div>
        <div>
          <dd>{likes.toLocaleString()}</dd>
          <dt>likes</dt>
        </div>
        <div>
          <dd>{data.runs.length}</dd>
          <dt>videos</dt>
        </div>
      </dl>
      {data.stats.error && <p className="qa-error">YouTube numbers are not available: {String(data.stats.error)}</p>}
      <ul className="rows">
        {data.runs.map((r) => {
          const privacy = r.youtube.long?.privacy;
          return (
            <li key={r.key}>
              <button className="item" onClick={() => onOpen(r.key)}>
                {r.hasThumb ? <img src={media(r.key, 'out/thumbnail.jpg')} alt="" /> : <i className="nothumb" />}
                <span>
                  <b>{r.title || 'Choosing a topic'}</b>
                  <small>
                    {kind(r)} · {r.date}
                  </small>
                </span>
                <span className="end">
                  {privacy === 'public' ? `${views(r).toLocaleString()} views` : privacy ? 'Private' : (STATE[r.state] ?? r.state)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {comments && (
        <details>
          <summary>Comments · {comments.replied} replied</summary>
          <div className="actions">
            {sys?.commentPermission === false ? (
              <button onClick={() => onAction({action: 'reconnect', channel})}>{sys.globalJobs.__reconnect ? 'Waiting for sign-in…' : 'Reconnect YouTube to reply'}</button>
            ) : (
              <button disabled={!ch?.youtubeConnected || Boolean(sys?.globalJobs.__comments)} onClick={() => confirm('Post replies to every unanswered comment?') && onAction({action: 'comments', channel})}>
                {sys?.globalJobs.__comments ? 'Replying…' : 'Reply to new comments'}
              </button>
            )}
          </div>
          <div className="list">
            {comments.recent.map((c, i) => (
              <div key={i} className="it">
                <b>{c.author}</b> {c.comment}
                <small>
                  {c.action === 'replied' ? `Replied: ${c.reply}` : `Skipped: ${c.reason}`} ·{' '}
                  <a href={`https://www.youtube.com/watch?v=${c.videoId}`} target="_blank" rel="noreferrer">
                    video
                  </a>
                </small>
              </div>
            ))}
          </div>
        </details>
      )}
      {insights !== undefined && (
        <details>
          <summary>What works on this channel</summary>
          <Markdown md={insights} />
        </details>
      )}
      <details>
        <summary>This computer</summary>
        <div className="kv">
          <b>Free disk space</b>
          <span>{gb(sys?.disk.free)}</span>
          <b>YouTube</b>
          <span>{ch?.youtubeConnected ? 'connected' : 'not connected'}</span>
          <b>AI images</b>
          <span>{sys?.credentials.cloudflareAi ? 'connected' : 'not connected'}</span>
        </div>
      </details>
    </>
  );
};
