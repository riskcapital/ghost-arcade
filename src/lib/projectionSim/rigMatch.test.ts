import { describe, expect, it } from 'vitest';
import { cropAspect, framedPose, rigMismatch } from './rigMatch';
import { makeProjectionSimProjector } from './types';

const comp = { width: 3840, height: 1080 };
const slices = [
  { id: 'a', cropX: 0, cropY: 0, cropW: 0.5, cropH: 1 },
  { id: 'b', cropX: 0.5, cropY: 0, cropW: 0.5, cropH: 1 },
];

describe('matching Map Sim projectors to the Screens', () => {
  it('gives each half of a 3840x1080 canvas a 16:9 picture', () => {
    expect(cropAspect([0, 0, 0.5, 1], comp)).toBeCloseTo(16 / 9);
    expect(cropAspect([0, 0, 1, 1], comp)).toBeCloseTo(32 / 9);
  });
  it('says when one master projector stands in for two Screens', () => {
    expect(rigMismatch([makeProjectionSimProjector()], slices, comp)).toMatch(/2 of your 2 Screens/);
  });
  it('says when a master projector has the wrong shape', () => {
    expect(rigMismatch([makeProjectionSimProjector()], [], comp)).toMatch(/3\.56:1/);
  });
  it('is quiet when every Screen has a projector of its shape', () => {
    const ps = slices.map((s) => ({ ...makeProjectionSimProjector(), source: 'slice' as const, sliceId: s.id, aspect: 16 / 9 }));
    expect(rigMismatch(ps, slices, comp)).toBeNull();
  });
  it('aims each projector at its share of the model', () => {
    const b = { min: [-4, 0, -1] as [number, number, number], max: [4, 4, 1] as [number, number, number] };
    const left = framedPose([0, 0, 0.5, 1], b, 34, 16 / 9);
    const right = framedPose([0.5, 0, 0.5, 1], b, 34, 16 / 9);
    expect(left.target[0]).toBeCloseTo(-2);
    expect(right.target[0]).toBeCloseTo(2);
    expect(left.position[2]).toBeGreaterThan(1);
  });
});
