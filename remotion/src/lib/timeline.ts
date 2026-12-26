/**
 * Turns a plan into a flat list of timed "segments" (what is on screen + what is
 * spoken) for either the long video or one short. Pure functions — used by
 * calculateMetadata, the compositions and the captions overlay so they agree.
 */
import type {CaptionsFile, MusicCue, Plan, Scene, Transition, Visual} from '../../../pipeline/schema';
import {countWords} from '../../../pipeline/schema';

export type CaptionWord = CaptionsFile[string][number];

export type Segment = {
  /** Captions key: scene id, or "<shortId>:hook" / "<shortId>:extra". */
  key: string;
  role: Scene['role'];
  narration: string;
  onScreenText?: string;
  visual: Visual;
  /** Transition INTO this segment. */
  transition: Transition;
  audio?: string;
  /** Music level under this segment (default normal). */
  music?: MusicCue;
  /** Spoken length in seconds (measured or estimated). */
  speechSec: number;
  /** Variant hint for TextScene. */
  variant?: 'hook' | 'outro';
};

export type TimedSegment = Segment & {
  /** First frame (absolute, in the composition). */
  from: number;
  durationInFrames: number;
  /** Length of the transition into this segment, in frames (0 for the first one / cuts). */
  transitionInFrames: number;
  /** Frame (relative to `from`) where narration audio starts. */
  speechStartFrame: number;
};

export const FPS = 30;
const WORDS_PER_SEC = 2.6; // ~155 wpm, Supertonic speaker 0 at speed 1.0
const LEAD_SEC = 0.25; // pause before speech in each segment
const TAIL_SEC = 0.45; // breathing room after speech
const MIN_SEGMENT_SEC = 2.4;

export const TRANSITION_FRAMES: Record<Transition, number> = {
  cut: 0,
  fade: 16,
  slide: 18,
  zoom: 16,
  whip: 10,
};

export const estimateSpeechSec = (text: string, speed: number) =>
  Math.max(1, countWords(text) / (WORDS_PER_SEC * speed));

const sceneToSegment = (scene: Scene, speed: number): Segment => ({
  key: scene.id,
  role: scene.role,
  narration: scene.narration,
  onScreenText: scene.onScreenText,
  visual: scene.visual,
  transition: scene.transition,
  audio: scene.audio,
  music: scene.music,
  speechSec: scene.durationSec ?? estimateSpeechSec(scene.narration, speed),
});

export const longSegments = (plan: Plan): Segment[] => plan.scenes.map((s) => sceneToSegment(s, plan.voice.speed));

export const shortSegments = (plan: Plan, shortId: string): Segment[] => {
  const short = plan.shorts.find((s) => s.id === shortId);
  if (!short) throw new Error(`Short "${shortId}" not found in plan`);
  const speed = plan.voice.speed;
  const scenes = short.sceneIds.map((id) => {
    const scene = plan.scenes.find((s) => s.id === id);
    if (!scene) throw new Error(`Short "${shortId}" references unknown scene "${id}"`);
    return sceneToSegment(scene, speed);
  });
  // Shorts need a hard hook in the first 2s: a dedicated kinetic-text segment.
  const hook: Segment = {
    key: `${short.id}:hook`,
    role: 'hook',
    narration: short.hook,
    onScreenText: short.hook,
    visual: {type: 'text', motion: 'none'},
    transition: 'cut',
    audio: short.hookAudio,
    speechSec: short.hookDurationSec ?? estimateSpeechSec(short.hook, speed),
    variant: 'hook',
  };
  const out: Segment[] = [hook, ...scenes.map((s, i) => (i === 0 ? {...s, transition: 'whip' as const} : s))];
  if (short.extraNarration) {
    out.push({
      key: `${short.id}:extra`,
      role: 'outro',
      narration: short.extraNarration,
      onScreenText: short.extraNarration,
      visual: {type: 'text', motion: 'none'},
      transition: 'zoom',
      audio: short.extraAudio,
      speechSec: short.extraDurationSec ?? estimateSpeechSec(short.extraNarration, speed),
      variant: 'outro',
    });
  }
  return out;
};

/**
 * Lays segments out on the timeline. Transitions overlap neighbours, so a
 * segment is long enough for: lead + speech + tail + the outgoing transition.
 */
export const layoutSegments = (segments: Segment[], fps = FPS): {timed: TimedSegment[]; durationInFrames: number} => {
  const timed: TimedSegment[] = [];
  let cursor = 0;
  segments.forEach((seg, i) => {
    const tIn = i === 0 ? 0 : TRANSITION_FRAMES[seg.transition];
    const next = segments[i + 1];
    const tOut = next ? TRANSITION_FRAMES[next.transition] : 0;
    const speechFrames = Math.ceil(seg.speechSec * fps);
    const lead = Math.round(LEAD_SEC * fps);
    const tail = Math.round(TAIL_SEC * fps);
    const durationInFrames = Math.max(Math.round(MIN_SEGMENT_SEC * fps), lead + speechFrames + tail + tOut, tIn + tOut + 1);
    const from = cursor - tIn;
    timed.push({...seg, from, durationInFrames, transitionInFrames: tIn, speechStartFrame: lead});
    cursor = from + durationInFrames;
  });
  return {timed, durationInFrames: Math.max(1, cursor)};
};

/**
 * Word timings for a segment: from captions.json if present, otherwise spread
 * the narration evenly (by word length) across the estimated speech time.
 */
export const wordsForSegment = (seg: Segment, captions: CaptionsFile | undefined): CaptionWord[] => {
  const real = captions?.[seg.key];
  if (real && real.length > 0) return real;
  const words = seg.narration.trim().split(/\s+/).filter(Boolean);
  const weights = words.map((w) => w.length + 3);
  const total = weights.reduce((a, b) => a + b, 0);
  const totalMs = seg.speechSec * 1000;
  let t = 0;
  return words.map((w, i) => {
    const dur = (weights[i] / total) * totalMs;
    const word: CaptionWord = {
      text: (i === 0 ? '' : ' ') + w,
      startMs: Math.round(t),
      endMs: Math.round(t + dur),
      timestampMs: Math.round(t + dur / 2),
      confidence: null,
    };
    t += dur;
    return word;
  });
};
