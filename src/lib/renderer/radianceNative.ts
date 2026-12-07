// Light Bounce (radiance cascades) on native graph layers. A layer's
// lightBounce config lists light layers (emitters) and the surface they fall
// on: the layer itself or a picked image/video layer, with relief from a
// height image, a depth layer, the surface's own luminance, or none. The
// first emitter drawn by a native graph (the carrier) runs the cascades: its
// picture, plus every other emitter's frame added on top, is the light; the
// core marches it over the relief and replaces the carrier's picture with
// the lit surface plus the light. On the mapped screen (SCREEN_SURFACE) the
// surface is a white wall: only the light and its shadows are drawn, for the
// projector to add to the real wall.

import type { LightBounceConfig } from '$lib/types';
import { GRAPH_EMITTER_TYPES, QUALITY_SCALE, SCREEN_SURFACE } from '$lib/utils/lightBounce';
import { LINES_TRAIL_SHADER_ID } from './linesNative';

/** App lights are display-range pictures (at most 1); the cascades were
 *  tuned on HDR emitters about six times brighter. */
const LDR_LIGHT_GAIN = 6;
/** The mapped screen's white wall reflects like a typical painted or stone
 *  wall (the facade stills' albedo), so its light keeps the same strength. */
const SCREEN_WALL_ALBEDO = 0.18;

interface LayerLike {
  id: string;
  type: string;
  visible?: boolean;
  lightBounce?: LightBounceConfig | null;
}

export interface LightBounceJob {
  /** The layer whose config this is. */
  hostLayerId: string;
  config: LightBounceConfig;
  /** The layer the light falls on, or SCREEN_SURFACE. */
  surfaceLayerId: string;
  /** The graph emitter that runs the cascades. */
  carrierId: string;
  /** Every other emitter, added into the carrier's light. */
  extraEmitterIds: string[];
}

/** The Light Bounce `layerId` carries, if any: the first enabled config
 *  whose first visible graph-drawn emitter is that layer. */
export function lightBounceJobFor(layers: readonly LayerLike[], layerId: string): LightBounceJob | null {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  for (const host of layers) {
    const config = host.lightBounce;
    if (!config?.enabled || !config.emitters.includes(layerId)) continue;
    const surfaceLayerId = config.surfaceLayerId ?? host.id;
    if (surfaceLayerId !== SCREEN_SURFACE && !byId.has(surfaceLayerId)) continue;
    const live = config.emitters.filter((e) => e !== surfaceLayerId && byId.get(e)?.visible !== false && byId.has(e));
    const carrierId = live.find((e) => GRAPH_EMITTER_TYPES.has(byId.get(e)!.type));
    if (carrierId !== layerId) continue;
    return { hostLayerId: host.id, config, surfaceLayerId, carrierId, extraEmitterIds: live.filter((e) => e !== carrierId) };
  }
  return null;
}

interface RenderPass {
  target?: string;
  source_id?: string;
  texture?: string;
  [key: string]: unknown;
}

interface GraphConfig {
  textures?: Array<{ id: string; width: number; height: number; format: string }>;
  render_passes?: RenderPass[];
  [key: string]: unknown;
}

/** `config` lit by `job`, or unchanged without a job or a picture to light
 *  with. The layer's last pass into its own source frame is drawn twice:
 *  once into a light texture the cascades read (the other emitters' frames
 *  added in), once into the frame they replace. */
export function withRadiance<T extends GraphConfig>(
  config: T,
  options: { sourceId: string; width: number; height: number; job: LightBounceJob | null },
): T {
  const job = options.job;
  if (!job) return config;
  const passes = config.render_passes ?? [];
  const index = passes.map((pass) => pass.target === 'source_frame' && pass.source_id === options.sourceId).lastIndexOf(true);
  if (index < 0) return config;
  const light = `radiance:${options.sourceId}:light`;
  const show = passes[index];
  const { source_id: _source, include_snapshot: _snapshot, seq: _seq, ...rest } = show;
  // The picture is drawn once, into the light; the cascades then overwrite
  // the layer's frame with the lit surface, so the frame only needs a cheap
  // pass that keeps it this job's (seq, snapshot) for the core.
  const toLight: RenderPass = {
    ...rest,
    name: `${String(show.name ?? 'pass')}-radiance-light`,
    target: 'texture',
    texture: light,
    clear: true,
    clear_color: [0, 0, 0, 0],
  };
  const copy = (name: string, target: Record<string, unknown>, blend: string, binding: Record<string, unknown>): RenderPass => ({
    name,
    shader_id: LINES_TRAIL_SHADER_ID,
    vertex_entry: 'vs_full',
    fragment_entry: 'fs_show',
    ...target,
    blend,
    primitive: 'triangle-list',
    vertex_count: 3,
    instance_count: 1,
    bindings: [{ binding: 1, ...binding }, { binding: 3, kind: 'source-frame-sampler' }],
  });
  const extras = job.extraEmitterIds.map((emitter) => copy(`radiance-light-${emitter}`,
    { target: 'texture', texture: light, clear: false }, 'add',
    { kind: 'source-frame-texture', source_id: `layer-frame:${emitter}`, allow_missing: true }));
  const frame = copy(`${String(show.name ?? 'pass')}-radiance-frame`,
    { target: 'source_frame', source_id: options.sourceId, include_snapshot: show.include_snapshot, seq: show.seq, clear: true, clear_color: [0, 0, 0, 0] },
    'replace', { kind: 'graph-texture', texture: light });
  const c = job.config;
  const onScreen = job.surfaceLayerId === SCREEN_SURFACE;
  const textures = [{ id: light, width: options.width, height: options.height, format: 'rgba16float' }];
  const walls: RenderPass[] = [];
  let surface = `layer-frame:${job.surfaceLayerId}`;
  if (onScreen) {
    // A white wall: cleared to white, the light added on top stays white.
    surface = `radiance:${options.sourceId}:wall`;
    textures.push({ id: surface, width: 4, height: 4, format: 'rgba8unorm' });
    walls.push(copy(`radiance-wall-${options.sourceId}`,
      { target: 'texture', texture: surface, clear: true, clear_color: [1, 1, 1, 1] }, 'add',
      { kind: 'graph-texture', texture: light }));
  }
  const picked = (c.relief === 'image' || c.relief === 'layer') && c.reliefLayerId ? `layer-frame:${c.reliefLayerId}` : null;
  const reliefFrom = picked ?? surface;
  // The white wall has no relief of its own to read.
  const flat = c.relief === 'none' || (onScreen && !picked);
  return {
    ...config,
    textures: [...(config.textures ?? []), ...textures],
    render_passes: [...passes.slice(0, index), toLight, ...extras, ...walls, frame, ...passes.slice(index + 1)],
    radiance: {
      emissive: light,
      occluders: reliefFrom,
      surface,
      output: options.sourceId,
      // Flat mode (height 0) would read the white wall as one big occluder.
      light_height: onScreen && !picked ? Math.max(1, c.lightHeight) : c.lightHeight,
      depth: flat ? 0 : c.depth,
      intensity: c.intensity * LDR_LIGHT_GAIN * (onScreen ? SCREEN_WALL_ALBEDO : 1),
      falloff: c.falloff,
      softness: c.softness,
      scale: QUALITY_SCALE[c.quality],
      ambient: 0.002,
    },
  };
}
