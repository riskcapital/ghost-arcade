import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { splatViewOffset } from './splatTransform';
import { splatViewProjection } from '../renderer/splatNative';
import { createDefaultSplatContent } from '../types';

/** Where the native point graph puts a world point (NDC). */
function nativeNdc(content: ReturnType<typeof createDefaultSplatContent>, p: [number, number, number], aspect: number) {
  const m = splatViewProjection(content, aspect, 0);
  const c = [0, 1, 2, 3].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
  return [c[0] / c[3], c[1] / c[3]];
}

/** Where the Three.js renderer puts it, set up as SplatRenderer.updateCamera does. */
function threeNdc(content: ReturnType<typeof createDefaultSplatContent>, p: [number, number, number], width: number, height: number) {
  const cam = new THREE.PerspectiveCamera(content.cameraFov, width / height, 0.05, 200);
  cam.position.set(0, 0, content.cameraDistance);
  cam.lookAt(0, 0, 0);
  const o = splatViewOffset(content.cameraPanX, content.cameraPanY, width, height);
  cam.setViewOffset(width, height, o.x, o.y, width, height);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(true);
  const v = new THREE.Vector3(...p).project(cam);
  return [v.x, v.y];
}

describe('splat camera pan parity (Three.js vs native point graph)', () => {
  it('moves the picture the same way on both backends', () => {
    const content = { ...createDefaultSplatContent(), cameraFov: 41.3, cameraDistance: 5, cameraPanX: -7.5, cameraPanY: 4, cameraOrbitX: 0, cameraOrbitY: 0, cameraRoll: 0 };
    const [w, h] = [1920, 1080];
    for (const p of [[0, 0, 0], [0.8, -0.4, 0.3], [-1.2, 0.9, -0.6]] as Array<[number, number, number]>) {
      const a = nativeNdc(content, p, w / h);
      const b = threeNdc(content, p, w, h);
      expect(Math.abs(a[0] - b[0]) * w / 2).toBeLessThan(0.01);
      expect(Math.abs(a[1] - b[1]) * h / 2).toBeLessThan(0.01);
    }
  });
});
