import React from 'react';
import {AbsoluteFill, interpolate, useCurrentFrame} from 'remotion';
import {FONTS} from '../lib/fonts';
import type {Format, Palette} from '../lib/theme';
import {layoutFor} from '../lib/theme';

export const Watermark: React.FC<{name: string; palette: Palette; format: Format}> = ({name, palette, format}) => {
  const frame = useCurrentFrame();
  const L = layoutFor(format);
  const opacity = interpolate(frame, [10, 40], [0, 0.75], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
  const size = format === 'landscape' ? 22 : 30;
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      <div
        style={{
          position: 'absolute',
          top: format === 'landscape' ? 48 : 120,
          right: format === 'landscape' ? 56 : L.safeX,
          display: 'flex',
          alignItems: 'center',
          gap: size * 0.5,
          opacity,
          fontFamily: FONTS.body,
          fontWeight: 800,
          fontSize: size,
          letterSpacing: '0.18em',
          textTransform: 'uppercase',
          color: palette.text,
          textShadow: '0 2px 12px rgba(0,0,0,0.6)',
        }}
      >
        <div
          style={{
            width: size * 0.62,
            height: size * 0.62,
            borderRadius: 99,
            background: `conic-gradient(from ${frame * 2}deg, ${palette.accent}, ${palette.accent2}, ${palette.accent})`,
            boxShadow: `0 0 16px ${palette.accent}88`,
          }}
        />
        {name}
      </div>
    </AbsoluteFill>
  );
};
