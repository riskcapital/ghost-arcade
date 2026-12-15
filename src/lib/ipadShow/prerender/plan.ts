/**
 * Export for iPad, pre-render: the pure rules (spec 3.3).
 *
 * Content the iPad can't run is rendered on the desktop alone, in its own
 * picture, and travels as a seamless video loop. Geometry stays live on the
 * iPad, so the picture is the layer's content only: corners full frame, no
 * mesh, shape, mask or edge effects, opacity 1, blend normal, its effects on.
 * Crop, fit and flips stay in the picture (they are part of what the layer
 * shows inside its quad), so the surface that plays it must not apply them
 * again.
 */
import { createDefaultCorners, createDefaultLayerShape, type Layer } from '../../types';

/** Length of a pre-render without a Timeline span (seconds). */
export const PRERENDER_DEFAULT_SECONDS = 20;
/** Longest pre-render: a Timeline span longer than this is cut to it. */
export const PRERENDER_MAX_SECONDS = 180;
/** Shortest pre-render the loop maker accepts (it needs a second to cross-fade). */
export const PRERENDER_MIN_SECONDS = 2;
/** The seamless loop's cross-fade (seconds). */
export const PRERENDER_LOOP_CROSSFADE = 1;
/** Frame rate of every pre-render: the loop maker writes 30 fps. */
export const PRERENDER_FPS = 30;

/** iPad video sizes (D3, spec 1.6): long edge = need × 1.25, 640 … 1920 / 3840. */
const VIDEO_NEED_SCALE = 1.25;
const VIDEO_MIN_LONG_EDGE = 640;
const VIDEO_MAX_LONG_EDGE = { all: 1920, high: 3840 } as const;
/** The canvas rendered for a Show video crop is never larger than this on a side. */
const CANVAS_MAX_EDGE = 8192;

export type PrerenderTier = keyof typeof VIDEO_MAX_LONG_EDGE;

export interface PrerenderSpan {
  /** Show time the span starts at (seconds). */
  start: number;
  /** Show time it ends at (seconds). */
  end: number;
}

export interface PixelSize {
  width: number;
  height: number;
}

const finite = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const even = (v: number) => Math.max(2, 2 * Math.round(v / 2));

/**
 * The layer as the pre-render draws it: its content and effects in the full
 * frame, nothing that the iPad applies itself. A new object; `layer` is not
 * touched.
 */
export function isolatePrerenderLayer(layer: Layer): Layer {
  const next: Layer = {
    ...layer,
    visible: true,
    opacity: 1,
    blendMode: 'normal',
    position: { x: 0, y: 0 },
    scale: { x: 1, y: 1 },
    rotation: 0,
    warpMode: 'corners',
    corners: createDefaultCorners(),
    meshGrid: null,
    mask: null,
    paintMask: null,
    layerShape: layer.layerShape ? createDefaultLayerShape('rectangle') : null,
    edgeEffects: null,
    lightBounce: null,
    domePlacement: null,
    parentGroupId: null,
  };
  delete next.cornerPerspective;
  delete next.autoMap;
  delete next._showOpacityMul;
  delete next._deckMonitorOpacity;
  return next;
}

/**
 * The scene sent to the render core while a layer is pre-rendered: every
 * other layer hidden (kept in the scene, so their sources stay loaded and
 * the user's scene comes back without reloading anything), the subject
 * isolated. A subject that is not in the scene (a preset's own layer) is
 * added on top.
 */
export function isolateScene(layers: readonly Layer[], subject: Layer): Layer[] {
  let found = false;
  const out = layers.map((layer) => {
    if (layer.id === subject.id) {
      found = true;
      return isolatePrerenderLayer(subject);
    }
    return layer.visible ? { ...layer, visible: false } : layer;
  });
  return found ? out : [isolatePrerenderLayer(subject), ...out];
}

/** How long to pre-render: the override, else the span (≤ 3 min), else 20 s. */
export function prerenderSeconds(opts: { seconds?: number | null; span?: PrerenderSpan | null } = {}): number {
  const span = opts.span ? finite(opts.span.end, 0) - finite(opts.span.start, 0) : 0;
  const wanted = finite(opts.seconds, 0) > 0 ? finite(opts.seconds, 0) : span > 0 ? span : PRERENDER_DEFAULT_SECONDS;
  return Math.min(PRERENDER_MAX_SECONDS, Math.max(PRERENDER_MIN_SECONDS, wanted));
}

/**
 * The size to render at: the iPad's video size for the largest size the
 * layer is shown at on the output (`need`, output pixels), at the aspect it
 * has there. Even sides (the encoders want them).
 */
export function prerenderSize(need: PixelSize, tier: PrerenderTier = 'all'): PixelSize {
  const w = Math.max(1, finite(need.width, 1));
  const h = Math.max(1, finite(need.height, 1));
  const longEdge = Math.round(Math.min(VIDEO_MAX_LONG_EDGE[tier], Math.max(VIDEO_MIN_LONG_EDGE, Math.max(w, h) * VIDEO_NEED_SCALE)));
  const k = longEdge / Math.max(w, h);
  return { width: even(w * k), height: even(h * k) };
}

/** A Screen's program frame: its crop of the master canvas (0..1, y down). */
export interface CanvasCrop {
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
}

/**
 * The Show video renders the whole canvas and keeps the Screen's crop. The
 * canvas size that gives the crop `size` pixels (capped, keeping the canvas
 * aspect), and the crop rectangle in that canvas's pixels (even, inside).
 * Null crop when the Screen is the whole canvas.
 */
export function showVideoRender(
  size: PixelSize,
  screen: CanvasCrop | null,
  canvasAspect: number,
): { canvas: PixelSize; crop: { x: number; y: number; width: number; height: number } | null } {
  if (!screen || (screen.cropX <= 1e-6 && screen.cropY <= 1e-6 && screen.cropW >= 1 - 1e-6 && screen.cropH >= 1 - 1e-6)) {
    return { canvas: { width: even(size.width), height: even(size.height) }, crop: null };
  }
  const cw = Math.min(1, Math.max(1e-3, screen.cropW));
  const ch = Math.min(1, Math.max(1e-3, screen.cropH));
  const aspect = canvasAspect > 0 && Number.isFinite(canvasAspect) ? canvasAspect : size.width / Math.max(1, size.height);
  // The canvas wide enough for the crop to be size.width, at the canvas aspect.
  let width = size.width / cw;
  let height = width / aspect;
  if (height * ch < size.height) {
    height = size.height / ch;
    width = height * aspect;
  }
  const k = Math.min(1, CANVAS_MAX_EDGE / Math.max(width, height));
  const canvas = { width: even(width * k), height: even(height * k) };
  const x = Math.min(canvas.width - 2, 2 * Math.floor((Math.max(0, screen.cropX) * canvas.width) / 2));
  const y = Math.min(canvas.height - 2, 2 * Math.floor((Math.max(0, screen.cropY) * canvas.height) / 2));
  const cropW = Math.min(canvas.width - x, even(cw * canvas.width));
  const cropH = Math.min(canvas.height - y, even(ch * canvas.height));
  return { canvas, crop: { x, y, width: cropW, height: cropH } };
}

/**
 * Where the rendered time lands in the seamless loop. The loop maker plays
 * the second half, cross-fades into the first half and ends where the second
 * half began: the loop is `rendered − fade` long, its time 0 is rendered time
 * `rendered / 2`, and rendered time s ≥ fade sits at loop time
 * `s + rendered / 2 − fade`.
 */
export function loopTiming(renderedSeconds: number, requestedFade = PRERENDER_LOOP_CROSSFADE): {
  /** The cross-fade the loop maker really uses: it keeps it within 0.1 s … 40% of half the render. */
  fade: number;
  loopSeconds: number;
  /** Rendered time (from the render's start) shown at loop time 0. */
  loopStartsAt: number;
  /** Loop time at which rendered time 0 would sit (rendered time ≥ fade is exact from there on). */
  renderedZeroAt: number;
} {
  const mid = renderedSeconds / 2;
  const fade = Math.max(0.1, Math.min(requestedFade, 3, mid * 0.4));
  return { fade, loopSeconds: renderedSeconds - fade, loopStartsAt: mid, renderedZeroAt: renderedSeconds - mid - fade };
}

/** A pre-render's own file names: the prefix main checks before it moves or deletes one. */
export const PRERENDER_FILE_PREFIX = 'ipad-prerender-';

export function prerenderBaseName(id: string): string {
  const safe = String(id || 'layer').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'layer';
  return `${PRERENDER_FILE_PREFIX}${safe}-${Math.random().toString(36).slice(2, 8)}`;
}
