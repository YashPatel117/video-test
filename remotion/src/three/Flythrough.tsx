import React, {useMemo} from 'react';
import {Easing, interpolate, useCurrentFrame} from 'remotion';
import * as THREE from 'three';
import type {Palette} from '../lib/theme';
import {CameraRig, num, rnd, useDotTexture} from './common';

/**
 * Camera flies down a tunnel of stars and glowing rings.
 * params: { speed?: number (units/sec), rings?: number }
 */
export const Flythrough: React.FC<{params: Record<string, unknown>; palette: Palette; durationInFrames: number; portrait: boolean}> = ({
  params,
  palette,
  durationInFrames,
  portrait,
}) => {
  const frame = useCurrentFrame();
  const dot = useDotTexture();
  const speed = num(params.speed, 9);
  const length = Math.max(60, (durationInFrames / 30) * speed + 40);
  const ringCount = num(params.rings, 14);

  const stars = useMemo(() => {
    const n = 9000;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = rnd(`fa${i}`) * Math.PI * 2;
      const r = 2 + Math.pow(rnd(`fr${i}`), 0.6) * 14;
      pos.set([Math.cos(a) * r, Math.sin(a) * r, -rnd(`fz${i}`) * length], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return g;
  }, [length]);

  const z = -interpolate(frame, [0, durationInFrames], [0, length - 40], {easing: Easing.inOut(Easing.quad)});
  const sway = Math.sin(frame / 40) * 0.6;

  return (
    <>
      <CameraRig position={[sway, Math.cos(frame / 55) * 0.4, z + 6]} lookAt={[sway * 0.4, 0, z - 20]} fov={portrait ? 75 : 62} />
      <fog attach="fog" args={[palette.bg, 10, 55]} />
      <points geometry={stars}>
        <pointsMaterial size={0.18} map={dot} color={palette.text} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </points>
      {Array.from({length: ringCount}, (_, i) => {
        const rz = -10 - (i * (length - 20)) / ringCount;
        return (
          <mesh key={i} position={[0, 0, rz]} rotation={[0, 0, frame * 0.01 + i]}>
            <torusGeometry args={[3.2 + (i % 3) * 0.6, 0.045, 12, 160]} />
            <meshBasicMaterial color={i % 2 ? palette.accent : palette.accent2} transparent opacity={0.85} blending={THREE.AdditiveBlending} />
          </mesh>
        );
      })}
    </>
  );
};
