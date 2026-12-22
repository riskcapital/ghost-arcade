import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { stageParams } from './apparitionStage';
import {
  STAGE_LIGHTING_PRESETS,
  applyLightGizmoPatch,
  buildLightingPresetParams,
  createDefaultStageLight,
  lightAimFromPoints,
  stageLightAsGizmoTransform,
  stageLightsOf,
  targetFromLightAim,
} from './stageLighting';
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
});
