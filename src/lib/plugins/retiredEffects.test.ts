import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropRetiredLayerSource, isRetiredEffectClip, isRetiredEffectType, resetRetiredEffectWarning } from './retiredEffects';

afterEach(() => { vi.restoreAllMocks(); resetRetiredEffectWarning(); });

describe('retired plugin effects', () => {
  it('names milkdrop as retired and leaves shipped plugins alone', () => {
    expect(isRetiredEffectType('milkdrop')).toBe(true);
    expect(isRetiredEffectType('hydra')).toBe(false);
    expect(isRetiredEffectType(undefined)).toBe(false);
  });

  it('empties a retired layer source, keeps everything else, and logs once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const layer = { id: 'a', name: 'A', opacity: 0.5, source: { type: 'effect', effectSource: { effectType: 'milkdrop' } } };
    const out = dropRetiredLayerSource(layer);
    expect(out).toEqual({ id: 'a', name: 'A', opacity: 0.5, source: null });
    dropRetiredLayerSource({ ...layer, id: 'b' });
    expect(isRetiredEffectClip({ type: 'effect', effectSource: { effectType: 'milkdrop' } })).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('returns shipped plugin layers and clips untouched', () => {
    const layer = { id: 'h', source: { type: 'effect', effectSource: { effectType: 'hydra' } } };
    expect(dropRetiredLayerSource(layer)).toBe(layer);
    expect(dropRetiredLayerSource(null)).toBeNull();
    expect(isRetiredEffectClip({ type: 'image' })).toBe(false);
    expect(isRetiredEffectClip(null)).toBe(false);
  });
});
