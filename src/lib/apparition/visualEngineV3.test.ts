import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

vi.hoisted(() => {
  const style = { setProperty: () => {} };
  const element = () => ({ style, setAttribute: () => {}, appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, dataset: {} });
  Object.assign(globalThis, {
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { documentElement: element(), body: element(), head: element(), createElement: element, addEventListener: () => {}, getElementById: () => null, querySelector: () => null },
  });
});
import {
  THEATRICAL_GELS,
  blackbodyEmission,
  gelLinearRgb,
  kelvinToLinearRgb,
  resolveFixtureColor,
} from '../forge/colorScience';
import { CINEMA_LIGHTING_RIGS, getLightingRig } from '../forge/lightingRigs';
import { apparitionFinish } from '../forge/apparitionLook';
import { matchReferenceStyle } from './styleMatch';
import { compileGraph } from './compiler';
import { apparitionParams } from './scene';
import { exactLoopGraph } from './studio/loopSafe';
import { NODE_BY_TYPE } from './studio/nodes';
import type { ApparitionGraph } from './studio/graph';
import { getSchema } from '../mcp/tools/schemaMcp';
import { GRAPH_TEMPLATES } from './studio/templates';
import { autoControls } from './studio/autoControls';
import { VISUAL_V3_IDS } from './studio/visualV3Showcases';

describe('Apparition Visual Engine v3', () => {
  it('computes physically ordered Kelvin / Blackbody colors and 18+ theatrical gels', () => {
    const candle = kelvinToLinearRgb(1900);
    const daylight = kelvinToLinearRgb(6500);
    const sky = kelvinToLinearRgb(12000);
    expect(candle[0]).toBeGreaterThan(candle[2]);
    expect(Math.abs(daylight[0] - daylight[1])).toBeLessThan(0.15);
    expect(sky[2]).toBeGreaterThan(sky[0]);

    const bb = blackbodyEmission(3200);
    expect(bb.every((c) => Number.isFinite(c) && c >= 0)).toBe(true);
    expect(THEATRICAL_GELS.length).toBeGreaterThanOrEqual(19);
    expect(gelLinearRgb('primary-red')[0]).toBeGreaterThan(0.9);

    const gelled = resolveFixtureColor({ kelvin: 5600, gel: 'primary-red' });
    expect(gelled[0]).toBeGreaterThan(gelled[2] * 3);
  });

  it('provides 6 curated DP cinematography lighting rigs', () => {
    const rigs = Object.values(CINEMA_LIGHTING_RIGS);
    expect(rigs).toHaveLength(6);
    for (const rig of rigs) {
      expect(getLightingRig(rig.id)?.id).toBe(rig.id);
      expect(rig.lights.length + rig.areaLights.length).toBeGreaterThanOrEqual(2);
    }
    const cat = getLightingRig('cathedral-clerestory');
    expect(cat?.environment.kind).toBe('physical-sky');
  });

  it('exposes all 9 exotic material finish presets in apparitionFinish', () => {
    const presets = [
      'crushed-diamond',
      'glitter-snow',
      'holographic-foil',
      'bismuth',
      'marschner-hair',
      'kintsugi-gold',
      'frosted-crystal',
      'verdigris-patina',
      'clay-thumbprint',
    ] as const;
    for (const finish of presets) {
      const result = apparitionFinish({ finish, finishAmount: 0.8 });
      expect(result, `finish preset ${finish}`).toBeDefined();
      expect(Object.keys(result ?? {}).length).toBeGreaterThan(0);
    }
    const kintsugi = apparitionFinish({ finish: 'kintsugi-gold', finishAmount: 0.9 });
    expect(kintsugi?.growthMode).toBe('kintsugi');
    const diamond = apparitionFinish({ finish: 'crushed-diamond', finishAmount: 0.9 });
    expect(Number(diamond?.glitter)).toBeGreaterThan(0);
  });

  it('analyzes reference images into deterministic style-match recipes', () => {
    const width = 32;
    const height = 32;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const bright = x > 22 && y < 12;
        data[i] = bright ? 255 : 28;
        data[i + 1] = bright ? 215 : 18;
        data[i + 2] = bright ? 95 : 14;
        data[i + 3] = 255;
      }
    }
    const match = matchReferenceStyle({ width, height, data });
    expect(match.keyKelvin).toBeLessThan(5000);
    expect(match.palette.shadow).toHaveLength(3);
    expect(match.palette.mid).toHaveLength(3);
    expect(match.palette.highlight).toHaveLength(3);
    expect(match.medium.kind).toBeTruthy();
    expect(match.scenePatch.optics).toBeDefined();
  });

  it('compiles a full Studio graph with all 7 Visual Engine v3 blocks and emits Forge scene JSON', () => {
    const graph: ApparitionGraph = {
      version: 1,
      id: 'visual-v3-showcase',
      label: 'Visual Engine v3 Showcase',
      nodes: [
        { id: 'form1', type: 'phasePod', x: 0, y: 0, values: { count: 24 } },
        {
          id: 'mat1', type: 'materialLayer', x: 0, y: 120, values: {
            albedo: [195, 205, 220], metallic: 0.75, roughness: 0.16,
            glitter: 0.85, glitterScale: 140, glitterSpread: 0.4,
            diffraction: 0.7, gratingSpacingNm: 980,
            growthMode: 'kintsugi', growthAmount: 0.55, growthScale: 5,
            pomScale: 0.04, sss: 0.35,
          },
        },
        {
          id: 'area1', type: 'areaLight', x: 200, y: 0, values: {
            kind: 'rect', x: -2.4, y: 2.3, z: 1.9, width: 1.6, height: 1.0,
            kelvin: 3400, gel: 'bastard-amber', intensity: 18, visible: 0.65,
          },
        },
        {
          id: 'rig1', type: 'lightingRig', x: 200, y: 120, values: {
            preset: 'caravaggio-chiaroscuro', intensityScale: 1.1, keyKelvinShift: -200,
          },
        },
        {
          id: 'fur1', type: 'hairFur', x: 200, y: 240, values: {
            enabled: true, layers: 16, length: 0.09, density: 120, curl: 0.3,
          },
        },
        {
          id: 'medium1', type: 'artMedium', x: 200, y: 360, values: {
            mode: 'oil', amount: 0.85, strokeSize: 1.4, impasto: 0.9,
            boilFps: 12, painterlySplats: true, splatCount: 24000, splatSize: 0.05,
          },
        },
        {
          id: 'lens1', type: 'opticalLens', x: 200, y: 480, values: {
            halation: 0.65, starburst: 0.45, catsEye: 0.5, sssss: 0.4, hrcGi: 0.75, nrcGi: 0.5,
          },
        },
        { id: 'out1', type: 'output', x: 520, y: 160, values: {} },
      ],
      wires: [
        { from: { node: 'form1', port: 'out' }, to: { node: 'out1', port: 'meshA' } },
        { from: { node: 'mat1', port: 'out' }, to: { node: 'out1', port: 'materialA' } },
        { from: { node: 'area1', port: 'out' }, to: { node: 'out1', port: 'lights' } },
        { from: { node: 'rig1', port: 'out' }, to: { node: 'out1', port: 'environment' } },
        { from: { node: 'fur1', port: 'out' }, to: { node: 'out1', port: 'fur' } },
        { from: { node: 'medium1', port: 'out' }, to: { node: 'out1', port: 'artMedium' } },
        { from: { node: 'lens1', port: 'out' }, to: { node: 'out1', port: 'opticalLens' } },
      ],
    };

    expect(exactLoopGraph(graph)).toBe(true);

    const compiled = compileGraph(graph);
    expect(compiled.issues).toEqual([]);
    expect(compiled.bundle).toBeDefined();

    const bundle = compiled.bundle!;
    expect(bundle.manifest.loop).toBe('exact');
    expect(bundle.manifest.stage.areaLights?.length).toBeGreaterThanOrEqual(2);
    expect(bundle.manifest.stage.lights?.length).toBeGreaterThanOrEqual(1);
    expect(bundle.manifest.stage.fur).toBeDefined();
    expect(bundle.manifest.stage.painterlySplats).toBeDefined();
    expect(bundle.manifest.stage.optics?.halation).toBe(0.65);
    expect(bundle.manifest.stage.optics?.starburst).toBe(0.45);
    expect(bundle.manifest.stage.optics?.catsEye).toBe(0.5);
    expect((bundle.manifest.stage.optics?.medium as Record<string, unknown>)?.kind).toBe('oil');

    const { forge } = apparitionParams(bundle);
    expect(Array.isArray(forge.areaLights)).toBe(true);
    expect((forge.areaLights as unknown[]).length).toBeGreaterThanOrEqual(2);
    expect(forge.fur).toBeDefined();
    expect(forge.painterlySplats).toBeDefined();
    const optics = forge.optics as Record<string, unknown>;
    expect(optics.halation).toBe(0.65);
    expect(optics.starburst).toBe(0.45);
    expect(optics.catsEye).toBe(0.5);
    expect(optics.sssss).toBe(0.4);
    expect(optics.hrc).toBeDefined();
    expect(optics.nrc).toBeDefined();
    expect((optics.medium as Record<string, unknown>)?.kind).toBe('oil');
  });

  it('compiles a Physical Atmospheric Sky graph cleanly', () => {
    const graph: ApparitionGraph = {
      version: 1,
      id: 'physical-sky-test',
      label: 'Physical Sky Test',
      nodes: [
        { id: 'form1', type: 'phasePod', x: 0, y: 0, values: { count: 16 } },
        {
          id: 'sky1', type: 'physicalSky', x: 180, y: 100, values: {
            sunElevationDeg: 6, sunAzimuthDeg: 110, turbidity: 3.8, eclipse: 0.7, cloudCover: 0.4,
          },
        },
        { id: 'out1', type: 'output', x: 400, y: 80, values: {} },
      ],
      wires: [
        { from: { node: 'form1', port: 'out' }, to: { node: 'out1', port: 'meshA' } },
        { from: { node: 'sky1', port: 'out' }, to: { node: 'out1', port: 'environment' } },
      ],
    };
    const compiled = compileGraph(graph);
    expect(compiled.issues).toEqual([]);
    const { forge } = apparitionParams(compiled.bundle!);
    const env = forge.environment as Record<string, unknown>;
    expect(env.kind).toBe('physical-sky');
    expect(env.sunElevationDeg).toBe(6);
    expect(env.eclipse).toBe(0.7);
  });

  it('publishes all 7 Visual Engine v3 blocks via MCP get_schema("apparition")', async () => {
    for (const type of ['areaLight', 'physicalSky', 'lightingRig', 'hairFur', 'materialLayer', 'artMedium', 'opticalLens']) {
      expect(NODE_BY_TYPE.has(type), `NODE_BY_TYPE.${type}`).toBe(true);
    }
    const res = await getSchema({ domain: 'apparition', family: 'look' });
    expect(res.isError).toBeFalsy();
    const data = JSON.parse(res.text ?? '{}') as { nodes: Array<{ type: string }> };
    const types = new Set(data.nodes.map((n) => n.type));
    for (const type of ['areaLight', 'physicalSky', 'lightingRig', 'hairFur', 'materialLayer', 'artMedium', 'opticalLens']) {
      expect(types.has(type), `MCP schema look.${type}`).toBe(true);
    }
  });

  it('resolves the Soft Signal groom on the layer without changing its mesh', () => {
    const tpl = GRAPH_TEMPLATES.find(t => t.id === 'soft-signal')!;
    const { bundle } = compileGraph(autoControls(tpl.make()));
    const raw = bundle!.manifest.stage.fur!;
    expect(raw.length).toBe('$hairLength');
    const tuned = apparitionParams(bundle!, {
      hairLength: 0.72, wind: 0.18, gustSpeed: 2.9, stiffness: 0.9, clumping: 0.12,
      strandWidth: 0.19, density: 112, gravity: 0.65, curl: 0.77, hairRoughness: 0.27,
    });
    expect(tuned.forge.fur).toMatchObject({
      mode: 'strands', plume: true, length: 0.72, wind: 0.18, windFreq: 2.9,
      stiffness: 0.9, clump: 0.12, thickness: 0.19, density: 112,
      gravity: 0.65, curl: 0.77, roughness: 0.27,
    });
    expect(apparitionParams(bundle!).forge.fur).toMatchObject({ length: 0.58, wind: 0.66 });
    expect(bundle!.manifest.meshes).toHaveLength(1);
    expect(raw.length).toBe('$hairLength');
  });

  it('compiles the v3 showcase instruments and restored Fault Jewel for the native renderer', () => {
    const dumpDir = process.env.DUMP_V3_AUDIT_SCENES;
    if (dumpDir) mkdirSync(dumpDir, { recursive: true });
    for (const id of [...VISUAL_V3_IDS, 'fault-jewel']) {
      const tpl = GRAPH_TEMPLATES.find((t) => t.id === id);
      expect(tpl, id).toBeDefined();
      const graph = autoControls(tpl!.make());
      const compiled = compileGraph(graph);
      expect(compiled.issues, id).toEqual([]);
      const bundle = compiled.bundle!;
      if (id === 'fault-jewel') {
        expect(bundle.manifest.stage.post).toBeUndefined();
      }
      const params = apparitionParams(bundle);
      if (id !== 'fault-jewel') {
        expect(bundle.manifest.loop).toBe('exact');
        expect(bundle.manifest.stage.areaLights?.length).toBeGreaterThan(0);
        expect(bundle.manifest.stage.post).toBeUndefined();
        const { optics, fur, painterlySplats } = bundle.manifest.stage;
        expect([optics?.medium, optics?.sssss, optics?.hrc, optics?.nrc, fur, painterlySplats].filter(Boolean)).toHaveLength(1);
        const { forge } = apparitionParams(bundle, { filmHalation: 0.77, areaLight: 3 });
        expect(forge.optics).toMatchObject({ halation: 0.77 });
        expect(forge.areaLights).toEqual(expect.arrayContaining([expect.objectContaining({ intensity: 3 })]));
        expect(bundle.manifest.controls.map(c => c.key)).toEqual(expect.arrayContaining(['audioResponse', 'speed', 'scale']));
      }
      if (dumpDir) {
        writeFileSync(join(dumpDir, `${id}.json`), JSON.stringify(params));
      }
    }
  });
});
