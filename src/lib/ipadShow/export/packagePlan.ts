/**
 * The exporter core's plan in the shape the package writer takes (`electron/ipad-export.cjs`,
 * documented at its top). The dialog runs the steps between: it gets each conversion's job spec
 * (D3) and each pre-render's and the soundtrack's temp file (D4, the soundtrack mix), and passes
 * them in here.
 */
import type { IpadReportItem, IpadShow } from '../ipadShowSchema';
import type { IpadExportMediaItem, IpadExportPlan } from './types';

export interface PackagePlan {
  projectId: string;
  name: string;
  target: IpadExportPlan['target'];
  requires: string[];
  show: IpadShow;
  report: IpadReportItem[];
  thumbs: { path: string; data: string }[];
  media: { path: string; name?: string; source: { project: string } | { temp: string }; job?: object }[];
  shaders: ({ path: string; text: string } | { path: string; library: string })[];
}

export interface PackagePlanSteps {
  /** The conversion spec for a file the package converts (ipad-export-media.cjs). Without one the
   *  source is packed as it is. */
  jobFor?: (item: IpadExportMediaItem) => object | undefined;
  /** Temp file names (in main's export temp folder) the renderer made: pre-renders and soundtracks
   *  by media item id. An item without one is left out (the iPad drops what is not packed). */
  temp?: Record<string, string>;
}

/**
 * Where a project file is, as main's package writer finds it: `mediaEntries()` matches the
 * location the project data holds (the asset's original path, a non-transient src, or the path
 * beside the project), never a library id. `fallback` when the item names none.
 */
export function projectLocation(item: Pick<IpadExportMediaItem, 'source'> | undefined, fallback = ''): string {
  const s = item?.source;
  return s?.assetRef?.originalPath || (s?.src && !s.src.startsWith('blob:') ? s.src : '') || s?.assetRef?.projectPath || fallback;
}

export function toPackagePlan(plan: IpadExportPlan, steps: PackagePlanSteps = {}): PackagePlan {
  const media: PackagePlan['media'] = [];
  const shaders: PackagePlan['shaders'] = [];
  for (const item of plan.media) {
    if (!item.file) continue;
    if (item.action === 'write-shader') {
      if (item.text) shaders.push({ path: item.file, text: item.text });
      else if (item.source?.src) shaders.push({ path: item.file, library: item.source.src });
      continue;
    }
    if (item.action === 'convert-video' || item.action === 'convert-image') {
      const project = projectLocation(item);
      if (!project) continue;
      const job = steps.jobFor?.(item);
      media.push({ path: item.file, name: item.name, source: { project }, ...(job ? { job } : {}) });
      continue;
    }
    if (item.action === 'prerender' || item.action === 'soundtrack') {
      const temp = steps.temp?.[item.id];
      if (!temp) continue;
      const job = item.action === 'prerender' ? steps.jobFor?.(item) : undefined;
      media.push({ path: item.file, name: item.name, source: { temp }, ...(job ? { job } : {}) });
    }
  }
  return {
    projectId: plan.projectId, name: plan.name, target: plan.target, requires: plan.requires, show: plan.show, report: plan.report,
    thumbs: plan.thumbs.filter((t) => t.dataUrl).map((t) => ({ path: t.file, data: t.dataUrl! })),
    media, shaders,
  };
}
