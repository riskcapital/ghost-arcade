/**
 * The live clock the render core's shaders run on (u.time), readable without
 * pulling in the renderer sync. NativeRendererSync sets its origin; a Look
 * re-tuned to a new speed reads it to keep its patterns moving on from where
 * they are (EdgeEffect.timeOffset).
 */
import { renderClockActive, renderClockSeconds } from '../recording/renderClock';

let originMs: number | null = null;

export function setLiveClockOrigin(ms: number): void {
  originMs = ms;
}

/** Seconds on the shader clock now (0 before the renderer has started). */
export function liveClockSeconds(): number {
  if (renderClockActive()) return renderClockSeconds();
  if (originMs === null) return 0;
  return Math.max(0, (performance.now() - originMs) / 1000);
}
