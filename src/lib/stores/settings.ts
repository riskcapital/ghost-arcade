import type { ProjectorCalibration, OverlapBand } from '../output/projectorCalibration';
import type { DisplayFingerprint } from '../output/displayAssignment';
import { createCoalescedWriter } from '../utils/coalescedWriter';
// Settings Store
// Manages app-wide settings including recording preferences

import { writable, get } from 'svelte/store';
import { invoke, isDesktopApp } from '$lib/bridge';
import type { WarpCorners, MeshWarpGrid, Effect, Point2D, BezierPoint } from '../types';
import { meshGridHasTangents } from '../utils/meshWarp';
import { DEFAULT_CLAUDE_MODEL, DEFAULT_GEMINI_MODEL, DEFAULT_LUMA_MODEL, DEFAULT_OMNI_MODEL, restoreAIModelChoices } from '../api/ai-models';
import type { MirrorMesh } from '../output/mirrorMesh';
import { domeProjectorOf, type DomeProjector } from '../output/domeMath';

// ============================================================================
// COLOR SCHEME DEFINITIONS
// ============================================================================

export type ColorSchemeId = 'midnight-coral' | 'purple-green' | 'cyberpunk';

export interface ColorScheme {
  id: ColorSchemeId;
  name: string;
  description: string;
  colors: {
    // Backgrounds
    bgPrimary: string;      // Main app background
    bgSecondary: string;    // Toolbar, panels
    bgTertiary: string;     // Cards, elevated surfaces
    bgOverlay: string;      // Modal overlays
    // Accents
    accentPrimary: string;  // Main accent (buttons, highlights)
    accentSecondary: string; // Secondary accent
    accentHover: string;    // Hover states
    // Text
    textPrimary: string;    // Main text
    textSecondary: string;  // Muted text
    textMuted: string;      // Very muted (hints)
    // Borders
    borderPrimary: string;  // Main borders
    borderSecondary: string; // Subtle borders
    // Status colors
    danger: string;         // Delete, record, errors
    success: string;        // Success states
    warning: string;        // Warnings
  };
}

// Midnight Coral - Dark with red/coral accents (DEFAULT - based on reference images)
// Ghost Chrome — the default accent. Ghostly white core with metallic
// light blue-grey support (the coral era lives on only in the scheme id,
// kept for saved-settings compatibility).
export const SCHEME_MIDNIGHT_CORAL: ColorScheme = {
  id: 'midnight-coral',
  name: 'Ghost Chrome',
  description: 'Ghostly white and metallic ice blue-gray accents',
  colors: {
    bgPrimary: '#0a0a0c',
    bgSecondary: 'rgba(18, 18, 22, 0.95)',
    bgTertiary: '#141418',
    bgOverlay: 'rgba(0, 0, 0, 0.85)',
    accentPrimary: '#dfe9f2',      // Ghostly white with an ice-blue tinge
    accentSecondary: '#9fb6c9',    // Metallic light blue-grey
    accentHover: '#f4f9fd',        // Near-white on hover
    textPrimary: '#e8e8e8',
    textSecondary: '#a0a0a0',
    textMuted: '#666666',
    borderPrimary: 'rgba(207, 223, 236, 0.28)',
    borderSecondary: 'rgba(255, 255, 255, 0.06)',
    danger: '#FF4757',
    success: '#2ED573',
    warning: '#FFA502',
  }
};

// Purple Green - Original GhostArcade theme
export const SCHEME_PURPLE_GREEN: ColorScheme = {
  id: 'purple-green',
  name: 'Purple Green',
  description: 'Classic purple and neon green',
  colors: {
    bgPrimary: '#0a0a0c',
    bgSecondary: 'rgba(18, 18, 22, 0.95)',
    bgTertiary: '#12121a',
    bgOverlay: 'rgba(0, 0, 0, 0.7)',
    accentPrimary: '#BB86FC',      // Purple
    accentSecondary: '#39FF14',    // Neon lime
    accentHover: '#CF6EFF',        // Lighter purple
    textPrimary: '#e0e0e0',
    textSecondary: '#888888',
    textMuted: '#555555',
    borderPrimary: 'rgba(187, 134, 252, 0.2)',
    borderSecondary: 'rgba(255, 255, 255, 0.06)',
    danger: '#FF6B6B',
    success: '#39FF14',
    warning: '#FF8800',
  }
};

// Cyberpunk - Wild neon colors, high contrast
export const SCHEME_CYBERPUNK: ColorScheme = {
  id: 'cyberpunk',
  name: 'Cyberpunk',
  description: 'Ultra neon with cyan and magenta',
  colors: {
    bgPrimary: '#050510',          // Deep blue-black
    bgSecondary: 'rgba(10, 10, 30, 0.95)',
    bgTertiary: '#0a0a1a',
    bgOverlay: 'rgba(5, 5, 20, 0.9)',
    accentPrimary: '#00FFFF',      // Cyan
    accentSecondary: '#FF00FF',    // Magenta
    accentHover: '#00CCCC',        // Darker cyan on hover
    textPrimary: '#00FF9F',        // Neon green text
    textSecondary: '#00CCCC',      // Cyan secondary
    textMuted: '#0088AA',          // Muted cyan
    borderPrimary: 'rgba(0, 255, 255, 0.3)',
    borderSecondary: 'rgba(255, 0, 255, 0.15)',
    danger: '#FF0066',             // Hot pink
    success: '#00FF9F',            // Neon green
    warning: '#FFFF00',            // Yellow
  }
};

export const COLOR_SCHEMES: ColorScheme[] = [
  SCHEME_MIDNIGHT_CORAL,
  SCHEME_PURPLE_GREEN,
  SCHEME_CYBERPUNK,
];

export function getColorScheme(id: ColorSchemeId): ColorScheme {
  return COLOR_SCHEMES.find(s => s.id === id) || SCHEME_MIDNIGHT_CORAL;
}

// Apply color scheme to CSS variables
export function applyColorScheme(scheme: ColorScheme) {
  const root = document.documentElement;
  const c = scheme.colors;

  root.style.setProperty('--bg-primary', c.bgPrimary);
  root.style.setProperty('--bg-secondary', c.bgSecondary);
  root.style.setProperty('--bg-tertiary', c.bgTertiary);
  root.style.setProperty('--bg-overlay', c.bgOverlay);
  root.style.setProperty('--accent-primary', c.accentPrimary);
  root.style.setProperty('--accent-secondary', c.accentSecondary);
  root.style.setProperty('--accent-hover', c.accentHover);
  root.style.setProperty('--text-primary', c.textPrimary);
  root.style.setProperty('--text-secondary', c.textSecondary);
  root.style.setProperty('--text-muted', c.textMuted);
  root.style.setProperty('--border-primary', c.borderPrimary);
  root.style.setProperty('--border-secondary', c.borderSecondary);
  root.style.setProperty('--danger', c.danger);
  root.style.setProperty('--success', c.success);
  root.style.setProperty('--warning', c.warning);

  // Reapply the active theme template AFTER the accent scheme writes
  // so the theme's depth ladder + ink stay authoritative — only the
  // accent vars come from the scheme. Late-bound import keeps the
  // theme store out of settings.ts's hot path on first load.
  void import('../theming/store').then(({ activeThemeId }) => {
    activeThemeId.refresh();
  }).catch(() => { /* boot ordering — theme not registered yet, ignore */ });
}

// ============================================================================
// AI MODEL LISTS
// ============================================================================

// The model lists and their defaults live in api/ai-models.json.
export { CLAUDE_MODELS, GEMINI_MODELS, OMNI_MODELS, LUMA_MODELS, type AIModelOption } from '../api/ai-models';

// ============================================================================
// SETTINGS INTERFACES
// ============================================================================

export type ShaderAIProvider = 'claude' | 'gemini';
export type VideoAIProvider = 'veo' | 'luma';

export interface AISettings {
  // Shader generation
  shaderProvider: ShaderAIProvider;
  claudeApiKey: string;
  claudeModel: string;
  geminiApiKey: string;
  geminiModel: string;
  // Video generation
  videoProvider: VideoAIProvider;
  lumaApiKey: string;
  lumaModel: string;
  /** The Google video model (Gemini Omni). Named for the Veo models it replaced, so saved settings still load. */
  veoModel: string;
}

export interface GridSettings {
  enabled: boolean;
  columns: number;
  rows: number;
  snapToGrid: boolean;
  snapToLayers: boolean;
}

export type ShaderQualityMode = 'full' | 'high' | 'medium' | 'low';

export const SHADER_QUALITY_MULTIPLIERS: Record<ShaderQualityMode, number> = {
  full: 1.0,
  high: 0.75,
  medium: 0.5,
  low: 0.25,
};

export interface UISettings {
  /** Mapping canvas zoom per wheel or pinch movement: 1 = normal, 0.25-3. */
  canvasZoomSpeed?: number;
  /** What a two-finger scroll does on the mapping canvas: zoom (mouse-wheel
   *  style) or pan (trackpad style). A pinch always zooms. */
  canvasScrollGesture?: 'zoom' | 'pan';
  colorScheme: ColorSchemeId;
  fluidQuality: FluidQualityMode;
  shaderQuality: ShaderQualityMode;
  gridSettings: GridSettings;
  /** VJ layout: false = controls left (default), true = controls right */
  vjLayoutReversed: boolean;
  /**
   * Safe Mode — add a confirmation prompt before destructive actions
   * (delete shader, delete clip, delete layer effect, etc.). For users
   * who move fast and accidentally nuke things. Default off; power
   * users opt-in via Settings → General.
   */
  safeMode: boolean;
  /**
   * Mouse warp-handle drag granularity. The mapping editor's corner /
   * edge handles snap drag positions to this pixel grid by default,
   * so projectionists can hit exact target pixels. '1px' is the
   * default — finest practical granularity for projection alignment
   * against physical surface edges. 'free' disables snap entirely
   * (the legacy behavior). 'sub' snaps to 0.5px for HiDPI work.
   * Step values are measured in PROJECT pixels (e.g. 1920×1080),
   * not container pixels — so a 1px nudge is exactly one output
   * pixel regardless of editor zoom. */
  warpDragGranularity: 'free' | 'sub' | '1px' | '5px' | '10px';
}

export type FluidQualityMode = 'live' | 'balanced' | 'quality';
export type GpuInstrumentQualityMode = 'auto' | 'low' | 'balanced' | 'high' | 'ultra';
/** How large 3D (Apparition) layers render live: `auto` scales by output size under the
 *  resolution governor; `full` always renders at native size. Exports are always native. */
export type ForgeRenderResolution = 'auto' | 'full';

export interface RecordingSettings {
  // Video format: 'webm-vp9', 'webm-vp8', 'mp4-h264'
  format: 'webm-vp9' | 'webm-vp8' | 'mp4-h264';
  // Video quality in bits per second
  videoBitrate: number;
  // Whether to auto-download recordings when stopped
  autoDownload: boolean;
  // Custom save directory handle (File System Access API)
  saveDirectoryHandle: FileSystemDirectoryHandle | null;
  // Display name for save directory
  saveDirectoryName: string;
  // Whether to include audio in recordings (from active audio source)
  includeAudio: boolean;
  // Audio bitrate in bits per second (default: 128000 = 128 kbps)
  audioBitrate: number;
  // Desktop recordings: the file the native recorder writes. H.264 MP4 by
  // default; ProRes / HAP (MOV) when the bundled FFmpeg can encode them.
  // ProRes 4444 and HAP Alpha keep transparency.
  nativeCodec?: 'h264' | 'prores_hq' | 'prores_4444' | 'hap' | 'hap_alpha';
}

/**
 * A single output slice — represents one projector/display in a multi-output setup.
 * Each slice crops a region of the master canvas and routes it to either a
 * texture-share sender (Spout / Syphon / NDI) or a dedicated fullscreen
 * Electron window on a physical display.
 */
export interface OutputSlice {
  projectorCalibration?: ProjectorCalibration;
  overlapBand?: OverlapBand;
  id: string;
  name: string;                // User-friendly label (e.g. "Left", "Center", "Right")
  enabled: boolean;
  // Source crop region (normalized 0-1 coordinates on the master canvas)
  cropX: number;               // 0-1, left edge of slice
  cropY: number;               // 0-1, top edge of slice
  cropW: number;               // 0-1, width of slice
  cropH: number;               // 0-1, height of slice
  /** Where this slice routes its pixels:
   *    'sender'  — Spout / Syphon / NDI (existing texture-share path).
   *    'display' — a dedicated borderless fullscreen Electron window
   *                on the display identified by `displayId`. The slice
   *                renders its crop+blend at the display's native
   *                resolution.
   *  New Screens start as 'display'. A Screen saved without the field
   *  (older settings and .gha files) is a sender, as it was then. */
  targetType?: 'sender' | 'display';
  /** How the render core draws this Screen. Absent or false: it samples the
   *  shared master picture (fast). true: it re-composites every layer at the
   *  Screen's own resolution (sharper when a small part of the canvas fills
   *  a large display, much heavier). 'auto': full detail only when the crop
   *  is magnified more than 1.5x. The core holds full detail back while the
   *  frame is over its GPU budget. */
  fullDetail?: boolean | 'auto';
  /** Electron `screen.getAllDisplays()` id when targetType === 'display'.
   *  Null/undefined means the slice falls back to sender output. */
  displayId?: number | null;
  /** The display `displayId` named when it was chosen. Windows can hand a
   *  re-plugged projector a new id, or its old id to another display; the
   *  fingerprint finds it again (see resolveStoredDisplay). */
  displayFingerprint?: DisplayFingerprint | null;
  /** Output transport. 'spout' / 'syphon' = platform-native local
   *  GPU texture share (Windows / macOS); 'ndi' = network device
   *  interface, cross-machine streaming. spoutName is reused as the
   *  sender name regardless of transport (the field's name is
   *  legacy from when only Spout was supported). */
  outputType?: 'spout' | 'syphon' | 'ndi';
  // Sender name for this slice (e.g. "ghostArcade-Left")
  spoutName: string;
  // Edge blending (per-slice, overlap widths as a fraction of the slice)
  edgeBlendLeft: number;       // 0-0.5
  edgeBlendRight: number;
  edgeBlendTop: number;
  edgeBlendBottom: number;
  /** Default S-curve power used when a per-edge gamma is unset. ~2.2
   *  matches sRGB encoding; bump toward 2.4–2.6 if the seam looks
   *  bright in the middle of the overlap (Paul Bourke piecewise
   *  formula — see src/lib/output/blendShader.ts). */
  edgeBlendGamma: number;
  /** Per-edge gamma overrides. Null/undefined falls back to
   *  edgeBlendGamma. Useful when one edge of the rig faces a
   *  different projector or screen material. */
  edgeBlendLeftGamma?: number;
  edgeBlendRightGamma?: number;
  edgeBlendTopGamma?: number;
  edgeBlendBottomGamma?: number;
  /** Black-level lift on the NON-overlap region of this slice. Real
   *  projectors emit some light at "black", so overlap zones look
   *  brighter than non-overlap even with a perfect alpha curve. Raise
   *  the floor of non-overlap pixels to match. Per-channel because
   *  projector black levels are rarely neutral. Typical: 0..0.05. */
  blackLevelR?: number;
  blackLevelG?: number;
  blackLevelB?: number;
  /** How far the black-level lift feathers into the blend zone.
   *  0 = hard step at the blend boundary, 1 = lift fades across the
   *  full blend width. Default 0.5 is a soft cosine roll-off. */
  blackLevelFeather?: number;
  // Color correction (per-slice)
  brightness: number;          // 0-2, default 1
  gamma: number;               // 0.2-5, default 1
  contrast: number;            // 0-2, default 1
  // Output rotation
  rotation: 0 | 90 | 180 | 270;

  // ─── Screen geometry (output-side warp) ───────────────────────────────
  // When `warpMode === 'rect'` (default) the screen's source region is
  // the rectangular crop above. 'corners' adds a 4-point quad warp on
  // top of that rect — useful for projector keystone correction.
  // 'mesh' is a per-cell bezier mesh for non-flat surfaces. Both modes
  // run in the GPU shader (blendRenderer.ts).
  //
  // These transforms are OUTPUT-SIDE — they apply after the editor's
  // composite, so a bumped projector can be realigned without touching
  // any layer or preset. The corners / mesh are sample positions on
  // the master canvas, normalized 0..1, that map to the projector's
  // unit quad (vUv 0..1 in the shader).
  warpMode?: 'rect' | 'corners' | 'mesh';
  /** Quad warp: 4 sample points on the master canvas. When omitted
   *  the four corners are derived from cropX/Y/W/H. */
  corners?: WarpCorners;
  /** Mesh warp: grid of sample points on the master canvas. */
  meshGrid?: MeshWarpGrid;

  // ─── Per-screen effect chain (deprecated) ─────────────────────────
  // Effects field retained for backward-compat with .gha files saved
  // during the brief Phase-3 window; the inspector no longer exposes
  // them and the renderer doesn't apply them. Will be removed in v2.
  effects?: Effect[];
  stageEffectId?: string | null;

  // ─── Output warp (projector-side distortion) ──────────────────────
  // Applied AFTER source sampling, BEFORE present. The operator's
  // "projector got bumped" rescue: warp the entire screen output
  // (every preset, every layer, all at once) to re-align with the
  // physical surface, without touching any per-layer warp.
  //
  // Coordinate space: corners / meshGrid points are normalized 0..1
  // in PROJECTOR space (the unit quad of what gets projected). The
  // shader inverse-bilinears through these to find the content UV
  // for each projector pixel — content stays bounded by the original
  // screen rectangle even when the warp pushes corners inward.
  outputWarp?: OutputWarp;

  // ─── Masks ───────────────────────────────────────────────────────
  // Polygon masks cut from THIS screen's frame, after its crop and warp
  // have been resolved (the same place edge blend runs). Points are
  // normalized 0..1 in the screen's own content space with y=0 at the
  // top, so a mask drawn around a doorway stays on the doorway when the
  // screen is corner-pinned or mesh-warped. Absent on files saved
  // before masks existed; migrateOutputSlice fills in an empty list.
  masks?: ScreenMask[];

  // ─── Source ──────────────────────────────────────────────────────
  /** When set, this Screen shows what that Map Sim projector must emit
   *  (the 3D model seen through its calibrated lens, with the content
   *  mapped onto it) instead of a slice of the master. Rendered by the
   *  native core on physical-display outputs. */
  mapSimProjectorId?: string | null;
  /** A mirror dome: this Screen shows the dome picture through a warp mesh
   *  (Paul Bourke's format, output/mirrorMesh.ts) instead of a slice of the
   *  master, for one projector bouncing off a spherical mirror. Kept with
   *  the project, so the mesh travels with the show. */
  mirrorMesh?: MirrorMesh | null;
  /** Use the mesh (false keeps it loaded but shows the slice as usual). */
  mirrorMeshEnabled?: boolean;
  /** One projector of a dome rig: where it is and where it aims inside the
   *  dome (output/domeMath.ts). The core traces its pixels onto the dome
   *  and blends it with the rig's other projectors, in place of a slice. */
  domeProjector?: DomeProjector | null;
}

/** One polygon mask on a Screen. See OutputSlice.masks for the
 *  coordinate space. */
export interface ScreenMask {
  id: string;
  name: string;
  enabled: boolean;
  /** Polygon vertices. An edge is straight unless the point it leaves has
   *  a `cpOut` or the point it reaches has a `cpIn` (absolute handle
   *  positions in the same space, as on layer custom shapes); then it is
   *  the cubic through those handles. Fewer than 3 renders nothing. */
  points: BezierPoint[];
  /** Edge softness 0..1 in screen units, ramping inward from the edge. */
  feather: number;
  /** false keeps the inside of the polygon, true cuts a hole instead.
   *  Normal masks keep the union of their insides; when a screen has
   *  only inverted masks the whole frame stays and the holes are cut. */
  invert: boolean;
}

/** Output warp — see OutputSlice.outputWarp for context. */
export interface OutputWarp {
  enabled: boolean;
  mode: 'corners' | 'mesh';
  /** Corners mode: 4 positions on the projector's unit quad. When
   *  identity (TL=0,0 / TR=1,0 / BL=0,1 / BR=1,1) the warp is a
   *  no-op even when `enabled: true`. */
  corners?: WarpCorners;
  /** Mesh mode: grid of projector-unit-quad control points. */
  meshGrid?: MeshWarpGrid;
}

/** Alias — the user-facing concept is "Screen" (one per projector or
 *  sender). The OutputSlice name is retained internally for backward
 *  compat with v1.x settings + .gha files; new code should reference
 *  `Screen`. They are the same shape. */
export type Screen = OutputSlice;

export function createDefaultSlice(id: string, name: string, spoutSuffix: string, cropX = 0, cropW = 1): OutputSlice {
  return {
    id,
    name,
    enabled: true,
    cropX,
    cropY: 0,
    cropW,
    cropH: 1,
    // A new Screen goes to a physical display (picked in the inspector).
    // As a sender, adding one on Windows started the slice-atlas window and
    // a second renderer before anyone had chosen to send anything.
    targetType: 'display',
    displayId: null,
    spoutName: `ghostArcade-${spoutSuffix}`,
    edgeBlendLeft: 0,
    edgeBlendRight: 0,
    edgeBlendTop: 0,
    edgeBlendBottom: 0,
    edgeBlendGamma: 2.2,
    blackLevelR: 0,
    blackLevelG: 0,
    blackLevelB: 0,
    blackLevelFeather: 0.5,
    brightness: 1,
    gamma: 1,
    contrast: 1,
    rotation: 0,
    warpMode: 'rect',
    effects: [],
    stageEffectId: null,
    outputWarp: { enabled: false, mode: 'corners' },
    masks: [],
  };
}

/** True when a mask would actually change the screen's output. */
export function screenMaskIsActive(mask: ScreenMask | null | undefined): boolean {
  return !!mask && mask.enabled !== false && Array.isArray(mask.points) && mask.points.length >= 3;
}

/** Bring a saved mask list to the current shape. Files from before masks
 *  existed have no list at all and come back empty; a damaged vertex is
 *  dropped rather than failing the whole screen. */
export function migrateScreenMasks(masks: unknown): ScreenMask[] {
  if (!Array.isArray(masks)) return [];
  return masks.map((m: any, index: number) => {
    const handle = (h: any): Point2D | undefined =>
      Number.isFinite(h?.x) && Number.isFinite(h?.y) ? { x: Number(h.x), y: Number(h.y) } : undefined;
    const points = Array.isArray(m?.points)
      ? m.points
          .filter((p: any) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
          .map((p: any) => {
            // Curve handles are optional; a damaged one leaves that side straight.
            const point: BezierPoint = { x: Number(p.x), y: Number(p.y) };
            const cpIn = handle(p.cpIn);
            const cpOut = handle(p.cpOut);
            if (cpIn) point.cpIn = cpIn;
            if (cpOut) point.cpOut = cpOut;
            return point;
          })
      : [];
    const feather = Number(m?.feather);
    return {
      id: typeof m?.id === 'string' && m.id ? m.id : `mask-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
      name: typeof m?.name === 'string' && m.name ? m.name : `Mask ${index + 1}`,
      enabled: m?.enabled !== false,
      points,
      feather: Number.isFinite(feather) ? Math.max(0, Math.min(1, feather)) : 0,
      invert: m?.invert === true,
    };
  });
}

/** Identity output-warp corners — the projector's unit quad untouched.
 *  When the user toggles "Output Warp" on, this is the starting state
 *  so flipping it on doesn't visually change anything; the operator
 *  drags the orange handles to introduce distortion. */
export function identityOutputCorners(): WarpCorners {
  return {
    topLeft:     { x: 0, y: 0 },
    topRight:    { x: 1, y: 0 },
    bottomLeft:  { x: 0, y: 1 },
    bottomRight: { x: 1, y: 1 },
  };
}

/** Identity output-warp mesh — a flat grid spanning the projector's
 *  unit quad. Used when flipping output warp into mesh mode. */
export function identityOutputMesh(rows = 5, cols = 5): MeshWarpGrid {
  const points: { x: number; y: number }[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: { x: number; y: number }[] = [];
    for (let c = 0; c < cols; c++) {
      row.push({ x: c / (cols - 1), y: r / (rows - 1) });
    }
    points.push(row);
  }
  return { rows, cols, points };
}

/** Build a 4-corner WarpCorners from a rect crop (master-canvas
 *  normalized coords). Used when the user flips warpMode from 'rect'
 *  to 'corners' so the quad starts visually identical to the rect
 *  and the operator can drag from there. */
export function cornersFromRect(s: { cropX: number; cropY: number; cropW: number; cropH: number }): WarpCorners {
  return {
    topLeft:     { x: s.cropX,           y: s.cropY },
    topRight:    { x: s.cropX + s.cropW, y: s.cropY },
    bottomLeft:  { x: s.cropX,           y: s.cropY + s.cropH },
    bottomRight: { x: s.cropX + s.cropW, y: s.cropY + s.cropH },
  };
}

/** Build a flat mesh grid (rows × cols control points) from a rect
 *  crop. The points start on a regular lattice spanning the rect;
 *  the operator drags individual ones to warp around obstacles. */
export function meshFromRect(
  s: { cropX: number; cropY: number; cropW: number; cropH: number },
  rows = 5,
  cols = 5,
): MeshWarpGrid {
  const points: { x: number; y: number }[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: { x: number; y: number }[] = [];
    for (let c = 0; c < cols; c++) {
      row.push({
        x: s.cropX + (s.cropW * c) / (cols - 1),
        y: s.cropY + (s.cropH * r) / (rows - 1),
      });
    }
    points.push(row);
  }
  return { rows, cols, points };
}

/** True when a master warp would actually change the output — i.e. it's
 *  enabled AND its geometry is non-identity. Enabling the warp without
 *  moving a handle is a no-op, so callers use this to avoid routing the
 *  output through the (costly) warp pass and to keep the zero-copy fast
 *  path until the operator actually warps something. */
export function masterWarpIsActive(warp?: OutputWarp | null): boolean {
  if (!warp?.enabled) return false;
  // Corners and mesh COMBINE (forward warp). Active if EITHER is
  // non-identity — a dragged corner quad OR a deformed mesh. Use an
  // epsilon (matching the mesh check below): a sub-pixel drag back toward
  // identity must read as identity again, else the warp pass stays
  // engaged forever and the zero-copy fast path is lost.
  const EPS = 1e-4;
  const c = warp.corners;
  const cornersWarped = !!c && (
    Math.abs(c.topLeft.x - 0) > EPS || Math.abs(c.topLeft.y - 0) > EPS ||
    Math.abs(c.topRight.x - 1) > EPS || Math.abs(c.topRight.y - 0) > EPS ||
    Math.abs(c.bottomLeft.x - 0) > EPS || Math.abs(c.bottomLeft.y - 1) > EPS ||
    Math.abs(c.bottomRight.x - 1) > EPS || Math.abs(c.bottomRight.y - 1) > EPS
  );
  if (cornersWarped) return true;
  const g = warp.meshGrid;
  // A Bezier handle bends the output without moving a point.
  if (meshGridHasTangents(g)) return true;
  if (g && g.rows >= 2 && g.cols >= 2) {
    for (let r = 0; r < g.rows; r++) {
      for (let cc = 0; cc < g.cols; cc++) {
        const p = g.points[r]?.[cc];
        if (!p) continue;
        if (Math.abs(p.x - cc / (g.cols - 1)) > 1e-4 || Math.abs(p.y - r / (g.rows - 1)) > 1e-4) return true;
      }
    }
  }
  return false;
}

/** Migrate an OutputSlice loaded from older settings/.gha files to
 *  the current shape. Idempotent — running it on an already-current
 *  slice returns it unchanged. */
export function migrateOutputSlice(s: Partial<OutputSlice> & { id: string }): OutputSlice {
  return {
    id: s.id,
    name: s.name ?? 'Slice',
    enabled: s.enabled ?? true,
    projectorCalibration: s.projectorCalibration,
    overlapBand: s.overlapBand,
    cropX: s.cropX ?? 0,
    cropY: s.cropY ?? 0,
    cropW: s.cropW ?? 1,
    cropH: s.cropH ?? 1,
    targetType: s.targetType ?? 'sender',
    displayId: s.displayId ?? null,
    ...(s.displayFingerprint ? { displayFingerprint: s.displayFingerprint } : {}),
    outputType: s.outputType,
    spoutName: s.spoutName ?? `ghostArcade-${s.name ?? 'Slice'}`,
    edgeBlendLeft: s.edgeBlendLeft ?? 0,
    edgeBlendRight: s.edgeBlendRight ?? 0,
    edgeBlendTop: s.edgeBlendTop ?? 0,
    edgeBlendBottom: s.edgeBlendBottom ?? 0,
    edgeBlendGamma: s.edgeBlendGamma ?? 2.2,
    edgeBlendLeftGamma: s.edgeBlendLeftGamma,
    edgeBlendRightGamma: s.edgeBlendRightGamma,
    edgeBlendTopGamma: s.edgeBlendTopGamma,
    edgeBlendBottomGamma: s.edgeBlendBottomGamma,
    blackLevelR: s.blackLevelR ?? 0,
    blackLevelG: s.blackLevelG ?? 0,
    blackLevelB: s.blackLevelB ?? 0,
    blackLevelFeather: s.blackLevelFeather ?? 0.5,
    brightness: s.brightness ?? 1,
    gamma: s.gamma ?? 1,
    contrast: s.contrast ?? 1,
    rotation: s.rotation ?? 0,
    warpMode: s.warpMode ?? 'rect',
    corners: s.corners,
    meshGrid: s.meshGrid,
    effects: s.effects ?? [],
    stageEffectId: s.stageEffectId ?? null,
    // Output warp — projector-side distortion. Defaults to disabled
    // so legacy slices behave unchanged.
    outputWarp: s.outputWarp ?? { enabled: false, mode: 'corners' },
    masks: migrateScreenMasks(s.masks),
    mapSimProjectorId: typeof s.mapSimProjectorId === 'string' && s.mapSimProjectorId ? s.mapSimProjectorId : null,
    mirrorMesh: isStoredMirrorMesh(s.mirrorMesh) ? s.mirrorMesh : null,
    mirrorMeshEnabled: s.mirrorMeshEnabled !== false,
    domeProjector: s.domeProjector && typeof s.domeProjector === 'object' ? domeProjectorOf(s.domeProjector) : null,
  };
}

/** A saved mirror mesh worth keeping: the fields the core needs, consistent. */
function isStoredMirrorMesh(mesh: any): mesh is MirrorMesh {
  return !!mesh && typeof mesh === 'object' && typeof mesh.id === 'string'
    && Number.isInteger(mesh.cols) && Number.isInteger(mesh.rows)
    && Array.isArray(mesh.nodes) && mesh.nodes.length === mesh.cols * mesh.rows * 5;
}

export interface OutputSettings {
  // Spout output (Windows only — shares GPU textures between apps)
  spoutEnabled: boolean;
  spoutName: string; // Legacy single-sender name (used when slices empty)
  spoutResolution: '1080p' | '4K' | '720p' | 'WUXGA' | 'WXGA' | 'custom' | 'match' | 'output';
  customWidth: number;
  customHeight: number;
  // Output window state (not persisted — runtime only)
  outputWindowOpen: boolean;
  /*
   * Which physical display each output surface opens on.
   *
   * null means "auto": claim the first non-primary display nothing else has
   * taken. Every surface used to resolve `allDisplays.find(d => d.id !==
   * primary.id)` independently, so with a projector AND a monitor all three
   * landed on whichever the OS listed first and stacked on top of each other.
   *
   * Display ids are not stable across replug, so a stored id that no longer
   * exists falls back to auto rather than opening nothing.
   */
  displayAssignments: {
    liveOutput: number | 'windowed' | null;
    stageSim: number | 'windowed' | null;
    mapSim: number | 'windowed' | null;
  };
  // Projection controls
  blackout: boolean;
  testPattern: string;
  // Legacy single-output edge blending (used when slices empty)
  edgeBlendLeft: number;
  edgeBlendRight: number;
  edgeBlendTop: number;
  edgeBlendBottom: number;
  edgeBlendGamma: number;
  // Legacy single-output color correction
  brightness: number;
  gamma: number;
  contrast: number;
  // Multi-output slices (overrides legacy single-output when non-empty)
  slices: OutputSlice[];
  /** Master-canvas resolution — the "virtual canvas" all slices crop
   *  from. Convention: set this to the
   *  union of the physical outputs minus their overlap regions, e.g.
   *  for four 1920×1080 projectors with 15% horizontal overlap →
   *  ~6528×1080. The editor composites at the editor canvas size; the
   *  slice extractor scales the composite to masterCanvas before
   *  cropping, so each slice is a pixel-accurate window into the
   *  master regardless of editor zoom. Optional + defaults to
   *  1920×1080 so legacy projects work unchanged. */
  masterCanvasWidth: number;
  masterCanvasHeight: number;
  // ── Output-window display transforms ────────────────────────────────────
  // These ONLY affect the dedicated output window (second-display projection).
  // They live in settings so they auto-broadcast via the BroadcastChannel
  // sync, applied via CSS on the output canvas (zero render cost — runs on
  // the GPU compositor). Not persisted across sessions because they're
  // typically per-venue.
  outputRotation: 0 | 90 | 180 | 270;
  outputCropX: number;       // 0..0.9
  outputCropY: number;       // 0..0.9
  outputCropWidth: number;   // 0.1..1
  outputCropHeight: number;  // 0.1..1
  outputShowCursor: boolean; // crosshair overlay on output window
  /** Cursor style preset. Each renders differently:
   *    crosshair  — + shape with center gap
   *    circle     — hollow circle (good for finding things at a distance)
   *    dot        — filled small dot (minimal interference with content)
   *    reticle    — + with center gap + outer ring (sniper scope)
   *    fullscreen — vertical + horizontal lines spanning the whole canvas
   *                 (alignment work — every pixel of the cursor's row/col
   *                 is visible) */
  outputCursorStyle: 'crosshair' | 'circle' | 'dot' | 'reticle' | 'fullscreen';
  /** Cursor diameter in pixels (CSS px on the output window).
   *  16-128 reasonable. Smaller for macro projects. */
  outputCursorSize: number;
  /** Stroke thickness in pixels. 1 for hairline (macro projects),
   *  4+ for high-visibility VJ output. Affects all styles. */
  outputCursorThickness: number;
  /** Cursor colour (hex string e.g. #ffffff). */
  outputCursorColor: string;
  /** Cursor opacity 0..1. */
  outputCursorOpacity: number;
  // Dome projection
  domeEnabled: boolean;
  domeMode: 'angular' | 'stereographic' | 'orthographic' | 'equirectangular';
  domeFOV: number;           // degrees (90-360)
  domeRotation: number;      // degrees (0-360)
  domeTilt: number;          // degrees (-90 to 90)
  domeOffsetX: number;       // -1 to 1
  domeOffsetY: number;       // -1 to 1
  domeCurvature: number;     // 0 (flat) to 1 (full dome)
  domeTruncation: number;    // 0.5 to 1.0 (fraction of circle)
  /** What the canvas is to the dome (see output/domeMath.ts). Absent on
   *  older settings: read through domeSourceOf, which takes the old
   *  'equirectangular' mode as a panorama. domeMode is then only the lens. */
  domeSource?: 'flat' | 'panorama' | 'domemaster';
  /** Flat view: its width in degrees. Domemaster canvas: its fisheye angle. */
  domeSourceAngle?: number;
  /** Panorama: the elevation (degrees) of the canvas's bottom and top
   *  edges, and how far round the dome it reaches. */
  domePanoBottom?: number;
  domePanoTop?: number;
  domePanoSpan?: number;
  /** Panorama all the way round: how much of the canvas width (0..0.3)
   *  fades its right edge into its left, for content not made to wrap.
   *  0 (the default) for a true 360 equirectangular picture, whose edges
   *  already meet. */
  domePanoSeam?: number;
  /** Draw the dome grid (elevation rings, azimuth spokes, front) on every dome output. */
  domeGrid?: boolean;
  /** Dome projectors' overlap blend: how far in from a projector's edge
   *  its share rises to full (in half frames), and the gamma undone so
   *  the shares add up on the dome. */
  domeBlendWidth?: number;
  domeBlendGamma?: number;
  // ─── Global master warp ───────────────────────────────────────────────
  // A single output-side warp applied to the ENTIRE master canvas before
  // it reaches any transport — the main output window (WebGPU shared-
  // texture OR WebRTC fallback) AND the senders. Per-Screen warp targets
  // one slice; this corrects the whole composite at once (the operator's
  // global keystone / surface-align rescue). Identity corners ⇒ visual
  // no-op even when enabled. Applied editor-side on a dedicated capture
  // canvas (see outputComposite.ts) so both output transports carry
  // already-warped pixels — a single source of truth, no per-window code.
  masterWarp?: OutputWarp;
}

export type DefaultLayerShader = 'crosshair' | 'grid' | 'outline' | 'testpattern' | 'none';

export const DEFAULT_LAYER_SHADERS: { id: DefaultLayerShader; label: string }[] = [
  { id: 'crosshair', label: 'Center Crosshair' },
  { id: 'grid', label: 'Simple Grid' },
  { id: 'outline', label: 'Blue Outline' },
  { id: 'testpattern', label: 'Test Pattern' },
  { id: 'none', label: 'Blank (No Shader)' },
];

/**
 * Renderer transition and diagnostic flags.
 *
 * These still live under `experimental` in persisted settings so older
 * installs migrate cleanly, but several of them are now production controls:
 * native core output is the v2 target route. The schema keeps the older
 * transport flags so 1.9-era settings load cleanly, but native-only desktop
 * builds force them off in `enforceNativeEngineOnly()`.
 */
export interface ExperimentalSettings {
  /** S4 pilot: enable the WebGPU + TSL particle-flow effect.
   *  Default false. Production users never see this; only enabled
   *  via the dev preferences panel + a machine that passes
   *  `webgpuCapability.probeWebGPU()`. */
  webgpuPilot: boolean;
  /** Output-window pixel transport mode. When false (default) the
   *  visible output window runs the legacy SpoutOutputApp full
   *  renderer (Pro v0.6.0 baseline — has its own decoders, state-sync,
   *  and the well-known cross-window drift / drag-freeze limitations).
   *  When true, the output window mounts OutputDisplayApp: a
   *  presentation-only `<video srcObject>` fed by the editor's
   *  `canvas.captureStream(60)` over a same-process WebRTC peer.
   *
   *  Superseded in native-only desktop builds. Remains in the schema for
   *  loading older settings and non-native diagnostic builds.
   */
  outputWebRTC: boolean;

  /** Editor VideoFrame bridge for non-native diagnostic builds. Native-only
   *  desktop mode disables it because the editor preview must be the core's
   *  single composite, not a browser-rendered copy. */
  editorWebGPU: boolean;

  /** Zero-copy GPU output transport for non-native diagnostic builds.
   *
   *  When true (default), the visible output window mounts
   *  OutputSharedTextureDisplayApp: a WebGPU presenter that receives
   *  VideoFrames from the editor via a cross-process MessagePort
   *  (set up by main.js as a MessageChannelMain) and binds them via
   *  `device.importExternalTexture({source: videoFrame})` for true
   *  zero-copy, GPU-resident sampling on a fullscreen quad. Editor
   *  side runs MediaStreamTrackProcessor on `canvas.captureStream(60)`
   *  to read GPU-backed VideoFrames and ships them through the port.
   *
   *  Why this beats the WebRTC escape hatch:
   *    - No encode/decode (WebRTC introduces VP9/H264 round-trip,
   *      ~5-15ms latency + lossy compression at low bitrates)
   *    - No format conversion (importExternalTexture binds the
   *      GpuMemoryBuffer directly; WebRTC always lands in YUV420
   *      and re-converts on display)
   *    - True 4K60 with no quality drop on degraded encoders
   *    - Multi-output ready: each presenter window calls
   *      importExternalTexture on its own MessagePort, no extra cost
   *    - Native compositor — modern Chromium media+WebGPU pipeline IS
   *      what native apps build in C++. We just consume it through web
   *      APIs.
   *
   *  Native-only desktop builds force this off; output comes from the
   *  Rust/wgpu core or stays unavailable.
   *
   *  Health monitoring: each VideoFrame's `format` field is logged on
   *  the first 5 frames; `'NV12'` / `'I420'` indicate GPU-backed
   *  zero-copy, `'BGRA'` indicates Chromium fell back to CPU readback.
   *  The output's health badge surfaces this so the operator can spot
   *  a degraded link mid-show. */
  outputZeroCopy: boolean;
  /** Route the visible output command to the Rust/wgpu render core's
   *  managed window. This is the v2.0 desktop output transport. */
  outputNativeCore: boolean;
  /**
   * Allow the legacy `gpuEffectRunner` CPU-readback bridge to run in the
   * comparison renderer when the user has a WebGPU effect (e.g. `gpuFluidSim`)
   * in their layer's effect chain.
   *
   * Native v2 always ignores this bridge. If an effect cannot be expressed
   * as a native graph/effect-pass, it should be disabled or ported rather
   * than mirrored through CPU pixels.
   *
   * When ON with native output disabled: mid-chain WebGPU effects work as
   * before, paying the CPU-readback cost.
   */
  allowMidChainGpuEffects: boolean;
}

/**
 * Performance settings — user-facing knobs to dial in the editor for
 * weaker hardware. Defaults match the historical full-quality
 * behaviour. All apply at runtime by reading the live store value at
 * the relevant hot path. Output Stream changes apply when the output
 * window opens.
 */
export interface PerformanceSettings {
  previewMaxDim: number;
  previewFrameRate: 60 | 30 | 15;
  /** Internal budget tier for WebGPU instrument layers. `auto` follows
   *  the device caps plus the adaptive live governor; fixed tiers keep
   *  counts/grid sizes stable for predictable show operation. */
  gpuInstrumentQuality: GpuInstrumentQualityMode;
  /** Live render size of 3D (Apparition) layers (unset: auto). */
  forgeRenderResolution?: ForgeRenderResolution;
  /** Memory the playing videos' decoded frames may use, in MB. 0 = automatic:
   *  a quarter of the GPU's memory (512 MB to 8 GB), chosen by the render core. */
  videoMemoryMb: number;
  outputFrameRate: 60 | 30 | 24;
  outputMaxBitrate: number;
  outputDegradationPreference: 'maintain-resolution' | 'maintain-framerate' | 'balanced';
  outputCodecPreference: 'auto' | 'h264' | 'vp8';
  editorMaxFps: 0 | 30 | 60;
  stage3DFrameRate: 60 | 45 | 30 | 24;
  /**
   * Use the WebGL2 instanced renderer for the Light Painting layer.
   * Default true. Falls back to the legacy Canvas2D renderer
   * automatically if WebGL2 init fails on the user's hardware.
   *
   * The WebGL2 path renders all stamps for a stroke in a single
   * instanced draw call and bakes finished strokes into a persistent
   * framebuffer, so completed strokes stop costing per-frame work.
   * Roughly 5-10× faster than the Canvas2D rasteriser at the same
   * stamp count + brush size.
   */
  useWebGL2LightPainting: boolean;
}

/** Where new layers land in the project's layer list when added in
 *  mapping mode. 'top' = top of the list (legacy default, renders on
 *  top of everything). 'bottom' = end of the list. 'aboveActive' /
 *  'belowActive' = relative to the currently-selected layer. */
export type NewLayerPlacement = 'top' | 'aboveActive' | 'belowActive' | 'bottom';

export interface AppSettings {
  recording: RecordingSettings;
  output: OutputSettings;
  ui: UISettings;
  ai: AISettings;
  defaultLayerShader: DefaultLayerShader;
  newLayerPlacement: NewLayerPlacement;
  experimental: ExperimentalSettings;
  performance: PerformanceSettings;
}

// Ghost Arcade 2.0 native branch policy. The old renderer flags remain in the
// schema so older projects/settings load cleanly, but the desktop app no
// longer exposes or honors legacy renderer routes while this is true.
export const NATIVE_ENGINE_ONLY = true;

function enforceNativeEngineOnly(settings: AppSettings): AppSettings {
  if (!NATIVE_ENGINE_ONLY || !isDesktopApp) return settings;
  return {
    ...settings,
    experimental: {
      ...settings.experimental,
      outputNativeCore: true,
      outputZeroCopy: false,
      outputWebRTC: false,
      editorWebGPU: false,
      allowMidChainGpuEffects: false,
    },
  };
}

// Check which formats are supported by this browser
export function getSupportedFormats(): { id: string; label: string; mimeType: string; supported: boolean }[] {
  const formats = [
    { id: 'webm-vp9', label: 'WebM (VP9), best quality', mimeType: 'video/webm;codecs=vp9' },
    { id: 'webm-vp8', label: 'WebM (VP8), good compatibility', mimeType: 'video/webm;codecs=vp8' },
    { id: 'mp4-h264', label: 'MP4 (H.264), plays everywhere', mimeType: 'video/mp4;codecs=avc1.424028' },
  ];

  return formats.map(f => ({
    ...f,
    supported: typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(f.mimeType)
  }));
}

// Get the MIME type for a format ID
export function getMimeType(formatId: string): string {
  const formats: Record<string, string> = {
    'webm-vp9': 'video/webm;codecs=vp9',
    'webm-vp8': 'video/webm;codecs=vp8',
    'mp4-h264': 'video/mp4;codecs=avc1.424028',
  };
  return formats[formatId] || 'video/webm';
}

// Get file extension for a format
export function getFileExtension(formatId: string): string {
  if (formatId.startsWith('mp4')) return 'mp4';
  return 'webm';
}

// Default settings
/**
 * The output stage: every setting that changes what the composition looks
 * like on the way out.
 *
 * Deliberately excludes how this machine is plugged in — display assignments,
 * output window state, output resolution, Spout sender wiring, cursor
 * preferences. Clearing those breaks a rig that is already working: the output
 * lands on the wrong monitor, or a downstream app listening for a Spout name
 * goes quiet. They are not decisions a project made.
 *
 * One list, used by capture, apply and the new-project reset, so the three
 * cannot disagree about what "the screen setup" means.
 */
export const OUTPUT_STAGE_KEYS = [
  'slices',
  'masterCanvasWidth',
  'masterCanvasHeight',
  'masterWarp',
  'blackout',
  'testPattern',
  'domeEnabled',
  'domeMode',
  'domeFOV',
  'domeRotation',
  'domeTilt',
  'domeOffsetX',
  'domeOffsetY',
  'domeCurvature',
  'domeTruncation',
  'domeSource',
  'domeSourceAngle',
  'domePanoBottom',
  'domePanoTop',
  'domePanoSpan',
  'domePanoSeam',
  'domeGrid',
  'domeBlendWidth',
  'domeBlendGamma',
  'outputRotation',
  'outputCropX',
  'outputCropY',
  'outputCropWidth',
  'outputCropHeight',
  'edgeBlendLeft',
  'edgeBlendRight',
  'edgeBlendTop',
  'edgeBlendBottom',
  'edgeBlendGamma',
  'brightness',
  'contrast',
  'gamma',
] as const satisfies readonly (keyof OutputSettings)[];

/** A saved output stage. Partial because a setup saved by an older build
 *  will not carry settings added since. */
export type OutputStageSnapshot = Partial<Record<(typeof OUTPUT_STAGE_KEYS)[number], unknown>>;
export type OutputStageKey = (typeof OUTPUT_STAGE_KEYS)[number];

/**
 * Live-performance switches in the output stage. They are never saved with a
 * project or restored from one: opening a project must not black out the
 * output or put a test pattern on it.
 */
export const OUTPUT_LIVE_KEYS = ['blackout', 'testPattern'] as const satisfies readonly OutputStageKey[];

/**
 * The output stage a project saves and restores: everything but the live
 * switches. The Screens, the master canvas and the Master Warp are saved in
 * their own fields (outputSlices, outputMasterCanvasWidth/Height,
 * outputMasterWarp); the rest (dome, output rotation and crop, the
 * single-output edge blend and the output grade) under
 * project.outputSettings. Those used to stay in this machine's settings, so
 * a project reopened with whatever dome or rotation the last one had left.
 */
export const PROJECT_OUTPUT_KEYS = OUTPUT_STAGE_KEYS.filter(
  (key): key is Exclude<OutputStageKey, (typeof OUTPUT_LIVE_KEYS)[number]> =>
    !(OUTPUT_LIVE_KEYS as readonly string[]).includes(key),
);
export const PROJECT_OUTPUT_SETTING_KEYS = PROJECT_OUTPUT_KEYS.filter(
  (key) => key !== 'slices' && key !== 'masterCanvasWidth' && key !== 'masterCanvasHeight' && key !== 'masterWarp',
);

/**
 * The part of the output stage that undo covers: the Screens (crop, warp,
 * masks, grade, blend) and the Master Warp, the geometry an operator
 * drags on the canvas. Blackout and the test pattern are live-performance
 * switches and stay out, so an undo can never flip a blackout; so do the
 * dome and output grade, which are set, not sculpted.
 */
export const OUTPUT_HISTORY_KEYS = ['slices', 'masterWarp'] as const satisfies readonly (typeof OUTPUT_STAGE_KEYS)[number][];

function createDefaultSettings(): AppSettings {
  // Find best supported format
  const supported = getSupportedFormats().filter(f => f.supported);
  const defaultFormat = supported.find(f => f.id === 'webm-vp9')?.id
    || supported.find(f => f.id === 'webm-vp8')?.id
    || 'webm-vp8';

  return enforceNativeEngineOnly({
    recording: {
      format: defaultFormat as RecordingSettings['format'],
      videoBitrate: 5000000, // 5 Mbps
      autoDownload: true,
      saveDirectoryHandle: null,
      saveDirectoryName: 'Downloads (default)',
      includeAudio: true,
      audioBitrate: 128000, // 128 kbps
      nativeCodec: 'h264',
    },
    output: {
      spoutEnabled: false,
      spoutName: 'ghostArcade',
      spoutResolution: 'match' as const,
      customWidth: 1920,
      customHeight: 1080,
      outputWindowOpen: false,
      displayAssignments: {
        liveOutput: null,
        stageSim: null,
        mapSim: null,
      },
      blackout: false,
      testPattern: 'none',
      edgeBlendLeft: 0,
      edgeBlendRight: 0,
      edgeBlendTop: 0,
      edgeBlendBottom: 0,
      edgeBlendGamma: 2.2,
      brightness: 1,
      gamma: 1,
      contrast: 1,
      slices: [],
      masterCanvasWidth: 1920,
      masterCanvasHeight: 1080,
      // Output-window display transforms (CSS-applied on output canvas)
      outputRotation: 0,
      outputCropX: 0,
      outputCropY: 0,
      outputCropWidth: 1,
      outputCropHeight: 1,
      outputShowCursor: false,
      outputCursorStyle: 'crosshair',
      outputCursorSize: 28,
      outputCursorThickness: 2,
      outputCursorColor: '#ffffff',
      outputCursorOpacity: 0.85,
      // Dome projection defaults
      domeEnabled: false,
      domeMode: 'angular',
      domeFOV: 180,
      domeRotation: 0,
      domeTilt: 0,
      domeOffsetX: 0,
      domeOffsetY: 0,
      domeCurvature: 1.0,
      domeTruncation: 1.0,
      // A new dome wraps a panorama round it; settings and projects from
      // before domeSource existed keep their look (withDomeSource).
      domeSource: 'panorama',
      domeSourceAngle: 90,
      domePanoBottom: 0,
      domePanoTop: 90,
      domePanoSpan: 360,
      domePanoSeam: 0,
      domeGrid: false,
      domeBlendWidth: 0.25,
      domeBlendGamma: 2.2,
      // Global master warp — off + identity by default so existing
      // projects present an un-warped composite exactly as before.
      masterWarp: { enabled: false, mode: 'corners' },
    },
    ui: {
      colorScheme: 'midnight-coral', // Default to new dark coral theme
      fluidQuality: 'live',
      shaderQuality: 'full',
      gridSettings: {
        enabled: false,
        columns: 12,
        rows: 12,
        snapToGrid: false,
        snapToLayers: true,
      },
      vjLayoutReversed: false,
      warpDragGranularity: '1px',
      safeMode: false,
    },
    ai: {
      shaderProvider: 'claude',
      claudeApiKey: '',
      claudeModel: DEFAULT_CLAUDE_MODEL,
      geminiApiKey: '',
      geminiModel: DEFAULT_GEMINI_MODEL,
      videoProvider: 'veo',
      lumaApiKey: '',
      lumaModel: DEFAULT_LUMA_MODEL,
      // The Google video model. The key keeps its old name so saved settings load.
      veoModel: DEFAULT_OMNI_MODEL,
    },
    defaultLayerShader: 'grid',
    // Default 'top' matches legacy behavior (new layers prepended).
    newLayerPlacement: 'top',
    experimental: {
      // S4 pilot. Off by default. Enabling requires both the user
      // toggle in dev preferences AND `webgpuCapability.probeWebGPU()`
      // succeeding — neither alone unlocks the pilot.
      webgpuPilot: false,
      // Non-native diagnostic transport only. Native-only desktop builds
      // force this off through enforceNativeEngineOnly().
      outputWebRTC: false,
      // Non-native diagnostic transport only. Native-only desktop builds
      // force this off through enforceNativeEngineOnly().
      outputZeroCopy: false,
      // Native render-core managed output. This is the v2.0 desktop path.
      outputNativeCore: true,
      // Non-native diagnostic bridge only. Native-only desktop builds
      // force this off so preview pixels come from the core composite.
      editorWebGPU: false,
      // Legacy comparison-only CPU-readback bridge (gpuEffectRunner).
      // Native v2 ignores this even if a saved project has it enabled.
      allowMidChainGpuEffects: false,
    },
    performance: {
      // Defaults match the historical full-quality behaviour. Users on
      // weak hardware step these down via Settings → Performance.
      previewMaxDim: 0,               // 0 = no cap (match main canvas)
      previewFrameRate: 60,
      gpuInstrumentQuality: 'auto',
      forgeRenderResolution: 'auto',
      videoMemoryMb: 0,
      outputFrameRate: 60,
      outputMaxBitrate: 80_000_000,   // 80 Mbps
      outputDegradationPreference: 'maintain-resolution',
      outputCodecPreference: 'auto',
      editorMaxFps: 0,                // 0 = uncapped (match rAF / refresh rate)
      stage3DFrameRate: 30,           // external Stage 3D view renders its own compositor
      useWebGL2LightPainting: true,   // WebGL2 instanced renderer ON by default
    },
  });
}

// Local storage key
const STORAGE_KEY = 'ghost-arcade_settings';
const APP_VERSION_KEY = 'ill_app_version';
// Bump this whenever stale localStorage may break the new build.
// Any mismatch clears problematic caches on startup.
// 0.3.10 bump: clears stale renderer/output state after native compositor
// fixes while keeping the v2 native managed output path enabled for testing.
const CURRENT_APP_VERSION = '0.3.10';

/**
 * Clear known-problematic localStorage on version change so a fresh install
 * of a new version can't be bricked by stale data from an older version.
 * Keeps user-owned data (saved presets, API keys, AI settings) — only wipes
 * runtime/cache state that's tied to internal implementation details.
 */
function runVersionMigration(): { versionChanged: boolean } {
  try {
    const stored = localStorage.getItem(APP_VERSION_KEY);
    if (stored === CURRENT_APP_VERSION) return { versionChanged: false };
    console.log('[migration] app version changed', stored, '→', CURRENT_APP_VERSION, '— clearing stale caches');

    // SynthVision Performer: clear session cache + shader cache that captured
    // old clip assignments / ISF shader snapshots. User presets live in a
    // different key and are NOT wiped.
    try { localStorage.removeItem('sv_session_cache'); } catch {}
    try { sessionStorage.removeItem('sv_session_cache'); } catch {}
    try { localStorage.removeItem('sv_isf_shader_cache'); } catch {}
    try { localStorage.removeItem('sv_keyboard_state'); } catch {}

    // Clear VJ clip launcher runtime state (stale clip/layer references)
    try { localStorage.removeItem('vj_clip_launcher_state'); } catch {}
    try { localStorage.removeItem('vj_runtime_state'); } catch {}

    // Force-disable any latched output modes that could hide everything on
    // first launch of a new version (user reported blackout+test pattern
    // being stuck on after upgrade). Also reset stale defaultLayerShader
    // values — we changed the default from 'crosshair' to 'grid' in v0.3.6
    // but loadSettings() spreads parsed-after-defaults, so users who'd
    // already opened the app keep the legacy value forever.
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.output) {
          parsed.output.blackout = false;
          parsed.output.testPattern = 'none';
        }
        if (parsed.defaultLayerShader === 'crosshair' || parsed.defaultLayerShader == null) {
          parsed.defaultLayerShader = 'grid';
        }
        // v2 native renderer target: keep existing installs on the native
        // managed output path and disable comparison transports in this branch.
        parsed.experimental = {
          ...(parsed.experimental || {}),
          outputNativeCore: true,
          outputZeroCopy: false,
          outputWebRTC: false,
          editorWebGPU: false,
          allowMidChainGpuEffects: false,
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      }
    } catch {}

    localStorage.setItem(APP_VERSION_KEY, CURRENT_APP_VERSION);
    return { versionChanged: true };
  } catch (err) {
    console.warn('[migration] failed:', err);
    return { versionChanged: false };
  }
}

// Run migration BEFORE loading settings so stale output flags are cleared first
runVersionMigration();

// Load settings from localStorage
/**
 * Output settings saved before the dome had a canvas kind (domeSource)
 * carried it in domeMode: 'equirectangular' was meant as a panorama wrap,
 * every other mode looked up through a flat canvas. Give such a snapshot
 * the canvas kind it had, and leave domeMode only the lens. Snapshots that
 * already carry domeSource, or no dome at all, pass through unchanged.
 */
export function withDomeSource<T extends Record<string, unknown>>(output: T): T {
  if (!output || typeof output !== 'object' || 'domeSource' in output || !('domeMode' in output)) return output;
  const legacyPanorama = output.domeMode === 'equirectangular';
  return {
    ...output,
    domeSource: legacyPanorama ? 'panorama' : 'flat',
    ...(legacyPanorama ? { domeMode: 'angular' } : {}),
  };
}

/**
 * Saved AI settings without the keys nothing reads any more. The Replicate
 * key was stored unencrypted and has had no use, so it is dropped on load
 * and goes from storage at the next save.
 */
function withoutRetiredAiKeys(ai: unknown): Record<string, unknown> {
  if (!ai || typeof ai !== 'object') return {};
  const { replicateApiKey: _retired, ...rest } = ai as Record<string, unknown>;
  void _retired;
  return rest;
}

function loadSettings(): AppSettings {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      // Merge with defaults to handle new settings
      const defaults = createDefaultSettings();
      // Migrate legacy AI keys from individual localStorage entries
      const legacyClaude = localStorage.getItem('ai_claude_key') || '';
      const legacyGemini = localStorage.getItem('ai_gemini_key') || '';
      const legacyProvider = localStorage.getItem('ai_provider') || '';

      const settings = enforceNativeEngineOnly({
        ...defaults,
        ...parsed,
        recording: {
          ...defaults.recording,
          ...parsed.recording,
          // Can't restore directory handle from localStorage
          saveDirectoryHandle: null,
          saveDirectoryName: parsed.recording?.saveDirectoryName || 'Downloads (default)',
        },
        output: {
          ...defaults.output,
          ...withDomeSource(parsed.output ?? {}),
          // ── Projection-mapping setup is SESSION-SCOPED ──────────────
          // Slices (Screens), the master canvas size, and the master warp
          // are "the setup" — they travel with the .gha project file, not
          // localStorage. So they ALWAYS reset to defaults on launch; only
          // loading a project (layers.ts importProject) restores them.
          // This override comes AFTER `...parsed.output` deliberately, to
          // discard any stale per-launch copy.
          slices: [],
          masterCanvasWidth: defaults.output.masterCanvasWidth,
          masterCanvasHeight: defaults.output.masterCanvasHeight,
          masterWarp: { enabled: false, mode: 'corners' as const },
        },
        ui: {
          ...defaults.ui,
          ...parsed.ui,
          gridSettings: {
            ...defaults.ui.gridSettings,
            ...(parsed.ui?.gridSettings || {}),
          },
        },
        ai: {
          ...defaults.ai,
          ...withoutRetiredAiKeys(parsed.ai),
          // Migration: pull from old localStorage keys if new ai section doesn't have them
          claudeApiKey: parsed.ai?.claudeApiKey || legacyClaude || '',
          geminiApiKey: parsed.ai?.geminiApiKey || legacyGemini || '',
          shaderProvider: parsed.ai?.shaderProvider || (legacyProvider as ShaderAIProvider) || defaults.ai.shaderProvider,
          // A model the providers retired becomes its current replacement.
          ...restoreAIModelChoices(parsed.ai),
        },
        // S4: experimental flags. Spread defaults first so new
        // flags added in future sprints get merged in for users
        // with older saved settings.
        experimental: {
          ...defaults.experimental,
          ...(parsed.experimental || {}),
        },
        performance: {
          ...defaults.performance,
          ...(parsed.performance || {}),
        },
      });

      // Clean up legacy keys after migration
      if (legacyClaude) localStorage.removeItem('ai_claude_key');
      if (legacyGemini) localStorage.removeItem('ai_gemini_key');
      if (legacyProvider) localStorage.removeItem('ai_provider');

      // Defensive sanitization for output flags that can blank the entire
      // canvas if corrupted. A v0.3.5 init bug wrote testPattern: 'off'
      // (not a member of TestPatternType) into localStorage; downstream
      // Canvas.svelte fires drawTestPattern for any value !== 'none', so
      // 'off' painted the canvas pure black on every frame. Self-heal any
      // out-of-enum value (or non-boolean blackout) on every load.
      const VALID_TEST_PATTERNS = ['none', 'grid', 'crosshair', 'color-bars', 'white', 'gradient', 'checkerboard'];
      if (typeof settings.output?.testPattern !== 'string' || !VALID_TEST_PATTERNS.includes(settings.output.testPattern)) {
        settings.output.testPattern = 'none';
      }
      if (typeof settings.output?.blackout !== 'boolean') {
        settings.output.blackout = false;
      }

      // Apply the color scheme on load
      const scheme = getColorScheme(settings.ui.colorScheme);
      applyColorScheme(scheme);
      return settings;
    }
  } catch (err) {
    // The settings JSON got corrupted (browser crash mid-write, quota eviction
    // partial-write, disk flush failure, user manually edited localStorage).
    // Before: we silently reset to defaults — the user lost all their MIDI
    // mappings, keyboard presets, recording dir prefs, API keys, with no
    // indication beyond a console.warn that nobody sees.
    // Now: stash the corrupt string at `<key>.bak.<timestamp>` so it can be
    // hand-recovered or forensically inspected later, then fall through to
    // defaults. The backup only runs on actual corruption (parse throw),
    // not on clean first-run.
    console.error('Failed to load settings — stashing corrupt copy as backup:', err);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const ts = new Date().toISOString().replace(/[:.]/g, '-');
        localStorage.setItem(`${STORAGE_KEY}.corrupt.${ts}`, raw);
        // Keep a rotating pointer so the UI can surface a "your settings were
        // reset; backup at X" notice in a later pass.
        localStorage.setItem(`${STORAGE_KEY}.lastCorruption`, ts);
      }
    } catch {
      // localStorage might be full or blocked. Nothing more we can do.
    }
  }
  const defaults = enforceNativeEngineOnly(createDefaultSettings());
  // Apply default color scheme
  applyColorScheme(getColorScheme(defaults.ui.colorScheme));
  return defaults;
}

// Save settings to localStorage (with API key encryption)
// Settings setters stay synchronous for live controls; persistence is coalesced.
const settingsWriter = createCoalescedWriter<AppSettings, AppSettings>(async settings => {
  const normalized = enforceNativeEngineOnly(settings);
  return { ...normalized, recording: { ...normalized.recording, saveDirectoryHandle: null },
    ai: await persistApiKeys(normalized.ai) };
}, value => localStorage.setItem(STORAGE_KEY, JSON.stringify(value)),
error => console.warn('Failed to save settings:', error));

function saveSettings(settings: AppSettings) { settingsWriter.write(settings); }
export const flushSettings = () => settingsWriter.flush();
if (typeof window !== 'undefined') {
  window.addEventListener?.('pagehide', () => { void flushSettings(); });
  if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushSettings();
  });
}

import { encryptValue, decryptValue, isEncrypted, forgetKeyMaterial, hasKeyMaterial } from '../utils/crypto';
import { aiKeyVaultActive, emptyAiKeys, hasAnyAiKey, openAiKeyVault, pickAiKeys, storeAiKeys } from './aiKeyVault';

/**
 * The AI section as it is written to localStorage. In the desktop app the
 * keys are kept by the main process (aiKeyVault.ts) and left out here;
 * without a vault they are stored encrypted, as before.
 */
async function persistApiKeys(ai: AppSettings['ai']): Promise<AppSettings['ai']> {
  if (aiKeyVaultActive() && await storeAiKeys(ai)) return { ...ai, ...emptyAiKeys() };
  return encryptApiKeys(ai);
}

async function encryptApiKeys(ai: AppSettings['ai']): Promise<AppSettings['ai']> {
  const copy = { ...ai };
  if (copy.claudeApiKey && !isEncrypted(copy.claudeApiKey)) {
    copy.claudeApiKey = await encryptValue(copy.claudeApiKey);
  }
  if (copy.geminiApiKey && !isEncrypted(copy.geminiApiKey)) {
    copy.geminiApiKey = await encryptValue(copy.geminiApiKey);
  }
  if (copy.lumaApiKey && !isEncrypted(copy.lumaApiKey)) {
    copy.lumaApiKey = await encryptValue(copy.lumaApiKey);
  }
  return copy;
}

async function decryptApiKeys(ai: AppSettings['ai']): Promise<AppSettings['ai']> {
  const copy = { ...ai };
  if (copy.claudeApiKey && isEncrypted(copy.claudeApiKey)) {
    copy.claudeApiKey = await decryptValue(copy.claudeApiKey);
  }
  if (copy.geminiApiKey && isEncrypted(copy.geminiApiKey)) {
    copy.geminiApiKey = await decryptValue(copy.geminiApiKey);
  }
  if (copy.lumaApiKey && isEncrypted(copy.lumaApiKey)) {
    copy.lumaApiKey = await decryptValue(copy.lumaApiKey);
  }
  return copy;
}

// Create the store
function createSettingsStore() {
  const initial = loadSettings();
  const { subscribe, update } = writable<AppSettings>(initial);

  // API keys arrive asynchronously: from the main process's vault in the
  // desktop app (moving any localStorage copies there once, then dropping
  // them), otherwise decrypted from localStorage.
  void (async () => {
    let local = emptyAiKeys();
    try { local = pickAiKeys(await decryptApiKeys(initial.ai)); } catch { /* keys stay as-is */ }
    const vaulted = await openAiKeyVault(local);
    if (vaulted) {
      const leftovers = hasAnyAiKey(pickAiKeys(initial.ai)) || hasKeyMaterial();
      update(s => {
        const next = { ...s, ai: { ...s.ai, ...vaulted } };
        // Rewrite localStorage without the keys now the vault has them.
        if (leftovers) saveSettings(next);
        return next;
      });
      if (leftovers) {
        await flushSettings();
        // Only once nothing encrypted with it is left (a vault write that
        // failed falls back to the encrypted local copy).
        let saved = '';
        try { saved = localStorage.getItem(STORAGE_KEY) ?? ''; } catch { /* unreadable */ }
        if (!saved.includes('enc:v1:')) forgetKeyMaterial();
      }
    } else if (hasAnyAiKey(local)) {
      update(s => ({ ...s, ai: { ...s.ai, ...local } }));
    }
  })();

  return {
    subscribe,

    // Update recording settings
    setRecordingFormat(format: RecordingSettings['format']) {
      update(s => {
        const newSettings = {
          ...s,
          recording: { ...s.recording, format }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setVideoBitrate(bitrate: number) {
      update(s => {
        const newSettings = {
          ...s,
          recording: { ...s.recording, videoBitrate: bitrate }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setAutoDownload(enabled: boolean) {
      update(s => {
        const newSettings = {
          ...s,
          recording: { ...s.recording, autoDownload: enabled }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setNativeRecordingCodec(codec: NonNullable<RecordingSettings['nativeCodec']>) {
      update(s => {
        const newSettings = {
          ...s,
          recording: { ...s.recording, nativeCodec: codec }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setIncludeAudio(enabled: boolean) {
      update(s => {
        const newSettings = {
          ...s,
          recording: { ...s.recording, includeAudio: enabled }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    // Set save directory — uses Electron native dialog or File System Access API
    async pickSaveDirectory(): Promise<boolean> {
      try {
        // Electron: use native dialog via IPC
        if (isDesktopApp) {
          const result = await invoke<{ path: string; name: string } | null>('pick_directory');
          if (!result) return false; // User cancelled

          // Create a minimal handle-like object that supports getFileHandle + createWritable
          const dirPath = result.path;
          const dirName = result.name;
          const handle = {
            name: dirName,
            _path: dirPath,
            async getFileHandle(filename: string, _opts?: { create?: boolean }) {
              const filePath = dirPath + '/' + filename;
              return {
                async createWritable() {
                  const chunks: Blob[] = [];
                  return {
                    async write(data: Blob | ArrayBuffer | string) {
                      if (data instanceof Blob) chunks.push(data);
                      else if (data instanceof ArrayBuffer) chunks.push(new Blob([data]));
                      else chunks.push(new Blob([data]));
                    },
                    async close() {
                      const blob = new Blob(chunks);
                      const arrayBuf = await blob.arrayBuffer();
                      const base64 = btoa(String.fromCharCode(...new Uint8Array(arrayBuf)));
                      await invoke('save_file_binary', { path: filePath, base64Data: base64 });
                    },
                  };
                },
              };
            },
          };

          update(s => {
            const newSettings = {
              ...s,
              recording: {
                ...s.recording,
                saveDirectoryHandle: handle as any,
                saveDirectoryName: dirName,
                _saveDirectoryPath: dirPath,
              }
            };
            saveSettings(newSettings);
            return newSettings;
          });
          return true;
        }

        // Browser: File System Access API
        if (!('showDirectoryPicker' in window)) {
          alert('Your browser does not support folder selection. Recordings will be saved to Downloads.');
          return false;
        }

        const handle = await (window as any).showDirectoryPicker({
          mode: 'readwrite',
          startIn: 'documents',
        });

        update(s => {
          const newSettings = {
            ...s,
            recording: {
              ...s.recording,
              saveDirectoryHandle: handle,
              saveDirectoryName: handle.name,
            }
          };
          saveSettings(newSettings);
          return newSettings;
        });

        return true;
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          console.error('Failed to pick directory:', err);
        }
        return false;
      }
    },

    // Output settings
    setSpoutEnabled(enabled: boolean) {
      update(s => {
        const newSettings = {
          ...s,
          output: { ...s.output, spoutEnabled: enabled }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setSpoutName(name: string) {
      update(s => {
        const newSettings = {
          ...s,
          output: { ...s.output, spoutName: name }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setSpoutResolution(resolution: OutputSettings['spoutResolution']) {
      update(s => {
        const newSettings = {
          ...s,
          output: { ...s.output, spoutResolution: resolution }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    /** Assign an output surface to a display, or null to go back to auto. */
    setDisplayAssignment(
      surface: 'liveOutput' | 'stageSim' | 'mapSim',
      displayId: number | 'windowed' | null,
    ) {
      update((s) => {
        const next = {
          ...s,
          output: {
            ...s.output,
            displayAssignments: { ...s.output.displayAssignments, [surface]: displayId },
          },
        };
        saveSettings(next);
        return next;
      });
    },

    setOutputWindowOpen(open: boolean) {
      update(s => ({
        ...s,
        output: { ...s.output, outputWindowOpen: open }
      }));
      // Don't persist this — it's runtime-only state
    },

    clearSaveDirectory() {
      update(s => {
        const newSettings = {
          ...s,
          recording: {
            ...s.recording,
            saveDirectoryHandle: null,
            saveDirectoryName: 'Downloads (default)',
          }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    // UI settings
    setColorScheme(schemeId: ColorSchemeId) {
      const scheme = getColorScheme(schemeId);
      applyColorScheme(scheme);
      update(s => {
        const newSettings = {
          ...s,
          ui: { ...s.ui, colorScheme: schemeId }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setFluidQuality(mode: FluidQualityMode) {
      update(s => {
        const newSettings = {
          ...s,
          ui: { ...s.ui, fluidQuality: mode }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setShaderQuality(mode: ShaderQualityMode) {
      update(s => {
        const newSettings = {
          ...s,
          ui: { ...s.ui, shaderQuality: mode }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setVideoMemoryMb(mb: number) {
      update(s => {
        const newSettings = {
          ...s,
          performance: { ...s.performance, videoMemoryMb: Math.max(0, Math.round(Number(mb) || 0)) }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setForgeRenderResolution(mode: ForgeRenderResolution) {
      update(s => {
        const newSettings = {
          ...s,
          performance: { ...s.performance, forgeRenderResolution: mode }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setGpuInstrumentQuality(mode: GpuInstrumentQualityMode) {
      update(s => {
        const newSettings = {
          ...s,
          performance: { ...s.performance, gpuInstrumentQuality: mode }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    // Grid settings
    toggleGrid() {
      update(s => {
        const grid = s.ui.gridSettings || { enabled: false, columns: 12, rows: 12, snapToGrid: false, snapToLayers: true };
        const newSettings = {
          ...s,
          ui: { ...s.ui, gridSettings: { ...grid, enabled: !grid.enabled } }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    toggleSnap() {
      update(s => {
        const grid = s.ui.gridSettings || { enabled: false, columns: 12, rows: 12, snapToGrid: false, snapToLayers: true };
        const newSettings = {
          ...s,
          ui: { ...s.ui, gridSettings: { ...grid, snapToGrid: !grid.snapToGrid } }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    /** The status bar's Snap switch: points snap to other layers and the
     *  canvas edges. */
    toggleLayerSnap() {
      update(s => {
        const grid = s.ui.gridSettings || { enabled: false, columns: 12, rows: 12, snapToGrid: false, snapToLayers: true };
        const newSettings = {
          ...s,
          ui: { ...s.ui, gridSettings: { ...grid, snapToLayers: grid.snapToLayers === false } }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setGridDimensions(columns: number, rows: number) {
      update(s => {
        const grid = s.ui.gridSettings || { enabled: false, columns: 12, rows: 12, snapToGrid: false, snapToLayers: true };
        const newSettings = {
          ...s,
          ui: { ...s.ui, gridSettings: { ...grid, columns, rows } }
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    // AI settings
    setShaderProvider(provider: ShaderAIProvider) {
      update(s => {
        const newSettings = { ...s, ai: { ...s.ai, shaderProvider: provider } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setVideoProvider(provider: VideoAIProvider) {
      update(s => {
        const newSettings = { ...s, ai: { ...s.ai, videoProvider: provider } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setClaudeApiKey(key: string) {
      update(s => {
        const newSettings = { ...s, ai: { ...s.ai, claudeApiKey: key } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setClaudeModel(model: string) {
      update(s => {
        const newSettings = { ...s, ai: { ...s.ai, claudeModel: model } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setGeminiApiKey(key: string) {
      update(s => {
        const newSettings = { ...s, ai: { ...s.ai, geminiApiKey: key } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setGeminiModel(model: string) {
      update(s => {
        const newSettings = { ...s, ai: { ...s.ai, geminiModel: model } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setLumaApiKey(key: string) {
      update(s => {
        const newSettings = { ...s, ai: { ...s.ai, lumaApiKey: key } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setLumaModel(model: string) {
      update(s => {
        const newSettings = { ...s, ai: { ...s.ai, lumaModel: model } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setVeoModel(model: string) {
      update(s => {
        const newSettings = { ...s, ai: { ...s.ai, veoModel: model } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    // Global master warp — merge-patch so callers can set just
    // { enabled } or just { corners } without clobbering the rest.
    setMasterWarp(patch: Partial<OutputWarp>) {
      update(s => {
        const prev = s.output.masterWarp ?? { enabled: false, mode: 'corners' as const };
        const newSettings = {
          ...s,
          output: { ...s.output, masterWarp: { ...prev, ...patch } },
        };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    // Dome projection settings
    /**
     * Snapshot the output stage — everything that shapes the image, nothing
     * about how this computer is wired.
     */
    captureOutputStage(): OutputStageSnapshot {
      const out = get({ subscribe }).output as unknown as Record<string, unknown>;
      const snapshot: Record<string, unknown> = {};
      for (const key of OUTPUT_STAGE_KEYS) snapshot[key] = out[key];
      return structuredClone(snapshot) as OutputStageSnapshot;
    },

    /** The undoable part of the output stage (OUTPUT_HISTORY_KEYS). Not
     *  cloned: history serializes it on the spot. */
    captureOutputHistory(): OutputStageSnapshot {
      const out = get({ subscribe }).output as unknown as Record<string, unknown>;
      const snapshot: Record<string, unknown> = {};
      for (const key of OUTPUT_HISTORY_KEYS) snapshot[key] = out[key];
      return snapshot as OutputStageSnapshot;
    },

    /** Apply a snapshot taken by captureOutputStage. */
    applyOutputStage(stored: OutputStageSnapshot) {
      const snapshot = withDomeSource(stored as Record<string, unknown>) as OutputStageSnapshot;
      update(s => {
        const output = { ...s.output } as unknown as Record<string, unknown>;
        for (const key of OUTPUT_STAGE_KEYS) {
          // Only keys the snapshot actually carries, so a setup saved before a
          // new setting existed leaves that setting alone rather than
          // blanking it to undefined.
          if (key in snapshot) output[key] = structuredClone((snapshot as any)[key]);
        }
        const next = { ...s, output } as unknown as AppSettings;
        saveSettings(next);
        return next;
      });
    },

    /** The output settings a project saves as project.outputSettings
     *  (PROJECT_OUTPUT_SETTING_KEYS). */
    captureProjectOutputSettings(): OutputStageSnapshot {
      const out = get({ subscribe }).output as unknown as Record<string, unknown>;
      const snapshot: Record<string, unknown> = {};
      for (const key of PROJECT_OUTPUT_SETTING_KEYS) snapshot[key] = out[key];
      return structuredClone(snapshot) as OutputStageSnapshot;
    },

    /**
     * Put back the output stage of a project being opened. Every one of
     * `keys` is set: from `saved` when the project carries a usable value,
     * otherwise from the saved default setup, otherwise the factory default.
     * A key is never left at what the previous project set, which is how a
     * project used to reopen looking different each time.
     */
    restoreOutputStage(
      saved: OutputStageSnapshot,
      keys: readonly OutputStageKey[],
      defaultSetup?: OutputStageSnapshot | null,
    ) {
      const defaults = createDefaultSettings().output as unknown as Record<string, unknown>;
      const usable = (value: unknown, key: OutputStageKey) => {
        const factory = defaults[key];
        if (value === undefined || value === null) return false;
        if (Array.isArray(factory)) return Array.isArray(value);
        if (factory !== null && typeof factory === 'object') return typeof value === 'object' && !Array.isArray(value);
        if (typeof value === 'number') return typeof factory === 'number' && Number.isFinite(value);
        return typeof value === typeof factory;
      };
      update(s => {
        const output = { ...s.output } as unknown as Record<string, unknown>;
        for (const key of keys) {
          const value = usable((saved as any)[key], key)
            ? (saved as any)[key]
            : defaultSetup && usable((defaultSetup as any)[key], key) ? (defaultSetup as any)[key] : defaults[key];
          output[key] = structuredClone(value);
        }
        const next = { ...s, output } as unknown as AppSettings;
        saveSettings(next);
        return next;
      });
    },

    /**
     * Reset the output stage for a brand-new project.
     *
     * Output settings live in global localStorage, not the project, so
     * everything the last session set up stays on: a user hit dome projection
     * that had latched from an earlier session and could not tell what was
     * transforming their output. Screens are worse than confusing — the
     * project saves outputSlices and restores them on load, so a NEW project
     * (which has none) simply inherited the previous project's screens.
     *
     * A saved default setup wins over the factory defaults. A permanent
     * install — a dome, a projector wall — has a rig that is a property of the
     * room, not of any one project, and should not be dismantled every time
     * someone starts fresh.
     *
     * Machine wiring is untouched either way: display assignments, output
     * window state, resolution, Spout sender name, cursor preferences. Those
     * are how the computer is plugged in, not decisions a project made.
     */
    resetOutputStageForNewProject(defaultSetup?: OutputStageSnapshot | null) {
      // Taken from the defaults factory rather than restated, so a new output
      // setting cannot be added there and silently miss this reset.
      const defaults = createDefaultSettings().output as unknown as Record<string, unknown>;
      update(s => {
        const output = { ...s.output } as unknown as Record<string, unknown>;
        for (const key of OUTPUT_STAGE_KEYS) {
          output[key] = structuredClone(
            defaultSetup && key in defaultSetup ? (defaultSetup as any)[key] : defaults[key],
          );
        }
        const next = { ...s, output } as unknown as AppSettings;
        saveSettings(next);
        return next;
      });
    },

    setDomeEnabled(enabled: boolean) {
      update(s => {
        const newSettings = { ...s, output: { ...s.output, domeEnabled: enabled } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setDomeMode(mode: OutputSettings['domeMode']) {
      update(s => {
        const newSettings = { ...s, output: { ...s.output, domeMode: mode } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    updateDomeSetting<K extends keyof OutputSettings>(key: K, value: OutputSettings[K]) {
      update(s => {
        const newSettings = { ...s, output: { ...s.output, [key]: value } };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setDefaultLayerShader(shader: DefaultLayerShader) {
      update(s => {
        const newSettings = { ...s, defaultLayerShader: shader };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    setNewLayerPlacement(placement: NewLayerPlacement) {
      update(s => {
        const newSettings = { ...s, newLayerPlacement: placement };
        saveSettings(newSettings);
        return newSettings;
      });
    },

    /**
     * Back to the default preferences for this computer (Settings > System >
     * Reset). The open project's output stage (its Screens, master warp and
     * dome, OUTPUT_STAGE_KEYS) is part of the project, not a preference, so
     * it is kept, as is whether the output window is open. The AI keys are
     * kept unless `clearAiKeys`.
     */
    resetPreferences(options: { clearAiKeys?: boolean } = {}) {
      const defaults = createDefaultSettings();
      update((s) => {
        const output = { ...defaults.output } as unknown as Record<string, unknown>;
        const current = s.output as unknown as Record<string, unknown>;
        for (const key of OUTPUT_STAGE_KEYS) output[key] = current[key];
        output.outputWindowOpen = current.outputWindowOpen;
        const ai = options.clearAiKeys
          ? defaults.ai
          : { ...defaults.ai, claudeApiKey: s.ai.claudeApiKey, geminiApiKey: s.ai.geminiApiKey, lumaApiKey: s.ai.lumaApiKey };
        const next = enforceNativeEngineOnly({ ...defaults, output: output as unknown as OutputSettings, ai });
        applyColorScheme(getColorScheme(next.ui.colorScheme));
        saveSettings(next);
        return next;
      });
    },

    // Generic update — for settings sections without dedicated setters
    update(fn: (s: AppSettings) => AppSettings) {
      update(s => {
        const newSettings = enforceNativeEngineOnly(fn(s));
        saveSettings(newSettings);
        return newSettings;
      });
    },

    // Get current value
    get(): AppSettings {
      return get({ subscribe });
    },
  };
}

export const settings = createSettingsStore();

// ============================================================================
// FREEZE (PAUSE OUTPUT) STORE
// ============================================================================
// Simple boolean store — when true, the Canvas render loop skips rendering
// so the last frame stays frozen on screen (and on Spout/output window).
export const outputFrozen = writable(false);
