import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  creative3dEmissionSourceId,
  creative3dForgeParams,
  creative3dLitByFrame,
  creative3dOn,
  creative3dScene,
  linesCreative3dProducer,
  migrateCreative3dLayer,
  normalizeCreative3d,
  paintCreative3dProducer,
  penTilt,
  textCreative3dMask,
  textCreative3dMaskKey,
} from './creative3d';
import type { LinesContent } from '../lines/types';
import type { LightPaintingContent } from '../types';

const line = (id: string, points: { x: number; y: number }[], width = 6) => ({
  id,
  visible: true,
  opacity: 1,
  zIndex: 0,
  shape: { type: 'pointClick', points, closed: false, cornerStyle: 'sharp' },
  stroke: { type: 'solid', color: [1, 0.5, 0, 1], width },
});

const lines = (elements: unknown[], apparition3d?: object) => ({ elements, apparition3d } as unknown as LinesContent);

describe('creative layers in Apparition 3D', () => {
  it('stays 2D unless switched on, and keeps settings in range', () => {
    expect(creative3dOn({ type: 'lines', linesContent: lines([]) } as never)).toBe(false);
    // Lines: on while any line has a 3D look (no mode of its own).
    expect(creative3dOn({ type: 'lines', linesContent: lines([line('a', [{ x: 0, y: 0 }, { x: 1, y: 1 }])]) } as never)).toBe(false);
    expect(creative3dOn({ type: 'lines', linesContent: lines([{ ...line('a', [{ x: 0, y: 0 }, { x: 1, y: 1 }]), look3d: 'plasma' }]) } as never)).toBe(true);
    // An SVG layer with no artwork has nothing to extrude: it stays 2D.
    expect(creative3dOn({ type: 'svg', svgContent: { svgSource: '', apparition3d: { render: 'apparition3d' } } } as never)).toBe(false);
    const s = normalizeCreative3d('lines', { render: 'apparition3d', material: 'nope', haze: 9, depth: -1 });
    expect(s.material).toBe('neon-glass');
    expect(normalizeCreative3d('lines', { material: 'fluted-chrome' }).material).toBe('liquid-chrome');
    expect(normalizeCreative3d('lines', {}).wall).toBe(0);
    expect(normalizeCreative3d('paint', { particles: 'embers', particleAmount: 5 })).toMatchObject({ particles: 'embers', particleAmount: 2 });
    expect(s.haze).toBe(1);
    expect(s.depth).toBe(0.01);
    expect(normalizeCreative3d('text', null).bevelMaterial).toBe('chrome');
  });

  it("builds the tubes from the line's own points, its light left to the 2D frame", () => {
    const content = lines([line('a', [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }]), line('b', [{ x: 0.2, y: 0.2 }, { x: 0.2, y: 0.8 }])]);
    const producer = linesCreative3dProducer(content, normalizeCreative3d('lines', {})) as { lines: Record<string, unknown>[] };
    expect(producer.lines).toHaveLength(2);
    const [a] = producer.lines;
    expect(a.p).toEqual([0.1, 0.5, 0.9, 0.5]);
    // A 2D line in the mix: flat, over its width and glow.
    expect(a.look).toBe('flat');
    expect(a.hw).toBeGreaterThan(0);
    expect(a.w).toBeCloseTo(6 / 1080, 4);
    // Nothing that animates: trims, fades and colours all arrive in the emission.
    expect(Object.keys(a).sort()).toEqual(['closed', 'hw', 'look', 'p', 'w']);
  });

  it('places a line where the 2D layer draws it: left stays left, top stays top', () => {
    // Lines points are y up: (0.1, 0.85) is near the top-left corner on screen.
    const content = lines([line('a', [{ x: 0.1, y: 0.85 }, { x: 0.3, y: 0.85 }])]);
    const producer = linesCreative3dProducer(content, normalizeCreative3d('lines', {})) as { lines: { p: number[] }[]; flipY?: boolean };
    const [x0, v0, x1, v1] = producer.lines[0].p;
    expect(x0).toBeLessThan(0.5);
    expect(x1).toBeLessThan(0.5);
    // Surface uv runs y down: near the top is a small v.
    expect(v0).toBeCloseTo(0.15, 4);
    expect(v1).toBeCloseTo(0.15, 4);
    expect(producer.flipY).toBeUndefined();
  });

  it('lights Lines and Light Painting from their own 2D frame, with params that hold still while it animates', () => {
    const content = lines([line('a', [{ x: 0, y: 0 }, { x: 1, y: 1 }])], { render: 'apparition3d', material: 'frosted-neon' });
    const layer = { id: 'L', type: 'lines', linesContent: content };
    expect(creative3dLitByFrame(layer as never)).toBe(true);
    expect(creative3dLitByFrame({ ...layer, linesContent: lines([]) } as never)).toBe(false);
    const a = creative3dForgeParams(layer as never) as { forge: { emissionSource: string; producers: unknown[] } };
    expect(a.forge.emissionSource).toBe(creative3dEmissionSourceId('L'));
    // The same object frame to frame: the sync keys it once.
    expect(creative3dForgeParams(layer as never)).toBe(a);
    // A new shape is a new scene.
    const moved = { ...layer, linesContent: { ...content, elements: [line('a', [{ x: 0, y: 0 }, { x: 0.5, y: 1 }])] } };
    expect(creative3dForgeParams(moved as never)).not.toBe(a);
  });

  it('turns pressure, tilt and pace into each stroke point', () => {
    const content = {
      strokes: [{
        id: 's', visible: true, locked: false, drawMode: 'freehand', duration: 100,
        brush: { color: [255, 0, 0], size: 20, pressureSensitive: true },
        points: [
          { x: 0.1, y: 0.5, pressure: 0.2, timestamp: 0, tilt: -0.5 },
          { x: 0.11, y: 0.5, pressure: 0.9, timestamp: 50, tilt: 0.5 },
          { x: 0.9, y: 0.5, pressure: 0.9, timestamp: 100 },
        ],
      }],
    } as unknown as LightPaintingContent;
    const producer = paintCreative3dProducer(content, normalizeCreative3d('paint', {})) as { strokes: { p: number[]; c?: number[] }[] };
    const p = producer.strokes[0].p;
    expect(p.length).toBe(15);
    expect([p[2], p[3]]).toEqual([0.2, -0.5]);
    // The slow start is slower than the fast flick at the end.
    expect(p[4]).toBeLessThan(p[14]);
    // Its colour is the 2D frame's (each stroke its own), not a parameter.
    expect(producer.strokes[0].c).toBeUndefined();
  });

  it('adds a practical behind a backlit piece and frames the surface on a long lens', () => {
    const plain = creative3dScene({ kind: 'creative' }, normalizeCreative3d('text', {})).forge;
    const lit = creative3dScene({ kind: 'creative' }, normalizeCreative3d('text', { backlight: true })).forge;
    expect(lit.lights.length).toBe(plain.lights.length + 1);
    expect(plain.camera.focalLength).toBe(85);
    expect(plain.camera.target[2]).toBe(0);
  });

  it('gives a Lines layer a creative producer, and text the same object until it changes', () => {
    const layer = { id: 'L', type: 'lines', linesContent: lines([{ ...line('a', [{ x: 0, y: 0 }, { x: 1, y: 1 }]), look3d: 'laser' }]) };
    const params = creative3dForgeParams(layer as never) as { forge: { producers: { kind: string; lines: { look: string }[] }[] } };
    expect(params.forge.producers[0]).toMatchObject({ kind: 'creative', mode: 'lines' });
    expect(params.forge.producers[0].lines[0].look).toBe('laser');
    // Text without a canvas (node): an empty mask, memoised by content.
    const text = { id: 'T', type: 'text', textContent: { text: 'HI', apparition3d: { render: 'apparition3d' } } };
    expect(creative3dForgeParams(text as never)).toBe(creative3dForgeParams(text as never));
  });

  it("opens an old 'Apparition 3D' layer as the same 3D looks, with no mode left", () => {
    const old = { id: 'L', type: 'lines', linesContent: lines([line('a', [{ x: 0, y: 0 }, { x: 1, y: 1 }]), line('b', [{ x: 0, y: 1 }, { x: 1, y: 0 }])], { render: 'apparition3d', material: 'frosted-neon', haze: 0.6 }) };
    const before = (creative3dForgeParams(old as never) as { forge: { producers: { lines: { look: string }[] }[] } }).forge.producers[0].lines.map((l) => l.look);
    const now = migrateCreative3dLayer(old as never) as typeof old & { linesContent: { elements: { look3d: string }[]; apparition3d: { render?: string; haze: number } } };
    expect(now.linesContent.apparition3d.render).toBeUndefined();
    expect(now.linesContent.apparition3d.haze).toBe(0.6);
    expect(now.linesContent.elements.map((e) => e.look3d)).toEqual(['neon-glass', 'neon-glass']);
    expect(before).toEqual(['neon-glass', 'neon-glass']);
    const after = (creative3dForgeParams(now as never) as { forge: { producers: { lines: { look: string }[] }[] } }).forge.producers[0].lines.map((l) => l.look);
    expect(after).toEqual(before);
    expect(creative3dOn(now as never)).toBe(true);
    // Light Painting: each stroke keeps the 3D treatment of its brush.
    const paint = { id: 'P', type: 'lightpainting', lightPaintingContent: { strokes: [
      { id: 's', visible: true, brush: { type: 'flame', size: 20 }, points: [{ x: 0.1, y: 0.5, pressure: 0.5, timestamp: 0 }, { x: 0.9, y: 0.5, pressure: 0.5, timestamp: 100 }] },
    ], apparition3d: { render: 'apparition3d' } } };
    const p2 = migrateCreative3dLayer(paint as never) as typeof paint & { lightPaintingContent: { strokes: { brush: { look3d: string } }[] } };
    expect(p2.lightPaintingContent.strokes[0].brush.look3d).toBe('flame');
    const prod = paintCreative3dProducer(p2.lightPaintingContent as never, normalizeCreative3d('paint', {})) as { strokes: { b: string }[] };
    expect(prod.strokes[0].b).toBe('flame');
    // A layer that never used it comes back unchanged.
    const plain = { id: 'Q', type: 'lines', linesContent: lines([]) };
    expect(migrateCreative3dLayer(plain as never)).toBe(plain);
  });

  it('gives SVG its lit looks in the picker, and opens an old 3D SVG as the same look', () => {
    const svg = (extra: object) => ({ id: 'S', type: 'svg', svgContent: { svgSource: '<svg/>', ...extra } });
    expect(creative3dOn(svg({}) as never)).toBe(false);
    expect(creative3dOn(svg({ look3d: 'glass' }) as never)).toBe(true);
    expect(creative3dOn(svg({ look3d: null, apparition3d: { render: 'apparition3d' } }) as never)).toBe(false);
    // No artwork: nothing to light.
    expect(creative3dOn({ id: 'S', type: 'svg', svgContent: { svgSource: '', look3d: 'glass' } } as never)).toBe(false);
    const old = svg({ apparition3d: { render: 'apparition3d', material: 'brass', depth: 0.12 } });
    const now = migrateCreative3dLayer(old as never) as unknown as { svgContent: { look3d: string; apparition3d: { render?: string; depth: number } } };
    expect(now.svgContent.look3d).toBe('brass');
    expect(now.svgContent.apparition3d.render).toBeUndefined();
    expect(now.svgContent.apparition3d.depth).toBe(0.12);
    expect(creative3dOn(now as never)).toBe(true);
    // The picked look is the front face the core draws.
    const params = creative3dForgeParams(now as never) as { forge: { producers: { material: string }[] } };
    expect(params.forge.producers[0].material).toBe('brass');
  });

  it('reads pen tilt only from a pen', () => {
    expect(penTilt({ pointerType: 'mouse', tiltX: 40 })).toBe(0);
    expect(penTilt({ pointerType: 'pen', tiltX: -45, tiltY: 0 })).toBe(-0.5);
    expect(penTilt({ pointerType: 'pen', tiltX: 90, tiltY: 90 })).toBe(1);
  });
});

describe('text mask cache', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the canvas once per drawn text, not once per cloned content', () => {
    let reads = 0;
    class FakeCanvas {
      constructor(public width: number, public height: number) {}
      getContext() {
        const { width: w, height: h } = this;
        return {
          font: '', textAlign: '', textBaseline: '', fillStyle: '',
          fillText() {},
          getImageData() {
            reads++;
            const data = new Uint8ClampedArray(w * h * 4);
            data[(Math.floor(h / 2) * w + Math.floor(w / 2)) * 4 + 3] = 255;
            return { data };
          },
        };
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    const content = { text: 'CACHE ME', fontFamily: 'Arial', fontSize: 120, apparition3d: { render: 'apparition3d', haze: 0.1 } } as never;
    const first = textCreative3dMask(content);
    expect(first).not.toBeNull();
    // A slider tick clones the content with new 3D settings: same mask, no readback.
    const cloned = { ...(content as object), apparition3d: { render: 'apparition3d', haze: 0.6 } } as never;
    expect(textCreative3dMask(cloned)).toBe(first);
    expect(reads).toBe(1);
    expect(textCreative3dMaskKey(cloned)).toBe(textCreative3dMaskKey(content));
    // Changing what is drawn does read again.
    textCreative3dMask({ ...(content as object), text: 'NEW' } as never);
    expect(reads).toBe(2);
  });

  it('an old stroke with a lit treatment of a brush that has no lit entry shows on its 2D button', async () => {
    const { litBrushEntry } = await import('./creative3d');
    expect(litBrushEntry('neon')).toBe('neon');
    expect(litBrushEntry('calligraphy')).toBeNull();
    expect(litBrushEntry(null)).toBeNull();
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('src/lib/components/LightPaintingPanel.svelte', 'utf8')).toContain('currentBrush.type === bt.type && !litBrushEntry(currentBrush.look3d)');
  });
});
