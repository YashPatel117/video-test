import React from 'react';
import {interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {FONTS} from '../lib/fonts';
import type {Palette} from '../lib/theme';

/**
 * Kinetic headline: words rise in with a staggered spring and de-blur.
 * Words wrapped in *asterisks* are drawn in the accent gradient.
 */
export const Headline: React.FC<{
  text: string;
  palette: Palette;
  fontSize: number;
  delay?: number;
  stagger?: number;
  align?: 'left' | 'center';
  maxWidth?: number | string;
  uppercase?: boolean;
}> = ({text, palette, fontSize, delay = 0, stagger = 3, align = 'center', maxWidth = '100%', uppercase = false}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const words = text.split(/\s+/).filter(Boolean);
  return (
    <div
      style={{
        fontFamily: FONTS.display,
        fontWeight: 700,
        fontSize,
        lineHeight: 1.04,
        letterSpacing: '-0.025em',
        color: palette.text,
        textAlign: align,
        maxWidth,
        textTransform: uppercase ? 'uppercase' : 'none',
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: align === 'center' ? 'center' : 'flex-start',
        columnGap: fontSize * 0.26,
        rowGap: fontSize * 0.04,
        textShadow: '0 8px 40px rgba(0,0,0,0.45)',
      }}
    >
      {words.map((raw, i) => {
        // "*word*" with optional punctuation/quotes around it, e.g. “*minutes*”.
        const m = /^([^*]*)\*([^*]+)\*([^*]*)$/.exec(raw);
        const emphasized = Boolean(m);
        const word = m ? m[2] : raw;
        const p = spring({frame: frame - delay - i * stagger, fps, config: {damping: 16, mass: 0.7, stiffness: 120}});
        return (
          <span
            key={i}
            style={{
              display: 'inline-block',
              opacity: interpolate(p, [0, 0.6], [0, 1], {extrapolateRight: 'clamp'}),
              transform: `translateY(${(1 - p) * fontSize * 0.55}px) scale(${0.92 + 0.08 * p})`,
              filter: `blur(${(1 - p) * 10}px)`,
            }}
          >
            {m?.[1]}
            <span
              style={
                emphasized
                  ? {
                      background: `linear-gradient(100deg, ${palette.accent} 0%, ${palette.accent2} 100%)`,
                      WebkitBackgroundClip: 'text',
                      backgroundClip: 'text',
                      color: 'transparent',
                      textShadow: 'none',
                    }
                  : undefined
              }
            >
              {word}
            </span>
            {m?.[3]}
          </span>
        );
      })}
    </div>
  );
};
