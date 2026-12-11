/**
 * The LiDAR room as a point cloud seen exactly from the projector.
 *
 * After an auto map with depth the projector is known as a pinhole in the
 * phone camera's frame (projectorTrusted.ts: f, cx, cy, R, t). This bakes the
 * LiDAR depth into that projector's own frame and gives the splat layer's
 * camera settings that make its view the projector's: the field of view from
 * f, the lens shift as the camera pan, the cloud placed so the splat camera
 * sits at the projector's lens looking down its axis. A splat layer filling
 * the Screen then draws each point on the projector pixel that lands on that
 * point in the room. The splat layer needs no new code for that.
 *
 * The splat layer (renderer/splatNative.ts) centres a cloud on its framing
 * box and scales it to 4 units across before its camera sees it, so the
 * camera settings depend on that box: pass the same framing the desktop
 * uses (splat/robustBounds.ts robustFrameFromPositions).
 *
 * Pure TypeScript, no DOM. Camera frames: meshMap's x right, y down, z
 * forward; the cloud is written in the splat layer's (GL) frame: x right,
 * y up, the projector looking down -z, its lens at the origin.
 */
import type { DepthScan, ProjectorModel } from './meshMap';
import type { Pinhole, Plane, TrustedProjector } from './projectorTrusted';
import { decomposeProjector, rayOnPlane } from './projectorTrusted';

export type ProjectorCloud = {
  /** xyz per point, metres, the projector's GL frame (lens at the origin, looking down -z). */
  positions: Float32Array;
  /** rgb per point, 0..1. */
  colors: Float32Array;
  count: number;
  /** Typical distance between neighbouring points on the surfaces, metres (for the layer's point size). */
  spacingM: number;
};

/** An 8-bit picture lined up with the depth (the auto map's white photo or its colour photo). */
export type CloudPhoto = { width: number; height: number; channels: 1 | 3 | 4; data: Uint8Array | Uint8ClampedArray };

export type CloudOptions = {
  /** Samples per depth cell along each axis (2 = four points per cell). */
  density?: number;
  /** Flat surfaces to put their points exactly on (removes the LiDAR's noise there). */
  planes?: Plane[];
  photo?: CloudPhoto;
  /** Keep points this far outside the picture too (share of its size), for the layer's edge. */
  margin?: number;
  /**
   * Width over height of the picture the splat layer renders (the desktop's
   * composition), when it differs from the Screen's: the layer stretches that
   * picture onto the Screen, so x is pre-scaled by renderAspect / screen aspect.
   */
  renderAspect?: number;
  /** At most this many points (evenly thinned): under 200k the layer's framing box uses every point, in any order. */
  maxPoints?: number;
};

/** The splat layer settings (SplatContent fields) that make its camera the projector. */
export type SplatProjectorCamera = {
  cameraFov: number;
  cameraPanX: number;
  cameraPanY: number;
  cameraDistance: number;
  cameraOrbitX: number;
  cameraOrbitY: number;
  cameraRoll: number;
  autoRotate: boolean;
  scaleUniform: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  positionX: number;
  positionY: number;
  positionZ: number;
  importOrientation: 'authored';
  importRotationX: number;
  importRotationY: number;
  importRotationZ: number;
};

/** The splat layer's own constants (renderer/splatNative.ts): pan is scaled by this, and the cloud spans this many units. */
export const SPLAT_PAN_UNIT = 0.04;
export const SPLAT_TARGET_DIAMETER = 4;
/** Camera distances the splat panel's slider allows. */
const DISTANCE_RANGE: [number, number] = [1.5, 30];

/** The projector as a square-pixel pinhole: the trusted solve's own, else the per-cell fit's split into K [R | t]. */
export function projectorPinhole(model: ProjectorModel | TrustedProjector): Pinhole | null {
  if ('pinhole' in model && model.pinhole) return model.pinhole;
  const k = decomposeProjector(model.P);
  if (!k || !(k.fx > 0) || !(k.fy > 0)) return null;
  return { f: Math.sqrt(k.fx * k.fy), cx: k.cx, cy: k.cy, R: k.R, t: k.t };
}

/** Camera point (meshMap frame) into the projector's frame (y down, z forward). */
export function toProjectorFrame(k: Pinhole, p: [number, number, number]): [number, number, number] {
  const { R, t } = k;
  return [
    R[0] * p[0] + R[1] * p[1] + R[2] * p[2] + t[0],
    R[3] * p[0] + R[4] * p[1] + R[5] * p[2] + t[1],
    R[6] * p[0] + R[7] * p[1] + R[8] * p[2] + t[2],
  ];
}

const continuous = (a: number, b: number) => Math.abs(a - b) <= 0.02 + 0.03 * Math.min(a, b);

/**
 * The depth, `density`² points per cell (depth between cells interpolated
 * where it is continuous, on a plane where the cell is on one), in the
 * projector's frame, keeping what lies in front of it and inside its
 * picture.
 */
export function bakeProjectorCloud(depth: DepthScan, k: Pinhole, screen: { width: number; height: number }, options: CloudOptions = {}): ProjectorCloud {
  const { width: w, height: h, meters, intrinsics: K } = depth;
  const n = Math.max(1, Math.min(6, Math.round(options.density ?? 2)));
  const margin = options.margin ?? 0.02;
  const planeOf = new Int16Array(w * h).fill(-1);
  (options.planes ?? []).forEach((p, index) => { for (const g of p.cells) planeOf[g] = index; });
  const photo = options.photo;
  const xScale = (options.renderAspect ?? screen.width / screen.height) / (screen.width / screen.height);
  const positions: number[] = [], colors: number[] = [];
  const spacings: number[] = [];
  const at = (i: number, j: number) => meters[Math.max(0, Math.min(h - 1, j)) * w + Math.max(0, Math.min(w - 1, i))];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const z0 = meters[j * w + i];
    if (!(z0 > 0) || !Number.isFinite(z0)) continue;
    const plane = planeOf[j * w + i] >= 0 ? options.planes![planeOf[j * w + i]] : null;
    for (let sj = 0; sj < n; sj++) for (let si = 0; si < n; si++) {
      // Sample position in depth-grid units (cell centres at +0.5).
      const gx = i + (si + 0.5) / n, gy = j + (sj + 0.5) / n;
      const x = gx / w, y = gy / h;
      let p: [number, number, number] | null = null;
      if (plane) p = rayOnPlane(K, x, y, plane);
      if (!p) {
        // Bilinear between the four nearest cell centres when they are one surface, else this cell's own reading.
        const fx = gx - 0.5, fy = gy - 0.5;
        const i0 = Math.floor(fx), j0 = Math.floor(fy), ax = fx - i0, ay = fy - j0;
        const q = [at(i0, j0), at(i0 + 1, j0), at(i0, j0 + 1), at(i0 + 1, j0 + 1)];
        const z = q.every(v => v > 0 && continuous(v, z0))
          ? (q[0] * (1 - ax) + q[1] * ax) * (1 - ay) + (q[2] * (1 - ax) + q[3] * ax) * ay
          : z0;
        p = [((x - K.cx) / K.fx) * z, ((y - K.cy) / K.fy) * z, z];
      }
      const q = toProjectorFrame(k, p);
      if (!(q[2] > 0.05)) continue;
      const u = (k.f * q[0]) / q[2] + k.cx, v = (k.f * q[1]) / q[2] + k.cy;
      if (u < -margin * screen.width || v < -margin * screen.height || u > (1 + margin) * screen.width || v > (1 + margin) * screen.height) continue;
      positions.push(q[0] * xScale, -q[1], -q[2]);
      if (si === 0 && sj === 0 && (i + j * 7) % 13 === 0) spacings.push(p[2] / (K.fx * w * n));
      if (photo) {
        const px = Math.min(photo.width - 1, Math.floor(x * photo.width)), py = Math.min(photo.height - 1, Math.floor(y * photo.height));
        const o = (py * photo.width + px) * photo.channels;
        if (photo.channels === 1) { const l = photo.data[o] / 255; colors.push(l, l, l); }
        else colors.push(photo.data[o] / 255, photo.data[o + 1] / 255, photo.data[o + 2] / 255);
      } else colors.push(1, 1, 1);
    }
  }
  spacings.sort((a, b) => a - b);
  const spacingM = spacings.length ? spacings[spacings.length >> 1] : 0.01;
  let count = positions.length / 3;
  const max = options.maxPoints ?? 190_000;
  if (count <= max) return { positions: Float32Array.from(positions), colors: Float32Array.from(colors), count, spacingM };
  // Thin evenly (every k-th of the scan order keeps the coverage even); the gaps widen by sqrt(kept share).
  const keep = Float32Array.from({ length: max * 3 }), tint = Float32Array.from({ length: max * 3 });
  for (let k = 0; k < max; k++) {
    const i = Math.floor(((k + 0.5) * count) / max);
    keep.set(positions.slice(i * 3, i * 3 + 3), k * 3);
    tint.set(colors.slice(i * 3, i * 3 + 3), k * 3);
  }
  const share = max / count;
  count = max;
  return { positions: keep, colors: tint, count, spacingM: spacingM / Math.sqrt(share) };
}

/**
 * The splat layer's camera as the projector, for a cloud from
 * `bakeProjectorCloud` that the layer frames with `frame` (its centre and
 * size, as the layer computes them). The layer must fill a Screen of
 * `screen`'s shape; its pixels must be square (the solve keeps them so).
 */
export function splatProjectorCamera(k: Pinhole, screen: { width: number; height: number }, frame: { center: { x: number; y: number; z: number }; size: number }): SplatProjectorCamera {
  const norm = SPLAT_TARGET_DIAMETER / Math.max(frame.size, 1e-6);
  // The layer shows (p - centre)·norm + position from (0, 0, distance) looking at the origin down -z.
  // The lens (p = 0) must land on the camera: position.xy = centre.xy·norm; distance - position.z = -centre.z·norm.
  const lensDistance = -frame.center.z * norm;
  const distance = Math.max(DISTANCE_RANGE[0], Math.min(DISTANCE_RANGE[1], lensDistance));
  const fov = (2 * Math.atan(screen.height / 2 / k.f) * 180) / Math.PI;
  return {
    cameraFov: fov,
    // Lens shift: x_ndc = f·x/z − panX·0.04 and y_ndc = f·y/z + panY·0.04 (y up), so the principal point
    // (cx, cy) in pixels (y down) gives these.
    cameraPanX: (1 - (2 * k.cx) / screen.width) / SPLAT_PAN_UNIT,
    cameraPanY: (1 - (2 * k.cy) / screen.height) / SPLAT_PAN_UNIT,
    cameraDistance: distance,
    cameraOrbitX: 0, cameraOrbitY: 0, cameraRoll: 0, autoRotate: false,
    scaleUniform: 1, rotationX: 0, rotationY: 0, rotationZ: 0,
    positionX: frame.center.x * norm,
    positionY: frame.center.y * norm,
    positionZ: distance - lensDistance,
    importOrientation: 'authored', importRotationX: 0, importRotationY: 0, importRotationZ: 0,
  };
}

/** Where a baked point (written with this x scale) lands in the Screen (pixels) with the layer's camera: the same as the projector. For checks. */
export function projectorPixel(k: Pinhole, gl: [number, number, number], xScale = 1): { u: number; v: number } {
  return { u: (k.f * gl[0]) / xScale / -gl[2] + k.cx, v: (k.f * -gl[1]) / -gl[2] + k.cy };
}

/** A binary little-endian PLY (x, y, z float; red, green, blue uchar) the splat layer opens. */
export function writePointCloudPly(cloud: ProjectorCloud): Uint8Array {
  const spacing = Number.isFinite(cloud.spacingM) && cloud.spacingM > 0 ? `comment voxel_size_m ${cloud.spacingM.toPrecision(3)}\n` : '';
  const header = `ply\nformat binary_little_endian 1.0\ncomment Ghost Arcade auto map: LiDAR in the projector's frame (metres, y up, looking down -z)\n${spacing}element vertex ${cloud.count}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`;
  const head = new TextEncoder().encode(header);
  const out = new Uint8Array(head.length + cloud.count * 15);
  out.set(head, 0);
  const view = new DataView(out.buffer, head.length);
  for (let i = 0; i < cloud.count; i++) {
    const o = i * 15;
    view.setFloat32(o, cloud.positions[i * 3], true);
    view.setFloat32(o + 4, cloud.positions[i * 3 + 1], true);
    view.setFloat32(o + 8, cloud.positions[i * 3 + 2], true);
    for (let c = 0; c < 3; c++) view.setUint8(o + 12 + c, Math.max(0, Math.min(255, Math.round(cloud.colors[i * 3 + c] * 255))));
  }
  return out;
}
