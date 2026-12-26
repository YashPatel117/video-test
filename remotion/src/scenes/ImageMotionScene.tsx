import React from 'react';
import {AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame} from 'remotion';
import {Backdrop} from '../components/Backdrop';
import {LowerThird} from '../components/LowerThird';
import type {SceneProps} from './types';

/** Still image with cinematic motion: Ken Burns zoom / pan, or a 2.5D parallax card. */
export const ImageMotionScene: React.FC<SceneProps> = ({seg, format, palette, index}) => {
  const frame = useCurrentFrame();
  const {visual} = seg;
  const t = interpolate(frame, [0, seg.durationInFrames], [0, 1], {easing: Easing.inOut(Easing.sin)});
  const file = format === 'portrait' && visual.srcPortrait ? visual.srcPortrait : visual.src;
  const src = file ? staticFile(file) : null;

  if (!src) {
    return (
      <AbsoluteFill>
        <Backdrop palette={palette} seed={index} />
        {seg.onScreenText ? <LowerThird text={seg.onScreenText} palette={palette} format={format} durationInFrames={seg.durationInFrames} /> : null}
      </AbsoluteFill>
    );
  }

  const motion = visual.motion;
  let content: React.ReactNode;

  // A photo too small to fill the frame, or a tall one in a wide frame (heads get cut off), is shown whole, as a framed print.
  const ownPortrait = format === 'portrait' && Boolean(visual.srcPortrait);
  const framed = !ownPortrait && visual.aspect !== undefined && (visual.small || (format === 'landscape' && visual.aspect < 1.2));

  if (framed) {
    const [boxW, boxH] = format === 'landscape' ? [1240, 800] : [960, 1080];
    const w = Math.min(boxW, boxH * visual.aspect!);
    const dir = index % 2 ? 1 : -1;
    content = (
      <>
        <AbsoluteFill style={{transform: `scale(${1.3 + t * 0.1})`, filter: 'blur(34px) brightness(0.42) saturate(1.25)'}}>
          <Img src={src} style={{width: '100%', height: '100%', objectFit: 'cover'}} />
        </AbsoluteFill>
        <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', paddingBottom: format === 'landscape' ? 70 : 260}}>
          <div
            style={{
              width: w,
              aspectRatio: `${visual.aspect}`,
              padding: 12,
              boxSizing: 'content-box',
              background: '#f6f3ec',
              boxShadow: '0 40px 110px rgba(0,0,0,0.65)',
              transform: `translateX(${(t - 0.5) * 26 * dir}px) rotate(${dir * (1.3 - t * 0.8)}deg) scale(${0.97 + t * 0.06})`,
            }}
          >
            <Img src={src} style={{display: 'block', width: '100%', height: '100%', objectFit: 'cover'}} />
          </div>
        </AbsoluteFill>
      </>
    );
  } else if (motion === 'parallax') {
    const fgW = format === 'landscape' ? 74 : 88;
    content = (
      <>
        <AbsoluteFill style={{transform: `scale(${1.35 + t * 0.1}) translateX(${(t - 0.5) * 4}%)`, filter: 'blur(28px) brightness(0.55) saturate(1.3)'}}>
          <Img src={src} style={{width: '100%', height: '100%', objectFit: 'cover'}} />
        </AbsoluteFill>
        <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', perspective: 1600}}>
          <div
            style={{
              width: `${fgW}%`,
              aspectRatio: '16 / 9',
              borderRadius: 28,
              overflow: 'hidden',
              boxShadow: '0 50px 120px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.12)',
              transform: `translateX(${(0.5 - t) * 5}%) rotateY(${(t - 0.5) * -12}deg) rotateX(${(t - 0.5) * 4}deg) scale(${0.96 + t * 0.06})`,
            }}
          >
            <Img src={src} style={{width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${1.15 - t * 0.08})`}} />
          </div>
        </AbsoluteFill>
      </>
    );
  } else {
    let transform = '';
    switch (motion) {
      case 'zoom_in':
        transform = `scale(${1.04 + t * 0.2}) translate(${t * -1.5}%, ${t * -1}%)`;
        break;
      case 'zoom_out':
        transform = `scale(${1.26 - t * 0.2}) translate(${(1 - t) * 1.5}%, 0)`;
        break;
      case 'pan_left':
        transform = `scale(1.22) translateX(${interpolate(t, [0, 1], [6, -6])}%)`;
        break;
      case 'pan_right':
        transform = `scale(1.22) translateX(${interpolate(t, [0, 1], [-6, 6])}%)`;
        break;
      default:
        transform = `scale(${1.05 + t * 0.03})`;
    }
    content = (
      <AbsoluteFill style={{transform}}>
        <Img src={src} style={{width: '100%', height: '100%', objectFit: 'cover'}} />
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill style={{backgroundColor: palette.bg, overflow: 'hidden'}}>
      {content}
      {/* color grade + legibility gradient */}
      <AbsoluteFill style={{background: `linear-gradient(180deg, ${palette.bg}00 45%, ${palette.bg}cc 100%)`}} />
      <AbsoluteFill style={{background: palette.accent2, mixBlendMode: 'soft-light', opacity: 0.18}} />
      {seg.onScreenText ? <LowerThird text={seg.onScreenText} palette={palette} format={format} durationInFrames={seg.durationInFrames} /> : null}
    </AbsoluteFill>
  );
};
