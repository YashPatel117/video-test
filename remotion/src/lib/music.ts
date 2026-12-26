/**
 * Where the music plays. Each scene has a cue (plan `scenes[].music`); this turns the cues into a smooth gain
 * that MusicBed multiplies onto its ducked volume. Pure functions, no React.
 */
import type {MusicCue} from '../../../pipeline/schema';

/** Loudness multiplier per cue. */
export const CUE_GAIN: Record<MusicCue, number> = {off: 0, low: 0.5, normal: 1, swell: 1.5};

const FADE_BEFORE = 24; // frames before the scene starts: the change begins under the end of the previous scene
const FADE_AFTER = 6; // done just before the new scene's narration (which starts ~8 frames in)

export type CuePoint = {from: number; gain: number};

/** One point per scene where the gain changes (the first scene always has one). */
export const cuePoints = (timed: {from: number; music?: MusicCue}[]): CuePoint[] => {
  const out: CuePoint[] = [];
  for (const s of timed) {
    const gain = CUE_GAIN[s.music ?? 'normal'];
    if (!out.length || out[out.length - 1].gain !== gain) out.push({from: s.from, gain});
  }
  return out;
};

/** Gain at a frame, eased between neighbouring cues. */
export const cueGainAt = (points: CuePoint[], frame: number): number => {
  let gain = points[0]?.gain ?? 1;
  for (const p of points.slice(1)) {
    const t = Math.min(1, Math.max(0, (frame - (p.from - FADE_BEFORE)) / (FADE_BEFORE + FADE_AFTER)));
    if (t === 0) break;
    gain += (p.gain - gain) * t * t * (3 - 2 * t);
  }
  return gain;
};
