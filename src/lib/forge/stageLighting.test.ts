import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { stageParams } from './apparitionStage';
import {
  STAGE_CAMERA_PRESETS,
  STAGE_LIGHTING_PRESETS,
  aimStageLightInCameraSpace,
  applyLightGizmoPatch,
  buildLightingPresetParams,
  createDefaultStageLight,
  focusDistanceToStageObject,
  isStageOverriddenCameraParam,
  isStageOverriddenLightParam,
  lightAimFromPoints,
  stageLightAsGizmoTransform,
  stageLightsOf,
  targetFromLightAim,
} from './stageLighting';
import { isStageExactLoop } from '../recording/loopCapability';
import {
  selectStageInstance,
  selectStageLight,
  stageGizmoKind,
  stageLightSelection,
} from '../apparition/stageSelection';

describe('Stage unified lighting & packages', () => {
  it('builds every curated lighting package into editable stageLights, environment and atmosphere', () => {
    for (const meta of STAGE_LIGHTING_PRESETS) {
      const p = buildLightingPresetParams(meta.id);
      expect(p.stageLightingMode).toBe('stage');
      const lights = stageLightsOf(p);
      expect(lights.length).toBeGreaterThanOrEqual(3);
      expect(lights.some((l) => l.kind === 'spot')).toBe(true);
      expect(lights.some((l) => l.kind !== 'spot')).toBe(true);
      const forge = stageParams(p).forge;
      expect(forge.lights.length).toBeGreaterThan(0);
      expect(forge.areaLights.length).toBeGreaterThan(0);
    }
  });

  it('mutes Specters built-in lights in Stage Rig mode and isolates heroLight from Stage Light #0', () => {
    const preset = buildLightingPresetParams('blade-runner-neon-rain');
    const forge = stageParams({
      ...preset,
      systems: [
        { id: 'a', system: 'forge-orrery', place: { position: [0, 0, 0], turn: 0, scale: 1 } },
        { id: 'b', system: 'forge-tectonic', place: { position: [2, 0, 0], turn: 0, scale: 1 } },
      ],
    }).forge;

    // Blade Runner rig has 2 spots + 2 neon tubes; Specters' own lights are ignored.
    expect(forge.lights).toHaveLength(2);
    expect(forge.areaLights).toHaveLength(2);
    expect(forge.lights[0].procGobo).toBe('rain-window');
    expect(forge.areaLights[0].kind).toBe('tube');
    expect(forge.areaLights[0].visible).toBeGreaterThan(0);
    expect(forge.environment).toMatchObject({ preset: 'neon-corridor' });
    expect(forge.optics.halation).toBeGreaterThan(0.5);

    // Built-in heroLight points past MAX_LIGHTS so Orrery's internal lamp doesn't hijack Stage Light #0.
    const orrery = forge.producers.find((q: any) => q.kind === 'orrery');
    expect(orrery.heroLight).toBeGreaterThanOrEqual(16);

    // Blend mode includes both Stage lights and Specters' own lights.
    const blended = stageParams({
      ...preset,
      stageLightingMode: 'blend',
      systems: [
        { id: 'a', system: 'forge-orrery', place: { position: [0, 0, 0], turn: 0, scale: 1 } },
      ],
    }).forge;
    expect(blended.lights.length).toBeGreaterThan(2);
  });

  it('supports Physical Sky environment and Soloing a single Stage light', () => {
    const preset = buildLightingPresetParams('cathedral-clerestory');
    const lights = stageLightsOf(preset);
    const forge = stageParams({ ...preset, stageLightSolo: lights[1].id }).forge;
    expect(forge.environment).toMatchObject({ kind: 'physical-sky', sunElevationDeg: 14 });
    expect(forge.lights).toHaveLength(1);
    expect(forge.lights[0].procGobo).toBe('arch-colonnade');
    expect(forge.areaLights).toBeUndefined();
  });

  it('transforms Stage lights cleanly via the 3D gizmo (Move, Aim, Cone/Size)', () => {
    const spot = createDefaultStageLight('spot');
    const moved = applyLightGizmoPatch(spot, { positionX: 4.5, positionY: 6.0, positionZ: -2.0 });
    expect(moved.position).toEqual([4.5, 6.0, -2.0]);

    const aimed = applyLightGizmoPatch(moved, { rotationY: 45, rotationX: -30 });
    const back = lightAimFromPoints(aimed.position, aimed.target);
    expect(back.yaw).toBeCloseTo(45, 0);
    expect(back.pitch).toBeCloseTo(-30, 0);
    expect(targetFromLightAim(moved.position, 45, -30, 5)).toHaveLength(3);

    // Scale gizmo widens/narrows spot cone angle & preserves innerAngle ratio.
    const widened = applyLightGizmoPatch(spot, { scaleUniform: 2.0 });
    expect(widened.angle).toBeCloseTo(0.9, 2);
    expect(widened.innerAngle!).toBeLessThan(widened.angle!);
    expect(stageLightAsGizmoTransform(widened).scaleUniform).toBeCloseTo(2.0, 2);

    // Area light Scale resizes physical dimensions and Rotate Z rolls the panel.
    const box = createDefaultStageLight('rect');
    const resized = applyLightGizmoPatch(box, { scaleUniform: 1.5, rotationZ: 35 });
    expect(resized.width).toBeCloseTo(3.0, 2);
    expect(resized.roll).toBeCloseTo(35, 1);
  });

  it('tracks active Stage gizmo kind between Specter objects and Stage lights', () => {
    selectStageInstance('stage-layer', 'obj-1');
    expect(get(stageGizmoKind)['stage-layer']).toBe('object');
    selectStageLight('stage-layer', 'lt-spot-1');
    expect(get(stageGizmoKind)['stage-layer']).toBe('light');
    expect(get(stageLightSelection)['stage-layer']).toBe('lt-spot-1');
    selectStageInstance('stage-layer', 'obj-2');
    expect(get(stageGizmoKind)['stage-layer']).toBe('object');
  });

  it('aims Stage lights in camera space consistently from front or back, supports Single Camera presets, and checks exact loop', () => {
    const camBasis = {
      right: [1, 0, 0] as [number, number, number],
      up: [0, 1, 0] as [number, number, number],
      forward: [0, 0, -1] as [number, number, number],
    };
    // Front light looking into -Z: dragging right moves target +X, dragging down moves target -Y.
    const front = { ...createDefaultStageLight('spot'), position: [0, 3, 4] as [number, number, number], target: [0, 1, 0] as [number, number, number] };
    const frontMoved = aimStageLightInCameraSpace(front, camBasis, { rightRad: 0.3, downRad: 0.25 });
    expect(frontMoved.target[0]).toBeGreaterThan(0.5);
    expect(frontMoved.target[1]).toBeLessThan(1.0);

    // Back light looking toward +Z: dragging right STILL moves target +X and down moves target -Y.
    const back = { ...createDefaultStageLight('spot'), position: [0, 3, -4] as [number, number, number], target: [0, 1, 0] as [number, number, number] };
    const backMoved = aimStageLightInCameraSpace(back, camBasis, { rightRad: 0.3, downRad: 0.25 });
    expect(backMoved.target[0]).toBeGreaterThan(0.5);
    expect(backMoved.target[1]).toBeLessThan(1.0);

    // Single camera mode omits switcher angles; switcher mode keeps them.
    const singleForge = stageParams({ ...STAGE_CAMERA_PRESETS[1].params }).forge;
    expect(singleForge.camera.rig.angles).toEqual([]);
    const switcherForge = stageParams({ stageCameraMode: 'switcher', cameraAngle: 2 }).forge;
    expect(switcherForge.camera.rig.angles).toHaveLength(4);

    // Overridden param classifiers
    expect(isStageOverriddenCameraParam({ key: 'lens', group: 'Lens' })).toBe(true);
    expect(isStageOverriddenCameraParam({ key: 'cameraX', group: 'Other' })).toBe(true);
    expect(isStageOverriddenLightParam({ key: 'spotColor', group: 'Lighting' })).toBe(true);
    expect(isStageOverriddenLightParam({ key: 'speed', group: 'Molting' })).toBe(false);

    // Stage exact-loop capability: true when all visible Specters support exactLoop.
    expect(isStageExactLoop({ systems: [{ id: 'a', system: 'forge-orrery', place: { position: [0, 0, 0], turn: 0, scale: 1 } }] })).toBe(true);
    expect(isStageExactLoop({ systems: [] })).toBe(false);
  });

  it('forwards manual focusDistance, sensorWidth, bokeh/catsEye, shutter, anamorphic streak and all 9 cinema camera presets', () => {
    expect(STAGE_CAMERA_PRESETS.length).toBe(9);
    const scope = STAGE_CAMERA_PRESETS.find((p) => p.id === 'anamorphic-cinemascope')!;
    const forge = stageParams({
      ...scope.params,
      rackFocus: false,
      focusDistance: 4.2,
      systems: [{ id: 'a', system: 'forge-orrery', place: { position: [0, 0, 0], turn: 0, scale: 2 } }],
    }).forge;
    expect(forge.camera.sensorWidth).toBe(65);
    expect(forge.camera.fStop).toBe(1.8);
    expect(forge.camera.rig.rackFocus).toBe(false);
    // Manual focus scaled into owner local frame (4.2 / 2 = 2.1).
    expect(forge.camera.focusDistance).toBeCloseTo(2.1, 3);
    expect(forge.optics).toMatchObject({
      maxCoc: 28,
      catsEye: 0.65,
      shutter: 0.25,
      dispersion: 0.008,
      vignette: 0.45,
      streak: 0.34,
      halation: 0.36,
      cinematic: true,
      grain: 0.2,
      tone: 'punchy',
    });

    // Helper calculates exact 3D distance from camera to Stage object center.
    expect(focusDistanceToStageObject([0, 1, 5], [0, 0, 0])).toBeCloseTo(5, 2);
  });
});
