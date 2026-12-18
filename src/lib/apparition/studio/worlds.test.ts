import { autoControls } from './autoControls';
import { describe, expect, it } from 'vitest';
import { mercurialLooks, mercurialParams } from '../../forge/mercurial';
import { stageParams } from '../../forge/apparitionStage';
import { compileGraph } from '../compiler';
import { apparitionParams } from '../scene';
import { bundleProducer } from '../registry';
import { parseBundle } from '../schema';
import { connect, randomGraph, suggestions } from './creative';
import { buildGraph, nodeHeight, worldGraph } from './templates';
import type { ApparitionGraph } from './graph';

function compile(g: ApparitionGraph) {
  const result = compileGraph(JSON.parse(JSON.stringify(g)));
  expect(result.issues, g.label).toEqual([]);
  const saved = parseBundle(result.files!);
  expect(saved.issues).toEqual([]);
  return saved.bundle!;
}

describe('Mercurial Studio worlds', () => {
  for (const look of mercurialLooks) {
    it('round trips ' + look.label + ' through the graph and saved scene', () => {
      const g = worldGraph(look.id, look.label, look.params);
      const bundle = compile(g);
      const expected = mercurialParams(look.params).forge;
      expect(bundle.manifest.meshes).toEqual([]);
      expect(bundleProducer(bundle)).toEqual(expected.producers[0]);
      // The graph compiler writes linear color constants to four decimals.
      if (expected.smoke) expected.smoke.tint = expected.smoke.tint.map((v: number) => expect.closeTo(v, 4));
      expect(apparitionParams(bundle).forge).toEqual(expected);
    });
  }

  it('retires disconnected branches, including nested tendril controls and linked particles', () => {
    const g = worldGraph('reef', 'Reef', { garden: true, tendrilFlow: 1.87 });
    for (const [type, key] of [
      ['mercury', 'mirrors'], ['relics', 'crystals'], ['garden', 'plants'], ['response', 'audioDrive'],
      ['plankton', 'nodes'], ['school', 'rays'], ['creatures', 'medusae'],
    ]) {
      g.wires = g.wires.filter(w => w.from.node !== type);
      expect(bundleProducer(compile(g))[key]).toBe(0);
      expect(compileGraph(g).settings!.some(s => s.node === type)).toBe(false);
    }
    expect(compileGraph(g).settings!.some(s => s.node === 'tendrils')).toBe(false);
    expect((apparitionParams(compile(g)).forge.producers as any[]).map(p => p.kind)).toEqual(['mercurial', 'splat']);
  });

  it('builds from an empty output via suggestions and supports layer remapping', () => {
    let g = buildGraph('direct', 'Direct', [['out', 'output']], []);
    for (const type of ['world', 'mercury', 'creatures', 'tendrils']) {
      const selected = g.nodes.find(n => n.type === (type === 'tendrils' ? 'creatures' : 'world'));
      g = suggestions(g, selected ?? null, null).map(a => a.apply()).find(h => h.nodes.some(n => n.type === type))!;
      compile(g);
    }
    g.nodes.find(n => n.type === 'tendrils')!.layerControls = { filament: { mode: 'pin' } };
    const key = compileGraph(g).settings!.find(s => s.param === 'filament')!.control.key;
    expect(bundleProducer(compile(g), { [key]: 1.7 })).toMatchObject({ filament: 1.7, mirrors: 96, medusae: 28 });
    const world = g.nodes.find(n => n.type === 'world')!;
    g.nodes.push({ id: 'lfo', type: 'lfo', values: {}, x: 0, y: 0 });
    // A live signal (the signal bus) now drives a world setting, evaluated once a frame.
    expect(connect(g, { from: { node: 'lfo', port: 'out' }, to: { node: world.id, port: 'scale' } })).toBe(true);
    const live = compileGraph(g);
    expect(live.issues).toEqual([]);
    expect(live.bundle!.manifest.signals?.length).toBeGreaterThan(0);
    // A per-point signal still cannot.
    g.nodes.push({ id: 'coords', type: 'strandCoords', values: {}, x: 0, y: 0 });
    expect(connect(g, { from: { node: 'coords', port: 'along' }, to: { node: world.id, port: 'scale' } })).toBe(false);
  });

  it('shares the stage camera and respects an explicit cinema camera', () => {
    const g = worldGraph('camera', 'Camera', { lens: 27, cameraRoll: 40 });
    const scene = apparitionParams(compile(g));
    const stage = stageParams({ stage0System: 'draft', stage1System: '' }, null, { id: 'draft', scene });
    expect(stage.forge.producers[0]).toMatchObject({ kind: 'mercurial', stageCamera: true });
    expect(scene.forge.camera).toMatchObject({ focalLength: 27 });
    g.nodes.push({ id: 'rig', type: 'camera', values: { lens: 68 }, x: 0, y: 0 });
    expect(connect(g, { from: { node: 'rig', port: 'out' }, to: { node: 'out', port: 'camera' } })).toBe(true);
    const b = compile(g);
    expect(apparitionParams(b).forge.camera).toMatchObject({ focalLength: 68 });
    expect(bundleProducer(b).stageCamera).toBe(true);
  });

  it('replays diverse multi-paradigm wild worlds, plus ocean & space worlds with bounded layout', () => {
    const topologies = new Set<string>();
    const paradigms = new Set<string>();
    for (let i = 0; i < 64; ++i) {
      const g = randomGraph(i, 'wild');
      expect(g).toEqual(randomGraph(i, 'wild'));
      topologies.add(g.nodes.map(n => n.type).join('-'));
      const bundle = compile(autoControls(g));
      expect(bundle.manifest.controls.length).toBeGreaterThanOrEqual(6);
      expect(bundle.manifest.controls.length).toBeLessThanOrEqual(16);
      const producers = apparitionParams(bundle).forge.producers as any[];
      expect(producers.length).toBeGreaterThan(0);
      const kinds = new Set(producers.map(p => p.kind));
      if (kinds.has('mercurial')) paradigms.add('mercurial');
      else if (kinds.has('cloth')) paradigms.add('cloth');
      else if (kinds.has('matter') && g.nodes.some(n => n.type === 'matterSystem')) paradigms.add('matter');
      else if (kinds.has('matter') && g.nodes.some(n => n.type === 'glassCore')) paradigms.add('glass');
      else if (g.nodes.some(n => n.type === 'attractor')) paradigms.add('attractor');
      else if (g.nodes.some(n => n.type === 'monolithArray')) paradigms.add('monolith');
      else if (g.nodes.some(n => n.type === 'torusKnot')) paradigms.add('torusKnot');
      else paradigms.add('botanical');
      for (const node of g.nodes) {
        const below = g.nodes.filter(n => n.x === node.x && n.y > node.y);
        if (below.length) expect(node.y + nodeHeight(node)).toBeLessThan(Math.min(...below.map(n => n.y)));
      }
    }
    expect(paradigms.size).toBeGreaterThanOrEqual(7);
    expect(topologies.size).toBeGreaterThan(24);

    // Ocean and space modes stay Mercurial with live Surge macro.
    for (const mode of ['ocean', 'space'] as const) {
      const g = randomGraph(42, mode);
      const bundle = compile(g);
      const producers = apparitionParams(bundle, { surge: 1.83 }).forge.producers as any[];
      const m = producers.find(p => p.kind === 'mercurial');
      expect(m.space).toBe(mode === 'space');
      expect(m.turbulence).toBe(1.83);
      expect(m.impact).toBe(1.83);
      expect(m.nodes).toBeGreaterThan(0);
      expect(m.medusae + m.mirrors).toBeGreaterThan(0);
    }
  });
});
