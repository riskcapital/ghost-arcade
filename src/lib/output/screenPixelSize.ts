/**
 * The pixel size the render core draws a Screen at on its display.
 *
 * A Screen window is borderless fullscreen on its display, so the core draws
 * it at the display's own pixel size: one calibration pixel per projector
 * pixel. Electron reports that as the display's size in points times its
 * scale factor, which is exact on Windows and Linux and for macOS's default
 * HiDPI modes.
 *
 * macOS "Scaled" modes are the exception. A 4K TV set to "looks like
 * 2560x1440" has a 5120x2880 backing store, which macOS then scales down to
 * the panel's 3840x2160; "looks like 3008x1692" or "3840x2160" asks for 6K or
 * 8K. Drawing the Screen at that size costs up to four times the GPU work and
 * memory of the pixels the panel can show. Electron does not say what the
 * panel's own resolution is, so on macOS a HiDPI Screen is held to the pixel
 * count of a 4K panel, keeping its shape. The presenter scales it to the
 * window as it does any other size.
 */

/** Pixels in a 3840x2160 panel. */
export const SCREEN_PIXEL_BUDGET = 3840 * 2160;
/** The longest edge a Screen texture may have. */
export const SCREEN_MAX_EDGE = 8192;

export interface ScreenDisplayMetrics {
  /** Size in points / DIPs, as Electron reports it. */
  width: number;
  height: number;
  scaleFactor?: number;
}

export interface ScreenPixelSizeOptions {
  /** True on macOS, where scaled HiDPI modes overshoot the panel. */
  capScaledModes: boolean;
  /** Used when the display is unknown (not connected, or not read yet). */
  fallbackWidth: number;
  fallbackHeight: number;
}

/** Hold `width` x `height` to `budget` pixels and `maxEdge`, keeping its
 *  aspect ratio. Sizes already inside are returned as they are. */
export function capPixelSize(
  width: number,
  height: number,
  budget = SCREEN_PIXEL_BUDGET,
  maxEdge = SCREEN_MAX_EDGE,
): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scale = Math.min(1, Math.sqrt(budget / (w * h)), maxEdge / Math.max(w, h));
  if (scale >= 1) return { width: w, height: h };
  return { width: Math.max(1, Math.floor(w * scale)), height: Math.max(1, Math.floor(h * scale)) };
}

/** The pixel size to draw a Screen at on `display`. */
export function screenPixelSize(
  display: ScreenDisplayMetrics | null | undefined,
  options: ScreenPixelSizeOptions,
): { width: number; height: number } {
  if (!display || !(display.width > 0) || !(display.height > 0)) {
    return {
      width: Math.max(1, Math.round(options.fallbackWidth)),
      height: Math.max(1, Math.round(options.fallbackHeight)),
    };
  }
  const scale = display.scaleFactor && display.scaleFactor > 0 ? display.scaleFactor : 1;
  const width = Math.round(display.width * scale);
  const height = Math.round(display.height * scale);
  // Only a HiDPI mode can ask for more pixels than the panel has; at scale 1
  // the mode is the panel's (or the projector's) real raster.
  if (options.capScaledModes && scale > 1) return capPixelSize(width, height);
  return capPixelSize(width, height, Number.POSITIVE_INFINITY);
}
