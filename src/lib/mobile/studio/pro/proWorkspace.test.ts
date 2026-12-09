import { describe, expect, it } from 'vitest';
import { newSurface, type Clip, type Surface } from '../model';
import { pointAt } from '../mapping/edit';
import { MOBILE_SHADERS, type MobileShader } from '../../standaloneShaderList';
import { mobileHeavyShaderPaths } from '../shaderPerformance';
import { fitProgram, proRegions } from './proLayout';
import { isCurrentItem, libraryCounts, libraryItems, shaderCost } from './proLibrary';
import { layerMenu, surfaceMenu } from './proMenus';
import { MAX_SURFACES, cycleIndex, duplicateAt, moveAt, nudgePixels, placePoint, removeAt, surfaceDetail, surfaceList } from './proSurfaces';

const surfaces = (n: number): Surface[] => Array.from({ length: n }, (_, i) => newSurface(i));
const basis = { width: 1920, height: 1080 };

describe('pro workspace regions', () => {
  it('lays out the 11-inch iPad Pro (2018 floor) in landscape like the mock-up', () => {
    const r = proRegions(1194, 834);
    expect(r).toMatchObject({ orientation: 'landscape', size: '11', left: 260, inspector: 300, library: 'strip', tabs: 'four' });
    // The picture gets the rest: 634 pt wide on the 11-inch.
    expect(1194 - r.left - r.inspector).toBe(634);
  });
  it('gives the 13-inch the wider columns, the library drawer and three inspector tabs', () => {
    expect(proRegions(1376, 1032)).toMatchObject({ orientation: 'landscape', size: '13', left: 300, inspector: 340, library: 'drawer', tabs: 'three' });
  });
  it('stacks everything under a full-width picture in portrait', () => {
    expect(proRegions(834, 1194)).toMatchObject({ orientation: 'portrait', size: '11', left: 0, inspector: 0, library: 'strip', tabs: 'four' });
    expect(proRegions(1032, 1376)).toMatchObject({ orientation: 'portrait', size: '13', library: 'drawer', tabs: 'four' });
  });
  it('fits the 16:9 program into any box', () => {
    expect(fitProgram(670, 600)).toEqual({ width: 670, height: 377 });
    expect(fitProgram(1600, 450)).toEqual({ width: 800, height: 450 });
    expect(fitProgram(0, 300)).toEqual({ width: 0, height: 0 });
  });
});

describe('pro library', () => {
  const fake = (id: string, extra: Partial<MobileShader> = {}): MobileShader => ({ id, path: `ISF/${id}.fs`, name: id, category: 'visual', audioNative: false, ...extra });
  const shaders = [fake('Aurora'), fake('Tide', { audioNative: true }), fake('Kick', { category: 'voices', voice: true })];
  const media: Clip[] = [
    { id: 'v', name: 'Smoke loop.mov', kind: 'video', assetId: 'v' },
    { id: 'p', name: 'Logo.png', kind: 'image', assetId: 'p' },
    { id: 'c', name: 'Front camera', kind: 'camera' },
  ];
  it('splits visuals, audio voices and the set\'s own photos and videos', () => {
    expect(libraryItems('visuals', shaders, media).map((i) => i.name)).toEqual(['Deck mix', 'Aurora', 'Tide']);
    expect(libraryItems('voices', shaders, media).map((i) => i.name)).toEqual(['Kick']);
    expect(libraryItems('media', shaders, media).map((i) => i.name)).toEqual(['Smoke loop.mov', 'Logo.png']);
    expect(libraryCounts(shaders, media)).toEqual({ visuals: 2, voices: 1, media: 2, paintings: 0 });
  });
  it('searches by name, without case', () => {
    expect(libraryItems('visuals', shaders, media, 'TI').map((i) => i.name)).toEqual(['Tide']);
    expect(libraryItems('visuals', shaders, media, 'deck').map((i) => i.name)).toEqual(['Deck mix']);
    expect(libraryItems('media', shaders, media, 'logo')).toHaveLength(1);
  });
  it('marks what reacts to audio and what each tile puts on a surface', () => {
    const [deck, aurora, tide] = libraryItems('visuals', shaders, media);
    expect(deck.choice).toEqual({ deck: true });
    expect(aurora.choice).toEqual({ shader: 'Aurora' });
    expect(aurora.audio).toBe(false);
    expect(tide.audio).toBe(true);
    expect(libraryItems('voices', shaders, media)[0]).toMatchObject({ kind: 'voice', audio: true });
    expect(libraryItems('media', shaders, media)[0].choice).toEqual({ clip: 'v' });
  });
  it('rates every real library shader, and heavy ones as Heavy', () => {
    for (const s of MOBILE_SHADERS) expect(['L', 'M', 'XL']).toContain(shaderCost(s.path));
    for (const path of mobileHeavyShaderPaths) expect(shaderCost(path)).toBe('XL');
    expect(shaderCost('ISF/not-measured.fs')).toBe('L');
  });
  it('knows which tile the selected surface shows', () => {
    const s = newSurface(0);
    const [deck, aurora] = libraryItems('visuals', shaders, media);
    expect(isCurrentItem(deck, s, [])).toBe(true);
    const clips: Clip[] = [{ id: 'k', name: 'Aurora', kind: 'shader', shaderId: 'Aurora' }];
    const withClip = { ...s, clipId: 'k' };
    expect(isCurrentItem(deck, withClip, clips)).toBe(false);
    expect(isCurrentItem(aurora, withClip, clips)).toBe(true);
    expect(isCurrentItem(libraryItems('media', shaders, media)[0], { clipId: 'v' }, media)).toBe(true);
  });
});

describe('pro surfaces list and edits', () => {
  it('lists surfaces in drawing order and folds groups together where the first member is', () => {
    const list = surfaces(5);
    list[1] = { ...list[1], group: 'g' };
    list[3] = { ...list[3], group: 'g' };
    list[4] = { ...list[4], group: 'lonely' };
    expect(surfaceList(list)).toEqual([
      { kind: 'surface', index: 0 },
      { kind: 'group', id: 'g', name: 'Group 1', indices: [1, 3] },
      { kind: 'surface', index: 2 },
      { kind: 'surface', index: 4 },
    ]);
  });
  it('describes a surface by kind and marks', () => {
    const list = surfaces(1);
    expect(surfaceDetail(list, 0)).toBe('Corners');
    list[0] = { ...list[0], masks: [{} as never, {} as never] };
    expect(surfaceDetail(list, 0)).toBe('Corners · 2 masks');
    expect(surfaceDetail(list, 3)).toBe('');
  });
  it('duplicates just above the original and selects the copy, up to the set limit', () => {
    const list = surfaces(3);
    const out = duplicateAt(list, 1)!;
    expect(out.index).toBe(2);
    expect(out.surfaces).toHaveLength(4);
    expect(out.surfaces[2].name).toBe('Surface 2 copy');
    expect(out.surfaces[2].id).not.toBe(list[1].id);
    expect(out.surfaces[3]).toBe(list[2]);
    expect(duplicateAt(surfaces(MAX_SURFACES), 0)).toBeNull();
  });
  it('removes a surface and selects the one before it', () => {
    const list = surfaces(3);
    const out = removeAt(list, 1);
    expect(out.surfaces.map((s) => s.id)).toEqual([list[0].id, list[2].id]);
    expect(out.index).toBe(0);
    expect(removeAt(list, 0).index).toBe(0);
    expect(removeAt([], 0)).toEqual({ surfaces: [], index: 0 });
  });
  it('moves a surface up and down the order, and cycles the selection', () => {
    const list = surfaces(3);
    expect(moveAt(list, 0, 1).surfaces[1].id).toBe(list[0].id);
    expect(moveAt(list, 2, 1).surfaces).toBe(list);
    expect(cycleIndex(2, 3, 1)).toBe(0);
    expect(cycleIndex(0, 3, -1)).toBe(2);
    expect(cycleIndex(0, 0, 1)).toBe(0);
  });
  it('nudges a corner by output pixels, and not on a locked surface', () => {
    const list = surfaces(1);
    const before = pointAt(list[0], 0)!;
    const moved = nudgePixels(list, 0, 0, 10, -1, basis);
    const after = pointAt(moved[0], 0)!;
    expect((after.x - before.x) * basis.width).toBeCloseTo(10, 6);
    expect((after.y - before.y) * basis.height).toBeCloseTo(-1, 6);
    const locked = [{ ...list[0], locked: true }];
    expect(nudgePixels(locked, 0, 0, 10, 0, basis)).toBe(locked);
  });
  it('places a point at exact pixels from the X and Y fields', () => {
    const list = surfaces(1);
    const placed = placePoint(list, 0, 0, { x: 300, y: 200 }, basis);
    const at = pointAt(placed[0], 0)!;
    expect(at.x * basis.width).toBeCloseTo(300, 6);
    expect(at.y * basis.height).toBeCloseTo(200, 6);
    const onlyX = placePoint(list, 0, 0, { x: 960 }, basis);
    expect(pointAt(onlyX[0], 0)!.y).toBeCloseTo(pointAt(list[0], 0)!.y, 9);
    expect(placePoint(list, 0, 0, { x: Number.NaN }, basis)).toBe(list);
  });
});

describe('pro context menus', () => {
  it('offers the surface actions, with what cannot be done now disabled', () => {
    const list = surfaces(2);
    const first = surfaceMenu({ surfaces: list }, 0);
    expect(first.map((i) => i.id)).toEqual(['duplicate', 'rename', 'lock', 'hide', 'forward', 'backward', 'deck', 'delete']);
    expect(first.find((i) => i.id === 'backward')?.disabled).toBe(true);
    expect(first.find((i) => i.id === 'forward')?.disabled).toBe(false);
    expect(first.find((i) => i.id === 'deck')?.disabled).toBe(true);
    expect(first.find((i) => i.id === 'delete')?.danger).toBe(true);
    const locked = surfaceMenu({ surfaces: [{ ...list[0], locked: true, enabled: false }] }, 0);
    expect(locked.find((i) => i.id === 'lock')?.label).toBe('Unlock');
    expect(locked.find((i) => i.id === 'hide')?.label).toBe('Show');
    expect(surfaceMenu({ surfaces: surfaces(MAX_SURFACES) }, 0)[0].disabled).toBe(true);
    expect(surfaceMenu({ surfaces: list }, 5)).toEqual([]);
  });
  it('offers the layer actions', () => {
    const layer = { id: 'l', name: 'L1', clipId: null, enabled: true, opacity: 1, fit: 'fill', blend: 'normal', speed: 1, intensity: 1, params: {}, effects: [] } as never;
    const items = layerMenu({ layers: [layer] }, 0);
    expect(items.map((i) => i.id)).toEqual(['controls', 'mute', 'solo', 'clear']);
    expect(items.find((i) => i.id === 'clear')?.disabled).toBe(true);
  });
});

describe('library paintings', () => {
  const paintings = [{ id: 'p1', name: 'Neon tag', thumb: 'data:x' }, { id: 'p2', name: 'Stars', thumb: '' }];
  it('lists the saved paintings as tiles that play as painting clips', () => {
    const items = libraryItems('paintings', [], [], '', paintings);
    expect(items.map((i) => i.name)).toEqual(['Neon tag', 'Stars']);
    expect(items[0]).toMatchObject({ kind: 'painting', paintingId: 'p1', choice: { clip: 'painting-p1' } });
    expect(items[0].clip).toMatchObject({ kind: 'painting', paintingId: 'p1', thumbnail: 'data:x' });
    expect(libraryItems('paintings', [], [], 'star', paintings)).toHaveLength(1);
    expect(libraryCounts([], [], paintings).paintings).toBe(2);
  });
  it('a surface playing the painting marks its tile', () => {
    const [tile] = libraryItems('paintings', [], [], '', paintings);
    expect(isCurrentItem(tile, { clipId: 'painting-p1' }, [tile.clip!])).toBe(true);
  });
});
