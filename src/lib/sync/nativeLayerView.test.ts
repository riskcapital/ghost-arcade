import { describe, expect, it, vi } from 'vitest';
import { createNativeLayerView, type LayerViewCanvas } from './nativeLayerView';

function fakeBridge() {
  const calls: (string | null)[] = [];
  const closed: number[] = [];
  let n = 0;
  const bridge = {
    available: true,
    attach: vi.fn(async (_force: boolean, layer: string | null) => {
      calls.push(layer);
      return { ok: true };
    }),
    frame: vi.fn(() => {
      const id = ++n;
      return { displayWidth: 320, displayHeight: 180, close: () => closed.push(id) } as unknown as VideoFrame;
    }),
    detach: vi.fn(),
  };
  return { bridge, calls, closed };
}

function fakeCanvas() {
  const drawn: unknown[] = [];
  const canvas = { width: 0, height: 0, isConnected: true, getContext: () => ({ drawImage: (f: unknown) => drawn.push(f) }) };
  return { canvas: canvas as unknown as LayerViewCanvas & { width: number; height: number }, drawn };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('Interactive Studio layer view (zero copy)', () => {
  it('draws the shared layer frame every call once attached, with no readback', async () => {
    const { bridge, calls, closed } = fakeBridge();
    const view = createNativeLayerView({ layerId: () => 'layer-1', live: () => true }, () => bridge);
    const { canvas, drawn } = fakeCanvas();
    expect(view.paint(canvas)).toBe(false); // attaching
    await settle();
    for (let i = 0; i < 5; i++) expect(view.paint(canvas)).toBe(true);
    expect(drawn).toHaveLength(5);
    expect(view.frames).toBe(5);
    // Every frame is closed after it is drawn; the canvas takes the frame's size.
    expect(closed).toHaveLength(5);
    expect([canvas.width, canvas.height]).toEqual([320, 180]);
    // One layer watched: the core copies exactly that layer, nothing else.
    expect(new Set(calls)).toEqual(new Set(['layer-1']));
  });

  it('stops the core copying when the editor is not showing the layer, and on release', async () => {
    const { bridge, calls } = fakeBridge();
    let live = true;
    const view = createNativeLayerView({ layerId: () => 'layer-1', live: () => live }, () => bridge);
    const { canvas } = fakeCanvas();
    view.paint(canvas);
    await settle();
    live = false;
    expect(view.paint(canvas)).toBe(false);
    expect(calls.at(-1)).toBeNull();
    expect(bridge.detach).toHaveBeenCalledWith('layer');
    live = true;
    view.paint(canvas);
    await settle();
    view.release();
    expect(calls.at(-1)).toBeNull();
  });

  it('answers null where the texture cannot be shared, so the readback preview takes over', () => {
    const view = createNativeLayerView({ layerId: () => 'layer-1', live: () => true }, () => null);
    expect(view.paint(fakeCanvas().canvas)).toBeNull();
  });
});
