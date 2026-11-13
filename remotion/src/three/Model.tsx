import React, {useEffect, useState} from 'react';
import {Easing, interpolate, staticFile, useCurrentFrame, useDelayRender} from 'remotion';
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {Palette} from '../lib/theme';
import {CameraRig, Stars, num} from './common';

/**
 * Turntable for a GLTF/GLB model (visual.src or params.src, relative to the public dir).
 * Without a model it shows a procedural crystal so the scene never renders empty.
 * params: { src?: string, scale?: number }
 */
export const Model: React.FC<{
  src?: string;
  params: Record<string, unknown>;
  palette: Palette;
  durationInFrames: number;
  portrait: boolean;
}> = ({src, params, palette, durationInFrames, portrait}) => {
  const frame = useCurrentFrame();
  const file = src ?? (typeof params.src === 'string' ? params.src : undefined);
  const [scene, setScene] = useState<THREE.Object3D | null>(null);
  const {delayRender, continueRender, cancelRender} = useDelayRender();
  const [handle] = useState(() => (file ? delayRender(`Loading GLTF ${file}`) : null));

  useEffect(() => {
    if (!file || handle === null) return;
    new GLTFLoader().load(
      staticFile(file),
      (gltf) => {
        const obj = gltf.scene;
        // Normalize size + center.
        const box = new THREE.Box3().setFromObject(obj);
        const size = box.getSize(new THREE.Vector3()).length() || 1;
        const center = box.getCenter(new THREE.Vector3());
        obj.position.sub(center);
        const wrapper = new THREE.Group();
        wrapper.add(obj);
        wrapper.scale.setScalar((2.6 / size) * num(params.scale, 1));
        setScene(wrapper);
        continueRender(handle);
      },
      undefined,
      (err) => cancelRender(err instanceof Error ? err : new Error(String(err))),
    );
  }, [file, handle, continueRender, cancelRender, params.scale]);

  const p = frame / Math.max(1, durationInFrames);
  const dist = interpolate(p, [0, 1], portrait ? [6.5, 5.2] : [4.8, 3.9], {easing: Easing.inOut(Easing.sin)});

  return (
    <>
      <CameraRig position={[0, 0.6, dist]} fov={portrait ? 50 : 38} />
      <ambientLight intensity={0.35} />
      <directionalLight position={[3, 4, 5]} intensity={2.4} />
      <pointLight position={[-3, -1, 2]} intensity={25} color={palette.accent2} />
      <Stars count={1200} seed="mstars" />
      <group rotation={[0.15, frame * 0.012, 0]}>
        {scene ? (
          <primitive object={scene} />
        ) : (
          <>
            <mesh>
              <icosahedronGeometry args={[1.1, 0]} />
              <meshPhysicalMaterial color={palette.three.a} roughness={0.15} metalness={0.1} transmission={0.6} thickness={1.2} clearcoat={1} />
            </mesh>
            <mesh scale={1.35}>
              <icosahedronGeometry args={[1.1, 1]} />
              <meshBasicMaterial color={palette.accent} wireframe transparent opacity={0.25} />
            </mesh>
            <mesh>
              <sphereGeometry args={[0.45, 32, 16]} />
              <meshBasicMaterial color={palette.accent} transparent opacity={0.9} blending={THREE.AdditiveBlending} />
            </mesh>
          </>
        )}
      </group>
    </>
  );
};
