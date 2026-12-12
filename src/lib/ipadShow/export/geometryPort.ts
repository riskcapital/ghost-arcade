/**
 * The geometry the exporter core needs, in one place: the chosen Screen and program size, each
 * surface's geometry, placement and fit, the output correction and the group rules. Everything
 * here goes through `geometry.ts` (spec 2.2–2.9); this module only adds the program size and the
 * choice of Screen, and carries each group child's group through the scene builders' copies.
 */
import type { IpadOutput, IpadReportItem, IpadSurfaceState } from '../ipadShowSchema';
import type { Layer, OutputSliceShape, Project } from '../../types';
import {
  exportScreen, maskLayersAbove, outputWarpFor, resolveExportLayers, surfaceGeometry as d2SurfaceGeometry,
  type ExportGroupInfo, type ExportScreen as D2Screen, type PaintMaskRasterizer, type SurfaceGeometry as D2SurfaceGeometry,
} from './geometry';

/** The Screen the iPad replaces, with the program it renders. */
export interface ExportScreen {
  sliceId: string | null;
  name: string;
  /** The program the iPad renders, px. */
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  /** geometry.ts's Screen. */
  frame: D2Screen;
  slice: OutputSliceShape | null;
}

export interface ProjectOutputView {
  width?: number;
  height?: number;
  outputSlices?: unknown[];
  outputMasterCanvasWidth?: number;
  outputMasterCanvasHeight?: number;
  outputMasterWarp?: unknown;
}

/** Layer tags the exporter puts on group children (kept through every spread copy). */
export type GroupTagged = Layer & { _ipadGroup?: string; _ipadGroupInfo?: ExportGroupInfo };

const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function screenOf(project: ProjectOutputView, slice: OutputSliceShape | null): ExportScreen {
  const masterW = finite(project.outputMasterCanvasWidth, finite(project.width, 1920));
  const masterH = finite(project.outputMasterCanvasHeight, finite(project.height, 1080));
  const frame = exportScreen(slice);
  return {
    sliceId: frame.sliceId, name: frame.name, rotation: frame.rotation, frame, slice,
    width: Math.max(16, Math.round(frame.cropW * masterW)), height: Math.max(16, Math.round(frame.cropH * masterH)),
  };
}

/** The Screens a project has, in its order (enabled slices only). */
export function projectScreens(project: ProjectOutputView): ExportScreen[] {
  const slices = (Array.isArray(project.outputSlices) ? project.outputSlices : []) as OutputSliceShape[];
  return slices.filter((s) => s && s.enabled !== false && typeof s.id === 'string').map((s) => screenOf(project, s));
}

/** The chosen Screen: a slice id, null for the whole canvas, undefined for the default (the
 *  largest slice, as the dialog proposes). */
export function chooseScreen(project: ProjectOutputView, sliceId: string | null | undefined): ExportScreen {
  const screens = projectScreens(project);
  if (sliceId === null || !screens.length) return screenOf(project, null);
  if (sliceId !== undefined) return screens.find((s) => s.sliceId === sliceId) ?? screenOf(project, null);
  return [...screens].sort((a, b) => b.width * b.height - a.width * a.height)[0];
}

export interface GeometryOptions {
  surfaceId?: string;
  /** The stack the layer is drawn in (groups flattened) and its place there, for mask layers. */
  stack?: readonly Layer[];
  index?: number;
  rasterizePaintMask?: PaintMaskRasterizer;
}

/** One layer's surface on the Screen (geometry.ts `surfaceGeometry`). */
export function surfaceGeometry(layer: Layer, screen: ExportScreen, opts: GeometryOptions = {}): D2SurfaceGeometry {
  const tagged = layer as GroupTagged;
  return d2SurfaceGeometry(layer, screen.frame, {
    ...(opts.surfaceId ? { surfaceId: opts.surfaceId } : {}),
    program: { width: screen.width, height: screen.height },
    group: tagged._ipadGroupInfo ?? null,
    ...(opts.stack && opts.index !== undefined ? { maskLayers: maskLayersAbove(opts.stack, opts.index) } : {}),
    ...(opts.rasterizePaintMask ? { rasterizePaintMask: opts.rasterizePaintMask } : {}),
  });
}

/** Fit and placement of a layer's picture (spec 2.9), as geometry.ts works them out. */
export function statePlacement(layer: Layer, screen: ExportScreen): Pick<IpadSurfaceState, 'fit' | 'placement'> {
  const g = surfaceGeometry(layer, screen);
  return { fit: g.fit, ...(g.placement ? { placement: g.placement } : {}) };
}

/** The output correction for the Screen: rotation, the Master Warp and the Screen's warp, the
 *  Screen's grade and edge blend. */
export function outputFor(screen: ExportScreen, project: ProjectOutputView, report: (item: IpadReportItem) => void): IpadOutput {
  const out: IpadOutput = { rotation: screen.rotation };
  const warp = outputWarpFor(screen.frame, project as Pick<Project, 'outputMasterWarp'>, { width: screen.width, height: screen.height });
  if (warp.warp) out.warp = warp.warp;
  for (const item of warp.reportItems) report(item);
  const s = screen.slice;
  if (!s) return out;
  const grade = { brightness: finite(s.brightness, 1), gamma: finite(s.gamma, 1), contrast: finite(s.contrast, 1), black: [finite(s.blackLevelR, 0), finite(s.blackLevelG, 0), finite(s.blackLevelB, 0)] as [number, number, number] };
  if (grade.brightness !== 1 || grade.gamma !== 1 || grade.contrast !== 1 || grade.black.some((v) => v !== 0)) out.grade = grade;
  const eb = { left: finite(s.edgeBlendLeft, 0), right: finite(s.edgeBlendRight, 0), top: finite(s.edgeBlendTop, 0), bottom: finite(s.edgeBlendBottom, 0), gamma: finite(s.edgeBlendGamma, 1) };
  if (eb.left || eb.right || eb.top || eb.bottom) out.edgeBlend = eb;
  return out;
}

/**
 * Groups flattened as the core draws them (renderer/groupResolve.ts through geometry.ts), each
 * child tagged with its top-level group and, in a unified group, the part of the shared picture
 * it shows.
 */
export function resolveGroupLayers(input: readonly Layer[]): Layer[] {
  if (!input.some((l) => l.type === 'group' || l.parentGroupId)) return input as Layer[];
  const { layers, groupOf } = resolveExportLayers(input as Layer[]);
  return layers.map((l) => {
    const info = groupOf.get(l.id);
    return info ? ({ ...l, _ipadGroup: info.groupId, _ipadGroupInfo: info } as GroupTagged) : l;
  });
}
