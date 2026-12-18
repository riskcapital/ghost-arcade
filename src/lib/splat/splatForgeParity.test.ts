import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { splatViewProjection } from '../renderer/splatNative';
import { model3dViewProjection } from '../renderer/model3dNative';
import { createDefaultModel3DContent, createDefaultSplatContent, createLayer, type Layer } from '../types';
import { splatForgeParams, splatPointGraphModel } from './splatForge';
import { model3dApparitionParams, model3dClassicModel } from '../renderer/model3dApparition';
import { apply, mul, rotZ, translate, type Mat4 } from '../renderer/forgeMatrix';

/**
 * Alignment parity: the Apparition camera and model the app sends must land
 * every point on the pixel the point graph (or the classic model graph)
 * puts it on, so turning Apparition on never moves an Auto Map projector
 * alignment. The Forge camera below is native-renderer/src/ghost_forge/
 * camera.rs (`look_at`, roll, `perspective` with `fov_y_exact` and `shift`)
 * written out again; ghost_forge's `splat_parity` test checks the same
 * fixture through the Rust parser.
 */

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function forgeViewProjection(camera: { position: V3; target: V3; fovY: number; roll?: number; shift?: [number, number] }, aspect: number): Mat4 {
  const f = norm(sub(camera.target, camera.position));
  const s = norm(cross(f, [0, 1, 0]));
  const u = cross(s, f);
  const e = camera.position;
  let view: Mat4 = [s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, e), -dot(u, e), dot(f, e), 1];
  const roll = ((camera.roll ?? 0) * Math.PI) / 180;
  if (roll) view = mul(rotZ(-roll), view);
  const fy = 1 / Math.tan((camera.fovY * Math.PI) / 360);
  const near = 0.05, far = 200, range = far / (near - far);
  const proj: Mat4 = [fy / aspect, 0, 0, 0, 0, fy, 0, 0, -(camera.shift?.[0] ?? 0), -(camera.shift?.[1] ?? 0), range, -1, 0, 0, range * near, 0];
  return mul(proj, view);
}

const ndc = (m: Mat4, p: V3) => { const c = apply(m, p); return [c[0] / c[3], c[1] / c[3]]; };

/** An Auto Map projector camera: off-centre principal point, odd FOV, the scan placed by the solve. */
function autoMapSplat() {
  return {
    ...createDefaultSplatContent(),
    filePath: '/scans/room.ply',
    cameraFov: 41.37,
    cameraDistance: 3.82,
    cameraPanX: -7.5,
    cameraPanY: 4.25,
    cameraOrbitX: 0,
    cameraOrbitY: 0,
    cameraRoll: 0,
    autoRotate: false,
    scaleUniform: 1,
    rotationX: 0, rotationY: 0, rotationZ: 0,
    positionX: 0.31, positionY: -0.22, positionZ: 1.4,
    importOrientation: 'authored' as const,
  };
}

const POINTS: V3[] = [[0, 0, 0], [1.6, -0.9, 0.4], [-1.9, 1.1, -0.7], [0.4, 1.8, 1.2], [-0.8, -1.7, -1.5]];

describe('Apparition alignment parity', () => {
  const [w, h] = [1920, 1080];
  const aspect = w / h;

  for (const [name, extra] of [
    ['an Auto Map camera', {}],
    ['an orbit with roll and a turned, scaled scan', { cameraOrbitX: 14, cameraOrbitY: -33, cameraRoll: 9, rotationX: 20, rotationY: -35, rotationZ: 7, scaleUniform: 1.3 }],
  ] as const) {
    it(`a splat at ${name} lands on the point graph's pixels`, () => {
      const content = { ...autoMapSplat(), ...extra };
      const params = splatForgeParams(content as any, '/scans/room.ply') as any;
      const cam = params.forge.camera;
      const splat = params.forge.producers.at(-1);
      expect(splat.fit).toBe('box');
      const forgeModel = mul(translate(...(splat.position as V3)), splat.matrix);
      const forge = forgeViewProjection({ position: cam.position, target: cam.target, fovY: cam.fovY, roll: cam.roll, shift: cam.shift }, aspect);
      const graph = mul(splatViewProjection(content as any, aspect, 0), splatPointGraphModel(content as any));
      for (const p of POINTS) {
        const a = ndc(graph, p), b = ndc(mul(forge, forgeModel), p);
        expect(Math.abs(a[0] - b[0]) * w / 2).toBeLessThan(0.01);
        expect(Math.abs(a[1] - b[1]) * h / 2).toBeLessThan(0.01);
      }
    });
  }

  it("a model lands on the classic graph's pixels", () => {
    const layer = createLayer('m', 'm', 'model3d') as Layer;
    layer.model3dContent = {
      ...createDefaultModel3DContent(),
      modelData: 'blob:x',
      rotationX: 25, rotationY: -40, rotationZ: 12, scaleUniform: 1.2, positionX: 0.4, positionY: -0.3, positionZ: 0.2,
      camera: { ...createDefaultModel3DContent().camera, fov: 37.5, distance: 6.2, orbitX: 18, orbitY: -27, roll: 6, panX: 3, panY: -2 },
    };
    const c = layer.model3dContent;
    const params = model3dApparitionParams(layer) as any;
    const cam = params.forge.camera;
    const model = params.forge.producers.at(-1);
    const forge = mul(forgeViewProjection(cam, aspect), mul(translate(...(model.position as V3)), model.matrix));
    const classic = mul(model3dViewProjection(c, aspect, 0), model3dClassicModel(c));
    for (const p of POINTS) {
      const a = ndc(classic, p), b = ndc(forge, p);
      expect(Math.abs(a[0] - b[0]) * w / 2).toBeLessThan(0.01);
      expect(Math.abs(a[1] - b[1]) * h / 2).toBeLessThan(0.01);
    }
  });

  it("a model's Room reaches its lit scene as the environment", () => {
    const layer = createLayer('m', 'm', 'model3d') as Layer;
    layer.model3dContent = { ...createDefaultModel3DContent(), modelData: 'blob:x' };
    expect((model3dApparitionParams(layer) as any).forge.environment).toBeUndefined();
    layer.model3dContent = { ...layer.model3dContent, apparitionRoom: 'neon-corridor' };
    expect((model3dApparitionParams(layer) as any).forge.environment).toEqual({ kind: 'neon-corridor' });
  });

  it('writes the fixture the Rust parser checks (GA_WRITE_PARITY_FIXTURE=1)', () => {
    if (!process.env.GA_WRITE_PARITY_FIXTURE) return;
    const content = autoMapSplat();
    const params = splatForgeParams(content as any, '/scans/room.ply');
    const graph = mul(splatViewProjection(content as any, aspect, 0), splatPointGraphModel(content as any));
    const fixture = { width: w, height: h, params, points: POINTS, ndc: POINTS.map((p) => ndc(graph, p)), graph: mul(splatViewProjection(content as any, aspect, 0), splatPointGraphModel(content as any)) };
    writeFileSync(join(process.cwd(), 'native-renderer/src/ghost_forge/splat_parity.json'), JSON.stringify(fixture, null, 1) + '\n');
  });
});
