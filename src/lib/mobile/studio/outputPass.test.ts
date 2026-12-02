import { describe, expect, it } from 'vitest';
import { normalizeShowOutput } from './outputPass';

describe('show output correction', () => {
  it('keeps only what changes the picture', () => {
    expect(normalizeShowOutput(undefined)).toBeUndefined();
    expect(normalizeShowOutput({ rotation: 0, corners: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], grade: { brightness: 1, gamma: 1, contrast: 1, black: [0, 0, 0] }, edgeBlend: { left: 0, right: 0, top: 0, bottom: 0, gamma: 1 } })).toBeUndefined();
  });
  it('clamps a warp, a grade and an edge blend', () => {
    const out = normalizeShowOutput({
      rotation: 180,
      corners: [{ x: 0.05, y: 0 }, { x: 0.95, y: 0.02 }, { x: 1, y: 1 }, { x: 0, y: 9 }],
      grade: { brightness: 9, gamma: 0.8, contrast: 1, black: [0.02, 0.9] },
      edgeBlend: { left: 0.2, right: 0, top: 0, bottom: 0, gamma: 2 },
    });
    expect(out).toEqual({
      rotation: 180,
      corners: [{ x: 0.05, y: 0 }, { x: 0.95, y: 0.02 }, { x: 1, y: 1 }, { x: 0, y: 2 }],
      grade: { brightness: 4, gamma: 0.8, contrast: 1, black: [0.02, 0.5, 0] },
      edgeBlend: { left: 0.2, right: 0, top: 0, bottom: 0, gamma: 2 },
    });
    expect(normalizeShowOutput({ rotation: 45 })).toBeUndefined();
  });
});
