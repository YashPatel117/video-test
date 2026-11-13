import type {Format, Palette} from '../lib/theme';
import type {TimedSegment} from '../lib/timeline';

export type SceneProps = {
  seg: TimedSegment;
  format: Format;
  palette: Palette;
  /** Index in the timeline — used to vary deterministic choices between scenes. */
  index: number;
};
