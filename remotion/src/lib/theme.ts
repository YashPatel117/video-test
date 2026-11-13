import type {PaletteName} from '../../../pipeline/schema';

export type Palette = {
  name: PaletteName;
  /** Deep background base. */
  bg: string;
  /** Second background stop (for gradients). */
  bg2: string;
  /** Primary accent (highlights, active caption word). */
  accent: string;
  /** Secondary accent (gradients, glows). */
  accent2: string;
  text: string;
  muted: string;
  /** Three.js scene colors. */
  three: {a: string; b: string; c: string};
};

export const PALETTES: Record<PaletteName, Palette> = {
  nebula: {
    name: 'nebula',
    bg: '#07060f',
    bg2: '#1a1035',
    accent: '#ffd166',
    accent2: '#8b5cf6',
    text: '#f5f3ff',
    muted: '#a8a3c7',
    three: {a: '#e8c48a', b: '#8b5cf6', c: '#5eead4'},
  },
  ember: {
    name: 'ember',
    bg: '#0d0705',
    bg2: '#2a0f08',
    accent: '#ff7a3d',
    accent2: '#ffcf5c',
    text: '#fff7ed',
    muted: '#c8a99a',
    three: {a: '#ff9a5a', b: '#ffcf5c', c: '#ff4d6d'},
  },
  ocean: {
    name: 'ocean',
    bg: '#030b14',
    bg2: '#062a3d',
    accent: '#38bdf8',
    accent2: '#2dd4bf',
    text: '#ecfeff',
    muted: '#94b8c7',
    three: {a: '#38bdf8', b: '#2dd4bf', c: '#a5f3fc'},
  },
  aurora: {
    name: 'aurora',
    bg: '#040d0a',
    bg2: '#0b2a22',
    accent: '#4ade80',
    accent2: '#c084fc',
    text: '#f0fdf4',
    muted: '#9cc3ad',
    three: {a: '#4ade80', b: '#c084fc', c: '#22d3ee'},
  },
  mono: {
    name: 'mono',
    bg: '#09090b',
    bg2: '#1f1f23',
    accent: '#fafafa',
    accent2: '#a1a1aa',
    text: '#fafafa',
    muted: '#a1a1aa',
    three: {a: '#e4e4e7', b: '#a1a1aa', c: '#ffffff'},
  },
};

export type Format = 'landscape' | 'portrait';

/** Layout numbers that differ between 16:9 and 9:16. */
export const layoutFor = (format: Format) =>
  format === 'landscape'
    ? {
        safeX: 120,
        safeTop: 90,
        safeBottom: 90,
        headline: 112,
        body: 44,
        caption: 58,
        captionBottom: 120,
        lowerThirdBottom: 230,
      }
    : {
        safeX: 80,
        safeTop: 220,
        safeBottom: 360,
        headline: 128,
        body: 52,
        caption: 86,
        captionBottom: 560,
        lowerThirdBottom: 820,
      };
