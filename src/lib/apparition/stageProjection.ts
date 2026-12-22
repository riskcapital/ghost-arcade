/**
 * Exact 3D -> 2D viewport projection matching native-renderer/src/ghost_forge/camera.rs
 * so interactive 3D overlays (floor grid, object handles, spotlight cones, LTC area
 * light rectangles/discs/tubes) line up pixel-for-pixel over the live Metal canvas.
 */
import type { StageLight, Vec3 } from '../forge/stageLighting';
import { stageInstances } from '../forge/apparitionStage';

export interface StageCameraView {
  position: Vec3;
  target: Vec3;
  focalLengthMm: number;
  rollDeg: number;
}

export interface Projected2D {
  x: number;
  y: number;
  depth: number;
  visible: boolean;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-6 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, -1];
};

/** Compute the Stage's world-space active camera matching apparitionStage.ts. */
export function stageWorldCamera(p: Record<string, unknown> = {}): StageCameraView {
  const num = (v: unknown, fb: number, lo: number, hi: number) => {
    const n = Number(v ?? fb);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb;
  };
  const orbit = num(p.orbit, 0.25, -3.14, 3.14);
  const distance = num(p.distance, 7.5, 2, 14);
  const height = num(p.height, 1.1, -1, 5);
  const target: Vec3 = [
    num(p.cameraTargetX, 0, -8, 8),
    num(p.cameraTargetY, 1, -3, 6),
    num(p.cameraTargetZ, 0, -8, 8),
  ];
  const at = (a: number, d: number): Vec3 => [
    target[0] + d * Math.sin(a),
    target[1] + height,
    target[2] + d * Math.cos(a),
  ];
  const position = at(orbit, distance);
  const systems = stageInstances(p).filter((s) => !s.hidden && !s.broken);
  const objCenter = (idx: number): Vec3 => {
    const pos = systems[idx]?.place.position ?? [0, 0, 0];
    return [pos[0], pos[1] + 1, pos[2]];
  };
  const angles: Array<{ position: Vec3; target: Vec3 }> = [
    { position, target },
    { position: at(orbit - 1.0, distance * 0.8), target: objCenter(0) },
    { position: at(orbit + 1.0, distance * 0.8), target: objCenter(1) },
    { position: [position[0] * 0.5, target[1] + height + 3, position[2] * 0.5], target },
  ];
  const useSwitcher = p.stageCameraMode === 'switcher';
  const angle = useSwitcher ? num(p.cameraAngle, 0, 0, 3) : 0;
  const i = Math.floor(angle);
  const j = Math.min(angles.length - 1, i + 1);
  const t = angle - i;
  const f = t * t * (3 - 2 * t);
  const lerp = (a: Vec3, b: Vec3): Vec3 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  return {
    position: lerp(angles[i].position, angles[j].position),
    target: lerp(angles[i].target, angles[j].target),
    focalLengthMm: num(p.lens, 35, 18, 135),
    rollDeg: num(p.cameraRoll, 0, -360, 360),
  };
}

/** Orthonormal world-space camera basis `(right, up, forward)` including camera roll. */
export function stageCameraBasis(cam: StageCameraView): { right: Vec3; up: Vec3; forward: Vec3 } {
  const forward = norm(sub(cam.target, cam.position));
  const upRef: Vec3 = Math.abs(forward[1]) > 0.995 ? [1, 0, 0] : [0, 1, 0];
  const right0 = norm(cross(forward, upRef));
  const up0 = cross(right0, forward);
  const r = (cam.rollDeg * Math.PI) / 180;
  const cr = Math.cos(r);
  const sr = Math.sin(r);
  return {
    right: add(scale(right0, cr), scale(up0, sr)),
    up: add(scale(right0, -sr), scale(up0, cr)),
    forward,
  };
}

/** Precomputed camera basis + focal scale for fast batch projection. */
export interface StageProjector {
  project: (world: Vec3) => Projected2D;
}

export function createStageProjector(cam: StageCameraView, width: number, height: number): StageProjector {
  const aspect = Math.max(0.1, width / Math.max(1, height));
  // Matches camera.rs: sensor_width_mm = 36, sensor_height = 36 / aspect, fov_y = 2 * atan(sensor_height / (2 * focal))
  const sensorHeight = 36 / aspect;
  const tanHalfFovY = (sensorHeight * 0.5) / Math.max(1, cam.focalLengthMm);
  const f = 1 / Math.max(1e-4, tanHalfFovY);

  const forward = norm(sub(cam.target, cam.position));
  const upRef: Vec3 = Math.abs(forward[1]) > 0.995 ? [1, 0, 0] : [0, 1, 0];
  const right0 = norm(cross(forward, upRef));
  const up0 = cross(right0, forward);
  const r = (cam.rollDeg * Math.PI) / 180;
  const cr = Math.cos(r);
  const sr = Math.sin(r);

  return {
    project(world: Vec3): Projected2D {
      const rel = sub(world, cam.position);
      const vx0 = dot(right0, rel);
      const vy0 = dot(up0, rel);
      const depth = dot(forward, rel);
      if (depth <= 0.08) {
        return { x: 0, y: 0, depth, visible: false };
      }
      // rotation_z(-r) matches camera.rs::Camera::view
      const vx = cr * vx0 + sr * vy0;
      const vy = -sr * vx0 + cr * vy0;
      const ndcX = (vx * (f / aspect)) / depth;
      const ndcY = (vy * f) / depth;
      return {
        x: (ndcX * 0.5 + 0.5) * width,
        y: (0.5 - ndcY * 0.5) * height,
        depth,
        visible: true,
      };
    },
  };
}

/** Orthonormal frame for a light looking from `position` toward `target` with optional `roll` (deg). */
function lightBasis(position: Vec3, target: Vec3, rollDeg = 0): { forward: Vec3; right: Vec3; up: Vec3 } {
  const forward = norm(sub(target, position));
  const ref: Vec3 = Math.abs(forward[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0];
  const right0 = norm(cross(forward, ref));
  const up0 = cross(right0, forward);
  const r = (rollDeg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const right = add(scale(right0, c), scale(up0, s));
  const up = add(scale(right0, -s), scale(up0, c));
  return { forward, right, up };
}

/** 3D wireframe points for a spotlight cone (16-segment rim + 4 rib rays). */
export function spotConePoints(light: StageLight, previewLength = 2.6): {
  apex: Vec3;
  target: Vec3;
  rim: Vec3[];
  ribs: [Vec3, Vec3][];
} {
  const { forward, right, up } = lightBasis(light.position, light.target, 0);
  const aimDist = Math.hypot(
    light.target[0] - light.position[0],
    light.target[1] - light.position[1],
    light.target[2] - light.position[2],
  );
  const len = Math.min(previewLength, Math.max(1.2, aimDist * 0.55));
  const angle = Math.max(0.05, Math.min(1.25, light.angle ?? 0.45));
  const radius = Math.tan(angle) * len;
  const center = add(light.position, scale(forward, len));
  const segments = 16;
  const rim: Vec3[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    rim.push(add(center, add(scale(right, Math.cos(a) * radius), scale(up, Math.sin(a) * radius))));
  }
  const ribs: [Vec3, Vec3][] = [0, 4, 8, 12].map((idx) => [light.position, rim[idx]]);
  return { apex: light.position, target: light.target, rim, ribs };
}

/** 3D wireframe outline for an LTC area light (rect, strip, disc, or tube). */
export function areaLightOutline(light: StageLight): {
  loop: Vec3[];
  closed: boolean;
  center: Vec3;
  aimTip: Vec3;
} {
  const { forward, right, up } = lightBasis(light.position, light.target, light.roll ?? 0);
  const aimTip = add(light.position, scale(forward, 1.1));
  if (light.kind === 'disc') {
    const r = light.radius ?? 0.85;
    const loop: Vec3[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      loop.push(add(light.position, add(scale(right, Math.cos(a) * r), scale(up, Math.sin(a) * r))));
    }
    return { loop, closed: true, center: light.position, aimTip };
  }
  if (light.kind === 'tube') {
    const hw = (light.width ?? 3.0) * 0.5;
    return {
      loop: [add(light.position, scale(right, -hw)), add(light.position, scale(right, hw))],
      closed: false,
      center: light.position,
      aimTip,
    };
  }
  const hw = (light.width ?? (light.kind === 'strip' ? 0.4 : 2.0)) * 0.5;
  const hh = (light.height ?? (light.kind === 'strip' ? 2.8 : 1.6)) * 0.5;
  const corner = (sx: number, sy: number) => add(light.position, add(scale(right, sx * hw), scale(up, sy * hh)));
  return {
    loop: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)],
    closed: true,
    center: light.position,
    aimTip,
  };
}

/** Floor reference grid lines on y = 0 (`-extent..+extent`). */
export function floorGridSegments(extent = 4, step = 1): Array<{ a: Vec3; b: Vec3; axis?: 'x' | 'z' }> {
  const out: Array<{ a: Vec3; b: Vec3; axis?: 'x' | 'z' }> = [];
  for (let i = -extent; i <= extent; i += step) {
    out.push({ a: [i, 0, -extent], b: [i, 0, extent], ...(i === 0 ? { axis: 'z' } : {}) });
    out.push({ a: [-extent, 0, i], b: [extent, 0, i], ...(i === 0 ? { axis: 'x' } : {}) });
  }
  return out;
}
