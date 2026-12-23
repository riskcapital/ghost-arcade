// Specters: the native 3D instruments (GPU shaders of the native catalog)
// as Media Tray content. Ordering, grouping, pictures, and the payload a
// Specter card or one of its Looks carries when it is dragged onto a VJ
// cell or the Mapping canvas. Pure, so it is tested without the tray.
import { INK_IDS } from '../forge/inkIds';
import { REEL_IDS } from '../forge/particleForms';
import { CHOREO_IDS } from '../forge/choreographIds';
import { isUpgradedSpecterId } from '../forge/apparition';
import { APPARITION_SHADER_PREFIX, type InstalledSystem } from '../apparition/registry';
import { FEATURED_SPECTERS } from '../apparition/studio/templates';
import { VISUAL_V3_IDS } from '../apparition/studio/visualV3Showcases';
import {
  NATIVE_READY_GPU_SHADER_CATALOG,
  getShaderDef,
} from '$lib/renderer/gpuShaderCatalog';
import type { GpuShaderDef, GpuShaderLook } from '$lib/renderer/gpuShaderTypes';
import type { Effect, GPULayerContent } from '$lib/types';
import { createDefaultGPULayerContent } from '$lib/types';
import { generateUUID } from '$lib/utils/uuid';
import type { VJClip } from '$lib/stores/vjClipLauncher';

export type SpecterGroup = 'apparition' | 'fluids' | 'data';

export const SPECTER_GROUPS: readonly { id: SpecterGroup; label: string }[] = [
  { id: 'apparition', label: 'Apparition 3D' },
  { id: 'fluids', label: 'Fluids & Swarms' },
  { id: 'data', label: 'Data & Depth' },
];

/** Showcase order: the signature Apparition scenes first. Ids not listed
 *  follow in catalog order. */
const FEATURED_ORDER = [
  'forge-mill', 'forge-loom', 'forge-tectonic', 'forge-bloom', 'forge-orrery', 'forge-eternal-bloom', 'forge-lumen-flora', 'forge-lens', 'forge-mercurial', 'planet', 'volumetric-balls', 'particle-field', 'gravity-wells', 'ink-cloud', 'smoke-3d', 'flythrough', ...REEL_IDS, ...CHOREO_IDS, ...INK_IDS, 'forge-matter',
  'fluid-riders', 'smoke-riders',
  'pixel-particles',
  'forge-sculpture', 'forge-room', 'depth-fx',
];

const DATA_IDS = new Set(['forge-sculpture', 'forge-room', 'depth-fx']);

const FEATURED_APPARITION_SET = new Set<string>(FEATURED_SPECTERS);

export function specterGroup(id: string): SpecterGroup {
  if (DATA_IDS.has(id)) return 'data';
  if (id.startsWith('forge-') || id.startsWith(APPARITION_SHADER_PREFIX) || id === 'apparition-stage' || isUpgradedSpecterId(id)) return 'apparition';
  return 'fluids';
}

/** Every Specter the native engine can draw, in showcase order. */
export function specterCatalog(catalog: readonly GpuShaderDef[] = NATIVE_READY_GPU_SHADER_CATALOG): GpuShaderDef[] {
  const rank = (id: string) => {
    const i = FEATURED_ORDER.indexOf(id);
    return i < 0 ? FEATURED_ORDER.length : i;
  };
  return catalog
    .map((def, index) => ({ def, index }))
    .sort((a, b) => rank(a.def.id) - rank(b.def.id) || a.index - b.index)
    .map(({ def }) => def);
}

/**
 * Full Media Library Specters list: newest flagship Studio Specters + signature
 * built-ins + all remaining installed featured & custom Studio Specters.
 */
export function specterCatalogWithApparition(
  installed: readonly InstalledSystem[],
  catalog: readonly GpuShaderDef[] = NATIVE_READY_GPU_SHADER_CATALOG,
): GpuShaderDef[] {
  const builtIns = specterCatalog(catalog);
  const valid = installed.filter((s): s is InstalledSystem & { def: GpuShaderDef } => !s.retired && !!s.def);
  if (!valid.length) return builtIns;

  const v3Ids = new Set<string>(VISUAL_V3_IDS);
  const featuredRank = (id: string) => {
    const i = (FEATURED_SPECTERS as readonly string[]).indexOf(id);
    return i < 0 ? FEATURED_SPECTERS.length : i;
  };
  const sortApparition = (list: Array<InstalledSystem & { def: GpuShaderDef }>) =>
    list
      .slice()
      .sort((a, b) => featuredRank(a.id) - featuredRank(b.id) || a.def.label.localeCompare(b.def.label))
      .map((s) => s.def);

  // Flagship Visual v3 Specters sit up front, followed by signature built-ins,
  // followed by all other featured and custom Apparition Studio Specters.
  const flagship = sortApparition(valid.filter((s) => v3Ids.has(s.id)));
  const rest = sortApparition(valid.filter((s) => !v3Ids.has(s.id)));
  const seen = new Set<string>();
  return [...flagship, ...builtIns, ...rest].filter((def) => {
    if (seen.has(def.id)) return false;
    seen.add(def.id);
    return true;
  });
}

/** Lookup map of shaderId -> thumbnail URL/data-URI for installed Apparition Studio Specters. */
export function apparitionThumbMap(installed: readonly InstalledSystem[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of installed) {
    if (s.retired) continue;
    if (s.thumbnail) map.set(s.shaderId, s.thumbnail);
    else if (FEATURED_APPARITION_SET.has(s.id)) map.set(s.shaderId, `./apparition-featured/${s.id}.jpg`);
  }
  return map;
}

export function filterSpecters(
  specters: readonly GpuShaderDef[],
  opts: { group: SpecterGroup | 'all' | 'starred' | 'studio'; query: string; starred: readonly string[] },
): GpuShaderDef[] {
  const q = opts.query.trim().toLowerCase();
  return specters.filter((s) =>
    (opts.group === 'all'
      || (opts.group === 'starred'
        ? opts.starred.includes(s.id)
        : opts.group === 'studio'
          ? s.id.startsWith(APPARITION_SHADER_PREFIX)
          : specterGroup(s.id) === opts.group))
    && (!q || `${s.label} ${s.description} ${(s.looks ?? []).map((l) => l.label).join(' ')}`.toLowerCase().includes(q)));
}

const fileId = (id: string) => id.replace(/[^a-z0-9_-]+/gi, '-');

/** A Specter's picture (or one of its Looks', when that was rendered too),
 *  from the rendered set in public/gpu-shader-thumbs/index.json or an installed
 *  Apparition Studio bundle thumbnail. */
export function specterThumbUrl(
  id: string,
  baked: ReadonlySet<string>,
  lookId?: string | null,
  customThumbs?: ReadonlyMap<string, string> | null,
): string | null {
  if (lookId) {
    const lookFile = `${fileId(id)}__${fileId(lookId)}.jpg`;
    if (baked.has(lookFile)) return `./gpu-shader-thumbs/${lookFile}`;
  }
  const file = `${fileId(id)}.jpg`;
  if (baked.has(file)) return `./gpu-shader-thumbs/${file}`;
  const custom = customThumbs?.get(id);
  if (custom) return custom;
  if (id.startsWith(APPARITION_SHADER_PREFIX)) {
    const slug = id.slice(APPARITION_SHADER_PREFIX.length);
    if (FEATURED_APPARITION_SET.has(slug)) return `./apparition-featured/${slug}.jpg`;
  }
  return null;
}

/** What a dragged Specter card or Look carries. `type: 'gpu'` keeps it a
 *  plain GPU clip/layer, so saved shows and banks load unchanged. */
export interface SpecterPayload {
  id: string;
  type: 'gpu';
  name: string;
  src: string;
  shaderId: string;
  lookId?: string;
  lookLabel?: string;
  thumbnail?: string;
  /** A saved preset's settings, over the Specter's defaults and Look. */
  params?: Record<string, any>;
}

export function specterPayload(
  def: GpuShaderDef,
  look: GpuShaderLook | null,
  baked: ReadonlySet<string>,
  customThumbs?: ReadonlyMap<string, string> | null,
): SpecterPayload {
  const thumb = specterThumbUrl(def.id, baked, look?.id, customThumbs);
  return {
    id: look ? `specter:${def.id}:${look.id}` : `specter:${def.id}`,
    type: 'gpu',
    name: look ? `${def.label} · ${look.label}` : def.label,
    src: `specter://${def.id}`,
    shaderId: def.id,
    ...(look ? { lookId: look.id, lookLabel: look.label } : {}),
    ...(thumb ? { thumbnail: thumb } : {}),
  };
}

/** GPU content for a Specter on a Look: the shader's defaults, then the
 *  Look's settings, so a Look never inherits another's. */
export function specterContent(shaderId: string, lookId?: string | null, params?: Record<string, any> | null): { content: GPULayerContent; look: GpuShaderLook | null } {
  const content = createDefaultGPULayerContent();
  content.shaderId = shaderId;
  const def = getShaderDef(shaderId);
  const look = (lookId && def?.looks?.find((l) => l.id === lookId)) || null;
  content.params = { ...(def?.defaultParams ?? {}), ...(look?.params ?? {}), ...(params ?? {}) };
  if (look) {
    content.lookId = look.id;
    content.lookLabel = look.label;
  }
  return { content, look };
}

/** A Look's effect stack, as layer/clip effects. */
export function lookEffects(look: GpuShaderLook | null): Effect[] {
  return (look?.effects ?? []).map((e) => ({
    id: generateUUID(),
    type: e.type as Effect['type'],
    enabled: true,
    params: { ...(e.params ?? {}) } as Effect['params'],
  }));
}

/** A ready-to-fire VJ clip for a dropped GPU payload: a Specter card or
 *  Look (named and pictured), or the plain GPU Shader creator card. */
export function specterClip(payload: { name?: string; src?: string; shaderId?: string; lookId?: string; thumbnail?: string; params?: Record<string, any> }): VJClip {
  const { content, look } = specterContent(payload.shaderId || createDefaultGPULayerContent().shaderId, payload.lookId, payload.params);
  const def = getShaderDef(content.shaderId);
  const effects = lookEffects(look);
  return {
    id: generateUUID(),
    type: 'gpu',
    name: payload.params ? (payload.name || def?.label || 'Specter')
      : look && def ? `${def.label} · ${look.label}` : (payload.name || def?.label || 'Specter'),
    src: payload.src || `specter://${content.shaderId}`,
    ...(payload.thumbnail ? { thumbnail: payload.thumbnail } : {}),
    gpuLayerContent: content,
    ...(effects.length ? { effects } : {}),
  };
}

/** What a saved Specter preset carries when dragged or clicked. */
export function specterPresetPayload(preset: { id: string; name: string; shaderId: string; lookId?: string; params: Record<string, any>; thumbnail?: string }, fallbackThumbnail?: string | null): SpecterPayload {
  const thumbnail = preset.thumbnail || fallbackThumbnail;
  const look = preset.lookId ? getShaderDef(preset.shaderId)?.looks?.find((l) => l.id === preset.lookId) : undefined;
  return {
    id: `specter:preset:${preset.id}`,
    type: 'gpu',
    name: preset.name,
    src: `specter://${preset.shaderId}`,
    shaderId: preset.shaderId,
    ...(look ? { lookId: look.id, lookLabel: look.label } : {}),
    ...(thumbnail ? { thumbnail } : {}),
    params: { ...preset.params },
  };
}
