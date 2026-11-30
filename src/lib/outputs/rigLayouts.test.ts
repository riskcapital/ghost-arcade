import { describe, expect, it } from 'vitest';
import {
  buildRigGeometry,
  detectSeams,
  outerEdgeBlendFix,
  rigCanvasSize,
  rigRoom,
  seamBlendPatches,
  seamWidthPatches,
  RIG_ROOMS,
} from './rigLayouts';

const HD = { outputWidth: 1920, outputHeight: 1080, overlap: 0.15 };

describe('rig canvas size', () => {
  it('has the eight rooms', () => {
    expect(RIG_ROOMS.map((r) => r.id)).toEqual([
      'single', 'stage-monitor', 'wall-2', 'blend-2', 'blend-3', 'center-wings', 'grid-2x2', 'led-processor',
    ]);
  });

  it('two blended projectors: 2W minus one overlap', () => {
    expect(rigCanvasSize(rigRoom('blend-2'), HD)).toEqual({ width: 2 * 1920 - 288, height: 1080, overlapPx: 288 });
  });

  it('three blended projectors: 3W minus two overlaps', () => {
    expect(rigCanvasSize(rigRoom('blend-3'), { ...HD, overlap: 0.2 })).toEqual({ width: 3 * 1920 - 2 * 384, height: 1080, overlapPx: 384 });
    expect(rigCanvasSize(rigRoom('blend-3'), { ...HD, overlap: 0.1 }).width).toBe(3 * 1920 - 2 * 192);
  });

  it('walls without a blend are the outputs side by side, overlap ignored', () => {
    expect(rigCanvasSize(rigRoom('wall-2'), HD)).toEqual({ width: 3840, height: 1080, overlapPx: 0 });
    expect(rigCanvasSize(rigRoom('grid-2x2'), { outputWidth: 3840, outputHeight: 2160, overlap: 0.15 })).toEqual({ width: 7680, height: 4320, overlapPx: 0 });
    expect(rigCanvasSize(rigRoom('single'), HD)).toEqual({ width: 1920, height: 1080, overlapPx: 0 });
  });
});

describe('rig crops and blends', () => {
  it('blended crops overlap by the overlap and blend interior edges only', () => {
    const rig = buildRigGeometry(rigRoom('blend-3'), HD);
    const [l, c, r] = rig.screens;
    const W = rig.canvasWidth;
    expect(l.cropX).toBe(0);
    expect(c.cropX).toBeCloseTo((1920 - 288) / W, 6);
    expect(r.cropX + r.cropW).toBeCloseTo(1, 6);
    expect(l.cropX + l.cropW - c.cropX).toBeCloseTo(288 / W, 6);
    expect([l.edgeBlendLeft, l.edgeBlendRight]).toEqual([0, 0.15]);
    expect([c.edgeBlendLeft, c.edgeBlendRight]).toEqual([0.15, 0.15]);
    expect([r.edgeBlendLeft, r.edgeBlendRight]).toEqual([0.15, 0]);
    for (const s of rig.screens) expect([s.edgeBlendTop, s.edgeBlendBottom]).toEqual([0, 0]);
  });

  it('a video wall touches edge to edge with no blend', () => {
    const rig = buildRigGeometry(rigRoom('grid-2x2'), HD);
    expect(rig.screens.map((s) => [s.cropX, s.cropY, s.cropW, s.cropH])).toEqual([
      [0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5],
    ]);
    for (const s of rig.screens) expect(s.edgeBlendLeft + s.edgeBlendRight + s.edgeBlendTop + s.edgeBlendBottom).toBe(0);
  });
});

describe('seams', () => {
  const pair = [
    { id: 'a', cropX: 0, cropY: 0, cropW: 0.54, cropH: 1 },
    { id: 'b', cropX: 0.46, cropY: 0, cropW: 0.54, cropH: 1 },
  ];

  it('finds only the shared edge', () => {
    const seams = detectSeams(pair);
    expect(seams.a.right).toBeCloseTo(0.08 / 0.54, 3);
    expect(seams.a.left).toBe(0);
    expect(seams.a.partners.right).toBe('b');
    expect(seams.b.left).toBeCloseTo(0.08 / 0.54, 3);
    expect(seams.b.right).toBe(0);
  });

  it('no overlap, no seam', () => {
    const seams = detectSeams([{ id: 'a', cropX: 0, cropY: 0, cropW: 0.5, cropH: 1 }, { id: 'b', cropX: 0.5, cropY: 0, cropW: 0.5, cropH: 1 }]);
    expect(seams.a).toMatchObject({ left: 0, right: 0, top: 0, bottom: 0 });
  });

  it('disabled Screens do not make seams', () => {
    expect(detectSeams([pair[0], { ...pair[1], enabled: false }]).a.right).toBe(0);
  });

  it('seam blend sets both sides and leaves outer edges', () => {
    const patches = seamBlendPatches(pair, 'a', { enabled: true, gamma: 2.4 });
    expect(patches.a.edgeBlendRight).toBeCloseTo(0.1481, 3);
    expect(patches.a.edgeBlendLeft).toBeUndefined();
    expect(patches.b.edgeBlendLeft).toBeCloseTo(0.1481, 3);
    expect(patches.b.edgeBlendGamma).toBe(2.4);
    const narrower = seamBlendPatches(pair, 'a', { enabled: true, width: 0.1 });
    expect(narrower.a.edgeBlendRight).toBe(0.1);
    const off = seamBlendPatches(pair, 'a', { enabled: false });
    expect(off).toEqual({ a: { edgeBlendRight: 0 }, b: { edgeBlendLeft: 0 } });
  });

  it('never ramps wider than the overlap', () => {
    expect(seamBlendPatches(pair, 'a', { enabled: true, width: 0.4 }).a.edgeBlendRight).toBeCloseTo(0.1481, 3);
  });

  it('finds ramps on outer edges (the old All 15% chip)', () => {
    const feathered = pair.map((s) => ({ ...s, edgeBlendLeft: 0.15, edgeBlendRight: 0.15, edgeBlendTop: 0.15, edgeBlendBottom: 0 }));
    expect(outerEdgeBlendFix(feathered)).toEqual({
      a: { edgeBlendLeft: 0, edgeBlendTop: 0 },
      b: { edgeBlendRight: 0, edgeBlendTop: 0 },
    });
  });
});

describe('seam width', () => {
  it('moves both crops about the seam centre and ramps exactly the overlap', () => {
    const rig = buildRigGeometry(rigRoom('blend-2'), HD);
    const slices = rig.screens.map((s, i) => ({ ...s, id: String(i) }));
    const centre = (slices[1].cropX + slices[0].cropX + slices[0].cropW) / 2;
    const patches = seamWidthPatches(slices, '0', 0.1);
    const left = { ...slices[0], ...patches['0'] };
    const right = { ...slices[1], ...patches['1'] };
    expect((right.cropX + left.cropX + left.cropW) / 2).toBeCloseTo(centre, 4);
    const overlap = left.cropX + left.cropW - right.cropX;
    expect(overlap).toBeCloseTo(0.1 * slices[0].cropW, 3);
    expect(left.edgeBlendRight * left.cropW).toBeCloseTo(overlap, 3);
    expect(right.edgeBlendLeft * right.cropW).toBeCloseTo(overlap, 3);
    expect(right.cropX + right.cropW).toBeCloseTo(1, 6);
    expect(left.edgeBlendLeft).toBe(0);
  });
});
