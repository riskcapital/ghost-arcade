import { beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { get } from 'svelte/store';
import type { BundleFiles, StoredBundle } from './api';

// The main process's bundle folder, in memory.
const disk = new Map<string, BundleFiles>();
vi.mock('./api', () => ({
  listBundles: async () => ({ root: '/systems', bundles: [...disk].map(([id, files]) => ({ id, files })) as StoredBundle[] }),
  readBundle: async (id: string) => ({ id, files: disk.get(id) }),
  saveBundle: async (id: string, files: BundleFiles) => { disk.set(id, { ...files }); },
  checkFxInCore: async () => ({ ok: true, diagnostics: [] }),
  validateInCore: async () => ({ ok: true, diagnostics: [] }),
}));

// The install path needs neither the project nor the settings store.
vi.mock('$lib/stores/layers', () => ({ project: { subscribe: () => () => {} } }));
vi.mock('$lib/stores/settings', () => ({ settings: { subscribe: () => () => {} } }));
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), clear: () => store.clear(),
});
// The picture is read as a data URL, as in the app.
vi.stubGlobal('FileReader', class {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((b) => { this.result = `data:${blob.type};base64,${Buffer.from(b).toString('base64')}`; this.onload?.(); });
  }
});

const { installFeaturedSpecters } = await import('./featured');
const { apparitionSystems } = await import('./registry');

const PICTURES = join(__dirname, '../../../public');
beforeEach(() => {
  disk.clear();
  localStorage.clear();
  vi.stubGlobal('fetch', async (url: string) => {
    try {
      const bytes = readFileSync(join(PICTURES, url.replace(/^\.\//, '')));
      return { ok: true, blob: async () => new Blob([bytes], { type: 'image/jpeg' }) };
    } catch {
      return { ok: false };
    }
  });
});

it('installs the Block Passages with their pictures, replacing pictureless drafts and keeping pictured copies', async () => {
  // A pre-release draft of Suture under the same id, without a picture.
  disk.set('geo-suture', { manifest: '{}', mesh: '', graph: '{}' });
  // A Vesper someone saved with their own picture.
  disk.set('geo-vesper', { manifest: '{}', mesh: '', thumbnail: 'data:image/jpeg;base64,AAAA' });
  await installFeaturedSpecters();
  const lichen = get(apparitionSystems).find(s => s.id === 'lichen-negative')!;
  expect(lichen.issues).toEqual([]);
  expect(lichen.def!.paramSchema).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: 'plate', kind: 'toggle' }),
    expect.objectContaining({ key: 'trackBy', kind: 'select' }),
    expect.objectContaining({ key: 'metrics', kind: 'select' }),
  ]));
  for (const id of ['geo-suture', 'geo-fault-choir']) {
    const system = get(apparitionSystems).find((s) => s.id === id)!;
    expect(system.issues, id).toEqual([]);
    // What the Specter browser shows on the card (GpuShaderPicker's ownThumbs).
    expect(system.thumbnail, id).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    expect(system.def!.description, id).not.toBe('Made in Apparition Studio.');
    expect(system.def!.paramSchema.map((c) => c.key), id).toEqual(expect.arrayContaining(
      ['blocks', 'blockSize', 'sizeVariety', 'spacing', 'travelSpeed', 'fold', 'glowColor', 'surfaceColor', 'meshFinish0', 'mirrorFloor', 'background']));
  }
  expect(disk.get('geo-vesper')!.thumbnail).toBe('data:image/jpeg;base64,AAAA');
});

it('installs the v3 instruments with render previews and retires the old templates', async () => {
  await installFeaturedSpecters();
  const systems = get(apparitionSystems);
  for (const id of ['sun-eater', 'glasswing', 'red-crossing', 'soft-signal']) {
    const system = systems.find(s => s.id === id);
    expect(system?.issues, id).toEqual([]);
    expect(system?.thumbnail, id).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    expect(system?.def?.exactLoop, id).toBe(true);
  }
  for (const id of ['baroque-reliquary', 'living-canvas', 'velvet-anemone']) {
    expect(disk.has(id), id).toBe(false);
  }
});
