/**
 * Rig setup, step 1: the rooms a rig can be, and the maths that turns one
 * into Screens.
 *
 * A rig is a grid of equal outputs (cols x rows). Blended projector rooms
 * overlap neighbouring outputs by a share of one output's width; the canvas
 * is then the outputs side by side minus the overlaps, each Screen crops its
 * own window of it, and only the edges two Screens share get a blend ramp.
 * The outer edges of the rig stay hard.
 *
 * Pure: no stores, so the numbers are unit-tested (rigLayouts.test.ts).
 */

export type RigRoomId =
  | 'single'
  | 'stage-monitor'
  | 'wall-2'
  | 'blend-2'
  | 'blend-3'
  | 'center-wings'
  | 'grid-2x2'
  | 'led-processor';

export interface RigRoom {
  id: RigRoomId;
  title: string;
  description: string;
  /** Outputs across and down. */
  cols: number;
  rows: number;
  /** Neighbouring projectors overlap and blend. */
  blended: boolean;
  /** A confidence monitor goes on the Preview monitor (not a Screen). */
  previewMonitor: boolean;
  /** Screen names, left to right then top to bottom. */
  names: string[];
}

export const RIG_ROOMS: RigRoom[] = [
  { id: 'single', title: 'Single screen', description: 'One projector or TV', cols: 1, rows: 1, blended: false, previewMonitor: false, names: ['Screen 1'] },
  { id: 'stage-monitor', title: 'Stage + monitor', description: 'Show screen + confidence monitor', cols: 1, rows: 1, blended: false, previewMonitor: true, names: ['Stage'] },
  { id: 'wall-2', title: '2-screen wall', description: 'Side by side, no blend', cols: 2, rows: 1, blended: false, previewMonitor: false, names: ['Screen 1', 'Screen 2'] },
  { id: 'blend-2', title: '2 projectors, blended', description: 'Overlapping projectors, one seamless picture', cols: 2, rows: 1, blended: true, previewMonitor: false, names: ['Projector L', 'Projector R'] },
  { id: 'blend-3', title: '3 projectors, blended', description: 'Three overlapping projectors, one seamless picture', cols: 3, rows: 1, blended: true, previewMonitor: false, names: ['Projector L', 'Projector C', 'Projector R'] },
  { id: 'center-wings', title: 'Center + 2 wings', description: 'Main screen with side screens', cols: 3, rows: 1, blended: false, previewMonitor: false, names: ['Left wing', 'Center', 'Right wing'] },
  { id: 'grid-2x2', title: '2 × 2 video wall', description: 'Four screens in a grid', cols: 2, rows: 2, blended: false, previewMonitor: false, names: ['Top left', 'Top right', 'Bottom left', 'Bottom right'] },
  { id: 'led-processor', title: 'LED wall / processor', description: 'One output, the processor splits it', cols: 1, rows: 1, blended: false, previewMonitor: false, names: ['LED wall'] },
];

export const OVERLAP_CHOICES = [0.1, 0.15, 0.2] as const;
export const DEFAULT_OVERLAP = 0.15;

export const OUTPUT_SIZES = [
  { width: 1920, height: 1080 },
  { width: 3840, height: 2160 },
] as const;

export function rigRoom(id: RigRoomId): RigRoom {
  return RIG_ROOMS.find((room) => room.id === id) ?? RIG_ROOMS[0]!;
}

export function rigOutputCount(room: RigRoom): number {
  return room.cols * room.rows;
}

export interface RigOptions {
  /** Pixel size of each output. */
  outputWidth: number;
  outputHeight: number;
  /** Share of one output's width that neighbours overlap (blended rooms only). */
  overlap: number;
}

export interface RigScreenGeometry {
  name: string;
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  edgeBlendLeft: number;
  edgeBlendRight: number;
  edgeBlendTop: number;
  edgeBlendBottom: number;
}

export interface RigGeometry {
  canvasWidth: number;
  canvasHeight: number;
  /** Overlap between neighbours in canvas pixels (0 without a blend). */
  overlapPx: number;
  screens: RigScreenGeometry[];
}

/** Overlap in whole pixels, as projectors are set up (an even count). */
export function overlapPixels(outputWidth: number, overlap: number): number {
  const px = Math.round(Math.max(0, Math.min(0.5, overlap)) * outputWidth);
  return px - (px % 2);
}

/** Canvas size of a rig: outputs side by side, minus each shared overlap. */
export function rigCanvasSize(room: RigRoom, options: RigOptions): { width: number; height: number; overlapPx: number } {
  const overlapPx = room.blended && room.cols > 1 ? overlapPixels(options.outputWidth, options.overlap) : 0;
  return {
    width: room.cols * options.outputWidth - (room.cols - 1) * overlapPx,
    height: room.rows * options.outputHeight,
    overlapPx,
  };
}

/**
 * The Screens of a rig: overlapping crops for blended rooms, edge-to-edge
 * crops otherwise, and blend ramps on the shared edges only.
 */
export function buildRigGeometry(room: RigRoom, options: RigOptions): RigGeometry {
  const { width, height, overlapPx } = rigCanvasSize(room, options);
  const stepX = options.outputWidth - overlapPx;
  const screens: RigScreenGeometry[] = [];
  for (let row = 0; row < room.rows; row++) {
    for (let col = 0; col < room.cols; col++) {
      const index = row * room.cols + col;
      screens.push({
        name: room.names[index] ?? `Screen ${index + 1}`,
        cropX: (col * stepX) / width,
        cropY: (row * options.outputHeight) / height,
        cropW: options.outputWidth / width,
        cropH: options.outputHeight / height,
        edgeBlendLeft: 0,
        edgeBlendRight: 0,
        edgeBlendTop: 0,
        edgeBlendBottom: 0,
      });
    }
  }
  const seams = detectSeams(screens.map((s, i) => ({ ...s, id: String(i), enabled: true })));
  screens.forEach((screen, i) => {
    const seam = seams[String(i)];
    if (!seam) return;
    screen.edgeBlendLeft = seam.left;
    screen.edgeBlendRight = seam.right;
    screen.edgeBlendTop = seam.top;
    screen.edgeBlendBottom = seam.bottom;
  });
  return { canvasWidth: width, canvasHeight: height, overlapPx, screens };
}

// ─── Seams ──────────────────────────────────────────────────────────────

type CropRect = { id: string; enabled?: boolean; cropX: number; cropY: number; cropW: number; cropH: number };
type Edge = 'left' | 'right' | 'top' | 'bottom';

/** Where a Screen overlaps its neighbours: per edge, the overlap as a share
 *  of this Screen's own width (left/right) or height (top/bottom), and which
 *  Screen it overlaps there. Outer edges are 0. */
export interface ScreenSeams {
  left: number;
  right: number;
  top: number;
  bottom: number;
  partners: Partial<Record<Edge, string>>;
}

const EPS = 1e-4;

function overlapAmount(a0: number, a1: number, b0: number, b1: number): number {
  return Math.min(a1, b1) - Math.max(a0, b0);
}

/**
 * The interior overlapping edges of every enabled Screen. An edge counts
 * when another Screen starts inside this one and carries on past that edge,
 * with some overlap across the other axis -- the shape two blended
 * projectors make. Screens that only touch, or one inside another, have no
 * seam.
 */
export function detectSeams(slices: readonly CropRect[]): Record<string, ScreenSeams> {
  const active = slices.filter((s) => s.enabled !== false);
  const out: Record<string, ScreenSeams> = {};
  for (const a of active) {
    const seams: ScreenSeams = { left: 0, right: 0, top: 0, bottom: 0, partners: {} };
    const aR = a.cropX + a.cropW;
    const aB = a.cropY + a.cropH;
    for (const b of active) {
      if (b.id === a.id) continue;
      const bR = b.cropX + b.cropW;
      const bB = b.cropY + b.cropH;
      const vertical = overlapAmount(a.cropY, aB, b.cropY, bB) > EPS;
      const horizontal = overlapAmount(a.cropX, aR, b.cropX, bR) > EPS;
      if (vertical && a.cropW > EPS) {
        // b overlaps a's right edge.
        if (b.cropX > a.cropX + EPS && b.cropX < aR - EPS && bR > aR + EPS) {
          const share = (aR - b.cropX) / a.cropW;
          if (share > seams.right) { seams.right = share; seams.partners.right = b.id; }
        }
        // b overlaps a's left edge.
        if (bR > a.cropX + EPS && bR < aR - EPS && b.cropX < a.cropX - EPS) {
          const share = (bR - a.cropX) / a.cropW;
          if (share > seams.left) { seams.left = share; seams.partners.left = b.id; }
        }
      }
      if (horizontal && a.cropH > EPS) {
        if (b.cropY > a.cropY + EPS && b.cropY < aB - EPS && bB > aB + EPS) {
          const share = (aB - b.cropY) / a.cropH;
          if (share > seams.bottom) { seams.bottom = share; seams.partners.bottom = b.id; }
        }
        if (bB > a.cropY + EPS && bB < aB - EPS && b.cropY < a.cropY - EPS) {
          const share = (bB - a.cropY) / a.cropH;
          if (share > seams.top) { seams.top = share; seams.partners.top = b.id; }
        }
      }
    }
    for (const edge of ['left', 'right', 'top', 'bottom'] as const) seams[edge] = Math.min(0.5, roundShare(seams[edge]));
    out[a.id] = seams;
  }
  return out;
}

function roundShare(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function hasSeam(seams: ScreenSeams | null | undefined): boolean {
  return !!seams && (seams.left > 0 || seams.right > 0 || seams.top > 0 || seams.bottom > 0);
}

const OPPOSITE: Record<Edge, Edge> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const BLEND_KEY: Record<Edge, 'edgeBlendLeft' | 'edgeBlendRight' | 'edgeBlendTop' | 'edgeBlendBottom'> = {
  left: 'edgeBlendLeft', right: 'edgeBlendRight', top: 'edgeBlendTop', bottom: 'edgeBlendBottom',
};

type BlendPatch = Partial<Record<'edgeBlendLeft' | 'edgeBlendRight' | 'edgeBlendTop' | 'edgeBlendBottom' | 'edgeBlendGamma', number>>;

/**
 * The unified seam blend of one Screen. On: each interior edge ramps across
 * `width` (a share of this Screen's width; omitted = the whole overlap,
 * never more), and the Screen on the other side of that seam ramps the same
 * span from its side, so both halves of the seam always match. Off: those
 * ramps go to 0. Outer edges are never touched. `gamma` sets both sides'
 * blend curve.
 */
export function seamBlendPatches(
  slices: readonly CropRect[],
  screenId: string,
  options: { enabled: boolean; width?: number; gamma?: number },
): Record<string, BlendPatch> {
  const seams = detectSeams(slices);
  const own = seams[screenId];
  const patches: Record<string, BlendPatch> = {};
  if (!own) return patches;
  const self = slices.find((s) => s.id === screenId)!;
  const add = (id: string, patch: BlendPatch) => { patches[id] = { ...(patches[id] ?? {}), ...patch }; };
  for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
    const overlap = own[edge];
    const partnerId = own.partners[edge];
    if (!(overlap > 0) || !partnerId) continue;
    const share = options.enabled ? Math.min(overlap, options.width ?? overlap) : 0;
    add(screenId, { [BLEND_KEY[edge]]: share });
    const partner = slices.find((s) => s.id === partnerId);
    if (!partner) continue;
    const horizontal = edge === 'left' || edge === 'right';
    const ownSize = horizontal ? self.cropW : self.cropH;
    const partnerSize = horizontal ? partner.cropW : partner.cropH;
    const partnerShare = partnerSize > EPS ? Math.min(0.5, roundShare((share * ownSize) / partnerSize)) : 0;
    add(partnerId, { [BLEND_KEY[OPPOSITE[edge]]]: partnerShare });
  }
  if (options.gamma !== undefined) {
    for (const id of Object.keys(patches)) add(id, { edgeBlendGamma: options.gamma });
  }
  return patches;
}

/** Ramps on edges that overlap nothing: the "All 15%" mistake of feathering
 *  a rig's outside border. Returns the zeroing patch, empty when clean. */
export function outerEdgeBlendFix(
  slices: readonly (CropRect & BlendPatch)[],
): Record<string, BlendPatch> {
  const seams = detectSeams(slices);
  const out: Record<string, BlendPatch> = {};
  for (const slice of slices) {
    const seam = seams[slice.id];
    if (!seam) continue;
    for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
      const value = Number(slice[BLEND_KEY[edge]] ?? 0);
      if (value > 0 && !(seam[edge] > 0)) out[slice.id] = { ...(out[slice.id] ?? {}), [BLEND_KEY[edge]]: 0 };
    }
  }
  return out;
}

/**
 * Change the overlap of a Screen's side-by-side seams to `width` (a share of
 * this Screen's width), keeping each seam's centre where it is: both crops
 * move so they overlap by exactly that much, and both ramps cover exactly
 * that overlap. A ramp narrower than the crops' overlap would leave a strip
 * both projectors show at full brightness, so the two always change
 * together. Top and bottom seams keep their crops and only re-ramp.
 */
export function seamWidthPatches(
  slices: readonly CropRect[],
  screenId: string,
  width: number,
): Record<string, BlendPatch & { cropX?: number; cropW?: number }> {
  const working = new Map(slices.map((s) => [s.id, { ...s }]));
  const seams = detectSeams(slices)[screenId];
  const self = working.get(screenId);
  const out: Record<string, BlendPatch & { cropX?: number; cropW?: number }> = {};
  if (!seams || !self) return out;
  const set = (id: string, patch: BlendPatch & { cropX?: number; cropW?: number }) => {
    out[id] = { ...(out[id] ?? {}), ...patch };
    Object.assign(working.get(id)!, patch);
  };
  const share = Math.max(0.005, Math.min(0.5, width));
  for (const edge of ['left', 'right'] as const) {
    const partnerId = seams.partners[edge];
    if (!(seams[edge] > 0) || !partnerId || !working.has(partnerId)) continue;
    const left = edge === 'right' ? self : working.get(partnerId)!;
    const right = edge === 'right' ? working.get(partnerId)! : self;
    const leftEnd = left.cropX + left.cropW;
    const rightEnd = right.cropX + right.cropW;
    const center = (right.cropX + leftEnd) / 2;
    const overlap = share * self.cropW;
    const newLeftW = Math.min(1 - left.cropX, center + overlap / 2 - left.cropX);
    const newRightX = Math.max(0, center - overlap / 2);
    const newRightW = rightEnd - newRightX;
    set(left.id, { cropW: roundShare(newLeftW), edgeBlendRight: Math.min(0.5, roundShare(overlap / newLeftW)) });
    set(right.id, { cropX: roundShare(newRightX), cropW: roundShare(newRightW), edgeBlendLeft: Math.min(0.5, roundShare(overlap / newRightW)) });
  }
  if (seams.top > 0 || seams.bottom > 0) {
    const vertical = seamBlendPatches([...working.values()], screenId, { enabled: true, width: share });
    for (const [id, patch] of Object.entries(vertical)) {
      const keep: BlendPatch = {};
      if (patch.edgeBlendTop !== undefined) keep.edgeBlendTop = patch.edgeBlendTop;
      if (patch.edgeBlendBottom !== undefined) keep.edgeBlendBottom = patch.edgeBlendBottom;
      if (Object.keys(keep).length) set(id, keep);
    }
  }
  return out;
}
