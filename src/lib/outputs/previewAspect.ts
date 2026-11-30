/**
 * The aspect the VJ program and deck monitors are drawn at: the shape of the
 * composition's output (stageRenderSize: the project canvas, or the master
 * canvas when Screens show it at another shape). Held between 1:4 and 6:1
 * so an odd canvas still gives a usable monitor; it letterboxes inside its
 * space either way.
 */
export const PREVIEW_ASPECT_MIN = 0.25;
export const PREVIEW_ASPECT_MAX = 6;
const DEFAULT_ASPECT = 16 / 9;

export function previewAspect(size: { width: number; height: number } | null | undefined): number {
  const w = Number(size?.width);
  const h = Number(size?.height);
  if (!(w > 0) || !(h > 0)) return Math.round(DEFAULT_ASPECT * 10000) / 10000;
  const ratio = Math.min(PREVIEW_ASPECT_MAX, Math.max(PREVIEW_ASPECT_MIN, w / h));
  return Math.round(ratio * 10000) / 10000;
}

/** Width of each A/B deck monitor so two of them and the 8px gap between
 *  them are exactly as tall as a program monitor `programWidth` wide. */
export function deckMonitorWidth(programWidth: number, aspect: number): number {
  return programWidth / 2 - 4 * aspect;
}
