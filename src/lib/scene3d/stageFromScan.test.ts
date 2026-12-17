import { describe, expect, it } from 'vitest';
import { boxPyramid, pyramidCapture } from './roomFixtures';
import { validateDepthCapture } from './roomPhone';
import { sceneFromScan } from './stageFromScan';
import { apparitionPresetScene } from '../mobile/studio/interactiveLibrary';
import { usesInteractiveStage } from '../forge/interactiveStage';

describe('A phone room scan onto the stage, in one step', () => {
  it('makes the scanned faces the blocks, the room as measured, and the stage a shadow catcher', () => {
    const capture = validateDepthCapture(pyramidCapture(boxPyramid([0.4, 1.6, 3.2], [0, 0.4, 0], 40, 16 / 9)));
    const before = apparitionPresetScene('chrome-vault');
    const result = sceneFromScan(before, capture, 16 / 9);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { scene } = result;
    const scanned = scene.surfaces.filter((s) => s.id.startsWith('scan:'));
    expect(scanned.length).toBeGreaterThan(2);
    expect(scene.world!.source).toBe('room');
    expect(scene.world!.room!.faces.length).toBe(scanned.length);
    expect(scene.world!.apparition).toMatchObject({ surface: 'real-object', wallSurface: 'catcher', orbs: 'soap' });
    expect(scene.world!.wall.catcher).toBe(true);
    // The rest of the scene stays: the orbs, the zone, the look of the orbs.
    expect(scene.effects).toEqual(before.effects);
    expect(scene.surfaces.some((s) => s.behavior === 'trigger')).toBe(true);
    expect(usesInteractiveStage(scene)).toBe(true);
  });
});
