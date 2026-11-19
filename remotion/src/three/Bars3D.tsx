import React, {useMemo} from 'react';
import {interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import * as THREE from 'three';
import {FONTS} from '../lib/fonts';
import type {Palette} from '../lib/theme';
import {CameraRig, numArr, strArr} from './common';

const labelTexture = (text: string, color: string, weight = 800) => {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  // Shrink long labels to fit the canvas so neighbouring bars' labels never overlap.
  let size = 64;
  do {
    g.font = `${weight} ${size}px ${FONTS.body}, "Segoe UI", Arial, sans-serif`;
    size -= 4;
  } while (size > 24 && g.measureText(text).width > c.width - 24);
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

/**
 * 3D bar chart that grows in.
 * params: { values: number[], labels?: string[], unit?: string, highlight?: number (index) }
 */
export const Bars3D: React.FC<{params: Record<string, unknown>; palette: Palette; durationInFrames: number; portrait: boolean}> = ({
  params,
  palette,
  durationInFrames,
  portrait,
}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const values = numArr(params.values) ?? [3, 5, 8, 6, 10];
  const labels = strArr(params.labels) ?? values.map((_, i) => `${i + 1}`);
  const unit = typeof params.unit === 'string' ? params.unit : '';
  const highlight = typeof params.highlight === 'number' ? params.highlight : values.indexOf(Math.max(...values));
  const max = Math.max(...values, 1);
  const n = values.length;
  const gap = 1.35;
  // Label sprites never wider than the bar spacing (canvas is 4:1), so neighbours cannot overlap.
  const labelW = gap * 0.96;

  // Arrays above are rebuilt every frame; key the textures on their content so they are created once.
  const textureKey = JSON.stringify([values, labels, unit, highlight, palette.muted, palette.accent, palette.text]);
  const textures = useMemo(
    () =>
      values.map((v, i) => ({
        label: labelTexture(labels[i] ?? '', palette.muted, 700),
        value: labelTexture(`${v.toLocaleString('en-US')}${unit}`, i === highlight ? palette.accent : palette.text),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [textureKey],
  );

  const p = frame / Math.max(1, durationInFrames);
  const orbit = interpolate(p, [0, 1], [-0.35, 0.25]);
  const dist = portrait ? 16 : 9.5;

  return (
    <>
      <CameraRig
        position={[Math.sin(orbit) * dist, portrait ? 3 : 3.6, Math.cos(orbit) * dist]}
        lookAt={[0, portrait ? 0.5 : 1.6, 0]}
        fov={portrait ? 55 : 42}
      />
      <ambientLight intensity={0.5} />
      <directionalLight position={[4, 8, 6]} intensity={2.2} />
      <pointLight position={[-4, 3, 3]} intensity={30} color={palette.accent2} />
      <gridHelper args={[30, 30, palette.muted, palette.bg2]} position={[0, 0, 0]} />
      {values.map((v, i) => {
        const grow = spring({frame: frame - 8 - i * 5, fps, config: {damping: 14, mass: 0.8}});
        const h = Math.max(0.001, (v / max) * 4.2 * grow);
        const x = (i - (n - 1) / 2) * gap;
        const isHi = i === highlight;
        return (
          <group key={i} position={[x, 0, 0]}>
            <mesh position={[0, h / 2, 0]}>
              <boxGeometry args={[0.85, h, 0.85]} />
              <meshStandardMaterial
                color={isHi ? palette.accent : palette.three.b}
                emissive={isHi ? palette.accent : palette.three.b}
                emissiveIntensity={isHi ? 0.35 : 0.12}
                roughness={0.35}
                metalness={0.3}
              />
            </mesh>
            <sprite position={[0, h + 0.45, 0]} scale={[labelW, labelW / 4, 1]}>
              <spriteMaterial map={textures[i].value} transparent opacity={grow} depthWrite={false} />
            </sprite>
            <sprite position={[0, -0.35, 0.6]} scale={[labelW, labelW / 4, 1]}>
              <spriteMaterial map={textures[i].label} transparent depthWrite={false} />
            </sprite>
          </group>
        );
      })}
    </>
  );
};
