/**
 * A group that has come apart (`groupConfig.apart`, keyed on the Timeline
 * as `group:apart`): from that moment its pieces play on their own, each
 * showing its own content, and the group's content shows nowhere. The
 * project's grouping is unchanged; only what is drawn is.
 */
import type { Layer } from '../types';

/** Is this layer a group that has come apart. */
export function isGroupApart(layer: Pick<Layer, 'type'> & { groupConfig?: { apart?: boolean } | null } | null | undefined): boolean {
  return !!layer && String(layer.type) === 'group' && layer.groupConfig?.apart === true;
}

/** The layers as drawn: pieces of a group that has come apart are on their own, and the group is gone. The same array when no group has. */
export function withGroupsApart<T extends Layer>(layers: T[]): T[] {
  let apart: Set<string> | null = null;
  for (const l of layers) if (isGroupApart(l)) (apart ??= new Set()).add(l.id);
  if (!apart) return layers;
  const out: T[] = [];
  for (const l of layers) {
    if (apart.has(l.id)) continue;
    const parent = l.parentGroupId;
    out.push(parent && apart.has(parent) ? { ...l, parentGroupId: null } : l);
  }
  return out;
}
