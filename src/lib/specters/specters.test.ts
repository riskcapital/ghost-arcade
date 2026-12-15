import { describe, expect, it } from 'vitest';
import fs from 'fs';
import { filterSpecters, specterCatalog, specterClip, specterContent, specterGroup, specterPayload, specterThumbUrl } from './specters';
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
    expect(filterSpecters(list, { ...opts, query: 'mercury' }).map((s) => s.id)).toEqual(['forge-mill']);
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
});
