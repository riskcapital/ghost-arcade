import { describe, expect, it } from 'vitest';
import {
  areaLightOutline,
  createStageProjector,
  floorGridSegments,
  spotConePoints,
  stageWorldCamera,
} from './stageProjection';
import { createDefaultStageLight } from '../forge/stageLighting';

describe('stageProjection 3D->2D overlay math', () => {
  it('projects the camera target to the exact center of the viewport', () => {
    const cam = stageWorldCamera({ orbit: 0.4, distance: 7.5, height: 1.2, lens: 35, cameraRoll: 0 });
    const proj = createStageProjector(cam, 1280, 720);
    const center = proj.project(cam.target);
    expect(center.visible).toBe(true);
    expect(center.x).toBeCloseTo(640, 1);
    expect(center.y).toBeCloseTo(360, 1);

    // Point behind the camera is marked invisible.
    const behind = proj.project([cam.position[0] * 2, cam.position[1] * 2, cam.position[2] * 2]);
    expect(behind.visible).toBe(false);
  });

  it('builds 3D wireframe geometry for spotlight cones, area lights, and floor grid', () => {
    const spot = createDefaultStageLight('spot');
    const cone = spotConePoints(spot);
    expect(cone.rim).toHaveLength(16);
    expect(cone.ribs).toHaveLength(4);

    const box = createDefaultStageLight('rect');
    expect(areaLightOutline(box).loop).toHaveLength(4);
    expect(areaLightOutline(box).closed).toBe(true);

    const disc = createDefaultStageLight('disc');
    expect(areaLightOutline(disc).loop).toHaveLength(16);

    const tube = createDefaultStageLight('tube');
    expect(areaLightOutline(tube).loop).toHaveLength(2);
    expect(areaLightOutline(tube).closed).toBe(false);

    const grid = floorGridSegments(4, 1);
    expect(grid.length).toBe(18);
    expect(grid.filter((g) => g.axis === 'x')).toHaveLength(1);
    expect(grid.filter((g) => g.axis === 'z')).toHaveLength(1);
  });
});
