// Lines Layer Types — Line drawing with projection-mapping-grade effects
// No fills, no shapes — only lines with stroke effects and draw animations
import type { Point2D } from '../types';
import { generateUUID } from '../types';

export type { Point2D };

// ============================================================================
// DRAWING TOOL MODES
// ============================================================================

export type LineToolMode = 'select' | 'freehand' | 'pointClick';

// ============================================================================
// LINE SHAPES (only 2, not 18)
// ============================================================================

export interface FreehandLine {
  type: 'freehand';
  points: Point2D[];
  smoothing: number;        // 0-1 path smoothing
  pressure?: number[];      // Optional per-point pressure sensitivity
}

export interface PointClickLine {
  type: 'pointClick';
  points: Point2D[];
  closed: boolean;
  cornerStyle: 'sharp' | 'rounded' | 'chamfer';
  cornerRadius?: number;
  /**
   * Which points are corners, for Border's edges (indices into `points`).
   * Absent: every point is a corner. A line traced from a curved or mesh
   * side has many points but one edge per side.
   */
  corners?: number[];
}

export type LineShape = FreehandLine | PointClickLine;

// ============================================================================
// LINE STROKE TYPES (existing + 3 new)
// ============================================================================

export type LineStrokeType =
  // Basic
  | 'solid'
  | 'dashed'
  | 'dotted'
  // Glow family
  | 'glow'
  | 'neon'
  // Energy family
  | 'electric'
  | 'fire'
  // Animated path effects
  | 'snake'
  | 'multiTail'    // NEW: multiple animated tails following with spacing
  | 'pulse'
  | 'scanner'
  // Color
  | 'rainbow'
  // Projection mapping specials
  | 'laser'        // Clean bright projection line
  | 'pipe'         // 3D cylindrical tube illusion for PVC pipe mapping
  // Line styles 2
  | 'neonTube'     // Two glass rails with a dark gap and mounting clips
  | 'fiber'        // White-hot filament in a glass sheath, light leaking at the ends
  | 'comet'        // A head running along the line, fading tail, sparks
  | 'ribbon'       // A flat band twisting along the line
  | 'blueprint'    // Hairline with ruler ticks and corner crosshairs
  | 'dataStream'   // Bits flowing along the line
  | 'chromatic'    // Red, green and blue split side by side
  | 'chrome';      // Mirrored tube reflecting a glowing horizon

// ── Existing stroke interfaces (from drawing/types.ts) ──

export interface SolidStroke {
  type: 'solid';
  color: [number, number, number, number];
  width: number;
  cap: 'butt' | 'round' | 'square';
  join: 'miter' | 'round' | 'bevel';
}

export interface DashedStroke {
  type: 'dashed';
  color: [number, number, number, number];
  width: number;
  dashLength: number;
  gapLength: number;
  animated: boolean;
  animationSpeed: number;
}

export interface DottedStroke {
  type: 'dotted';
  color: [number, number, number, number];
  width: number;
  dotSize: number;
  spacing: number;
  animated: boolean;
  animationSpeed: number;
}

export interface GlowStroke {
  type: 'glow';
  color: [number, number, number, number];
  width: number;
  glowSize: number;
  glowIntensity: number;
  pulseSpeed: number;  // 0 = no pulse
}

export interface NeonStroke {
  type: 'neon';
  color: [number, number, number, number];
  width: number;
  glowSize: number;
  flickerSpeed: number;
  flickerIntensity: number;
}

export interface ElectricStroke {
  type: 'electric';
  color: [number, number, number, number];
  width: number;
  arcIntensity: number;
  speed: number;
  branches: number;
}

export interface SnakeStroke {
  type: 'snake';
  color: [number, number, number, number];
  width: number;
  length: number;        // 0-1, how much of the path is lit
  speed: number;
  tailFade: boolean;
  headGlow: boolean;
  bidirectional: boolean;
  snakeCount: number;    // Number of snakes on the path (1-8)
}

export interface PulseStroke {
  type: 'pulse';
  color: [number, number, number, number];
  width: number;
  pulseCount: number;
  speed: number;
  fadeLength: number;
  direction: 'forward' | 'backward' | 'both';
}

export interface RainbowStroke {
  type: 'rainbow';
  width: number;
  saturation: number;
  brightness: number;
  speed: number;
  segments: number;
}

export interface FireStroke {
  type: 'fire';
  color: [number, number, number, number];
  width: number;
  intensity: number;
  speed: number;
}

export interface ScannerStroke {
  type: 'scanner';
  color: [number, number, number, number];
  width: number;
  beamWidth: number;
  speed: number;
  trail: number;
}

// ── NEW stroke interfaces ──

export interface MultiTailStroke {
  type: 'multiTail';
  color: [number, number, number, number];
  width: number;
  tailCount: number;         // 2-12 tails
  tailLength: number;        // 0-1, length of each tail segment
  spacing: number;           // 0-1, distance between tail starts
  speed: number;
  tailFade: boolean;         // Fade from head to tail end
  headGlow: boolean;         // Bright head point on each tail
  colorShift: boolean;       // Each tail shifts hue
  colorShiftAmount: number;  // 0-1 hue rotation per tail
}

export interface LaserStroke {
  type: 'laser';
  color: [number, number, number, number];
  width: number;
  intensity: number;         // Core brightness 0-3
  scatter: number;           // Atmospheric scatter glow 0-1
  flicker: number;           // Random intensity flicker 0-1
}

export interface PipeStroke {
  type: 'pipe';
  color: [number, number, number, number];
  width: number;
  depth: number;             // 3D depth illusion 0-1
  edgeLight: number;         // Edge highlight intensity 0-2
  edgeLightColor: [number, number, number, number];
  specular: number;          // Specular highlight band 0-1
  roughness: number;         // Surface roughness 0-1
}

type Rgba = [number, number, number, number];
export interface NeonTubeStroke { type: 'neonTube'; color: Rgba; width: number; gap: number; glowSize: number; clipSpacing: number; buzz: number }
export interface FiberStroke { type: 'fiber'; color: Rgba; width: number; sheath: number; shimmer: number; leak: number }
export interface CometStroke { type: 'comet'; color: Rgba; width: number; speed: number; tail: number; sparks: number }
export interface RibbonStroke { type: 'ribbon'; color: Rgba; width: number; twists: number; taper: number; speed: number }
export interface BlueprintStroke { type: 'blueprint'; color: Rgba; width: number; tickSpacing: number; tickLength: number; scanSpeed: number }
export interface DataStreamStroke { type: 'dataStream'; color: Rgba; width: number; bitLength: number; speed: number; density: number }
export interface ChromaticStroke { type: 'chromatic'; color: Rgba; width: number; split: number; speed: number; glow: number }
export interface ChromeStroke { type: 'chrome'; color: Rgba; width: number; ripple: number; speed: number; tint: number }

// ── Line stroke union (no 'none' — lines must have a stroke) ──

export type LineStroke =
  | SolidStroke
  | DashedStroke
  | DottedStroke
  | GlowStroke
  | NeonStroke
  | ElectricStroke
  | SnakeStroke
  | MultiTailStroke
  | PulseStroke
  | ScannerStroke
  | RainbowStroke
  | LaserStroke
  | PipeStroke
  | FireStroke
  | NeonTubeStroke
  | FiberStroke
  | CometStroke
  | RibbonStroke
  | BlueprintStroke
  | DataStreamStroke
  | ChromaticStroke
  | ChromeStroke;

// ============================================================================
// DRAW ANIMATION (progress-based, borrowed from light painting)
// ============================================================================

export type LineLoopMode = 'once' | 'loop' | 'pingpong' | 'continuous';

export interface LineDrawAnimation {
  enabled: boolean;
  drawProgress: number;      // 0-1 how much of line is drawn (static or animated start)
  drawSpeed: number;         // Speed of draw animation 0.1-10
  trailLength: number;       // How much trail persists 0-1 (0 = full persist, 1 = instant fade)
  loopMode: LineLoopMode;
  reverse: boolean;          // Draw from end to start
  easing: 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
  /** Softens the leading edge of the draw into a fade (0 = hard cut). */
  headFeather?: number;      // 0-1
  /** Thins the line toward the leading edge (0 = full width to the tip). */
  headTaper?: number;        // 0-1
  /**
   * How the line is revealed: 'draw' grows it from its start; 'boomerang'
   * runs a lit piece end to end and back; 'chase' runs evenly spaced pieces
   * along it; 'yoyo' draws on, then wipes off into the far end (and, with
   * ping-pong, comes back). All of them stay on the line.
   */
  motion?: 'draw' | 'boomerang' | 'chase' | 'yoyo';
  /** Boomerang / chase: length of each lit piece, share of the line 0.02-0.98. */
  segment?: number;
  /** Chase: how many pieces 1-32. */
  chaseCount?: number;
}

// ============================================================================
// PER-ELEMENT WARP (reused from drawing system for projection mapping)
// ============================================================================

export interface ShapeWarpCorners {
  topLeft: { x: number; y: number };
  topRight: { x: number; y: number };
  bottomLeft: { x: number; y: number };
  bottomRight: { x: number; y: number };
}

export interface ShapeMeshWarp {
  rows: number;
  cols: number;
  points: { x: number; y: number }[][];
}

// ============================================================================
// MOTION FX (whole-line motion, evaluated on the GPU — independent of the
// draw animation so you can combine e.g. a drawing-on line that also waves)
// ============================================================================

export type LineMotionFxMode = 'none' | 'wave' | 'breathe' | 'shimmer' | 'spin' | 'orbit' | 'audioPulse';

export interface LineMotionFx {
  mode: LineMotionFxMode;
  amount: number;   // 0-1 strength
  speed: number;    // 0-4 rate
}

// ============================================================================
// LINE ELEMENT (Shape + Stroke + DrawAnimation — no fill, no shape animation)
// ============================================================================

export interface LineElement {
  id: string;
  name: string;
  shape: LineShape;
  stroke: LineStroke;
  drawAnimation: LineDrawAnimation;
  visible: boolean;
  locked: boolean;
  zIndex: number;
  position: Point2D;        // Offset in normalized coords (0-1)
  rotation: number;         // Degrees
  scale: Point2D;
  // Per-element warp for projection mapping
  warpCorners: ShapeWarpCorners;
  warpEnabled: boolean;
  meshWarp: ShapeMeshWarp;
  meshWarpEnabled: boolean;
  /** A lit 3D look (forge/creative3d.ts LINE_LOOKS_3D), drawn by the
   *  Apparition engine and lit by this line's own 2D drawing; null or
   *  absent: the 2D style alone. */
  look3d?: string | null;
  // Compositing
  blendMode: 'normal' | 'add' | 'multiply' | 'screen';
  opacity: number;
  // Whole-line motion (wave/breathe/shimmer/spin/orbit/audio pulse)
  motionFx?: LineMotionFx;
  /** The Look section: edge feather, glow, taper and colour along the line, for every style. */
  look?: LineLook;
  /** Group name, for sequencing lines together (empty = none). */
  group?: string;
  /**
   * Traced from a mapped layer and following it: the line is rebuilt from
   * that layer's outline whenever the layer is re-pinned. `edge` is one side
   * (0 = from its first corner), or 'outline' for the whole closed outline.
   */
  link?: { layerId: string; edge: number | 'outline' };
  /** Effects on this line, one of each kind at most. */
  effects?: LineEffect[];
}

export type LineEffectType = 'flicker' | 'jitter' | 'audioWidth' | 'hueCycle' | 'strobe' | 'ripple' | 'sparkle' | 'heartbeat';
export interface LineEffect {
  type: LineEffectType;
  amount: number;   // 0-1
  speed: number;    // 0.1-8
}
export const LINE_EFFECTS: { type: LineEffectType; label: string; title: string; speedLabel: string }[] = [
  { type: 'flicker', label: 'Flicker', title: 'Drops out at random, like a failing tube', speedLabel: 'Rate' },
  { type: 'jitter', label: 'Glitch', title: 'Pieces of the line cut out and flash; the line stays where it is', speedLabel: 'Rate' },
  { type: 'audioWidth', label: 'Width by audio', title: 'Thickens with the bass', speedLabel: 'Response' },
  { type: 'hueCycle', label: 'Hue cycle', title: 'Colour turns round the wheel, along the line and over time', speedLabel: 'Speed' },
  { type: 'strobe', label: 'Strobe', title: 'Blinks on and off', speedLabel: 'Rate' },
  { type: 'ripple', label: 'Ripple', title: 'Bands of light run along the line', speedLabel: 'Speed' },
  { type: 'sparkle', label: 'Sparkle', title: 'Points along the line twinkle white', speedLabel: 'Rate' },
  { type: 'heartbeat', label: 'Heartbeat', title: 'A double beat of light, like a pulse', speedLabel: 'Rate' },
];

// ============================================================================
// LINES CONTENT (replaces GenerativeContent on the Layer)
// ============================================================================

export interface LinesContent {
  elements: LineElement[];
  /** Render: 2D (default) or Apparition 3D (forge/creative3d.ts). */
  apparition3d?: Partial<import('../forge/creative3d').Creative3dSettings>;
  backgroundColor: [number, number, number, number]; // RGBA 0-1
  selectedElementId: string | null;
  // Layer-level animation settings
  globalDrawSpeed: number;       // Multiplier for all draw animations 0.1-5
  staggerMode: 'simultaneous' | 'sequential' | 'cascade' | 'solo' | 'random' | 'wave';
  staggerDelay: number;          // ms between staggered line starts
  waveWindowSize: number;        // How many elements visible at once in 'wave' mode
  // Layer-level post-process
  bloom: number;                 // Post-process bloom intensity 0-3
  afterglow: number;             // Lingering glow 0-1
  // Shared shader mask mode
  sharedShaderMode: boolean;     // When true, lines act as mask windows into a shared shader
  sharedShaderSourceId: string;  // ISF shader or video sourceId to render through all lines
  /**
   * How the shader sits on the lines. 'window' looks through the lines at
   * the picture where it is on screen; the others lay it along each line:
   * 'stretch' once end to end, 'repeat' every shaderTile pixels, 'crop' at
   * its own size from the start (the rest of the line goes dark).
   */
  shaderMapping?: LinesShaderMapping;
  shaderTile?: number;           // repeat length in output pixels 20-4000
  shaderScroll?: number;         // movement along the line, lengths per second -2..2
  shaderAcross?: LinesShaderAcross;
  /** 'joined': one path through every line in order, instead of each line on its own. */
  shaderPath?: 'each' | 'joined';
  shaderCombine?: LinesShaderCombine;
  /** Which line goes first in the stagger modes, or 'steps' for the step sequencer. */
  sequenceOrder?: import('./sequence').LinesOrder;
  /** From point's point (canvas 0-1, y down). */
  sequenceOrigin?: Point2D;
  sequence?: import('./sequence').LinesSequence;
  /** Saved choreographies of these lines (patterns/patternModel.ts). */
  patterns?: import('../patterns/patternModel').LinePattern[];
  // Light Up: lines fade in and out by position (a wave across them) or at
  // random times. Combines with the draw animation.
  revealMode?: LinesRevealMode;
  revealSpeed?: number;          // sweeps (or random changes) per second-ish 0.02-2
  revealWidth?: number;          // share of lines lit at once 0.05-1
  revealFade?: number;           // softness of the fade in and out 0-1
  revealFloor?: number;          // how bright an unlit line stays 0-1
  // Border: lights the edges in a pattern on the beat (edges are the
  // stretches between the points you placed). Blink: all on, all off.
  // Half: every other edge, swapping. Quarter: every fourth edge, stepping
  // round.
  borderMode?: LinesBorderMode;
  borderRate?: import('./sequence').LinesStepDivision;
  /** How bright an unlit edge stays 0-1. */
  borderDim?: number;
}

export type LinesBorderMode = 'off' | 'blink' | 'half' | 'quarter';
export const LINES_BORDER_MODE_LIST: readonly LinesBorderMode[] = ['off', 'blink', 'half', 'quarter'];

/** Starting values for the newer styles (also their panel slider ranges). */
export const LINE_STYLE2: Record<string, { label: string; defaults: Record<string, number>; params: { key: string; label: string; min: number; max: number; step: number }[] }> = {
  neonTube: { label: 'Neon tube', defaults: { gap: 0.35, glowSize: 14, clipSpacing: 0, buzz: 0.3 }, params: [
    { key: 'gap', label: 'Gap', min: 0.1, max: 0.8, step: 0.01 }, { key: 'glowSize', label: 'Glow', min: 1, max: 60, step: 1 },
    { key: 'clipSpacing', label: 'Clips every', min: 0, max: 600, step: 10 }, { key: 'buzz', label: 'Buzz', min: 0, max: 1, step: 0.05 }] },
  fiber: { label: 'Fiber optic', defaults: { sheath: 2, shimmer: 0.5, leak: 0.8 }, params: [
    { key: 'sheath', label: 'Sheath', min: 1.2, max: 4, step: 0.1 }, { key: 'shimmer', label: 'Shimmer', min: 0, max: 1, step: 0.05 },
    { key: 'leak', label: 'End glow', min: 0, max: 2, step: 0.05 }] },
  comet: { label: 'Comet', defaults: { speed: 1, tail: 0.35, sparks: 0.5 }, params: [
    { key: 'speed', label: 'Speed', min: -4, max: 4, step: 0.05 }, { key: 'tail', label: 'Tail', min: 0.02, max: 1, step: 0.01 },
    { key: 'sparks', label: 'Sparks', min: 0, max: 1, step: 0.05 }] },
  ribbon: { label: 'Ribbon', defaults: { twists: 3, taper: 0.3, speed: 0.5 }, params: [
    { key: 'twists', label: 'Twists', min: 0, max: 20, step: 0.5 }, { key: 'taper', label: 'Taper', min: 0, max: 1, step: 0.05 },
    { key: 'speed', label: 'Spin', min: -4, max: 4, step: 0.05 }] },
  blueprint: { label: 'Blueprint', defaults: { tickSpacing: 16, tickLength: 6, scanSpeed: 1 }, params: [
    { key: 'tickSpacing', label: 'Tick spacing', min: 4, max: 80, step: 1 }, { key: 'tickLength', label: 'Tick length', min: 2, max: 30, step: 1 },
    { key: 'scanSpeed', label: 'Scan', min: 0, max: 4, step: 0.05 }] },
  dataStream: { label: 'Data stream', defaults: { bitLength: 10, speed: 1, density: 0.5 }, params: [
    { key: 'bitLength', label: 'Bit length', min: 2, max: 60, step: 1 }, { key: 'speed', label: 'Speed', min: -4, max: 4, step: 0.05 },
    { key: 'density', label: 'Density', min: 0.05, max: 0.95, step: 0.05 }] },
  chromatic: { label: 'Chromatic', defaults: { split: 4, speed: 1, glow: 0.4 }, params: [
    { key: 'split', label: 'Split', min: 0, max: 30, step: 0.5 }, { key: 'speed', label: 'Breathe', min: 0, max: 4, step: 0.05 },
    { key: 'glow', label: 'Glow', min: 0, max: 1, step: 0.05 }] },
  chrome: { label: 'Chrome', defaults: { ripple: 0.4, speed: 0.6, tint: 0.3 }, params: [
    { key: 'ripple', label: 'Ripple', min: 0, max: 1, step: 0.05 }, { key: 'speed', label: 'Flow', min: -4, max: 4, step: 0.05 },
    { key: 'tint', label: 'Tint', min: 0, max: 1, step: 0.05 }] },
};

export type LinesShaderMapping = 'window' | 'stretch' | 'repeat' | 'crop';
/** Across the line: the picture's full height fitted to the line's width, a 1:1 strip from its middle, or mirrored from the centre out. */
export type LinesShaderAcross = 'fit' | 'strip' | 'mirror';
/** 'replace': the shader's colour on the style's shape and glow; 'glow': the style's brightness tinted by the shader; 'mask': the shader on the line's solid shape, no glow. */
export type LinesShaderCombine = 'replace' | 'glow' | 'mask';

export const LINES_SHADER_DEFAULTS = {
  shaderMapping: 'window' as LinesShaderMapping,
  shaderTile: 240,
  shaderScroll: 0,
  shaderAcross: 'fit' as LinesShaderAcross,
  shaderPath: 'each' as 'each' | 'joined',
  shaderCombine: 'replace' as LinesShaderCombine,
};

export type LinesRevealMode = 'off' | 'waveRight' | 'waveLeft' | 'wavePingPong' | 'random';

/** Light Up defaults, also what Reset All Animations returns to. */
export const LINES_REVEAL_DEFAULTS = {
  revealMode: 'off' as LinesRevealMode,
  revealSpeed: 0.25,
  revealWidth: 0.3,
  revealFade: 0.6,
  revealFloor: 0,
};

// ============================================================================
// FACTORY FUNCTIONS
// ============================================================================

export function createDefaultShapeWarp(): ShapeWarpCorners {
  return {
    topLeft: { x: 0, y: 0 },
    topRight: { x: 1, y: 0 },
    bottomLeft: { x: 0, y: 1 },
    bottomRight: { x: 1, y: 1 },
  };
}

export function createDefaultShapeMesh(rows: number = 3, cols: number = 3): ShapeMeshWarp {
  const points: { x: number; y: number }[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: { x: number; y: number }[] = [];
    for (let c = 0; c < cols; c++) {
      row.push({
        x: c / (cols - 1),
        y: r / (rows - 1),
      });
    }
    points.push(row);
  }
  return { rows, cols, points };
}

export function createDefaultFreehandLine(points: Point2D[] = []): FreehandLine {
  return {
    type: 'freehand',
    points: points.length > 0
      ? points
      : [{ x: 0.3, y: 0.5 }, { x: 0.5, y: 0.3 }, { x: 0.7, y: 0.5 }],
    smoothing: 0.5,
  };
}

export function createDefaultPointClickLine(points: Point2D[] = []): PointClickLine {
  return {
    type: 'pointClick',
    points: points.length > 0
      ? points
      : [{ x: 0.2, y: 0.5 }, { x: 0.5, y: 0.2 }, { x: 0.8, y: 0.5 }],
    closed: false,
    cornerStyle: 'sharp',
  };
}

export function createDefaultLineStroke(): GlowStroke {
  return {
    type: 'glow',
    color: [0, 1, 0.5, 1],
    width: 3,
    glowSize: 15,
    glowIntensity: 1,
    pulseSpeed: 0,
  };
}

export function createDefaultDrawAnimation(): LineDrawAnimation {
  return {
    enabled: false,
    drawProgress: 1,       // Fully drawn by default
    drawSpeed: 1,
    trailLength: 0,        // Full persist
    loopMode: 'loop',
    reverse: false,
    easing: 'linear',
    headFeather: 0,
    headTaper: 0,
  };
}

export function createLineElement(shape: LineShape): LineElement {
  return {
    id: generateUUID(),
    name: shape.type === 'freehand' ? 'Freehand Line' : 'Point-Click Line',
    shape,
    stroke: createDefaultLineStroke(),
    drawAnimation: createDefaultDrawAnimation(),
    visible: true,
    locked: false,
    zIndex: 0,
    position: { x: 0, y: 0 },
    rotation: 0,
    scale: { x: 1, y: 1 },
    warpCorners: createDefaultShapeWarp(),
    warpEnabled: false,
    meshWarp: createDefaultShapeMesh(3, 3),
    meshWarpEnabled: false,
    blendMode: 'add',
    opacity: 1,
    motionFx: { mode: 'none', amount: 0.5, speed: 1 },
  };
}

export function createDefaultLinesContent(): LinesContent {
  return {
    elements: [],
    backgroundColor: [0, 0, 0, 0],
    selectedElementId: null,
    globalDrawSpeed: 1,
    staggerMode: 'simultaneous',
    staggerDelay: 200,
    waveWindowSize: 3,
    bloom: 0,
    afterglow: 0,
    sharedShaderMode: false,
    sharedShaderSourceId: '',
    ...LINES_REVEAL_DEFAULTS,
  };
}

// ============================================================================
// LOOK (every style) AND EACH STYLE'S OWN CONTROLS
// ============================================================================

/** The Look section, on every line whatever its style. */
export interface LineLook {
  /** Edge feather 0-1: the edge fades over this share of the width. */
  feather?: number;
  /** Glow gain 0-3 on what lies outside the core (1 = the style's own). */
  glow?: number;
  /** Taper 0-1: the line thins toward its start / end over this share of its length. */
  taperStart?: number;
  taperEnd?: number;
  /** Colour along the line: blends toward endColor by the far end, 0-1. */
  gradient?: number;
  endColor?: Rgba;
}

export const LINE_LOOK_DEFAULTS: Required<Omit<LineLook, 'endColor'>> & { endColor: Rgba } = {
  feather: 0, glow: 1, taperStart: 0, taperEnd: 0, gradient: 0, endColor: [1, 0.2, 0.8, 1],
};

export interface LineStyleControl {
  key: string;
  label: string;
  /** The style's shader slot (p0-p7) this control fills. */
  slot: number;
  default: number;
  min: number;
  max: number;
  step: number;
  /** A choice instead of a slider: the value is the option's index. */
  options?: string[];
}

/**
 * Each style's own controls beyond thickness and colour. Defaults reproduce
 * the style as it was, so existing lines look the same until changed.
 */
export const LINE_STYLE_CONTROLS: Partial<Record<LineStrokeType, LineStyleControl[]>> = {
  dashed: [
    { key: 'dashSoftness', label: 'Soft ends', slot: 4, default: 0, min: 0, max: 1, step: 0.05 },
    { key: 'dashRandom', label: 'Random lengths', slot: 5, default: 0, min: 0, max: 1, step: 0.05 },
  ],
  dotted: [
    { key: 'dotVariation', label: 'Size variation', slot: 4, default: 0, min: 0, max: 1, step: 0.05 },
    { key: 'dotTwinkle', label: 'Twinkle', slot: 5, default: 0, min: 0, max: 1, step: 0.05 },
  ],
  glow: [
    { key: 'coreWhite', label: 'White core', slot: 3, default: 0, min: 0, max: 1, step: 0.05 },
    { key: 'haloTail', label: 'Long halo', slot: 4, default: 0, min: 0, max: 1, step: 0.05 },
  ],
  neon: [
    { key: 'coreWhite', label: 'White core', slot: 3, default: 0.5, min: 0, max: 1, step: 0.05 },
    { key: 'haloStrength', label: 'Halo', slot: 4, default: 0.8, min: 0, max: 2, step: 0.05 },
    { key: 'beatFlash', label: 'Beat flash', slot: 5, default: 0.2, min: 0, max: 1, step: 0.05 },
  ],
  electric: [
    { key: 'jitterScale', label: 'Jitter scale', slot: 3, default: 1, min: 0.2, max: 4, step: 0.05 },
    { key: 'coreWhite', label: 'White core', slot: 4, default: 0.4, min: 0, max: 1, step: 0.05 },
    { key: 'arcThickness', label: 'Arc thickness', slot: 5, default: 0.4, min: 0.1, max: 1.5, step: 0.05 },
  ],
  fire: [
    { key: 'turbulence', label: 'Turbulence', slot: 2, default: 1, min: 0.2, max: 4, step: 0.05 },
    { key: 'flameHeight', label: 'Flame height', slot: 3, default: 1, min: 0.2, max: 3, step: 0.05 },
    { key: 'tipHeat', label: 'Hot tips', slot: 4, default: 1, min: 0, max: 1, step: 0.05 },
  ],
  snake: [
    { key: 'headSize', label: 'Head size', slot: 6, default: 0.02, min: 0.005, max: 0.2, step: 0.005 },
    { key: 'headWhite', label: 'Head brightness', slot: 7, default: 0.7, min: 0, max: 1, step: 0.05 },
  ],
  pulse: [
    { key: 'baseLevel', label: 'Base glow', slot: 4, default: 0.2, min: 0, max: 1, step: 0.05 },
    { key: 'pulseWhite', label: 'White peaks', slot: 5, default: 0, min: 0, max: 1, step: 0.05 },
  ],
  scanner: [
    { key: 'baseLevel', label: 'Base glow', slot: 3, default: 0.12, min: 0, max: 1, step: 0.02 },
    { key: 'beamWhite', label: 'White beam', slot: 4, default: 0.4, min: 0, max: 1, step: 0.05 },
    { key: 'sweep', label: 'Sweep', slot: 5, default: 0, min: 0, max: 1, step: 1, options: ['Back and forth', 'One way'] },
  ],
  rainbow: [
    { key: 'bands', label: 'Bands', slot: 4, default: 0, min: 0, max: 24, step: 1 },
  ],
  laser: [
    { key: 'coreWidth', label: 'Core width', slot: 3, default: 0.5, min: 0.1, max: 1, step: 0.05 },
    { key: 'coreWhite', label: 'White core', slot: 4, default: 0.75, min: 0, max: 1, step: 0.05 },
  ],
  pipe: [
    { key: 'highlightPos', label: 'Highlight position', slot: 7, default: 0.35, min: 0, max: 0.9, step: 0.05 },
  ],
  neonTube: [
    { key: 'railWhite', label: 'Glass brightness', slot: 4, default: 0.55, min: 0, max: 1, step: 0.05 },
    { key: 'haloStrength', label: 'Halo', slot: 5, default: 0.85, min: 0, max: 2, step: 0.05 },
  ],
  fiber: [
    { key: 'coreWidth', label: 'Filament width', slot: 3, default: 0.22, min: 0.05, max: 0.8, step: 0.01 },
    { key: 'coreWhite', label: 'Filament heat', slot: 4, default: 0.9, min: 0, max: 1, step: 0.05 },
  ],
  comet: [
    { key: 'headSize', label: 'Head size', slot: 3, default: 1, min: 0.3, max: 4, step: 0.05 },
    { key: 'sparkSpread', label: 'Spark spread', slot: 4, default: 1, min: 0.2, max: 3, step: 0.05 },
    { key: 'headWhite', label: 'Head heat', slot: 5, default: 0.9, min: 0, max: 1, step: 0.05 },
  ],
  ribbon: [
    { key: 'sheen', label: 'Sheen', slot: 3, default: 0.7, min: 0, max: 1.5, step: 0.05 },
    { key: 'backShade', label: 'Back side', slot: 4, default: 0.55, min: 0, max: 1, step: 0.05 },
  ],
  blueprint: [
    { key: 'majorEvery', label: 'Long tick every', slot: 3, default: 5, min: 2, max: 20, step: 1 },
    { key: 'crosshairs', label: 'Corner marks', slot: 4, default: 1, min: 0, max: 3, step: 0.1 },
  ],
  dataStream: [
    { key: 'glyphs', label: 'Glyphs', slot: 3, default: 0, min: 0, max: 5, step: 1, options: ['Bits', 'Binary', 'Digits', 'Hex', 'Characters', 'Bars'] },
    { key: 'glyphHeight', label: 'Glyph height', slot: 6, default: 1, min: 0.4, max: 3, step: 0.05 },
    { key: 'scramble', label: 'Scramble', slot: 5, default: 0, min: 0, max: 4, step: 0.05 },
    { key: 'headers', label: 'Headers', slot: 4, default: 0.03, min: 0, max: 0.5, step: 0.01 },
    { key: 'track', label: 'Track', slot: 7, default: 0.12, min: 0, max: 1, step: 0.02 },
  ],
  chromatic: [
    { key: 'colourMix', label: 'Line colour', slot: 3, default: 0.35, min: 0, max: 1, step: 0.05 },
    { key: 'glitch', label: 'Glitch', slot: 4, default: 0, min: 0, max: 1, step: 0.05 },
  ],
  chrome: [
    { key: 'horizon', label: 'Horizon', slot: 3, default: 0.04, min: -0.6, max: 0.6, step: 0.02 },
    { key: 'highlight', label: 'Highlight', slot: 4, default: 0.9, min: 0, max: 2, step: 0.05 },
    { key: 'edgeDark', label: 'Edge brightness', slot: 5, default: 0.25, min: 0, max: 1, step: 0.05 },
  ],
};
