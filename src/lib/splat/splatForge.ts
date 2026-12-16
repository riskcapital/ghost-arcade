/**
 * Apparition mode for a Splat layer: the scan is rendered by the core's
 * Apparition engine (`forge` graph layer, native-renderer/src/ghost_forge) instead of the
 * splat point graph — relit by real spot lights with shadows and haze, and
 * shattered on a beat into shards that spring back together by the next bar.
 *
 * The layer keeps its file, transform and camera. These `forge*` fields add
 * the look and the beat; they are ordinary numeric splat params, so the
 * Layer panel, keyframes and the signal bus (`stem:bass`, `audio:beat` →
 * `splat:forgeImpulse`) reach them through `SPLAT_AUTOMATABLE_PARAMS`.
 *
 * The core reads the file itself, so Forge mode needs the file's own path
 * (`splatForgeLayerPath`); a blob-only file keeps the point graph.
 */
import type { LiveEmitterSet } from '../control/liveEmitters';
import type { SplatContent } from '../types';
import { MUSIC_BAND, musicBandSignals } from '../audio/audioMotion';
import type { SplatParamDescriptor } from './splatParamSchema';
import { composeSplatRotationRadians } from './splatTransform';
import { mul, rotX, rotY, rotZ, scale3, translate, type Mat4 } from '../renderer/forgeMatrix';

/** The Forge fields a Splat layer may carry (all optional: older projects). */
export interface SplatForgeFields {
  /** Render this layer through Apparition (on by default on the native desktop: `splatUsesForge`). */
  forgeMode?: boolean;
  /** The dark floor, back wall and plinth under the scan. */
  forgeStage?: boolean;
  /** Drive 0–1: a rise fires a shatter (bass envelope, beat pulse, a button). */
  forgeImpulse?: number;
  forgeRelight?: number;
  forgeRoughness?: number;
  forgeSpecular?: number;
  forgeSubsurface?: number;
  forgeBakedGain?: number;
  forgeShardSize?: number;
  forgeShardSpin?: number;
  forgeCurl?: number;
  /** Seconds the shards take to spring home (one bar at 120 BPM = 2). */
  forgeBar?: number;
  forgeKeyPower?: number;
  forgeKeyAzimuth?: number;
  forgeKeyElevation?: number;
  forgeBeams?: number;
  forgeHaze?: number;
  forgeExposure?: number;
}

type ForgeNumberKey = Exclude<keyof SplatForgeFields, 'forgeMode' | 'forgeStage'>;

/** The param group the engine's Splat controls sit under (display only: keys stay `forge*`). */
export const SPLAT_APPARITION_GROUP = 'Apparition';

/** Defaults: the look approved in the W3-5 stills. */
export const SPLAT_FORGE_DEFAULTS: Required<SplatForgeFields> = {
  forgeMode: true,
  forgeStage: true,
  forgeImpulse: 0,
  forgeRelight: 1,
  forgeRoughness: 0.38,
  forgeSpecular: 0.6,
  forgeSubsurface: 0.45,
  forgeBakedGain: 0.9,
  forgeShardSize: 0.06,
  forgeShardSpin: 2.4,
  forgeCurl: 0.004,
  forgeBar: 2,
  forgeKeyPower: 1,
  forgeKeyAzimuth: -50,
  forgeKeyElevation: 40,
  forgeBeams: 1,
  forgeHaze: 0.028,
  forgeExposure: 1.1,
};

const p = (key: ForgeNumberKey, label: string, min: number, max: number, step: number, suffix?: string): SplatParamDescriptor => ({
  key: key as SplatParamDescriptor['key'],
  label,
  group: SPLAT_APPARITION_GROUP,
  min,
  max,
  step,
  suffix,
  fallback: SPLAT_FORGE_DEFAULTS[key],
});

/** The engine's numeric controls, in panel order. */
export const SPLAT_FORGE_PARAMS: readonly SplatParamDescriptor[] = [
  p('forgeImpulse', 'Shatter', 0, 1, 0.01, '%'),
  p('forgeBar', 'Re-form Time', 0.25, 8, 0.05),
  p('forgeShardSize', 'Shard Size', 0.01, 0.3, 0.005),
  p('forgeShardSpin', 'Shard Spin', 0, 12, 0.1),
  p('forgeCurl', 'Drift', 0, 0.05, 0.001),
  p('forgeRelight', 'Relight', 0, 1, 0.01, '%'),
  p('forgeRoughness', 'Roughness', 0.04, 1, 0.01),
  p('forgeSpecular', 'Specular', 0, 2, 0.01),
  p('forgeSubsurface', 'Subsurface', 0, 2, 0.01),
  p('forgeBakedGain', 'Scan Colour', 0, 4, 0.01),
  p('forgeKeyPower', 'Key Power', 0, 4, 0.01),
  p('forgeKeyAzimuth', 'Key Azimuth', -180, 180, 1, '°'),
  p('forgeKeyElevation', 'Key Elevation', 5, 85, 1, '°'),
  p('forgeBeams', 'Beams', 0, 2, 0.01),
  p('forgeHaze', 'Haze', 0, 0.2, 0.001),
  p('forgeExposure', 'Exposure', 0.1, 4, 0.01),
];

/** Apparition draws this splat layer unless it was turned off (older projects saved `false`). */
export function splatUsesForge(content: Partial<SplatContent> | null | undefined): boolean {
  return (content as SplatForgeFields | null | undefined)?.forgeMode !== false;
}

/** A Forge field's value on this layer, or its default. */
export function splatForgeValue<K extends keyof SplatForgeFields>(content: Partial<SplatContent> | null | undefined, key: K): Required<SplatForgeFields>[K] {
  const value = (content as SplatForgeFields | null | undefined)?.[key];
  const fallback = SPLAT_FORGE_DEFAULTS[key];
  if (typeof fallback === 'number') return (typeof value === 'number' && Number.isFinite(value) ? value : fallback) as Required<SplatForgeFields>[K];
  return (typeof value === 'boolean' ? value : fallback) as Required<SplatForgeFields>[K];
}

/** Most Gaussians the core reads from the file: Point Density of the file's count. */
export const SPLAT_FORGE_MAX = 2_000_000;

const deg = (v: number) => (v * Math.PI) / 180;
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Where the scan stands on the Forge stage, and how big (the stills' framing). */
const SUBJECT_Y = 1.68;
const SUBJECT_SCALE = 1.55;
/** The point graph's working size: a cloud's framing box is 4 units across. */
const POINT_GRAPH_DIAMETER = 4;
/**
 * Point-graph units to stage metres. The Forge scene is the point graph's
 * scene scaled by this and lifted onto the stage, camera included, so every
 * pixel lands where the point graph put it (a uniform scale of scene and
 * camera together leaves the picture unchanged).
 */
export const SPLAT_FORGE_STAGE_SCALE = SUBJECT_SCALE / POINT_GRAPH_DIAMETER;
const CAMERA_TARGET: [number, number, number] = [0, SUBJECT_Y, 0];
/** cameraPanX/Y to NDC (splatNative.ts `splatViewProjection`, projectorSplat.ts `SPLAT_PAN_UNIT`). */
const PAN_UNIT = 0.04;

/**
 * The point graph's model matrix (splatNative.ts WGSL: scale, then X by the
 * composed Y angle, Y by the composed X angle — the gizmo's calibrated
 * exchange — then Z, then position), in its normalised units.
 */
export function splatPointGraphModel(content: SplatContent): Mat4 {
  const [rx, ry, rz] = composeSplatRotationRadians(content, 0);
  const su = Math.max(0.05, num(content.scaleUniform, 1));
  return mul(
    translate(num(content.positionX, 0), num(content.positionY, 0), num(content.positionZ, 0)),
    mul(rotZ(rz), mul(rotY(rx), mul(rotX(ry), scale3(su, su, su)))),
  );
}

/**
 * The point graph's camera (splatNative.ts `splatViewProjection`) carried
 * onto the stage: eye and target scaled and lifted like the scene, the exact
 * vertical FOV, roll, and the lens shift `cameraPanX/Y` makes.
 */
export function splatForgeCamera(content: SplatContent): { eye: [number, number, number]; fovY: number; roll: number; shift: [number, number]; distance: number } {
  const distance = Math.max(0.2, num(content.cameraDistance, 5));
  const orbitX = deg(num(content.cameraOrbitX, 0));
  const orbitY = deg(num(content.cameraOrbitY, 0));
  const k = SPLAT_FORGE_STAGE_SCALE;
  const eye: [number, number, number] = [
    CAMERA_TARGET[0] + k * Math.sin(orbitY) * Math.cos(orbitX) * distance,
    CAMERA_TARGET[1] + k * Math.sin(orbitX) * distance,
    CAMERA_TARGET[2] + k * Math.cos(orbitY) * Math.cos(orbitX) * distance,
  ];
  return {
    eye,
    fovY: Math.min(120, Math.max(10, num(content.cameraFov, 50))),
    roll: num(content.cameraRoll, 0),
    // splatViewProjection: x_ndc = f·x/z − panX·0.04, y_ndc = f·y/z + panY·0.04.
    shift: [-num(content.cameraPanX, 0) * PAN_UNIT, num(content.cameraPanY, 0) * PAN_UNIT],
    distance: k * distance,
  };
}

/**
 * The `forge` graph layer's params for a Splat layer in Forge mode: one
 * camera on the layer's orbit, a key on the Forge azimuth/elevation, a cool
 * rim, two coloured beams in the haze, the stage, and the scan as a `splat`
 * producer carrying the look and the beat.
 */
/**
 * The Touch Stage's handheld spotlight: dragging across the picture sweeps the key light round the
 * subject (left to right is azimuth -180..180) and up and down (elevation 5..85).
 */
export function liveSpotlight(live: LiveEmitterSet | null | undefined): { azimuth: number; elevation: number } | null {
  const e = live?.tool === 'spotlight' ? live.emitters[0] : undefined;
  return e ? { azimuth: e.x * 180, elevation: 5 + ((e.y + 1) / 2) * 80 } : null;
}

/**
 * The Touch Stage's shatter brush: the Pencil (or first finger) as a point on the subject's
 * plane, seen from the layer's camera, with a radius that grows with pressure. World metres:
 * `[x, y, z, radius]`, and how hard it breaks.
 */
export function liveShatterBrush(
  live: LiveEmitterSet | null | undefined,
  eye: [number, number, number],
  target: [number, number, number],
  fovDeg: number,
  aspect = 16 / 9,
): { brush: [number, number, number, number]; brushAmount: number } | null {
  const e = live?.tool === 'shatter' ? live.emitters[0] : undefined;
  if (!e) return null;
  const f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const dist = Math.hypot(f[0], f[1], f[2]) || 1;
  const fw = f.map((c) => c / dist);
  // right = forward x up(0,1,0); up = right x forward.
  let r = [-fw[2], 0, fw[0]];
  const rl = Math.hypot(r[0], r[2]) || 1;
  r = r.map((c) => c / rl);
  const u = [r[1] * fw[2] - r[2] * fw[1], r[2] * fw[0] - r[0] * fw[2], r[0] * fw[1] - r[1] * fw[0]];
  const halfH = Math.tan(deg(fovDeg) / 2) * dist;
  const halfW = halfH * aspect;
  const at = [0, 1, 2].map((k) => target[k] + r[k] * e.x * halfW + u[k] * e.y * halfH) as [number, number, number];
  const force = Math.min(1, Math.max(0, e.force || 0.5));
  return { brush: [at[0], at[1], at[2], 0.12 + 0.28 * force], brushAmount: 0.6 + 0.6 * force };
}

export function splatForgeParams(content: SplatContent, path: string, live?: LiveEmitterSet | null): Record<string, unknown> {
  const spot = liveSpotlight(live);
  const v = <K extends keyof SplatForgeFields>(key: K) => splatForgeValue(content, key);

  // Camera: the point graph's own, carried onto the stage (alignment parity:
  // an Auto Map projector camera stays exact through Apparition).
  const cam = splatForgeCamera(content);
  const eye = cam.eye;
  const fov = cam.fovY;
  const distance = cam.distance;
  // A focal length that matches the FOV on the 36 mm sensor at 16:9 (depth of field); the FOV itself is sent exact.
  const focalLength = (36 / (16 / 9) / 2) / Math.tan(deg(fov / 2));

  // Key: on a sphere around the subject, azimuth 0 = from the camera side.
  const az = deg(spot?.azimuth ?? v('forgeKeyAzimuth'));
  const el = deg(spot?.elevation ?? v('forgeKeyElevation'));
  const keyDistance = 5.6;
  const key = [
    Math.sin(az) * Math.cos(el) * keyDistance,
    CAMERA_TARGET[1] + Math.sin(el) * keyDistance,
    Math.cos(az) * Math.cos(el) * keyDistance,
  ];
  const beams = v('forgeBeams');
  const lights: Array<Record<string, unknown>> = [
    { position: key, target: [0, 1.6, 0], color: [1.0, 0.86, 0.7], intensity: 1500 * v('forgeKeyPower'),
      angle: 0.2, innerAngle: 0.11, gobo: 0.25, goboScale: 2.6, softness: 1.5 },
    { position: [2.6, 4.6, -3.6], target: [0, 1.7, 0], color: [0.55, 0.72, 1.0], intensity: 1300,
      angle: 0.14, innerAngle: 0.06, softness: 1.2 },
  ];
  if (beams > 0) {
    lights.push(
      { position: [-1.8, 7.4, -3.8], target: [0.9, 0, 1.4], color: [1.0, 0.2, 0.55], intensity: 1100 * beams, angle: 0.06, innerAngle: 0.025 },
      { position: [1.6, 7.6, -4.2], target: [-1.3, 0, 1.0], color: [0.15, 0.6, 1.0], intensity: 1100 * beams, angle: 0.06, innerAngle: 0.025 },
    );
  }

  const density = Math.min(1, Math.max(0.01, num(content.pointDensity, 1)));
  const fileCount = num(content.sourcePointCount, 0) || num(content.pointCount, 0) || SPLAT_FORGE_MAX;
  const producers: Array<Record<string, unknown>> = [];
  if (v('forgeStage')) {
    producers.push(
      { kind: 'primitive', shape: 'plane', position: [0, 0, 0], scale: [40, 1, 40],
        material: { albedo: [0.03, 0.03, 0.032], roughness: 0.55 } },
      { kind: 'primitive', shape: 'cube', position: [0, 6, -5], scale: [40, 12, 0.2],
        material: { albedo: [0.025, 0.025, 0.028], roughness: 0.9 } },
      { kind: 'primitive', shape: 'cube', position: [0, 0.45, 0], scale: [0.9, 0.9, 0.9],
        material: { albedo: [0.01, 0.01, 0.012], roughness: 0.3, clearcoat: 1.0 } },
    );
  }
  producers.push({
    kind: 'splat',
    id: 'splat',
    path,
    maxSplats: Math.max(1000, Math.min(SPLAT_FORGE_MAX, Math.round(fileCount * density))),
    // The point graph's framing box and model, scaled onto the stage (layer.rs `fit: "box"`, `matrix`).
    fit: 'box',
    position: CAMERA_TARGET,
    matrix: mul(scale3(SPLAT_FORGE_STAGE_SCALE, SPLAT_FORGE_STAGE_SCALE, SPLAT_FORGE_STAGE_SCALE), splatPointGraphModel(content)),
    // Auto-rotate orbits the point graph's camera; turning the scene the other way is the same picture.
    spin: content.autoRotate ? -deg(num(content.autoRotateSpeed, 30)) : 0,
    relight: v('forgeRelight'),
    roughness: v('forgeRoughness'),
    specular: v('forgeSpecular'),
    subsurface: v('forgeSubsurface'),
    bakedGain: v('forgeBakedGain'),
    shardSize: v('forgeShardSize'),
    shardSpin: v('forgeShardSpin'),
    curl: v('forgeCurl'),
    bar: v('forgeBar'),
    // Audio on the Music band: each hit's soft surge shatters it, a bloom rather than a snap.
    impulse: content.audioEnabled && content.audioBand === MUSIC_BAND ? Math.max(v('forgeImpulse'), musicBandSignals().beat) : v('forgeImpulse'),
    ...liveShatterBrush(live, eye, CAMERA_TARGET, fov),
  });

  return {
    forge: {
      camera: { position: eye, target: CAMERA_TARGET, focalLength, fovY: fov, shift: cam.shift, roll: cam.roll, fStop: 2.4, focusDistance: distance },
      lights,
      fog: { density: v('forgeHaze'), anisotropy: 0.45 },
      optics: { exposure: v('forgeExposure'), bloom: 0.07 },
      producers,
    },
  };
}
