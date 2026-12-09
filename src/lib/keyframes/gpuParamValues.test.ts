import { describe, expect, it } from 'vitest';
import type { Layer } from '../types';
import { discoverKeyframeableParams } from './paramDiscovery';
import { applyLayerExtra, extraApplyState, readLayerExtra } from './layerParamKeys';
import { packRgb, unpackRgb } from './gpuParamValues';

function roomLayer(params: Record<string, unknown> = {}): Layer {
  return { id: 'room', name: 'Room', type: 'gpu', visible: true, opacity: 1, gpuLayerContent: { shaderId: 'forge-room', params } } as unknown as Layer;
}

describe('GPU layer settings on the Timeline', () => {
  it('lists selects as stepped indexes, colours as colour lines, rebuilding sliders as steps', () => {
    const params = discoverKeyframeableParams(roomLayer({ layout: 'tunnel', beamA: [255, 0, 128] }));
    const byKey = new Map(params.map((p) => [p.key, p]));
    expect(byKey.get('gpu:layout')).toMatchObject({ kind: 'stepped', min: 0, max: 5, defaultValue: 2 });
    expect(byKey.get('gpu:palette')).toMatchObject({ kind: 'stepped' });
    expect(byKey.get('gpu:beamA')).toMatchObject({ kind: 'colour', defaultValue: 0xff0080 });
    expect(byKey.get('gpu:columns')).toMatchObject({ kind: 'stepped' });
    expect(byKey.get('gpu:glow')?.kind).toBeUndefined();
    expect(byKey.has('gpu:field1')).toBe(false);
  });

  it('reads and writes them back as the layer stores them', () => {
    const layer = roomLayer({ layout: 'wall', c1: [1, 2, 3] });
    expect(readLayerExtra(layer, 'gpu:layout')).toBe(3);
    expect(readLayerExtra(layer, 'gpu:c1')).toBe(0x010203);
    const next = structuredClone(layer) as any;
    const state = extraApplyState();
    applyLayerExtra(next, 'gpu:layout', 1.2, state);
    applyLayerExtra(next, 'gpu:c1', 0x102030, state);
    applyLayerExtra(next, 'gpu:beams', 1, state);
    applyLayerExtra(next, 'gpu:glow', 2.5, state);
    expect(next.gpuLayerContent.params).toMatchObject({ layout: 'arena', c1: [16, 32, 48], beams: true, glow: 2.5 });
    expect((layer as any).gpuLayerContent.params.layout).toBe('wall');
  });

  it('works for the Data Sculpture too', () => {
    const layer = { ...roomLayer(), gpuLayerContent: { shaderId: 'forge-sculpture', params: { form: 'flock', count: '3000000' } } } as unknown as Layer;
    expect(readLayerExtra(layer, 'gpu:form')).toBe(5);
    expect(readLayerExtra(layer, 'gpu:count')).toBe(4);
    const next = structuredClone(layer) as any;
    applyLayerExtra(next, 'gpu:style', 2, extraApplyState());
    expect(next.gpuLayerContent.params.style).toBe('ribbons');
  });

  it('packs colours both ways', () => {
    expect(unpackRgb(packRgb([12, 200, 255])!)).toEqual([12, 200, 255]);
  });
});
