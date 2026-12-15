import { expect, it } from 'vitest';
import { millDef, millParams } from './moltingMill';

it('pairs the glass and moving skins for every look', () => {
  for (const look of millDef.looks!) {
    const { producers } = millParams(look.params).forge;
    expect(producers.slice(0, 2).map(p => p.kind)).toEqual(['matter', 'mill']);
    expect((producers[1] as { accent?: number[] }).accent).toHaveLength(3);
    expect(JSON.stringify(producers)).not.toContain('null');
  }
});

it('bounds modulation and recovers invalid saved controls', () => {
  const skin = millParams({ pressure: 12, wire: -1, speed: NaN, accent: [255, 0, 0] }).forge.producers[1];
  expect(skin).toMatchObject({ pressure: 1, wire: 0, speed: 1.08, accent: [1, 0, 0] });
});

it('keeps the visible source and shadow light together and bounds the emitter', () => {
  const scene = millParams({ emit: true, beads: 900, lampX: -0.4, core: 'fold', focus: 2.3 }).forge;
  expect(scene.producers[0]).toMatchObject({ millCore: 3 });
  expect(scene.producers[1]).toMatchObject({ beads: 64 });
  expect(scene.producers[2]).toMatchObject({ position: scene.lights[2].position, shadow: false });
  expect(scene.lights[2].shadow).toBe(true);
  expect(scene.camera.focusDistance).toBe(2.3);
  const off = millParams({ lamp: 0, emit: false }).forge;
  expect(off.producers).toHaveLength(2);
  expect(off.lights).toHaveLength(2);
  expect(off.producers[1]).toMatchObject({ beads: 0 });
});

it('moves the camera in screen axes without disturbing the lighting rig', () => {
  const base = millParams({angle: 0}).forge;
  const moved = millParams({angle: 0, cameraX: 1, cameraY: -0.5}).forge;
  expect(moved.camera.position[0] - base.camera.position[0]).toBeCloseTo(1);
  expect(moved.camera.target[1] - base.camera.target[1]).toBeCloseTo(-0.5);
  expect(moved.lights).toEqual(base.lights);
});

it('matches fixture color, full cone angle, physical reach and glass grid', () => {
  const scene = millParams({spotColor: [0,255,0], cone: 120, reach: 3, lamp: 1, detail: 'live'}).forge;
  expect(scene.lights[2]).toMatchObject({ color: [0,1,0], intensity: 380 });
  expect(scene.lights[2].angle).toBeCloseTo(Math.PI / 3);
  expect(scene.producers[2]).toMatchObject({material: {emissive: [0,18,0]}});
  expect(scene.producers[0]).toMatchObject({millGrid: 96});
  expect(millParams().forge.producers[0]).toMatchObject({millGrid: 144});
});
