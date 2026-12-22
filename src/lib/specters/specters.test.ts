import { describe, expect, it } from 'vitest';
import fs from 'fs';
import {
  apparitionThumbMap,
  filterSpecters,
  specterCatalog,
  specterCatalogWithApparition,
  specterClip,
  specterContent,
  specterGroup,
  specterPayload,
  specterPresetPayload,
  specterThumbUrl,
} from './specters';
import type { InstalledSystem } from '$lib/apparition/registry';
import { get } from 'svelte/store';
import { removeSpecterPreset, saveSpecterPreset, specterPresets } from '$lib/stores/specterPresets';
import { NATIVE_READY_GPU_SHADER_CATALOG, getShaderDef } from '$lib/renderer/gpuShaderCatalog';
import { TRAY_TAB_ALIASES, TRAY_TAB_ORDER } from '$lib/control/trayTabs';
import { validateControlPath } from '$lib/control/controlPaths';

describe('Specters', () => {
  it('opens the Media Tray and answers to controller aliases', () => {
    expect(TRAY_TAB_ORDER[0]).toBe('specters');
    expect(TRAY_TAB_ALIASES.spec).toBe('specters');
    expect(validateControlPath('tray:tab:specters').valid).toBe(true);
    expect(validateControlPath('tray:tab:3d').valid).toBe(true);
  });

  it('lists every native Specter, the signature Apparition scenes first', () => {
    const list = specterCatalog();
    expect(list).toHaveLength(NATIVE_READY_GPU_SHADER_CATALOG.length);
    expect(list.slice(0, 5).map((s) => s.id)).toEqual(['forge-mill', 'forge-loom', 'forge-tectonic', 'forge-bloom', 'forge-orrery']);
    expect(list.some((s) => s.id === 'point-cloud-fx')).toBe(false);
  });

  it('groups and searches, Look names included', () => {
    const list = specterCatalog();
    expect(specterGroup('forge-mill')).toBe('apparition');
    expect(specterGroup('forge-room')).toBe('data');
    expect(specterGroup('fluid-riders')).toBe('fluids');
    const opts = { group: 'all' as const, query: '', starred: [] };
    expect(filterSpecters(list, { ...opts, query: 'mercury' }).map((s) => s.id)).toEqual(['forge-mill', 'forge-mercurial']);
    expect(filterSpecters(list, { ...opts, group: 'starred', starred: ['planet'] }).map((s) => s.id)).toEqual(['planet']);
    expect(filterSpecters(list, { ...opts, group: 'data' }).every((s) => specterGroup(s.id) === 'data')).toBe(true);
  });

  it('prefers a Look picture, then the Specter picture', () => {
    const baked = new Set(['forge-mill.jpg', 'forge-mill__mercury.jpg']);
    expect(specterThumbUrl('forge-mill', baked)).toBe('./gpu-shader-thumbs/forge-mill.jpg');
    expect(specterThumbUrl('forge-mill', baked, 'mercury')).toBe('./gpu-shader-thumbs/forge-mill__mercury.jpg');
    expect(specterThumbUrl('forge-mill', baked, 'cleave')).toBe('./gpu-shader-thumbs/forge-mill.jpg');
    expect(specterThumbUrl('forge-loom', baked)).toBeNull();
  });

  it('builds a ready-to-fire clip for a Specter dragged on a Look', () => {
    const mill = getShaderDef('forge-mill')!;
    const mercury = mill.looks!.find((l) => l.id === 'mercury')!;
    const payload = specterPayload(mill, mercury, new Set(['forge-mill.jpg']));
    expect(payload).toMatchObject({ type: 'gpu', shaderId: 'forge-mill', lookId: 'mercury', name: 'Molting Mill · Mercury', thumbnail: './gpu-shader-thumbs/forge-mill.jpg' });
    const clip = specterClip(payload);
    expect(clip.type).toBe('gpu');
    expect(clip.name).toBe('Molting Mill · Mercury');
    expect(clip.thumbnail).toBe('./gpu-shader-thumbs/forge-mill.jpg');
    expect(clip.gpuLayerContent).toMatchObject({ shaderId: 'forge-mill', lookId: 'mercury', lookLabel: 'Mercury' });
    expect(clip.gpuLayerContent!.params).toEqual({ ...mill.defaultParams, ...mercury.params });
  });

  it('keeps the plain GPU card a plain GPU clip', () => {
    const clip = specterClip({ name: 'GPU Shader', src: 'gpu-layer' });
    expect(clip).toMatchObject({ type: 'gpu', name: 'GPU Shader', src: 'gpu-layer' });
    expect(clip.gpuLayerContent!.lookId).toBeUndefined();
    expect(specterContent('forge-loom', 'no-such-look').look).toBeNull();
  });

  it('has a rendered picture for every Specter but the depth-camera one', () => {
    const baked = new Set<string>(JSON.parse(fs.readFileSync('public/gpu-shader-thumbs/index.json', 'utf8')));
    const missing = specterCatalog().filter((s) => s.id !== 'depth-fx' && !specterThumbUrl(s.id, baked)).map((s) => s.id);
    expect(missing).toEqual([]);
  });

  it('saves a preset that keeps its settings, Look and picture, and leaves project links behind', () => {
    const saved = saveSpecterPreset({
      name: '  Night Mill  ', shaderId: 'forge-mill', lookId: 'mercury',
      params: { pressure: 0.9, accent: [1, 2, 3], source: { type: 'layer', layerId: 'x' } }, thumbnail: 'data:image/jpeg;base64,AA',
    });
    expect(get(specterPresets)[0]).toBe(saved);
    expect(saved.name).toBe('Night Mill');
    expect(saved.params).toEqual({ pressure: 0.9, accent: [1, 2, 3] });
    const payload = specterPresetPayload(saved);
    expect(payload).toMatchObject({ id: `specter:preset:${saved.id}`, name: 'Night Mill', shaderId: 'forge-mill', lookId: 'mercury', thumbnail: 'data:image/jpeg;base64,AA' });
    const clip = specterClip(payload);
    const mill = getShaderDef('forge-mill')!;
    expect(clip.name).toBe('Night Mill');
    expect(clip.thumbnail).toBe('data:image/jpeg;base64,AA');
    expect(clip.gpuLayerContent!.params).toEqual({ ...mill.defaultParams, ...mill.looks!.find((l) => l.id === 'mercury')!.params, pressure: 0.9, accent: [1, 2, 3] });
    removeSpecterPreset(saved.id);
    expect(get(specterPresets).some((p) => p.id === saved.id)).toBe(false);
  });

  it('includes installed Apparition Studio Specters with flagship v3 first, studio filter, and thumbnails', () => {
    const makeSys = (id: string, label: string, thumbnail?: string, retired = false): InstalledSystem => ({
      id,
      shaderId: `apparition:${id}`,
      retired,
      issues: [],
      thumbnail,
      def: {
        id: `apparition:${id}`,
        label,
        description: `${label} desc`,
        category: 'Apparition 3D',
        paramSchema: [],
        defaultParams: {},
        nativeOnly: true,
        needsSource: false,
        create: () => { throw new Error('native'); },
      },
    });
    const installed = [
      makeSys('my-custom', 'My Custom Piece', 'data:image/jpeg;base64,CUSTOM'),
      makeSys('soft-signal', 'Soft Signal', 'data:image/jpeg;base64,SOFT'),
      makeSys('sun-eater', 'Sun Eater'),
      makeSys('velvet-leviathan', 'Velvet Leviathan', 'data:image/jpeg;base64,VELVET'),
      makeSys('living-canvas', 'Living Canvas', 'data:image/jpeg;base64,OLD', true),
    ];

    const list = specterCatalogWithApparition(installed);
    // Flagship Visual v3 systems appear first in showcase order, retired excluded.
    expect(list.slice(0, 2).map((d) => d.id)).toEqual(['apparition:sun-eater', 'apparition:soft-signal']);
    expect(list.some((d) => d.id === 'apparition:living-canvas')).toBe(false);
    expect(list.some((d) => d.id === 'apparition:velvet-leviathan')).toBe(true);
    expect(list.some((d) => d.id === 'apparition:my-custom')).toBe(true);

    // Grouping & Studio filter
    expect(specterGroup('apparition:soft-signal')).toBe('apparition');
    expect(specterGroup('apparition-stage')).toBe('apparition');
    const studioOnly = filterSpecters(list, { group: 'studio', query: '', starred: [] });
    expect(studioOnly.map((d) => d.id)).toEqual([
      'apparition:sun-eater',
      'apparition:soft-signal',
      'apparition:velvet-leviathan',
      'apparition:my-custom',
    ]);

    // Thumbnails resolve from installed bundle data URL or featured static jpg fallback
    const thumbs = apparitionThumbMap(installed);
    expect(specterThumbUrl('apparition:soft-signal', new Set(), null, thumbs)).toBe('data:image/jpeg;base64,SOFT');
    expect(specterThumbUrl('apparition:sun-eater', new Set(), null, thumbs)).toBe('./apparition-featured/sun-eater.jpg');
    const payload = specterPayload(list[0], null, new Set(), thumbs);
    expect(payload).toMatchObject({
      shaderId: 'apparition:sun-eater',
      name: 'Sun Eater',
      thumbnail: './apparition-featured/sun-eater.jpg',
    });
  });
});
