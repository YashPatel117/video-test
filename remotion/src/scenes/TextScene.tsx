import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Backdrop} from '../components/Backdrop';
import {Headline} from '../components/Headline';
import {FONTS} from '../lib/fonts';
import {layoutFor} from '../lib/theme';
import type {SceneProps} from './types';

const KICKER: Record<string, string> = {
  hook: '',
  intro: 'The question',
  point: 'Key idea',
  stat: 'By the numbers',
  story: 'The story',
  outro: 'The takeaway',
  cta: 'Before you go',
};
const KICKER_HI: typeof KICKER = {hook: '', intro: 'सवाल', point: 'मुख्य बात', stat: 'आँकड़े', story: 'कहानी', outro: 'निचोड़', cta: 'जाने से पहले'};

/** Kinetic typography over an animated gradient backdrop. */
export const TextScene: React.FC<SceneProps> = ({seg, format, palette, index}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const L = layoutFor(format);
  const portrait = format === 'portrait';
  const text = seg.onScreenText ?? seg.narration;
  const isHook = seg.variant === 'hook';
  const isOutro = seg.variant === 'outro';
  const long = text.length > 60;
  const size = isHook ? L.headline * 1.05 : long ? L.headline * 0.62 : L.headline;

  // Hook: quick punch-in + accent flash so the first 2 s grab attention.
  // Hook words start already mid-animation so frame 0 (often the Shorts thumbnail) shows readable text.
  const punch = isHook ? spring({frame: frame + 6, fps, config: {damping: 10, stiffness: 180}}) : 1;
  const flash = isHook ? interpolate(frame, [0, 2, 9], [0, 0.3, 0], {extrapolateRight: 'clamp'}) : 0;
  const line = spring({frame: frame - 4, fps, config: {damping: 200}});
  const drift = interpolate(frame, [0, seg.durationInFrames], [1, 1.06]);
  const kicker = isHook || isOutro ? '' : (/[\u0900-\u097F]/.test(seg.narration) ? KICKER_HI : KICKER)[seg.role] ?? '';

  return (
    <AbsoluteFill>
      <Backdrop palette={palette} seed={index} />
      <AbsoluteFill
        style={{
          justifyContent: portrait ? 'flex-start' : 'center',
          alignItems: 'center',
          padding: `${portrait ? L.safeTop + 260 : L.safeTop}px ${L.safeX}px ${L.safeBottom}px`,
          transform: `scale(${drift * (isHook ? 0.85 + 0.15 * punch : 1)})`,
        }}
      >
        {kicker ? (
          <div
            style={{
              fontFamily: FONTS.body,
              fontWeight: 800,
              fontSize: portrait ? 30 : 26,
              letterSpacing: /[\u0900-\u097F]/.test(kicker) ? 0 : '0.3em',
              textTransform: 'uppercase',
              color: palette.accent,
              marginBottom: 36,
              opacity: line,
              display: 'flex',
              alignItems: 'center',
              gap: 18,
            }}
          >
            <span style={{width: 60 * line, height: 3, background: palette.accent, borderRadius: 4}} />
            {kicker}
            <span style={{width: 60 * line, height: 3, background: palette.accent, borderRadius: 4}} />
          </div>
        ) : null}
        <Headline
          text={text}
          palette={palette}
          fontSize={size}
          uppercase={isHook && portrait}
          stagger={isHook ? 2 : 3}
          delay={isHook ? -10 : 0}
          maxWidth={portrait ? '100%' : 1500}
        />
        {isOutro && !/follow/i.test(text) ? (
          <div
            style={{
              marginTop: 60,
              padding: '18px 40px',
              borderRadius: 999,
              background: `linear-gradient(100deg, ${palette.accent}, ${palette.accent2})`,
              color: '#0b0b10',
              fontFamily: FONTS.body,
              fontWeight: 900,
              fontSize: portrait ? 40 : 30,
              letterSpacing: '0.04em',
              transform: `scale(${spring({frame: frame - 20, fps, config: {damping: 12}})})`,
              boxShadow: `0 20px 60px ${palette.accent}55`,
            }}
          >
            Follow for more
          </div>
        ) : null}
      </AbsoluteFill>
      {flash > 0 ? <AbsoluteFill style={{background: palette.accent, opacity: flash, mixBlendMode: 'screen'}} /> : null}
    </AbsoluteFill>
  );
};
