import React, {useEffect, useState} from 'react';
import {media, mmss, type RunState, type Stage} from './api';

const pct = (a: number, b: number) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);

/** Cycles through items (for "live" wall screens). */
function useTick(ms: number) {
  const [t, setT] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setT((x) => x + 1), ms);
    return () => clearInterval(i);
  }, [ms]);
  return t;
}

const Empty: React.FC<{text: string}> = ({text}) => <div className="muted" style={{marginTop: 10}}>{text}</div>;

/** Content for the two back walls of each room: [left wall, right wall]. */
export function screensFor(stage: Stage, s: RunState, running: boolean): [React.ReactNode, React.ReactNode] {
  switch (stage) {
    case 'topic':
      return [
        <>
          <div className="t">picked story</div>
          {s.topic ? (
            <>
              <div style={{fontSize: 9, fontWeight: 600}}>{s.topic.topic}</div>
              <div className="muted" style={{marginTop: 3}}>{s.topic.source?.source ?? s.topic.pickedBy}</div>
            </>
          ) : (
            <Empty text={running ? 'scanning feeds…' : 'waiting'} />
          )}
        </>,
        <>
          <div className="t">{s.topic?.candidates.length ?? 0} candidates</div>
          {(s.topic?.candidates ?? []).slice(0, 6).map((c, i) => (
            <div key={i} className="row">
              <span className="muted">{c.score.toFixed(1)}</span> {c.title}
            </div>
          ))}
        </>,
      ];
    case 'research': {
      const r = s.research;
      return [
        <>
          <div className="t">fact sheet</div>
          {r ? <div style={{fontSize: 7.5}}>{r.summary.slice(0, 220)}…</div> : <Empty text={running ? 'reading sources…' : 'waiting'} />}
        </>,
        <>
          <div className="t">evidence</div>
          {r ? (
            <>
              <div>
                <span className="big">{r.facts}</span> facts · {r.sources.length} sources
              </div>
              <div className="muted">
                {r.dates} dates · {r.quotes} quotes
              </div>
              <div className={r.disputed.length ? 'warn' : 'ok'}>{r.disputed.length ? `${r.disputed.length} disputed (attributed)` : 'nothing disputed'}</div>
            </>
          ) : (
            <Empty text="—" />
          )}
        </>,
      ];
    }
    case 'plan':
      return [
        <>
          <div className="t">hook</div>
          {s.plan?.hook ? <div style={{fontSize: 8.5}}>“{s.plan.hook}”</div> : <Empty text={running ? `researching… attempt ${Math.max(1, s.plannerAttempts)}` : 'waiting'} />}
        </>,
        <>
          <div className="t">script</div>
          {s.plan?.title ? (
            <>
              <div style={{fontWeight: 600, fontSize: 9}}>{s.plan.title}</div>
              <div style={{marginTop: 4}}>
                <span className="big">{s.plan.words}</span> words · {s.plan.sceneCount} scenes
              </div>
              <div className="muted">
                {s.plan.format} · {s.plan.shorts.length} shorts · {s.plan.palette}
              </div>
            </>
          ) : (
            <Empty text="—" />
          )}
        </>,
      ];
    case 'assets': {
      const items = s.assets?.items ?? [];
      return [
        <>
          <div className="t">footage found</div>
          <div className="grid">
            {items.slice(0, 8).map((a) =>
              a.kind === 'image' ? <img key={a.scene} src={media(s.key, a.file)} loading="lazy" /> : <video key={a.scene} src={media(s.key, a.file)} muted preload="metadata" />,
            )}
          </div>
          {!items.length && <Empty text={running ? 'searching NASA + Commons…' : 'waiting'} />}
        </>,
        <>
          <div className="t">sources</div>
          {items.length ? (
            <>
              <div>
                <span className="big">{items.length}</span> clips & photos
              </div>
              <div className="muted">{items.filter((a) => a.kind === 'video').length} videos · {s.assets?.credits} credits</div>
              <div className={s.assets?.missing.length ? 'warn' : 'ok'}>{s.assets?.missing.length ? `${s.assets.missing.length} missing` : 'none missing'}</div>
            </>
          ) : (
            <Empty text="—" />
          )}
        </>,
      ];
    }
    case 'voice':
      return [
        <>
          <div className="t">waveform</div>
          <div className={`bars ${running ? '' : 'idle'}`}>
            {Array.from({length: 26}, (_, i) => (
              <span key={i} style={{animationDelay: `${(i * 137) % 900}ms`, height: `${30 + ((i * 53) % 70)}%`}} />
            ))}
          </div>
        </>,
        <>
          <div className="t">narration</div>
          {s.voice ? (
            <>
              <div>
                <span className="big">{mmss(s.voice.totalSec)}</span>
              </div>
              <div>
                {s.voice.lines} lines · {s.voice.voiceId}
              </div>
            </>
          ) : (
            <Empty text={running ? 'speaking…' : 'waiting'} />
          )}
        </>,
      ];
    case 'captions':
      return [<CaptionWall key="c" s={s} />, <>
        <div className="t">alignment</div>
        {s.captions ? (
          <>
            <div className="big">{(s.captions.avg * 100).toFixed(1)}%</div>
            <div className={s.captions.low.length ? 'warn' : 'ok'}>{s.captions.low.length ? `${s.captions.low.length} line(s) < 85%` : 'all lines match'}</div>
          </>
        ) : (
          <Empty text={running ? 'listening…' : 'waiting'} />
        )}
      </>];
    case 'music':
      return [
        <>
          <div className="t">mood</div>
          <div className="big">{s.plan?.mood ?? '—'}</div>
          <div className={`bars ${running ? '' : 'idle'}`} style={{height: 18}}>
            {Array.from({length: 18}, (_, i) => (
              <span key={i} style={{animationDelay: `${(i * 211) % 800}ms`, background: '#7c9cff'}} />
            ))}
          </div>
        </>,
        <>
          <div className="t">music bed</div>
          {s.music ? (
            <>
              <div className="big">{mmss(s.music.durationSec)}</div>
              <div className="row muted">{s.music.source}</div>
            </>
          ) : (
            <Empty text="—" />
          )}
        </>,
      ];
    case 'render': {
      const jobs = s.render?.jobs ?? [];
      return [
        <>
          <div className="t">{running ? '● rendering live' : 'render queue'}</div>
          {jobs.length ? (
            jobs.map((j) => (
              <div key={j.label}>
                <div className="row">
                  {j.label}{' '}
                  <span className="muted">{j.state === 'done' ? 'done' : !s.live ? 'stopped' : j.state === 'mastering' ? 'mastering' : `${pct(j.renderedFrames, j.totalFrames)}%`}</span>
                </div>
                <div className="pbar">
                  <i style={{width: `${pct(j.renderedFrames, j.totalFrames)}%`, background: j.state === 'mastering' ? '#fbbf24' : undefined}} />
                </div>
              </div>
            ))
          ) : (
            <Empty text="waiting" />
          )}
        </>,
        <>
          <div className="t">outputs</div>
          {s.outputs.length ? (
            s.outputs.map((o) => (
              <div key={o.name} className="row">
                {o.name} <span className="muted">{(o.size / 1e6).toFixed(0)} MB</span>
              </div>
            ))
          ) : (
            <Empty text="—" />
          )}
        </>,
      ];
    }
    case 'qa': {
      const files = Object.entries(s.qa?.files ?? {});
      return [
        <>
          <div className="t">checks</div>
          {files.length ? (
            files.map(([f, checks]) => {
              const worst = checks.some((c) => c.level === 'error') ? 'bad' : checks.some((c) => c.level === 'warn') ? 'warn' : 'ok';
              return (
                <div key={f} className="row">
                  <span className={worst}>{worst === 'ok' ? '✓' : worst === 'warn' ? '!' : '✗'}</span> {f}
                </div>
              );
            })
          ) : (
            <Empty text={running ? 'inspecting…' : 'waiting'} />
          )}
        </>,
        <>
          <div className="t">verdict</div>
          {s.qa ? (
            <>
              <div className={`big ${s.qa.ok ? 'ok' : 'bad'}`}>{s.qa.ok ? 'PASS' : 'FAIL'}</div>
              <div>
                {s.qa.errors} errors · {s.qa.warnings} warnings
              </div>
            </>
          ) : (
            <Empty text="—" />
          )}
        </>,
      ];
    }
    case 'upload': {
      const yt = Object.entries(s.upload?.youtube ?? {});
      return [
        <>
          <div className="t">youtube</div>
          {yt.length ? (
            yt.map(([k, v]) => (
              <div key={k} className="row">
                <span className={v.privacy === 'public' ? 'ok' : 'warn'}>●</span> {k} <span className="muted">{v.privacy}</span>
              </div>
            ))
          ) : (
            <Empty text={running ? 'uploading…' : 'waiting'} />
          )}
        </>,
        <>
          <div className="t">thumbnail</div>
          {s.outputs.some((o) => o.name === 'thumbnail.jpg') ? (
            <img src={`${media(s.key, 'out/thumbnail.jpg')}?v=${s.outputs.find((o) => o.name === 'thumbnail.jpg')?.mtime}`} style={{width: '100%', borderRadius: 2}} />
          ) : (
            <Empty text="—" />
          )}
        </>,
      ];
    }
    case 'learn': {
      const L = s.learn;
      const top = L.videos[0];
      return [
        <>
          <div className="t">channel</div>
          <div>
            <span className="big">{L.totalViews.toLocaleString()}</span> views
          </div>
          {L.channel && <div className="muted">28 d: {L.channel.last28.minutesWatched} min watched · +{L.channel.last28.subsGained} subs</div>}
          {top && (
            <div className="row" style={{marginTop: 3}}>
              ★ {top.views} · {top.title}
            </div>
          )}
        </>,
        <>
          <div className="t">insight</div>
          {L.insights ? <div style={{fontSize: 7.5}}>{insightHeadline(L.insights).slice(0, 180)}</div> : <Empty text={running ? 'analysing…' : 'no data yet'} />}
        </>,
      ];
    }
  }
}

/** First meaningful line of insights.md (status or first bullet). */
export function insightHeadline(md: string): string {
  const lines = md.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  return (lines[0] ?? '').replace(/\*\*/g, '').replace(/^[-*]\s*/, '');
}

/** Karaoke-style caption line cycling through real heard text. */
const CaptionWall: React.FC<{s: RunState}> = ({s}) => {
  const t = useTick(320);
  const lines = s.captions?.sample ?? [];
  if (!lines.length) return <><div className="t">captions</div><Empty text="waiting" /></>;
  const words = lines.join(' ').split(/\s+/);
  const i = t % words.length;
  const start = Math.max(0, i - 4);
  return (
    <>
      <div className="t">captions</div>
      <div style={{fontSize: 10, fontWeight: 600, marginTop: 8}}>
        {words.slice(start, start + 9).map((w, k) => (
          <span key={k} className={`word ${start + k === i ? 'on' : ''}`}>
            {w}
          </span>
        ))}
      </div>
    </>
  );
};
