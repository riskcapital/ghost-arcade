/**
 * Group rules: what each child of a group draws once the group container is
 * gone. Pure, so the native sync and Export for iPad apply the same rules.
 *
 * The render core has no group pass: the container renders nothing and each
 * child becomes an effective layer whose source is the group's. Unified mode
 * maps the child's canvas box onto the shared full-canvas picture through
 * the ordinary cropRegion path (top-origin normalized coords), so slice
 * strips sample exactly their screen region — the same UV machinery media
 * cropping uses, which keeps vertical ordering correct.
 *
 * The live VJ routing (which feed a VJ row or VJ group selection shows right
 * now) reads app state, so the caller passes it in as `routeVj`.
 */
import type { Layer } from '../types';
import { withGroupsApart } from './groupsApart';
import { childCornersInGroup } from '../sync/groupWarp';
import { clampNumber } from '../sync/native/shared';

export interface GroupResolveHooks {
  /** Called on every loose layer (a copy) and every resolved child, after the
   *  group rules, so the caller can swap a VJ row or VJ group selection for
   *  the feed that is live. Omitted: the selection stays on the layer. */
  routeVj?: (target: Layer) => void;
}

const clamp01 = (value: number) => clampNumber(value, 0, 1);

/** Whether a layer list needs the group rules at all: it has a group or a
 *  group child, or something that shows or carries a VJ feed. */
export function groupResolveNeeds(layers: readonly Layer[]): { hasGroups: boolean; hasVjFeed: boolean } {
  let hasGroups = false;
  let hasVjFeed = false;
  for (const layer of layers) {
    if (String(layer.type) === 'group' || (layer as { parentGroupId?: string | null }).parentGroupId) {
      hasGroups = true;
    }
    if (String(layer.id).startsWith('vj-') || layer.id === '__vj-mix__' || layer.vjLayerIndex != null || layer.vjGroupId) hasVjFeed = true;
  }
  return { hasGroups, hasVjFeed };
}

/** The box a unified group's child shows of the group's full-canvas picture:
 *  its own corner box, clamped to the canvas, in the canvas's y-up corner
 *  coordinates. Null when the child has no corners. */
export function unifiedChildBox(child: Pick<Layer, 'corners'>): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const c = child.corners;
  if (!c) return null;
  return {
    minX: clamp01(Math.min(c.topLeft.x, c.topRight.x, c.bottomLeft.x, c.bottomRight.x)),
    maxX: clamp01(Math.max(c.topLeft.x, c.topRight.x, c.bottomLeft.x, c.bottomRight.x)),
    minY: clamp01(Math.min(c.topLeft.y, c.topRight.y, c.bottomLeft.y, c.bottomRight.y)),
    maxY: clamp01(Math.max(c.topLeft.y, c.topRight.y, c.bottomLeft.y, c.bottomRight.y)),
  };
}

/**
 * The layers as the core draws them: groups dropped, each child carrying
 * its group's source, opacity, blend, effects, edge effects, unified crop
 * and warp. A group that has come apart is drawn as its pieces alone.
 */
export function resolveGroupLayers(input: Layer[], hooks: GroupResolveHooks = {}): Layer[] {
  const layers = withGroupsApart(input);
  const routeVj = hooks.routeVj ?? (() => {});
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const out: Layer[] = [];
  for (const layer of layers) {
    if (String(layer.type) === 'group') continue;
    const groupId = (layer as { parentGroupId?: string | null }).parentGroupId;
    if (!groupId) {
      const solo = { ...layer } as Layer;
      routeVj(solo);
      out.push(solo);
      continue;
    }
    const group = byId.get(groupId);
    if (!group) { out.push(layer); continue; }
    if (!group.visible) continue;
    const config = (group as { groupConfig?: { shaderMode?: string; overrideStyles?: boolean; shaderSource?: Layer['source'] } }).groupConfig;
    const shaderSource = config?.shaderSource ?? group.source ?? null;
    // A group set to a VJ source (VJ Mix = -1, or a specific deck row)
    // routes that stream into every child — the group's own VJ selection
    // is the master feed for its slices.
    const groupVjRaw = group.vjLayerIndex == null ? NaN : Number(group.vjLayerIndex);
    const hasGroupVj = Number.isFinite(groupVjRaw);
    const groupVjGroupId = group.vjGroupId;
    const hasGroupVjGroup = !!groupVjGroupId;
    const child = { ...layer } as Layer;
    (child as { opacity: number }).opacity = clampNumber((layer.opacity ?? 1) * (group.opacity ?? 1), 0, 1);
    // The native scene has no group compositing pass — the container is
    // dropped and children render flat. A non-normal blend on the group
    // (the VJ MAP slot blend, or a group blend in the editor) therefore
    // rides onto each child so "this slot blends with the stack below"
    // still holds. Children keep their own blend under a 'normal' group.
    if (group.blendMode && group.blendMode !== 'normal') {
      (child as { blendMode: Layer['blendMode'] }).blendMode = group.blendMode;
    }
    // Group effects run on every child after its own, the way the editor's
    // group pass applies them; Override effects makes them replace the
    // child's own. A mask child draws no picture for them to change.
    if ((group.effects?.length ?? 0) > 0 && child.type !== 'mask') {
      (child as { effects: Layer['effects'] }).effects = config?.overrideStyles
        ? group.effects
        : [...(layer.effects ?? []), ...group.effects];
    }
    // Group edge effects always apply to the child shapes (the editor's
    // group pass does the same), each child tracing its own outline.
    if (group.edgeEffects?.enabled && (group.edgeEffects.effects?.length ?? 0) > 0) {
      (child as { edgeEffects: Layer['edgeEffects'] }).edgeEffects = group.edgeEffects;
    }
    // A mask child has no content to replace; given the group's source it
    // would be routed as a media layer and stop masking.
    if (child.type === 'mask') {
      // keeps its own (empty) source
    } else if (hasGroupVj) {
      (child as { vjLayerIndex?: number }).vjLayerIndex = Math.round(groupVjRaw);
      child.vjGroupId = undefined;
    } else if (hasGroupVjGroup) {
      child.vjLayerIndex = undefined;
      child.vjGroupId = groupVjGroupId;
    } else if (shaderSource) {
      (child as { source: Layer['source'] }).source = shaderSource;
      // The group owns the effective source. Keep saved child assignments
      // intact, but prevent their VJ row/group routes replacing this shader.
      child.vjLayerIndex = undefined;
      child.vjGroupId = undefined;
    }
    routeVj(child);
    if (hasGroupVj || hasGroupVjGroup || shaderSource) {
      if (config?.shaderMode === 'unified') {
        const box = unifiedChildBox(layer);
        if (box) {
          // Corners are canvas Y-up and the crop pipeline takes a
          // top-origin rect (nativeLayerUvState converts it with
          // `1 - y - h`), so the band a child shows is simply its own
          // corner box — same for decoded media and for core-rendered
          // feeds (group shader, vj_layer_index).
          (child as { cropRegion: Layer['cropRegion'] }).cropRegion = {
            x: box.minX,
            y: box.minY,
            width: Math.max(0.001, box.maxX - box.minX),
            height: Math.max(0.001, box.maxY - box.minY),
          };
        }
        (child as { contentFit: Layer['contentFit'] }).contentFit = 'stretch';
      } else if (config?.overrideStyles && group.contentFit) {
        (child as { contentFit: Layer['contentFit'] }).contentFit = group.contentFit;
      }
    }
    // The group's warp carries the child (after the unified crop above,
    // which reads the child's own, unwarped corners).
    (child as { corners: Layer['corners'] }).corners = childCornersInGroup(layer, group);
    out.push(child);
  }
  return out;
}
