import React from 'react';
import {interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {FONTS} from '../lib/fonts';
import type {Format, Palette} from '../lib/theme';
import {layoutFor} from '../lib/theme';

/** Glass card with an accent bar, used for onScreenText over footage / images. */
export const LowerThird: React.FC<{
  text: string;
  palette: Palette;
  format: Format;
  /** Segment length in frames (the card fades out just before it ends). */
  durationInFrames: number;
  kicker?: string;
}> = ({text, palette, format, durationInFrames, kicker}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const L = layoutFor(format);
  const enter = spring({frame: frame - 8, fps, config: {damping: 200}});
  const exit = interpolate(frame, [durationInFrames - 14, durationInFrames - 2], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const barW = interpolate(enter, [0, 1], [0, 100]);
  const fontSize = format === 'landscape' ? 54 : 64;
  return (
    <div
      style={{
        position: 'absolute',
        left: L.safeX,
        right: format === 'portrait' ? L.safeX : undefined,
        top: format === 'portrait' ? L.safeTop : undefined,
        bottom: format === 'landscape' ? L.lowerThirdBottom : undefined,
        maxWidth: format === 'landscape' ? 1100 : undefined,
        opacity: enter * (1 - exit),
        transform: `translateX(${(1 - enter) * -60}px)`,
      }}
    >
      {kicker ? (
        <div
          style={{
            fontFamily: FONTS.body,
            fontWeight: 800,
            fontSize: fontSize * 0.36,
            letterSpacing: '0.24em',
            textTransform: 'uppercase',
            color: palette.accent,
            marginBottom: 14,
          }}
        >
          {kicker}
        </div>
      ) : null}
      <div
        style={{
          display: 'inline-block',
          padding: `${fontSize * 0.34}px ${fontSize * 0.5}px`,
          borderRadius: 18,
          background: 'rgba(10,10,18,0.42)',
          backdropFilter: 'blur(18px) saturate(140%)',
          WebkitBackdropFilter: 'blur(18px) saturate(140%)',
          border: '1px solid rgba(255,255,255,0.14)',
          boxShadow: '0 20px 60px rgba(0,0,0,0.35)',
          fontFamily: FONTS.display,
          fontWeight: 700,
          fontSize,
          lineHeight: 1.08,
          letterSpacing: '-0.02em',
          color: palette.text,
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: 6,
            height: `${barW}%`,
            background: `linear-gradient(180deg, ${palette.accent}, ${palette.accent2})`,
          }}
        />
        {/* "*word*" → accent colour (same convention as Headline). */}
        {text.split(/(\*[^*]+\*)/).map((part, i) =>
          /^\*[^*]+\*$/.test(part) ? (
            <span key={i} style={{color: palette.accent}}>
              {part.slice(1, -1)}
            </span>
          ) : (
            part
          ),
        )}
      </div>
    </div>
  );
};
