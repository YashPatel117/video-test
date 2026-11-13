import {ThreeCanvas} from '@remotion/three';
import React from 'react';
import {AbsoluteFill, useVideoConfig} from 'remotion';
import {Backdrop} from '../components/Backdrop';
import {LowerThird} from '../components/LowerThird';
import {Bars3D} from '../three/Bars3D';
import {Flythrough} from '../three/Flythrough';
import {Globe} from '../three/Globe';
import {Model} from '../three/Model';
import {Particles} from '../three/Particles';
import {Planet} from '../three/Planet';
import type {SceneProps} from './types';

/** Real-time 3D scene (Three.js via @remotion/three), picked by visual.template. */
export const ThreeScene: React.FC<SceneProps> = ({seg, format, palette, index}) => {
  const {width, height} = useVideoConfig();
  const params = seg.visual.params ?? {};
  const common = {params, palette, durationInFrames: seg.durationInFrames, portrait: format === 'portrait'};

  let body: React.ReactNode;
  switch (seg.visual.template) {
    case 'planet':
      body = <Planet {...common} />;
      break;
    case 'globe':
      body = <Globe {...common} />;
      break;
    case 'particles':
      body = <Particles {...common} />;
      break;
    case 'bar3d':
      body = <Bars3D {...common} />;
      break;
    case 'camera_flythrough':
      body = <Flythrough {...common} />;
      break;
    case 'model':
    default:
      body = <Model {...common} src={seg.visual.src} />;
  }

  return (
    <AbsoluteFill>
      <Backdrop palette={palette} seed={index} grid={false} />
      <ThreeCanvas width={width} height={height} gl={{antialias: true, alpha: true}} camera={{fov: 40, near: 0.1, far: 400}}>
        {body}
      </ThreeCanvas>
      <AbsoluteFill style={{background: `linear-gradient(180deg, ${palette.bg}00 60%, ${palette.bg}aa 100%)`}} />
      {seg.onScreenText ? <LowerThird text={seg.onScreenText} palette={palette} format={format} durationInFrames={seg.durationInFrames} /> : null}
    </AbsoluteFill>
  );
};
