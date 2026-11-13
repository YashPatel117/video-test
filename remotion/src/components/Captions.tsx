import {createTikTokStyleCaptions, type TikTokPage} from '@remotion/captions';
import React, {useMemo} from 'react';
import {AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import type {CaptionStyle, CaptionsFile} from '../../../pipeline/schema';
import {FONTS} from '../lib/fonts';
import type {Format, Palette} from '../lib/theme';
import {layoutFor} from '../lib/theme';
import type {TimedSegment} from '../lib/timeline';
import {wordsForSegment} from '../lib/timeline';

type PlacedPage = {key: string; from: number; durationInFrames: number; page: TikTokPage};

/**
 * Word-by-word highlighted captions. Pages are built per segment (so a page
 * never spans two scenes) and placed at absolute frames on the composition.
 */
export const Captions: React.FC<{
  timed: TimedSegment[];
  captions?: CaptionsFile;
  format: Format;
  palette: Palette;
  styleName: CaptionStyle;
}> = ({timed, captions, format, palette, styleName}) => {
  const {fps} = useVideoConfig();
  const placed = useMemo(() => {
    const out: PlacedPage[] = [];
    for (const seg of timed) {
      const words = wordsForSegment(seg, captions);
      const {pages} = createTikTokStyleCaptions({
        captions: words,
        combineTokensWithinMilliseconds: format === 'landscape' ? 1500 : 800,
      });
      const segAudioStart = seg.from + seg.speechStartFrame;
      const segEnd = seg.from + seg.durationInFrames;
      pages.forEach((page, i) => {
        const from = segAudioStart + Math.floor((page.startMs / 1000) * fps);
        const nextStart = pages[i + 1] ? segAudioStart + Math.floor((pages[i + 1].startMs / 1000) * fps) : undefined;
        const end = Math.min(nextStart ?? from + Math.ceil(((page.durationMs + 350) / 1000) * fps), segEnd);
        if (end > from) out.push({key: `${seg.key}-${i}`, from, durationInFrames: end - from, page});
      });
    }
    return out;
  }, [timed, captions, format, fps]);

  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {placed.map((p) => (
        <Sequence key={p.key} from={p.from} durationInFrames={p.durationInFrames} name={`caption ${p.key}`}>
          <CaptionPage page={p.page} format={format} palette={palette} styleName={styleName} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};

const CaptionPage: React.FC<{page: TikTokPage; format: Format; palette: Palette; styleName: CaptionStyle}> = ({
  page,
  format,
  palette,
  styleName,
}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const L = layoutFor(format);
  // Frame 0 of this Sequence == page.startMs.
  const nowMs = page.startMs + (frame / fps) * 1000;
  const enter = spring({frame, fps, config: {damping: 18, stiffness: 220, mass: 0.6}});
  const portrait = format === 'portrait';
  const fontSize = L.caption;
  let activeIdx = -1;
  page.tokens.forEach((t, i) => {
    if (nowMs >= t.fromMs) activeIdx = i;
  });

  return (
    <AbsoluteFill style={{justifyContent: 'flex-end', alignItems: 'center', paddingBottom: L.captionBottom}}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          columnGap: fontSize * 0.3,
          rowGap: fontSize * 0.1,
          maxWidth: portrait ? 900 : 1500,
          padding: `0 ${L.safeX}px`,
          transform: `translateY(${(1 - enter) * 24}px) scale(${0.94 + 0.06 * enter})`,
          opacity: interpolate(enter, [0, 0.5], [0, 1], {extrapolateRight: 'clamp'}),
          fontFamily: FONTS.body,
          fontWeight: 900,
          fontSize,
          lineHeight: 1.12,
          letterSpacing: portrait ? '-0.01em' : '-0.015em',
          textTransform: portrait ? 'uppercase' : 'none',
        }}
      >
        {page.tokens.map((t, i) => {
          const active = i === activeIdx;
          const spoken = i <= activeIdx;
          const pop = spring({frame: frame - Math.floor(((t.fromMs - page.startMs) / 1000) * fps), fps, config: {damping: 14, stiffness: 260}});
          const scale = active ? 1 + 0.06 * pop * (styleName === 'pop' ? 1 : 0.4) : 1;
          const lift = active && styleName === 'pop' ? -fontSize * 0.06 * pop : 0;
          const base: React.CSSProperties = {
            display: 'inline-block',
            position: 'relative',
            color: palette.text,
            opacity: spoken || styleName !== 'underline' ? 1 : 0.55,
            transform: `translateY(${lift}px) scale(${scale})`,
            margin: active && styleName === 'pop' ? `0 ${fontSize * 0.14 * pop}px` : undefined,
            WebkitTextStroke: `${portrait ? 10 : 7}px rgba(0,0,0,0.85)`,
            paintOrder: 'stroke fill',
            textShadow: '0 6px 24px rgba(0,0,0,0.55)',
          };
          if (active && styleName === 'pop') base.color = palette.accent;
          if (active && styleName === 'box') {
            Object.assign(base, {
              color: '#0b0b10',
              WebkitTextStroke: '0px transparent',
              textShadow: 'none',
              background: palette.accent,
              borderRadius: fontSize * 0.18,
              padding: `0 ${fontSize * 0.16}px`,
              margin: `0 -${fontSize * 0.16}px`,
              boxShadow: `0 10px 30px ${palette.accent}55`,
            });
          }
          return (
            <span key={i} style={base}>
              {t.text.trim()}
              {active && styleName === 'underline' ? (
                <span
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: -fontSize * 0.08,
                    height: fontSize * 0.1,
                    borderRadius: 99,
                    background: `linear-gradient(90deg, ${palette.accent}, ${palette.accent2})`,
                    transform: `scaleX(${pop})`,
                    transformOrigin: 'left',
                  }}
                />
              ) : null}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
