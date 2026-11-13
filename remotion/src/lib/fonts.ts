// Fonts are loaded from Google Fonts at render time (needs network).
// TODO(phase 6): vendor them into assets/fonts and load with @remotion/fonts for offline runs.
import {loadFont as loadInter} from '@remotion/google-fonts/Inter';
import {loadFont as loadSpaceGrotesk} from '@remotion/google-fonts/SpaceGrotesk';

const inter = loadInter('normal', {weights: ['400', '600', '800', '900'], subsets: ['latin']});
const grotesk = loadSpaceGrotesk('normal', {weights: ['500', '700'], subsets: ['latin']});

export const FONTS = {
  /** Headlines, numbers. */
  display: grotesk.fontFamily,
  /** Body, captions. */
  body: inter.fontFamily,
};
