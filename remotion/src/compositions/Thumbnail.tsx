import React from 'react';
import {AbsoluteFill, Img, staticFile} from 'remotion';
import {PlanSchema, type PlanInput} from '../../../pipeline/schema';
import {Backdrop} from '../components/Backdrop';
import {FONTS} from '../lib/fonts';
import {PALETTES} from '../lib/theme';

export type ThumbnailProps = {
  plan: PlanInput;
  /** Background image relative to the public dir (a still from the video). */
  bgSrc?: string;
  brandName?: string;
};

/**
 * 1280x720 YouTube thumbnail: hero still, dark gradient on the text side,
 * plan.long.thumbnailText in huge type (*word* = accent colour).
 * Rendered as a still (no animation, so any frame is final).
 */
export const Thumbnail: React.FC<ThumbnailProps> = ({plan: input, bgSrc, brandName}) => {
  const plan = PlanSchema.parse(input);
  const palette = PALETTES[plan.style.palette];
  const text = (plan.long.thumbnailText || plan.long.title).trim();
  const words = text.split(/\s+/);
  // Big for 2-3 words, smaller for longer text.
  const fontSize = words.length <= 2 ? 150 : words.length <= 4 ? 118 : 92;

  return (
    <AbsoluteFill style={{backgroundColor: palette.bg}}>
      {bgSrc ? (
        <Img src={staticFile(bgSrc)} style={{width: '100%', height: '100%', objectFit: 'cover', filter: 'saturate(1.25) contrast(1.1)'}} />
      ) : (
        <Backdrop palette={palette} seed={3} />
      )}
      <AbsoluteFill
        style={{
          background: `linear-gradient(90deg, ${palette.bg}f2 0%, ${palette.bg}cc 38%, ${palette.bg}33 70%, transparent 100%)`,
        }}
      />
      <AbsoluteFill style={{padding: '0 70px', justifyContent: 'center'}}>
        <div
          style={{
            maxWidth: 760,
            fontFamily: FONTS.display,
            fontWeight: 700,
            fontSize,
            lineHeight: 0.98,
            letterSpacing: '-0.035em',
            textTransform: 'uppercase',
            color: palette.text,
            textShadow: '0 10px 40px rgba(0,0,0,0.6)',
          }}
        >
          {words.map((w, i) => {
            const m = /^([^*]*)\*([^*]+)\*([^*]*)$/.exec(w);
            return (
              <React.Fragment key={i}>
                {m ? (
                  <>
                    {m[1]}
                    <span style={{color: palette.accent}}>{m[2]}</span>
                    {m[3]}
                  </>
                ) : (
                  w
                )}{' '}
              </React.Fragment>
            );
          })}
        </div>
        <div style={{marginTop: 30, width: 140, height: 12, borderRadius: 6, background: `linear-gradient(90deg, ${palette.accent}, ${palette.accent2})`}} />
      </AbsoluteFill>
      {brandName ? (
        <div
          style={{
            position: 'absolute',
            right: 40,
            bottom: 30,
            fontFamily: FONTS.body,
            fontWeight: 800,
            fontSize: 26,
            letterSpacing: '0.2em',
            textTransform: 'uppercase',
            color: palette.text,
            opacity: 0.85,
          }}
        >
          {brandName}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
