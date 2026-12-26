import {Audio} from '@remotion/media';
import {TransitionSeries} from '@remotion/transitions';
import React, {useMemo} from 'react';
import {AbsoluteFill, Sequence, staticFile, useVideoConfig} from 'remotion';
import type {CaptionsFile, Plan} from '../../../pipeline/schema';
import {Captions} from '../components/Captions';
import {FilmOverlay} from '../components/FilmOverlay';
import {MusicBed} from '../components/MusicBed';
import {ProgressBar} from '../components/ProgressBar';
import {transitionFor} from '../components/Transitions';
import {Watermark} from '../components/Watermark';
import {cuePoints} from '../lib/music';
import {PALETTES, type Format} from '../lib/theme';
import {layoutSegments, type Segment} from '../lib/timeline';
import {SceneRenderer} from '../scenes/SceneRenderer';

/** Renders a list of segments with transitions, narration audio, music and overlays. */
export const VideoTimeline: React.FC<{
  plan: Plan;
  segments: Segment[];
  captions?: CaptionsFile;
  format: Format;
  brandName: string;
}> = ({plan, segments, captions, format, brandName}) => {
  const {fps, width} = useVideoConfig();
  const palette = PALETTES[plan.style.palette];
  const {timed} = useMemo(() => layoutSegments(segments, fps), [segments, fps]);
  const speech = useMemo(
    () =>
      timed
        .filter((s) => s.audio)
        .map((s): [number, number] => {
          const start = s.from + s.speechStartFrame;
          return [start, start + Math.ceil(s.speechSec * fps)];
        }),
    [timed, fps],
  );
  const cues = useMemo(() => cuePoints(timed), [timed]);
  const chapters = useMemo(
    () => timed.filter((s, i) => i > 0 && s.role !== timed[i - 1].role).map((s) => s.from + s.transitionInFrames),
    [timed],
  );

  const series: React.ReactNode[] = [];
  timed.forEach((seg, i) => {
    const tr = i > 0 ? transitionFor(seg.transition, seg.transitionInFrames, format, width) : null;
    if (tr) {
      series.push(<TransitionSeries.Transition key={`t-${seg.key}`} presentation={tr.presentation} timing={tr.timing} />);
    }
    series.push(
      <TransitionSeries.Sequence key={seg.key} durationInFrames={seg.durationInFrames} name={`${seg.key} · ${seg.visual.type}`}>
        <SceneRenderer seg={seg} format={format} palette={palette} index={i} />
      </TransitionSeries.Sequence>,
    );
  });

  return (
    <AbsoluteFill style={{backgroundColor: palette.bg}}>
      <TransitionSeries>{series}</TransitionSeries>

      {/* Narration: one clip per segment, starting at its speech offset (Phase 2 fills seg.audio). */}
      {timed.map((seg) =>
        seg.audio ? (
          <Sequence key={`a-${seg.key}`} from={seg.from + seg.speechStartFrame} name={`voice ${seg.key}`} layout="none">
            <Audio src={staticFile(seg.audio)} />
          </Sequence>
        ) : null,
      )}
      {plan.music.src ? <MusicBed src={plan.music.src} volume={plan.music.volume} speech={speech} cues={cues} /> : null}

      <Captions
        timed={timed.filter((s) => !s.variant)}
        captions={captions}
        format={format}
        palette={palette}
        styleName={plan.style.captionStyle}
      />
      <FilmOverlay />
      <Watermark name={brandName} palette={palette} format={format} />
      {format === 'landscape' ? <ProgressBar palette={palette} chapters={chapters} /> : null}
    </AbsoluteFill>
  );
};
