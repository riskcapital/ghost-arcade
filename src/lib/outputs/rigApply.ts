/**
 * Applying a rig from Rig setup: one atomic change to the project size, the
 * master canvas and the Screens, recorded as one undo step.
 */
import { get } from 'svelte/store';
import { settings, createDefaultSlice, type OutputSlice } from '../stores/settings';
import { project } from '../stores/layers';
import { screenSetups } from '../stores/screenSetups';
import { recordDiscreteAction } from '../stores/historyHooks';
import { displayFingerprint, type DisplayInfo } from '../output/displayAssignment';
import type { RigGeometry } from './rigLayouts';

export type RigTransport = 'display' | 'texshare' | 'ndi';

export interface RigAssignment {
  transport: RigTransport;
  displayId: number | null;
}

function routing(assignment: RigAssignment | undefined, displays: readonly DisplayInfo[]): Partial<OutputSlice> {
  const transport = assignment?.transport ?? 'display';
  if (transport !== 'display') {
    return { targetType: 'sender', outputType: transport === 'ndi' ? 'ndi' : undefined };
  }
  const display = assignment?.displayId == null ? null : displays.find((d) => d.id === assignment.displayId) ?? null;
  return {
    targetType: 'display',
    outputType: undefined,
    displayId: display?.id ?? null,
    displayFingerprint: display ? displayFingerprint(display, displays) : null,
  };
}

/**
 * Replace the Screens with the rig's. A Screen at the same place in the list
 * keeps its id, name-independent tuning (grade, masks, calibration) and is
 * re-cropped; its warp goes back to a plain rectangle, since its old corners
 * were for the old crop.
 */
export function applyRigGeometry(geometry: RigGeometry, assignments: readonly RigAssignment[], displays: readonly DisplayInfo[]): void {
  const t = Date.now();
  const current = get(settings).output.slices;
  const slices: OutputSlice[] = geometry.screens.map((g, i) => {
    const base = current[i] ?? createDefaultSlice(`screen-${t}-${i}`, g.name, g.name.replace(/\s+/g, ''));
    return {
      ...base,
      name: g.name,
      enabled: true,
      cropX: g.cropX, cropY: g.cropY, cropW: g.cropW, cropH: g.cropH,
      edgeBlendLeft: g.edgeBlendLeft,
      edgeBlendRight: g.edgeBlendRight,
      edgeBlendTop: g.edgeBlendTop,
      edgeBlendBottom: g.edgeBlendBottom,
      warpMode: 'rect',
      corners: undefined,
      meshGrid: undefined,
      overlapBand: undefined,
      ...routing(assignments[i], displays),
    };
  });
  settings.update((s) => ({
    ...s,
    output: { ...s.output, slices, masterCanvasWidth: geometry.canvasWidth, masterCanvasHeight: geometry.canvasHeight },
  }));
  // The project is drawn at the canvas size, so the picture is not scaled on its way to the outputs.
  const proj = get(project);
  if (proj.width !== geometry.canvasWidth || proj.height !== geometry.canvasHeight) {
    project.setProjectDimensions(geometry.canvasWidth, geometry.canvasHeight);
  }
  recordDiscreteAction();
}

/** Only re-route the existing Screens (Rig setup opened on its displays step). */
export function applyRigRouting(assignments: readonly RigAssignment[], displays: readonly DisplayInfo[]): void {
  settings.update((s) => ({
    ...s,
    output: {
      ...s.output,
      slices: s.output.slices.map((slice, i) => (assignments[i] ? { ...slice, ...routing(assignments[i], displays) } : slice)),
    },
  }));
  recordDiscreteAction();
}

/** Keep this rig as the machine's venue rig: restored on launch and by New Project. */
export function saveVenueRig(name: string): void {
  screenSetups.saveVenueRig(name);
}
