import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { interactiveStageDescription, interactiveStageForgeParams, usesInteractiveStage } from './interactiveStage';
import { mappedFacade } from './interactiveStageFixture';
import { defaultInteractive } from '$lib/mobile/studio/interactive';
import { defaultReliefWorld, validateReliefWorld } from '$lib/scene3d/worldModel';

describe('Apparition Interactive Stage', () => {
  it('draws a scene with a 3D world on the stage unless it is set to Classic or has no world', () => {
    expect(usesInteractiveStage(mappedFacade())).toBe(true);
    expect(usesInteractiveStage({ ...defaultInteractive(), world: defaultReliefWorld() })).toBe(true);
    expect(usesInteractiveStage(defaultInteractive())).toBe(false);
    expect(usesInteractiveStage(mappedFacade({ engine: 'classic' }))).toBe(false);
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

  // Review stills: GA_INTERACTIVE_STAGE_OUT=<dir> writes the two looks for the core's stills test.
  it.runIf(!!process.env.GA_INTERACTIVE_STAGE_OUT)('writes the review scenes', () => {
    const dir = process.env.GA_INTERACTIVE_STAGE_OUT!;
    writeFileSync(`${dir}/mercury-cascade.json`, JSON.stringify(interactiveStageDescription(mappedFacade({ surface: 'obsidian', orbs: 'mercury' }))));
    writeFileSync(`${dir}/crystal.json`, JSON.stringify(interactiveStageDescription(mappedFacade({ surface: 'crystal-glass', orbs: 'crystal' }))));
    writeFileSync(`${dir}/real-objects.json`, JSON.stringify(interactiveStageDescription(mappedFacade({ surface: 'real-object', orbs: 'mercury' }, 'effects'))));
  });
});
