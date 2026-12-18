/**
 * Map Blocks as VJ clips: each clip keeps its own saved wall (geometry,
 * look, motion), plays it on any deck row through the same Map Blocks
 * layer kind the Forge route draws, keeps it when the source layer changes,
 * never shares it with another clip, and saves it with the project.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const engine = vi.hoisted(() => ({ on: true }));
vi.mock('../features', async (original) => ({
  ...(await original<typeof import('../features')>()),
  apparitionAvailable: () => engine.on,
}));

let layers: typeof import('./layers');
let launcher: typeof import('./vjClipLauncher');
let types: typeof import('../types');
let fromLayer: typeof import('../vj/clipFromLayer');
let blocksClip: typeof import('../vj/mapBlocksClip');
let mapBlocks: typeof import('../forge/mapBlocks');
let toDeck: typeof import('../vj/sendToDeck');
let recorder: typeof import('../timeline/vjRecord/vjTimelineRecorder');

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
    documentElement: makeEl(), body: makeEl(), head: makeEl(),
    createElement: () => makeEl(),
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    addEventListener() {}, removeEventListener() {},
    visibilityState: 'visible',
  };
  (globalThis as any).window = globalThis;
  (globalThis as any).dispatchEvent = () => true;
  (globalThis as any).CustomEvent ??= class extends Event {
    detail: unknown;
    constructor(name: string, options: any) { super(name); this.detail = options.detail; }
  };
  (globalThis as any).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  (globalThis as any).requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as any).cancelAnimationFrame = (id: number) => clearTimeout(id as never);
}

beforeAll(async () => {
  installDomShim();
  layers = await import('./layers');
  launcher = await import('./vjClipLauncher');
  types = await import('../types');
  fromLayer = await import('../vj/clipFromLayer');
  blocksClip = await import('../vj/mapBlocksClip');
  mapBlocks = await import('../forge/mapBlocks');
  toDeck = await import('../vj/sendToDeck');
  recorder = await import('../timeline/vjRecord/vjTimelineRecorder');
});

afterAll(async () => {
  (await import('./keyframeTimeline')).keyframeTimeline.stop();
});

beforeEach(() => {
  engine.on = true;
  expect(layers.project.importProject({ version: '2.1.12', project: { id: 'mb-vj', name: 'Blocks VJ', width: 1920, height: 1080, layers: [] } } as any)).toBe(true);
  launcher.vjClipLauncher.reset();
});

const SEQ = { isPlaying: false, opacityOverrides: {}, bankBOpacityOverrides: {} } as any;
const LOOK_A = 'cube-relief';
const LOOK_B = 'voronoi-shatter';

function layerFor(clip: any, bank: 'A' | 'B' | null = null) {
  return launcher.buildVJClipLayer({ layerIndex: 0, clip, opacity: 1, blendMode: 'normal', effects: [], bank }, get(launcher.vjClipLauncher), SEQ);
}

function wallLayer() {
  const layer = types.createLayer('map-wall', 'Lobby wall', 'map-blocks');
  layer.mapBlocksContent = { ...mapBlocks.mapBlocksLookContent(LOOK_B), cols: 20, rows: 11, depth: 1.4, room: 'layer', revealLayerId: 'room-video', facadeLayerId: 'logo' };
  return layer;
}

const grid = (deck: 'A' | 'B' = 'A') => (deck === 'B' ? get(launcher.vjClipLauncher).bankBClipGrid : get(launcher.vjClipLauncher).clipGrid);

describe('Map Blocks clips', () => {
  it('a look makes a clip with the whole wall, its picture and no project layer ids', () => {
    const clip = blocksClip.mapBlocksClipFromLook(LOOK_A)!;
    expect(clip).toMatchObject({ type: 'map-blocks', name: 'Cube Relief', mapBlocksLookId: LOOK_A, thumbnail: `./map-blocks-looks/${LOOK_A}.jpg` });
    expect(clip.mapBlocksContent).toEqual({ ...mapBlocks.mapBlocksLookContent(LOOK_A), facadeLayerId: null, revealLayerId: null });
    expect(blocksClip.mapBlocksClipFromLook('nope')).toBeNull();
    // A saved preset or a custom wall has no rendered picture.
    expect(blocksClip.mapBlocksLookThumb('user:abc')).toBeUndefined();
  });

  it('a Map Blocks layer becomes a snapshot of its wall that later layer edits leave alone', () => {
    const layer = wallLayer();
    const clip = fromLayer.clipFromMappingLayer(layer)!;
    expect(clip).toMatchObject({ type: 'map-blocks', name: 'Lobby wall', sourceLayerId: 'map-wall', mapBlocksLookId: LOOK_B });
    expect(clip.mapBlocksContent).toMatchObject({ cols: 20, rows: 11, depth: 1.4, layout: 'voronoi' });
    // Its room cannot show a project layer from a deck: the glow chamber, no mapped image.
    expect(clip.mapBlocksContent).toMatchObject({ room: 'glow', revealLayerId: null, facadeLayerId: null });
    layer.mapBlocksContent!.cols = 3;
    layer.mapBlocksContent!.regions.push({ role: 'opening', rect: [0, 0, 1, 1] });
    expect(clip.mapBlocksContent!.cols).toBe(20);
    expect(clip.mapBlocksContent!.regions).toHaveLength(0);
  });

  it('plays as a Map Blocks layer on deck A and deck B, each with its own wall', () => {
    launcher.vjClipLauncher.setCrossfaderEnabled(true);
    launcher.vjClipLauncher.setClip(0, 0, blocksClip.mapBlocksClipFromLook(LOOK_A)!);
    launcher.vjClipLauncher.setClip(0, 0, blocksClip.mapBlocksClipFromLook(LOOK_B)!, 'B');
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    launcher.vjClipLauncher.triggerClipNow(0, 0, 'B');
    const active = get(launcher.activeVJLayers);
    const a = layerFor(active.find((x) => x.bank === 'A')!.clip, 'A');
    const b = layerFor(active.find((x) => x.bank === 'B')!.clip, 'B');
    expect(a).toMatchObject({ id: 'vj-layer-0-A', type: 'map-blocks', bank: 'A' });
    expect(b).toMatchObject({ id: 'vj-layer-0-B', type: 'map-blocks', bank: 'B' });
    expect(a.mapBlocksContent!.look).toBe(LOOK_A);
    expect(b.mapBlocksContent!.look).toBe(LOOK_B);
    // The Forge scene the core draws for it: the blocks producer with the clip's grid.
    const forge = mapBlocks.mapBlocksForgeParams(a).forge;
    expect(forge.producers[0]).toMatchObject({ kind: 'blocks', cols: a.mapBlocksContent!.cols, rows: a.mapBlocksContent!.rows });
    // Nothing of another kind leaks onto it.
    expect(a.linesContent).toBeNull();
    expect(a.gpuLayerContent).toBeNull();
  });

  it('the same look twice gives independent clips: editing one never changes the other', () => {
    const one = blocksClip.mapBlocksClipFromLook(LOOK_A)!;
    launcher.vjClipLauncher.setClip(0, 0, one);
    // The same clip object dropped again (a fill or a paste) still gets its own wall.
    launcher.vjClipLauncher.setClip(0, 1, { ...one, id: 'copy' });
    expect(grid()[0][1]!.mapBlocksContent).not.toBe(grid()[0][0]!.mapBlocksContent);
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    launcher.vjClipLauncher.updateActiveClipMapBlocksContent(0, { depth: 2.5, material: 'chrome' });
    expect(grid()[0][0]!.mapBlocksContent).toMatchObject({ depth: 2.5, material: 'chrome' });
    expect(grid()[0][1]!.mapBlocksContent!.depth).toBe(mapBlocks.mapBlocksLookContent(LOOK_A).depth);
    expect(grid()[0][1]!.mapBlocksContent!.material).toBe(mapBlocks.mapBlocksLookContent(LOOK_A).material);
    // The playing copy shows the edit straight away.
    expect(layerFor(get(launcher.activeVJLayers)[0].clip).mapBlocksContent).toMatchObject({ depth: 2.5, material: 'chrome' });
    // Edits are clamped like the layer's own.
    launcher.vjClipLauncher.updateActiveClipMapBlocksContent(0, { depth: 99 });
    expect(grid()[0][0]!.mapBlocksContent!.depth).toBe(3);
  });

  it('a Once wall plays from the start at every launch', () => {
    const clip = blocksClip.mapBlocksClipFromLook(LOOK_A)!;
    clip.mapBlocksContent = { ...clip.mapBlocksContent!, playMode: 'once', playing: true };
    launcher.vjClipLauncher.setClip(0, 0, clip);
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    const first = layerFor(get(launcher.activeVJLayers)[0].clip).mapBlocksContent!.playOrigin;
    // The same launch keeps one token frame to frame.
    expect(layerFor(get(launcher.activeVJLayers)[0].clip).mapBlocksContent!.playOrigin).toBe(first);
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    expect(layerFor(get(launcher.activeVJLayers)[0].clip).mapBlocksContent!.playOrigin).not.toBe(first);
  });

  it('fires with its column like any clip', () => {
    launcher.vjClipLauncher.setClip(0, 2, blocksClip.mapBlocksClipFromLook(LOOK_A)!);
    launcher.vjClipLauncher.setClip(1, 2, blocksClip.mapBlocksClipFromLook(LOOK_B)!);
    launcher.vjClipLauncher.triggerColumnNow(2);
    const states = get(launcher.vjClipLauncher).layerStates;
    expect(states[0].activeClip?.type).toBe('map-blocks');
    expect(states[1].activeClip?.type).toBe('map-blocks');
  });

  it('without the Apparition engine the clip keeps its slot and feeds nothing', () => {
    engine.on = false;
    launcher.vjClipLauncher.setClip(0, 0, blocksClip.mapBlocksClipFromLook(LOOK_A)!);
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    expect(grid()[0][0]!.type).toBe('map-blocks');
    expect(get(launcher.activeVJLayers)).toHaveLength(0);
  });

  it('Send to VJ deck puts the snapshot in the first empty cell, growing a column when full', () => {
    launcher.vjClipLauncher.setClip(0, 0, blocksClip.mapBlocksClipFromLook(LOOK_A)!);
    const place = toDeck.sendClipToDeck(fromLayer.clipFromMappingLayer(wallLayer())!);
    expect(place).toEqual({ deck: 'A', layer: 0, column: 1 });
    expect(grid()[0][1]).toMatchObject({ type: 'map-blocks', sourceLayerId: 'map-wall' });
    const s = get(launcher.vjClipLauncher);
    for (let l = 0; l < s.numLayers; l++) for (let c = 0; c < s.numColumns; c++) if (!grid()[l][c]) launcher.vjClipLauncher.setClip(l, c, blocksClip.mapBlocksClipFromLook(LOOK_B)!);
    const grown = toDeck.sendClipToDeck(blocksClip.mapBlocksClipFromLook(LOOK_A)!);
    expect(grown).toEqual({ deck: 'A', layer: 0, column: s.numColumns });
    expect(get(launcher.vjClipLauncher).numColumns).toBe(s.numColumns + 1);
  });

  it('survives a project save and reopen with its own wall, edits included', () => {
    launcher.vjClipLauncher.setClip(0, 0, fromLayer.clipFromMappingLayer(wallLayer())!);
    launcher.vjClipLauncher.setClip(1, 3, blocksClip.mapBlocksClipFromLook(LOOK_A)!, 'A');
    launcher.vjClipLauncher.triggerClipNow(1, 3);
    launcher.vjClipLauncher.updateActiveClipMapBlocksContent(1, { speed: 1.7, musicMotion: { on: true, amount: 0.4 } });
    const saved = JSON.parse(JSON.stringify(layers.project.exportProject()));
    launcher.vjClipLauncher.reset();
    expect(layers.project.importProject(saved)).toBe(true);
    const g = grid();
    expect(g[0][0]).toMatchObject({ type: 'map-blocks', sourceLayerId: 'map-wall', mapBlocksLookId: LOOK_B });
    expect(g[0][0]!.mapBlocksContent).toMatchObject({ cols: 20, rows: 11, depth: 1.4, room: 'glow' });
    expect(g[1][3]).toMatchObject({ type: 'map-blocks', thumbnail: `./map-blocks-looks/${LOOK_A}.jpg` });
    expect(g[1][3]!.mapBlocksContent).toMatchObject({ speed: 1.7, musicMotion: { on: true, amount: 0.4 } });
  });

  it('a project from before Map Blocks clips opens as it did', () => {
    launcher.vjClipLauncher.setClip(0, 0, { id: 'c1', type: 'color', name: 'Wash', src: '', colorContent: { hue: 10, saturation: 50, lightness: 50, alpha: 1 } });
    const saved = JSON.parse(JSON.stringify(layers.project.exportProject()));
    const strip = (node: any): void => {
      if (!node || typeof node !== 'object') return;
      for (const key of ['mapBlocksContent', 'mapBlocksLookId']) delete node[key];
      Object.values(node).forEach(strip);
    };
    strip(saved.vjClipLauncher);
    launcher.vjClipLauncher.reset();
    expect(layers.project.importProject(saved)).toBe(true);
    const cell = grid()[0][0]!;
    expect(cell).toMatchObject({ type: 'color', colorContent: { hue: 10 } });
    expect(cell.mapBlocksContent).toBeUndefined();
  });

  it('records its own wall onto its layer row', () => {
    const writes: any[] = [];
    const wall = wallLayer();
    const rec = recorder.createVjTimelineRecorder({
      rolling: () => true, now: () => writes.length * 4 + 1,
      layerOf: (id) => (id === wall.id ? wall : null),
      write: (_layer, media) => { writes.push(media); return 'b'; },
    });
    const clip = fromLayer.clipFromMappingLayer(wall)!;
    rec.step([{ key: 'A:0', clip, transition: 0 }]);
    rec.step([{ key: 'A:0', clip: null, transition: 0 }]);
    expect(writes[0]).toMatchObject({ kind: 'map-blocks', mapBlocksLookId: LOOK_B, mapBlocksContent: { cols: 20 } });
  });
});
