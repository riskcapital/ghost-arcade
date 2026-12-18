import { describe, expect, it } from 'vitest';
import { REAL_OBJECT_PRESETS, STARTER_OBJECTS, applyRealObjectPreset } from './realObjectPresets';
import { defaultInteractive, validateScene, type InteractiveScene } from '../mobile/studio/interactive';
import { reactsTo } from '../mobile/studio/interactiveEffects';
import { interactiveStageBlockers, interactiveStageDescription } from '../forge/interactiveStage';

const box = (id: string, x: number, y: number, role?: 'burns' | 'glass' | 'ledge') => ({
  id, name: id, behavior: 'solid' as const, ...(role ? { role } : {}), points: [{ x, y }, { x: x + 0.1, y }, { x: x + 0.1, y: y + 0.1 }, { x, y: y + 0.1 }],
});

describe('real-object scene presets', () => {
  it('bring starting outlines to a scene with no objects, and play effects only on black', () => {
    for (const p of REAL_OBJECT_PRESETS) {
      const scene = applyRealObjectPreset({ ...defaultInteractive(), surfaces: [] }, p.id);
      expect(scene.surfaces.length).toBe(STARTER_OBJECTS[p.starter]().length);
      expect(scene.recipe).toBe(p.id);
      expect(scene.world).toMatchObject({ enabled: true, look: 'effects', flat: 'off', floor: false, wall: { catcher: true } });
      expect(scene.effects!.length).toBeGreaterThan(0);
      // Saved and opened again, it is the same scene.
      const opened = validateScene(JSON.parse(JSON.stringify(scene)));
      expect(opened.recipe).toBe(p.id);
      expect(JSON.parse(JSON.stringify(opened.surfaces))).toEqual(JSON.parse(JSON.stringify(scene.surfaces)));
      expect(opened.effects!.map(reactsTo)).toEqual(scene.effects!.map(reactsTo));
    }
  });

  it('put their effects on the scene’s own objects by role, keeping the objects', () => {
    const scene: InteractiveScene = { ...defaultInteractive(), surfaces: [box('frame', 0.1, 0.2, 'burns'), box('pane', 0.6, 0.2, 'glass'), box('top', 0.4, 0.05), box('low', 0.4, 0.6)] };
    const fire = applyRealObjectPreset(scene, 'painting-fire');
    expect(fire.surfaces).toEqual(scene.surfaces);
    expect(reactsTo(fire.effects![0])).toEqual(['frame']);
    expect(reactsTo(applyRealObjectPreset(scene, 'rain-glass').effects![0])).toEqual(['pane']);
    // No ledges: paint runs from the highest solids.
    expect(reactsTo(applyRealObjectPreset(scene, 'paint-boxes').effects![0])).toEqual(['top', 'low']);
  });

  it('keep a role and Reacts to through save and load, and drop what points at a missing object', () => {
    const scene = applyRealObjectPreset({ ...defaultInteractive(), surfaces: [box('a', 0.1, 0.1, 'ledge'), box('b', 0.5, 0.1)] }, 'paint-boxes');
    const stored = JSON.parse(JSON.stringify(scene));
    expect(validateScene(stored).surfaces[0].role).toBe('ledge');
    stored.effects[0].also = ['b', 'gone'];
    expect(validateScene(stored).effects![0].also).toEqual(['b']);
    expect(() => validateScene({ ...stored, surfaces: [{ ...stored.surfaces[0], role: 'lava' }, stored.surfaces[1]] })).toThrow();
  });

  it('pick their engine by their effects: fire and paint on the world, floating things on the stage', () => {
    const empty = { ...defaultInteractive(), surfaces: [] };
    expect(interactiveStageBlockers(applyRealObjectPreset(empty, 'painting-fire')).length).toBeGreaterThan(0);
    for (const id of ['ghost-gallery', 'snow-piling', 'plexus']) {
      const scene = applyRealObjectPreset(empty, id);
      expect(interactiveStageBlockers(scene)).toEqual([]);
      const d = interactiveStageDescription(scene) as Record<string, any>;
      expect(d.look).toBe('realObjects');
      expect(d.shadows.light).toBeGreaterThan(0);
    }
    expect((interactiveStageDescription(applyRealObjectPreset(empty, 'plexus')) as any).swarm.links).toBeGreaterThan(0);
    expect((interactiveStageDescription(applyRealObjectPreset(empty, 'ghost-gallery')) as any).swarm.center.length).toBe(3);
  });
});
