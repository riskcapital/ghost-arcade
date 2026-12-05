/**
 * Slide pads: a presentation's slides as a row of VJ pads. Firing one moves
 * the deck and leaves the VJ layer alone; it never feeds the picture.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';

let launcher: typeof import('./vjClipLauncher');
let keyframes: typeof import('./keyframeTimeline');
let bridge: typeof import('../show/deckBridge');

function installDomShim(): void {
  const storage = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k),
    clear: () => storage.clear(),
    key: () => null,
    length: 0,
  };
  const makeEl = (): any => ({
    style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
    dataset: {},
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    appendChild: (c: any) => c, removeChild: (c: any) => c,
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [],
    load() {}, play: () => Promise.resolve(), pause() {},
  });
  (globalThis as any).document = {
    documentElement: makeEl(),
    body: makeEl(),
    head: makeEl(),
    createElement: () => makeEl(),
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener() {}, removeEventListener() {},
    visibilityState: 'visible',
  };
  (globalThis as any).window = globalThis;
  (globalThis as any).dispatchEvent = () => true;
  (globalThis as any).CustomEvent ??= class extends Event {
    detail: unknown;
    constructor(name: string, options: any) { super(name); this.detail = options.detail; }
  };
  (globalThis as any).matchMedia = () => ({
    matches: false,
    addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {},
  });
  (globalThis as any).requestAnimationFrame = (cb: (t: number) => void) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as any).cancelAnimationFrame = (id: number) => clearTimeout(id as never);
}

beforeAll(async () => {
  installDomShim();
  launcher = await import('./vjClipLauncher');
  keyframes = await import('./keyframeTimeline');
  bridge = await import('../show/deckBridge');
});
afterAll(() => { keyframes.keyframeTimeline.stop(); bridge.setDeckRunner(null); });

describe('slide pads', () => {
  it('fill a free row, grow it to fit, and move the deck when fired', async () => {
    const { vjClipLauncher } = launcher;
    const moved: unknown[] = [];
    bridge.setDeckRunner({ step: (...a) => { moved.push(a); return true; }, defaultDeck: () => '' });
    const slides = Array.from({ length: 11 }, (_, i) => ({ name: `${i + 1} · Slide`, slide: i + 1 }));
    const placed = vjClipLauncher.placeSlides('deck-1', slides);
    expect(placed).not.toBeNull();
    const state = get(vjClipLauncher);
    const row = state.clipGrid[placed!.row];
    expect(placed!.count).toBe(11);
    expect(row.length).toBeGreaterThanOrEqual(11);
    expect(row[10]).toMatchObject({ type: 'slide', deckLayerId: 'deck-1', slide: 11, name: '11 · Slide' });
    vjClipLauncher.triggerClipNow(placed!.row, 4, 'A');
    await new Promise((r) => setTimeout(r, 20));
    expect(moved).toEqual([['deck-1', 'go', 5, 0]]);
    // The VJ layer is not playing the pad.
    expect(get(vjClipLauncher).layerStates[placed!.row]?.activeClip ?? null).toBeNull();
  });
});
