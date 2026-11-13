import React, {useMemo} from 'react';
import {Easing, interpolate, useCurrentFrame} from 'remotion';
import * as THREE from 'three';
import type {Palette} from '../lib/theme';
import {CameraRig, Stars, num, rnd, useDotTexture} from './common';

const latLon = (lat: number, lon: number, r: number) => {
  const phi = THREE.MathUtils.degToRad(90 - lat);
  const th = THREE.MathUtils.degToRad(lon + 180);
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
};

/**
 * Holographic globe: dotted sphere, wire grid, glowing arcs that draw in.
 * params: { arcs?: number, color?: string }
 */
export const Globe: React.FC<{params: Record<string, unknown>; palette: Palette; durationInFrames: number; portrait: boolean}> = ({
  params,
  palette,
  durationInFrames,
  portrait,
}) => {
  const frame = useCurrentFrame();
  const dot = useDotTexture();
  const color = typeof params.color === 'string' ? params.color : palette.three.c;
  const arcCount = num(params.arcs, 9);

  const dots = useMemo(() => {
    const n = 4200;
    const pos = new Float32Array(n * 3);
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const y = 1 - (i / (n - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const th = golden * i;
      pos.set([Math.cos(th) * r * 1.002, y * 1.002, Math.sin(th) * r * 1.002], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return g;
  }, []);

  const arcs = useMemo(() => {
    return Array.from({length: arcCount}, (_, i) => {
      const a = latLon(rnd(`la${i}`) * 140 - 70, rnd(`lo${i}`) * 360, 1);
      const b = latLon(rnd(`lb${i}`) * 140 - 70, rnd(`lq${i}`) * 360, 1);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const lift = 1 + a.distanceTo(b) * 0.45;
      mid.normalize().multiplyScalar(lift);
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      const pts = curve.getPoints(80);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({color: palette.accent, transparent: true, opacity: 0.95}));
      return {line, start: Math.floor(rnd(`as${i}`) * 50), count: pts.length};
    });
  }, [arcCount, palette.accent]);

  arcs.forEach((a) => {
    const t = interpolate(frame - a.start, [0, 40], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic)});
    a.line.geometry.setDrawRange(0, Math.max(2, Math.floor(t * a.count)));
    a.line.visible = t > 0;
  });

  const p = frame / Math.max(1, durationInFrames);
  const dist = interpolate(p, [0, 1], portrait ? [5.4, 4.6] : [3.9, 3.3], {easing: Easing.inOut(Easing.sin)});

  return (
    <>
      <CameraRig position={[0, 0.35, dist]} fov={portrait ? 55 : 40} />
      <ambientLight intensity={0.4} />
      <pointLight position={[5, 3, 5]} intensity={40} color={color} />
      <Stars count={1500} seed="gstars" />
      <group rotation={[0.35, frame * 0.006, 0]}>
        <mesh>
          <sphereGeometry args={[0.985, 64, 64]} />
          <meshStandardMaterial color={palette.bg2} roughness={0.6} metalness={0.2} />
        </mesh>
        <mesh>
          <sphereGeometry args={[1.0, 36, 18]} />
          <meshBasicMaterial color={color} wireframe transparent opacity={0.12} />
        </mesh>
        <points geometry={dots}>
          <pointsMaterial size={0.022} map={dot} color={color} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
        </points>
        {arcs.map((a, i) => (
          <primitive key={i} object={a.line} />
        ))}
      </group>
      {/* atmosphere glow */}
      <mesh scale={1.18}>
        <sphereGeometry args={[1, 64, 32]} />
        <meshBasicMaterial color={color} transparent opacity={0.07} side={THREE.BackSide} blending={THREE.AdditiveBlending} />
      </mesh>
    </>
  );
};
