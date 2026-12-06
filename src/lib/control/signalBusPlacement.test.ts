import { describe, expect, it } from 'vitest';
import { patchMatrixPlacement } from './signalBusPlacement';

describe('patch matrix placement', () => {
  it('goes in the bottom drawer slot in Map and Perform', () => {
    expect(patchMatrixPlacement(true, 'map')).toBe('slot');
    expect(patchMatrixPlacement(true, 'perform')).toBe('slot');
  });

  it('floats over the window in Timeline and Studio, which have no slot', () => {
    expect(patchMatrixPlacement(true, 'timeline')).toBe('overlay');
    expect(patchMatrixPlacement(true, 'studio')).toBe('overlay');
  });

  it('shows nowhere while closed', () => {
    for (const view of ['map', 'perform', 'timeline', 'studio']) expect(patchMatrixPlacement(false, view)).toBeNull();
  });
});
