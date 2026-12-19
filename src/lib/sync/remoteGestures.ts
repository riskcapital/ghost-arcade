/**
 * Mapping gestures from a linked iPad (Desktop Link): begin, its point updates, commit. While one is
 * open the edits it makes are one undo step here, recorded when it commits; a gesture that started
 * from geometry the desktop no longer has (someone changed the layer meanwhile) is refused as a
 * conflict, so the operator can choose. A gesture whose commit never comes ends by itself.
 */
import { mapGeometrySignature } from './mapGeometrySignature';

type Hooks = {
  /** The layer as it is now (raw project layer), or null when it is gone. */
  layer: (id: string) => Parameters<typeof mapGeometrySignature>[0] | null;
  begin: () => void;
  end: (commit: boolean) => void;
  send: (msg: Record<string, unknown>) => void;
};

/** A gesture left open this long (its commit lost) ends by itself, keeping what it did. */
export const GESTURE_TIMEOUT_MS = 10_000;

export class RemoteGestures {
  private open = new Map<string, { layerId: string; timer: ReturnType<typeof setTimeout> }>();
  /** Gestures refused as conflicts (newest last, bounded): their point edits are dropped. */
  private refused = new Set<string>();
  constructor(private hooks: Hooks) {}

  get count() { return this.open.size; }

  begin(msg: { gestureId?: unknown; layerId?: unknown; base?: unknown }) {
    const gestureId = String(msg.gestureId ?? ''), layerId = String(msg.layerId ?? '');
    if (!gestureId || !layerId || this.open.has(gestureId)) return;
    const layer = this.hooks.layer(layerId);
    const now = mapGeometrySignature(layer);
    if (!layer || (typeof msg.base === 'string' && msg.base && msg.base !== now)) {
      this.hooks.send({ type: 'mapping_edit_conflict', gestureId, layerId, base: now, gone: !layer });
      this.refused.add(gestureId);
      if (this.refused.size > 64) this.refused.delete(this.refused.values().next().value as string);
      return;
    }
    this.hooks.begin();
    this.open.set(gestureId, { layerId, timer: setTimeout(() => this.commit({ gestureId }), GESTURE_TIMEOUT_MS) });
  }

  /**
   * Whether an edit may be applied: not when it belongs to a gesture refused as a conflict (the iPad
   * sends its points right behind the begin, before it hears the answer). Edits without a gesture
   * (older iPads, phones) always may.
   */
  accepts(msg: { gestureId?: unknown }): boolean {
    // A tagged edit needs its gesture open here: refused, already committed, timed out or never begun are all dropped.
    return typeof msg.gestureId !== 'string' || this.open.has(msg.gestureId);
  }

  commit(msg: { gestureId?: unknown }) {
    const gestureId = String(msg.gestureId ?? '');
    const g = this.open.get(gestureId);
    if (!g) return;
    clearTimeout(g.timer);
    this.open.delete(gestureId);
    this.hooks.end(true);
    this.hooks.send({ type: 'mapping_edit_ack', gestureId, layerId: g.layerId, base: mapGeometrySignature(this.hooks.layer(g.layerId)) });
  }

  /** The iPad's link went away: every gesture it had open ends, keeping what it did. */
  endAll() { for (const id of [...this.open.keys()]) this.commit({ gestureId: id }); }
}
