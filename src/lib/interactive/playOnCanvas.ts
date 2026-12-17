/**
 * Play on canvas: with it on, a press and drag on the main viewport's
 * picture plays the selected Interactive layer (throws, sweeps, pulls,
 * pushes away or swirls its orbs) instead of editing the mapping. The
 * pointer is mapped through the layer's corner warp to the layer's own
 * output space (0..1, y down), the space its touches live in, and reaches
 * the layer as its live pointer, as the Studio's does.
 *
 * Every event the overlay takes is stopped there: nothing reaches the
 * viewport's own handlers or the warp handles under it.
 *
 * Live state only: never saved, never an undo step.
 */
import { writable } from 'svelte/store';
import type { Interaction } from '../mobile/studio/interactive';
import type { WarpCorners } from '../types';
import { squareToQuad } from '../mobile/studio/painting';

/** The Interactive layer being played on the canvas, if any. */
export const playOnCanvas = writable<string | null>(null);
export const PLAY_TOOLS = ['throw', 'push', 'attract', 'repel', 'vortex'] as const;
export type PlayTool = (typeof PLAY_TOOLS)[number];
export const playTool = writable<PlayTool>('push');

export type Rect = { x: number; y: number; width: number; height: number };

/** A point of the viewport (px) as the layer's output point (0..1, y down), or null off the layer. */
export function canvasPointToLayer(px: number, py: number, canvas: Rect, corners: WarpCorners): { x: number; y: number } | null {
  if (!(canvas.width > 0 && canvas.height > 0)) return null;
  // The canvas in the corners' own space: 0..1, y up.
  const cx = (px - canvas.x) / canvas.width;
  const cy = 1 - (py - canvas.y) / canvas.height;
  const [a, b, c, d, e, f, g, h] = squareToQuad([corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]);
  // Invert the homography (unit square -> quad) at (cx, cy).
  const A = [a, b, c, d, e, f, g, h, 1];
  const inv = [
    A[4] * A[8] - A[5] * A[7], A[2] * A[7] - A[1] * A[8], A[1] * A[5] - A[2] * A[4],
    A[5] * A[6] - A[3] * A[8], A[0] * A[8] - A[2] * A[6], A[2] * A[3] - A[0] * A[5],
    A[3] * A[7] - A[4] * A[6], A[1] * A[6] - A[0] * A[7], A[0] * A[4] - A[1] * A[3],
  ];
  const w = inv[6] * cx + inv[7] * cy + inv[8];
  if (Math.abs(w) < 1e-12) return null;
  const u = (inv[0] * cx + inv[1] * cy + inv[2]) / w;
  const v = (inv[3] * cx + inv[4] * cy + inv[5]) / w;
  const eps = 1e-6;
  if (!(u >= -eps && u <= 1 + eps && v >= -eps && v <= 1 + eps)) return null;
  return { x: Math.min(1, Math.max(0, u)), y: Math.min(1, Math.max(0, v)) };
}

type PointerLike = { clientX: number; clientY: number; stopPropagation(): void; stopImmediatePropagation?(): void; preventDefault(): void };

/**
 * One pointer event on the play overlay: stopped (it never reaches the
 * mapping), then the layer's pointer for it (none off the layer).
 */
export function playPointer(e: PointerLike, viewport: { left: number; top: number }, canvas: Rect, corners: WarpCorners, tool: PlayTool, id = 'canvas'): Interaction[] {
  e.stopPropagation();
  e.stopImmediatePropagation?.();
  e.preventDefault();
  const point = canvasPointToLayer(e.clientX - viewport.left, e.clientY - viewport.top, canvas, corners);
  return point ? [{ id, point, strength: 1, mode: tool }] : [];
}
