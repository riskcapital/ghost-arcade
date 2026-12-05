/**
 * Group arrangements over time.
 *
 * With Live key on and the playhead parked, regrouping pieces in the Layers
 * panel (ungrouping, making new groups from the same pieces) is held like
 * any other Live key change. Update puts it on the Timeline from where it
 * was made, and puts the project's own groups back as they were:
 *
 *   - a project group that was ungrouped (or whose pieces changed) comes
 *     apart there: its `group:apart` line is keyed on from that moment, so
 *     its pieces play on their own content (renderer/groupsApart.ts);
 *   - a group made meanwhile becomes a Timeline group row
 *     (where/groupRows.ts) with the same pieces, Unified or Individual as
 *     it was set, and a block from that moment showing its content.
 *
 * Discard puts the project's groups back and writes nothing.
 *
 * This module is the pure part: what the regroup was, and the project's
 * layers with their groups put back.
 */
import type { Layer, ShowClipMedia } from '../types';
import { mediaOfLayer } from './lines/contentRecorder';

type L = Pick<Layer, 'id' | 'name' | 'type' | 'source'> & { parentGroupId?: string | null; groupConfig?: Layer['groupConfig'] };

const isGroup = (l: Pick<Layer, 'type'>) => String(l.type) === 'group';

/** A group's pieces, in the layers' order. */
export function groupMembers(layers: readonly L[], groupId: string): string[] {
  return layers.filter((l) => !isGroup(l) && l.parentGroupId === groupId).map((l) => l.id);
}

/** The grouping only: each group's pieces (sorted), as one comparable string per group. */
function membersKey(layers: readonly L[], groupId: string): string {
  return groupMembers(layers, groupId).slice().sort().join('|');
}

/** Did the grouping change between these two layer lists (groups made, removed, or pieces moved between groups). */
export function groupingChanged(before: readonly L[], after: readonly L[]): boolean {
  const was = new Map(before.map((l) => [l.id, l]));
  const now = new Map(after.map((l) => [l.id, l]));
  for (const l of before) if (isGroup(l) && !now.has(l.id)) return true;
  for (const l of after) {
    if (isGroup(l)) { if (!was.has(l.id)) return true; continue; }
    const old = was.get(l.id);
    if (old && (old.parentGroupId ?? null) !== (l.parentGroupId ?? null)) return true;
  }
  return false;
}

export interface FormedGroup {
  /** The project group it was made as (gone again once the groups are put back). */
  id: string;
  name: string;
  /** Its pieces, in the layers' order. */
  memberIds: string[];
  unified: boolean;
  /** What the group showed, or null (an empty block is not made). */
  media: ShowClipMedia | null;
}

export interface GroupArrangement {
  /** Project groups that come apart (ungrouped, or their pieces changed). */
  apart: string[];
  /** Groups made meanwhile, as Timeline group rows. */
  formed: FormedGroup[];
}

/** What a regroup from `before` to `after` puts on the Timeline. */
export function planGroupArrangement(before: readonly L[], after: readonly L[]): GroupArrangement {
  const was = new Map(before.filter(isGroup).map((l) => [l.id, l]));
  const now = new Map(after.filter(isGroup).map((l) => [l.id, l]));
  const apart: string[] = [];
  for (const g of was.values()) {
    // A group with no pieces showed nothing: nothing comes apart.
    if (!groupMembers(before, g.id).length) continue;
    if (!now.has(g.id) || membersKey(before, g.id) !== membersKey(after, g.id)) apart.push(g.id);
  }
  const formed: FormedGroup[] = [];
  for (const g of now.values()) {
    const memberIds = groupMembers(after, g.id);
    if (!memberIds.length) continue;
    if (was.has(g.id) && membersKey(before, g.id) === membersKey(after, g.id)) continue;
    const source = g.groupConfig?.shaderSource ?? g.source ?? null;
    formed.push({
      id: g.id,
      name: (g.name ?? '').trim() || 'Group',
      memberIds,
      unified: g.groupConfig?.shaderMode === 'unified',
      media: source ? mediaOfLayer({ source }) : null,
    });
  }
  return { apart, formed };
}

/**
 * `now` with the grouping of `before` put back: groups made since are
 * removed, groups removed since come back where they were, and every piece
 * is in the group it was in. Anything else in `now` (a setting changed on a
 * piece or a group, a piece added) stays. The same array when nothing moves.
 */
export function restoreGrouping<T extends L>(now: readonly T[], before: readonly T[]): T[] {
  const was = new Map(before.map((l) => [l.id, l]));
  const groupsBefore = new Set(before.filter(isGroup).map((l) => l.id));
  let changed = false;
  let out: T[] = [];
  for (const l of now) {
    if (isGroup(l) && !groupsBefore.has(l.id)) { changed = true; continue; }
    if (!isGroup(l)) {
      const old = was.get(l.id);
      const parent = old ? (old.parentGroupId ?? null) : (l.parentGroupId && !groupsBefore.has(l.parentGroupId) ? null : (l.parentGroupId ?? null));
      if ((l.parentGroupId ?? null) !== parent) {
        changed = true;
        out.push({ ...l, parentGroupId: parent });
        continue;
      }
    }
    out.push(l);
  }
  // Groups removed since come back just before the layer that followed them.
  const have = new Set(out.map((l) => l.id));
  for (let i = 0; i < before.length; i++) {
    const g = before[i];
    if (!isGroup(g) || have.has(g.id)) continue;
    changed = true;
    let at = out.length;
    for (let j = i + 1; j < before.length; j++) {
      const k = out.findIndex((l) => l.id === before[j].id);
      if (k >= 0) { at = k; break; }
    }
    out = [...out.slice(0, at), g, ...out.slice(at)];
    have.add(g.id);
  }
  return changed ? out : (now as T[]);
}
