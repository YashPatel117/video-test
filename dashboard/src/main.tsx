import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {act, gb, usePoll, useRunState, type RunSummary, type Stage, type SystemInfo} from './api';
import {Factory} from './Factory';
import {History, Review} from './Pages';
import {Panel} from './Panel';
import {RenderMonitor} from './RenderMonitor';
import './styles.css';

const App: React.FC = () => {
  const sys = usePoll<SystemInfo>('/api/system', 30_000);
  const runs = usePoll<{runs: RunSummary[]}>('/api/runs', 60_000);
  const [date, setDate] = useState<string>();
  const [tab, setTab] = useState<'factory' | 'review' | 'history'>('factory');
  const [selected, setSelected] = useState<Stage>();
  const [toast, setToast] = useState<string>();
  const [replay, setReplay] = useState(0);
  const [skipUpload, setSkipUpload] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  // Default: today if it has a run, else the newest run.
  useEffect(() => {
    if (date || !sys || !runs) return;
    setDate(runs.runs.some((r) => r.date === sys.today) ? sys.today : runs.runs[0]?.date ?? sys.today);
  }, [sys, runs, date]);

  const {state: s, connected} = useRunState(date);

  useEffect(() => {
    if (s?.status.current && s.live) setSelected((cur) => cur ?? s.status.current);
  }, [s?.status.current, s?.live]);
  useEffect(() => {
    logRef.current?.scrollTo({top: logRef.current.scrollHeight});
  }, [s?.log.length, s?.log[s.log.length - 1]]);

  const onAction = async (body: Record<string, unknown>) => {
    const r = await act({date, ...body});
    setToast(r.message);
    setTimeout(() => setToast(undefined), 5000);
  };

  const runState = s?.live ? 'running' : s?.status.state ?? 'idle';
  const schedule = sys?.schedule.match(/daily at (\d\d:\d\d)/)?.[1];
  const banner = s?.live
    ? `● LIVE — ${s.status.current?.toUpperCase() ?? ''} AT WORK`
    : runState === 'failed'
      ? 'STOPPED — A STAGE FAILED'
      : `ASLEEP${schedule ? ` — NEXT SHIFT ${schedule}` : ''}`;
  const dates = [...new Set([...(runs?.runs.map((r) => r.date) ?? []), ...(sys ? [sys.today] : [])])].sort().reverse();

  return (
    <div className="app">
      <div className="topbar">
        <div className="brand">
          THE CONTENT FACTORY<small>{sys ? `${sys.channel} · ${sys.niche}` : ''}</small>
        </div>
        <div className="tabs">
          {(['factory', 'review', 'history'] as const).map((t) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
        <select value={date ?? ''} onChange={(e) => setDate(e.target.value)}>
          {dates.map((d) => (
            <option key={d} value={d}>
              {d}
              {d === sys?.today ? ' (today)' : ''}
            </option>
          ))}
        </select>
        <span className={`chip ${runState}`}>{runState}</span>
        {!connected && <span className="chip failed">offline</span>}
        <span className="spacer" />
        <span className="sys">
          {schedule ? `⏰ daily ${schedule}` : '⏰ not scheduled'} · disk free {gb(sys?.disk.free)} · YouTube {sys?.credentials.youtube ? '✓' : '✗'} · Instagram{' '}
          {sys?.credentials.instagram ? '✓' : '✗'}
        </span>
        {s?.lock ? (
          <button className="danger" onClick={() => confirm('Stop the running pipeline?') && onAction({action: 'stop'})}>
            ■ stop
          </button>
        ) : (
          <>
            <label className="sys" title="render only, keep YouTube untouched">
              <input type="checkbox" checked={skipUpload} onChange={(e) => setSkipUpload(e.target.checked)} /> skip upload
            </label>
            <button className="primary" onClick={() => onAction({action: 'run', skipUpload})}>
              ▶ start run
            </button>
          </>
        )}
      </div>

      {!s ? (
        <div className="page muted">connecting…</div>
      ) : tab === 'factory' ? (
        <div className="main">
          <div className="card factory-wrap">
            <h3>
              Agents · {s.date}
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
          insights={s.learn.insights}
          onOpen={(d) => {
            setDate(d);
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
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

createRoot(document.getElementById('root')!).render(<App />);
