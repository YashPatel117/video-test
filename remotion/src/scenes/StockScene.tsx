import {Video} from '@remotion/media';
import React from 'react';
import {AbsoluteFill, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {Backdrop} from '../components/Backdrop';
import {LowerThird} from '../components/LowerThird';
import type {SceneProps} from './types';

/** Real footage clip, cover-cropped to the format, with a slow push-in and grade. */
export const StockScene: React.FC<SceneProps> = ({seg, format, palette, index}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const {visual} = seg;
  const file = format === 'portrait' && visual.srcPortrait ? visual.srcPortrait : visual.src;
  const t = interpolate(frame, [0, seg.durationInFrames], [0, 1]);
  const push =
    visual.motion === 'zoom_out' ? 1.12 - t * 0.1 : visual.motion === 'none' ? 1.02 : visual.motion === 'pan_left' || visual.motion === 'pan_right' ? 1.12 : 1.02 + t * 0.1;
  const panX = visual.motion === 'pan_left' ? interpolate(t, [0, 1], [4, -4]) : visual.motion === 'pan_right' ? interpolate(t, [0, 1], [-4, 4]) : 0;

  return (
    <AbsoluteFill style={{backgroundColor: palette.bg, overflow: 'hidden'}}>
      {file ? (
        <AbsoluteFill style={{transform: `scale(${push}) translateX(${panX}%)`}}>
          <Video
            src={staticFile(file)}
            muted
            loop
            trimBefore={visual.startSec && file === visual.src ? Math.round(visual.startSec * fps) : undefined}
            objectFit="cover"
            style={{width: '100%', height: '100%'}}
          />
        </AbsoluteFill>
      ) : (
        <Backdrop palette={palette} seed={index} />
      )}
      <AbsoluteFill style={{background: `linear-gradient(180deg, ${palette.bg}55 0%, ${palette.bg}00 30%, ${palette.bg}00 55%, ${palette.bg}d9 100%)`}} />
      <AbsoluteFill style={{background: palette.accent2, mixBlendMode: 'soft-light', opacity: 0.15}} />
      {seg.onScreenText ? <LowerThird text={seg.onScreenText} palette={palette} format={format} durationInFrames={seg.durationInFrames} /> : null}
    </AbsoluteFill>
  );
};
