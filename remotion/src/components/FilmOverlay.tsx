import React from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';

// Tiny tileable noise texture (SVG feTurbulence), shifted every frame for animated grain.
const NOISE = `url("data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='256' height='256'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0.9 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>`,
)}")`;

/** Cinematic finishing layer: vignette + subtle animated film grain. */
export const FilmOverlay: React.FC<{grain?: number}> = ({grain = 0.07}) => {
  const frame = useCurrentFrame();
  const ox = (frame * 73) % 256;
  const oy = (frame * 151) % 256;
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      <AbsoluteFill style={{background: 'radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,0.55) 100%)'}} />
      <AbsoluteFill
        style={{
          backgroundImage: NOISE,
          backgroundPosition: `${ox}px ${oy}px`,
          opacity: grain,
          mixBlendMode: 'overlay',
        }}
      />
    </AbsoluteFill>
  );
};
