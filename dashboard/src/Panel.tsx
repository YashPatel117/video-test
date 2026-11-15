import React from 'react';
import {AGENTS} from './agents';
import {YouTubeButtons} from './Pages';
import {media, mmss, type RunState, type Stage} from './api';

const fmtDur = (ms?: number) => (ms === undefined ? '—' : ms > 90_000 ? `${(ms / 60_000).toFixed(1)} min` : `${Math.round(ms / 1000)} s`);

function Body({stage, s, onAction}: {stage: Stage; s: RunState; onAction: (body: Record<string, unknown>) => void}) {
  switch (stage) {
    case 'topic':
      return s.topic ? (
        <>
          <div className="kv">
            <b>topic</b>
            <span>{s.topic.topic}</span>
            <b>angle</b>
            <span>{s.topic.angle || '—'}</span>
            <b>why</b>
            <span>{s.topic.why}</span>
            <b>picked by</b>
            <span>{s.topic.pickedBy}</span>
            {s.topic.source && (
              <>
                <b>source</b>
                <a href={s.topic.source.url} target="_blank" rel="noreferrer">
                  {s.topic.source.source}
                </a>
              </>
            )}
          </div>
          <h3 style={{marginTop: 14}}>Candidates</h3>
          <div className="list">
            {s.topic.candidates.map((c, i) => (
              <div key={i} className={`it ${s.topic?.source?.title === c.title ? 'pick' : ''}`}>
                {c.title}
                <small>
                  {c.source} · score {c.score}
                </small>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="muted">No topic yet.</p>
      );
    case 'research':
      return s.research ? (
        <>
          <p style={{fontSize: 12}}>{s.research.summary}</p>
          <div className="kv">
            <b>evidence</b>
            <span>
              {s.research.facts} facts · {s.research.dates} dates · {s.research.quotes} quotes
            </span>
          </div>
          <h3 style={{marginTop: 14}}>Story beats</h3>
          <ol style={{paddingLeft: 18, fontSize: 12}}>
            {s.research.storyBeats.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ol>
          {s.research.disputed.length > 0 && (
            <>
              <h3 style={{marginTop: 14}}>Disputed (attributed or left out)</h3>
              {s.research.disputed.map((d, i) => (
                <div key={i} className="qa-warn" style={{fontSize: 12}}>
                  • {d}
                </div>
              ))}
            </>
          )}
          <h3 style={{marginTop: 14}}>Sources</h3>
          {s.research.sources.map((src) => (
            <div key={src.url} className="row" style={{fontSize: 11}}>
              <a href={src.url} target="_blank" rel="noreferrer">
                {src.publisher ? `${src.publisher}: ` : ''}
                {src.title}
              </a>
            </div>
          ))}
        </>
      ) : (
        <p className="muted">No research yet{s.meta.topicMode === 'manual' ? ` for “${s.meta.topicInput}”` : ''}.</p>
      );
    case 'plan':
      return s.plan && !s.plan.error ? (
        <>
          <div className="kv">
            <b>title</b>
            <span>{s.plan.title}</span>
            <b>format</b>
            <span>{s.plan.format}</span>
            <b>length</b>
            <span>
              {s.plan.words} words · {s.plan.sceneCount} scenes
            </span>
            <b>look</b>
            <span>
              {s.plan.palette} · voice {s.plan.voice} · {s.plan.mood} music
            </span>
            <b>visuals</b>
            <span>
              {Object.entries(s.plan.types)
                .map(([k, v]) => `${k} ${v}`)
                .join(' · ')}
            </span>
            <b>attempts</b>
            <span>{s.plannerAttempts}</span>
          </div>
          <h3 style={{marginTop: 14}}>Shorts</h3>
          <div className="list">
            {s.plan.shorts.map((sh) => (
              <div key={sh.id} className="it">
                {sh.title}
                <small>
                  “{sh.hook}” · {sh.scenes} scenes
                </small>
              </div>
            ))}
          </div>
          <h3 style={{marginTop: 14}}>Script</h3>
          <div className="list">
            {s.plan.scenes.map((sc) => (
              <div key={sc.id} className="it">
                {sc.chapter && <div style={{color: 'var(--accent)', fontSize: 11}}>§ {sc.chapter}</div>}
                <span className="muted">
                  {sc.id} · {sc.type}
                </span>{' '}
                {sc.narration}
              </div>
            ))}
          </div>
          {s.plan.sources.length > 0 && (
            <>
              <h3 style={{marginTop: 14}}>Sources</h3>
              {s.plan.sources.map((u) => (
                <div key={u} className="row" style={{fontSize: 11}}>
                  {u.startsWith('http') ? (
                    <a href={u} target="_blank" rel="noreferrer">
                      {u}
                    </a>
                  ) : (
                    u
                  )}
                </div>
              ))}
            </>
          )}
        </>
      ) : (
        <p className="muted">{s.plan?.error ?? 'No plan yet.'}</p>
      );
    case 'assets':
      return s.assets ? (
        <>
          <p className="muted">
            {s.assets.items.length} scenes resolved · {s.assets.missing.length} missing · {s.assets.credits} credit lines
          </p>
          <div className="thumbs">
            {s.assets.items.map((a) => (
              <figure key={a.scene}>
                {a.kind === 'image' ? <img src={media(s.key, a.file)} loading="lazy" /> : <video src={media(s.key, a.file)} muted loop onMouseEnter={(e) => void e.currentTarget.play()} onMouseLeave={(e) => e.currentTarget.pause()} />}
                <figcaption>
                  {a.scene} · “{a.query}”
                  <br />
                  {a.author} / {a.provider}
                  {a.ai ? ' · AI' : ''}
                </figcaption>
              </figure>
            ))}
          </div>
        </>
      ) : (
        <p className="muted">No assets yet.</p>
      );
    case 'voice':
      return s.voice ? (
        <>
          <div className="kv">
            <b>voice</b>
            <span>
              {s.voice.voiceId} @ {s.voice.speed}x
            </span>
            <b>lines</b>
            <span>{s.voice.lines}</span>
            <b>total</b>
            <span>{mmss(s.voice.totalSec)}</span>
          </div>
          <h3 style={{marginTop: 14}}>Listen</h3>
          <div className="list">
            {(s.plan?.scenes ?? []).slice(0, 12).map((sc) => (
              <div key={sc.id} className="it">
                <small>{sc.id}</small>
                <audio controls preload="none" src={media(s.key, `audio/${sc.id}.wav`)} style={{width: '100%', height: 28}} />
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="muted">No narration yet.</p>
      );
    case 'captions':
      return s.captions ? (
        <>
          <div className="stat">{(s.captions.avg * 100).toFixed(1)}%</div>
          <p className="muted">average word match between script and what Whisper heard</p>
          {s.captions.low.map((l) => (
            <div key={l.key} className="qa-warn">
              {l.key}: {(l.match * 100).toFixed(0)}%
            </div>
          ))}
        </>
      ) : (
        <p className="muted">No captions yet.</p>
      );
    case 'music':
      return s.music ? (
        <>
          <div className="kv">
            <b>source</b>
            <span>{s.music.source}</span>
            <b>length</b>
            <span>{mmss(s.music.durationSec)}</span>
          </div>
          <audio controls preload="none" src={media(s.key, s.music.file)} style={{width: '100%', marginTop: 10}} />
        </>
      ) : (
        <p className="muted">No music yet.</p>
      );
    case 'render':
      return <p className="muted">Live frames and progress are in the Render monitor. Outputs: {s.outputs.map((o) => o.name).join(', ') || 'none yet'}.</p>;
    case 'qa':
      return s.qa ? (
        <table>
          <tbody>
            {Object.entries(s.qa.files).flatMap(([f, checks]) =>
              checks
                .filter((c) => c.level !== 'ok')
                .map((c, i) => (
                  <tr key={f + i}>
                    <td>{f}</td>
                    <td className={`qa-${c.level}`}>{c.level}</td>
                    <td>
                      {c.name}: {c.detail}
                    </td>
                  </tr>
                )),
            )}
            <tr>
              <td colSpan={3} className="muted">
                {s.qa.errors} errors · {s.qa.warnings} warnings · everything else passed
              </td>
            </tr>
          </tbody>
        </table>
      ) : (
        <p className="muted">Not inspected yet.</p>
      );
    case 'learn':
      return (
        <>
          <div className="kv">
            <b>total views</b>
            <span>{s.learn.totalViews.toLocaleString()}</span>
            <b>last pull</b>
            <span>{s.learn.updatedAt ? new Date(s.learn.updatedAt).toLocaleString() : '—'}</span>
            <b>insights</b>
            <span>{s.learn.insightsAt ? new Date(s.learn.insightsAt).toLocaleString() : 'none yet'}</span>
          </div>
          <Markdown md={s.learn.insights} />
          <h3 style={{marginTop: 14}}>Videos</h3>
          <table>
            <thead>
              <tr>
                <th>video</th>
                <th>views</th>
                <th>% viewed</th>
                <th>@25%</th>
              </tr>
            </thead>
            <tbody>
              {s.learn.videos.map((v) => (
                <tr key={v.url}>
                  <td>
                    <a href={v.url} target="_blank" rel="noreferrer">
                      {v.title}
                    </a>
                    <div className="muted">
                      {v.date} · {v.kind}
                    </div>
                  </td>
                  <td>{v.views}</td>
                  <td>{v.viewPct === undefined ? '…' : `${v.viewPct.toFixed(0)}%`}</td>
                  <td>{v.ret25 === undefined ? '…' : `${Math.round(v.ret25 * 100)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">“…” = YouTube Analytics data not ready yet (2-3 day delay).</p>
        </>
      );
    case 'upload':
      return (
        <>
          {Object.entries(s.upload?.youtube ?? {}).map(([k, v]) => (
            <div key={k} className="kv" style={{marginBottom: 4}}>
              <b>{k}</b>
              <span>
                <a href={v.url} target="_blank" rel="noreferrer">
                  {v.url}
                </a>{' '}
                <span className={v.privacy === 'public' ? 'qa-ok' : 'qa-warn'}>{v.privacy}</span>
              </span>
            </div>
          ))}
          {!s.upload && <p className="muted">Not uploaded yet.</p>}
          <YouTubeButtons s={s} onAction={onAction} />
          <p className="muted">Instagram: {Object.keys(s.upload?.instagram ?? {}).length ? 'published' : 'not configured / waiting'}</p>
        </>
      );
  }
}

/** Minimal Markdown (headings, bullets, **bold**) for insights.md. */
export const Markdown: React.FC<{md: string}> = ({md}) => {
  if (!md.trim()) return <p className="muted">No insights yet — they are written weekly by the Analyst.</p>;
  const bold = (t: string) => t.split(/(\*\*[^*]+\*\*)/).map((p, i) => (p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p));
  const out: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) out.push(<ul key={out.length}>{list.map((l, i) => <li key={i}>{bold(l)}</li>)}</ul>);
    list = [];
  };
  for (const raw of md.split('\n')) {
    const l = raw.trim();
    if (/^[-*]\s+/.test(l)) {
      list.push(l.replace(/^[-*]\s+/, ''));
      continue;
    }
    flush();
    if (/^#{1,3}\s/.test(l)) out.push(<h2 key={out.length}>{l.replace(/^#+\s*/, '')}</h2>);
    else if (l) out.push(<p key={out.length}>{bold(l)}</p>);
  }
  flush();
  return <div className="md">{out}</div>;
};

export const Panel: React.FC<{stage: Stage; s: RunState; onAction: (body: Record<string, unknown>) => void}> = ({stage, s, onAction}) => {
  const a = AGENTS.find((x) => x.stage === stage)!;
  const st = s.status.stages[stage];
  const busy = Boolean(s.lock);
  return (
    <div className="card">
      <h3>
        Step {a.step} · {a.name} <span className="chip" style={{marginLeft: 'auto'}}>{st?.state ?? 'pending'}</span>
      </h3>
      <p className="muted" style={{marginTop: -4}}>
        {a.role} · took {fmtDur(st?.durationMs)}
      </p>
      {s.activity[stage] && <p style={{fontSize: 11}}>› {s.activity[stage]}</p>}
      <Body stage={stage} s={s} onAction={onAction} />
      <div className="actions">
        <button disabled={busy} onClick={() => onAction({action: 'stage', stage})} title="run only this stage again">
          ↻ retry this stage
        </button>
        <button disabled={busy} onClick={() => onAction({action: 'resume', stage})} title="run this stage and everything after it">
          ▶ run from here
        </button>
        {(stage === 'topic' || stage === 'research' || stage === 'plan') && (
          <button disabled={busy} onClick={() => onAction({action: 'stage', stage, fresh: true})} title="ignore the existing output and generate a new one">
            ✦ regenerate
          </button>
        )}
      </div>
    </div>
  );
};
