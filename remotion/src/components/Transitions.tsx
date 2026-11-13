import {linearTiming, springTiming, type TransitionPresentation, type TransitionPresentationComponentProps, type TransitionTiming} from '@remotion/transitions';
import {fade} from '@remotion/transitions/fade';
import {slide} from '@remotion/transitions/slide';
import React from 'react';
import {AbsoluteFill, Easing, interpolate} from 'remotion';
import type {Transition} from '../../../pipeline/schema';
import type {Format} from '../lib/theme';

// --- zoom: outgoing scene punches in and fades, incoming settles from slightly large ---
type Empty = Record<string, never>;
const ZoomComponent: React.FC<TransitionPresentationComponentProps<Empty>> = ({children, presentationDirection, presentationProgress}) => {
  const p = presentationProgress;
  const exiting = presentationDirection === 'exiting';
  const scale = exiting ? interpolate(p, [0, 1], [1, 1.6]) : interpolate(p, [0, 1], [1.25, 1]);
  const opacity = exiting ? interpolate(p, [0.3, 1], [1, 0], {extrapolateLeft: 'clamp'}) : interpolate(p, [0, 0.55], [0, 1], {extrapolateRight: 'clamp'});
  const blur = exiting ? p * 14 : (1 - p) * 10;
  return <AbsoluteFill style={{transform: `scale(${scale})`, opacity, filter: `blur(${blur}px)`}}>{children}</AbsoluteFill>;
};
const zoom = (): TransitionPresentation<Empty> => ({component: ZoomComponent, props: {}});

// --- whip: fast horizontal pan with motion blur ---
type WhipProps = {width: number};
const WhipComponent: React.FC<TransitionPresentationComponentProps<WhipProps>> = ({children, presentationDirection, presentationProgress, passedProps}) => {
  const p = Easing.inOut(Easing.cubic)(presentationProgress);
  const exiting = presentationDirection === 'exiting';
  const x = exiting ? -p * passedProps.width : (1 - p) * passedProps.width;
  const blur = Math.sin(presentationProgress * Math.PI) * 28;
  return (
    <AbsoluteFill style={{transform: `translateX(${x}px)`, filter: `blur(${blur}px)`}}>
      {children}
    </AbsoluteFill>
  );
};
const whip = (width: number): TransitionPresentation<WhipProps> => ({component: WhipComponent, props: {width}});

// TransitionSeries.Transition accepts any presentation; erase the props type here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPresentation = TransitionPresentation<any>;

export const transitionFor = (
  type: Transition,
  frames: number,
  format: Format,
  width: number,
): {presentation: AnyPresentation; timing: TransitionTiming} | null => {
  if (type === 'cut' || frames <= 0) return null;
  const timing = linearTiming({durationInFrames: frames, easing: Easing.inOut(Easing.cubic)});
  switch (type) {
    case 'fade':
      return {presentation: fade(), timing};
    case 'slide':
      return {
        presentation: slide({direction: format === 'landscape' ? 'from-right' : 'from-bottom'}),
        timing: springTiming({config: {damping: 200}, durationInFrames: frames}),
      };
    case 'zoom':
      return {presentation: zoom(), timing};
    case 'whip':
      return {presentation: whip(width), timing};
  }
};
