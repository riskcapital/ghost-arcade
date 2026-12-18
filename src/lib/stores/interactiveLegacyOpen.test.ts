// Interactive projects saved before the Apparition overhaul open as they
// were: a 2D scene (and one saved before effects existed) keeps every
// object, effect and setting; an older Interactive 3D ghost-scene stays a
// ghost-scene until converted; a 3D world saved before the stage's look
// fields opens with them unset, so it looks the same.

import { beforeAll, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';

let layers: typeof import('./layers');
let types: typeof import('../types');
let library: typeof import('../mobile/studio/interactiveLibrary');
let worlds: typeof import('../scene3d/worlds');
let relief: typeof import('../scene3d/reliefStarter');
let stage: typeof import('../forge/interactiveStage');
let interactive: typeof import('../mobile/studio/interactive');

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
  layers = await import('./layers');
  types = await import('../types');
  library = await import('../mobile/studio/interactiveLibrary');
  worlds = await import('../scene3d/worlds');
  relief = await import('../scene3d/reliefStarter');
  stage = await import('../forge/interactiveStage');
  interactive = await import('../mobile/studio/interactive');
});

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
function interactiveLayer(id: string, effectSource: Record<string, unknown>) {
  const layer = types.createLayer(id, id, 'interactive');
  layer.source = { id: `${id}-src`, type: 'effect', src: 'plugin://performer-world', name: 'Interactive Studio', effectSource: { effectType: 'performer-world', ...effectSource } } as any;
  return clone(layer);
}
function open(layerList: any[]) {
  expect(layers.project.importProject({ version: '2.1.10', project: { id: 'legacy', name: 'legacy', width: 1920, height: 1080, layers: layerList } })).toBe(true);
  return (id: string) => get(layers.project).layers.find((l) => l.id === id)!;
}

describe('Interactive projects from before the overhaul', () => {
  it('opens 2D scenes, a pre-effects scene, an older 3D world and a ghost-scene with nothing lost', () => {
    const fire = library.starterScene('fire');
    const intro = library.introScene();
    // Saved before effects: a style preset and its surfaces only.
    const preEffects = clone({ ...library.starterScene('ribbons') }) as any;
    delete preEffects.effects;
    // A 3D world saved before the stage's look fields.
    const oldWorld = clone(interactive.validateScene(relief.reliefStarterScene([])));
    oldWorld.world!.apparition = { engine: 'apparition', surface: 'obsidian', orbs: 'mercury' };
    const ghost = worlds.buildWorld('light-and-shadow', [], 16 / 9);
    const layer = open([
      interactiveLayer('fire', { interactiveScene: clone(fire) }),
      interactiveLayer('intro', { interactiveScene: clone(intro) }),
      interactiveLayer('pre', { interactiveScene: preEffects }),
      interactiveLayer('old3d', { interactiveScene: clone(oldWorld) }),
      interactiveLayer('ghost', { scene3d: clone(ghost), scene3dWorld: 'light-and-shadow' }),
    ]);
    const sceneOf = (id: string): any => layer(id).source!.effectSource!.interactiveScene;
    expect(sceneOf('fire')).toEqual(fire);
    expect(sceneOf('intro')).toEqual(intro);
    expect(sceneOf('pre').effects).toBeUndefined();
    expect(sceneOf('pre').surfaces).toEqual(preEffects.surfaces);
    expect(sceneOf('pre').preset).toBe(preEffects.preset);
    // 2D scenes stay 2D: Classic draws them, the stage never takes them.
    for (const id of ['fire', 'intro', 'pre']) expect(stage.usesInteractiveStage(sceneOf(id)), id).toBe(false);
    expect(sceneOf('old3d')).toEqual(oldWorld);
    expect(Object.keys(sceneOf('old3d').world.apparition).sort()).toEqual(['engine', 'orbs', 'surface']);
    expect(stage.usesInteractiveStage(sceneOf('old3d'))).toBe(true);
    // The ghost-scene is kept as it was (no silent conversion).
    expect(layer('ghost').source!.effectSource!.scene3d).toEqual(ghost);
    expect(layer('ghost').source!.effectSource!.interactiveScene).toBeUndefined();
    // Converting it is explicit and keeps its blocks.
    expect(layers.project.convertScene3DLayer('ghost')).toBe(true);
    const converted: any = layer('ghost').source!.effectSource!.interactiveScene;
    expect(converted.world.enabled).toBe(true);
    expect(converted.surfaces.length).toBe(ghost.nodes.filter((n: any) => n.kind === 'mesh' && n.shape === 'outline').length);
  });

  it('edits an Interactive layer scene from its panel, and refuses a bad one', () => {
    const scene = library.apparitionPresetScene('chrome-vault');
    const layer = open([interactiveLayer('panel', { interactiveScene: clone(library.starterScene('fire')) })]);
    expect(layers.project.setInteractiveScene('panel', scene)).toBe(true);
    expect((layer('panel').source!.effectSource!.interactiveScene as any).name).toBe('Chrome vault');
    expect(layers.project.setInteractiveScene('panel', { ...scene, world: { ...scene.world!, apparition: { ...scene.world!.apparition!, surface: 'plastic' as any } } })).toBe(false);
    expect((layer('panel').source!.effectSource!.interactiveScene as any).world.apparition.surface).toBe('chrome');
  });

  it('adds one Interactive layer on the opening scene, a painting on fire; a stage scene plays on Apparition', async () => {
    open([]);
    const id = layers.project.addInteractive3DLayer()!;
    const scene: any = get(layers.project).layers.find((l) => l.id === id)!.source!.effectSource!.interactiveScene;
    expect(scene.recipe).toBe('painting-fire');
    const { applyRealObjectPreset } = await import('../interactive/realObjectPresets');
    expect(layers.project.setInteractiveScene(id, applyRealObjectPreset(scene, 'plexus'))).toBe(true);
    expect(stage.usesInteractiveStage(get(layers.project).layers.find((l) => l.id === id)!.source!.effectSource!.interactiveScene)).toBe(true);
  });

  it('follows the mapping: moving a mapped layer moves the stage blocks, the look kept', () => {
    const media = types.createLayer('wall', 'Wall', 'media');
    media.corners = { topLeft: { x: 0.1, y: 0.9 }, topRight: { x: 0.4, y: 0.9 }, bottomLeft: { x: 0.1, y: 0.5 }, bottomRight: { x: 0.4, y: 0.5 } } as any;
    const scene = library.apparitionPresetScene('chrome-vault');
    scene.world!.apparition!.follow = true;
    const layer = open([clone(media), interactiveLayer('stage', { interactiveScene: clone(scene) })]);
    const stop = layers.startInteractiveStageFollow();
    try {
      layers.project.update((p) => ({ ...p, layers: p.layers.map((l) => (l.id === 'wall' ? { ...l, corners: { ...l.corners!, topRight: { x: 0.6, y: 0.9 }, bottomRight: { x: 0.6, y: 0.5 } } } : l)) }));
      const blocks = (layer('stage').source!.effectSource!.interactiveScene as any).surfaces.filter((s: any) => s.behavior === 'solid');
      expect(blocks).toHaveLength(1);
      expect(blocks[0].points.map((p: any) => Math.round(p.x * 100) / 100)).toEqual([0.1, 0.6, 0.6, 0.1]);
      expect(blocks[0].finish.stage).toBe('chrome');
      expect((layer('stage').source!.effectSource!.interactiveScene as any).world.apparition.follow).toBe(true);
    } finally {
      stop();
    }
  });
});
