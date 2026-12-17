import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { interactiveFlatScene, interactiveStageBlockers, interactiveStageDescription, interactiveStageForgeParams, usesInteractiveStage, withInteractiveFlatCompanions } from './interactiveStage';
import { makeEffect } from '$lib/mobile/studio/interactiveEffects';
import { mappedFacade } from './interactiveStageFixture';
import { reliefStarterScene } from '$lib/scene3d/reliefStarter';
import { interactiveStageInput, stageMusic } from './interactiveStage';
import { APPARITION_INTERACTIVE_PRESETS, apparitionPresetScene } from '$lib/mobile/studio/interactiveLibrary';
import { defaultInteractive } from '$lib/mobile/studio/interactive';
import { defaultReliefWorld, validateReliefWorld } from '$lib/scene3d/worldModel';

describe('Apparition Interactive Stage', () => {
  it('draws a scene with a 3D world on the stage unless it is set to Classic or has no world', () => {
    expect(usesInteractiveStage(mappedFacade())).toBe(true);
    expect(usesInteractiveStage({ ...defaultInteractive(), effects: [], world: defaultReliefWorld() })).toBe(true);
    expect(usesInteractiveStage(defaultInteractive())).toBe(false);
    expect(usesInteractiveStage(mappedFacade({ engine: 'classic' }))).toBe(false);
  });

  it('leaves only the older 3D world elements to the older renderer; flat effects play on the stage', () => {
    // A scene saved before effects plays its flat style: on the stage, thrown as light.
    const legacy = { ...defaultInteractive(), world: defaultReliefWorld() };
    expect(interactiveStageBlockers(legacy)).toEqual([]);
    expect(interactiveFlatScene(legacy)?.world).toBeUndefined();
    const facade = mappedFacade();
    // A flat style composites: no fallback, and a flat scene to throw.
    const smoky = { ...facade, effects: [...facade.effects!, makeEffect('smoke')] };
    expect(usesInteractiveStage(smoky)).toBe(true);
    expect(interactiveFlatScene(smoky)!.effects!.map((e) => e.kind)).toEqual(['smoke']);
    // Drips, or a second Bouncing Balls, still need the older renderer.
    for (const kind of ['drips', 'balls3d'] as const) {
      const scene = { ...facade, effects: [...facade.effects!, makeEffect(kind)] };
      expect(usesInteractiveStage(scene)).toBe(false);
      expect(interactiveStageBlockers(scene)).toHaveLength(1);
    }
    // Nothing flat: no flat scene. Effects on the world Hidden: none either.
    expect(interactiveFlatScene(facade)).toBeNull();
    expect(interactiveFlatScene({ ...smoky, world: { ...smoky.world!, flat: 'off' } })).toBeNull();
    expect(usesInteractiveStage({ ...facade, effects: [...facade.effects!, { ...makeEffect('fire'), enabled: false }] })).toBe(true);
    for (const tracking of ['hands', 'body', 'both'] as const) expect(usesInteractiveStage({ ...facade, input: { tracking, force: 'attract', strength: 0.8 } })).toBe(true);
  });

  it('gives a stage with flat effects an unseen companion right under it, which the stage throws', () => {
    const facade = mappedFacade();
    const smoky = { ...facade, effects: [...facade.effects!, makeEffect('smoke')] };
    const layer = (id: string, scene: any) => ({ id, opacity: 1, effects: [{ id: 'bloom' }], source: { effectSource: { interactiveScene: scene } } });
    const out = withInteractiveFlatCompanions([layer('a', facade), layer('b', smoky)]);
    expect(out.map((l) => l.id)).toEqual(['a', 'b#flat', 'b']);
    expect(out[1]).toMatchObject({ opacity: 0, effects: [] });
    expect((out[1].source.effectSource.interactiveScene as any).world).toBeUndefined();
    // Trigger zones are not thrown as outlines.
    expect((out[1].source.effectSource.interactiveScene as any).surfaces.filter((s: any) => s.behavior === 'trigger').every((s: any) => s.look?.outline === 0 || s.look?.brightness === 0)).toBe(true);
    const list = [layer('a', facade)];
    expect(withInteractiveFlatCompanions(list)).toBe(list);
    const p = interactiveStageForgeParams(smoky, null, null, { flatSource: 'src' }) as any;
    expect(p.apparition.interactiveStage).toMatchObject({ flatSource: 'src', flatLight: 1 });
  });

  it('loads a world saved before the stage, and rejects an unknown preset', () => {
    const saved = JSON.parse(JSON.stringify(defaultReliefWorld()));
    expect(validateReliefWorld(saved).apparition).toBeUndefined();
    expect(validateReliefWorld({ ...saved, apparition: { surface: 'brass' } }).apparition).toEqual({ engine: 'apparition', surface: 'brass', orbs: 'mercury' });
    expect(() => validateReliefWorld({ ...saved, apparition: { surface: 'plastic' } })).toThrow(/surface/);
  });

  it('sends the Studio’s own faces, orbs and look', () => {
    const d = interactiveStageDescription(mappedFacade()) as any;
    expect(d.mode).toBe('wall');
    expect(d.aspectFree).toBe(true);
    expect(d.look).toBe('sculpture');
    expect(d.surface).toBe('obsidian');
    expect(d.faces).toHaveLength(6);
    // The arch keeps its concave outline.
    expect(d.faces.some((f: any) => f.points.length === 8)).toBe(true);
    for (const f of d.faces) expect(f.depth).toBeGreaterThan(0);
    expect(d.orbs).toMatchObject({ count: 256, finish: 'mercury' });
    expect(d.orbs.radius).toBeCloseTo(0.03 + 0.17 * 0.26);
    expect(d.floor.top).toBeCloseTo(-1.7);
    const dark = interactiveStageDescription(mappedFacade({ surface: 'chrome' }, 'effects')) as any;
    expect(dark.look).toBe('realObjects');
    const params = interactiveStageForgeParams(mappedFacade()) as any;
    expect(params.apparition.interactiveStage.faces).toHaveLength(6);
  });

  it('maps the Studio’s legacy block finishes onto stage presets', () => {
    const scene = mappedFacade();
    scene.surfaces[0] = { ...scene.surfaces[0], finish: { preset: 'chrome', color: '#ffffff' } };
    scene.surfaces[1] = { ...scene.surfaces[1], finish: { preset: 'stone', color: '#7a746c' } };
    const d = interactiveStageDescription(scene) as any;
    expect(d.faces[0].surface).toBe('chrome');
    expect(d.faces[1].surface).toBeUndefined();
  });

  it('opens a new 3D layer on the stage, never in the Classic fallback', () => {
    const scene = reliefStarterScene([]);
    expect(interactiveStageBlockers(scene)).toEqual([]);
    expect(usesInteractiveStage(scene)).toBe(true);
    const d = interactiveStageDescription(scene) as any;
    expect(d.orbs.count).toBeGreaterThan(100);
    expect(d.faces.map((f: any) => f.surface)).toEqual([undefined, undefined, undefined, 'crystal-glass', 'crystal-glass']);
  });

  it('sends live touches and throws with the scene, and nothing when no one is touching', () => {
    expect(interactiveStageInput({ pointers: [], throws: [] })).toBeUndefined();
    const live = interactiveStageInput({
      pointers: [{ point: { x: 0.25, y: 0.5 }, velocity: { x: 1.23456, y: 0 }, tool: 'attract', strength: 1 }],
      throws: [{ point: { x: 0.5, y: 0.1 }, velocity: { x: 0, y: -0.5 }, number: 7, at: 3 }],
    }) as any;
    expect(live.pointers[0]).toEqual({ x: 0.25, y: 0.5, vx: 1.235, vy: 0, tool: 'attract', strength: 1 });
    expect(live.throws[0]).toMatchObject({ n: 7, x: 0.5, y: 0.1 });
    const params = interactiveStageForgeParams(reliefStarterScene([]), null, { pointers: [], throws: [{ point: { x: 0.5, y: 0.1 }, velocity: { x: 0, y: 0 }, number: 1, at: 0 }] }) as any;
    expect(params.apparition.interactiveStage.input.throws).toHaveLength(1);
  });

  it('sends the stage look only when it is set, so older scenes look the same', () => {
    const plain = interactiveStageDescription(mappedFacade()) as any;
    for (const key of ['bevel', 'keyAzimuth', 'keyElevation', 'gobo', 'haze', 'wet']) expect(plain[key], key).toBeUndefined();
    expect(plain.orbs.hero).toBeUndefined();
    expect(plain.practical).toBe(0.6);
    expect(plain.wallSurface).toBe('limestone');
    const scene = mappedFacade({ surface: 'brass', orbs: 'emissive', wallSurface: 'chrome', orbGlowColor: '#ff0000', heroShare: 0.3, bevel: 0.06, keyAzimuth: 30, practical: 1.2, gobo: 0.2, haze: 0.9, wet: 20 } as any);
    const d = interactiveStageDescription(scene) as any;
    expect(d).toMatchObject({ surface: 'brass', wallSurface: 'chrome', bevel: 0.06, keyAzimuth: 30, keyElevation: 11, practical: 1.2, gobo: 0.2, haze: 0.9, wet: 20 });
    expect(d.orbs.hero).toBe(0.3);
    expect(d.orbs.glow[0]).toBeGreaterThan(3);
    expect(d.orbs.glow[1]).toBe(0);
    // A block's own stage material wins over its legacy finish; inherit follows the stage.
    scene.surfaces[0] = { ...scene.surfaces[0], finish: { preset: 'chrome', color: '#ffffff', stage: 'alabaster' } };
    scene.surfaces[1] = { ...scene.surfaces[1], finish: { preset: 'glass', color: '#ffffff', stage: 'inherit' } };
    const f = (interactiveStageDescription(scene) as any).faces;
    expect(f[0].surface).toBe('alabaster');
    expect(f[1].surface).toBeUndefined();
  });

  it('carries the quality tier and the export loop, and the stage Music motion setting', () => {
    const p = interactiveStageForgeParams(mappedFacade(), null, null, { qualityTier: 'low', loopPeriod: 8 }) as any;
    expect(p.apparition.qualityTier).toBe('low');
    expect(p.apparition.loopPeriod).toBe(8);
    expect(stageMusic(mappedFacade())).toEqual({ on: true, amount: 0.7 });
    expect(stageMusic(mappedFacade({ music: { on: false, amount: 0.2 } } as any))).toEqual({ on: false, amount: 0.2 });
  });

  it('sends the stage beams with the orbs, and nothing while they are off', () => {
    expect((interactiveStageDescription(mappedFacade()) as any).beams).toBeUndefined();
    const d = interactiveStageDescription(mappedFacade({ beams: { count: 2, color: '#ff0000', power: 2, spread: 8, speed: 0.5, follow: true } } as any)) as any;
    expect(d.beams).toEqual({ count: 2, color: [1, 0, 0], power: 2, spread: 8, speed: 0.5, follow: true });
    expect(d.orbs.count).toBeGreaterThan(0);
    expect(validateReliefWorld({ ...defaultReliefWorld(), apparition: { beams: { count: 9 } } }).apparition!.beams!.count).toBe(4);
  });

  it('sends the swarm with the orbs, its grain size in metres', () => {
    expect((interactiveStageDescription(mappedFacade()) as any).swarm).toBeUndefined();
    const d = interactiveStageDescription(mappedFacade({ swarm: { count: 3000, color: '#00ff00', glow: 2, size: 0.5, drift: 0.5, gravity: 0.2 } } as any)) as any;
    expect(d.swarm).toMatchObject({ count: 3000, color: [0, 1, 0], glow: 2, drift: 3, gravity: 0.2 });
    expect(d.swarm.size).toBeCloseTo(0.022);
  });

  it('sends embers and goo as stage elements, nothing while off', () => {
    const plain = interactiveStageDescription(mappedFacade()) as any;
    expect(plain.embers).toBeUndefined();
    expect(plain.goo).toBeUndefined();
    const d = interactiveStageDescription(mappedFacade({ embers: { count: 2000, color: '#ff0000', glow: 4, rise: 0.3 }, goo: { count: 30, finish: 'gold', colorA: '#ff0000', colorB: '#0000ff', glow: 0, size: 0.5 } } as any)) as any;
    expect(d.embers).toMatchObject({ count: 2000, color: [1, 0, 0], glow: 4, rise: 0.3 });
    expect(d.goo).toMatchObject({ count: 30, finish: 'gold', colorB: [0, 0, 1] });
    expect(() => validateReliefWorld({ ...defaultReliefWorld(), apparition: { goo: { finish: 'slime' } } })).toThrow(/goo finish/);
  });

  it('keeps every Apparition preset on the stage', () => {
    for (const { id } of APPARITION_INTERACTIVE_PRESETS) {
      const scene = apparitionPresetScene(id);
      expect(interactiveStageBlockers(scene), id).toEqual([]);
      expect(usesInteractiveStage(scene), id).toBe(true);
    }
  });

  // Review stills: GA_INTERACTIVE_STAGE_OUT=<dir> writes the two looks for the core's stills test.
  it.runIf(!!process.env.GA_INTERACTIVE_STAGE_OUT)('writes the review scenes', () => {
    const dir = process.env.GA_INTERACTIVE_STAGE_OUT!;
    writeFileSync(`${dir}/mercury-cascade.json`, JSON.stringify(interactiveStageDescription(mappedFacade({ surface: 'obsidian', orbs: 'mercury' }))));
    writeFileSync(`${dir}/crystal.json`, JSON.stringify(interactiveStageDescription(mappedFacade({ surface: 'crystal-glass', orbs: 'crystal' }))));
    writeFileSync(`${dir}/default-3d.json`, JSON.stringify(interactiveStageDescription(reliefStarterScene([]))));
    for (const { id } of APPARITION_INTERACTIVE_PRESETS) writeFileSync(`${dir}/preset-${id}.json`, JSON.stringify(interactiveStageDescription(apparitionPresetScene(id))));
    // Elements on the stage: beams over the cascade, and beams swung to a held finger in the vault.
    const beamy = (id: Parameters<typeof apparitionPresetScene>[0], beams: Record<string, unknown>) => {
      const scene = apparitionPresetScene(id);
      scene.world!.apparition = { ...scene.world!.apparition!, beams: { count: 3, color: '#ffd29a', power: 1, spread: 6, speed: 0.25, follow: true, ...beams } };
      return scene;
    };
    writeFileSync(`${dir}/element-beams-cascade.json`, JSON.stringify(interactiveStageDescription(beamy('obsidian-cascade', {}))));
    writeFileSync(`${dir}/element-beams-vault.json`, JSON.stringify({ ...interactiveStageDescription(beamy('chrome-vault', { color: '#7fc4ff', count: 4, power: 1.4 })), input: { pointers: [{ x: 0.5, y: 0.75, tool: 'attract', strength: 1 }] } }));
    const swarmy = (id: Parameters<typeof apparitionPresetScene>[0], swarm: Record<string, unknown>) => {
      const scene = apparitionPresetScene(id);
      scene.world!.apparition = { ...scene.world!.apparition!, swarm: { count: 6000, color: '#ff9a4a', glow: 3, size: 0.3, drift: 0.4, gravity: 0.25, ...swarm } };
      return scene;
    };
    writeFileSync(`${dir}/element-swarm-cascade.json`, JSON.stringify(interactiveStageDescription(swarmy('obsidian-cascade', {}))));
    writeFileSync(`${dir}/element-swarm-vault.json`, JSON.stringify({ ...interactiveStageDescription(swarmy('chrome-vault', { color: '#6fd8ff', count: 10000, drift: 0.7, gravity: 0.1 })), input: { pointers: [{ x: 0.5, y: 0.55, tool: 'vortex', strength: 1 }] } }));
    writeFileSync(`${dir}/element-swarm-gallery.json`, JSON.stringify(interactiveStageDescription(swarmy('alabaster-gallery', { color: '#ffd8a0', count: 8000, glow: 2, gravity: 0.5 }))));
    const fiery = apparitionPresetScene('brass-monoliths');
    fiery.world!.apparition = { ...fiery.world!.apparition!, embers: { count: 6000, color: '#ff6a14', glow: 5, rise: 0.22 } };
    writeFileSync(`${dir}/element-embers-brass.json`, JSON.stringify(interactiveStageDescription(fiery)));
    const embersCascade = apparitionPresetScene('obsidian-cascade');
    embersCascade.world!.apparition = { ...embersCascade.world!.apparition!, embers: { count: 8000, color: '#ff7a24', glow: 5, rise: 0.18 } };
    writeFileSync(`${dir}/element-embers-cascade.json`, JSON.stringify(interactiveStageDescription(embersCascade)));
    const gooey = apparitionPresetScene('chrome-vault');
    gooey.world!.apparition = { ...gooey.world!.apparition!, goo: { count: 48, finish: 'chrome', colorA: '#ff4fa8', colorB: '#3f8cff', glow: 0, size: 0.5 } };
    writeFileSync(`${dir}/element-goo-vault.json`, JSON.stringify({ ...interactiveStageDescription(gooey), input: { pointers: [{ x: 0.5, y: 0.5, tool: 'attract', strength: 1 }] } }));
    const gooArena = apparitionPresetScene('hand-arena');
    gooArena.world!.apparition = { ...gooArena.world!.apparition!, goo: { count: 64, finish: 'iridescent', colorA: '#ff4fd0', colorB: '#4fd8ff', glow: 0.6, size: 0.6 } };
    writeFileSync(`${dir}/element-goo-arena.json`, JSON.stringify(interactiveStageDescription(gooArena)));
    writeFileSync(`${dir}/element-beams-arena.json`, JSON.stringify(interactiveStageDescription(beamy('hand-arena', { color: '#ff5fd6', count: 2, spread: 9 }))));
    writeFileSync(`${dir}/real-objects.json`, JSON.stringify(interactiveStageDescription(mappedFacade({ surface: 'real-object', orbs: 'mercury' }, 'effects'))));
  });
});
