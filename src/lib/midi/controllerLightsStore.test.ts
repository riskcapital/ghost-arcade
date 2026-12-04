import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const storage = new Map<string, string>();
let previous: unknown;
beforeAll(() => {
  previous = (globalThis as any).localStorage;
  (globalThis as any).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k),
  };
});
afterAll(() => { (globalThis as any).localStorage = previous; });

describe('controller pad colours', () => {
  it('are kept for the next launch, and bad values fall back to the defaults', async () => {
    vi.resetModules();
    const first = await import('./controllerLightsStore');
    first.controllerLightsStore.configure({ colors: { ...first.DEFAULT_PAD_COLORS, playingA: 53, queued: 5 } });

    vi.resetModules();
    const next = await import('./controllerLightsStore');
    expect(get(next.controllerLightsStore).colors).toEqual({ ...next.DEFAULT_PAD_COLORS, playingA: 53, queued: 5 });

    storage.set('ghost-arcade-controller-lights', JSON.stringify({ colors: { playingA: 300, loadedB: 'x' } }));
    vi.resetModules();
    const bad = await import('./controllerLightsStore');
    expect(get(bad.controllerLightsStore).colors).toEqual(bad.DEFAULT_PAD_COLORS);
  });
});
