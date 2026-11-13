import React from 'react';
import {AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import type {Palette} from '../lib/theme';

/** Slow-moving aurora gradient + faint grid. Used behind text / stat scenes. */
export const Backdrop: React.FC<{palette: Palette; seed?: number; grid?: boolean}> = ({palette, seed = 0, grid = true}) => {
  const frame = useCurrentFrame();
  const {width, height} = useVideoConfig();
  const t = (frame + seed * 97) / 30;
  const blob = (i: number, color: string, size: number) => {
    const x = 50 + Math.sin(t * 0.21 + i * 2.1) * 32;
    const y = 50 + Math.cos(t * 0.17 + i * 1.7) * 28;
    return `radial-gradient(${size}px circle at ${x}% ${y}%, ${color}55 0%, ${color}00 70%)`;
  };
  const big = Math.max(width, height);
  return (
    <AbsoluteFill style={{background: `linear-gradient(160deg, ${palette.bg} 0%, ${palette.bg2} 100%)`}}>
      <AbsoluteFill
        style={{
          background: [blob(0, palette.accent2, big * 0.7), blob(1, palette.accent, big * 0.45), blob(2, palette.three.c, big * 0.5)].join(','),
          filter: 'blur(40px)',
        }}
      />
      {grid ? (
        <AbsoluteFill
          style={{
            backgroundImage: `linear-gradient(${palette.text}0d 1px, transparent 1px), linear-gradient(90deg, ${palette.text}0d 1px, transparent 1px)`,
            backgroundSize: '80px 80px',
            backgroundPosition: `${interpolate(frame, [0, 600], [0, 80])}px ${interpolate(frame, [0, 600], [0, 40])}px`,
            maskImage: 'radial-gradient(ellipse at center, black 20%, transparent 75%)',
            WebkitMaskImage: 'radial-gradient(ellipse at center, black 20%, transparent 75%)',
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
