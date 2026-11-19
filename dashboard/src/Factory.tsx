import React, {useEffect, useRef, useState} from 'react';
import {AGENTS, OFF, VIEW, pts, roomGeom, type Agent} from './agents';
import {STAGES, type RunState, type Stage, type StageState} from './api';
import {Robot} from './Robot';
import {screensFor} from './Screens';

type Packet = {id: number; from: Agent; to: Agent; label: string};

const stateOf = (s: RunState, st: Stage): StageState => s.status.stages[st]?.state ?? 'pending';

function subtitle(a: Agent, s: RunState, state: StageState): string {
  const d = s.status.stages[a.stage]?.durationMs;
  if (state === 'running') return 'working…';
  if (state === 'failed') return 'failed — click to retry';
  if (state === 'skipped') return 'skipped';
  if (state === 'done') {
    const took = d ? ` in ${d > 90_000 ? `${Math.round(d / 60_000)} min` : `${Math.round(d / 1000)} s`}` : '';
    switch (a.stage) {
      case 'topic':
        return `${s.topic?.candidates.length ?? 0} stories scanned${took}`;
      case 'plan':
        return `${s.plan?.sceneCount ?? 0} scenes, ${s.plan?.words ?? 0} words${took}`;
      case 'assets':
        return `${s.assets?.items.length ?? 0} clips collected${took}`;
      case 'voice':
        return `${s.voice?.lines ?? 0} lines spoken${took}`;
      case 'captions':
        return `${((s.captions?.avg ?? 0) * 100).toFixed(1)}% word match${took}`;
      case 'music':
        return `${s.plan?.mood ?? ''} bed ready${took}`;
      case 'render':
        return `${s.outputs.filter((o) => o.name.endsWith('.mp4')).length} videos made${took}`;
      case 'qa':
        return s.qa ? `${s.qa.errors} errors, ${s.qa.warnings} warnings` : 'checked';
      case 'learn':
        return `${s.learn.totalViews.toLocaleString()} views analysed${took}`;
      case 'upload': {
        const n = Object.keys(s.upload?.youtube ?? {}).length;
        const pub = Object.values(s.upload?.youtube ?? {}).filter((v) => v.privacy === 'public').length;
        return pub ? `${pub}/${n} public` : `${n} private, awaiting approval`;
      }
    }
  }
  return 'asleep';
}

const Room: React.FC<{a: Agent; s: RunState; selected: boolean; onSelect: (st: Stage) => void}> = ({a, s, selected, onSelect}) => {
  const g = roomGeom(a);
  const state = stateOf(s, a.stage);
  const [left, right] = screensFor(a.stage, s, state === 'running');
  const pad = 10;
  const job = s.render?.jobs.find((j) => j.state === 'rendering' || j.state === 'mastering');
  const bubble =
    state !== 'running'
      ? undefined
      : a.stage === 'render' && job
        ? job.state === 'mastering'
          ? `mastering ${job.label} audio…`
          : `${job.label}: frame ${job.renderedFrames}/${job.totalFrames}`
        : s.activity[a.stage];
  return (
    <g className={`room ${state} ${selected ? 'selected' : ''}`} onClick={() => onSelect(a.stage)}>
      <polygon className="wall l" points={pts(...g.wallY)} />
      <polygon className="wall" points={pts(...g.wallX)} />
      <polygon className="floor" points={pts(...g.f)} />
      {/* wall screens */}
      <g transform={g.mY}>
        <foreignObject x={pad} y={pad} width={g.wPx - pad * 2} height={g.hPx - pad * 2}>
          <div className="screen">{left}</div>
        </foreignObject>
      </g>
      <g transform={g.mX}>
        <foreignObject x={pad} y={pad} width={g.wPx - pad * 2} height={g.hPx - pad * 2}>
          <div className="screen">{right}</div>
        </foreignObject>
      </g>
      {/* floor label along the front-left edge */}
      <g transform={g.mFloor}>
        <text className="step" x={g.wPx * 0.06} y={g.wPx - 38} fontSize="7">
          STEP {a.step}
        </text>
        <text className="label" x={g.wPx * 0.06} y={g.wPx - 22} fontSize="17">
          {a.name}
        </text>
        <text className="sub" x={g.wPx * 0.06} y={g.wPx - 10} fontSize="7.5">
          {subtitle(a, s, state)}
        </text>
      </g>
      <g transform={`translate(${g.center.x},${g.center.y}) scale(1.1)`}>
        <Robot stage={a.stage} state={state} />
        {bubble && (
          <foreignObject x={-110} y={-128} width={220} height={26} style={{overflow: 'visible'}}>
            <div style={{textAlign: 'center'}}>
              <span className="bubble">{bubble}</span>
            </div>
          </foreignObject>
        )}
      </g>
    </g>
  );
};

/** Conveyor path between two rooms' centers (hidden under the floors, visible in the gaps). */
const pathBetween = (a: Agent, b: Agent) => {
  const p = roomGeom(a).center;
  const q = roomGeom(b).center;
  return `M${p.x},${p.y - 4} L${q.x},${q.y - 4}`;
};

export const Factory: React.FC<{s: RunState; selected?: Stage; onSelect: (st: Stage) => void; banner: string; replayKey: number}> = ({s, selected, onSelect, banner, replayKey}) => {
  const [packets, setPackets] = useState<Packet[]>([]);
  const prev = useRef<Partial<Record<Stage, StageState>>>({});
  const nextId = useRef(1);

  const send = (i: number) => {
    // The Analyst's output loops back to the Scout (and the Writer reads it too).
    const to = i >= AGENTS.length - 1 ? AGENTS[0] : AGENTS[i + 1];
    const p = {id: nextId.current++, from: AGENTS[i], to, label: AGENTS[i].packet};
    setPackets((ps) => [...ps, p]);
    setTimeout(() => setPackets((ps) => ps.filter((x) => x.id !== p.id)), 2400);
  };

  // A stage that just finished hands its output to the next robot.
  useEffect(() => {
    STAGES.forEach((st, i) => {
      const now = stateOf(s, st);
      if (prev.current[st] === 'running' && now === 'done') send(i);
      prev.current[st] = now;
    });
  }, [s]);

  // "Replay" walks a packet through every finished stage.
  useEffect(() => {
    if (!replayKey) return;
    const timers = STAGES.map((st, i) => (stateOf(s, st) === 'done' ? setTimeout(() => send(i), i * 900) : undefined));
    return () => timers.forEach((t) => t && clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayKey]);

  // Draw back-to-front.
  const order = [...AGENTS].sort((a, b) => a.gx + a.gy - (b.gx + b.gy) || a.gx - b.gx);
  return (
    <svg className="factory" viewBox={`0 0 ${VIEW.w} ${VIEW.h}`} role="img" aria-label="Content factory: pipeline agents">
      <defs>
        <radialGradient id="glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#5eead4" stopOpacity=".9" />
          <stop offset="100%" stopColor="#5eead4" stopOpacity="0" />
        </radialGradient>
      </defs>
      <text className="banner" x={OFF.x} y={22} textAnchor="middle">
        {banner}
      </text>
      {AGENTS.slice(0, -1).map((a, i) => {
        const b = AGENTS[i + 1];
        const flowing = stateOf(s, b.stage) === 'running';
        return (
          <g key={a.stage}>
            <path className="conveyor" d={pathBetween(a, b)} />
            <path className={`conveyor-dash ${flowing ? 'flow' : ''}`} d={pathBetween(a, b)} />
          </g>
        );
      })}
      {/* feedback pipe: Analyst → Scout */}
      <path className="conveyor" d={pathBetween(AGENTS[AGENTS.length - 1], AGENTS[0])} style={{strokeWidth: 8}} />
      <path className={`conveyor-dash feedback ${stateOf(s, 'learn') === 'running' ? 'flow' : ''}`} d={pathBetween(AGENTS[AGENTS.length - 1], AGENTS[0])} />
      {order.map((a) => (
        <Room key={a.stage} a={a} s={s} selected={selected === a.stage} onSelect={onSelect} />
      ))}
      {packets.map((p) => (
        <g key={p.id} className="packet">
          <circle r="16" fill="url(#glow)" />
          <rect x="-9" y="-14" width="18" height="14" rx="2" />
          <path d="M-9 -14 L0 -8 L9 -14" stroke="#0b1020" fill="none" />
          <text y="-18" textAnchor="middle">
            {p.label}
          </text>
          <animateMotion dur="2.2s" fill="freeze" path={pathBetween(p.from, p.to)} />
        </g>
      ))}
      <text className="ground-title" x={OFF.x} y={VIEW.h - 22} textAnchor="middle">
        THE CONTENT FACTORY
      </text>
    </svg>
  );
};
