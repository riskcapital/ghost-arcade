import { describe, expect, it } from 'vitest';
import type { Layer } from '../types';
import { applyLayerExtra, extraApplyState, readLayerExtra } from './layerParamKeys';
import { discoverKeyframeableParams } from './paramDiscovery';

const lines = { id: 'l', name: 'Lines', type: 'lines', visible: true, opacity: 1, blendMode: 'normal', linesContent: { elements: [], bloom: 0.4, revealMode: 'waveLeft' } } as unknown as Layer;

describe('Lines layer keys', () => {
  it('reads and writes Light Up, border and bloom on a copy', () => {
    expect(readLayerExtra(lines, 'lines:reveal')).toBe(2);
    expect(readLayerExtra(lines, 'lines:bloom')).toBe(0.4);
    const next: any = { ...lines };
    const state = extraApplyState();
    applyLayerExtra(next, 'lines:reveal', 4, state);
    applyLayerExtra(next, 'lines:border', 2, state);
    applyLayerExtra(next, 'lines:bloom', 9, state);
    expect(next.linesContent).toMatchObject({ revealMode: 'random', borderMode: 'half', bloom: 3 });
    expect((lines as any).linesContent.revealMode).toBe('waveLeft');
  });

  it('are offered on Lines layers only', () => {
    expect(discoverKeyframeableParams(lines).some((p) => p.key === 'lines:reveal' && p.kind === 'stepped')).toBe(true);
    const media = { ...lines, type: 'media', linesContent: null } as unknown as Layer;
    expect(readLayerExtra(media, 'lines:bloom')).toBeUndefined();
  });
});
