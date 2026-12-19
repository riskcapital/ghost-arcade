import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GESTURE_TIMEOUT_MS, RemoteGestures } from './remoteGestures';
import { mapGeometrySignature } from './mapGeometrySignature';

const layer = (x = 0) => ({ warpMode: 'corners', corners: { topLeft: { x, y: 0 }, topRight: { x: 1, y: 0 }, bottomRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 1 } } });

function rig() {
  const layers = new Map([['L', layer()]]);
  const sent: Record<string, unknown>[] = [];
  let depth = 0, steps = 0;
  const g = new RemoteGestures({
    layer: (id) => layers.get(id) ?? null,
    begin: () => { depth++; },
    end: (commit) => { depth--; if (commit && depth === 0) steps++; },
    send: (m) => sent.push(m),
  });
  return { g, layers, sent, steps: () => steps, depth: () => depth };
}

describe('iPad mapping gestures on the desktop (sidecar M0)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('one gesture is one undo step, acknowledged with the new geometry', () => {
    const r = rig();
    r.g.begin({ gestureId: 'g', layerId: 'L', base: mapGeometrySignature(r.layers.get('L')) });
    expect(r.depth()).toBe(1);
    r.layers.set('L', layer(0.2)); // the point updates arrive meanwhile
    r.g.commit({ gestureId: 'g' });
    expect(r.steps()).toBe(1);
    expect(r.sent.at(-1)).toEqual({ type: 'mapping_edit_ack', gestureId: 'g', layerId: 'L', base: mapGeometrySignature(layer(0.2)) });
  });

  it('a gesture from geometry the desktop no longer has is a conflict, and starts nothing', () => {
    const r = rig();
    const stale = mapGeometrySignature(layer(0.5));
    r.g.begin({ gestureId: 'g', layerId: 'L', base: stale });
    expect(r.depth()).toBe(0);
    expect(r.sent.at(-1)).toMatchObject({ type: 'mapping_edit_conflict', gestureId: 'g', layerId: 'L', base: mapGeometrySignature(layer()) });
    // Its points, already on their way, are not applied; other gestures' and plain edits are.
    expect(r.g.accepts({ gestureId: 'g' })).toBe(false);
    // A tagged edit for a gesture never begun here is dropped too (M0); untagged legacy edits pass.
    expect(r.g.accepts({ gestureId: 'other' })).toBe(false);
    expect(r.g.accepts({})).toBe(true);
  });

  it('a gesture whose commit is lost ends by itself, and a dropped link ends them all', () => {
    const r = rig();
    r.g.begin({ gestureId: 'a', layerId: 'L' });
    vi.advanceTimersByTime(GESTURE_TIMEOUT_MS + 1);
    expect(r.depth()).toBe(0);
    r.g.begin({ gestureId: 'b', layerId: 'L' });
    r.g.begin({ gestureId: 'c', layerId: 'L' });
    r.g.endAll();
    expect(r.depth()).toBe(0);
    expect(r.g.count).toBe(0);
  });

  it('signs geometry the same however its numbers are rounded below a ten-thousandth', () => {
    expect(mapGeometrySignature(layer(0.123456))).toBe(mapGeometrySignature(layer(0.1234561)));
    expect(mapGeometrySignature(layer(0.1234))).not.toBe(mapGeometrySignature(layer(0.1235)));
  });
});
