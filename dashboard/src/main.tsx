import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {LANG_LABEL, TYPE_LABEL, act, gb, usePoll, useRunState, type QueueInfo, type RunSummary, type Stage, type SystemInfo} from './api';
import {Factory} from './Factory';
import {History, Review} from './Pages';
import {Panel} from './Panel';
import {QueuePage} from './Queue';
import {RenderMonitor} from './RenderMonitor';
import './styles.css';

const readLocal = (k: string) => {
  try {
    return localStorage.getItem(k) ?? undefined;
  } catch {
    return undefined;
  }
};
const writeLocal = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // ignore (private mode)
  }
};

/** "+ New run": content type, language, auto / manual topic. */
const NewRun: React.FC<{sys: SystemInfo; channel: string; busy: number; onClose: () => void; onStarted: (run: string) => void; onQueued: (message: string) => void}> = ({sys, channel, busy, onClose, onStarted, onQueued}) => {
  const ch = sys.channels.find((c) => c.id === channel) ?? sys.channels[0];
  const [type, setType] = useState(readLocal('nr.type') ?? ch.contentTypes[0]);
  const [lang, setLang] = useState(readLocal('nr.lang') ?? ch.languages[0]);
  const [mode, setMode] = useState<'auto' | 'manual'>('auto');
  const [topic, setTopic] = useState('');
  const [skipUpload, setSkipUpload] = useState(false);
  const [autoPublish, setAutoPublish] = useState(readLocal('nr.autoPublish') === '1');
  const [msg, setMsg] = useState<string>();
  const submit = async (action: 'new' | 'queue-add') => {
    writeLocal('nr.type', type);
    writeLocal('nr.lang', lang);
    writeLocal('nr.autoPublish', autoPublish ? '1' : '0');
    const r = await act({action, channel: ch.id, type, lang, topic: mode === 'manual' ? topic : undefined, skipUpload, autoPublish: !skipUpload && autoPublish});
    if (r.ok && action === 'queue-add') onQueued(r.message);
    else if (r.ok && r.run) onStarted(r.run);
    else setMsg(r.message);
  };
  const examples: Record<string, string> = {
    space: 'e.g. "Why Venus spins backwards"',
    history: 'e.g. "The fall of Constantinople told from a defender\'s view" or "How the Dandi March started"',
    news: 'e.g. "India’s new EV policy and what it means for car prices" — the Researcher finds the reports',
    society: 'e.g. "Why we take reality shows so seriously" or "What endless scrolling does to boredom"',
  };
  return (
    <div className="modal" onClick={onClose}>
      <div className="card modal-body" onClick={(e) => e.stopPropagation()}>
        <h3>New run · {ch.name}</h3>
        <label className="field">
          <span>Content type</span>
          <div className="seg">
            {ch.contentTypes.map((t) => (
              <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>
                {TYPE_LABEL[t] ?? t}
              </button>
            ))}
          </div>
        </label>
        <label className="field">
          <span>Language</span>
          <div className="seg">
            {ch.languages.map((l) => (
              <button key={l} className={lang === l ? 'on' : ''} onClick={() => setLang(l)}>
                {LANG_LABEL[l] ?? l}
              </button>
            ))}
          </div>
        </label>
        <label className="field">
          <span>Topic</span>
          <div className="seg">
            <button className={mode === 'auto' ? 'on' : ''} onClick={() => setMode('auto')}>
              auto — Scout picks a trending one
            </button>
            <button className={mode === 'manual' ? 'on' : ''} onClick={() => setMode('manual')}>
              manual — I give the scenario
            </button>
          </div>
        </label>
        {mode === 'manual' && (
          <textarea value={topic} onChange={(e) => setTopic(e.target.value)} rows={3} placeholder={examples[type] ?? 'Describe the topic or scenario'} autoFocus />
        )}
        <label className="sys" style={{display: 'block', margin: '10px 0 4px'}}>
          <input type="checkbox" checked={skipUpload} onChange={(e) => setSkipUpload(e.target.checked)} /> skip upload (render only — upload later with the button)
        </label>
        <label className="sys" style={{display: 'block', margin: '0 0 10px', opacity: skipUpload ? 0.4 : 1}}>
          <input type="checkbox" disabled={skipUpload} checked={autoPublish && !skipUpload} onChange={(e) => setAutoPublish(e.target.checked)} /> publish automatically when QA
          passes (otherwise it uploads as private and waits for “approve & publish”)
        </label>
        {msg && <p className="qa-error">{msg}</p>}
        <div className="actions">
          <button className="primary" disabled={mode === 'manual' && topic.trim().length < 4} onClick={() => submit('new')}>
            ▶ start now
          </button>
          <button disabled={mode === 'manual' && topic.trim().length < 4} onClick={() => submit('queue-add')}>
            + add to queue
          </button>
          <button onClick={onClose}>cancel</button>
          {busy > 0 && <span className="muted">{busy} in progress — a new one takes turns with {busy > 1 ? 'them' : 'it'}</span>}
        </div>
      </div>
    </div>
  );
};

const App: React.FC = () => {
  const sys = usePoll<SystemInfo>('/api/system', 8_000);
  const [channel, setChannel] = useState<string | undefined>(readLocal('channel'));
  const runs = usePoll<{runs: RunSummary[]}>(`/api/runs${channel ? `?channel=${channel}` : ''}`, 15_000);
  const queue = usePoll<QueueInfo>('/api/queue', 3_000);
  const [run, setRun] = useState<string>();
  const [tab, setTab] = useState<'factory' | 'queue' | 'review' | 'history'>('factory');
  const [selected, setSelected] = useState<Stage>();
  const [toast, setToast] = useState<string>();
  const [replay, setReplay] = useState(0);
  const [showNew, setShowNew] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!channel && sys) setChannel(sys.defaultChannel);
  }, [sys, channel]);
  // Default run: the newest of the channel.
  useEffect(() => {
    if (!runs) return;
    if (!run || !runs.runs.some((r) => r.key === run)) setRun(runs.runs[0]?.key);
  }, [runs, run]);

  const {state: s, connected} = useRunState(run);

  useEffect(() => {
    if (s?.status.current && s.live) setSelected((cur) => cur ?? s.status.current);
  }, [s?.status.current, s?.live]);
  useEffect(() => {
    logRef.current?.scrollTo({top: logRef.current.scrollHeight});
  }, [s?.log.length, s?.log[s.log.length - 1]]);

  const notify = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(undefined), 5000);
  };
  const onAction = async (body: Record<string, unknown>) => {
    const r = await act({run, ...body});
    notify(r.message);
  };

  const runState = s?.live ? 'running' : s?.status.state ?? 'idle';
  const ch = sys?.channels.find((c) => c.id === channel);
  const banner = s?.live
    ? s.status.waiting
      ? `● LIVE — ${s.status.current?.toUpperCase() ?? ''} WAITS FOR ITS TURN`
      : `● LIVE — ${s.status.current?.toUpperCase() ?? ''} AT WORK`
    : runState === 'failed'
      ? 'STOPPED — A STAGE FAILED'
      : 'ASLEEP — START A RUN WHEN YOU LIKE';

  return (
    <div className="app">
      <div className="topbar">
        <div className="brand">
          THE CONTENT FACTORY<small>{ch ? `${ch.name} · ${ch.contentTypes.join(' / ')} · ${ch.languages.join(' + ')}` : ''}</small>
        </div>
        <div className="tabs">
          {(['factory', 'queue', 'review', 'history'] as const).map((t) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
        <select
          title="channel"
          value={channel ?? ''}
          onChange={(e) => {
            setChannel(e.target.value);
            writeLocal('channel', e.target.value);
            setRun(undefined);
          }}
        >
          {(sys?.channels ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              📺 {c.name}
            </option>
          ))}
        </select>
        <select title="run" value={run ?? ''} onChange={(e) => setRun(e.target.value)} style={{maxWidth: 360}}>
          {!runs?.runs.length && <option value="">no runs yet</option>}
          {(runs?.runs ?? []).map((r) => (
            <option key={r.key} value={r.key}>
              {r.date} · {TYPE_LABEL[r.contentType] ?? r.contentType} · {r.lang.toUpperCase()}
              {r.topicMode === 'manual' ? ' · ✎' : ''} — {r.title.slice(0, 48)}
            </option>
          ))}
        </select>
        {s && <span className={`chip ${runState}`}>{runState}</span>}
        {!connected && run && <span className="chip failed">offline</span>}
        <span className="spacer" />
        <span className="sys">
          disk free {gb(sys?.disk.free)} · YouTube {ch?.youtubeConnected ? '✓' : '✗'} · AI images {sys?.credentials.cloudflareAi ? '✓' : '✗'}
        </span>
        {sys?.commentPermission === false && (
          <button onClick={() => onAction({action: 'reconnect', channel})} title="one-time: grant the permission to post comment replies (opens Google sign-in)">
            {sys.globalJobs.__reconnect ? '⏳ waiting for sign-in…' : '🔑 reconnect YouTube'}
          </button>
        )}
        <button
          disabled={!sys?.channels.find((c) => c.id === channel)?.youtubeConnected || Boolean(sys?.globalJobs.__comments) || sys?.commentPermission === false}
          onClick={() => onAction({action: 'comments', channel})}
          title={sys?.commentPermission === false ? 'reconnect YouTube first' : 'draft + post replies to every unanswered comment on all videos (spam / abuse is skipped)'}
        >
          {sys?.globalJobs.__comments ? '⏳ replying…' : '💬 reply to comments'}
        </button>
        {s?.lock && (
          <button className="danger" onClick={() => confirm('Stop this run?') && onAction({action: 'stop'})}>
            ■ stop
          </button>
        )}
        <button className="primary" onClick={() => setShowNew(true)} disabled={!sys}>
          + new run
        </button>
      </div>

      {tab === 'queue' ? (
        <QueuePage
          q={queue}
          onAction={onAction}
          onOpen={(r) => {
            setRun(r);
            setTab('factory');
          }}
        />
      ) : !run ? (
        <div className="page muted">No runs for this channel yet — click “+ new run”.</div>
      ) : !s ? (
        <div className="page muted">connecting…</div>
      ) : tab === 'factory' ? (
        <div className="main">
          <div className="card factory-wrap">
            <h3>
              Agents · {s.date} · {TYPE_LABEL[s.meta.contentType]} · {LANG_LABEL[s.meta.lang]}
              {s.meta.topicMode === 'manual' ? ` · manual: “${(s.meta.topicInput ?? '').slice(0, 60)}”` : ' · auto topic'}
              <span className="spacer" style={{flex: 1}} />
              <button onClick={() => setReplay((x) => x + 1)} title="send a packet through every finished stage">
                ⟳ replay hand-offs
              </button>
            </h3>
            <Factory s={s} selected={selected} onSelect={setSelected} banner={banner} replayKey={replay} />
          </div>
          <div className="side">
            <RenderMonitor s={s} />
            {selected ? <Panel stage={selected} s={s} onAction={onAction} /> : <div className="card muted">Click a robot to see its work.</div>}
          </div>
        </div>
      ) : tab === 'review' ? (
        <Review s={s} onAction={onAction} />
      ) : (
        <History
          comments={sys?.comments}
          channel={channel}
          insights={s.learn.insights}
          onOpen={(r) => {
            setRun(r);
            setTab('review');
          }}
        />
      )}

      <div className="log" ref={logRef}>
        {(s?.log ?? []).map((l, i) => (
          <div key={i} className={/ ERROR /.test(l) ? 'e' : / WARN /.test(l) ? 'w' : ''}>
            {l.replace(/^\[(\d{4}-\d\d-\d\dT)?([\d:]+)[^\]]*\] (INFO )?/, '$2  ')}
          </div>
        ))}
      </div>
      {showNew && sys && channel && (
        <NewRun
          sys={sys}
          channel={channel}
          busy={queue?.active.length ?? 0}
          onQueued={(m) => {
            setShowNew(false);
            setTab('queue');
            notify(m);
          }}
          onClose={() => setShowNew(false)}
          onStarted={(r) => {
            setShowNew(false);
            setRun(r);
            setTab('factory');
            notify(`started ${r}`);
          }}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

createRoot(document.getElementById('root')!).render(<App />);
