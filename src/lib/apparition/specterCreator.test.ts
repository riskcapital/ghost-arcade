import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileGraph } from './compiler';
import { bundleDef, bundleProducer } from './registry';
import { apparitionParams } from './scene';
import { opticalLensDef, opticalLensParams } from '../forge/opticalLens';
import {
  ETERNAL_BLOOM_SPECIES_OPTIONS,
  ETERNAL_BLOOM_TEXTURE_OPTIONS,
  eternalBloomDef,
  eternalBloomParams,
} from '../forge/eternalBloom';
import {
  LUMEN_FLORA_CAMERA_MODES,
  LUMEN_FLORA_SPECIES_OPTIONS,
  LUMEN_FLORA_TEXTURE_OPTIONS,
  lumenFloraDef,
  lumenFloraParams,
} from '../forge/lumenFlora';
import { duplicateInstance, stageParams } from '../forge/apparitionStage';
import {
  moveStageCameraInCameraSpace,
  rotateStageCamera,
  stageCameraSnapshot,
  zoomStageCameraLens,
} from './stageSelection';
import { stageCameraBasis, stageWorldCamera } from './stageProjection';
import {
  CREATOR_ART_MEDIUMS,
  CREATOR_FORM_OPTIONS,
  CREATOR_MATERIAL_OPTIONS,
  CREATOR_RANDOM_STYLES,
  CREATOR_SKYDOME_OPTIONS,
  CREATOR_STARTER_PRESETS,
  CREATOR_WORLD_OPTIONS,
  FRONTIER_FORM_PRESETS,
  clearAllFx,
  compileCreatorToGraph,
  countActiveFx,
  countPublishedControls,
  createClothItem,
  createFormItem,
  createGooItem,
  createLensItem,
  createLightPaintItem,
  defaultFurConfig,
  defaultSkydomeConfig,
  defaultWorldConfig,
  createLiquidItem,
  createMediaItem,
  createParticlesItem,
  createSdfItem,
  createStarterCreatorScene,
  createSurfaceItem,
  createWorldItem,
  enforcePerfectLoopScene,
  isCreatorItemLoopSafe,
  randomizeCreatorScene,
} from './specterCreator';
import {
  LIGHT_PAINT_BRUSH_OPTIONS,
  buildPaintCameraBasis,
  makeLightPaintPreset,
  projectPoint3D,
  resampleStroke3D,
  unprojectToPaintPlane,
  type LightPaintAnimMode,
} from './lightPaint3d';
import { creatorAssets, creatorAssetRef, resolveCreatorAsset } from './creatorAssets';
import { wildMixGraph } from './studio/wildMix';
import { prng } from './studio/random';

describe('Optical Lens Specter (forge-lens)', () => {
  it('builds valid scenes across all optical lens looks and stacks multiple independent lenses in Stage', () => {
    expect(opticalLensDef.looks?.length).toBe(9);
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

  it('compiles all 13 starter presets cleanly and stores creatorScene for round-trip editing', () => {
    expect(CREATOR_STARTER_PRESETS).toHaveLength(13);
    for (const preset of CREATOR_STARTER_PRESETS) {
      const scene = preset.make();
      const graph = compileCreatorToGraph(scene);
      expect(graph.creatorScene).toBeDefined();
      const compiled = compileGraph(graph);
      expect(compiled.issues, `preset=${preset.id}`).toEqual([]);
      expect(compiled.bundle).toBeDefined();
      const native = apparitionParams(compiled.bundle!, {}).forge as any;
      expect(Array.isArray(native.producers)).toBe(true);
      expect(native.producers.length).toBeGreaterThan(0);
    }
  });

  it('compiles every creative item kind (all 20 forms, SDF, 4M particle field, goo, cloth, liquid, surface, media) cleanly', () => {
    for (const formOpt of CREATOR_FORM_OPTIONS) {
      const s = createStarterCreatorScene();
      s.items = [createFormItem(formOpt.value)];
      const compiled = compileGraph(compileCreatorToGraph(s));
      expect(compiled.issues, `form=${formOpt.value}`).toEqual([]);
    }

    const rich = createStarterCreatorScene();
    rich.items = [
      createLensItem('droplet', { position: [-1, 0.2, 0.3], warp: 0.3 }),
      createSdfItem({ sdfKind: 'gyroid', warpKind: 'kaleidoscope', outputMode: 'surface' }),
      createSdfItem({ sdfKind: 'torus', warpKind: 'twist', outputMode: 'scatter' }),
      createParticlesItem({ engine: 'field', emitterShape: 'knot', forceMode: 'flock', renderMode: 'spheres' }),
      createGooItem({ finish: 'iridescent', motion: 'vortex' }),
      createClothItem({ pin: 'top', wind: 1.4 }),
      createLiquidItem({ preset: 'gold-pour', style: 'mercury', stageCollision: true }),
      createSurfaceItem('cube', { label: 'Plinth' }),
      createMediaItem({ mediaKind: 'text', text: 'PRO' }),
    ];
    rich.optics.mirrorFloor = 'mirror';
    rich.optics.mirrorCeiling = true;
    rich.optics.postFx = 'kaleido';
    rich.artMedium = 'oil';
    rich.furEnabled = true;

    const compiled = compileGraph(compileCreatorToGraph(rich));
    expect(compiled.issues).toEqual([]);
    expect(compiled.bundle).toBeDefined();
  });

  it('compiles real item-to-item physics interactions (repel, surface, attract, collide)', () => {
    const s = createStarterCreatorScene();
    const lens = createLensItem('biconvex', { label: 'Core Lens', position: [0.3, 0.2, 0.1], radius: 0.6 });
    const repelled = createFormItem('ribbonArray', {
      label: 'Repel Ribbons',
      interaction: 'repel',
      interactionTargetId: lens.id,
      interactionStrength: 0.85,
    });
    const anchored = createFormItem('petals', {
      label: 'Surface Petals',
      interaction: 'surface',
      interactionTargetId: lens.id,
      interactionStrength: 0.6,
    });
    const attracted = createParticlesItem({
      label: 'Nuclei Field',
      engine: 'field',
      interaction: 'attract',
      interactionTargetId: lens.id,
      interactionStrength: 1.2,
    });
    const collidingLiquid = createLiquidItem({
      label: 'Pour',
      interaction: 'collide',
      stageCollision: false,
    });
    s.items = [lens, repelled, anchored, attracted, collidingLiquid];

    const graph = compileCreatorToGraph(s);
    expect(graph.nodes.some((n) => n.type === 'fieldRepel')).toBe(true);
    expect(graph.nodes.some((n) => n.type === 'anchor')).toBe(true);
    expect(graph.nodes.some((n) => n.type === 'pNuclei')).toBe(true);

    const compiled = compileGraph(graph);
    expect(compiled.issues).toEqual([]);
    expect(compiled.bundle).toBeDefined();
  });

  it('honors per-parameter Publish checkboxes and exposes them in manifest controls', () => {
    const s = createStarterCreatorScene();
    const lens = s.items[0];
    lens.published = { warp: true, dispersion: true, posX: true, scale: true };
    const form = s.items[1];
    form.published = { glow: true, motionAmount: true };
    s.publishedGlobal = { orbitSpeed: true, dolly: true, bloom: true };

    expect(countPublishedControls(s)).toBe(9);
    const graph = compileCreatorToGraph(s);
    const lensNode = graph.nodes.find((n) => n.type === 'crownLens');
    expect(lensNode?.layerControls?.warp?.mode).toBe('pin');
    expect(lensNode?.layerControls?.x?.mode).toBe('pin');
    expect(lensNode?.layerControls?.scale?.mode).toBe('pin');

    const compiled = compileGraph(graph);
    expect(compiled.issues).toEqual([]);
    const labels = compiled.bundle!.manifest.controls.map((c) => c.label);
    expect(labels.some((l) => l.includes('Center Crown Lens'))).toBe(true);
    expect(labels.some((l) => l.includes('Camera'))).toBe(true);
  });

  it('resolves standalone creatorAssets for 3D models and Gaussian splats without dummy project layers', () => {
    const modelAsset = {
      id: 'm-test1',
      kind: 'model' as const,
      name: 'Bust',
      sourceId: 'creator-model:m-test1',
      diagonal: 2.4,
      uploaded: true,
    };
    const splatAsset = {
      id: 's-test1',
      kind: 'splat' as const,
      name: 'Cathedral',
      sourceId: 'creator-splat:s-test1',
      filePath: '/tmp/cathedral.ply',
    };
    creatorAssets.set([modelAsset, splatAsset]);

    expect(resolveCreatorAsset(creatorAssetRef(modelAsset), 'model')).toEqual({
      id: 'm-test1',
      sourceId: 'creator-model:m-test1',
      diagonal: 2.4,
    });
    expect(resolveCreatorAsset(creatorAssetRef(splatAsset), 'splat')).toEqual({
      id: 's-test1',
      path: '/tmp/cathedral.ply',
    });
    expect(resolveCreatorAsset('file:/tmp/direct.splat', 'splat')).toMatchObject({
      path: '/tmp/direct.splat',
    });
    expect(resolveCreatorAsset('asset:missing', 'model')).toBeNull();
  });

  it('applies all 8 Fabrics, Marschner Hair, and GPU Strand Hair to forms, spheres, and particles', () => {
    const fabricsAndHair = CREATOR_MATERIAL_OPTIONS.filter((m) => m.group === 'Fabric' || m.group === 'Hair');
    expect(fabricsAndHair.length).toBeGreaterThanOrEqual(9);
    for (const mat of fabricsAndHair) {
      const s = createStarterCreatorScene();
      s.items = [
        createFormItem('torusKnot', { material: mat.value }),
        createSurfaceItem('sphere', { material: mat.value, label: `${mat.label} Orb` }),
      ];
      const compiled = compileGraph(compileCreatorToGraph(s));
      expect(compiled.issues, `material=${mat.value}`).toEqual([]);
    }

    const hairy = createStarterCreatorScene();
    hairy.items = [
      createSurfaceItem('sphere', { label: 'Hairy Orb', material: 'velvet', furCoat: true }),
      createParticlesItem({ engine: 'field', particleCoat: 'hair', label: 'Hairy Particles' }),
      createParticlesItem({ engine: 'field', particleCoat: 'fabric', label: 'Fabric Particles' }),
    ];
    const graph = compileCreatorToGraph(hairy);
    const furNode = graph.nodes.find((n) => n.type === 'hairFur');
    expect(furNode?.values?.enabled).toBe(true);
    expect(furNode?.values?.mode).toBe('strands');
    const compiled = compileGraph(graph);
    expect(compiled.issues).toEqual([]);
    expect(compiled.bundle).toBeDefined();
    const nativeHairy = apparitionParams(compiled.bundle!, {}).forge as any;
    expect(nativeHairy.fur?.enabled).toBe(true);
    expect(nativeHairy.fur?.mode).toBe('strands');
  });

  it('compiles all Worlds (Ink Drawing Worlds, Mercurial Worlds, Visual v3 Flagships) and Signal Pass Ink Print on any 3D scene', () => {
    expect(CREATOR_WORLD_OPTIONS.length).toBeGreaterThanOrEqual(16);
    const sampleWorlds = [
      'ink:forge-signal-pass',
      'ink:forge-black-rain',
      'mercurial:ocean',
      'mercurial:space',
      'v3:v3-soft-signal',
      'v3:v3-glasswing',
    ] as const;
    for (const wk of sampleWorlds) {
      const s = createStarterCreatorScene();
      s.items = [createWorldItem(wk)];
      const compiled = compileGraph(compileCreatorToGraph(s));
      expect(compiled.issues, `world=${wk}`).toEqual([]);
      expect(compiled.bundle).toBeDefined();
    }

    const inkScene = createStarterCreatorScene();
    inkScene.artMedium = 'signal-ink';
    inkScene.optics.postFx = 'kaleido';
    inkScene.optics.mirrorFloor = 'mirror';
    inkScene.furEnabled = true;
    expect(countActiveFx(inkScene)).toBeGreaterThanOrEqual(4);

    const inkCompiled = compileGraph(compileCreatorToGraph(inkScene));
    expect(inkCompiled.issues).toEqual([]);
    const native = apparitionParams(inkCompiled.bundle!, {}).forge as any;
    expect(native.optics?.medium?.kind).toBe('signal-ink');

    const cleaned = clearAllFx(inkScene);
    expect(countActiveFx(cleaned)).toBe(0);
    expect(cleaned.optics.postFx).toBe('none');
    expect(cleaned.artMedium).toBe('none');
    expect(cleaned.furEnabled).toBe(false);
  });

  it('preserves ALL FX (Post FX, Art Medium, Fur, Caustics, Halation) in Underwater Ocean & Space Worlds AND composites 3D items over Ink Worlds', () => {
    // 1. Ocean World + 3D objects + ALL FX must NOT drop post, medium, fur, or optics!
    const ocean = createStarterCreatorScene();
    ocean.world = { ...defaultWorldConfig('mercurial:ocean'), medusae: 32, plants: 18, hue: 120 };
    ocean.artMedium = 'signal-ink';
    ocean.furEnabled = true;
    ocean.optics.postFx = 'kaleido';
    ocean.optics.caustics = 'full';
    ocean.optics.halation = 0.55;
    const oceanCompiled = compileGraph(compileCreatorToGraph(ocean));
    expect(oceanCompiled.issues).toEqual([]);
    const oceanNative = apparitionParams(oceanCompiled.bundle!, {}).forge as any;
    expect(oceanNative.post?.passes?.length).toBeGreaterThan(0);
    expect(oceanNative.optics?.medium?.kind).toBe('signal-ink');
    expect(oceanNative.fur?.enabled).toBe(true);
    expect(oceanNative.optics?.caustics).toBe('full');
    expect(oceanNative.optics?.halation).toBeCloseTo(0.55, 2);

    // 2. Ink World Backdrop + 3D objects + FX must emit BOTH inkPlate AND 3D producers + FX!
    const inkWith3d = createStarterCreatorScene();
    inkWith3d.world = { ...defaultWorldConfig('ink:forge-signal-pass'), weather: 0.65, zoom: 1.25, soloWorld: false };
    inkWith3d.artMedium = 'oil';
    inkWith3d.optics.postFx = 'feedback';
    const ink3dCompiled = compileGraph(compileCreatorToGraph(inkWith3d));
    expect(ink3dCompiled.issues).toEqual([]);
    const ink3dNative = apparitionParams(ink3dCompiled.bundle!, {}).forge as any;
    expect(ink3dNative.inkPlate).toBeDefined();
    expect(ink3dNative.producers?.length).toBeGreaterThan(0);
    expect(ink3dNative.post?.passes?.length).toBeGreaterThan(0);
    expect(ink3dNative.optics?.medium?.kind).toBe('oil');

    // 3. Ink World with soloWorld: true renders pure standalone Ink World + 2D Post FX
    const soloInk = createStarterCreatorScene();
    soloInk.world = { ...defaultWorldConfig('ink:forge-signal-pass'), soloWorld: true };
    soloInk.optics.postFx = 'prism-warp';
    const soloCompiled = compileGraph(compileCreatorToGraph(soloInk));
    expect(soloCompiled.issues).toEqual([]);
    const soloNative = apparitionParams(soloCompiled.bundle!, {}).forge as any;
    expect(soloNative.inkPlate).toBeDefined();
    expect(soloNative.producers ?? []).toEqual([]);
    expect(soloNative.post?.passes?.length).toBeGreaterThan(0);
  });

  it('compiles all 20 Hand-Drawn & Apparition 3D FX + Next-Gen GI + moves Lens/Form/SDF/HairBall/Cloth cleanly', () => {
    expect(CREATOR_ART_MEDIUMS.length).toBe(21);
    for (const m of CREATOR_ART_MEDIUMS.filter((x) => x.value !== 'none')) {
      const s = createStarterCreatorScene();
      s.artMedium = m.value;
      const c = compileGraph(compileCreatorToGraph(s));
      expect(c.issues, `artMedium=${m.value}`).toEqual([]);
      const native = apparitionParams(c.bundle!, {}).forge as any;
      expect(native.optics?.medium?.kind).toBe(m.value);
    }

    // Next-Gen GI + 3D transforms across Lens, Form, SDF, Hair Ball, and draped Cloth
    const s = createStarterCreatorScene();
    s.items = [
      createLensItem('pill', { position: [1.4, 0.35, -0.6] }),
      createFormItem('mirrorOrbs', { position: [-1.1, 0.2, 0.5] }),
      createSdfItem({ position: [0.8, 0.1, -0.4] }),
      createWorldItem('v3:v3-soft-signal', { position: [-0.5, 0.25, 0.3], furCoat: true }),
      createClothItem({ position: [0.2, 2.4, -0.5], width: 2.8, drop: 2.2, lay: 'hang', finish: 'velvet' }),
    ];
    s.optics.hrcGi = 0.85;
    s.optics.nrcGi = 0.65;
    s.optics.sssss = 0.45;
    s.optics.ssr = 0.7;
    const g = compileCreatorToGraph(s);
    const c = compileGraph(g);
    expect(c.issues).toEqual([]);
    const native = apparitionParams(c.bundle!, {}).forge as any;
    const lensProd = native.producers.find((p: any) => p.kind === 'matter');
    expect(lensProd.place.matrix[12]).toBeCloseTo(1.4, 2);
    expect(lensProd.place.matrix[13]).toBeCloseTo(0.35, 2);
    expect(lensProd.place.matrix[14]).toBeCloseTo(-0.6, 2);
    expect(native.optics?.hrc?.intensity).toBeCloseTo(0.85, 2);
    expect(native.optics?.nrc?.intensity).toBeCloseTo(0.65, 2);
    expect(native.optics?.sssss).toBeCloseTo(0.45, 2);
    const clothProd = native.producers.find((p: any) => p.kind === 'cloth');
    expect(clothProd.position).toEqual([0.2, 2.4, -0.5]);
    expect(clothProd.size).toEqual([2.8, 2.2]);
  });

  it('enforces Perfect Loop Video Gen Mode and keeps Random Mode 100% loop-safe', () => {
    const dirty = createStarterCreatorScene();
    dirty.items = [
      createLensItem('biconvex'),
      createGooItem(),
      createClothItem(),
      createLiquidItem(),
      createParticlesItem({ engine: 'field', forceMode: 'flock' }),
    ];
    dirty.optics.postFx = 'feedback';
    dirty.artMedium = 'chrono-smear';
    dirty.camera.drift = 0.4;

    const { scene: looped, adjusted } = enforcePerfectLoopScene(dirty, 12);
    expect(adjusted.length).toBeGreaterThanOrEqual(5);
    expect(looped.perfectLoop).toBe(true);
    expect(looped.loopDuration).toBe(12);
    expect(looped.optics.postFx).toBe('none');
    expect(looped.artMedium).toBe('none');
    expect(looped.camera.drift).toBe(0);
    expect(looped.camera.dollyPeriod).toBe(12);
    expect(looped.items.filter((i) => i.enabled).every(isCreatorItemLoopSafe)).toBe(true);

    for (const style of CREATOR_RANDOM_STYLES) {
      const rolled = randomizeCreatorScene(looped, { style: style.id, intensity: 'wild', seed: 9001 + style.id.length });
      expect(rolled.items.filter((i) => i.enabled).every(isCreatorItemLoopSafe), `style=${style.id}`).toBe(true);
      expect(rolled.optics.postFx).not.toBe('feedback');
      expect(rolled.artMedium).not.toBe('chrono-smear');
      expect(rolled.camera.drift).toBe(0);
      const c = compileGraph(compileCreatorToGraph(rolled));
      expect(c.issues, `loop-style=${style.id}`).toEqual([]);
    }
  });

  it('compiles Eternal Bloom (forge-eternal-bloom) across all 7 looks, 6 species, 7 textures, Stage Mode, and 3D Creator', () => {
    expect(eternalBloomDef.exactLoop).toBe(true);
    expect(eternalBloomDef.looks?.length).toBe(7);

    for (const look of eternalBloomDef.looks!) {
      const out = eternalBloomParams(look.params).forge;
      const app = out.producers.find((p: any) => p.kind === 'apparition');
      expect(app, `look=${look.id}`).toBeDefined();
      expect(app.meshes.length).toBe(4);
      if (look.params.texture === 'hair') {
        expect(out.fur?.mode).toBe('strands');
        expect(out.fur?.plume).toBe(true);
      }
      if (look.params.texture === 'ink') {
        expect(out.optics?.medium?.kind).toBe('signal-ink');
      }
    }

    for (const sp of ETERNAL_BLOOM_SPECIES_OPTIONS) {
      for (const tex of ETERNAL_BLOOM_TEXTURE_OPTIONS) {
        const out = eternalBloomParams({ species: sp.value, texture: tex.value, mutation: 0.9 }).forge;
        expect(out.producers.some((p: any) => p.kind === 'apparition')).toBe(true);
      }
    }

    // Works on Stage Mode
    const stageOut = stageParams({
      systems: [
        { id: 'eb1', system: 'forge-eternal-bloom', params: { species: 'evolving', texture: 'velvet' }, place: { position: [0, 0, 0], turn: 0, scale: 1 } },
      ],
    }).forge;
    expect(stageOut.producers.some((p: any) => p.kind === 'apparition')).toBe(true);

    // Works in 3D Specter Creator as a Hero Generator & Starter Preset
    const preset = CREATOR_STARTER_PRESETS.find((p) => p.id === 'eternal-bloom-fractal')!;
    expect(preset).toBeDefined();
    const compiled = compileGraph(compileCreatorToGraph(preset.make()));
    expect(compiled.issues).toEqual([]);
    expect(compiled.bundle?.manifest.meshes.length).toBe(4);
    expect(compiled.bundle?.manifest.loop).toBe('exact');
  });

  it('keeps Hair Ball as primary scalp mesh 0 with active GPU Strand Hair when Mirror Floor, Particles, Forms, SDF, or Lenses are added', () => {
    const base = CREATOR_STARTER_PRESETS.find((p) => p.id === 'soft-signal-hair')!.make();
    base.items.push(
      createSurfaceItem('plane'),
      createParticlesItem({ engine: 'field' }),
      createFormItem('ribbonArray'),
      createSdfItem(),
      createLensItem('biconvex'),
    );
    const compiled = compileGraph(compileCreatorToGraph(base));
    expect(compiled.issues).toEqual([]);
    const native = apparitionParams(compiled.bundle!, {}).forge as any;
    expect(native.fur?.enabled).toBe(true);
    expect(native.fur?.mode).toBe('strands');
    expect(native.fur?.plume).toBe(true);
    const app = native.producers.find((p: any) => p.kind === 'apparition');
    expect(app).toBeDefined();
    // Hair Ball scalp (128x32 spherical panel = 8192 triangles) stays at mesh index 0 even when Ribbon Array & SDF were added!
    expect(app.meshes[0].strips).toBe(1);
    expect(app.meshes[0].steps).toBe(128);
    expect(app.meshes[0].lanes).toBe(33);
    expect(native.producers.some((p: any) => p.kind === 'primitive')).toBe(true);
    expect(native.producers.some((p: any) => p.kind === 'particleField')).toBe(true);
  });

  it('compiles Lumen Flora (forge-lumen-flora) across all 8 looks, 5 species, 7 textures, 5 camera modes, and Stage Mode', () => {
    expect(lumenFloraDef.exactLoop).toBe(true);
    expect(lumenFloraDef.looks?.length).toBe(8);

    for (const look of lumenFloraDef.looks!) {
      const out = lumenFloraParams(look.params).forge;
      const app = out.producers.find((p: any) => p.kind === 'apparition');
      expect(app, `look=${look.id}`).toBeDefined();
      expect(app.meshes.length).toBe(6);
      if (look.params.texture === 'hair') {
        expect(out.fur?.mode).toBe('strands');
      }
      if (look.params.texture === 'ink') {
        expect(out.optics?.medium?.kind).toBe('signal-ink');
      }
    }

    for (const sp of LUMEN_FLORA_SPECIES_OPTIONS) {
      for (const tex of LUMEN_FLORA_TEXTURE_OPTIONS) {
        const out = lumenFloraParams({ species: sp.value, texture: tex.value, mutation: 0.7 }).forge;
        expect(out.producers.some((p: any) => p.kind === 'apparition')).toBe(true);
      }
    }

    for (const cm of LUMEN_FLORA_CAMERA_MODES) {
      const out = lumenFloraParams({ cameraMode: cm.value, elevation: 15, cameraRoll: 12, autoOrbit: 0.4, sway: 0.3 }).forge;
      expect(out.camera.roll).toBe(12);
      expect(out.camera.motion?.orbit).toBeGreaterThan(0);
    }

    const stageOut = stageParams({
      systems: [
        { id: 'lf1', system: 'forge-lumen-flora', params: { species: 'cyan-crown', texture: 'uv-gelatin' }, place: { position: [0, 0, 0], turn: 0, scale: 1 } },
      ],
    }).forge;
    expect(stageOut.producers.some((p: any) => p.kind === 'apparition')).toBe(true);
  });

  it('produces exactLoop: true (manifest.loop === exact) for every 3D Creator Specter built or rolled in Perfect Loop mode', () => {
    // 1. Kitchen-sink Loop Mode scene (Lens + Procedural Forms + SDF + Particle Field + Mirror Floor + 3D Text + Kaleido)
    const kitchen = createStarterCreatorScene();
    kitchen.items.push(
      createFormItem('gimbalRings'),
      createFormItem('torusKnot'),
      createFormItem('attractor'),
      createSdfItem(),
      createParticlesItem({ engine: 'field', forceMode: 'gravity' }),
      createParticlesItem({ engine: 'swarm' }),
      createSurfaceItem('plane'),
      createMediaItem('text'),
      createGooItem(),
      createWorldItem('ink:forge-signal-pass'),
    );
    kitchen.optics.postFx = 'kaleido';
    const { scene: enforced } = enforcePerfectLoopScene(kitchen, 8);
    const compiled = compileGraph(compileCreatorToGraph(enforced));
    expect(compiled.issues).toEqual([]);
    expect(compiled.bundle?.manifest.loop).toBe('exact');
    expect(bundleDef(compiled.bundle!).exactLoop).toBe(true);

    // 2. Every Random Style rolled in Perfect Loop mode must compile to exactLoop: true
    for (let i = 0; i < CREATOR_RANDOM_STYLES.length; i++) {
      const style = CREATOR_RANDOM_STYLES[i];
      const rolled = randomizeCreatorScene(
        { ...createStarterCreatorScene(), perfectLoop: true, loopDuration: 8 },
        { style: style.id, intensity: 'balanced', seed: 1000 + i * 73 },
      );
      const { scene: safeRolled } = enforcePerfectLoopScene(rolled, 8);
      const c = compileGraph(compileCreatorToGraph(safeRolled));
      expect(c.issues, `style=${style.id}`).toEqual([]);
      expect(c.bundle?.manifest.loop, `style=${style.id}`).toBe('exact');
      expect(bundleDef(c.bundle!).exactLoop, `style=${style.id}`).toBe(true);
    }
  });

  it('compiles all 3 Frontier 3D GPU generators across all 15 presets as exactLoop: true', () => {
    for (const [formType, presets] of Object.entries(FRONTIER_FORM_PRESETS)) {
      for (const p of presets) {
        const scene = createStarterCreatorScene();
        scene.perfectLoop = true;
        scene.items = [
          createFormItem(formType as any, {
            preset: p.value,
            label: p.label,
          }),
        ];
        const compiled = compileGraph(compileCreatorToGraph(scene));
        expect(compiled.issues, `${formType}:${p.value}`).toEqual([]);
        expect(compiled.bundle?.manifest.loop, `${formType}:${p.value}`).toBe('exact');
        const native = apparitionParams(compiled.bundle!, {}).forge as any;
        expect(native.producers.some((pr: any) => pr.kind === 'apparition'), `${formType}:${p.value}`).toBe(true);
      }
    }
  });

  it('Visual Director Randomizer v2 unlocks diverse directors, cameras, Art Mediums, Sky, and Fur at balanced intensity', () => {
    let sawArtMedium = false;
    let sawPhysicalSky = false;
    let sawFur = false;
    let sawFrontier = false;
    const lenses = new Set<number>();
    const base = createStarterCreatorScene();
    for (let seed = 1; seed <= 40; seed++) {
      const rolled = randomizeCreatorScene(base, { style: 'wild', intensity: 'balanced', seed: seed * 137 });
      if (rolled.artMedium !== 'none') sawArtMedium = true;
      if (rolled.environment.mode === 'physical-sky') sawPhysicalSky = true;
      if (rolled.furEnabled) sawFur = true;
      if (rolled.items.some((it) => it.kind === 'form' && (it.formType === 'fractal3d' || it.formType === 'terrainOcean' || it.formType === 'organicGrowth'))) {
        sawFrontier = true;
      }
      lenses.add(rolled.camera.lens);
      const compiled = compileGraph(compileCreatorToGraph(rolled));
      expect(compiled.issues, `seed=${seed}`).toEqual([]);
    }
    expect(sawArtMedium).toBe(true);
    expect(sawPhysicalSky).toBe(true);
    expect(sawFur).toBe(true);
    expect(sawFrontier).toBe(true);
    expect(lenses.size).toBeGreaterThanOrEqual(8);
  });

  it('verifies Phase 1 fixes: studio world loop safety, mirrorRoom, multi-part v3/lumenFlora, zeroable lumenFlora optics, and Stage 8-object duplicate cap', () => {
    // 1. enforcePerfectLoopScene keeps 'studio' and resets non-loop worlds back to 'studio' (never 'none')
    const s = createStarterCreatorScene();
    s.world = defaultWorldConfig('studio');
    const { scene: enforcedStudio, adjusted: adjStudio } = enforcePerfectLoopScene(s, 8);
    expect(enforcedStudio.world?.mode).toBe('studio');
    expect(adjStudio.some((m) => m.includes('Background World'))).toBe(false);
    const { scene: enforcedInk } = enforcePerfectLoopScene({ ...s, world: defaultWorldConfig('ink:forge-signal-pass') }, 8);
    expect(enforcedInk.world?.mode).toBe('studio');

    // 2. mirrorFloor emits mirrorRoom: true
    s.optics.mirrorFloor = 'mirror';
    const compiledMirror = compileGraph(compileCreatorToGraph(s));
    expect(compiledMirror.issues).toEqual([]);
    const mirrorOpt = compiledMirror.bundle?.manifest.stage.optics;
    expect(mirrorOpt?.mirrorRoom).toBe(true);
    expect(mirrorOpt?.mirrorFloor).toBe('mirror');

    // 3. Multi-part v3:v3-sun-eater & v3:lumenFlora emit multiple meshes cleanly
    const multi = createStarterCreatorScene();
    multi.items = [createWorldItem('v3:v3-sun-eater')];
    const cSun = compileGraph(compileCreatorToGraph(multi));
    expect(cSun.issues).toEqual([]);
    expect(cSun.bundle?.manifest.meshes.length).toBeGreaterThan(1);

    const lf = createStarterCreatorScene();
    lf.items = [createWorldItem('v3:lumenFlora')];
    const cLf = compileGraph(compileCreatorToGraph(lf));
    expect(cLf.issues).toEqual([]);
    expect(cLf.bundle?.manifest.meshes.length).toBeGreaterThanOrEqual(4);

    // 4. Lumen Flora allows explicit 0 for autoOrbit, halation, starburst, denoise
    const zeroLf = lumenFloraParams({ autoOrbit: 0, sway: 0, halation: 0, starburst: 0, denoise: 0 }).forge;
    expect(zeroLf.camera.motion).toBeUndefined();
    expect(zeroLf.optics.halation).toBe(0);
    expect(zeroLf.optics.starburst).toBe(0);
    expect(zeroLf.optics.denoise).toBe(0);

    // 5. Stage duplicateInstance supports up to STAGE_MAX_OBJECTS (8)
    let list = Array.from({ length: 5 }, (_, i) => ({
      id: `obj-${i}`,
      system: 'forge-lens',
      place: { position: [i, 0, 0] as [number, number, number], turn: 0, scale: 1 },
    }));
    const dup6 = duplicateInstance(list, 'obj-0');
    expect(dup6?.length).toBe(6);
  });

  const metalBin = resolve(process.cwd(), 'native-renderer/target/release/ghost-render-core');
  it.skipIf(!existsSync(metalBin))('validates all 15 Frontier WGSL presets and 5 Visual Director scenes on native Metal', () => {
    const cmds: any[] = [];
    const labels: string[] = [];
    let rpcId = 1;
    for (const [formType, presets] of Object.entries(FRONTIER_FORM_PRESETS)) {
      for (const p of presets) {
        const s = createStarterCreatorScene();
        s.perfectLoop = true;
        s.items = [createFormItem(formType as any, { preset: p.value, label: p.label })];
        const c = compileGraph(compileCreatorToGraph(s));
        expect(c.issues, `${formType}:${p.value}`).toEqual([]);
        cmds.push({ id: rpcId++, method: 'apparition_validate', params: { test: true, ...bundleProducer(c.bundle!) } });
        labels.push(`${formType}:${p.value}`);
      }
    }
    for (const style of ['fractal', 'landscape', 'botanical', 'illustrative', 'architecture'] as const) {
      const s = randomizeCreatorScene({ ...createStarterCreatorScene(), perfectLoop: true }, { style, intensity: 'balanced', seed: 4242 });
      const c = compileGraph(compileCreatorToGraph(s));
      expect(c.issues, `director:${style}`).toEqual([]);
      const prod = bundleProducer(c.bundle!) as any;
      if (prod.kind === 'apparition') {
        cmds.push({ id: rpcId++, method: 'apparition_validate', params: { test: true, ...prod } });
        labels.push(`director:${style}`);
      }
    }
    for (const brush of LIGHT_PAINT_BRUSH_OPTIONS) {
      const s = createStarterCreatorScene();
      s.perfectLoop = true;
      s.items = [createLightPaintItem('spiral-halo', { animMode: 'pulse-chase', symmetry: 2, brushStyle: brush.value })];
      const c = compileGraph(compileCreatorToGraph(s));
      expect(c.issues, `lightPaint3d:${brush.value}`).toEqual([]);
      expect(c.bundle?.manifest.loop).toBe('exact');
      cmds.push({ id: rpcId++, method: 'apparition_validate', params: { test: true, ...bundleProducer(c.bundle!) } });
      labels.push(`lightPaint3d:${brush.value}`);
    }
    for (const animMode of ['static', 'draw-loop', 'pulse-chase', 'float-curl'] as const satisfies readonly LightPaintAnimMode[]) {
      const s = createStarterCreatorScene();
      s.perfectLoop = true;
      s.items = [createLightPaintItem('spiral-halo', { animMode, symmetry: 4, brushStyle: animMode === 'static' ? 'calligraphy' : 'neon-plasma' })];
      const c = compileGraph(compileCreatorToGraph(s));
      expect(c.issues, `lightPaint3d:${animMode}`).toEqual([]);
      expect(c.bundle?.manifest.loop).toBe('exact');
      cmds.push({ id: rpcId++, method: 'apparition_validate', params: { test: true, ...bundleProducer(c.bundle!) } });
      labels.push(`lightPaint3d:${animMode}`);
    }
    {
      const s = createStarterCreatorScene();
      s.blueprint = {
        enabled: true, mix: 0.94, blueprintWash: 0.15, palette: 1, trackMode: 0, targetCount: 4,
        threshold: 0.08, follow: 0.45, drift: 0.45, showAxes: true, originX: 0, originY: 0,
        showDimensions: true, showNotches: true, notchDensity: 16, connectorMode: 1, boxStyle: 0,
        showGrid: true, gridDensity: 10, showLabels: 1, lineWeight: 1.25, boxScale: 1, audioPulse: 0.35,
        measureAxes: 0, show3dCage: true,
      };
      const c = compileGraph(compileCreatorToGraph(s));
      expect(c.issues, 'blueprintHud').toEqual([]);
      expect(JSON.stringify(c.bundle ?? {}).includes('BP3_COUNT')).toBe(true);
      cmds.push({ id: rpcId++, method: 'apparition_validate', params: { test: true, ...bundleProducer(c.bundle!) } });
      labels.push('blueprintHud:2pass');
    }
    const res = spawnSync(metalBin, ['--stdio'], {
      input: cmds.map((c) => JSON.stringify(c)).join('\n') + '\n',
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    });
    const replies = res.stdout.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)).filter((r) => r.id != null);
    expect(replies.length).toBe(cmds.length);
    for (const r of replies) {
      const idx = Number(r.id) - 1;
      const body = r.result ?? r;
      expect(body.ok, `Metal WGSL failed for ${labels[idx]}: ${JSON.stringify(r)}`).toBe(true);
    }
  }, 30000);

  it('compiles all 8 Animated 3D Skydomes, Bioluminescent Hair Waves + Sea Anemone, and 3D Light Painting math cleanly', () => {
    // 1. All 8 Animated 360° Skydomes (loop-exact + Stage forwarding)
    const domeModes = CREATOR_SKYDOME_OPTIONS.filter((o) => o.value !== 'none');
    expect(domeModes).toHaveLength(8);
    for (const dm of domeModes) {
      const s = createStarterCreatorScene();
      s.perfectLoop = true;
      s.skydome = defaultSkydomeConfig(dm.value);
      const c = compileGraph(compileCreatorToGraph(s));
      expect(c.issues, `skydome:${dm.value}`).toEqual([]);
      expect(c.bundle?.manifest.loop).toBe('exact');
      const native = apparitionParams(c.bundle!, {}).forge as any;
      expect(native.skydome?.mode).toBe(dm.value);
    }
    const stageWithDome = stageParams({
      systems: [{ id: 'l1', system: 'forge-lens', params: {}, place: { position: [0, 0, 0], turn: 0, scale: 1 } }],
      stageEnv: { mode: 'ibl', preset: 'studio-softbox', skydome: { mode: 'aurora', intensity: 1.4, speed: 1.2 } },
    }).forge as any;
    expect(stageWithDome.skydome?.mode).toBe('aurora');
    expect(stageWithDome.skydome?.intensity).toBeCloseTo(1.4, 2);

    // 2. Sea Anemone + Bioluminescent Hair Waves (8192-tri scalp panel + exact Perfect Loop)
    const anemonePreset = CREATOR_STARTER_PRESETS.find((p) => p.id === 'bioluminescent-anemone')!;
    const aScene = anemonePreset.make();
    const aCompiled = compileGraph(compileCreatorToGraph(aScene));
    expect(aCompiled.issues).toEqual([]);
    expect(aCompiled.bundle?.manifest.loop).toBe('exact');
    expect(aCompiled.bundle?.manifest.meshes[0]).toMatchObject({ maxStrips: 1, steps: 128, lanes: 33 });
    const aNative = apparitionParams(aCompiled.bundle!, {}).forge as any;
    expect(aNative.fur?.mode).toBe('strands');
    expect(aNative.fur?.glowWave).toBeGreaterThan(1.5);
    expect(aNative.skydome?.mode).toBe('underwater-caustics');

    // 3. 3D Light Painting unprojection, projection round-trip, and arc-length resampling
    const basis = buildPaintCameraBasis({ orbit: 0, distance: 4.0, height: 0, targetX: 0, targetY: 1.0, targetZ: 0, lens: 50 }, 16 / 9);
    const p3 = unprojectToPaintPlane(0.5, 0.5, basis, 4.0);
    expect(p3[0]).toBeCloseTo(0, 2);
    expect(p3[1]).toBeCloseTo(1.0, 2);
    expect(p3[2]).toBeCloseTo(0, 2);
    const p2 = projectPoint3D(p3, basis, 1280, 720);
    expect(p2).not.toBeNull();
    expect(p2!.x).toBeCloseTo(640, 0);
    expect(p2!.y).toBeCloseTo(360, 0);
    const resampled = resampleStroke3D([[0, 0, 0], [1, 0, 0], [2, 0, 0]], 16);
    expect(resampled).toHaveLength(16);
    expect(resampled[15][0]).toBeCloseTo(2, 2);
    expect(makeLightPaintPreset('dna-ribbons').length).toBeGreaterThanOrEqual(3);
  });
});
