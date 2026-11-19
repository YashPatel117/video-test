// Fonts are loaded from Google Fonts at render time (needs network).
// TODO: vendor them into assets/fonts and load with @remotion/fonts for offline runs.
import {loadFont as loadHind} from '@remotion/google-fonts/Hind';
import {loadFont as loadInter} from '@remotion/google-fonts/Inter';
import {loadFont as loadSpaceGrotesk} from '@remotion/google-fonts/SpaceGrotesk';

const inter = loadInter('normal', {weights: ['400', '600', '800', '900'], subsets: ['latin']});
const grotesk = loadSpaceGrotesk('normal', {weights: ['500', '700'], subsets: ['latin']});
// Devanagari (Hindi runs). Listed after the Latin fonts: the browser uses it only for characters they lack.
const hind = loadHind('normal', {weights: ['500', '600', '700'], subsets: ['devanagari']});

export const FONTS = {
  /** Headlines, numbers. */
  display: `${grotesk.fontFamily}, ${hind.fontFamily}`,
  /** Body, captions. */
  body: `${inter.fontFamily}, ${hind.fontFamily}`,
};
