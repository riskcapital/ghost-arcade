/**
 * Export for iPad, pre-render: one exporter work item (a media item with
 * `action: 'prerender'`, src/lib/ipadShow/export/types.ts) to a file in the
 * export temp folder, and the writer's media item for it.
 *
 * Two kinds, one path (prerenderLayer: isolate, offline clock, seamless
 * loop, into the temp folder):
 * - a layer the iPad can't run (`prerender.layerId`, from the editor or the
 *   preset `presetId`), at its Timeline span when it has one;
 * - a shader's fallback video (`prerender.shader`): the shader alone, full
 *   frame, on a layer that exists only for the render.
 */
import { get } from 'svelte/store';
import { createLayer, type Layer, type MediaSource } from '../../types';
import type { ISFInputDef } from '../../types';
import type { IpadExportMediaItem } from '../export/types';
import { parseISF } from '../../isf/parser';
import { project } from '../../stores/layers';
import { prerenderSize, type PrerenderTier } from './plan';
import { prerenderLayer, prerenderMediaItem, type PrerenderCallbacks, type PrerenderResult } from './prerender';

type ShaderFallback = NonNullable<NonNullable<IpadExportMediaItem['prerender']>['shader']>;

/** The shader's source: carried in the item, else the app's own library copy. */
async function shaderSource(shader: ShaderFallback): Promise<string> {
  if (shader.text) return shader.text;
  const lib = shader.libraryPath ?? '';
  if (!/^ISF\/[^\\:]+\.fs$/i.test(lib) || lib.split('/').includes('..')) throw new Error('The shader for this fallback video has no source.');
  const response = await fetch(`./${lib.split('/').map(encodeURIComponent).join('/')}`);
  if (!response.ok) throw new Error(`The shader ${lib} could not be read.`);
  return response.text();
}

/** A layer showing only the shader, at the values the export gives it. Not added to the project. */
export async function shaderFallbackLayer(shader: ShaderFallback, name: string): Promise<Layer> {
  const code = await shaderSource(shader);
  const inputs = (parseISF(code).metadata.INPUTS ?? []) as ISFInputDef[];
  const id = `ipad-fallback-${shader.media}`;
  const source: MediaSource = {
    id: `${id}-source`,
    type: 'shader',
    src: shader.libraryPath ? `./${shader.libraryPath}` : 'ipad-fallback',
    name,
    shaderCode: code,
    shaderInputs: inputs,
    shaderValues: { ...(shader.params ?? {}) },
    shaderImageInputs: {},
  };
  return { ...createLayer(id, name, 'media'), source };
}

/** A layer of a preset, by id (a detached one may come as '<presetId>/<layerId>'). */
function presetLayer(presetId: string, layerId: string): Layer | null {
  const composition = get(project).vjMode?.compositions?.find((c) => c.id === presetId);
  const bare = layerId.startsWith(`${presetId}/`) ? layerId.slice(presetId.length + 1) : layerId;
  return (composition?.layers ?? []).find((l: Layer) => l.id === bare || l.id === layerId) ?? null;
}

export interface WorkItemOptions {
  tier: PrerenderTier;
  /** Output frame rate of the export (D3 caps the converted video by it). */
  fps?: 30 | 60;
  /** A length the dialog set for this item (seconds); else the item's own. */
  seconds?: number | null;
  afterFrame?: (index: number, time: number) => Promise<void> | void;
}

/**
 * Pre-render one exporter work item into the export temp folder. Returns the
 * pre-render and the package writer's media item (`{ path, name, source:
 * { temp }, job }`) to put in the writer's plan.
 */
export async function prerenderWorkItem(
  item: IpadExportMediaItem,
  opts: WorkItemOptions,
  cb: PrerenderCallbacks = {},
): Promise<{ result: PrerenderResult; media: ReturnType<typeof prerenderMediaItem> }> {
  const work = item.prerender;
  if (item.action !== 'prerender' || !work || !item.file) throw new Error(`${item.name} is not a pre-render.`);
  const span = work.span ? { start: work.span[0], end: work.span[1] } : null;
  let subject: Layer | string;
  if (work.shader) {
    subject = await shaderFallbackLayer(work.shader, item.name);
  } else {
    const layer = work.presetId ? presetLayer(work.presetId, work.layerId) : null;
    subject = layer ?? work.layerId;
  }
  const result = await prerenderLayer(subject, {
    size: prerenderSize(item.need, opts.tier),
    seconds: opts.seconds ?? work.seconds,
    span,
    afterFrame: opts.afterFrame,
  }, cb);
  const media = prerenderMediaItem(result, {
    path: item.file,
    name: item.name,
    need: item.need,
    target: { tier: opts.tier, fps: opts.fps ?? 30 },
  });
  return { result, media };
}
