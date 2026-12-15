/**
 * Fallback videos for shaders the iPad may not draw (heavy on this tier, failing to compile, or
 * unchecked): the pre-flight (`buildPreflight(...).fallbacks`) names them, and this adds to the
 * plan, for each one, a pre-rendered video media item, the shader's `fallback` pointing at it, and
 * a `prerender` work item that D4 and the dialog handle like any other pre-render. Pure: returns a
 * new plan.
 */
import type { IpadMedia } from '../ipadShowSchema';
import { canonical, pathSegment, safeId } from './ids';
import type { IpadExportMediaItem, IpadExportPlan } from './types';

export interface ShaderFallbackRequest {
  /** The shader's media id. */
  media: string;
  name: string;
  reason: 'heavy' | 'compile-failed' | 'uncertain';
  surfaces?: string[];
}

/** The fallback video's media id for a shader. */
export const fallbackId = (shaderId: string) => safeId(`fb-${shaderId}`);

export function addShaderFallbacks(plan: IpadExportPlan, fallbacks: readonly ShaderFallbackRequest[], options: { seconds?: number } = {}): IpadExportPlan {
  const seconds = options.seconds ?? 20;
  const media: IpadMedia[] = plan.show.media.map((m) => ({ ...m }) as IpadMedia);
  const work: IpadExportMediaItem[] = plan.media.map((w) => ({ ...w }));
  const fps = plan.target.fps;
  for (const f of fallbacks) {
    const shader = media.find((m) => m.id === f.media);
    if (!shader || (shader.kind !== 'shader' && shader.kind !== 'voice')) continue;
    const id = fallbackId(shader.id);
    const shaderWork = work.find((w) => w.id === shader.id);
    const usedBy = shaderWork?.usedBy.length ? shaderWork.usedBy : [...new Set(plan.show.presets.flatMap((p) => p.states).filter((s) => s.content && 'media' in s.content && s.content.media === shader.id).map((s) => s.surface))].sort();
    const need = shaderWork?.need ?? { width: plan.target.output.width, height: plan.target.output.height };
    const file = `media/video/${pathSegment(id)}.mp4`;
    // Spans of the programs where it plays (the pre-render covers the longest, up to the default).
    let span: [number, number] | undefined;
    for (const p of plan.show.programs) for (const t of p.tracks) for (const g of t.segments) {
      if (!g.state.content || !('media' in g.state.content) || g.state.content.media !== shader.id) continue;
      span = span ? [Math.min(span[0], g.start), Math.max(span[1], g.end)] : [g.start, g.end];
    }
    (shader as { fallback?: string }).fallback = id;
    if (!media.some((m) => m.id === id)) {
      media.push({ id, kind: 'video', name: shader.name, file, width: need.width || 1920, height: need.height || 1080, fps, duration: seconds, codec: 'hevc', alpha: 'none', origin: { prerendered: true, from: shader.name } });
    }
    const item: IpadExportMediaItem = {
      id, kind: 'video', name: shader.name, action: 'prerender', file, need: { ...need }, usedBy,
      prerender: {
        layerId: usedBy[0] ?? shader.id, presetId: null, surface: usedBy[0] ?? '', seconds, ...(span ? { span } : {}), reason: `shader:${f.reason}`,
        shader: { media: shader.id, ...(shaderWork?.text ? { text: shaderWork.text } : {}), ...('libraryPath' in shader && shader.libraryPath ? { libraryPath: shader.libraryPath } : {}), ...(shader.kind === 'shader' && shader.defaults ? { params: shader.defaults } : {}) },
      },
    };
    const at = work.findIndex((w) => w.id === id);
    if (at >= 0) work[at] = item; else work.push(item);
  }
  media.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  work.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { ...plan, show: canonical({ ...plan.show, media }), media: work, stats: { ...plan.stats, media: media.length } };
}
