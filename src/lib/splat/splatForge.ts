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
import { buildSplatNativeComputeGraph } from '../renderer/splatNative';
import { apparitionAvailable } from '../features';

/** The Forge fields a Splat layer may carry (all optional: older projects). */
export interface SplatForgeFields {
  /**
   * Retired: the old "Relight in Apparition" switch. A project that saved it
   * opens with the same picture (`migrateSplatForgeMode`); the layer now
   * uses Apparition whenever one of its 3D options is on (`splatUses3D`).
   */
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
  /** The cloud's effect (splat_fx.rs): what it does, and what drives it. */
  forgeFx?: SplatForgeFx;
  forgeFxDrive?: SplatForgeFxDrive;
  /** Magnetize: 0 sphere, 1 torus, 2 cube, 3 ring. Scan reveal: 0 up, 1 across, 2 depth. */
  forgeFxShape?: number;
  /** How far the effect goes (0..1.5). */
  forgeFxAmount?: number;
  /** Cycles a second (LFO, Loop), or how fast a beat settles (Beat). */
  forgeFxRate?: number;
  /** Focus: 1 on the scan, less nearer, more beyond (thin lens). */
  forgeFocus?: number;
  /** Aperture, f-number: smaller is a shallower depth of field. */
  forgeAperture?: number;
}

export type SplatForgeFx = 'none' | 'shatter' | 'dust' | 'explode' | 'slice' | 'melt' | 'vortex' | 'pulse' | 'magnet';
export type SplatForgeFxDrive = 'beat' | 'lfo' | 'audio' | 'loop' | 'manual';

/** The effects, in menu order. */
export const SPLAT_FORGE_FX: ReadonlyArray<{ value: SplatForgeFx; label: string; description: string }> = [
  { value: 'none', label: 'None', description: 'No effect: the scan holds its form' },
  { value: 'shatter', label: 'Shatter', description: 'Breaks into shards that tumble out and spring back' },
  { value: 'dust', label: 'Dissolve to dust', description: 'A glowing front turns the scan to drifting embers' },
  { value: 'explode', label: 'Explode and re-form', description: 'Every grain flies out spinning, then comes home' },
  { value: 'slice', label: 'Scan reveal', description: 'A glowing plane sweeps through and hides what is past it' },
  { value: 'melt', label: 'Melt and drip', description: 'Droops from the top and pools at the base, with drips' },
  { value: 'vortex', label: 'Vortex swirl', description: 'A twister through the scan, faster near its core' },
  { value: 'pulse', label: 'Pulse scatter', description: 'Breathes outward along the form; best on the beat' },
  { value: 'magnet', label: 'Magnetize to a shape', description: 'Pulls the scan onto a sphere, torus, cube or ring' },
];

export const SPLAT_FORGE_FX_DRIVES: ReadonlyArray<{ value: SplatForgeFxDrive; label: string; description: string }> = [
  { value: 'beat', label: 'Beat', description: 'Each beat kicks it; Rate is how fast it settles' },
  { value: 'lfo', label: 'LFO', description: 'A smooth sine; Rate is cycles a second' },
  { value: 'audio', label: 'Audio', description: 'Follows the music level, eased' },
  { value: 'loop', label: 'Loop', description: 'Out and back on its own; Rate is round trips a second' },
  { value: 'manual', label: 'Manual', description: 'Amount sets it (route a Mod, Audio or Auto chip to Amount)' },
];

export const SPLAT_FORGE_MAGNET_SHAPES = ['Sphere', 'Torus', 'Cube', 'Ring'] as const;
export const SPLAT_FORGE_SLICE_AXES = ['Upward', 'Across', 'Front to back'] as const;

type ForgeNumberKey = Exclude<keyof SplatForgeFields, 'forgeMode' | 'forgeStage' | 'forgeFx' | 'forgeFxDrive' | 'forgeFxShape'>;

/** The param group the engine's Splat controls sit under (display only: keys stay `forge*`). */
export const SPLAT_APPARITION_GROUP = 'Apparition';

/**
 * Defaults: every 3D option off (no relight, stage, haze, depth of field or
 * effect), so a new layer looks as the point renderer draws it; the rest is
 * the look approved in the W3-5 stills.
 */
export const SPLAT_FORGE_DEFAULTS: Required<SplatForgeFields> = {
  forgeMode: false,
  forgeStage: false,
  forgeImpulse: 0,
  forgeRelight: 0,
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
  forgeHaze: 0,
  forgeExposure: 1.1,
  forgeFx: 'none',
  forgeFxDrive: 'beat',
  forgeFxShape: 0,
  forgeFxAmount: 1,
  forgeFxRate: 0.6,
  forgeFocus: 1,
  forgeAperture: 22,
};

/** What the old Apparition switch had on: a layer saved with it keeps this. */
export const SPLAT_FORGE_LEGACY_DEFAULTS: Partial<SplatForgeFields> = {
  forgeStage: true,
  forgeRelight: 1,
  forgeHaze: 0.028,
  forgeAperture: 2.4,
};

/** Wider than this f-number is no depth of field (Aperture's top). */
export const SPLAT_FORGE_SHARP_APERTURE = 16;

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
  p('forgeBar', 'Re-form time', 0.25, 8, 0.05),
  p('forgeShardSize', 'Shard size', 0.01, 0.3, 0.005),
  p('forgeShardSpin', 'Shard spin', 0, 12, 0.1),
  p('forgeCurl', 'Drift', 0, 0.05, 0.001),
  p('forgeRelight', 'Relight', 0, 1, 0.01, '%'),
  p('forgeRoughness', 'Roughness', 0.04, 1, 0.01),
  p('forgeSpecular', 'Specular', 0, 2, 0.01),
  p('forgeSubsurface', 'Subsurface', 0, 2, 0.01),
  p('forgeBakedGain', 'Scan color', 0, 4, 0.01),
  p('forgeKeyPower', 'Key power', 0, 4, 0.01),
  p('forgeKeyAzimuth', 'Key azimuth', -180, 180, 1, '°'),
  p('forgeKeyElevation', 'Key elevation', 5, 85, 1, '°'),
  p('forgeBeams', 'Beams', 0, 2, 0.01),
  p('forgeHaze', 'Haze', 0, 0.2, 0.001),
  p('forgeExposure', 'Exposure', 0.1, 4, 0.01),
  p('forgeFxAmount', 'Amount', 0, 1.5, 0.01, '%'),
  p('forgeFxRate', 'Rate', 0.05, 4, 0.01),
  p('forgeFocus', 'Focus', 0.25, 3, 0.01),
  p('forgeAperture', 'Aperture', 0.7, 22, 0.1),
];

/** The panel's groups of Apparition controls, in order (keys of SPLAT_FORGE_PARAMS). */
export const SPLAT_FORGE_GROUPS: ReadonlyArray<{ label: string; keys: readonly ForgeNumberKey[] }> = [
  { label: 'Effect', keys: ['forgeFxAmount', 'forgeFxRate'] },
  { label: 'Shatter', keys: ['forgeImpulse', 'forgeBar', 'forgeShardSize', 'forgeShardSpin', 'forgeCurl'] },
  { label: 'Light', keys: ['forgeRelight', 'forgeRoughness', 'forgeSpecular', 'forgeSubsurface', 'forgeBakedGain', 'forgeKeyPower', 'forgeKeyAzimuth', 'forgeKeyElevation', 'forgeBeams'] },
  { label: 'Camera', keys: ['forgeFocus', 'forgeAperture', 'forgeHaze', 'forgeExposure'] },
];

/** Whether any of the layer's 3D options is on: relight, the stage, haze, depth of field, an effect or a shatter. */
export function splatUses3D(content: Partial<SplatContent> | null | undefined): boolean {
  if (!content) return false;
  const v = <K extends keyof SplatForgeFields>(key: K) => splatForgeValue(content, key);
  return v('forgeRelight') > 0 || v('forgeStage') || v('forgeHaze') > 0 || v('forgeFx') !== 'none'
    || v('forgeImpulse') > 0 || v('forgeAperture') < SPLAT_FORGE_SHARP_APERTURE;
}

/** A point renderer effect Apparition does not draw, if the layer uses one (it then stays on the point renderer). */
export function splatClassicOnlyReason(content: Partial<SplatContent> | null | undefined): string | null {
  const c = (content ?? {}) as Record<string, unknown>;
  const on = (key: string) => typeof c[key] === 'string' && c[key] !== 'none';
  if (on('colorEffectType') || on('colorEffect')) return 'Color effects';
  if (on('opacityEffectType') || on('opacityEffect')) return 'Opacity effects';
  if (on('creativeEffectType') || on('creativeEffect')) return 'Creative effects';
  if (on('mouseInteraction')) return 'Mouse interaction';
  if (c.volumetricEnabled === true) return 'Volumetric light';
  if (c.atmosphereEnabled === true) return 'Fog / smoke';
  if (c.textureEnabled === true) return 'Texture';
  return null;
}

/**
 * Apparition draws this splat layer: one of its 3D options is on, the build
 * has Apparition, and no point-renderer-only effect is in use. Otherwise the
 * point renderer draws it (and the 3D options fade out in the panel).
 */
export function splatUsesForge(content: Partial<SplatContent> | null | undefined): boolean {
  return apparitionAvailable() && splatUses3D(content) && splatClassicOnlyReason(content) === null;
}

/**
 * A layer saved with the retired Apparition switch, as it is now: switched
 * on, the 3D options it did not set get the values the switch had (the same
 * picture); switched off, its 3D options are off. The switch is dropped.
 */
export function migrateSplatForgeMode<T extends Partial<SplatContent>>(content: T): T {
  const c = content as T & SplatForgeFields;
  if (c.forgeMode === undefined) return content;
  const { forgeMode, ...rest } = c;
  if (forgeMode === true) {
    const filled: Record<string, unknown> = { ...rest };
    for (const [key, value] of Object.entries(SPLAT_FORGE_LEGACY_DEFAULTS)) {
      if (filled[key] === undefined) filled[key] = value;
    }
    return filled as T;
  }
  return { ...rest, forgeRelight: 0, forgeStage: false, forgeHaze: 0, forgeFx: 'none', forgeImpulse: 0, forgeAperture: SPLAT_FORGE_DEFAULTS.forgeAperture } as T;
}

/** A Forge field's value on this layer, or its default (a layer still carrying the retired switch reads as migrated). */
export function splatForgeValue<K extends keyof SplatForgeFields>(content: Partial<SplatContent> | null | undefined, key: K): Required<SplatForgeFields>[K] {
  const fields = content && (content as SplatForgeFields).forgeMode !== undefined ? migrateSplatForgeMode(content) : content;
  const value = (fields as SplatForgeFields | null | undefined)?.[key];
  const fallback = SPLAT_FORGE_DEFAULTS[key];
  if (typeof fallback === 'number') return (typeof value === 'number' && Number.isFinite(value) ? value : fallback) as Required<SplatForgeFields>[K];
  return (typeof value === typeof fallback ? value : fallback) as Required<SplatForgeFields>[K];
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

/** What the point graph would move this frame (animation, displacement, audio scale, bounce, slice, mouse). */
export function splatClassicMotionActive(c: Partial<SplatContent>): boolean {
  const any = c as Record<string, unknown>;
  return (!!c.animationType && c.animationType !== 'none')
    || (!!any.displacementType && any.displacementType !== 'none')
    || c.audioEnabled === true
    || any.physicsEnabled === true
    || (any.slicePlane as { enabled?: boolean } | undefined)?.enabled === true;
}

/** The clock and audio a frame of the scene is built for. */
export interface SplatForgeFrame {
  /** Keys the point graph's audio smoothing for this layer's Apparition copy. */
  layerId?: string;
  /** Show clock, seconds. */
  time?: number;
  audio?: { level?: number; bands?: Record<string, number | undefined>; beat?: number; beatPhase?: number };
}

/**
 * The point graph's uniform block for this frame, from its own packer: every
 * live value it reads (animation, displacement, wind, audio, physics, slice),
 * so Apparition moves the cloud the same way. The transform is left out (the
 * Forge places the cloud itself) and every point is kept (Point Density is
 * the Forge's own point budget).
 */
export function splatForgeClassicUniforms(content: SplatContent, frame: SplatForgeFrame = {}): number[] {
  const neutral: SplatContent = {
    ...content,
    scaleUniform: 1, rotationX: 0, rotationY: 0, rotationZ: 0, positionX: 0, positionY: 0, positionZ: 0,
    importOrientation: 'authored', importRotationX: 0, importRotationY: 0, importRotationZ: 0,
    autoLevelRotationX: 0, autoLevelRotationY: 0, autoLevelRotationZ: 0,
    pointDensity: 1, autoRotate: false,
  } as SplatContent;
  const a = frame.audio ?? {};
  const graph = buildSplatNativeComputeGraph({
    sourceId: `forge:${frame.layerId ?? 'splat'}`,
    content: neutral,
    pointCount: 0x7fffffff,
    pointsBufferId: 'forge-unused',
    width: 1920,
    height: 1080,
    time: Math.max(0, num(frame.time, 0)),
    frameDelta: 1 / 60,
    frameIndex: 0,
    audioLevel: a.level,
    audioBands: a.bands,
    audioBeat: a.beat,
    audioBeatPhase: a.beatPhase,
  }) as unknown as { config: { buffers: Array<{ initial_f32?: Float32Array }> } };
  return Array.from(graph.config.buffers[0].initial_f32 ?? []);
}

/** How many Gaussians the core reads for this layer: Point Density of the file's count. */
export function splatForgeMaxSplats(content: Partial<SplatContent>): number {
  const density = Math.min(1, Math.max(0.01, num(content.pointDensity, 1)));
  const fileCount = num(content.sourcePointCount, 0) || num(content.pointCount, 0) || SPLAT_FORGE_MAX;
  return Math.max(1000, Math.min(SPLAT_FORGE_MAX, Math.round(fileCount * density)));
}

export function splatForgeParams(content: SplatContent, path: string, live?: LiveEmitterSet | null, frame: SplatForgeFrame = {}): Record<string, unknown> {
  const spot = liveSpotlight(live);
  const v = <K extends keyof SplatForgeFields>(key: K) => splatForgeValue(content, key);

  // Camera: the point graph's own, carried onto the stage (alignment parity:
  // an Auto Map projector camera stays exact through Apparition).
  const cam = splatForgeCamera(content);
  const eye = cam.eye;
  const fov = cam.fovY;
  const distance = cam.distance;
  // Depth of field on a large-format sensor (70 mm wide), its focal length matched
  // to the FOV at 16:9, so the aperture reads like a cinema lens; the FOV is sent exact.
  const sensorWidth = 70;
  const focalLength = (sensorWidth / (16 / 9) / 2) / Math.tan(deg(fov / 2));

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
    maxSplats: splatForgeMaxSplats(content),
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
    // Point Size (3 is the point graph's default) as a Gaussian scale.
    pointScale: Math.min(8, Math.max(0.05, num(content.pointSize, 3) / 3)),
    // The point style, sized like the point graph's sprites (splatNative.ts).
    style: content.renderMode ?? 'points',
    pointPx: Math.max(0.15, num(content.pointSize, 3)) * 3,
    attenuate: (content.sizeAttenuation ?? (content as { pointSizeAttenuation?: boolean }).pointSizeAttenuation) !== false,
    graphScale: 1 / SPLAT_FORGE_STAGE_SCALE,
    // The cloud's effect: the core drives it on its own clock (splat_fx.rs);
    // only the signal the chosen drive reads is sent, so a still scan sends nothing per frame.
    ...splatForgeFxParams(content),
    // The point graph's own motion on the same live values (splat_classic.wgsl).
    ...(splatClassicMotionActive(content) ? { classic: splatForgeClassicUniforms(content, frame) } : {}),
  });

  return {
    forge: {
      // Thin lens: Focus 1 is on the scan; Aperture is the f-number.
      camera: { position: eye, target: CAMERA_TARGET, focalLength, fovY: fov, shift: cam.shift, roll: cam.roll, sensorWidth, fStop: v('forgeAperture'), focusDistance: distance * v('forgeFocus') },
      lights,
      fog: { density: v('forgeHaze'), anisotropy: 0.45 },
      // Without the stage, empty space is the layer's background: see-through at
      // the default Background opacity 0, as the point renderer leaves it, or the
      // BG colour at its opacity. The stage brings its own opaque backdrop.
      optics: { exposure: v('forgeExposure'), bloom: 0.07, ...(v('forgeStage') ? {} : { background: splatForgeBackground(content) }) },
      producers,
    },
  };
}

/** Background and BG colour on the Apparition stage, as on the point graph:
 *  the cloud stays opaque, empty space shows the colour at Background
 *  opacity (0: see-through), glow fades by its brightness (optics.rs `keyed`). */
export function splatForgeBackground(content: Partial<SplatContent>): { fill: number; color: number[]; glow: number } {
  const hex = /^#?([0-9a-f]{6})$/i.exec(String(content.backgroundColor ?? '#000000'))?.[1] ?? '000000';
  const color = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return { fill: Math.min(1, Math.max(0, num(content.backgroundOpacity, 0))), color, glow: 2.5 };
}

/** The splat producer's effect keys (splat_fx.rs `SplatFx::parse`). */
export function splatForgeFxParams(content: Partial<SplatContent>): Record<string, unknown> {
  const fx = splatForgeValue(content, 'forgeFx');
  if (fx === 'none') return {};
  const drive = splatForgeValue(content, 'forgeFxDrive');
  const music = musicBandSignals();
  return {
    fx,
    fxDrive: drive,
    fxShape: splatForgeValue(content, 'forgeFxShape'),
    fxAmount: splatForgeValue(content, 'forgeFxAmount'),
    fxRate: splatForgeValue(content, 'forgeFxRate'),
    ...(drive === 'beat' ? { fxImpulse: music.beat } : {}),
    ...(drive === 'audio' ? { fxLevel: music.level } : {}),
  };
}
