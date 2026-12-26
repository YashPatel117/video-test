import {Audio} from '@remotion/media';
import React, {useMemo} from 'react';
import {interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {cueGainAt, type CuePoint} from '../lib/music';

const ATTACK = 6; // frames to duck down before speech starts
const RELEASE = 14; // frames to swell back after speech ends

/**
 * Background music with sidechain-style ducking: `volume` while narration
 * plays, `gapVolume` in pauses, plus fade in/out at the edges.
 * `cues` (per-scene music level from the plan) scale the result; 0 = no music in that scene.
 */
export const MusicBed: React.FC<{
  src: string;
  volume: number;
  /** [start, end) frames where narration is audible. */
  speech: [number, number][];
  cues: CuePoint[];
}> = ({src, volume, speech, cues}) => {
  const frame = useCurrentFrame();
  const {fps, durationInFrames} = useVideoConfig();
  const gapVolume = Math.min(0.45, volume * 2.2);
  const sorted = useMemo(() => [...speech].sort((a, b) => a[0] - b[0]), [speech]);

  // 1 = fully ducked (speech), 0 = open (gap).
  let duck = 0;
  for (const [s, e] of sorted) {
    if (frame >= s - ATTACK && frame < e + RELEASE) {
      const inRamp = interpolate(frame, [s - ATTACK, s], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
      const outRamp = interpolate(frame, [e, e + RELEASE], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
      duck = Math.max(duck, Math.min(inRamp, outRamp));
    }
    if (s - ATTACK > frame) break;
  }
  const edge = Math.min(
    interpolate(frame, [0, fps * 1], [0, 1], {extrapolateRight: 'clamp'}),
    interpolate(frame, [durationInFrames - fps * 2, durationInFrames - 1], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}),
  );
  const v = (gapVolume + (volume - gapVolume) * duck) * edge * cueGainAt(cues, frame);
  return <Audio src={staticFile(src)} volume={v} loop />;
};
