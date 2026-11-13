import React from 'react';
import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion';
import type {Palette} from '../lib/theme';

/** Thin progress bar with chapter ticks (retention cue for the long video). */
export const ProgressBar: React.FC<{palette: Palette; chapters: number[]}> = ({palette, chapters}) => {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const progress = Math.min(1, frame / Math.max(1, durationInFrames - 1));
  return (
    <AbsoluteFill style={{justifyContent: 'flex-end', pointerEvents: 'none'}}>
      <div style={{position: 'relative', height: 6, background: 'rgba(255,255,255,0.12)'}}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            width: `${progress * 100}%`,
            background: `linear-gradient(90deg, ${palette.accent2}, ${palette.accent})`,
            boxShadow: `0 0 18px ${palette.accent}aa`,
          }}
        />
        {chapters.map((c) => (
          <div
            key={c}
            style={{
              position: 'absolute',
              left: `${(c / durationInFrames) * 100}%`,
              top: 0,
              bottom: 0,
              width: 3,
              background: 'rgba(0,0,0,0.65)',
            }}
          />
        ))}
      </div>
    </AbsoluteFill>
  );
};
