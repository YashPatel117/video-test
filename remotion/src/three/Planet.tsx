import React, {useMemo} from 'react';
import {Easing, interpolate, useCurrentFrame} from 'remotion';
import * as THREE from 'three';
import type {Palette} from '../lib/theme';
import {CameraRig, Stars, bool, num, rnd, strArr} from './common';

/**
 * Banded gas giant with optional rings.
 * params: { bands?: string[] (hex colors), rings?: boolean, ringFade?: boolean, tilt?: number (deg), spin?: number }
 */
export const Planet: React.FC<{params: Record<string, unknown>; palette: Palette; durationInFrames: number; portrait: boolean}> = ({
  params,
  palette,
  durationInFrames,
  portrait,
}) => {
  const frame = useCurrentFrame();
  const bands = strArr(params.bands) ?? ['#e9d3a8', '#c9a46b', '#f1e2c2', '#b8895a', '#e3c79a', palette.three.a];
  const hasRings = bool(params.rings, true);
  const ringFade = bool(params.ringFade, false);
  const tilt = THREE.MathUtils.degToRad(num(params.tilt, 26.7));
  const spin = num(params.spin, 0.004);

  const planetTex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 512;
    const g = c.getContext('2d')!;
    let y = 0;
    let i = 0;
    while (y < c.height) {
      const h = 6 + rnd(`band${i}`) * 34;
      g.fillStyle = bands[Math.floor(rnd(`bc${i}`) * bands.length)];
      g.globalAlpha = 0.55 + rnd(`ba${i}`) * 0.45;
      g.fillRect(0, y, c.width, h);
      y += h;
      i++;
    }
    // Soft turbulence streaks.
    g.globalAlpha = 0.08;
    for (let k = 0; k < 400; k++) {
      g.fillStyle = k % 2 ? '#ffffff' : '#000000';
      g.fillRect(rnd(`sx${k}`) * c.width, rnd(`sy${k}`) * c.height, 40 + rnd(`sw${k}`) * 200, 1 + rnd(`sh${k}`) * 3);
    }
    g.globalAlpha = 1;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bands.join(',')]);

  const ring = useMemo(() => {
    const inner = 1.35;
    const outer = 2.45;
    const geo = new THREE.RingGeometry(inner, outer, 256, 1);
    // Remap UVs radially so a 1-D texture becomes concentric bands.
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      uv.setXY(i, (v.length() - inner) / (outer - inner), 0.5);
    }
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 1;
    const g = c.getContext('2d')!;
    for (let x = 0; x < c.width; x++) {
      const r = x / c.width;
      const gap = r > 0.6 && r < 0.64 ? 0.05 : 1; // Cassini-like division
      const a = (0.25 + 0.75 * rnd(`ra${Math.floor(x / 6)}`)) * gap * Math.sin(Math.PI * Math.min(1, r * 1.05));
      const b = 200 + Math.floor(rnd(`rb${Math.floor(x / 10)}`) * 55);
      g.fillStyle = `rgba(${b},${Math.floor(b * 0.9)},${Math.floor(b * 0.75)},${a.toFixed(3)})`;
      g.fillRect(x, 0, 1, 1);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return {geo, tex};
  }, []);

  const p = frame / Math.max(1, durationInFrames);
  const ringOpacity = ringFade ? interpolate(p, [0.25, 0.9], [1, 0.08], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}) : 1;
  const dist = interpolate(p, [0, 1], portrait ? [9.5, 7.6] : [7.2, 5.6], {easing: Easing.inOut(Easing.sin)});
  const orbit = -0.5 + p * 0.7;

  return (
    <>
      <CameraRig position={[Math.sin(orbit) * dist, 0.9 + p * 0.4, Math.cos(orbit) * dist]} fov={portrait ? 50 : 38} />
      <ambientLight intensity={0.12} />
      <directionalLight position={[-6, 2, 4]} intensity={2.6} color="#fff4e0" />
      <Stars />
      <group rotation={[0, 0, tilt]}>
        <mesh rotation={[0, frame * spin, 0]}>
          <sphereGeometry args={[1, 128, 64]} />
          <meshStandardMaterial map={planetTex} roughness={0.9} metalness={0} />
        </mesh>
        {/* thin atmosphere rim */}
        <mesh scale={1.025}>
          <sphereGeometry args={[1, 64, 32]} />
          <meshBasicMaterial color={bands[0]} transparent opacity={0.08} side={THREE.BackSide} />
        </mesh>
        {hasRings ? (
          <mesh geometry={ring.geo} rotation={[-Math.PI / 2, 0, frame * 0.0008]}>
            <meshStandardMaterial map={ring.tex} transparent opacity={ringOpacity} side={THREE.DoubleSide} depthWrite={false} roughness={1} />
          </mesh>
        ) : null}
      </group>
    </>
  );
};
