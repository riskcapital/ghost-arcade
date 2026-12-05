// Radiance cascades on a native graph layer: the layer's own picture becomes
// a light, and another layer (a mapped facade photo, a height map) the
// surface it falls on. The native core marches the light over the
// surface's relief (its red channel as height) and replaces the layer's
// picture with the lit surface plus the light itself.

export interface RadianceSettings {
  enabled: boolean;
  /** Layers whose pictures emit light. */
  emitterLayerIds: string[];
  /** The layer the light falls on (its picture is albedo and height). */
  surfaceLayerId: string | null;
  /** Optional height map layer; the surface itself when unset. */
  heightLayerId?: string | null;
  /** How far the light hangs off the surface, output px. */
  lightHeight: number;
  /** Output px of relief per unit of height (red channel). */
  depth: number;
  intensity: number;
  /** Output px over which light halves on top of the 1/r² falloff (0: off). */
  falloff: number;
  ambient: number;
}

export const DEFAULT_RADIANCE_SETTINGS: RadianceSettings = {
  enabled: false,
  emitterLayerIds: [],
  surfaceLayerId: null,
  heightLayerId: null,
  lightHeight: 40,
  depth: 24,
  intensity: 1.1,
  falloff: 260,
  ambient: 0.002,
};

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

/** `config` lit as an emitter for `layerId`, or unchanged when radiance is
 *  off, the layer does not emit, or the graph has no picture to light with.
 *  The layer's last pass into its own source frame is drawn twice: once into
 *  a light texture the cascades read, once into the frame they replace. */
export function withRadiance<T extends GraphConfig>(
  config: T,
  options: { layerId: string; sourceId: string; width: number; height: number; settings?: RadianceSettings | null },
): T {
  const settings = options.settings;
  if (!settings?.enabled || !settings.surfaceLayerId || !settings.emitterLayerIds.includes(options.layerId)) {
    return config;
  }
  if (settings.surfaceLayerId === options.layerId) return config;
  const passes = config.render_passes ?? [];
  const index = passes.map((pass) => pass.target === 'source_frame' && pass.source_id === options.sourceId).lastIndexOf(true);
  if (index < 0) return config;
  const light = `radiance:${options.sourceId}:light`;
  const show = passes[index];
  const { source_id: _source, include_snapshot: _snapshot, ...rest } = show;
  const toLight: RenderPass = {
    ...rest,
    name: `${String(show.name ?? 'pass')}-radiance-light`,
    target: 'texture',
    texture: light,
    clear: true,
    clear_color: [0, 0, 0, 0],
  };
  const surface = `layer-frame:${settings.surfaceLayerId}`;
  return {
    ...config,
    textures: [...(config.textures ?? []), { id: light, width: options.width, height: options.height, format: 'rgba16float' }],
    render_passes: [...passes.slice(0, index), toLight, ...passes.slice(index)],
    radiance: {
      emissive: light,
      occluders: settings.heightLayerId ? `layer-frame:${settings.heightLayerId}` : surface,
      surface,
      output: options.sourceId,
      light_height: settings.lightHeight,
      depth: settings.depth,
      intensity: settings.intensity,
      falloff: settings.falloff,
      ambient: settings.ambient,
    },
  };
}
