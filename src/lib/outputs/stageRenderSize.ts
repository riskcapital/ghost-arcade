/**
 * The RENDERSIZE shaders are given: the size their picture is seen at.
 *
 * Screens crop the master canvas, and the project picture is stretched to
 * the master canvas on its way there. A 1920×1080 project on a 3840×1080
 * two-screen master is shown twice as wide as it is drawn, so a shader told
 * 1920×1080 draws circles that land on the wall as 2:1 ovals. While Screens
 * are in use and the master's shape differs from the project's, shaders get
 * the master canvas size instead; they then draw for the wall, and the
 * stretch puts their picture back in proportion. (Rig setup sets both to
 * the same size, which is the sharp way to run a wall.)
 */
export interface StageRenderSizeInput {
  projectWidth: number;
  projectHeight: number;
  masterWidth?: number;
  masterHeight?: number;
  /** Any enabled Screen crops the master canvas. */
  screensActive: boolean;
}

export function stageRenderSize(input: StageRenderSizeInput): { width: number; height: number } {
  const width = input.projectWidth > 0 ? input.projectWidth : 1920;
  const height = input.projectHeight > 0 ? input.projectHeight : 1080;
  const mw = Number(input.masterWidth);
  const mh = Number(input.masterHeight);
  if (!input.screensActive || !(mw > 0) || !(mh > 0)) return { width, height };
  const projectAspect = width / height;
  const masterAspect = mw / mh;
  if (Math.abs(masterAspect / projectAspect - 1) < 0.01) return { width, height };
  return { width: Math.round(mw), height: Math.round(mh) };
}

/** Whether any Screen is enabled (the master canvas is what is shown). */
export function screensActive(slices: ReadonlyArray<{ enabled?: boolean }> | undefined): boolean {
  return (slices ?? []).some((slice) => slice?.enabled !== false);
}
