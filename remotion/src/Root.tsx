import React from 'react';
import {Composition, Still} from 'remotion';
import {Thumbnail} from './compositions/Thumbnail';
import samplePlan from '../../samples/plan.sample.json';
import type {PlanInput} from '../../pipeline/schema';
import {FPS} from './lib/timeline';
import {LongVideo, Short, calcLong, calcShort, type VideoProps} from './compositions';
import './lib/fonts';

// Default props let the Studio preview the sample plan; renders always pass inputProps.
const defaultProps: VideoProps = {plan: samplePlan as PlanInput, brandName: 'Breaking Nautanki'};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="LongVideo"
        component={LongVideo}
        width={1920}
        height={1080}
        fps={FPS}
        durationInFrames={300}
        defaultProps={defaultProps}
        calculateMetadata={calcLong}
      />
      <Composition
        id="Short"
        component={Short}
        width={1080}
        height={1920}
        fps={FPS}
        durationInFrames={300}
        defaultProps={defaultProps}
        calculateMetadata={calcShort}
      />
      <Still id="Thumbnail" component={Thumbnail} width={1280} height={720} defaultProps={{plan: samplePlan as PlanInput, brandName: 'Breaking Nautanki'}} />
    </>
  );
};
