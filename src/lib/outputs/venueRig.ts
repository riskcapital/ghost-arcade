/**
 * The venue rig: the screens set up on this machine, versus the screens a
 * project file carries. Opening a project asks which to use only when the
 * two actually differ (venueRig.test.ts).
 */

type SliceLike = {
  enabled?: boolean;
  cropX?: number; cropY?: number; cropW?: number; cropH?: number;
  targetType?: 'sender' | 'display';
  outputType?: string;
  displayFingerprint?: { label?: string; width?: number; height?: number } | null;
};

export interface RigStage {
  slices?: unknown;
  masterCanvasWidth?: unknown;
  masterCanvasHeight?: unknown;
}

function round(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
}

function slicesOf(stage: RigStage | null | undefined): SliceLike[] {
  return Array.isArray(stage?.slices) ? (stage!.slices as SliceLike[]) : [];
}

/**
 * What makes two rigs the same: the number of Screens, where each crops the
 * canvas, where each goes (display by name and size -- ids differ between
 * machines -- or the sender transport) and the master canvas size. Grade,
 * warp and masks are tuning, not the rig.
 */
export function rigSignature(stage: RigStage | null | undefined): string {
  const slices = slicesOf(stage).map((s) => [
    s.enabled === false ? 0 : 1,
    round(s.cropX), round(s.cropY), round(s.cropW), round(s.cropH),
    s.targetType ?? 'sender',
    (s.targetType ?? 'sender') === 'display'
      ? `${s.displayFingerprint?.label ?? ''}:${s.displayFingerprint?.width ?? ''}x${s.displayFingerprint?.height ?? ''}`
      : s.outputType ?? 'local',
  ]);
  return JSON.stringify({ slices, w: Number(stage?.masterCanvasWidth) || 0, h: Number(stage?.masterCanvasHeight) || 0 });
}

export function rigsDiffer(a: RigStage | null | undefined, b: RigStage | null | undefined): boolean {
  return rigSignature(a) !== rigSignature(b);
}

/**
 * What to do with a project's screens on open.
 *  - 'project': no venue rig here, or the project matches it -- load as before.
 *  - 'venue': keep the venue rig (the machine says always).
 *  - 'ask': keep the venue rig for now and ask.
 */
export function venueDecision(input: {
  venueRig: RigStage | null | undefined;
  current: RigStage;
  project: RigStage;
  projectHasScreens: boolean;
  alwaysKeepVenue: boolean;
}): 'project' | 'venue' | 'ask' {
  if (!input.venueRig) return 'project';
  if (!input.projectHasScreens) return 'venue';
  if (!rigsDiffer(input.current, input.project)) return 'project';
  return input.alwaysKeepVenue ? 'venue' : 'ask';
}

/** Short shape of a rig for the prompt's cards. */
export function rigSummary(stage: RigStage | null | undefined): { screens: number; displays: number; width: number; height: number } {
  const slices = slicesOf(stage).filter((s) => s.enabled !== false);
  return {
    screens: slices.length,
    displays: slices.filter((s) => (s.targetType ?? 'sender') === 'display').length,
    width: Number(stage?.masterCanvasWidth) || 0,
    height: Number(stage?.masterCanvasHeight) || 0,
  };
}
