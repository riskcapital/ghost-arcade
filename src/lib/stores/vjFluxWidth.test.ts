import { describe, expect, it } from 'vitest';
import { FLUX_MAX_WIDTH, snapFluxWidth } from './vjFluxWidth';

describe('Flux pull-out width', () => {
  it('snaps closed near the edge and stops at the widest panel', () => {
    expect(snapFluxWidth(0)).toBe(0);
    expect(snapFluxWidth(40)).toBe(0);
    expect(snapFluxWidth(-20)).toBe(0);
    expect(snapFluxWidth(Number.NaN)).toBe(0);
    expect(snapFluxWidth(250.4)).toBe(250);
    expect(snapFluxWidth(5000)).toBe(FLUX_MAX_WIDTH);
  });
});
