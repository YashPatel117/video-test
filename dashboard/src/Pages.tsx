import React from 'react';
import {LANG_LABEL, TYPE_LABEL, media, usePoll, type RunState, type RunSummary, type Stats, type SystemInfo} from './api';
import {Markdown} from './Panel';

/**
 * The two YouTube buttons: upload (private) and approve & publish (public). One job at a time per run;
 * while it runs the button shows its state (the server tracks it).
 */
export const YouTubeButtons: React.FC<{s: RunState; onAction: (b: Record<string, unknown>) => void}> = ({s, onAction}) => {
  const yt = s.upload?.youtube ?? {};
  const expected = 1 + (s.plan?.shorts.length ?? 0);
  const uploaded = Object.keys(yt).length;
  const allUploaded = uploaded >= expected;
  const allPublic = uploaded > 0 && Object.values(yt).every((v) => v.privacy === 'public');
  const rendered = s.outputs.some((o) => o.name.endsWith('.mp4'));
  const busy = Boolean(s.job) || s.live;
  const working = s.job?.action === 'publish' ? '⏳ publishing…' : s.job ? '⏳ uploading…' : undefined;
  return (
    <div className="actions" style={{marginTop: 0}}>
      <button
        disabled={busy || !rendered || allUploaded}
        onClick={() => onAction({action: 'upload'})}
        title="upload the long video, thumbnail and Shorts to YouTube as PRIVATE"
      >
        {s.job?.action === 'upload' ? working : allUploaded ? `⬆ uploaded (${uploaded}/${expected})` : uploaded ? `⬆ upload the rest (${uploaded}/${expected})` : '⬆ upload to YouTube (private)'}
      </button>
      <button
        className="primary"
        disabled={busy || !uploaded || allPublic}
        onClick={() => confirm('Make these videos PUBLIC on YouTube?') && onAction({action: 'publish'})}
        title="make the uploaded videos public (and post Instagram Reels when set up)"
      >
        {s.job?.action === 'publish' ? working : allPublic ? '✓ published' : '✓ approve & publish'}
      </button>
    </div>
  );
};

/** Review queue: watch everything, then upload / approve (publish) in one click each. */
export const Review: React.FC<{s: RunState; onAction: (b: Record<string, unknown>) => void}> = ({s, onAction}) => {
  const vids = s.outputs.filter((o) => o.name.endsWith('.mp4'));
  const yt = s.upload?.youtube ?? {};
  const thumb = s.outputs.find((o) => o.name === 'thumbnail.jpg');
  return (
    <>
      <div className="page" style={{display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap'}}>
        <div>
          <div className="stat">{s.plan?.title ?? '—'}</div>
          <div className="muted">
            QA: {s.qa ? (s.qa.ok ? `pass (${s.qa.warnings} warnings)` : `${s.qa.errors} errors`) : 'not run'} · YouTube:{' '}
            {Object.keys(yt).length ? Object.values(yt).map((v) => v.privacy).join(', ') : 'not uploaded'}
          </div>
        </div>
        <span className="spacer" />
        <YouTubeButtons s={s} onAction={onAction} />
      </div>
      <div className="review">
        {vids.map((v) => {
          const key = v.name === 'long.mp4' ? 'long' : v.name.replace(/^short-|\.mp4$/g, '');
          const meta = key === 'long' ? s.plan?.title : s.plan?.shorts.find((x) => x.id === key)?.title;
          return (
            <div key={v.name} className={`card ${key === 'long' ? '' : 'short'}`}>
              <h3>{key}</h3>
              <video src={`${media(s.key, `out/${v.name}`)}?v=${v.mtime}`} controls preload="metadata" poster={key === 'long' && thumb ? `${media(s.key, 'out/thumbnail.jpg')}?v=${thumb.mtime}` : undefined} />
              <p>{meta}</p>
              {yt[key] && (
                <a href={yt[key].url} target="_blank" rel="noreferrer">
                  {yt[key].url}
                </a>
              )}
              <p className="muted">{(v.size / 1e6).toFixed(0)} MB</p>
            </div>
          );
        })}
        {!vids.length && <p className="muted">Nothing rendered yet for {s.key}.</p>}
      </div>
    </>
  );
};

/** History + YouTube views per video. */
export const History: React.FC<{onOpen: (run: string) => void; insights?: string; channel?: string; comments?: SystemInfo['comments']}> = ({onOpen, insights, channel, comments}) => {
  const data = usePoll<{runs: RunSummary[]; stats: Stats & {error?: string}}>(`/api/runs${channel ? `?channel=${channel}` : ''}`, 60_000);
  if (!data) return <div className="page muted">loading…</div>;
  const stat = (id?: string) => (id && data.stats[id] ? data.stats[id] : undefined);
  const totals = data.runs.reduce(
    (t, r) => {
      for (const v of Object.values(r.youtube)) {
        const s = stat(v.videoId);
        if (s) {
          t.views += s.views;
          t.likes += s.likes;
        }
      }
      return t;
    },
    {views: 0, likes: 0},
  );
  return (
    <div className="page">
      <div style={{display: 'flex', gap: 30, marginBottom: 16}}>
        <div>
          <div className="stat">{data.runs.length}</div>
          <div className="muted">runs</div>
        </div>
        <div>
          <div className="stat">{totals.views.toLocaleString()}</div>
          <div className="muted">total views</div>
        </div>
        <div>
          <div className="stat">{totals.likes.toLocaleString()}</div>
          <div className="muted">likes</div>
        </div>
        {data.stats.error && <div className="qa-warn">YouTube stats: {String(data.stats.error)}</div>}
      </div>
      {comments && (
        <div className="card" style={{marginBottom: 16}}>
          <h3>
            Comments · {comments.replied} replied · {comments.skipped} skipped{comments.lastRun ? ` · last run ${new Date(comments.lastRun).toLocaleString()}` : ''}
          </h3>
          {!comments.recent.length && <p className="muted">No comments handled yet — click “💬 reply to comments”.</p>}
          <div className="list" style={{maxHeight: 360}}>
            {comments.recent.map((c, i) => (
              <div key={i} className="it">
                <b>{c.author}</b>: {c.comment}
                <small>
                  {c.action === 'replied' ? `↳ ${c.reply}` : `skipped — ${c.reason}`} ·{' '}
                  <a href={`https://www.youtube.com/watch?v=${c.videoId}`} target="_blank" rel="noreferrer">
                    video
                  </a>
                </small>
              </div>
            ))}
          </div>
        </div>
      )}
      {insights !== undefined && (
        <div className="card" style={{marginBottom: 16}}>
          <h3>What the Analyst learned (data/insights.md)</h3>
          <Markdown md={insights} />
        </div>
      )}
      <div className="card">
        <table>
          <thead>
            <tr>
              <th />
              <th>run</th>
              <th>title</th>
              <th>state</th>
              <th>long</th>
              <th>shorts (views)</th>
            </tr>
          </thead>
          <tbody>
            {data.runs.map((r) => {
              const long = r.youtube.long;
              const ls = stat(long?.videoId);
              return (
                <tr key={r.key} style={{cursor: 'pointer'}} onClick={() => onOpen(r.key)}>
                  <td>{r.hasThumb && <img src={media(r.key, 'out/thumbnail.jpg')} style={{width: 96, borderRadius: 6}} />}</td>
                  <td>
                    {r.date}
                    <div className="muted">
                      {TYPE_LABEL[r.contentType] ?? r.contentType} · {LANG_LABEL[r.lang] ?? r.lang}
                    </div>
                  </td>
                  <td>
                    {r.title}
                    <div className="muted">{r.format}</div>
                  </td>
                  <td>{r.state}</td>
                  <td>
                    {long ? (
                      <>
                        <a href={long.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                          {long.privacy}
                        </a>
                        {ls && (
                          <div>
                            {ls.views} views · {ls.likes} likes
                          </div>
                        )}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    {Object.entries(r.youtube)
                      .filter(([k]) => k !== 'long')
                      .map(([k, v]) => `${k}: ${stat(v.videoId)?.views ?? '?'}`)
                      .join(' · ') || '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
