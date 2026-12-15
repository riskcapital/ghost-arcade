// Native Splat / Point Cloud renderer. The parsed point buffer uploads
// ONCE into a persistent GPU storage buffer (base64, only when the file
// signature changes); every frame packs a small camera/params uniform and
// the GPU draws one instanced quad per point. Ports the release
// SplatRenderer's vertex animations, displacement fields, render modes,
// and color/opacity effects to WGSL.
import type { SplatContent } from '$lib/types';
import { MUSIC_BAND, musicBandSignals } from '$lib/audio/audioMotion';
import { resolveSplatAnimationClock } from '$lib/splat/splatMotion';
import { composeSplatRotationRadians, hexToRgb01 } from '$lib/splat/splatTransform';
import { robustFrameFromPositions, type RobustFrame } from '$lib/splat/robustBounds';

export const SPLAT_NATIVE_SHADER_ID = 'splat/render-v1';
/** Compute module for the light-space opacity volume (three entries). */
export const SPLAT_SHADOW_SHADER_ID = 'splat/shadowvol-v1';
// Matches the release renderer's point budget — larger scans are sampled
// down to this during parsing (with the loader reporting decimation).
export const SPLAT_MAX_POINTS = 1_500_000;
export const SPLAT_POINT_VEC4S = 2;
export const SPLAT_UNIFORM_VEC4S = 63;
export const SPLAT_UNIFORM_BYTES = SPLAT_UNIFORM_VEC4S * 16;

/* ============================================================== */
/* Volumetric light shafts — per-tier budgets                      */
/* ============================================================== */
/**
 * The splat layer is not a `gpuShaderCatalog` entry (it is a LAYER kind,
 * not an instrument), so it has no `qualityBudgets`/`tierParams` row to
 * participate in. It takes the resolved tier from `nativeGraphQuality`
 * directly instead and applies its own budget table — same tier
 * vocabulary, same meaning, one table.
 *
 * `scatterBudget` is the hard bound on the shadow scatter. A cloud may
 * carry 1.5M points; a shadow volume does not need every one of them, so
 * the scatter walks a uniform stride and each sampled splat deposits one
 * NORMALISED unit of occupancy (see `cs_shadow_scatter`). The cost is
 * therefore O(min(points, budget)) and completely independent of the
 * cloud size — a 1.2M-point gaussian splat costs exactly what a 200k
 * scan costs, and looks the same doing it.
 */
export type SplatQualityTier = 'low' | 'balanced' | 'high' | 'ultra';

export interface SplatVolumetricBudget {
  /** Cap on the light-space volume edge. */
  shadowDimCap: number;
  /** Default edge when the operator leaves Shadow Volume on `auto`. */
  shadowDim: number;
  /** God-ray march steps. */
  marchSteps: number;
  /** Hard cap on splats visited by the scatter. */
  scatterBudget: number;
}

export const SPLAT_VOLUMETRIC_BUDGETS: Record<SplatQualityTier, SplatVolumetricBudget> = {
  low:      { shadowDimCap: 32, shadowDim: 32, marchSteps: 24, scatterBudget: 60_000 },
  balanced: { shadowDimCap: 48, shadowDim: 48, marchSteps: 40, scatterBudget: 120_000 },
  high:     { shadowDimCap: 64, shadowDim: 64, marchSteps: 56, scatterBudget: 220_000 },
  ultra:    { shadowDimCap: 96, shadowDim: 80, marchSteps: 88, scatterBudget: 420_000 },
};

const SPLAT_SHADOW_DIM_OPTIONS = [24, 32, 48, 64, 80, 96];

/** Optical depth an average-occupancy column reaches at Shadow Density 1.
 *  Measured on a 290k-point photogrammetry scan: 3.0 puts the DEFAULT
 *  Shadow Density (1.6) at a solid, readable beam that still softens at
 *  the silhouette, and leaves the top of the slider for a hard cut. */
const SPLAT_SHADOW_UNIT_GAIN = 3.0;

export function splatShadowDim(raw: unknown, cap: number, fallback: number): number {
  const want = Math.round(Number(raw));
  let dim = fallback;
  if (Number.isFinite(want) && want > 0) {
    let best = Infinity;
    for (const option of SPLAT_SHADOW_DIM_OPTIONS) {
      const d = Math.abs(option - want);
      if (d < best) { best = d; dim = option; }
    }
  }
  return Math.max(16, Math.min(cap, dim));
}

/** cos of the spot half-angle. 180° returns -1, which the shader reads
 *  as "no cone" — an exact no-op, so a wide-open spot is free. */
export function splatSpotCos(angleDeg: number): number {
  if (!(angleDeg < 179.5)) return -1;
  return Math.cos(Math.max(angleDeg, 1) * 0.5 * Math.PI / 180);
}

/** Smoothstep width for the cone edge. A blend wider than (1 - spotCos)
 *  would push the upper edge past straight-on. */
export function splatSpotBlend(angleDeg: number, softness: number): number {
  const c = splatSpotCos(angleDeg);
  return Math.min(0.95, Math.max(0, softness)) * (1 - c) + 0.002;
}

export interface SplatShadowFrame {
  /** Orthonormal light frame. `lw` is the light's PROPAGATION direction
   *  (away from the light), so the prefix sum runs down +w. */
  lu: [number, number, number];
  lv: [number, number, number];
  lw: [number, number, number];
  extent: number;
  depth: number;
  cellZ: number;
}

/**
 * Build the light-space frame for the opacity volume. `keyDir` points
 * FROM the scene TOWARD the light (the splat rig's convention), in the
 * same world space the transformed points live in.
 *
 * The frame is orthonormal BY CONSTRUCTION — a sheared frame silently
 * skews every shaft — and it is fitted to the cloud's bounding SPHERE
 * rather than re-fitted per frame, so the shadow resolution does not
 * flicker as the cloud spins.
 */
export function splatShadowFrame(
  keyDir: [number, number, number],
  cloudRadius: number,
  dim: number,
): SplatShadowFrame {
  const kl = Math.hypot(keyDir[0], keyDir[1], keyDir[2]) || 1;
  const lw: [number, number, number] = [-keyDir[0] / kl, -keyDir[1] / kl, -keyDir[2] / kl];
  const up: [number, number, number] = Math.abs(lw[1]) > 0.94 ? [1, 0, 0] : [0, 1, 0];
  const cross = (a: [number, number, number], b: [number, number, number]): [number, number, number] =>
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (v: [number, number, number], fb: [number, number, number]): [number, number, number] => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return l > 1e-6 ? [v[0] / l, v[1] / l, v[2] / l] : fb;
  };
  const lu = norm(cross(up, lw), [1, 0, 0]);
  const lv = norm(cross(lw, lu), [0, 1, 0]);
  const extent = Math.max(cloudRadius, 1e-3);
  const depth = extent * 2.15;
  return { lu, lv, lw, extent, depth, cellZ: depth / Math.max(1, dim) };
}

const ANIMATION_TYPES = [
  'none', 'explode', 'implode', 'slice', 'voxelSnap', 'peel',
  'gravity', 'swarm', 'morph', 'orbit', 'wave3d', 'scatter', 'spiral',
  'tumble', 'breathe', 'drift', 'vortex',
];
const DISPLACEMENT_TYPES = [
  'none', 'noise', 'audioReactive', 'wave', 'glitch', 'wind', 'magnetic', 'ripple',
  'curlNoise', 'twist', 'radialPulse', 'scanline',
];
const CREATIVE_EFFECTS = ['none', 'feedback', 'kaleidoscope', 'constellation', 'datamosh', 'pixelSort', 'echo'];
const MOUSE_MODES = ['attract', 'repel', 'swirl', 'reveal'];

// Pack-side audio smoothing. The WebGL renderer smooths statefully per
// rendered frame (smoothSplatAudio EMA); packing is stateless, so the EMA
// state lives here keyed by sourceId — same recurrence, same per-frame cadence.
const splatAudioSmoothState = new Map<string, number>();

/** Invert a column-major 4x4 (general adjugate method). */
function invertMat4(m: number[]): number[] | null {
  const inv = new Array(16).fill(0);
  inv[0] = m[5]*m[10]*m[15] - m[5]*m[11]*m[14] - m[9]*m[6]*m[15] + m[9]*m[7]*m[14] + m[13]*m[6]*m[11] - m[13]*m[7]*m[10];
  inv[4] = -m[4]*m[10]*m[15] + m[4]*m[11]*m[14] + m[8]*m[6]*m[15] - m[8]*m[7]*m[14] - m[12]*m[6]*m[11] + m[12]*m[7]*m[10];
  inv[8] = m[4]*m[9]*m[15] - m[4]*m[11]*m[13] - m[8]*m[5]*m[15] + m[8]*m[7]*m[13] + m[12]*m[5]*m[11] - m[12]*m[7]*m[9];
  inv[12] = -m[4]*m[9]*m[14] + m[4]*m[10]*m[13] + m[8]*m[5]*m[14] - m[8]*m[6]*m[13] - m[12]*m[5]*m[10] + m[12]*m[6]*m[9];
  inv[1] = -m[1]*m[10]*m[15] + m[1]*m[11]*m[14] + m[9]*m[2]*m[15] - m[9]*m[3]*m[14] - m[13]*m[2]*m[11] + m[13]*m[3]*m[10];
  inv[5] = m[0]*m[10]*m[15] - m[0]*m[11]*m[14] - m[8]*m[2]*m[15] + m[8]*m[3]*m[14] + m[12]*m[2]*m[11] - m[12]*m[3]*m[10];
  inv[9] = -m[0]*m[9]*m[15] + m[0]*m[11]*m[13] + m[8]*m[1]*m[15] - m[8]*m[3]*m[13] - m[12]*m[1]*m[11] + m[12]*m[3]*m[9];
  inv[13] = m[0]*m[9]*m[14] - m[0]*m[10]*m[13] - m[8]*m[1]*m[14] + m[8]*m[2]*m[13] + m[12]*m[1]*m[10] - m[12]*m[2]*m[9];
  inv[2] = m[1]*m[6]*m[15] - m[1]*m[7]*m[14] - m[5]*m[2]*m[15] + m[5]*m[3]*m[14] + m[13]*m[2]*m[7] - m[13]*m[3]*m[6];
  inv[6] = -m[0]*m[6]*m[15] + m[0]*m[7]*m[14] + m[4]*m[2]*m[15] - m[4]*m[3]*m[14] - m[12]*m[2]*m[7] + m[12]*m[3]*m[6];
  inv[10] = m[0]*m[5]*m[15] - m[0]*m[7]*m[13] - m[4]*m[1]*m[15] + m[4]*m[3]*m[13] + m[12]*m[1]*m[7] - m[12]*m[3]*m[5];
  inv[14] = -m[0]*m[5]*m[14] + m[0]*m[6]*m[13] + m[4]*m[1]*m[14] - m[4]*m[2]*m[13] - m[12]*m[1]*m[6] + m[12]*m[2]*m[5];
  inv[3] = -m[1]*m[6]*m[11] + m[1]*m[7]*m[10] + m[5]*m[2]*m[11] - m[5]*m[3]*m[10] - m[9]*m[2]*m[7] + m[9]*m[3]*m[6];
  inv[7] = m[0]*m[6]*m[11] - m[0]*m[7]*m[10] - m[4]*m[2]*m[11] + m[4]*m[3]*m[10] + m[8]*m[2]*m[7] - m[8]*m[3]*m[6];
  inv[11] = -m[0]*m[5]*m[11] + m[0]*m[7]*m[9] + m[4]*m[1]*m[11] - m[4]*m[3]*m[9] - m[8]*m[1]*m[7] + m[8]*m[3]*m[5];
  inv[15] = m[0]*m[5]*m[10] - m[0]*m[6]*m[9] - m[4]*m[1]*m[10] + m[4]*m[2]*m[9] + m[8]*m[1]*m[6] - m[8]*m[2]*m[5];
  const det = m[0]*inv[0] + m[1]*inv[4] + m[2]*inv[8] + m[3]*inv[12];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  for (let i = 0; i < 16; i++) inv[i] /= det;
  return inv;
}

function transformPoint(m: number[], x: number, y: number, z: number): [number, number, number, number] {
  return [
    m[0]*x + m[4]*y + m[8]*z + m[12],
    m[1]*x + m[5]*y + m[9]*z + m[13],
    m[2]*x + m[6]*y + m[10]*z + m[14],
    m[3]*x + m[7]*y + m[11]*z + m[15],
  ];
}

/** Unproject a normalized screen point (0..1, y-down) onto the world
 *  plane at the cloud's depth, matching the WebGL renderer's mouse feel. */
function unprojectSplatPointer(vp: number[], px: number, py: number): [number, number, number] {
  const inv = invertMat4(vp);
  if (!inv) return [0, 0, 0];
  const originClip = transformPoint(vp, 0, 0, 0);
  const ndcZ = originClip[3] !== 0 ? originClip[2] / originClip[3] : 0.5;
  const ndcX = px * 2 - 1;
  const ndcY = (1 - py) * 2 - 1;
  const world = transformPoint(inv, ndcX, ndcY, ndcZ);
  if (world[3] === 0) return [0, 0, 0];
  return [world[0] / world[3], world[1] / world[3], world[2] / world[3]];
}
const RENDER_MODES = ['points', 'gaussians', 'spheres', 'billboards', 'cubes'];
// Order is the shader's blend index — keep in sync with SplatEffectBlendMode.
const SPLAT_EFFECT_BLENDS = ['add', 'screen', 'multiply', 'replace'];
// Names must match the panel/WebGL canon (SplatRenderer.getColorEffectIndex):
// 'chromatic' and 'neon', not 'chromaticShift'/'neonGlow'.
const COLOR_EFFECTS = [
  'none', 'chromatic', 'heatmap', 'pointillist', 'hologram', 'rainbow',
  'audioColor', 'depthGradient', 'neon', 'pastel', 'cyberpunk', 'fire', 'ice',
];
const OPACITY_EFFECTS = ['none', 'dof', 'fog', 'pulse', 'proximity', 'dissolve', 'scanReveal', 'audioFade'];

function finite(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
function clamp(v: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, v)); }
function idx(list: string[], value: unknown): number {
  const i = list.indexOf(String(value ?? ''));
  return i >= 0 ? i : 0;
}

// Pack parsed point buffers (from parsePLYPointBuffers /
// pointCloudBuffersFromPLYData) into the storage layout:
//   p0 = [x, y, z, rgba8-packed-color]   p1 = [pointScale, alpha, 0, 0]
export function packSplatNativePoints(data: {
  positions: Float32Array;
  colors: Float32Array;
  alpha?: Float32Array;
  splatScale?: Float32Array;
  sampleCount: number;
}): { buffer: Float32Array; pointCount: number; frame: RobustFrame; norm: number } {
  const count = Math.min(SPLAT_MAX_POINTS, Math.max(0, data.sampleCount | 0));
  const out = new Float32Array(count * SPLAT_POINT_VEC4S * 4);
  const u32 = new Uint32Array(out.buffer);
  // Normalize to the release renderer's framing: centered at the origin
  // and scaled so the largest extent spans ~4 units (SPLAT_TARGET_DIAMETER),
  // which the default camera distance of 5 frames nicely.
  // The box comes from the bulk of the cloud (robustBounds.ts): one stray
  // far point no longer shrinks and offsets the whole import. A clean cloud
  // gets exactly its raw bounding box.
  const frame = robustFrameFromPositions(data.positions, count);
  const cx = frame.center.x, cy = frame.center.y, cz = frame.center.z;
  const extent = Math.max(frame.size, 1e-6);
  const norm = 4 / extent;
  for (let i = 0; i < count; i++) {
    const base = i * 8;
    out[base] = (data.positions[i * 3] - cx) * norm;
    out[base + 1] = (data.positions[i * 3 + 1] - cy) * norm;
    out[base + 2] = (data.positions[i * 3 + 2] - cz) * norm;
    const r = clamp(Math.round(finite(data.colors[i * 3], 1) * 255), 0, 255);
    const g = clamp(Math.round(finite(data.colors[i * 3 + 1], 1) * 255), 0, 255);
    const b = clamp(Math.round(finite(data.colors[i * 3 + 2], 1) * 255), 0, 255);
    const a = clamp(Math.round(finite(data.alpha?.[i], 1) * 255), 0, 255);
    u32[base + 3] = r | (g << 8) | (b << 16) | (a << 24);
    // Gaussian scans store raw world-space radii; convert with the release
    // renderer's fit-scaled point-scale curve so Point Size acts on a sane
    // baseline. Plain point clouds have no per-point scale (1.0).
    const rawScale = data.splatScale?.[i];
    out[base + 4] = rawScale === undefined
      ? 1
      : clamp(0.65 + rawScale * norm * 160, 0.45, 10);
    out[base + 5] = 1;
  }
  return { buffer: out, pointCount: count, frame, norm };
}

export function encodeSplatBufferBase64(buffer: Float32Array): string {
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return btoa(binary);
}

// Column-major view-projection matrix from the SplatContent camera —
// mirrors the release renderer's orbit/fov/roll/pan math.
export function splatViewProjection(content: SplatContent, aspect: number, time: number): number[] {
  const fov = (clamp(finite(content.cameraFov, 50), 10, 120) * Math.PI) / 180;
  const distance = Math.max(0.2, finite(content.cameraDistance, 5));
  const orbitX = (finite(content.cameraOrbitX, 0) * Math.PI) / 180;
  let orbitY = (finite(content.cameraOrbitY, 0) * Math.PI) / 180;
  if (content.autoRotate) orbitY += time * (finite(content.autoRotateSpeed, 30) * Math.PI) / 180;
  const roll = (finite(content.cameraRoll, 0) * Math.PI) / 180;

  const eyeX = Math.sin(orbitY) * Math.cos(orbitX) * distance;
  const eyeY = Math.sin(orbitX) * distance;
  const eyeZ = Math.cos(orbitY) * Math.cos(orbitX) * distance;

  // look-at basis (target origin, up +Y), then roll about the view axis
  let fx = -eyeX, fy = -eyeY, fz = -eyeZ;
  const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
  // right = normalize(cross(forward, up)), up' = cross(right, forward)
  const upx = 0, upy = 1, upz = 0;
  let r0 = fy * upz - fz * upy;
  let r1 = fz * upx - fx * upz;
  let r2 = fx * upy - fy * upx;
  const rl = Math.hypot(r0, r1, r2) || 1; r0 /= rl; r1 /= rl; r2 /= rl;
  let u0 = r1 * fz - r2 * fy;
  let u1 = r2 * fx - r0 * fz;
  let u2 = r0 * fy - r1 * fx;
  if (roll !== 0) {
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const nr0 = r0 * cr + u0 * sr, nr1 = r1 * cr + u1 * sr, nr2 = r2 * cr + u2 * sr;
    u0 = u0 * cr - r0 * sr; u1 = u1 * cr - r1 * sr; u2 = u2 * cr - r2 * sr;
    r0 = nr0; r1 = nr1; r2 = nr2;
  }
  // view matrix (column-major)
  const tx = -(r0 * eyeX + r1 * eyeY + r2 * eyeZ);
  const ty = -(u0 * eyeX + u1 * eyeY + u2 * eyeZ);
  const tz = fx * eyeX + fy * eyeY + fz * eyeZ;
  const view = [
    r0, u0, -fx, 0,
    r1, u1, -fy, 0,
    r2, u2, -fz, 0,
    tx, ty, tz, 1,
  ];
  const f = 1 / Math.tan(fov / 2);
  const near = 0.05, far = 200;
  const panX = finite(content.cameraPanX, 0) * 0.04;
  const panY = finite(content.cameraPanY, 0) * 0.04;
  // WebGPU depth convention: z_ndc in [0, 1].
  const proj = [
    f / Math.max(0.001, aspect), 0, 0, 0,
    0, f, 0, 0,
    panX, -panY, far / (near - far), -1,
    0, 0, (far * near) / (near - far), 0,
  ];
  // vp = proj * view (column-major multiply)
  const vp = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += proj[k * 4 + r] * view[c * 4 + k];
      vp[c * 4 + r] = sum;
    }
  }
  return vp;
}

/** Camera eye in world space — the same orbit math `splatViewProjection`
 *  uses, hoisted so the god-ray march can start its rays at the eye
 *  instead of unprojecting the (badly conditioned) near plane. */
export function splatCameraEye(content: SplatContent, time: number): [number, number, number] {
  const distance = Math.max(0.2, finite(content.cameraDistance, 5));
  const orbitX = (finite(content.cameraOrbitX, 0) * Math.PI) / 180;
  let orbitY = (finite(content.cameraOrbitY, 0) * Math.PI) / 180;
  if (content.autoRotate) orbitY += time * (finite(content.autoRotateSpeed, 30) * Math.PI) / 180;
  return [
    Math.sin(orbitY) * Math.cos(orbitX) * distance,
    Math.sin(orbitX) * distance,
    Math.cos(orbitY) * Math.cos(orbitX) * distance,
  ];
}

export interface SplatNativeGraphOptions {
  sourceId: string;
  content: SplatContent;
  pointCount: number;
  pointsBufferId: string;
  pointsB64?: string | null; // present only when the cloud changed
  width: number;
  height: number;
  time: number;
  frameDelta: number;
  frameIndex: number;
  audioLevel?: number;
  /** Flattened visual-audio band levels for the audioBand selector. */
  audioBands?: { sub?: number; bass?: number; lowMid?: number; mid?: number; highMid?: number; high?: number };
  audioBeat?: number;
  audioBeatPhase?: number;
  /** Smooth music for the `music` band (default: the show's own). */
  audioSwell?: number;
  audioSurge?: number;
  pointer?: { x: number; y: number; active: boolean; down: boolean };
  /** A linked iPad's finger sculpting the cloud: this interaction, at full influence, whatever the layer's own. */
  pointerMode?: 'attract' | 'repel' | 'swirl' | null;
  includeSnapshot?: boolean;
  /** Source-frame id holding the projection texture pixels (bound even when
   *  absent — the fragment shader statically samples it). */
  textureSourceId?: string;
  /** True once the texture pixels have been uploaded. */
  hasTexture?: boolean;
  /** Resolved GPU-instrument quality tier. Drives the volumetric budget
   *  (shadow-volume edge, march steps, scatter cap). Defaults to
   *  `balanced`, which is what the native path already ran at. */
  qualityTier?: SplatQualityTier;
}

/** True when the layer draws opaque, depth-writing points. Off for Gaussian
 *  data and the Gaussians render mode: those are soft by nature and blend. */
export function splatSolidPoints(content: Pick<SplatContent, 'solidPoints' | 'renderMode' | 'dataType'>): boolean {
  return content.solidPoints === true && content.renderMode !== 'gaussians' && content.dataType !== 'gaussian';
}

/** Point Size that just closes the gaps of a cloud whose neighbours sit
 *  `spacing` apart (in the normalised 4-unit frame). A sprite is
 *  pointSize * 3 * 6 / distance pixels wide and a gap is
 *  spacing * height / (2 * distance * tan(fov / 2)) pixels, so with size
 *  attenuation on the answer does not depend on the camera distance. 1.5 gaps
 *  wide covers the diagonal of a square grid with a little to spare. */
export function splatPointSizeForSpacing(spacing: number, height: number, fovDeg = 50): number {
  const fov = (clamp(finite(fovDeg, 50), 10, 120) * Math.PI) / 180;
  const size = 1.5 * Math.max(0, finite(spacing, 0)) * Math.max(2, finite(height, 1080)) / (36 * Math.tan(fov / 2));
  return Math.round(clamp(size, 0.1, 20) * 20) / 20;
}

export function buildSplatNativeComputeGraph(options: SplatNativeGraphOptions) {
  const width = Math.max(2, Math.round(options.width || 1920));
  const height = Math.max(2, Math.round(options.height || 1080));
  const time = Math.max(0, finite(options.time, 0));
  const c = options.content;
  const data = new Float32Array(SPLAT_UNIFORM_VEC4S * 4);
  const vp = splatViewProjection(c, width / height, time);
  data.set(vp, 0); // 4 vec4s (0..15)

  const audioOn = !!c.audioEnabled;
  // audioBand picks the driving band ('all' = full-mix level), audioSensitivity
  // scales it, audioSmoothing is the WebGL EMA reproduced pack-side (keyed by
  // sourceId; see splatAudioSmoothState).
  const band = String(c.audioBand ?? 'all');
  const bands = options.audioBands;
  const music = audioOn && band === MUSIC_BAND ? musicBandSignals(options.audioSwell, options.audioSurge) : null;
  const bandLevel = music ? music.level : band === 'all' || !bands
    ? finite(options.audioLevel, 0)
    : finite(bands[band as keyof typeof bands], 0);
  const sensitivity = clamp(finite(c.audioSensitivity, 1), 0, 4);
  const smoothing = clamp(finite(c.audioSmoothing, 0.7), 0, 0.98);
  const smoothKey = String(options.sourceId || 'splat-native-source');
  const rawLevel = audioOn ? clamp(bandLevel * sensitivity, 0, 1.5) : 0;
  const smoothedLevel = (splatAudioSmoothState.get(smoothKey) ?? 0) * smoothing
    + rawLevel * (1 - smoothing);
  splatAudioSmoothState.set(smoothKey, smoothedLevel);
  const level = audioOn ? smoothedLevel : 0;
  const beat = audioOn ? clamp(music ? music.beat : finite(options.audioBeat, 0), 0, 1.5) : 0;
  const beatPhase = clamp(finite(options.audioBeatPhase, 0), 0, 1);
  const density = clamp(finite(c.pointDensity, 1), 0.01, 1);

  const clockSpeed = finite(c.animationSpeed, 1);
  const clock = resolveSplatAnimationClock({
    time,
    speed: clockSpeed > 0 ? clockSpeed : 0,
    loop: c.animationLoop !== false,
    pingPong: c.animationPingPong === true,
    manualProgress: clamp(finite(c.animationProgress, 0), 0, 1),
  });

  // Object rotation: import orientation + auto-level + manual, with the
  // native gizmo's calibrated X/Y exchange. autoRotate stays on the camera
  // (splatViewProjection) so it is not double-applied here.
  const [rotXr, rotYr, rotZr] = composeSplatRotationRadians(c, 0);
  const keyColor = hexToRgb01(c.keyLightColor as string | undefined, '#ffffff');
  const rimColor = hexToRgb01(c.rimLightColor as string | undefined, '#33aaff');
  const atmosColor = hexToRgb01(c.atmosphereColor as string | undefined, '#14202b');
  const bgColor = hexToRgb01(c.backgroundColor as string | undefined, '#000000');
  const fogColor = hexToRgb01(c.fogColor as string | undefined, '#323250');
  const depthNear = hexToRgb01(c.depthColorNear as string | undefined, '#ff5c33');
  const depthFar = hexToRgb01(c.depthColorFar as string | undefined, '#3377ff');
  const keyAz = (finite(c.keyLightAzimuth, 35) * Math.PI) / 180;
  const keyEl = (finite(c.keyLightElevation, 40) * Math.PI) / 180;
  const keyDir = [
    Math.cos(keyEl) * Math.sin(keyAz),
    Math.sin(keyEl),
    Math.cos(keyEl) * Math.cos(keyAz),
  ];
  const rimAz = (finite(c.rimLightAzimuth, -45) * Math.PI) / 180;
  const rimLen = Math.hypot(Math.sin(rimAz), 0.35, Math.cos(rimAz)) || 1;
  const rimDir = [Math.sin(rimAz) / rimLen, 0.35 / rimLen, Math.cos(rimAz) / rimLen];

  // Mouse: normalized screen -> world plane at the cloud's depth. Radius
  // scales with the normalized cloud size (extent 4) like the reference.
  const pointer = options.pointer;
  // The panel select writes `mouseInteraction`; its doUpdate mirrors that into
  // `mouseMode`, but MIDI/preset paths write `mouseInteraction` alone, so the
  // packer must prefer the panel field ('none' disables the interaction).
  const interaction = (options.pointerMode ?? c.mouseInteraction) as string | undefined;
  const mouseModeName = interaction && interaction !== 'none' ? interaction : (c.mouseMode ?? 'attract');
  const mouseModeIdx = Math.max(0, idx(MOUSE_MODES, mouseModeName));
  // Upper bounds match the widened panel ranges in splatParamSchema.ts
  // (Strength 0.1-8, Radius 0.05-3). Clamping to the old 2/1 caps here
  // silently swallowed anything past the old maximum.
  const mouseStrength = clamp(finite(c.mouseStrength, 1.2), 0, 8);
  // The panel floors mouseInfluence to 1 whenever an interaction is chosen,
  // but MIDI/preset writes to mouseInteraction skip that mirror — apply the
  // same floor here so Strength is live whenever the interaction is on.
  const rawInfluence = interaction === 'none'
    ? 0
    : clamp(
        interaction ? Math.max(finite(c.mouseInfluence, 0), 1) : finite(c.mouseInfluence, 0),
        0, 2,
      ) * mouseStrength;
  const mouseActive = !!pointer?.active && rawInfluence > 0;
  const mouseWorld = mouseActive
    ? unprojectSplatPointer(vp, clamp(finite(pointer!.x, 0.5), 0, 1), clamp(finite(pointer!.y, 0.5), 0, 1))
    : [0, 0, 0];
  const mouseRadius = clamp(finite(c.mouseRadius, 0.45), 0, 3)
    * 4 * Math.max(0.05, finite(c.scaleUniform, 1)) * 0.5;

  const slicePlane = (c as { slicePlane?: { enabled?: boolean; axis?: string; position?: number; thickness?: number; animated?: boolean; speed?: number } }).slicePlane;
  const sliceAxisIdx = slicePlane?.axis === 'x' ? 0 : slicePlane?.axis === 'z' ? 2 : 1;
  const slicePos = slicePlane?.animated
    ? Math.sin(time * finite(slicePlane?.speed, 1)) * 2
    : finite(slicePlane?.position, 0) * 2;

  const anim = Math.max(0, idx(ANIMATION_TYPES, c.animationType));
  const peel = c.peelAxis === 'x' ? 0 : c.peelAxis === 'z' ? 2 : 1;
  const waveAxisIdx = c.waveAxis === 'x' ? 0 : c.waveAxis === 'z' ? 2 : 1;
  const physics = (c as { physics?: { gravity?: number; turbulence?: number } }).physics;

  const put4 = (v4: number, a: number, b: number, cc: number, d: number) => {
    data[v4 * 4] = a; data[v4 * 4 + 1] = b; data[v4 * 4 + 2] = cc; data[v4 * 4 + 3] = d;
  };
  // vec4 4: screen
  put4(4, width, height, time, options.pointCount);
  // vec4 5: render — ×3 point size (slider calibrated for DPR-scaled WebGL)
  const sizeBase = Math.max(0.15, finite(c.pointSize, 3)) * 3
    * (audioOn ? 1 + level * finite(c.audioScale, 0) * 0.5 + beat * finite(c.audioScale, 0) * 0.3 : 1);
  // The panel toggle writes `sizeAttenuation` (doUpdate mirrors it into
  // pointSizeAttenuation, but MIDI paths write sizeAttenuation alone). The old
  // && required BOTH fields false, so the toggle alone never reached 0.
  put4(5, sizeBase,
    (c.sizeAttenuation ?? c.pointSizeAttenuation) === false ? 0 : 1,
    Math.max(0, idx(RENDER_MODES, c.renderMode)),
    clamp(finite(c.opacity, 1), 0, 1));
  // vec4 6-14: animation clock + per-animation tunables
  put4(6, anim, clock.progress, clock.phase, clamp(finite(c.animationIntensity, 1), 0, 3));
  put4(7, Math.max(0, finite(c.explodeForce, 1)), finite((c as any).explodeTurbulence, 0.35),
    finite((c as any).implodeForce, 0.85), finite((c as any).implodeSpin, 1.5));
  put4(8, clamp(finite(c.voxelGridSize, 8), 2, 64), peel, finite(c.peelDirection, 1),
    Math.max(0.01, finite((c as any).peelWidth, 0.55)));
  put4(9, finite((c as any).peelCurl, 2.2), Math.max(0.05, finite((c as any).sliceWidth, 3)),
    clamp(finite((c as any).sliceSoftness, 0.2), 0.001, 0.99), finite((c as any).sliceTravel, 1));
  put4(10, waveAxisIdx, finite((c as any).animationWaveFrequency, 5),
    finite((c as any).animationWaveAmplitude, 0.3), finite((c as any).scatterDistance, 2));
  put4(11, finite((c as any).scatterRandomness, 8), finite((c as any).spiralRadius, 0.75),
    finite((c as any).spiralTurns, 2), finite((c as any).spiralLift, 1));
  put4(12, finite(c.swarmCohesion, 0.3), finite((c as any).swarmSeparation, 0.4),
    finite(c.swarmAlignment, 0.6), finite((c as any).gravityStrength, 2));
  put4(13, finite((c as any).gravitySpread, 0.25), finite((c as any).gravityFloor, -2),
    (finite((c as any).turntableTilt, 0) * Math.PI) / 180, finite((c as any).tumbleSpread, 1));
  put4(14, finite((c as any).breatheAmount, 0.15), finite((c as any).driftAmount, 0.25),
    finite((c as any).vortexTwist, 2), finite((c as any).morphRoundness, 1));
  // vec4 15-17: physics + displacement
  // Panel's Physics section writes top-level `gravity` (-20..20); the nested
  // physics.gravity default (9.8) was shadowing it.
  put4(15, finite(c.gravity, finite(physics?.gravity, 5)), Math.max(0.1, finite(physics?.turbulence, 1)),
    Math.max(0, idx(DISPLACEMENT_TYPES, c.displacementType)),
    Math.max(0, finite(c.displacementAmount, finite(c.displacementIntensity, 0.5))));
  put4(16, Math.max(0.05, finite(c.displacementScale, finite(c.noiseScale, 2))),
    Math.max(0, finite(c.displacementSpeed, finite(c.noiseSpeed, 1))),
    Math.max(0.1, finite(c.waveFrequency, 2)), Math.max(0, finite(c.waveAmplitude, 0.3)));
  put4(17, clamp(finite(c.glitchIntensity, 0.5), 0, 1),
    finite(c.windDirection?.x, 1), finite(c.windDirection?.y, 0), finite(c.windDirection?.z, 0));
  // vec4 18-19: transform (gizmo-calibrated X/Y exchange preserved)
  put4(18, Math.max(0, finite(c.windStrength, 1)), Math.max(0.05, finite(c.scaleUniform, 1)), rotYr, rotXr);
  put4(19, rotZr, finite(c.positionX, 0), finite(c.positionY, 0), finite(c.positionZ, 0));
  // vec4 20-21: audio
  put4(20, audioOn ? 1 : 0, level, beat, clamp(finite(c.audioScale, 0.5), 0, 3));
  put4(21, clamp(finite(c.audioDisplacement, 0.5), 0, 2), clamp(finite(c.audioColor, 0.5), 0, 2), beatPhase, density);
  // vec4 22-27: color
  put4(22, c.useOriginalColors === false ? 0 : 1, clamp(finite(c.colorMix, 0), 0, 1),
    finite(c.hueShift, 0), Math.max(0, idx(COLOR_EFFECTS, c.colorEffect ?? c.colorEffectType)));
  put4(23, clamp(finite(c.colorA?.[0], 255) / 255, 0, 1), clamp(finite(c.colorA?.[1], 255) / 255, 0, 1),
    clamp(finite(c.colorA?.[2], 255) / 255, 0, 1), clamp(finite(c.colorEffectIntensity, 0.5), 0, 1));
  put4(24, clamp(finite(c.colorB?.[0], 255) / 255, 0, 1), clamp(finite(c.colorB?.[1], 255) / 255, 0, 1),
    clamp(finite(c.colorB?.[2], 255) / 255, 0, 1), Math.max(0, finite(c.hologramSpeed, 2)));
  put4(25, clamp(finite(c.hologramDensity, 10), 1, 50), clamp(finite(c.depthGradientBias, 0.5), 0.001, 1),
    Math.max(0, idx(OPACITY_EFFECTS, c.opacityEffect ?? c.opacityEffectType)),
    clamp(finite(c.opacityEffectIntensity, 0.5), 0, 1));
  // The panel's DOF slider writes `dofFocusDistance` on a 0..100 UI scale and
  // nothing syncs it into 0..1 `dofFocalDistance` (which stays at its 0.5
  // default and was shadowing the live control). Prefer the panel field.
  const dofFocusRaw = c.dofFocusDistance;
  const dofFocus = Number.isFinite(Number(dofFocusRaw))
    ? clamp(finite(dofFocusRaw, 50) / 100, 0, 1)
    : clamp(finite(c.dofFocalDistance, 0.5), 0, 1);
  put4(26, depthNear[0], depthNear[1], depthNear[2], dofFocus);
  put4(27, depthFar[0], depthFar[1], depthFar[2], Math.max(0.01, finite(c.dofBlurAmount, 1)));
  // vec4 28-29: opacity fx tail + creative
  put4(28, Math.max(0.05, finite(c.fogDensity as number, 1)), Math.max(0.05, finite(c.pulseSpeed as number, 1)),
    clamp(finite(c.dissolveProgress as number, 0.5), 0, 1),
    Math.max(0, idx(CREATIVE_EFFECTS, (c as any).creativeEffect ?? (c as any).creativeEffectType)));
  put4(29, fogColor[0], fogColor[1], fogColor[2], clamp(finite((c as any).creativeEffectIntensity, 0.5), 0, 1));
  // vec4 30-34: lighting
  put4(30, c.lightingEnabled === false ? 0 : 1, Math.max(0, finite(c.ambientIntensity, 1)),
    Math.max(0, finite(c.keyLightIntensity, 1)), clamp(finite(c.specularStrength, 0.3), 0, 2));
  put4(31, keyColor[0], keyColor[1], keyColor[2], clamp(finite(c.shadowStrength, 0.45), 0, 1));
  put4(32, keyDir[0], keyDir[1], keyDir[2], clamp(finite(c.shadowSoftness, 0.5), 0, 1));
  put4(33, rimColor[0], rimColor[1], rimColor[2], Math.max(0, finite(c.rimLightIntensity, 0.35)));
  put4(34, rimDir[0], rimDir[1], rimDir[2], c.atmosphereEnabled === true ? 1 : 0);
  // vec4 35-37: atmosphere + background
  put4(35, clamp(finite(c.atmosphereDensity, 0.2), 0, 1), Math.max(0.01, finite(c.atmosphereScale, 1.5)),
    Math.max(0, finite(c.atmosphereTurbulence, 0.7)), finite(c.atmosphereSpeed, 0.15));
  put4(36, atmosColor[0], atmosColor[1], atmosColor[2], clamp(finite(c.backgroundOpacity, 0), 0, 1));
  put4(37, bgColor[0], bgColor[1], bgColor[2], mouseModeIdx);
  // vec4 38-39: mouse + slice plane
  put4(38, mouseWorld[0], mouseWorld[1], mouseWorld[2], Math.max(0.001, mouseRadius));
  put4(39, mouseActive ? clamp(rawInfluence, 0, 2) : 0, slicePlane?.enabled ? 1 : 0, sliceAxisIdx, slicePos);
  // vec4 40: slice thickness + texture mapping (enabled, projection, blend)
  const TEX_PROJECTIONS = ['spherical', 'cylindrical', 'planarXY', 'planarXZ', 'planarYZ', 'box', 'native'];
  const texProjection = Math.max(0, TEX_PROJECTIONS.indexOf(String(c.textureProjection ?? 'spherical')));
  const texEnabled = options.hasTexture && (c.textureEnabled ?? false) ? 1 : 0;
  put4(
    40,
    Math.max(0.001, finite(slicePlane?.thickness, 0.1) * 4),
    texEnabled,
    texProjection,
    clamp(finite(c.textureBlend, 0.5), 0, 1),
  );
  // vec4 41: texture scale + offset
  put4(
    41,
    clamp(finite(c.textureScale, 1), 0.05, 8),
    clamp(finite(c.textureOffsetX, 0), -4, 4),
    clamp(finite(c.textureOffsetY, 0), -4, 4),
    Math.max(0, finite(c.colorEffectSpeed, 1)),
  );
  // vec4 42: stateless physics — enabled, friction, bounciness
  put4(
    42,
    c.physicsEnabled === true ? 1 : 0,
    clamp(finite(c.friction, 0.1), 0, 1),
    clamp(finite(c.bounciness, 0.5), 0, 1),
    0,
  );

  /* ── vec4 43-57: volumetric light shafts ───────────────────────── */
  const tier: SplatQualityTier = options.qualityTier ?? 'balanced';
  const budget = SPLAT_VOLUMETRIC_BUDGETS[tier] ?? SPLAT_VOLUMETRIC_BUDGETS.balanced;
  const volOn = c.volumetricEnabled === true;
  const solid = splatSolidPoints(c);
  const shadowDim = splatShadowDim(c.volumetricShadowRes, budget.shadowDimCap, budget.shadowDim);
  // The light frame is fitted to the cloud's bounding sphere. The packed
  // cloud is normalised to a ~4-unit extent (SPLAT_TARGET_DIAMETER), so
  // its half-diagonal is 2·√3; the pad covers animation displacement.
  const cloudRadius = 2 * Math.sqrt(3) * Math.max(0.05, finite(c.scaleUniform, 1)) * 1.15;
  const frame = splatShadowFrame([keyDir[0], keyDir[1], keyDir[2]], cloudRadius, shadowDim);
  const volOrigin: [number, number, number] = [
    finite(c.positionX, 0), finite(c.positionY, 0), finite(c.positionZ, 0),
  ];
  // Screen-space quads carry no world radius, so derive one from the
  // projection: a quad of `size_px` pixels at the attenuation reference
  // depth spans size_px·6/(height·f) world units, f = 1/tan(fov/2).
  const fovRad = (clamp(finite(c.cameraFov, 50), 10, 120) * Math.PI) / 180;
  const focal = 1 / Math.tan(fovRad / 2);
  const radiusUnit = 6 / (Math.max(2, height) * Math.max(0.05, focal));
  // Scatter budget. `pointCount` is what was uploaded; the shader also
  // drops the density tail, which correctly lightens the shadow.
  const uploadedPoints = Math.max(0, Math.round(options.pointCount || 0));
  const scatterCount = volOn && uploadedPoints > 0
    ? Math.min(uploadedPoints, budget.scatterBudget)
    : 0;
  const scatterStride = scatterCount > 0
    ? Math.max(1, uploadedPoints / scatterCount)
    : 1;
  // Each sampled splat deposits ONE normalised unit spread over its
  // footprint, so a column holding N× the average sample count reaches
  // N× the average optical depth. Scaling by columns/samples makes that
  // average independent of point count AND of shadow resolution — the
  // whole reason a single Shadow Density slider can serve every cloud.
  const scatterUnit = scatterCount > 0
    ? (SPLAT_SHADOW_UNIT_GAIN * shadowDim * shadowDim) / scatterCount
    : 0;
  const mediumColor = hexToRgb01(c.volumetricColor as string | undefined, '#cfe0ff');
  const spotAngle = clamp(finite(c.volumetricSpotAngle, 38), 5, 180);
  put4(43, frame.lu[0], frame.lu[1], frame.lu[2], frame.extent);
  put4(44, frame.lv[0], frame.lv[1], frame.lv[2], frame.depth);
  put4(45, frame.lw[0], frame.lw[1], frame.lw[2],
    volOn ? clamp(finite(c.volumetricShadowDensity, 1.6), 0, 6) : 0);
  put4(46, shadowDim, shadowDim, shadowDim, frame.cellZ);
  put4(47, mediumColor[0], mediumColor[1], mediumColor[2],
    volOn ? clamp(finite(c.volumetricDensity, 1.2), 0, 3) : 0);
  const lightDistance = clamp(finite(c.volumetricLightDistance, 6.5), 1, 20);
  put4(48,
    volOrigin[0] + keyDir[0] * lightDistance,
    volOrigin[1] + keyDir[1] * lightDistance,
    volOrigin[2] + keyDir[2] * lightDistance,
    splatSpotCos(spotAngle));
  put4(49,
    splatSpotBlend(spotAngle, clamp(finite(c.volumetricSpotSoftness, 0.4), 0.01, 1)),
    volOn ? 1 : 0,
    budget.marchSteps,
    radiusUnit);
  put4(50, volOrigin[0], volOrigin[1], volOrigin[2], scatterUnit);
  put4(51, scatterCount, scatterStride,
    clamp(finite(c.volumetricShadowStrength, 0.5), 0, 1),
    Math.max(0, finite(c.volumetricStrength, 1.4)));
  put4(52, clamp(finite(c.volumetricAnisotropy, 0.6), -0.95, 0.95), radiusUnit, splatSolidPoints(c) ? 1 : 0, 0);
  const invVp = invertMat4(vp);
  if (invVp) data.set(invVp, 53 * 4);
  const eye = splatCameraEye(c, time);
  put4(57, eye[0], eye[1], eye[2], 0);

  // ── Material (58-60) ──
  const specTint = hexToRgb01(c.specularTint as string | undefined, '#ffffff');
  const rimTintCol = hexToRgb01(c.rimTint as string | undefined, '#ffffff');
  put4(58, specTint[0], specTint[1], specTint[2],
    clamp(finite(c.specularShininess, 24), 1, 128));
  put4(59, rimTintCol[0], rimTintCol[1], rimTintCol[2],
    clamp(finite(c.fresnelPower, 3), 0.5, 8));
  put4(60,
    clamp(finite(c.metallic, 0), 0, 1),
    Math.max(0, finite(c.emissiveStrength, 0)),
    Math.max(0, finite(c.bloom, 0)),
    clamp(finite(c.bloomThreshold, 0.5), 0, 1));

  // ── Creative-effect shaping (61-62) ──
  const constBlendIdx = Math.max(0, idx(SPLAT_EFFECT_BLENDS, c.constellationBlend ?? 'add'));
  const constWaveAxisIdx = c.constellationWaveAxis === 'x' ? 0 : c.constellationWaveAxis === 'z' ? 2 : 1;
  put4(61,
    Math.max(0, finite(c.datamoshSpeed, 1)),
    Math.max(0, finite(c.constellationSpeed, 1)),
    constBlendIdx,
    c.constellationWave === true ? 1 : 0);
  put4(62,
    constWaveAxisIdx,
    Math.max(0.01, finite(c.constellationWaveFrequency, 1.5)),
    finite(c.constellationWaveSpeed, 1),
    clamp(finite(c.bloomRadius, 2), 1, 4));

  const sourceId = String(options.sourceId || 'splat-native-source');
  const safe = sourceId.replace(/[^a-zA-Z0-9:_-]+/g, '_');
  const uniformId = `splat:${safe}:uniform`;
  const pointBytes = Math.max(32, options.pointCount * SPLAT_POINT_VEC4S * 16);
  const pointsBuffer: Record<string, unknown> = {
    id: options.pointsBufferId,
    kind: 'storage',
    byte_length: pointBytes,
    persistent: true,
  };
  if (options.pointsB64) {
    pointsBuffer.initial_b64 = options.pointsB64;
    pointsBuffer.clear = true; // force recreate so byte_length changes apply
  }

  /* ── Light-space opacity volume ────────────────────────────────
   * OFF by default and completely absent from the graph when off: no
   * compute passes, no god-ray pass, and the storage binding collapses
   * to a 16-byte stub. `fs_point` statically references the buffer, so
   * SOMETHING has to be bound for the pipeline layout — but a project
   * that does not use the shafts pays one extra bind entry and nothing
   * else. The buffer ids carry the edge so changing Shadow Volume
   * reallocates instead of reinterpreting stale cells. */
  const shadowCells = shadowDim * shadowDim * shadowDim;
  const shadowAccId = `splat:${safe}:s${shadowDim}:acc`;
  const shadowDepthId = `splat:${safe}:s${shadowDim}:depth`;
  const shadowStubId = `splat:${safe}:shadow-stub`;
  const buffers: Array<Record<string, unknown>> = [
    { id: uniformId, kind: 'uniform', byte_length: SPLAT_UNIFORM_BYTES, initial_f32: data },
    pointsBuffer,
  ];
  const passes: Array<Record<string, unknown>> = [];
  if (volOn) {
    buffers.push(
      { id: shadowAccId, kind: 'storage', byte_length: shadowCells * 4, persistent: true },
      { id: shadowDepthId, kind: 'storage', byte_length: shadowCells * 4, persistent: true },
    );
    const shadowBindings = [
      { binding: 0, resource: uniformId, kind: 'uniform' },
      { binding: 1, resource: options.pointsBufferId, kind: 'read-only-storage' },
      { binding: 2, resource: shadowAccId, kind: 'storage' },
      { binding: 3, resource: shadowDepthId, kind: 'storage' },
    ];
    passes.push({
      name: 'splat-shadow-clear',
      shader_id: SPLAT_SHADOW_SHADER_ID,
      entry: 'cs_shadow_clear',
      dispatch: [Math.max(1, Math.ceil(shadowCells / 64)), 1, 1],
      bindings: shadowBindings,
    }, {
      name: 'splat-shadow-scatter',
      shader_id: SPLAT_SHADOW_SHADER_ID,
      entry: 'cs_shadow_scatter',
      dispatch: [Math.max(1, Math.ceil(scatterCount / 64)), 1, 1],
      bindings: shadowBindings,
    }, {
      name: 'splat-shadow-prefix',
      shader_id: SPLAT_SHADOW_SHADER_ID,
      entry: 'cs_shadow_prefix',
      dispatch: [Math.max(1, Math.ceil((shadowDim * shadowDim) / 64)), 1, 1],
      bindings: shadowBindings,
    });
  } else {
    buffers.push({ id: shadowStubId, kind: 'storage', byte_length: 16, persistent: true });
  }
  const lightDepthBinding = {
    binding: 4,
    resource: volOn ? shadowDepthId : shadowStubId,
    kind: 'read-only-storage',
  };
  const frameSeq = Math.max(0, Math.round(options.frameIndex ?? 0));
  const godRayPass = volOn ? [{
    // God rays LAST, premultiplied over the points: a shaft crossing in
    // front of the cloud is the shot, and there is no depth buffer to
    // resolve against (points deliberately never write depth).
    name: 'splat-godrays',
    shader_id: SPLAT_NATIVE_SHADER_ID,
    vertex_entry: 'vs_god',
    fragment_entry: 'fs_god',
    target: 'source_frame',
    source_id: sourceId,
    seq: frameSeq,
    clear: false,
    include_snapshot: !!options.includeSnapshot,
    depth: false,
    depth_write: false,
    blend: 'alpha',
    primitive: 'triangle-list',
    vertex_count: 3,
    instance_count: 1,
    bindings: [
      { binding: 0, resource: uniformId, kind: 'uniform' },
      { binding: 1, resource: options.pointsBufferId, kind: 'read-only-storage' },
      { binding: 4, resource: shadowDepthId, kind: 'read-only-storage' },
    ],
  }] : [];

  return {
    state: null as null,
    config: {
      buffers,
      passes,
      readbacks: [],
      render_passes: [{
        // Backdrop first: background color + scene atmosphere haze so fog
        // fills the layer, not just the points.
        name: 'splat-bg',
        shader_id: SPLAT_NATIVE_SHADER_ID,
        vertex_entry: 'vs_bg',
        fragment_entry: 'fs_bg',
        target: 'source_frame',
        source_id: sourceId,
        seq: Math.max(0, Math.round(options.frameIndex ?? 0)),
        clear: true,
        clear_color: [0, 0, 0, 0],
        blend: 'alpha',
        primitive: 'triangle-list',
        vertex_count: 3,
        instance_count: 1,
        bindings: [
          { binding: 0, resource: uniformId, kind: 'uniform' },
          { binding: 1, resource: options.pointsBufferId, kind: 'read-only-storage' },
        ],
      }, {
        name: 'splat-render',
        shader_id: SPLAT_NATIVE_SHADER_ID,
        vertex_entry: 'vs_point',
        fragment_entry: 'fs_point',
        target: 'source_frame',
        source_id: sourceId,
        seq: frameSeq,
        clear: false,
        // The snapshot belongs to the LAST pass into this frame — with the
        // shafts on that is the god-ray pass, not this one.
        include_snapshot: !!options.includeSnapshot && !volOn,
        // Mirrors the WebGL material: content.depthTest toggles the test,
        // depth writes stay off (transparent points, depthWrite: false).
        // Solid points (splatSolidPoints) test AND write depth: that is what
        // stops the back of a scan showing through the front.
        depth: solid || c.depthTest === true,
        depth_write: solid,
        depth_compare: 'less-equal',
        blend: 'alpha',
        primitive: 'triangle-list',
        vertex_count: 6,
        instance_count: Math.max(1, options.pointCount),
        bindings: [
          { binding: 0, resource: uniformId, kind: 'uniform' },
          { binding: 1, resource: options.pointsBufferId, kind: 'read-only-storage' },
          // fs_point statically samples the projection texture, so the
          // binding must exist even with no texture loaded (the core assigns
          // an empty slot; texEnabled=0 keeps it a no-op).
          { binding: 2, kind: 'source-frame-texture', source_id: options.textureSourceId || `${sourceId}:splat-texture` },
          { binding: 3, kind: 'source-frame-sampler' },
          lightDepthBinding,
        ],
      }, ...godRayPass],
    },
    sourceId,
    passCount: 2 + passes.length + godRayPass.length,
  };
}

export function buildSplatNativePrecompileCommands() {
  return [{
    type: 'precompile_shader' as const,
    shader_id: SPLAT_NATIVE_SHADER_ID,
    stage: 'render' as const,
    entry: 'fs_point',
    source: SPLAT_NATIVE_WGSL,
  }, {
    type: 'precompile_shader' as const,
    shader_id: SPLAT_SHADOW_SHADER_ID,
    stage: 'compute' as const,
    entry: 'cs_shadow_scatter',
    source: SPLAT_SHADOW_WGSL,
  }];
}

const SPLAT_SHARED_WGSL = /* wgsl */`
struct SplatParams {
  vp0: vec4<f32>, vp1: vec4<f32>, vp2: vec4<f32>, vp3: vec4<f32>,
  screen: vec4<f32>,   // 4:  width, height, time, pointCount
  render0: vec4<f32>,  // 5:  pointSize, sizeAttenuation, renderMode, opacity
  anim0: vec4<f32>,    // 6:  animType, progress, phase, intensity
  anim1: vec4<f32>,    // 7:  explodeForce, explodeTurb, implodeForce, implodeSpin
  anim2: vec4<f32>,    // 8:  voxelGrid, peelAxis, peelDir, peelWidth
  anim3: vec4<f32>,    // 9:  peelCurl, sliceWidth, sliceSoftness, sliceTravel
  anim4: vec4<f32>,    // 10: waveAxis, waveFreqA, waveAmpA, scatterDist
  anim5: vec4<f32>,    // 11: scatterRand, spiralRadius, spiralTurns, spiralLift
  anim6: vec4<f32>,    // 12: swarmCoh, swarmSep, swarmAlign, gravStrength
  anim7: vec4<f32>,    // 13: gravSpread, gravFloor, turnTilt, tumbleSpread
  anim8: vec4<f32>,    // 14: breatheAmt, driftAmt, vortexTwist, morphRound
  phys: vec4<f32>,     // 15: gravity, turbulence, dispType, dispAmount
  disp0: vec4<f32>,    // 16: dispScale, dispSpeed, waveFreq, waveAmp
  disp1: vec4<f32>,    // 17: glitch, windX, windY, windZ
  xf0: vec4<f32>,      // 18: windStrength, scaleUniform, rotX, rotY
  xf1: vec4<f32>,      // 19: rotZ, posX, posY, posZ
  aud0: vec4<f32>,     // 20: audioOn, level, beat, audioScale
  aud1: vec4<f32>,     // 21: audioDisp, audioColor, beatPhase, density
  col0: vec4<f32>,     // 22: useOrig, colorMix, hueShift, colorFx
  col1: vec4<f32>,     // 23: colorA.rgb, colorFxIntensity
  col2: vec4<f32>,     // 24: colorB.rgb, holoSpeed
  col3: vec4<f32>,     // 25: holoDensity, depthBias, opacityFx, opacityFxIntensity
  col4: vec4<f32>,     // 26: depthNear.rgb, dofFocal
  col5: vec4<f32>,     // 27: depthFar.rgb, dofBlur
  op0: vec4<f32>,      // 28: fogDensity, pulseSpeed, dissolve, creativeFx
  op1: vec4<f32>,      // 29: fogColor.rgb, creativeIntensity
  li0: vec4<f32>,      // 30: lightOn, ambient, keyIntensity, specular
  li1: vec4<f32>,      // 31: keyColor.rgb, shadowStrength
  li2: vec4<f32>,      // 32: keyDir.xyz, shadowSoftness
  li3: vec4<f32>,      // 33: rimColor.rgb, rimIntensity
  li4: vec4<f32>,      // 34: rimDir.xyz, atmosOn
  at0: vec4<f32>,      // 35: atmosDensity, atmosScale, atmosTurb, atmosSpeed
  at1: vec4<f32>,      // 36: atmosColor.rgb, bgOpacity
  bg0: vec4<f32>,      // 37: bgColor.rgb, mouseMode
  mo0: vec4<f32>,      // 38: mouseX, mouseY, mouseZ, mouseRadius
  mo1: vec4<f32>,      // 39: mouseInfluence, sliceOn, sliceAxis, slicePos
  mi0: vec4<f32>,      // 40: sliceThickness, texEnabled, texProjection, texBlend
  pad: vec4<f32>,      // 41: texScale, texOffsetX, texOffsetY, colorFxSpeed
  phys2: vec4<f32>,    // 42: physicsOn, friction, bounciness, 0
  // ── Volumetric light shafts (light-space opacity volume + god rays).
  //    Ported from the riders' shadowvol module: the splats scatter
  //    into a light-space grid with an analytic chord weight, a prefix
  //    sum turns occupancy into optical depth, and one trilinear lookup
  //    then answers "how much key light reaches here?" for BOTH the haze
  //    march and the splats themselves.
  sh0: vec4<f32>,      // 43: lightU.xyz, extent
  sh1: vec4<f32>,      // 44: lightV.xyz, depth
  sh2: vec4<f32>,      // 45: lightW.xyz, shadowDensity (lookup gain)
  sh3: vec4<f32>,      // 46: dimX, dimY, dimZ, cellZ
  sh4: vec4<f32>,      // 47: mediumColor.rgb, mediumDensity
  sh5: vec4<f32>,      // 48: lightPos.xyz (spot apex), spotCos
  sh6: vec4<f32>,      // 49: spotBlend, volumetricOn, marchSteps, radiusUnit
  sh7: vec4<f32>,      // 50: volumeOrigin.xyz, scatterExtinction
  sh8: vec4<f32>,      // 51: scatterCount, scatterStride, splatShadow, rayStrength
  sh9: vec4<f32>,      // 52: anisotropy, refRadius, solidPoints, 0
  iv0: vec4<f32>,      // 53: invViewProj col0
  iv1: vec4<f32>,      // 54: invViewProj col1
  iv2: vec4<f32>,      // 55: invViewProj col2
  iv3: vec4<f32>,      // 56: invViewProj col3
  eye: vec4<f32>,      // 57: cameraEye.xyz, 0
  mat0: vec4<f32>,     // 58: specTint.rgb, shininess
  mat1: vec4<f32>,     // 59: rimTint.rgb, fresnelPower
  mat2: vec4<f32>,     // 60: metallic, emissive, glowStrength, glowThreshold
  cfx0: vec4<f32>,     // 61: datamoshSpeed, constSpeed, constBlend, constWaveOn
  cfx1: vec4<f32>,     // 62: constWaveAxis, constWaveFreq, constWaveSpeed, glowRadius
}
@group(0) @binding(0) var<uniform> sp: SplatParams;
@group(0) @binding(1) var<storage, read> points: array<vec4<f32>>;

fn sp_hash(n: f32) -> f32 { return fract(sin(n * 12.9898 + 78.233) * 43758.5453); }
fn sp_hash2(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453); }
fn sp_noise2(p: vec2<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = sp_hash2(i);
  let b = sp_hash2(i + vec2<f32>(1.0, 0.0));
  let c = sp_hash2(i + vec2<f32>(0.0, 1.0));
  let d = sp_hash2(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
fn sp_noise3(p: vec3<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let n000 = sp_hash2(i.xy + i.z * 57.0);
  let n100 = sp_hash2(i.xy + vec2<f32>(1.0, 0.0) + i.z * 57.0);
  let n010 = sp_hash2(i.xy + vec2<f32>(0.0, 1.0) + i.z * 57.0);
  let n110 = sp_hash2(i.xy + vec2<f32>(1.0, 1.0) + i.z * 57.0);
  let n001 = sp_hash2(i.xy + (i.z + 1.0) * 57.0);
  let n101 = sp_hash2(i.xy + vec2<f32>(1.0, 0.0) + (i.z + 1.0) * 57.0);
  let n011 = sp_hash2(i.xy + vec2<f32>(0.0, 1.0) + (i.z + 1.0) * 57.0);
  let n111 = sp_hash2(i.xy + vec2<f32>(1.0, 1.0) + (i.z + 1.0) * 57.0);
  let nx00 = mix(n000, n100, u.x); let nx10 = mix(n010, n110, u.x);
  let nx01 = mix(n001, n101, u.x); let nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z) * 2.0 - 1.0;
}
// Time-driven variants for the call sites that feed the clock (or the
// animation phase, which is time * speed) into the hash. sin() of a huge
// argument keeps no fraction in f32 and differs per GPU, so after hours of
// uptime noise, glitches and dither freeze or pattern. Below the bound the
// old sin hash is kept bit-for-bit (the look is unchanged); above it an
// integer PCG hash takes over. 2D bound 2^20 (t = 10 s peaks ~115k); noise3
// folds z into a 57x offset, so its static offsets alone reach ~1e7 and its
// bound is 2^25. Static callers keep sp_hash/sp_hash2/sp_noise2/sp_noise3.
fn sp_pcg(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
fn sp_pcg01(a: u32, b: u32) -> f32 { return f32(sp_pcg(a ^ sp_pcg(b)) >> 8u) * (1.0 / 16777216.0); }
fn sp_hash2_t(p: vec2<f32>, bound: f32) -> f32 {
  let a = dot(p, vec2<f32>(127.1, 311.7));
  return select(sp_pcg01(bitcast<u32>(p.x), bitcast<u32>(p.y)), fract(sin(a) * 43758.5453), abs(a) < bound);
}
fn sp_noise2_t(p: vec2<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = sp_hash2_t(i, 1048576.0);
  let b = sp_hash2_t(i + vec2<f32>(1.0, 0.0), 1048576.0);
  let c = sp_hash2_t(i + vec2<f32>(0.0, 1.0), 1048576.0);
  let d = sp_hash2_t(i + vec2<f32>(1.0, 1.0), 1048576.0);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
fn sp_noise3_t(p: vec3<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let lim = 33554432.0;
  let n000 = sp_hash2_t(i.xy + i.z * 57.0, lim);
  let n100 = sp_hash2_t(i.xy + vec2<f32>(1.0, 0.0) + i.z * 57.0, lim);
  let n010 = sp_hash2_t(i.xy + vec2<f32>(0.0, 1.0) + i.z * 57.0, lim);
  let n110 = sp_hash2_t(i.xy + vec2<f32>(1.0, 1.0) + i.z * 57.0, lim);
  let n001 = sp_hash2_t(i.xy + (i.z + 1.0) * 57.0, lim);
  let n101 = sp_hash2_t(i.xy + vec2<f32>(1.0, 0.0) + (i.z + 1.0) * 57.0, lim);
  let n011 = sp_hash2_t(i.xy + vec2<f32>(0.0, 1.0) + (i.z + 1.0) * 57.0, lim);
  let n111 = sp_hash2_t(i.xy + vec2<f32>(1.0, 1.0) + (i.z + 1.0) * 57.0, lim);
  let nx00 = mix(n000, n100, u.x); let nx10 = mix(n010, n110, u.x);
  let nx01 = mix(n001, n101, u.x); let nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z) * 2.0 - 1.0;
}
// Glitch displacement: fract(sin(arg) * 43758.5453), where the vertex index
// dominates arg (already huge at t = 0), so the bound is on tpart, the
// clock's share of arg. Keyed on the vertex, the clock bits and a salt.
fn sp_glitch_hash(arg: f32, tpart: f32, vidx: f32, salt: u32) -> f32 {
  return select(sp_pcg01(sp_pcg(u32(max(vidx, 0.0))) + salt, bitcast<u32>(tpart)), fract(sin(arg) * 43758.5453), abs(tpart) < 32768.0);
}
fn sp_hsv2rgb(c: vec3<f32>) -> vec3<f32> {
  let k = vec4<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  let p = abs(fract(c.xxx + k.xyz) * 6.0 - k.www);
  return c.z * mix(vec3<f32>(1.0), clamp(p - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0)), c.y);
}
fn sp_rgb2hsv(c: vec3<f32>) -> vec3<f32> {
  let k = vec4<f32>(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  let p = mix(vec4<f32>(c.bg, k.wz), vec4<f32>(c.gb, k.xy), step(c.b, c.g));
  let q = mix(vec4<f32>(p.xyw, c.r), vec4<f32>(c.r, p.yzx), step(p.x, c.r));
  let d = q.x - min(q.w, q.y);
  let e = 1.0e-10;
  return vec3<f32>(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
fn sp_axis(sel: f32) -> vec3<f32> {
  if (sel < 0.5) { return vec3<f32>(1.0, 0.0, 0.0); }
  if (sel > 1.5) { return vec3<f32>(0.0, 0.0, 1.0); }
  return vec3<f32>(0.0, 1.0, 0.0);
}

fn apply_animation(pos_in: vec3<f32>, orig: vec3<f32>, vidx: f32, t: f32, kill: ptr<function, f32>) -> vec3<f32> {
  var pos = pos_in;
  let anim = i32(sp.anim0.x + 0.5);
  let progress = clamp(sp.anim0.y, 0.0, 1.0);
  let phase = sp.anim0.z;
  let inten = sp.anim0.w;
  let at = progress * inten;
  let radial = normalize(orig + vec3<f32>(1e-4));

  if (anim == 1) { // explode
    let breakup = vec3<f32>(
      sp_noise3_t(orig * 2.7 + vec3<f32>(19.0, 0.0, phase * 0.12)),
      sp_noise3_t(orig * 2.7 + vec3<f32>(0.0, 43.0, phase * 0.15)),
      sp_noise3_t(orig * 2.7 + vec3<f32>(phase * 0.1, 0.0, 71.0)));
    return pos + (radial + breakup * sp.anim1.y) * at * sp.anim1.x;
  }
  if (anim == 2) { // implode
    let collapse = clamp(at * sp.anim1.z, 0.0, 0.995);
    let collapsed = pos * (1.0 - collapse);
    let angle = at * sp.anim1.w * (1.0 + length(orig.xz));
    let c = cos(angle); let s = sin(angle);
    return vec3<f32>(c * collapsed.x + s * collapsed.z, collapsed.y, -s * collapsed.x + c * collapsed.z);
  }
  if (anim == 3) { // slice bands
    let axis = sp_axis(sp.anim2.y);
    let axisPos = dot(orig, axis);
    let travel = phase * sp.anim3.w;
    let bandCoord = axisPos * max(sp.anim3.y, 0.05) - travel;
    let slab = floor(bandCoord);
    let edge = abs(fract(bandCoord) - 0.5) * 2.0;
    let bandMask = 1.0 - smoothstep(sp.anim3.z, 1.0, edge);
    var direction = 1.0;
    if ((abs(slab) % 2.0) < 1.0) { direction = -1.0; }
    var up = vec3<f32>(0.0, 1.0, 0.0);
    if (abs(axis.y) > 0.9) { up = vec3<f32>(1.0, 0.0, 0.0); }
    let tangent = normalize(cross(axis, up));
    return pos + tangent * direction * bandMask * at * 0.65;
  }
  if (anim == 4) { // voxel snap
    let grid = max(sp.anim2.x, 2.0);
    return mix(orig, floor(orig * grid + 0.5) / grid, at);
  }
  if (anim == 5) { // peel curl
    let axis = sp_axis(sp.anim2.y);
    let axisPos = dot(orig, axis) * sp.anim2.z;
    let front = mix(-2.5, 2.5, progress);
    let behind = front - axisPos;
    let w = max(sp.anim2.w, 0.01);
    let peelMask = smoothstep(0.0, w, behind) * (1.0 - smoothstep(w, w * 2.0, behind));
    var up = vec3<f32>(0.0, 0.0, 1.0);
    if (abs(axis.z) > 0.9) { up = vec3<f32>(0.0, 1.0, 0.0); }
    let tangent = normalize(cross(axis, up));
    let curl = peelMask * sp.anim3.x * inten;
    return pos + tangent * sin(curl) * w + axis * (1.0 - cos(curl)) * w;
  }
  if (anim == 6) { // gravity fall
    let delay = sp_hash(vidx * 12.9898) * 0.35;
    let fall = max(0.0, progress - delay) * inten;
    let spread = vec2<f32>(
      sp_noise3_t(orig * 2.0 + vec3<f32>(13.0, phase * 0.08, 0.0)),
      sp_noise3_t(orig * 2.0 + vec3<f32>(0.0, phase * 0.08, 37.0))) * sp.anim7.x;
    var fallen = pos + vec3<f32>(spread.x, -sp.anim6.w * fall * fall, spread.y) * at;
    fallen.y = max(fallen.y, sp.anim7.y);
    return fallen;
  }
  if (anim == 7) { // swarm
    let gp = floor(sp_noise3(orig * 0.5) * 4.0) * 1.57;
    let center = vec3<f32>(sin(t * 0.7 + gp) * 0.8, cos(t * 0.5 + gp * 0.7) * 0.5, sin(t * 0.6 + gp * 1.3) * 0.8);
    let sep = vec3<f32>(
      sp_noise3_t(orig * 3.0 + t * 1.5),
      sp_noise3_t(orig * 3.0 + t * 1.5 + 50.0),
      sp_noise3_t(orig * 3.0 + t * 1.5 + 100.0)) * 0.4;
    let flow = vec3<f32>(
      sp_noise3_t(orig * 0.8 + t * 0.8 + 200.0),
      sp_noise3_t(orig * 0.8 + t * 0.6 + 300.0) * 0.5,
      sp_noise3_t(orig * 0.8 + t * 0.8 + 400.0)) * 0.6;
    let offset = ((center - orig) * sp.anim6.x + sep * sp.anim6.y + flow * sp.anim6.z) * at * max(sp.phys.y, 0.1);
    return pos + offset;
  }
  if (anim == 8) { // morph to sphere
    let radius = mix(length(orig), max(length(orig), 0.75), sp.anim8.w);
    let sph = normalize(orig + vec3<f32>(1e-4)) * radius;
    let angle = (at * 1.5 + vidx * 0.0001) * 0.3;
    let ca = cos(angle); let sa = sin(angle);
    let rotated = vec3<f32>(
      sph.x * ca - sph.z * sa,
      sph.y + sin(t * 0.5 + length(orig.xz) * 3.0) * 0.1 * at,
      sph.x * sa + sph.z * ca);
    return mix(pos, rotated, at);
  }
  if (anim == 9) { // turntable
    let tilt = sp.anim7.z;
    let tilted = vec3<f32>(pos.x, cos(tilt) * pos.y - sin(tilt) * pos.z, sin(tilt) * pos.y + cos(tilt) * pos.z);
    let angle = phase * inten;
    let c = cos(angle); let s = sin(angle);
    return vec3<f32>(c * tilted.x + s * tilted.z, tilted.y, -s * tilted.x + c * tilted.z);
  }
  if (anim == 10) { // wave field
    let axis = sp_axis(sp.anim4.x);
    var up = vec3<f32>(0.0, 1.0, 0.0);
    if (abs(axis.y) > 0.9) { up = vec3<f32>(1.0, 0.0, 0.0); }
    let travelAxis = normalize(cross(axis, up));
    let ph = dot(orig, travelAxis) * sp.anim4.y - phase * 2.0;
    return pos + axis * sin(ph) * sp.anim4.z * inten;
  }
  if (anim == 11) { // scatter
    let sr = sp.anim5.x;
    let scatter = vec3<f32>(
      sp_noise3(orig * sr + vec3<f32>(11.0, 0.0, 0.0)),
      sp_noise3(orig * sr + vec3<f32>(0.0, 29.0, 0.0)),
      sp_noise3(orig * sr + vec3<f32>(0.0, 0.0, 47.0)));
    return pos + normalize(scatter + vec3<f32>(1e-4)) * at * sp.anim4.w;
  }
  if (anim == 12) { // spiral
    let baseAngle = atan2(pos.z, pos.x);
    let radius = length(pos.xz) + at * sp.anim5.y;
    let angle = baseAngle + phase * sp.anim5.z + pos.y * sp.anim5.z * 0.35;
    return vec3<f32>(cos(angle) * radius, pos.y + at * sp.anim5.w, sin(angle) * radius);
  }
  if (anim == 13) { // tumble
    let spread = sp.anim7.w;
    let ax = phase * 0.37 * inten * spread;
    let ay = phase * 0.61 * inten * spread;
    let az = phase * 0.23 * inten * spread;
    let cx = cos(ax); let sx = sin(ax);
    let cy = cos(ay); let sy = sin(ay);
    let cz = cos(az); let sz = sin(az);
    let rx = vec3<f32>(pos.x, cx * pos.y - sx * pos.z, sx * pos.y + cx * pos.z);
    let ry = vec3<f32>(cy * rx.x + sy * rx.z, rx.y, -sy * rx.x + cy * rx.z);
    return vec3<f32>(cz * ry.x - sz * ry.y, sz * ry.x + cz * ry.y, ry.z);
  }
  if (anim == 14) { // breathe
    let pulse = sin(phase) * sp.anim8.x * inten;
    return pos * (1.0 + pulse);
  }
  if (anim == 15) { // drift
    let sPos = orig * 0.7;
    let drift = vec3<f32>(
      sp_noise3_t(sPos + vec3<f32>(phase * 0.10, 17.0, 0.0)),
      sp_noise3_t(sPos + vec3<f32>(0.0, phase * 0.08, 41.0)),
      sp_noise3_t(sPos + vec3<f32>(73.0, 0.0, phase * 0.09)));
    return pos + drift * sp.anim8.y * inten;
  }
  if (anim == 16) { // vortex
    let angle = phase * 0.3 + orig.y * sp.anim8.z * inten;
    let c = cos(angle); let s = sin(angle);
    return vec3<f32>(c * pos.x + s * pos.z, pos.y, -s * pos.x + c * pos.z);
  }
  let _unused = kill;
  return pos;
}

fn apply_displacement(pos_in: vec3<f32>, vidx: f32, t: f32) -> vec3<f32> {
  var pos = pos_in;
  let dtp = i32(sp.phys.z + 0.5);
  if (dtp == 0) { return pos; }
  let amount = sp.phys.w;
  let dScale = sp.disp0.x;
  let dSpeed = sp.disp0.y;
  let mousePos = sp.mo0.xyz;
  if (dtp == 1) { // noise
    let nt = t * dSpeed;
    return pos + vec3<f32>(
      sp_noise3_t(pos * dScale + vec3<f32>(100.0, 0.0, 0.0) + nt),
      sp_noise3_t(pos * dScale + vec3<f32>(0.0, 100.0, 0.0) + nt),
      sp_noise3_t(pos * dScale + vec3<f32>(0.0, 0.0, 100.0) + nt)) * amount;
  }
  if (dtp == 2) { // audio reactive
    if (sp.aud0.x < 0.5) { return pos; }
    let dir = normalize(pos + vec3<f32>(1e-4));
    let envelope = sp.aud0.y + sp.aud0.z * 0.65;
    let spatial = 0.65 + 0.35 * sin(length(pos) * max(dScale, 0.1) * 3.0 - t * dSpeed * 4.0);
    return pos + dir * envelope * sp.aud1.x * amount * spatial;
  }
  if (dtp == 3) { // wave
    var w = sin(pos.x * dScale + t * dSpeed * 2.0);
    w = w + sin(pos.z * dScale + t * dSpeed * 1.5);
    return pos + vec3<f32>(0.0, w * amount, 0.0);
  }
  if (dtp == 4) { // glitch
    let g = step(0.99 - sp.disp1.x * 0.1, sp_glitch_hash(t * 100.0 + vidx, t * 100.0, vidx, 0u));
    let offset = vec3<f32>(
      sp_glitch_hash(vidx * 12.9898 + t, t, vidx, 1u) - 0.5,
      sp_glitch_hash(vidx * 78.233 + t, t, vidx, 2u) - 0.5,
      sp_glitch_hash(vidx * 45.164 + t, t, vidx, 3u) - 0.5);
    return pos + offset * g * amount;
  }
  if (dtp == 5) { // wind
    let wind = sp.disp1.yzw;
    let w = sp_noise3_t(pos * dScale + wind * t * dSpeed);
    return pos + wind * w * amount * max(sp.xf0.x, 0.0);
  }
  if (dtp == 6) { // magnetic — attract toward mouse (or origin)
    var attract_to = vec3<f32>(0.0);
    if (sp.mo1.x > 0.0) { attract_to = mousePos; }
    let delta = attract_to - pos;
    let dist = max(length(delta), 0.05);
    let field = 1.0 / (1.0 + dist * dist * max(dScale, 0.1));
    return pos + normalize(delta) * field * amount;
  }
  if (dtp == 7) { // ripple around mouse
    let dist = length(pos - mousePos);
    var ripple = sin(dist * dScale * 5.0 - t * dSpeed * 5.0);
    ripple = ripple * exp(-dist * max(dScale, 0.1) * 0.5);
    return pos + normalize(pos - mousePos + vec3<f32>(1e-4)) * ripple * amount;
  }
  if (dtp == 8) { // curl flow
    let p = pos * dScale;
    let ph = t * dSpeed;
    var flow = vec3<f32>(
      sp_noise3_t(p + vec3<f32>(ph, 31.7, 12.1)),
      sp_noise3_t(p + vec3<f32>(47.3, ph * 0.83, 5.9)),
      sp_noise3_t(p + vec3<f32>(8.2, 19.4, ph * 1.13)));
    flow = normalize(flow + vec3<f32>(1e-4));
    return pos + flow * amount;
  }
  if (dtp == 9) { // twist
    let angle = (pos.y * dScale + t * dSpeed) * amount;
    let c = cos(angle); let s = sin(angle);
    return vec3<f32>(c * pos.x + s * pos.z, pos.y, -s * pos.x + c * pos.z);
  }
  if (dtp == 10) { // radial pulse
    let radius = length(pos);
    let pulse = sin(radius * dScale * 4.0 - t * dSpeed * 5.0);
    return pos + normalize(pos + vec3<f32>(1e-4)) * pulse * amount;
  }
  if (dtp == 11) { // scanline
    let plane = sin((pos.y + t * dSpeed) * dScale * 4.0);
    let gate = smoothstep(0.65, 1.0, plane);
    let offset = vec3<f32>(
      sp_noise3_t(pos * dScale + t * dSpeed),
      0.0,
      sp_noise3_t(pos * dScale + t * dSpeed + 50.0));
    return pos + offset * gate * amount;
  }
  return pos;
}

fn apply_mouse(pos_in: vec3<f32>) -> vec3<f32> {
  var pos = pos_in;
  let influence0 = sp.mo1.x;
  if (influence0 <= 0.0) { return pos; }
  let mousePos = sp.mo0.xyz;
  let radius = sp.mo0.w;
  let mode = i32(sp.bg0.w + 0.5);
  let dist = length(pos - mousePos);
  let influence = smoothstep(radius, 0.0, dist) * influence0;
  var dir = vec3<f32>(0.0, 1.0, 0.0);
  if (dist > 0.001) { dir = normalize(pos - mousePos); }
  let strength = radius * 0.5;
  if (mode == 0) { return pos - dir * influence * strength; }
  if (mode == 1) { return pos + dir * influence * strength; }
  if (mode == 2) {
    let angle = influence * 6.28318;
    let offset = pos - mousePos;
    let swirl = vec3<f32>(
      offset.x * cos(angle) - offset.z * sin(angle),
      offset.y,
      offset.x * sin(angle) + offset.z * cos(angle));
    return mousePos + mix(offset, swirl, influence);
  }
  return pos; // reveal handled in fragment
}

/* ── shared position pipeline ──────────────────────────────────────
 * The full per-splat transform chain — import orientation, object
 * transform, animation, displacement, pointer interaction, audio scale,
 * the stateless bounce and the slice cull — extracted verbatim from
 * vs_point so the light-space opacity volume can run the IDENTICAL
 * chain on the compute side. A shadow built from un-animated points
 * would drift away from the cloud the moment any animation is on. */
struct SplatXf {
  pos: vec3<f32>,
  kill: f32,
  mouseDist: f32,
  scale: f32,
}

fn splat_world(ii: u32, t: f32) -> SplatXf {
  var xf: SplatXf;
  let p0 = points[ii * 2u];
  let p1 = points[ii * 2u + 1u];
  let vidx = f32(ii);
  var kill = 0.0;

  // No points yet (file still parsing) or index beyond the uploaded cloud.
  if (vidx >= sp.screen.w) { kill = 1.0; }
  // Point density: deterministically drop the tail of the shuffle.
  if (sp_hash(vidx * 0.61803) > sp.aud1.w) { kill = 1.0; }

  var pos = p0.xyz * sp.xf0.y;
  // Euler rotation Z*Y*X (matches the release shader)
  let cx = cos(sp.xf0.z); let sx = sin(sp.xf0.z);
  let cy = cos(sp.xf0.w); let sy = sin(sp.xf0.w);
  let cz = cos(sp.xf1.x); let sz = sin(sp.xf1.x);
  let rxv = vec3<f32>(pos.x, pos.y * cx - pos.z * sx, pos.y * sx + pos.z * cx);
  let ryv = vec3<f32>(rxv.x * cy + rxv.z * sy, rxv.y, -rxv.x * sy + rxv.z * cy);
  pos = vec3<f32>(ryv.x * cz - ryv.y * sz, ryv.x * sz + ryv.y * cz, ryv.z);
  pos = pos + sp.xf1.yzw;

  // Rotated original (reference passes objectRotation * originalPosition)
  var orig = p0.xyz;
  let orx = vec3<f32>(orig.x, orig.y * cx - orig.z * sx, orig.y * sx + orig.z * cx);
  let ory = vec3<f32>(orx.x * cy + orx.z * sy, orx.y, -orx.x * sy + orx.z * cy);
  orig = vec3<f32>(ory.x * cz - ory.y * sz, ory.x * sz + ory.y * cz, ory.z);

  pos = apply_animation(pos, orig, vidx, t, &kill);
  pos = apply_displacement(pos, vidx, t);
  let mouseDistance = length(pos - sp.mo0.xyz) / max(sp.mo0.w, 0.001);
  pos = apply_mouse(pos);

  // Audio scale
  if (sp.aud0.x > 0.5) { pos = pos * (1.0 + sp.aud0.y * sp.aud0.w); }

  // Stateless physics approximation. The WebGL design integrates velocities
  // on the CPU; here a closed-form decaying bounce runs on time: gravity sets
  // the bounce clock, bounciness is the per-bounce energy retention (pow of
  // the bounce count), friction slows the clock. Negative gravity mirrors
  // the motion toward a ceiling instead of a floor.
  if (sp.phys2.x > 0.5) {
    let g = sp.phys.x;
    let fric = clamp(sp.phys2.y, 0.0, 1.0);
    let bounce = clamp(sp.phys2.z, 0.0, 1.0);
    let ga = max(abs(g), 0.001);
    let gsign = select(1.0, -1.0, g < 0.0);
    let bound = -2.0 * gsign * max(sp.xf0.y, 0.05);
    let h0 = max((pos.y - bound) * gsign, 0.0);
    let ph = t * sqrt(ga) * 0.45 * (1.0 - fric * 0.7) + sp_hash(vidx * 0.173) * 0.3;
    let damp = pow(max(bounce, 0.02), min(floor(ph), 9.0));
    let settle = clamp(ph, 0.0, 1.0);
    let y01 = mix(1.0, abs(cos(ph * 3.14159265)) * damp, settle);
    pos.y = bound + h0 * y01 * gsign;
  }

  // Slice plane cull
  if (sp.mo1.y > 0.5) {
    let axis = sp_axis(sp.mo1.z);
    let d = dot(pos, axis);
    if (abs(d - sp.mo1.w) > sp.mi0.x * 0.5) { kill = 1.0; }
  }

  xf.pos = pos;
  xf.kill = kill;
  xf.mouseDist = mouseDistance;
  xf.scale = p1.x;
  return xf;
}
`;

/* ==============================================================
 * Render module — the shared prelude plus the splat/backdrop/god-ray
 * passes. Bindings 2/3 are the projection texture; binding 4 is the
 * prefix-summed light-space opacity volume (a 16-byte stub when the
 * volumetrics are off, so the pipeline layout never changes shape).
 * ============================================================== */
export const SPLAT_NATIVE_WGSL = /* wgsl */`${SPLAT_SHARED_WGSL}
@group(0) @binding(2) var splat_tex: texture_2d<f32>;
@group(0) @binding(3) var splat_smp: sampler;
@group(0) @binding(4) var<storage, read> lightDepth: array<f32>;

const SP_PI: f32 = 3.14159265359;

/* ── light-space visibility ────────────────────────────────────────
 * One trilinear lookup into the prefix-summed opacity volume answers
 * "how much key light reaches this world point?" for both consumers —
 * the god-ray march and the splats themselves. Trilinear, not
 * bilinear-plus-nearest: sampling the light axis at the nearest slab
 * prints the voxel grid onto everything as hard rectangular steps. */
fn sp_shadow_plane(plane: u32, dimX: u32, x0: u32, x1: u32, y0: u32, y1: u32, tx: f32, ty: f32) -> f32 {
  let v00 = lightDepth[plane + y0 * dimX + x0];
  let v10 = lightDepth[plane + y0 * dimX + x1];
  let v01 = lightDepth[plane + y1 * dimX + x0];
  let v11 = lightDepth[plane + y1 * dimX + x1];
  return mix(mix(v00, v10, tx), mix(v01, v11, tx), ty);
}

// The offset walks the sample point back toward the light before the
// lookup — the volume-shadow equivalent of a depth-map bias.
fn sp_shadow_vol(pIn: vec3<f32>, offset: f32) -> f32 {
  if (sp.sh6.y < 0.5 || sp.sh2.w <= 0.0) { return 1.0; }
  let keyDir = normalize(sp.li2.xyz);
  let p = pIn + keyDir * offset - sp.sh7.xyz;
  let extent = max(sp.sh0.w, 1.0e-4);
  let ax = dot(p, sp.sh0.xyz) / extent * 0.5 + 0.5;
  let ay = dot(p, sp.sh1.xyz) / extent * 0.5 + 0.5;
  let az = dot(p, sp.sh2.xyz) / max(sp.sh1.w, 1.0e-4) + 0.5;
  if (az < 0.0) { return 1.0; }
  // Feather the volume's own footprint. A hard in/out test prints the
  // opacity box's RECTANGLE across everything a wide beam reaches past.
  let fade = min(
    min(smoothstep(0.0, 0.07, ax), smoothstep(0.0, 0.07, 1.0 - ax)),
    min(smoothstep(0.0, 0.07, ay), smoothstep(0.0, 0.07, 1.0 - ay)));
  if (fade <= 0.001) { return 1.0; }
  let dimX = max(u32(sp.sh3.x + 0.5), 1u);
  let dimY = max(u32(sp.sh3.y + 0.5), 1u);
  let dimZ = max(u32(sp.sh3.z + 0.5), 1u);
  let dx = f32(dimX); let dy = f32(dimY); let dz = f32(dimZ);
  let fx = clamp(ax * dx - 0.5, 0.0, dx - 1.0);
  let fy = clamp(ay * dy - 0.5, 0.0, dy - 1.0);
  let fz = clamp(az * dz - 0.5, 0.0, dz - 1.0);
  let x0 = u32(floor(fx));
  let y0 = u32(floor(fy));
  let z0 = u32(floor(fz));
  let x1 = min(x0 + 1u, dimX - 1u);
  let y1 = min(y0 + 1u, dimY - 1u);
  let z1 = min(z0 + 1u, dimZ - 1u);
  let tx = fx - floor(fx);
  let ty = fy - floor(fy);
  let tz = fz - floor(fz);
  let planeSize = dimX * dimY;
  let s0 = sp_shadow_plane(z0 * planeSize, dimX, x0, x1, y0, y1, tx, ty);
  let s1 = sp_shadow_plane(z1 * planeSize, dimX, x0, x1, y0, y1, tx, ty);
  let s = max(mix(s0, s1, tz), 0.0);
  return exp(-sp.sh2.w * s * fade);
}

// Spot cone gate. The key stays DIRECTIONAL for shading (nothing about
// the existing rig changes); this is purely a spatial mask from a
// virtual apex, so Spot Angle 180 returns 1 everywhere and every
// existing project renders exactly as before.
fn sp_spot(p: vec3<f32>) -> f32 {
  if (sp.sh5.w <= -0.9995) { return 1.0; }
  let keyDir = normalize(sp.li2.xyz);
  let away = p - sp.sh5.xyz;
  let d = max(length(away), 1.0e-4);
  let cd = dot(away / d, -keyDir);
  return smoothstep(sp.sh5.w, sp.sh5.w + max(sp.sh6.x, 1.0e-3), cd);
}

// Henyey-Greenstein phase — the forward-scatter lobe that makes a beam
// blaze when you look into the light and fade when you look away.
fn sp_hg(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  let denom = 1.0 + g2 - 2.0 * g * cosTheta;
  return (1.0 - g2) / (4.0 * SP_PI * pow(max(denom, 1.0e-4), 1.5));
}

// Shaft medium profile. A flat box of haze prints the march volume as a
// grey rectangle crossing empty space — the beam has to fade toward the
// boundary to read as light on something rather than as a card. Three
// sines of dust is what turns a smooth glow into beams; eight hashed
// taps per march step is not affordable at 1080p.
fn sp_haze_profile(p: vec3<f32>) -> f32 {
  let rel = (p - sp.sh7.xyz) / max(sp.sh0.w, 1.0e-4);
  let d = 1.0 - smoothstep(0.30, 1.0, length(rel));
  if (d <= 0.0) { return 0.0; }
  let t = sp.screen.z;
  let q = p * 1.9 + vec3<f32>(0.0, t * 0.06, t * 0.03);
  let nz = sin(q.x + sin(q.z * 1.3)) * sin(q.y * 1.1 + sin(q.x * 0.7)) * sin(q.z * 0.9 + sin(q.y * 1.7));
  return max(d * (1.0 + nz * 0.55), 0.0);
}

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) corner: vec2<f32>,
  @location(1) color: vec4<f32>,
  @location(2) world: vec3<f32>,
  @location(3) misc: vec4<f32>, // vertexIndex, discard, viewW, mouseDistance
}

@vertex fn vs_point(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VsOut {
  var out: VsOut;
  let p0 = points[ii * 2u];
  let t = sp.screen.z;
  let vidx = f32(ii);
  let xf = splat_world(ii, t);
  let pos = xf.pos;
  var kill = xf.kill;
  let mouseDistance = xf.mouseDist;
  let view = sp.vp0 * pos.x + sp.vp1 * pos.y + sp.vp2 * pos.z + sp.vp3;
  var size_px = sp.render0.x * xf.scale;
  if (sp.aud0.x > 0.5) {
    size_px = size_px * (1.0 + sp.aud0.y * sp.aud0.w * 0.5) * (1.0 + sp.aud0.z * sp.aud0.w * 0.3);
  }
  if (sp.render0.y > 0.5) { size_px = size_px * clamp(6.0 / max(0.1, view.w), 0.1, 20.0); }
  size_px = clamp(size_px, 0.5, 900.0);

  var corner = vec2<f32>(-1.0, -1.0);
  switch (vi) {
    case 1u, 4u: { corner = vec2<f32>(1.0, -1.0); }
    case 2u, 3u: { corner = vec2<f32>(-1.0, 1.0); }
    case 5u: { corner = vec2<f32>(1.0, 1.0); }
    default: { corner = vec2<f32>(-1.0, -1.0); }
  }
  var clip = view;
  if (view.w <= 0.01 || kill > 0.5) {
    clip = vec4<f32>(0.0, 0.0, -10.0, 1.0); // off-screen cull
  } else {
    let px = corner * size_px / vec2<f32>(sp.screen.x, sp.screen.y) * view.w;
    clip = vec4<f32>(view.x + px.x, view.y + px.y, view.z, view.w);
  }
  out.position = clip;
  out.corner = corner;
  let packed = bitcast<u32>(p0.w);
  out.color = vec4<f32>(
    f32(packed & 0xffu) / 255.0,
    f32((packed >> 8u) & 0xffu) / 255.0,
    f32((packed >> 16u) & 0xffu) / 255.0,
    f32((packed >> 24u) & 0xffu) / 255.0);
  out.world = pos;
  out.misc = vec4<f32>(vidx, kill, view.w, mouseDistance);
  return out;
}

fn apply_color_effect(color_in: vec3<f32>, wp: vec3<f32>, t: f32) -> vec3<f32> {
  var color = color_in;
  if (abs(sp.col0.z) > 0.01) {
    var hsv = sp_rgb2hsv(color);
    hsv.x = fract(hsv.x + sp.col0.z / 360.0);
    color = sp_hsv2rgb(hsv);
  }
  let fx = i32(sp.col0.w + 0.5);
  let fi = sp.col1.w;
  if (fx == 1) { // chromatic
    var hsv = sp_rgb2hsv(color);
    hsv.x = fract(hsv.x + (wp.x + wp.y + wp.z) * 0.05 * fi + t * 0.05);
    hsv.y = min(1.0, hsv.y + 0.3 * fi);
    return mix(color, sp_hsv2rgb(hsv), fi);
  }
  if (fx == 2) { // heatmap
    let heat = clamp((wp.y + 5.0) / 10.0, 0.0, 1.0);
    var hc = mix(vec3<f32>(0.0, 0.0, 0.5), vec3<f32>(0.0, 0.5, 1.0), heat * 3.0);
    if (heat >= 0.33) { hc = mix(vec3<f32>(0.0, 0.5, 1.0), vec3<f32>(1.0, 1.0, 0.0), (heat - 0.33) * 3.0); }
    if (heat >= 0.66) { hc = mix(vec3<f32>(1.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), (heat - 0.66) * 3.0); }
    return mix(color, hc, fi);
  }
  if (fx == 3) { // pointillist
    var hsv = sp_rgb2hsv(color);
    hsv.x = fract(hsv.x + sin(t * 2.0 + sp_hash2(wp.xy) * 6.28) * 0.5 * fi);
    hsv.y = min(1.0, hsv.y + 0.2 * fi);
    hsv.z = min(1.0, hsv.z + 0.1 * fi);
    return sp_hsv2rgb(hsv);
  }
  if (fx == 4) { // hologram
    let scan = fract(wp.y * sp.col3.x * 0.1 + t * sp.col2.w);
    let flick = 0.9 + 0.1 * sin(t * 30.0 + wp.x * 10.0);
    return mix(color, vec3<f32>(0.2, 0.8, 1.0) * flick, scan * fi);
  }
  if (fx == 5) { // rainbow
    return mix(color, sp_hsv2rgb(vec3<f32>(fract((wp.y + wp.x * 0.3) * 0.1 + t * 0.1), 1.0, 1.0)), fi);
  }
  if (fx == 6) { // audio color + beat flash
    if (sp.aud0.x < 0.5) { return color; }
    var hsv = sp_rgb2hsv(color);
    hsv.x = fract(hsv.x + sp.aud0.y * sp.aud1.y);
    hsv.y = min(1.0, hsv.y + sp.aud0.y * 0.5);
    hsv.z = min(1.0, hsv.z + sp.aud0.y * 0.3 + sp.aud0.z * 0.4);
    hsv.y = max(0.0, hsv.y - sp.aud0.z * 0.3);
    return sp_hsv2rgb(hsv);
  }
  if (fx == 7) { // depth gradient (normalized cloud spans roughly z in [-2, 2])
    let depth = clamp((wp.z + 2.0) / 4.0, 0.0, 1.0);
    let bias = max(sp.col3.y, 0.001);
    let shaped = smoothstep(0.0, bias, depth) * 0.5 + smoothstep(bias, 1.0, depth) * 0.5;
    return mix(color, mix(sp.col4.xyz, sp.col5.xyz, shaped), fi);
  }
  if (fx == 8) { // neon
    var hsv = sp_rgb2hsv(color);
    let neon = sp_hsv2rgb(vec3<f32>(hsv.x, 1.0, 1.0));
    return mix(color, neon * (1.0 + 0.5 * sin(t * 3.0 + wp.x * 5.0)), fi);
  }
  if (fx == 9) { // pastel
    var hsv = sp_rgb2hsv(color);
    hsv.y = hsv.y * 0.4;
    hsv.z = 0.9 + 0.1 * hsv.z;
    return mix(color, sp_hsv2rgb(hsv), fi);
  }
  if (fx == 10) { // cyberpunk
    let m = sin(wp.x * 2.0 + t) * 0.5 + 0.5;
    return mix(color, mix(vec3<f32>(1.0, 0.0, 0.8), vec3<f32>(0.0, 1.0, 1.0), m), fi);
  }
  if (fx == 11) { // fire
    let f = sp_noise2_t(wp.xy * 3.0 + vec2<f32>(0.0, -t * 2.0));
    var fc = mix(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(1.0, 1.0, 0.0), f);
    fc = mix(fc, vec3<f32>(1.0, 0.5, 0.0), sin(f * 3.14));
    return mix(color, fc, fi);
  }
  if (fx == 12) { // ice
    let f = sp_noise2_t(wp.xy * 2.0 + t * 0.2);
    return mix(color, mix(vec3<f32>(0.7, 0.9, 1.0), vec3<f32>(0.3, 0.6, 0.9), f), fi);
  }
  return color;
}

@fragment fn fs_point(in: VsOut) -> @location(0) vec4<f32> {
  if (in.misc.y > 0.5) { discard; }
  let t = sp.screen.z;
  let coord = in.corner * 0.5;
  let dist = length(coord);
  var edge = 1.0;
  let normalZ = sqrt(max(0.0, 1.0 - min(dot(coord * 2.0, coord * 2.0), 1.0)));
  let pointNormal = normalize(vec3<f32>(coord * 2.0, normalZ));
  let mode = i32(sp.render0.z + 0.5);
  // Solid points: every surviving pixel of a sprite is opaque and writes
  // depth, so the near side of a scan hides the far side whatever the draw
  // order. Soft edges would need sorting, so they become hard; the shading
  // that the other modes carried in alpha moves into the colour.
  let solid = sp.sh9.z > 0.5 && mode != 1;
  if (mode == 0) {
    if (dist > 0.5) { discard; }
    edge = 1.0 - smoothstep(0.4, 0.5, dist);
  } else if (mode == 1) {
    let g = exp(-dist * dist * 8.0);
    if (g < 0.01) { discard; }
    edge = g;
  } else if (mode == 2) {
    if (dist > 0.5) { discard; }
    edge = 0.3 + 0.7 * max(0.0, dot(pointNormal, normalize(vec3<f32>(0.5, 0.5, 1.0))));
  } else if (mode == 3) {
    if (abs(coord.x) > 0.45 || abs(coord.y) > 0.45) { discard; }
  } else {
    if (abs(coord.x) + abs(coord.y) > 0.5) { discard; }
    edge = 1.0 - (abs(coord.x) + abs(coord.y)) * 0.5;
  }

  var solidShade = 1.0;
  if (solid) {
    if (mode == 2) { solidShade = edge; }
    edge = 1.0;
  }

  var color = in.color.rgb;
  if (sp.col0.x < 0.5) { color = mix(sp.col1.xyz, sp.col2.xyz, sp.col0.y); }
  let wp = in.world;
  // Texture projection: model-space position drives the UV per mode; the
  // native cloud is normalized to roughly [-2, 2] (same convention as the
  // depth-gradient effect). 'native' falls back to planarXY — splat points
  // carry no file UVs in the packed buffer.
  if (sp.mi0.y > 0.5) {
    let npos = clamp((wp + vec3<f32>(2.0)) / 4.0, vec3<f32>(0.0), vec3<f32>(1.0));
    let proj = i32(sp.mi0.z + 0.5);
    var uv = npos.xy;
    if (proj == 0) {
      let dir = normalize(wp + vec3<f32>(1e-5));
      uv = vec2<f32>(
        0.5 + atan2(dir.z, dir.x) / 6.2831853,
        0.5 - asin(clamp(dir.y, -1.0, 1.0)) / 3.14159265,
      );
    } else if (proj == 1) {
      let dir = normalize(vec3<f32>(wp.x, 0.0, wp.z) + vec3<f32>(1e-5, 0.0, 0.0));
      uv = vec2<f32>(0.5 + atan2(dir.z, dir.x) / 6.2831853, npos.y);
    } else if (proj == 3) {
      uv = npos.xz;
    } else if (proj == 4) {
      uv = npos.yz;
    } else if (proj == 5) {
      let ad = abs(normalize(wp + vec3<f32>(1e-5)));
      if (ad.x >= ad.y && ad.x >= ad.z) { uv = npos.zy; }
      else if (ad.y >= ad.x && ad.y >= ad.z) { uv = npos.xz; }
      else { uv = npos.xy; }
    }
    uv = (uv - vec2<f32>(0.5)) * sp.pad.x + vec2<f32>(0.5) + vec2<f32>(sp.pad.y, sp.pad.z);
    let sample_uv = clamp(vec2<f32>(uv.x, 1.0 - uv.y), vec2<f32>(0.0), vec2<f32>(1.0));
    let texc = textureSampleLevel(splat_tex, splat_smp, sample_uv, 0.0);
    color = mix(color, texc.rgb, sp.mi0.w * texc.a);
  }
  color = apply_color_effect(color, wp, t * max(sp.pad.w, 0.0));

  // Volumetric self-shadowing. The same light-space opacity volume the
  // shafts read, so a splat sitting behind a dense region of the cloud
  // is genuinely darker — arguably the bigger win over the shafts
  // themselves, because it is what gives a point cloud real depth.
  //
  // Applied to the WHOLE splat rather than folded into the key term: the
  // splat rig's default Ambient is 1.0, so a key-only occlusion is
  // invisible (measured — the cloud read identically in and out of a
  // 16-degree cone). Cloud Shadowing is therefore also the
  // floor: at 0.7 a fully occluded splat keeps 30% of itself, which
  // reads as shadow without crushing the cloud to black.
  var volShadow = 1.0;
  if (sp.sh6.y > 0.5 && sp.sh8.z > 0.0) {
    let vs = sp_shadow_vol(wp, sp.sh3.w * 0.75) * sp_spot(wp);
    volShadow = mix(1.0, vs, clamp(sp.sh8.z, 0.0, 1.0));
  }

  // Lighting
  if (sp.li0.x > 0.5) {
    let keyDir = normalize(sp.li2.xyz);
    let keyDiffuse = max(0.0, dot(pointNormal, keyDir));
    let softness = sp.li2.w;
    // Fresnel/rim: fresnelPower (mat1.w) now shapes the falloff. Softness
    // still widens it, but the material param is the primary control —
    // low = broad wash across the splat, high = a thin edge highlight.
    let fresnelP = max(0.5, sp.mat1.w);
    var rim = pow(1.0 - max(pointNormal.z, 0.0), mix(fresnelP * 1.6, fresnelP * 0.4, softness));
    rim = rim * max(0.0, dot(pointNormal, normalize(sp.li4.xyz)) * 0.5 + 0.5);
    // Specular now tracks the real camera (sp.eye) instead of a hardcoded
    // +Z view vector, so highlights move when the cloud is orbited.
    let viewDir = normalize(sp.eye.xyz - wp);
    let halfVec = normalize(keyDir + viewDir);
    // Shininess (mat0.w) sets the lobe tightness; softness still broadens it.
    let shininess = max(1.0, sp.mat0.w);
    let specular = pow(max(0.0, dot(pointNormal, halfVec)), mix(shininess, max(1.0, shininess * 0.15), softness));
    let heightShadow = smoothstep(-1.5, 1.5, wp.y);
    let shadow = mix(1.0 - sp.li1.w, 1.0, mix(heightShadow, 1.0, softness));
    var lit = color * max(sp.li0.y, 0.0);
    lit = lit + color * sp.li1.xyz * keyDiffuse * sp.li0.z * shadow;
    lit = lit + sp.li3.xyz * sp.mat1.xyz * rim * sp.li3.w;
    // Metallic biases the specular toward the point's own colour (metals
    // tint their highlight) and away from the light/tint colour.
    let specColor = mix(sp.li1.xyz * sp.mat0.xyz, color, clamp(sp.mat2.x, 0.0, 1.0));
    lit = lit + specColor * specular * sp.li0.w;
    // Emissive: unlit add-back so a point can glow regardless of the rig.
    lit = lit + color * max(0.0, sp.mat2.y);
    color = lit;
  }
  color = color * volShadow;

  // Atmosphere on points
  var atmosphereMix = 0.0;
  if (sp.li4.w > 0.5 && sp.at0.x > 0.0) {
    let fogUV = wp.xz * max(sp.at0.y, 0.01);
    let fogNoise = sp_noise2_t(
      fogUV
      + vec2<f32>(t * sp.at0.w, -t * sp.at0.w * 0.63)
      + sp_noise2(fogUV * 0.47) * sp.at0.z);
    let depthFog = smoothstep(-3.0, 5.0, -wp.z);
    atmosphereMix = clamp(sp.at0.x * (0.25 + fogNoise * 0.75) * (0.55 + depthFog * 0.45), 0.0, 0.95);
    color = mix(color, sp.at1.xyz, atmosphereMix);
  }

  var alpha = in.color.a * sp.render0.w * edge;
  alpha = alpha * (1.0 - atmosphereMix * 0.12);

  // Opacity effects
  let ofx = i32(sp.col3.z + 0.5);
  let oi = sp.col3.w;
  if (ofx == 1) { // dof
    let d = abs(wp.z - sp.col4.w * 4.0 - 2.0);
    alpha = alpha * (1.0 - smoothstep(0.0, sp.col5.w * 3.0, d) * oi);
  } else if (ofx == 2) { // fog fade
    let fog = 1.0 - exp(-length(wp) * sp.op0.x * 0.1);
    alpha = alpha * (1.0 - fog * oi);
  } else if (ofx == 3) { // pulse
    let pulse = (sin(t * sp.op0.y * 3.14159) + 1.0) * 0.5;
    alpha = alpha * (1.0 - (1.0 - pulse) * oi);
  } else if (ofx == 4) { // proximity
    alpha = alpha * mix(1.0, 1.0 - smoothstep(0.0, 5.0, length(wp)), oi);
  } else if (ofx == 5) { // dissolve
    if (sp_hash2(wp.xy + wp.z) < sp.op0.z * oi) { discard; }
  } else if (ofx == 6) { // scan reveal
    let scan = fract(t * 0.3);
    alpha = alpha * mix(1.0, smoothstep(scan - 0.2, scan, (wp.y + 5.0) / 10.0), oi);
  } else if (ofx == 7) { // audio fade
    if (sp.aud0.x > 0.5) { alpha = alpha * (0.5 + sp.aud0.y * 0.5); }
  }

  // Hologram scanline enhancement
  if (i32(sp.col0.w + 0.5) == 4) {
    let scanline = abs(sin(in.position.y * 0.5));
    alpha = alpha * (0.7 + scanline * 0.3);
    color = color + vec3<f32>(0.0, 0.1, 0.2) * scanline;
  }

  var frag = vec4<f32>(color, alpha);

  // Creative effects
  let cfx = i32(sp.op0.w + 0.5);
  let ci = sp.op1.w;
  if (cfx == 1) { // feedback
    let echo = sin(t * 5.0 + wp.x * 3.0) * 0.5 + 0.5;
    frag = vec4<f32>(mix(frag.rgb, frag.rgb * 1.5, echo * ci), frag.a * (0.8 + 0.2 * echo));
  } else if (cfx == 2) { // kaleidoscope
    let angle = atan2(wp.y, wp.x);
    let seg = 3.14159 / 6.0;
    let kaleid = abs((angle % seg) - seg * 0.5);
    var hsv = sp_rgb2hsv(frag.rgb);
    hsv.x = fract(hsv.x + kaleid * ci);
    frag = vec4<f32>(sp_hsv2rgb(hsv), frag.a);
  } else if (cfx == 3) { // constellation (per-point sparkle, not lines)
    // Rate is now driven by constellationSpeed (cfx0.y); 10.0 keeps the
    // original feel at speed = 1.
    let cs = sp.cfx0.y;
    var phase = t * 10.0 * cs + in.misc.x * 0.1;
    // Wave mode: offset each point's phase by its position along the chosen
    // axis so the sparkle sweeps across the cloud as a travelling front
    // instead of firing uniformly. Mirrors the Animation group's wave math.
    if (sp.cfx0.w > 0.5) {
      let waveAxis = sp_axis(sp.cfx1.x);
      let along = dot(wp, waveAxis);
      phase = along * sp.cfx1.y - t * sp.cfx1.z * 6.28318 + in.misc.x * 0.02;
    }
    let sparkle = sin(phase) * 0.5 + 0.5;
    let twinkle = pow(sparkle, 3.0);
    let spark = vec3<f32>(twinkle * ci);
    let blend = i32(sp.cfx0.z + 0.5);
    var rgb = frag.rgb + spark;                                   // 0: add
    if (blend == 1) { rgb = 1.0 - (1.0 - frag.rgb) * (1.0 - spark); } // screen
    if (blend == 2) { rgb = frag.rgb * (1.0 - spark); }              // multiply
    if (blend == 3) { rgb = mix(frag.rgb, spark, ci); }              // replace
    frag = vec4<f32>(rgb, mix(frag.a, frag.a * (0.5 + twinkle), ci));
  } else if (cfx == 4) { // datamosh
    // Flicker rate scales with datamoshSpeed (cfx0.x); 1.0 reproduces the
    // original hardcoded 10Hz re-roll.
    let dms = sp.cfx0.x;
    let glitch = step(0.95, sp_hash2_t(vec2<f32>(floor(t * 10.0 * dms), wp.y), 1048576.0));
    if (glitch > 0.5) { frag = vec4<f32>(frag.bgr, frag.a); }
    let shift = sp_hash2_t(vec2<f32>(t * dms, wp.x), 1048576.0) * ci * 0.1;
    frag.r = frag.r + shift;
    frag.b = frag.b - shift;
  } else if (cfx == 5) { // pixel sort
    let brightness = dot(frag.rgb, vec3<f32>(0.299, 0.587, 0.114));
    let threshold = 0.5 + sin(t + wp.x) * 0.3;
    if (brightness > threshold) { frag = vec4<f32>(frag.rgb * (1.0 + ci * 0.5), frag.a); }
  } else if (cfx == 6) { // echo layers
    var echoAlpha = 0.0;
    for (var i = 1.0; i <= 3.0; i = i + 1.0) {
      echoAlpha = echoAlpha + (sin((t - i * 0.1) * 3.0 + wp.x) * 0.5 + 0.5) / 3.0;
    }
    frag = vec4<f32>(frag.rgb, frag.a * (0.7 + 0.3 * echoAlpha * ci));
  }

  // Reveal mouse mode: fade in points near the pointer
  if (i32(sp.bg0.w + 0.5) == 3 && sp.mo1.x > 0.0) {
    let reveal = 1.0 - smoothstep(0.0, 1.0, in.misc.w);
    let inf = min(sp.mo1.x, 1.0);
    frag.a = frag.a * (reveal * inf + (1.0 - inf));
  }

  // ── Per-splat glow ("bloom") ──
  // A real full-frame bloom is available via the generic layer Effect chain;
  // this is the cheaper per-point variant, which has the advantage of
  // staying welded to bright points as they move rather than smearing in
  // screen space. Points whose luminance clears the threshold get an
  // additive halo that reaches past the sprite core out to glowRadius,
  // falling off smoothly so it reads as light rather than a bigger dot.
  let glowStrength = max(0.0, sp.mat2.z);
  if (glowStrength > 0.0) {
    let lum = dot(frag.rgb, vec3<f32>(0.299, 0.587, 0.114));
    let over = max(0.0, lum - clamp(sp.mat2.w, 0.0, 1.0));
    if (over > 0.0) {
      let gr = clamp(sp.cfx1.w, 1.0, 4.0);
      // dist is 0 at the sprite centre, 0.5 at its edge; extend the falloff
      // to gr * 0.5 so radius > 1 spills beyond the core.
      let halo = 1.0 - smoothstep(0.0, 0.5 * gr, dist);
      let add = over * glowStrength * halo;
      frag = vec4<f32>(frag.rgb + frag.rgb * add, min(1.0, frag.a + add * 0.35));
    }
  }

  if (frag.a < 0.004) { discard; }
  if (solid) {
    // Anything less than opaque (Opacity, fades, fog) becomes a fixed
    // screen-door pattern: a pixel is either drawn in full or not at all, so
    // partial opacity still needs no sorting.
    let px = floor(in.position.xy);
    let door = fract(52.9829189 * fract(dot(px, vec2<f32>(0.06711056, 0.00583715))));
    if (frag.a < mix(0.004, 0.996, door)) { discard; }
    return vec4<f32>(clamp(frag.rgb * solidShade, vec3<f32>(0.0), vec3<f32>(2.0)), 1.0);
  }
  return vec4<f32>(clamp(frag.rgb, vec3<f32>(0.0), vec3<f32>(2.0)) * frag.a, frag.a);
}

// ── Background / scene atmosphere pass ──
// Drawn before the points: the layer's backdrop color plus volumetric-
// looking animated haze so fog fills the SCENE, not just the points.
struct BgOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

@vertex fn vs_bg(@builtin(vertex_index) vi: u32) -> BgOut {
  var out: BgOut;
  let x = f32(i32(vi & 1u) * 4 - 1);
  let y = f32(i32(vi >> 1u) * 4 - 1);
  out.position = vec4<f32>(x, y, 0.999, 1.0);
  out.uv = vec2<f32>(x, y) * 0.5 + 0.5;
  return out;
}

@fragment fn fs_bg(in: BgOut) -> @location(0) vec4<f32> {
  let t = sp.screen.z;
  var color = sp.bg0.xyz;
  var alpha = sp.at1.w;
  if (sp.li4.w > 0.5 && sp.at0.x > 0.0) {
    let aspect = sp.screen.x / max(sp.screen.y, 1.0);
    let uv = vec2<f32>((in.uv.x - 0.5) * aspect, in.uv.y - 0.5) * 6.0 * max(sp.at0.y, 0.01);
    var haze = sp_noise2_t(uv + vec2<f32>(t * sp.at0.w, -t * sp.at0.w * 0.63) + sp_noise2(uv * 0.47) * sp.at0.z);
    haze = haze * 0.65 + sp_noise2_t(uv * 2.3 - vec2<f32>(t * sp.at0.w * 0.41, t * sp.at0.w * 0.29)) * 0.35;
    // Denser toward the lower half like ground fog, thinning upward.
    let vertical = mix(1.0, 0.45, in.uv.y);
    let fogAmount = clamp(sp.at0.x * (0.3 + haze * 0.7) * vertical, 0.0, 0.85);
    color = mix(color, sp.at1.xyz, clamp(fogAmount * 2.0, 0.0, 1.0));
    alpha = max(alpha, fogAmount);
  }
  if (alpha < 0.003) { discard; }
  return vec4<f32>(color * alpha, alpha);
}

// ── God-ray in-scattering ──
// A full-screen march of the view ray through the medium filling the
// cloud's bounding sphere. One trilinear lookup per step answers the
// shadow (the per-step density march it replaces cost forty times as
// much), the spot cone shapes the beam, and Henyey-Greenstein decides
// how much of it scatters toward the camera.
//
// Drawn AFTER the points and composited premultiplied, so a shaft can
// cross IN FRONT of the cloud — which is the shot. Haze behind a splat
// also dims it slightly, but haze is thin and that error is second
// order next to losing every beam that passes in front.
struct GodOut {
  @builtin(position) position: vec4<f32>,
  @location(0) ndc: vec2<f32>,
}

@vertex fn vs_god(@builtin(vertex_index) vi: u32) -> GodOut {
  var out: GodOut;
  let x = f32(i32(vi & 1u) * 4 - 1);
  let y = f32(i32(vi >> 1u) * 4 - 1);
  out.position = vec4<f32>(x, y, 0.0, 1.0);
  out.ndc = vec2<f32>(x, y);
  return out;
}

@fragment fn fs_god(in: GodOut) -> @location(0) vec4<f32> {
  if (sp.sh6.y < 0.5 || sp.sh4.w <= 0.0) { discard; }
  let ndc = in.ndc;
  // Far-plane unprojection only: the near plane is where the inverse
  // matrix is worst conditioned, and the eye is passed explicitly.
  let farH = sp.iv0 * ndc.x + sp.iv1 * ndc.y + sp.iv2 + sp.iv3;
  let wsign = select(1.0, -1.0, farH.w < 0.0);
  let farP = farH.xyz / (farH.w + wsign * 1.0e-6);
  let ro = sp.eye.xyz;
  let dirRaw = farP - ro;
  let dirLen = length(dirRaw);
  if (dirLen < 1.0e-5) { discard; }
  let rd = dirRaw / dirLen;

  // The medium fills the cloud's bounding sphere — the same sphere the
  // opacity volume was fitted to, so the two always agree.
  let center = sp.sh7.xyz;
  let radius = max(sp.sh0.w, 1.0e-3);
  let oc = ro - center;
  let bq = dot(oc, rd);
  let cq = dot(oc, oc) - radius * radius;
  let hq = bq * bq - cq;
  if (hq <= 0.0) { discard; }
  let hs = sqrt(hq);
  let tEnter = max(-bq - hs, 0.0);
  let tExit = -bq + hs;
  if (tExit <= tEnter) { discard; }

  let steps = clamp(u32(sp.sh6.z + 0.5), 8u, 128u);
  let stepLen = (tExit - tEnter) / f32(steps);
  // Golden-ratio-animated low-discrepancy offset: a fixed per-pixel hash
  // hides banding but repeats the same error every frame, which reads as
  // fixed-pattern grain. Advancing by phi^-1 each frame lets the eye
  // integrate successive frames, so the march affords fewer steps.
  // The frame count grows with the clock: past 2^16 frames (~18 min) the
  // f32 product 0.618 * frame keeps too little fraction and the dither
  // coarsens into bands, so the golden step then comes from integer math
  // (the same sequence, 2^32 / phi); below it the old value is kept exactly.
  let frame = floor(sp.screen.z * 60.0);
  let golden = select(f32((u32(max(frame, 0.0)) * 2654435769u) >> 8u) * (1.0 / 16777216.0), 0.61803398875 * frame, frame < 65536.0);
  let dither = fract(sp_hash2(in.position.xy) + golden);
  let keyDir = normalize(sp.li2.xyz);
  let g = clamp(sp.sh9.x, -0.95, 0.95);
  let phase = sp_hg(dot(rd, keyDir), g);
  // Phase NORMALISED so isotropic reads 1.0, plus an isotropic floor.
  // Raw HG at 77 degrees off-axis — exactly where a side-lit shaft
  // lives — is 0.025 and the beams simply do not exist. Real dusty air
  // is dominated by multiple scattering there; the floor is the
  // cheapest honest stand-in.
  let phaseHz = mix(phase * 4.0 * SP_PI, 1.0, 0.18);
  let sigHRaw = max(sp.sh4.w, 0.0) * 0.15;
  // Jitter the volume lookup a cell either way. A low-resolution
  // opacity volume shows its grid as hard steps otherwise, and trading
  // a staircase for fine noise the eye averages out is far cheaper
  // than the resolution that would hide it outright.
  let shOff = sp.sh3.w * (0.6 + (dither - 0.5) * 1.8);
  let keyPower = max(sp.li0.z, 0.0) * max(sp.sh8.w, 0.0);
  let ambientCol = sp.sh4.xyz * max(sp.li0.y, 0.0) * 0.05;
  var accum = vec4<f32>(0.0);
  var tCur = tEnter + stepLen * dither;
  var i: u32 = 0u;
  loop {
    if (i >= steps) { break; }
    i = i + 1u;
    if (tCur > tExit || accum.a > 0.995) { break; }
    let pos = ro + rd * tCur;
    tCur = tCur + stepLen;
    // Profile first: outside the medium there is nothing to light, and
    // skipping there skips the volume lookup too.
    let prof = sp_haze_profile(pos);
    if (prof <= 0.0008) { continue; }
    let sigHz = sigHRaw * prof;
    let shadow = sp_shadow_vol(pos, shOff) * sp_spot(pos);
    let col = sp.sh4.xyz * sp.li1.xyz * (keyPower * shadow * phaseHz) + ambientCol;
    let alpha = clamp(sigHz * stepLen, 0.0, 1.0);
    let oneMinusA = 1.0 - accum.a;
    accum = vec4<f32>(accum.rgb + col * alpha * oneMinusA, accum.a + alpha * oneMinusA);
  }
  if (accum.a < 0.002) { discard; }
  return vec4<f32>(clamp(accum.rgb, vec3<f32>(0.0), vec3<f32>(6.0)), clamp(accum.a, 0.0, 1.0));
}
`;

/* ==============================================================
 * Light-space opacity volume — compute module
 * ==============================================================
 * The piece that makes shafts real, ported from the riders' shared
 * `shadowvol` module and adapted to a point cloud.
 *
 *   cs_shadow_clear   — one thread per voxel, atomicStore(0). The
 *                       riders fold the clear into their fluid GATHER;
 *                       a point cloud has no medium field to gather, so
 *                       the clear stands alone. It is one bandwidth-
 *                       bound pass over dim^3 and costs nothing next to
 *                       the scatter.
 *   cs_shadow_scatter — one thread per SAMPLED splat, scattered with
 *                       fixed-point atomics. The weight is the sphere's
 *                       analytic CHORD through each slab rather than a
 *                       distance falloff, so a sub-voxel splat still
 *                       deposits its full depth instead of popping as
 *                       its centre crosses cell boundaries.
 *   cs_shadow_prefix  — prefix sum down the light axis with a half-slab
 *                       self-shadow bias, turning occupancy into
 *                       accumulated optical depth.
 *
 * It reuses the SHARED prelude, so every splat lands in the volume at
 * exactly the position the vertex shader draws it — animations,
 * displacement, pointer interaction, physics and the slice cull
 * included.
 */
export const SPLAT_SHADOW_WGSL = /* wgsl */`${SPLAT_SHARED_WGSL}
@group(0) @binding(2) var<storage, read_write> shadowAcc: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> shadowDepth: array<f32>;

const SPLAT_SHADOW_FIXED: f32 = 4096.0;
// Cap on the lateral kernel. A splat's occupancy is NORMALISED over its
// own footprint, so clipping a huge kernel loses a little spread, never
// mass — which is what keeps the scatter O(points), not O(points x area).
const SPLAT_SHADOW_SPAN_MAX: i32 = 4;
const SPLAT_SHADOW_SLAB_MAX: i32 = 10;

fn sp_shadow_dims() -> vec3<u32> {
  return vec3<u32>(
    max(u32(sp.sh3.x + 0.5), 1u),
    max(u32(sp.sh3.y + 0.5), 1u),
    max(u32(sp.sh3.z + 0.5), 1u));
}

@compute @workgroup_size(64)
fn cs_shadow_clear(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = sp_shadow_dims();
  if (gid.x >= dim.x * dim.y * dim.z) { return; }
  atomicStore(&shadowAcc[gid.x], 0u);
}

@compute @workgroup_size(64)
fn cs_shadow_scatter(@builtin(global_invocation_id) gid: vec3<u32>) {
  let sampleCount = u32(max(sp.sh8.x, 0.0) + 0.5);
  if (gid.x >= sampleCount) { return; }
  let unit = sp.sh7.w;
  if (unit <= 0.0) { return; }
  // Uniform stride through the cloud. Point files are stored in scan
  // order, so a fixed stride is stratified sampling of the same spatial
  // distribution — and it is deterministic, which an offline export
  // needs. f32 carries the product exactly to 16.7M indices.
  let total = u32(max(sp.screen.w, 0.0) + 0.5);
  let ii = u32(f32(gid.x) * max(sp.sh8.y, 1.0));
  if (ii >= total) { return; }
  let xf = splat_world(ii, sp.screen.z);
  if (xf.kill > 0.5) { return; }
  let radius = sp.render0.x * xf.scale * sp.sh6.w;
  if (radius < 1.0e-6) { return; }

  let dim = sp_shadow_dims();
  let extent = max(sp.sh0.w, 1.0e-4);
  let depth = max(sp.sh1.w, 1.0e-4);
  let cellX = (2.0 * extent) / f32(dim.x);
  let cellY = (2.0 * extent) / f32(dim.y);
  let rel = xf.pos - sp.sh7.xyz;
  let cu = dot(rel, sp.sh0.xyz);
  let cv = dot(rel, sp.sh1.xyz);
  let cw = dot(rel, sp.sh2.xyz);
  let fx = (cu / extent * 0.5 + 0.5) * f32(dim.x);
  let fy = (cv / extent * 0.5 + 0.5) * f32(dim.y);
  let bx = i32(floor(fx));
  let by = i32(floor(fy));
  // A splat is typically far smaller than a shadow cell. Floor the
  // kernel at ~0.6 of a cell so a sub-voxel splat lands as a soft 3x3
  // footprint instead of a hard nearest-cell hit that flickers every
  // time the cloud moves half a voxel.
  let softR = max(radius, 0.6 * max(cellX, cellY));
  let feather = 0.75 * max(cellX, cellY);
  let spanX = min(i32(ceil(softR / max(cellX, 1.0e-6))) + 1, SPLAT_SHADOW_SPAN_MAX);
  let spanY = min(i32(ceil(softR / max(cellY, 1.0e-6))) + 1, SPLAT_SHADOW_SPAN_MAX);
  let vz0 = max(i32(floor(((cw - softR) / depth + 0.5) * f32(dim.z))), 0);
  let vz1 = min(
    min(i32(floor(((cw + softR) / depth + 0.5) * f32(dim.z))), vz0 + SPLAT_SHADOW_SLAB_MAX),
    i32(dim.z) - 1);
  if (vz1 < vz0) { return; }
  let invChord = 1.0 / max(2.0 * softR, 1.0e-6);

  // Pass 1: total kernel mass, so each sampled splat deposits exactly
  // ONE normalised unit of occupancy into its column no matter what the
  // shadow resolution or the point size is. That invariance is what
  // makes one Shadow Density slider read the same on a 30k scan and a
  // 1.2M gaussian splat.
  var norm = 0.0;
  for (var ny = -spanY; ny <= spanY; ny = ny + 1) {
    let vy = by + ny;
    if (vy < 0 || vy >= i32(dim.y)) { continue; }
    let offY = ((f32(vy) + 0.5) - fy) * cellY;
    for (var nx = -spanX; nx <= spanX; nx = nx + 1) {
      let vx = bx + nx;
      if (vx < 0 || vx >= i32(dim.x)) { continue; }
      let offX = ((f32(vx) + 0.5) - fx) * cellX;
      let dxy = length(vec2<f32>(offX, offY));
      let cover = 1.0 - smoothstep(softR * 0.55, softR + feather, dxy);
      if (cover <= 0.002) { continue; }
      let chord = 2.0 * sqrt(max(softR * softR - min(dxy * dxy, softR * softR), 0.0));
      norm = norm + cover * chord * invChord;
    }
  }
  if (norm <= 1.0e-6) { return; }
  let weight = unit / norm;

  // Pass 2: scatter.
  for (var dy = -spanY; dy <= spanY; dy = dy + 1) {
    let vy = by + dy;
    if (vy < 0 || vy >= i32(dim.y)) { continue; }
    let offY = ((f32(vy) + 0.5) - fy) * cellY;
    for (var dx = -spanX; dx <= spanX; dx = dx + 1) {
      let vx = bx + dx;
      if (vx < 0 || vx >= i32(dim.x)) { continue; }
      let offX = ((f32(vx) + 0.5) - fx) * cellX;
      let dxy = length(vec2<f32>(offX, offY));
      let cover = 1.0 - smoothstep(softR * 0.55, softR + feather, dxy);
      if (cover <= 0.002) { continue; }
      let chord = 2.0 * sqrt(max(softR * softR - min(dxy * dxy, softR * softR), 0.0));
      let sLo = cw - chord * 0.5;
      let sHi = cw + chord * 0.5;
      for (var vz = vz0; vz <= vz1; vz = vz + 1) {
        let slabLo = (f32(vz) / f32(dim.z) - 0.5) * depth;
        let slabHi = (f32(vz + 1) / f32(dim.z) - 0.5) * depth;
        let overlap = max(min(sHi, slabHi) - max(sLo, slabLo), 0.0);
        if (overlap <= 1.0e-9) { continue; }
        let w = cover * overlap * invChord * weight;
        if (w <= 1.0e-7) { continue; }
        let idx = u32(vz) * dim.x * dim.y + u32(vy) * dim.x + u32(vx);
        atomicAdd(&shadowAcc[idx], u32(clamp(w, 0.0, 900000.0) * SPLAT_SHADOW_FIXED));
      }
    }
  }
}

@compute @workgroup_size(64)
fn cs_shadow_prefix(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = sp_shadow_dims();
  let plane = dim.x * dim.y;
  if (gid.x >= plane) { return; }
  let x = gid.x % dim.x;
  let y = gid.x / dim.x;
  var sum = 0.0;
  for (var z: u32 = 0u; z < dim.z; z = z + 1u) {
    let idx = z * plane + y * dim.x + x;
    let v = f32(atomicLoad(&shadowAcc[idx])) * (1.0 / SPLAT_SHADOW_FIXED);
    // Half the slab's own occupancy: the classic self-shadowing bias,
    // in volume form.
    shadowDepth[idx] = sum + v * 0.5;
    sum = sum + v;
  }
}
`;
