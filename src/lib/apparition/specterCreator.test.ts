import { describe, expect, it } from 'vitest';
import { compileGraph } from './compiler';
import { apparitionParams } from './scene';
import { opticalLensDef, opticalLensParams } from '../forge/opticalLens';
import { stageParams } from '../forge/apparitionStage';
import {
  moveStageCameraInCameraSpace,
  rotateStageCamera,
  stageCameraSnapshot,
  zoomStageCameraLens,
} from './stageSelection';
import { stageCameraBasis, stageWorldCamera } from './stageProjection';
import {
  CREATOR_RANDOM_STYLES,
  compileCreatorToGraph,
  createLensItem,
  createParticlesItem,
  createStarterCreatorScene,
  randomizeCreatorScene,
} from './specterCreator';
import { wildMixGraph } from './studio/wildMix';
import { prng } from './studio/random';

describe('Optical Lens Specter (forge-lens)', () => {
  it('builds valid scenes across all 7 optical lens looks and stacks multiple independent lenses in Stage', () => {
    expect(opticalLensDef.looks?.length).toBe(7);
    expect(opticalLensDef.exactLoop).toBe(true);
    for (const look of opticalLensDef.looks!) {
      const out = opticalLensParams(look.params).forge;
      expect(out.producers[0]).toMatchObject({ kind: 'matter', preset: 'gyroid-glass' });
      expect(Number(out.producers[0].crownRadius)).toBeGreaterThan(0.2);
    }

    const stage = stageParams({
      systems: [
        { id: 'l1', system: 'forge-lens', params: { lensStyle: 'biconvex', lensWarp: 0.2 }, place: { position: [-1.2, 0, 0], turn: 15, scale: 1 } },
        { id: 'l2', system: 'forge-lens', params: { lensStyle: 'prism', lensWarp: 0.5 }, place: { position: [1.2, 0.3, 0.4], turn: -25, scale: 1.2 } },
        { id: 'l3', system: 'forge-lens', params: { lensStyle: 'toric', lensWarp: 0.35 }, place: { position: [0, 0.6, -0.8], turn: 0, scale: 0.9 } },
      ],
    }).forge;
    const matterCores = stage.producers.filter((p: any) => p.kind === 'matter');
    expect(matterCores).toHaveLength(3);
    expect(matterCores.map((m: any) => m.lensStyle)).toEqual(['biconvex', 'prism', 'toric']);
  });
});

describe('Stage Camera Gizmo transforms', () => {
  it('moves camera target in camera space, orbits/rolls, and zooms lens cleanly', () => {
    const p = { orbit: 0, distance: 7.5, height: 1.1, cameraTargetX: 0, cameraTargetY: 1, cameraTargetZ: 0, cameraRoll: 0, lens: 35 };
    const snap = stageCameraSnapshot(p);
    const basis = stageCameraBasis(stageWorldCamera(p));

    const moved = moveStageCameraInCameraSpace(snap, basis, { rightM: 1.5, upM: 0.5, dollyM: 1.0 });
    expect(moved.cameraTargetX).toBeCloseTo(1.5, 2);
    expect(moved.cameraTargetY).toBeCloseTo(1.5, 2);
    expect(moved.distance).toBeCloseTo(6.5, 2);

    const rot = rotateStageCamera(snap, { yawRad: 0.4, elevM: 0.6, rollDeg: 22 });
    expect(rot.orbit).toBeCloseTo(-0.4, 2);
    expect(rot.height).toBeCloseTo(1.7, 2);
    expect(rot.cameraRoll).toBeCloseTo(22, 1);

    const zoomed = zoomStageCameraLens(35, 1.5);
    expect(zoomed.lens).toBeGreaterThan(45);
    expect(zoomed.lens).toBeLessThanOrEqual(135);
  });
});

describe('3D Specter Creator & Random Mode', () => {
  it('compiles starter scene with multiple independent Optical Lenses into a valid Apparition bundle and native scene', () => {
    const starter = createStarterCreatorScene();
    starter.items.push(
      createLensItem('prism', { label: 'Side Prism', position: [1.3, 0.2, 0.4], warp: 0.45 }),
      createParticlesItem(),
    );
    const graph = compileCreatorToGraph(starter);
    const compiled = compileGraph(graph);
    expect(compiled.issues).toEqual([]);
    expect(compiled.bundle).toBeDefined();
    expect(compiled.bundle!.manifest.stage.lenses).toHaveLength(2);

    const native = apparitionParams(compiled.bundle!, {}).forge as any;
    const lensProducers = native.producers.filter((p: any) => p.kind === 'matter' && p.crownRadius > 0);
    expect(lensProducers).toHaveLength(2);
    expect(lensProducers[0].lensStyle).toBe('biconvex');
    expect(lensProducers[1].lensStyle).toBe('prism');
    expect(lensProducers[1].lensWarp).toBeCloseTo(0.45, 2);
  });

  it('rolls every Random Mode style cleanly, preserves locked items, and includes independent Optical Lenses', () => {
    const base = createStarterCreatorScene();
    const lockedLens = createLensItem('eye', { label: 'Locked Eye', locked: true, warp: 0.6, position: [-1.1, 0.2, 0.5] });
    base.items = [lockedLens];

    for (const style of CREATOR_RANDOM_STYLES) {
      const rolled = randomizeCreatorScene(base, { style: style.id, intensity: 'wild', seed: 4242 + style.id.length });
      expect(rolled.items.some((it) => it.label === 'Locked Eye' && it.locked)).toBe(true);
      expect(rolled.items.filter((it) => it.kind === 'lens').length).toBeGreaterThanOrEqual(1);
      const compiled = compileGraph(compileCreatorToGraph(rolled));
      expect(compiled.issues, `style=${style.id}`).toEqual([]);
      expect(compiled.bundle).toBeDefined();
    }
  });

  it('spawns independent crownLens nodes inside Wild Mix randomizer', () => {
    let sawLens = false;
    for (let seed = 1; seed <= 30; seed++) {
      const g = wildMixGraph(prng(seed), 'wild', seed);
      if (g.nodes.some((n) => n.type === 'crownLens')) {
        sawLens = true;
        const compiled = compileGraph(g);
        expect(compiled.issues).toEqual([]);
      }
    }
    expect(sawLens).toBe(true);
  });
});
