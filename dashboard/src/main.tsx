import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {act, kind, readLocal, usePoll, useRunState, writeLocal, type QueueInfo, type RunSummary, type Stats, type SystemInfo} from './api';
import {Library} from './Library';
import {NewVideo} from './NewVideo';
import {Now} from './Now';
import {Queue} from './Queue';
import './styles.css';

const TABS = {now: 'Now', queue: 'Queue', library: 'Library'};
type Tab = keyof typeof TABS;

/** Dark / light: follows the device until you choose (the page's first script applies the saved choice). */
const isDark = () => (document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';

const App: React.FC = () => {
  const sys = usePoll<SystemInfo>('/api/system', 8_000);
  const queue = usePoll<QueueInfo>('/api/queue', 3_000);
  const [channel, setChannel] = useState<string | undefined>(readLocal('channel'));
  const runs = usePoll<{runs: RunSummary[]; stats: Stats}>(`/api/runs${channel ? `?channel=${channel}` : ''}`, 15_000);
  const [run, setRun] = useState<string>();
  const [tab, setTab] = useState<Tab>('now');
  const [toast, setToast] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [dark, setDark] = useState(isDark);

  useEffect(() => {
    if (sys && !sys.channels.some((c) => c.id === channel)) setChannel(sys.defaultChannel);
  }, [sys, channel]);
  // Open on the video being worked on, else the newest.
  useEffect(() => {
    if (!runs || !queue || (run && runs.runs.some((r) => r.key === run))) return;
    const mine = (key?: string) => runs.runs.find((r) => r.key === key)?.key;
    const working = queue.items.find((i) => i.state === 'running' && !i.waiting && mine(i.run))?.run;
    setRun(working ?? queue.active.find(mine) ?? runs.runs[0]?.key);
  }, [runs, queue, run]);

  const {state: s, connected} = useRunState(run);
  const ch = sys?.channels.find((c) => c.id === channel);

  const say = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(undefined), 5000);
  };
  const onAction = async (body: Record<string, unknown>) => {
    const r = await act({run, channel, ...body});
    say(r.message);
  };
  const open = (key: string) => {
    setRun(key);
    setTab('now');
  };
  useEffect(() => {
    scrollTo(0, 0);
  }, [tab]);
  const flip = () => {
    const t = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    writeLocal('theme', t);
    setDark(!dark);
  };

  return (
    <>
      <nav>
        <strong>{ch?.name ?? 'Content Factory'}</strong>
        <div className="tabs">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>
              {TABS[t]}
            </button>
          ))}
        </div>
        <button className="quiet" onClick={flip}>
          {dark ? 'Light' : 'Dark'}
        </button>
        <button className="primary" disabled={!ch} onClick={() => setAdding(true)}>
          New video
        </button>
      </nav>
      <main>
        {!connected && run && s && <p className="qa-error">The dashboard is not answering. Is it still running?</p>}
        {tab === 'now' && (
          <>
            {(runs?.runs.length ?? 0) > 1 && (
              <select className="which" aria-label="video" value={run ?? ''} onChange={(e) => setRun(e.target.value)}>
                {runs!.runs.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.date} · {kind(r)}
                    {r.title ? ` · ${r.title}` : ''}
                  </option>
                ))}
              </select>
            )}
            {s ? <Now s={s} stats={runs?.stats} onAction={onAction} /> : <p className="muted">{runs && !runs.runs.length ? 'No videos yet. Press “New video” to make the first one.' : 'Loading…'}</p>}
          </>
        )}
        {tab === 'queue' && <Queue q={queue} ch={ch} onAction={onAction} onOpen={open} onNew={() => setAdding(true)} />}
        {tab === 'library' && (
          <>
            {(sys?.channels.length ?? 0) > 1 && (
              <select
                className="which"
                aria-label="channel"
                value={channel ?? ''}
                onChange={(e) => {
                  setChannel(e.target.value);
                  writeLocal('channel', e.target.value);
                  setRun(undefined);
                }}
              >
                {sys!.channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <Library sys={sys} channel={channel} insights={s?.learn.insights} onOpen={open} onAction={onAction} />
          </>
        )}
      </main>
      {adding && ch && (
        <NewVideo
          ch={ch}
          onClose={() => setAdding(false)}
          onStarted={(r) => {
            setAdding(false);
            open(r);
          }}
          onQueued={(m) => {
            setAdding(false);
            setTab('queue');
            say(m);
          }}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
};

createRoot(document.getElementById('root')!).render(<App />);
