import { describe, expect, it } from 'vitest';
import { validateScene } from '../mobile/studio/interactive';
import { interactiveFromScene3D, reliefStarterScene } from './reliefStarter';
import { lightAndShadowWorld, type StageShape } from './worlds';

const shapes: StageShape[] = [
  { name: 'Left', points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.2 }, { x: 0.3, y: 0.6 }, { x: 0.1, y: 0.6 }] },
  { name: 'Right', points: [{ x: 0.6, y: 0.3 }, { x: 0.9, y: 0.35 }, { x: 0.75, y: 0.8 }] },
];

describe('Interactive 3D in the Studio', () => {
  it('starts a new layer with the mapped shapes standing out of a lit wall, made for the Apparition stage', () => {
    const scene = validateScene(reliefStarterScene(shapes));
    expect(scene.world?.enabled).toBe(true);
    expect(scene.world?.apparition?.engine).toBe('apparition');
    const solids = scene.surfaces.filter((s) => s.behavior === 'solid');
    expect(solids.map((s) => s.name)).toEqual(['Left', 'Right']);
    expect(solids.map((s) => s.finish?.preset)).toEqual(['glass', 'stone']);
    expect(solids[1].points).toEqual(shapes[1].points);
    // One Bouncing Balls and nothing only Classic draws.
    expect(scene.effects?.map((e) => e.kind)).toEqual(['balls3d']);
    expect(scene.effects?.[0].mods.flow?.source).toBeTruthy();
    // A touch zone over the top drops a handful.
    expect(scene.surfaces.find((s) => s.behavior === 'trigger')?.trigger?.actions).toEqual([{ kind: 'world', what: 'balls' }]);
  });

  it('stands a cascade of ledges and crystal up when nothing is mapped', () => {
    const scene = validateScene(reliefStarterScene([]));
    const solids = scene.surfaces.filter((s) => s.behavior === 'solid');
    expect(solids).toHaveLength(5);
    expect(solids.every((s) => !!s.finish)).toBe(true);
  });

  it('brings an older 3D world in on the same outlines, with its sun', () => {
    const old = lightAndShadowWorld(shapes, 16 / 9);
    const scene = validateScene(interactiveFromScene3D(old, 16 / 9));
    expect(scene.world?.enabled).toBe(true);
    expect(scene.surfaces.map((s) => s.name)).toEqual(['Left', 'Right']);
    scene.surfaces.forEach((s, i) => s.points.forEach((p, j) => {
      expect(p.x).toBeCloseTo(shapes[i].points[j].x, 9);
      expect(p.y).toBeCloseTo(shapes[i].points[j].y, 9);
    }));
    expect(scene.world?.sun.color).toBe('#ffd9b0');
    expect(scene.surfaces.every((s) => s.height! > 0.02 && s.height! < 0.9)).toBe(true);
  });
});
