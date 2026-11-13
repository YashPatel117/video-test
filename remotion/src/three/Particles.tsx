import React, {useMemo} from 'react';
import {interpolate, useCurrentFrame} from 'remotion';
import * as THREE from 'three';
import type {Palette} from '../lib/theme';
import {CameraRig, Stars, num, rnd, useDotTexture} from './common';

/**
 * Spiral galaxy / particle swirl.
 * params: { count?: number, arms?: number, spin?: number }
 */
export const Particles: React.FC<{params: Record<string, unknown>; palette: Palette; durationInFrames: number; portrait: boolean}> = ({
  params,
  palette,
  durationInFrames,
  portrait,
}) => {
  const frame = useCurrentFrame();
  const dot = useDotTexture();
  const count = Math.min(60000, num(params.count, 30000));
  const arms = num(params.arms, 4);
  const spin = num(params.spin, 0.0035);

  const geo = useMemo(() => {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const inner = new THREE.Color(palette.three.a);
    const outer = new THREE.Color(palette.three.b);
    const tmp = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const r = Math.pow(rnd(`r${i}`), 1.6) * 5;
      const arm = ((i % arms) / arms) * Math.PI * 2;
      const twist = r * 1.1;
      const spread = (k: string) => Math.pow(rnd(k), 3) * (rnd(k + 's') < 0.5 ? 1 : -1) * 0.55 * (0.3 + r * 0.25);
      pos.set([Math.cos(arm + twist) * r + spread(`x${i}`), spread(`y${i}`) * 0.5, Math.sin(arm + twist) * r + spread(`z${i}`)], i * 3);
      tmp.copy(inner).lerp(outer, r / 5);
      col.set([tmp.r, tmp.g, tmp.b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  }, [count, arms, palette.three.a, palette.three.b]);

  const p = frame / Math.max(1, durationInFrames);
  const dist = interpolate(p, [0, 1], portrait ? [11, 8.5] : [8.5, 6.5]);
  const elev = interpolate(p, [0, 1], [4.2, 2.6]);

  return (
    <>
      <CameraRig position={[0, elev, dist]} fov={portrait ? 60 : 45} />
      <Stars count={1800} seed="pstars" />
      <points geometry={geo} rotation={[0.1, frame * spin, 0]}>
        <pointsMaterial size={0.05} map={dot} vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </points>
      {/* core glow */}
      <mesh>
        <sphereGeometry args={[0.35, 32, 16]} />
        <meshBasicMaterial color={palette.three.a} transparent opacity={0.5} blending={THREE.AdditiveBlending} />
      </mesh>
    </>
  );
};
