/**
 * The Apparition engine is one capability check (apparitionAvailable), not a
 * mode: with it every 3D model is drawn lit and Map Blocks and Apparition
 * layers (Goo and the other Specters) draw; without it (VITE_APPARITION=0)
 * a model falls back to simple shading and the engine-only layers draw
 * nothing, keeping their settings.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ batches: [] as Array<Array<Record<string, any>>>, clears: [] as unknown[], prefetches: [] as unknown[], libraryReleases: 0 }));

vi.mock('../bridge', async (original) => ({
  ...(await original<typeof import('../bridge')>()),
  invoke: vi.fn(async (command: string, args?: any) => {
    if (command === 'native_renderer_submit_batch' || command === 'native_renderer_submit_commands') {
      const commands = command === 'native_renderer_submit_batch' ? args.batch.commands : args.commands;
      h.batches.push(commands);
      return { total: commands.length, applied: commands.length, dropped: 0, unknown_types: [] };
    }
    if (command === 'native_renderer_clear_runtime_caches') {
      h.clears.push(args.config);
      return null;
    }
    if (command === 'native_renderer_prefetch_media') {
      h.prefetches.push(args);
      return null;
    }
    if (command === 'native_renderer_release_library_prerolls') {
      h.libraryReleases++;
      return { released: 0, kept: 0 };
    }
    if (command === 'native_renderer_get_layers_snapshot') return { layers: [] };
    return null;
  }),
}));

type SyncModule = typeof import('./nativeRendererSync');
let mod: SyncModule;
let types: typeof import('../types');

beforeAll(async () => {
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
      clear: () => storage.clear(),
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { documentElement: { style: { setProperty: () => {} } } },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    },
  });
  (globalThis as any).requestAnimationFrame = () => 1;
  (globalThis as any).cancelAnimationFrame = () => {};
  mod = await import('./nativeRendererSync');
  types = await import('../types');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function routeKind(layer: any): string | null {
  const sync = new mod.NativeRendererSync() as any;
  Object.assign(sync, { nativeComputeGraphSourceFrames: true, nativeWgslStdlibWarmed: true });
  sync.supportsNativeGraphRoute = () => true;
  sync.nativeEffectPassRouteForLayer = () => null;
  sync.nativeInstrumentGraphRoute = (_layer: unknown, kind: string) => ({ kind });
  return sync.nativeGraphRouteForLayer(layer)?.kind ?? null;
}

function layers() {
  const model = types.createLayer('m', 'Model', 'model3d') as any;
  for (const l of [model]) l.visible = true;
  model.model3dContent = { ...types.createDefaultModel3DContent(), modelData: 'blob:model', apparitionFinish: 'brass' };
  const blocks = types.createLayer('b', 'Blocks', 'map-blocks') as any;
  const goo = types.createLayer('g', 'Goo', 'gpu') as any;
  goo.gpuLayerContent = { shaderId: 'apparition:goo' };
  blocks.visible = true; goo.visible = true;
  return { model, blocks, goo };
}

describe('Apparition availability', () => {
  it('with the engine: models are drawn lit, Map Blocks and Goo draw', () => {
    const { model, blocks, goo } = layers();
    expect(routeKind(model)).toBe('forge');
    expect(routeKind(blocks)).toBe('forge');
    expect(routeKind(goo)).toBe('forge');
  });

  it('without the engine: a model falls back to simple shading, Map Blocks and Goo draw nothing', () => {
    vi.stubEnv('VITE_APPARITION', '0');
    const { model, blocks, goo } = layers();
    expect(routeKind(model)).toBe('model3d');
    expect(routeKind(blocks)).toBeNull();
    expect(routeKind(goo)).toBeNull();
  });
});
