/**
 * Where Media forms find their pictures: the project's own layers (a 3D
 * model layer, a splat layer, an SVG layer), named in the form by the
 * layer's name or id, and text drawn with the app's own text renderer.
 * Nothing outside the person's show is read.
 */
import { get } from 'svelte/store';
import { project } from '../../stores/layers';
import { model3dApparitionSourceId, model3dMeshDiagonal } from '../../renderer/model3dApparition';
import { svgCreative3dMask, textCreative3dMask, type Creative3dMask } from '../../forge/creative3d';
import { setMediaResolver, type ResolvedMedia } from '../scene';
import { resolveCreatorAsset } from '../creatorAssets';
import { setMediaShapeSampler, type MediaKind } from './mediaNodes';
import { getApparitionSystem } from '../registry';
import type { Layer } from '../../types';

const KIND_LAYER: Record<string, string> = { model: 'model3d', splat: 'splat', svg: 'svg' };

export function findMediaLayer(source: string, kind: string): Layer | undefined {
  const want = KIND_LAYER[kind];
  const s = source.trim();
  if (!want || !s) return undefined;
  const layers = get(project).layers as Layer[];
  return layers.find((l) => l.type === want && l.id === s) ?? layers.find((l) => l.type === want && l.name === s);
}

function resolve(source: string, kind: string): ResolvedMedia | null {
  const direct = resolveCreatorAsset(source, kind);
  if (direct) return direct;
  const layer = findMediaLayer(source, kind);
  if (!layer) return null;
  if (kind === 'model') return { id: layer.id, sourceId: model3dApparitionSourceId(layer.id), diagonal: model3dMeshDiagonal(layer.id) };
  if (kind === 'splat') return layer.splatContent?.filePath ? { id: layer.id, path: layer.splatContent.filePath } : null;
  if (kind === 'svg') return layer.svgContent ? { id: layer.id, svg: layer.svgContent } : null;
  return null;
}

/** `count` points inside a mask's opaque part, -1..1 across its longer side. */
export function maskPoints(mask: Creative3dMask, count: number): Array<[number, number]> | null {
  if (!mask.w || !mask.h || !mask.b64) return null;
  const raw = atob(mask.b64);
  const inside: number[] = [];
  for (let i = 0; i < raw.length; i++) if (raw.charCodeAt(i) > 127) inside.push(i);
  if (!inside.length) return null;
  const k = 2 / Math.max(mask.w, mask.h);
  return Array.from({ length: count }, (_, j) => {
    const at = inside[Math.floor(((j * 2654435761) >>> 0) % inside.length)];
    return [((at % mask.w) - mask.w / 2) * k, (mask.h / 2 - Math.floor(at / mask.w)) * k] as [number, number];
  });
}

function sample(media: { kind: MediaKind; source: string; text: string; font: string; weight: number }, count: number) {
  if (media.kind === 'text') {
    const mask = textCreative3dMask({ text: media.text, fontFamily: media.font, fontWeight: media.weight, fontSize: 160, alignment: 'center' } as Parameters<typeof textCreative3dMask>[0]);
    return mask ? maskPoints(mask, count) : null;
  }
  if (media.kind === 'svg') {
    const layer = findMediaLayer(media.source, 'svg');
    const mask = layer?.svgContent ? svgCreative3dMask(layer.svgContent) : null;
    return mask ? maskPoints(mask, count) : null;
  }
  return null;
}

/** Model layers that playing systems (and the open Studio) show as media forms: their meshes go to the core. */
let studioRefs = new Set<string>();
export function setStudioMediaRefs(ids: Iterable<string>) {
  studioRefs = new Set(ids);
}
export function referencedMediaModels(layers: readonly Layer[]): Layer[] {
  const ids = new Set(studioRefs);
  for (const l of layers) {
    const shader = l.gpuLayerContent?.shaderId;
    const media = shader?.startsWith('apparition:') ? getApparitionSystem(shader)?.bundle?.manifest.stage.media : undefined;
    for (const m of media ?? []) if (m.kind === 'model') {
      const found = findMediaLayer(m.source, 'model');
      if (found) ids.add(found.id);
    }
  }
  return layers.filter((l) => ids.has(l.id) && l.type === 'model3d' && l.model3dContent);
}

/** What the person has that a Media form can show, for Random. */
export function availableMedia(): Array<{ kind: MediaKind; source: string }> {
  return (get(project).layers as Layer[]).flatMap((l): Array<{ kind: MediaKind; source: string }> =>
    l.type === 'model3d' && l.model3dContent ? [{ kind: 'model' as const, source: l.name }]
      : l.type === 'splat' && l.splatContent?.filePath ? [{ kind: 'splat' as const, source: l.name }]
      : l.type === 'svg' && l.svgContent ? [{ kind: 'svg' as const, source: l.name }] : []).slice(0, 12);
}

setMediaResolver(resolve);
setMediaShapeSampler(sample);
