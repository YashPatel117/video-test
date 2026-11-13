import React from 'react';
import {AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Backdrop} from '../components/Backdrop';
import {FONTS} from '../lib/fonts';
import {layoutFor} from '../lib/theme';
import {num} from '../three/common';
import type {SceneProps} from './types';

type Bar = {label: string; value: number; highlight?: boolean};

const parseBars = (v: unknown): Bar[] =>
  Array.isArray(v)
    ? v
        .filter((b): b is Record<string, unknown> => typeof b === 'object' && b !== null)
        .map((b) => ({label: String(b.label ?? ''), value: num(b.value, 0), highlight: b.highlight === true}))
    : [];

const fmt = (n: number, decimals: number) =>
  n.toLocaleString('en-US', {minimumFractionDigits: decimals, maximumFractionDigits: decimals});

/**
 * Animated statistic: big count-up number with label, plus optional comparison bars.
 * params: { value: number, prefix?, suffix?, decimals?, label?, context?, bars?: [{label, value, highlight?}] }
 */
export const StatScene: React.FC<SceneProps> = ({seg, format, palette, index}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const L = layoutFor(format);
  const portrait = format === 'portrait';
  const params = seg.visual.params ?? {};
  const value = num(params.value, 0);
  const decimals = num(params.decimals, 0);
  const prefix = typeof params.prefix === 'string' ? params.prefix : '';
  const suffix = typeof params.suffix === 'string' ? params.suffix : '';
  const label = typeof params.label === 'string' ? params.label : seg.onScreenText ?? '';
  const context = typeof params.context === 'string' ? params.context : '';
  const bars = parseBars(params.bars);
  const maxBar = Math.max(1, ...bars.map((b) => b.value));

  const count = interpolate(frame, [6, 6 + fps * 1.4], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1)});
  const enter = spring({frame, fps, config: {damping: 200}});
  const ring = interpolate(frame, [0, fps * 1.6], [0, 1], {extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic)});
  const numSize = portrait ? 230 : 250;
  const ringSize = portrait ? 640 : 520;

  const hasRing = bars.length === 0;
  const ringPad = hasRing ? (ringSize - numSize) / 2 - 40 : 0;
  const number = (
    <div style={{position: 'relative', display: 'flex', flexDirection: 'column', alignItems: bars.length && !portrait ? 'flex-start' : 'center'}}>
      <div style={{position: 'relative', display: 'flex', justifyContent: 'center', alignItems: 'center'}}>
        {hasRing ? (
          <svg
            width={ringSize}
            height={ringSize}
            style={{position: 'absolute', left: '50%', top: '50%', transform: `translate(-50%,-50%) rotate(${frame * 0.3 - 90}deg)`}}
          >
            <defs>
              <linearGradient id={`g${index}`} x1="0" x2="1">
                <stop offset="0" stopColor={palette.accent2} />
                <stop offset="1" stopColor={palette.accent} />
              </linearGradient>
            </defs>
            <circle cx={ringSize / 2} cy={ringSize / 2} r={ringSize / 2 - 10} stroke="rgba(255,255,255,0.08)" strokeWidth={4} fill="none" />
            <circle
              cx={ringSize / 2}
              cy={ringSize / 2}
              r={ringSize / 2 - 10}
              stroke={`url(#g${index})`}
              strokeWidth={8}
              strokeLinecap="round"
              fill="none"
              strokeDasharray={Math.PI * (ringSize - 20)}
              strokeDashoffset={Math.PI * (ringSize - 20) * (1 - ring * 0.82)}
            />
          </svg>
        ) : null}
        <div
          style={{
            fontFamily: FONTS.display,
            fontWeight: 700,
            fontSize: numSize,
            lineHeight: 1,
            letterSpacing: '-0.05em',
            whiteSpace: 'nowrap',
            fontVariantNumeric: 'tabular-nums',
            background: `linear-gradient(180deg, ${palette.text} 20%, ${palette.accent} 120%)`,
            WebkitBackgroundClip: 'text',
            backgroundClip: 'text',
            color: 'transparent',
            filter: `drop-shadow(0 18px 50px ${palette.accent}44)`,
            transform: `scale(${0.9 + 0.1 * enter})`,
          }}
        >
          {prefix}
          {fmt(value * count, decimals)}
          <span style={{fontSize: numSize * 0.4, letterSpacing: '-0.02em'}}>{suffix}</span>
        </div>
      </div>
      {label ? (
        <div
          style={{
            marginTop: 26 + ringPad,
            fontFamily: FONTS.body,
            fontWeight: 800,
            fontSize: portrait ? 48 : 40,
            color: palette.text,
            maxWidth: portrait ? 860 : 720,
            textAlign: bars.length && !portrait ? 'left' : 'center',
            lineHeight: 1.2,
            opacity: interpolate(frame, [14, 26], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}),
          }}
        >
          {label}
        </div>
      ) : null}
      {context ? (
        <div
          style={{
            marginTop: 14,
            fontFamily: FONTS.body,
            fontWeight: 600,
            fontSize: portrait ? 32 : 26,
            color: palette.muted,
            letterSpacing: '0.02em',
            opacity: interpolate(frame, [22, 34], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}),
          }}
        >
          {context}
        </div>
      ) : null}
    </div>
  );

  const barList = bars.length ? (
    <div style={{display: 'flex', flexDirection: 'column', gap: portrait ? 30 : 26, width: portrait ? '100%' : 760}}>
      {bars.map((b, i) => {
        const g = spring({frame: frame - 18 - i * 6, fps, config: {damping: 18, mass: 0.9}});
        const hi = b.highlight;
        return (
          <div key={i}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontFamily: FONTS.body,
                fontWeight: 700,
                fontSize: portrait ? 34 : 28,
                color: hi ? palette.text : palette.muted,
                marginBottom: 10,
                opacity: g,
              }}
            >
              <span>{b.label}</span>
              <span style={{fontVariantNumeric: 'tabular-nums', color: hi ? palette.accent : palette.muted}}>{fmt(b.value * g, decimals)}{suffix}</span>
            </div>
            <div style={{height: portrait ? 26 : 22, borderRadius: 99, background: 'rgba(255,255,255,0.08)', overflow: 'hidden'}}>
              <div
                style={{
                  height: '100%',
                  width: `${(b.value / maxBar) * 100 * g}%`,
                  borderRadius: 99,
                  background: hi ? `linear-gradient(90deg, ${palette.accent2}, ${palette.accent})` : 'rgba(255,255,255,0.35)',
                  boxShadow: hi ? `0 0 24px ${palette.accent}88` : 'none',
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  ) : null;

  return (
    <AbsoluteFill>
      <Backdrop palette={palette} seed={index + 3} />
      <AbsoluteFill
        style={{
          padding: `${L.safeTop}px ${L.safeX}px ${portrait ? L.safeBottom + 200 : L.safeBottom + 120}px`,
          flexDirection: portrait || !barList ? 'column' : 'row',
          justifyContent: 'center',
          alignItems: 'center',
          gap: portrait ? 90 : 140,
        }}
      >
        {number}
        {barList}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
