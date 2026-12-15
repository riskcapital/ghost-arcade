import { describe, expect, it } from 'vitest';
import { createDefaultCorners, createLayer, type Layer } from '../../types';
import {
  isolatePrerenderLayer, isolateScene, loopTiming, prerenderBaseName, prerenderSeconds, prerenderSize, showVideoRender,
  PRERENDER_DEFAULT_SECONDS, PRERENDER_MAX_SECONDS,
} from './plan';

function mapped(id: string): Layer {
  const layer = createLayer(id, `Layer ${id}`, 'media');
  return {
    ...layer,
    opacity: 0.4,
    blendMode: 'screen',
    visible: false,
    position: { x: 0.2, y: -0.1 },
    scale: { x: 0.5, y: 0.7 },
    rotation: 33,
    warpMode: 'mesh',
    corners: { topLeft: { x: 0.1, y: 0.9 }, topRight: { x: 0.8, y: 0.95 }, bottomLeft: { x: 0.05, y: 0.1 }, bottomRight: { x: 0.9, y: 0.2 } },
    cornerPerspective: true,
    meshGrid: { rows: 2, cols: 2, points: [[{ x: 0, y: 0 }, { x: 1, y: 0 }], [{ x: 0, y: 1 }, { x: 1, y: 1 }]] } as never,
    mask: { enabled: true, shapes: [], inverted: true, feather: 3 } as never,
    paintMask: { enabled: true } as never,
    layerShape: { type: 'circle', enabled: true } as never,
    edgeEffects: { enabled: true } as never,
    parentGroupId: 'group-1',
    flipH: true,
    cropRegion: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } as never,
    contentFit: 'cover' as never,
    effects: [{ id: 'fx1', type: 'blur', enabled: true, params: {} } as never],
  };
}

describe('isolatePrerenderLayer', () => {
  it('keeps the content and effects and drops everything the iPad applies itself', () => {
    const source = mapped('a');
    const before = JSON.stringify(source);
    const out = isolatePrerenderLayer(source);
    expect(JSON.stringify(source)).toBe(before); // the layer itself is untouched
    expect(out).toMatchObject({
      id: 'a', visible: true, opacity: 1, blendMode: 'normal', rotation: 0,
      position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, warpMode: 'corners', meshGrid: null,
      mask: null, paintMask: null, edgeEffects: null, parentGroupId: null,
    });
    expect(out.corners).toEqual(createDefaultCorners());
    expect(out.layerShape).toMatchObject({ type: 'rectangle' });
    expect('cornerPerspective' in out).toBe(false);
    // What the layer shows inside its quad stays.
    expect(out.effects).toBe(source.effects);
    expect(out.flipH).toBe(true);
    expect(out.cropRegion).toBe(source.cropRegion);
    expect(out.contentFit).toBe('cover');
  });

  it('leaves a layer without a shape without one', () => {
    const lines = createLayer('l', 'Lines', 'lines');
    expect(isolatePrerenderLayer(lines).layerShape).toBeNull();
  });
});

describe('isolateScene', () => {
  it('hides every other layer and isolates the subject in place', () => {
    const scene = [createLayer('top', 'Top'), mapped('a'), createLayer('bottom', 'Bottom')];
    const out = isolateScene(scene, scene[1]);
    expect(out.map((l) => l.id)).toEqual(['top', 'a', 'bottom']);
    expect(out.map((l) => l.visible)).toEqual([false, true, false]);
    expect(out[1].opacity).toBe(1);
    expect(scene[0].visible).toBe(true); // the published scene is not changed
  });

  it('puts a layer that is not in the scene (a preset\'s own) on top', () => {
    const scene = [createLayer('x', 'X')];
    const out = isolateScene(scene, mapped('preset/a'));
    expect(out.map((l) => [l.id, l.visible])).toEqual([['preset/a', true], ['x', false]]);
  });

  it('keeps hidden layers as the same objects', () => {
    const hidden = { ...createLayer('h', 'H'), visible: false };
    expect(isolateScene([hidden], mapped('a'))[1]).toBe(hidden);
  });
});

describe('prerenderSeconds', () => {
  it('is 20 s by default, the span on the Timeline, the override first', () => {
    expect(prerenderSeconds()).toBe(PRERENDER_DEFAULT_SECONDS);
    expect(prerenderSeconds({ span: { start: 30, end: 75 } })).toBe(45);
    expect(prerenderSeconds({ span: { start: 30, end: 75 }, seconds: 12 })).toBe(12);
  });
  it('is at most 3 minutes and at least 2 s', () => {
    expect(prerenderSeconds({ span: { start: 0, end: 600 } })).toBe(PRERENDER_MAX_SECONDS);
    expect(prerenderSeconds({ seconds: 0.2 })).toBe(2);
    expect(prerenderSeconds({ seconds: Number.NaN })).toBe(PRERENDER_DEFAULT_SECONDS);
  });
});

describe('prerenderSize', () => {
  it('is the need × 1.25 at the on-output aspect, even sides', () => {
    expect(prerenderSize({ width: 800, height: 450 })).toEqual({ width: 1000, height: 562 });
  });
  it('is at least 640 and at most 1920 (Every iPad) or 3840 (M-series) on the long edge', () => {
    expect(prerenderSize({ width: 100, height: 200 })).toEqual({ width: 320, height: 640 });
    expect(prerenderSize({ width: 3000, height: 1000 })).toEqual({ width: 1920, height: 640 });
    expect(prerenderSize({ width: 3000, height: 1000 }, 'high')).toEqual({ width: 3750, height: 1250 });
  });
});

describe('showVideoRender', () => {
  it('renders the whole canvas at the size when there is no Screen', () => {
    expect(showVideoRender({ width: 1920, height: 1080 }, null, 16 / 9)).toEqual({ canvas: { width: 1920, height: 1080 }, crop: null });
  });
  it('renders the canvas large enough for the Screen\'s crop to be the size', () => {
    // Right half of a 32:9 canvas, shown at 1920×1080.
    const { canvas, crop } = showVideoRender({ width: 1920, height: 1080 }, { cropX: 0.5, cropY: 0, cropW: 0.5, cropH: 1 }, 32 / 9);
    expect(canvas).toEqual({ width: 3840, height: 1080 });
    expect(crop).toEqual({ x: 1920, y: 0, width: 1920, height: 1080 });
  });
  it('caps a very small crop of a large canvas and keeps the crop inside', () => {
    const { canvas, crop } = showVideoRender({ width: 1920, height: 1080 }, { cropX: 0.9, cropY: 0.9, cropW: 0.1, cropH: 0.1 }, 16 / 9);
    expect(Math.max(canvas.width, canvas.height)).toBeLessThanOrEqual(8192);
    expect(crop!.x + crop!.width).toBeLessThanOrEqual(canvas.width);
    expect(crop!.y + crop!.height).toBeLessThanOrEqual(canvas.height);
    expect(crop!.width % 2 + crop!.height % 2 + crop!.x % 2 + crop!.y % 2).toBe(0);
  });
});

describe('loopTiming', () => {
  it('follows the loop maker: second half, cross-fade, first half', () => {
    expect(loopTiming(20, 1)).toEqual({ fade: 1, loopSeconds: 19, loopStartsAt: 10, renderedZeroAt: 9 });
    // A short render gets a shorter fade (at most 40% of half of it), as the loop maker does.
    expect(loopTiming(4, 1)).toEqual({ fade: 0.8, loopSeconds: 3.2, loopStartsAt: 2, renderedZeroAt: 1.2 });
    // Rendered 12 s sits at loop time 12 + 9 − 19 = 2: second half, 2 s after its start (10 s).
    const t = loopTiming(20, 1);
    expect((12 + t.renderedZeroAt) % t.loopSeconds).toBeCloseTo(12 - t.loopStartsAt);
  });
});

describe('prerenderBaseName', () => {
  it('names files main recognises as pre-renders', () => {
    const name = prerenderBaseName('Preset 2/Layer A');
    expect(name).toMatch(/^ipad-prerender-preset-2-layer-a-[a-z0-9]+$/);
  });
});
