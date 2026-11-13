import {useThree} from '@react-three/fiber';
import React, {useMemo} from 'react';
import {random} from 'remotion';
import * as THREE from 'three';

/** Deterministic random in [0,1) — never use Math.random in a render. */
export const rnd = (seed: string | number) => random(seed);

/** Moves the camera declaratively (called every frame from the parent render). */
export const CameraRig: React.FC<{position: [number, number, number]; lookAt?: [number, number, number]; fov?: number}> = ({
  position,
  lookAt = [0, 0, 0],
  fov,
}) => {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  camera.position.set(...position);
  camera.lookAt(...lookAt);
  if (fov && camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  return null;
};

/** Soft round sprite so points render as glowing dots instead of squares. */
export const useDotTexture = () =>
  useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.8)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);

/** Distant starfield on a sphere shell. */
export const Stars: React.FC<{count?: number; radius?: number; seed?: string; size?: number}> = ({
  count = 2500,
  radius = 60,
  seed = 'stars',
  size = 0.35,
}) => {
  const dot = useDotTexture();
  const geometry = useMemo(() => {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const u = rnd(`${seed}u${i}`) * 2 - 1;
      const th = rnd(`${seed}t${i}`) * Math.PI * 2;
      const r = radius * (0.6 + 0.4 * rnd(`${seed}r${i}`));
      const s = Math.sqrt(1 - u * u);
      pos.set([r * s * Math.cos(th), r * u, r * s * Math.sin(th)], i * 3);
      const warm = rnd(`${seed}c${i}`);
      const b = 0.55 + 0.45 * rnd(`${seed}b${i}`);
      col.set(warm > 0.85 ? [b, b * 0.85, b * 0.6] : warm < 0.15 ? [b * 0.7, b * 0.8, b] : [b, b, b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  }, [count, radius, seed]);
  return (
    <points geometry={geometry}>
      <pointsMaterial size={size} map={dot} vertexColors transparent depthWrite={false} sizeAttenuation blending={THREE.AdditiveBlending} />
    </points>
  );
};

export const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
export const str = (v: unknown, fallback: string) => (typeof v === 'string' && v.length > 0 ? v : fallback);
export const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
export const numArr = (v: unknown): number[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'number') ? (v as number[]) : null;
export const strArr = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null;
