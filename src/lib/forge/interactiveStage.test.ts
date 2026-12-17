import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { interactiveStageBlockers, interactiveStageDescription, interactiveStageForgeParams, usesInteractiveStage } from './interactiveStage';
import { makeEffect } from '$lib/mobile/studio/interactiveEffects';
import { mappedFacade } from './interactiveStageFixture';
import { reliefStarterScene } from '$lib/scene3d/reliefStarter';
import { interactiveStageInput } from './interactiveStage';
import { defaultInteractive } from '$lib/mobile/studio/interactive';
import { defaultReliefWorld, validateReliefWorld } from '$lib/scene3d/worldModel';

describe('Apparition Interactive Stage', () => {
  it('draws a scene with a 3D world on the stage unless it is set to Classic or has no world', () => {
    expect(usesInteractiveStage(mappedFacade())).toBe(true);
    expect(usesInteractiveStage({ ...defaultInteractive(), effects: [], world: defaultReliefWorld() })).toBe(true);
    expect(usesInteractiveStage(defaultInteractive())).toBe(false);
    expect(usesInteractiveStage(mappedFacade({ engine: 'classic' }))).toBe(false);
  });

  it('leaves a scene with anything only Classic draws to Classic', () => {
    // A scene saved before effects plays its flat style: Classic.
    const legacy = { ...defaultInteractive(), world: defaultReliefWorld() };
    expect(interactiveStageBlockers(legacy)).toEqual(['Living Architecture']);
    expect(usesInteractiveStage(legacy)).toBe(false);
    // Bouncing Balls plus a flat style, or a second Bouncing Balls.
    const facade = mappedFacade();
    for (const kind of ['smoke', 'drips', 'balls3d'] as const) {
      const scene = { ...facade, effects: [...facade.effects!, makeEffect(kind)] };
      expect(usesInteractiveStage(scene)).toBe(false);
      expect(interactiveStageBlockers(scene)).toHaveLength(1);
    }
    // A switched-off effect does not count; tracking does.
    expect(usesInteractiveStage({ ...facade, effects: [...facade.effects!, { ...makeEffect('fire'), enabled: false }] })).toBe(true);
    expect(usesInteractiveStage({ ...facade, input: { tracking: 'hands', force: 'attract', strength: 0.8 } })).toBe(false);
    expect(usesInteractiveStage({ ...facade, input: { tracking: 'off', force: 'attract', strength: 0.8 } })).toBe(true);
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

  // Review stills: GA_INTERACTIVE_STAGE_OUT=<dir> writes the two looks for the core's stills test.
  it.runIf(!!process.env.GA_INTERACTIVE_STAGE_OUT)('writes the review scenes', () => {
    const dir = process.env.GA_INTERACTIVE_STAGE_OUT!;
    writeFileSync(`${dir}/mercury-cascade.json`, JSON.stringify(interactiveStageDescription(mappedFacade({ surface: 'obsidian', orbs: 'mercury' }))));
    writeFileSync(`${dir}/crystal.json`, JSON.stringify(interactiveStageDescription(mappedFacade({ surface: 'crystal-glass', orbs: 'crystal' }))));
    writeFileSync(`${dir}/default-3d.json`, JSON.stringify(interactiveStageDescription(reliefStarterScene([]))));
    writeFileSync(`${dir}/real-objects.json`, JSON.stringify(interactiveStageDescription(mappedFacade({ surface: 'real-object', orbs: 'mercury' }, 'effects'))));
  });
});
