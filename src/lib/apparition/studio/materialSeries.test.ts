import { describe, expect, it, vi } from 'vitest';
import { compileGraph } from '../compiler';
import { packParams } from '../scene';
import { SignalRuntime } from '../signals';
import { loadDancerClip } from '../../dancer/library';
import { mediaPipeSource } from '../../mediapipe/mediaPipeSource';
import { autoControls } from './autoControls';
import { buildGraph, FEATURED_SPECTERS } from './templates';
import { materialSeries } from './materialSeries';
import { trackedPose } from './trackedPose';

const plates = materialSeries(buildGraph);
describe('material series', () => {
  it.each(plates)('$label ships with an editable, connected graph', template => {
    expect(FEATURED_SPECTERS).toContain(template.id);
    const result = compileGraph(autoControls(template.make()));
    expect(result.issues).toEqual([]);
    const manifest = result.bundle!.manifest;
    expect(manifest.meshes.length).toBeGreaterThan(0);
    expect(manifest.controls.length).toBeGreaterThanOrEqual(6);
    expect(result.files!.mesh).toContain('u.audio');
    if (['black-iris', 'vitreous'].includes(template.id)) expect(manifest.stage.goo).toBeDefined();
    if (template.id === 'phase-estate') expect(manifest.meshes.map(m => m.maxStrips)).toEqual([8000, 8000, 6000]);
  });

  it.each([
    ['phase-estate', 'hexagon'], ['tidal-score', 'hexagon'], ['split-equinox', 'triangle'],
    ['bias-loop', 'circle'], ['relay-vault', 'octagon'],
  ])('%s switches every material pass through one live menu', (id, shape) => {
    const graph = autoControls(plates.find(p => p.id === id)!.make());
    const { bundle, files } = compileGraph(graph);
    const manifest = bundle!.manifest;
    const slot = manifest.controls.findIndex(control => control.label === 'Geometry');
    const menu = manifest.controls[slot];
    expect(menu).toMatchObject({ kind: 'select', group: 'Shape', default: shape });
    const choices = ['hexagon', 'circle', 'cube', 'triangle', 'pentagon', 'octagon'];
    expect(menu.kind === 'select' && menu.options.map(o => o.value)).toEqual(choices);
    choices.forEach((choice, i) => {
      expect(packParams(manifest, { [menu.key]: choice })[slot]).toBe(i);
    });
    const profile = files!.mesh.split('fn prismProfile')[1].split('fn block')[0];
    expect(profile.split(`param(${slot}u)`)).toHaveLength(4);
    expect(manifest.meshes.map(m => m.maxStrips % 8)).toEqual([0, 0, 0]);
    expect(manifest.meshes[2].maxStrips % 48).toBe(0);
  });

  it('builds Coal Bloom as dark glass pods lit by an editable Glow Chase', () => {
    const graph = autoControls(plates.find(p => p.id === 'coal-bloom')!.make());
    const chase = graph.nodes.find(n => n.type === 'glowChase')!;
    expect(chase.values).toMatchObject({ per: 13, route: 'star' });
    expect(graph.wires.some(w => w.from.node === 'coal' && w.to.node === chase.id)).toBe(true);
    const { bundle, files } = compileGraph(graph);
    const labels = bundle!.manifest.controls.map(c => c.label);
    expect(labels).toEqual(expect.arrayContaining(['Core size', 'Phosphor', 'Cobalt', 'Ultraviolet', 'Steps per beat', 'Trail length', 'Branch chance', 'Wave strength']));
    expect(files!.mesh).toContain('s.flat = -3.-hot');
    expect(files!.mesh).toContain('if (lit > .3 && s.flat <= -3.) { s.flat = -2.; }');
    expect(bundle!.manifest.stage.goo).toBeUndefined();
  });

  it('stands Phase Estate as columns with no floor', () => {
    const graph = plates.find(p => p.id === 'phase-estate')!.make();
    expect(graph.nodes.some(n => n.type === 'stageSurface')).toBe(false);
    expect(graph.nodes.filter(n => n.type === 'phaseCells').every(n => n.values.layout === 'estate')).toBe(true);
    expect(compileGraph(autoControls(graph)).files!.mesh).toContain('let storey');
  });

  it('evaluates a real mocap clip and clears per-fiber memory on seek', async () => {
    await loadDancerClip('aist-waack');
    const graph = plates.find(p => p.id === 'verdant-echo')!.make();
    const slots = compileGraph(autoControls(graph)).bundle!.manifest.signals!;
    expect(slots).toHaveLength(216);
    const bus = new SignalRuntime();
    const tick = (t: number) => bus.evaluate(slots, { time: () => t, beats: () => 0, read: () => 0 });
    const start = tick(1).slice();
    expect(start[4]).toBeGreaterThan(0);
    expect(start.slice(0, 54)).toEqual(start.slice(162, 216));
    for (let i = 1; i < 25; i++) tick(1 + i / 60);
    const moving = tick(1.5);
    expect(moving.slice(0,54)).not.toEqual(moving.slice(162,216));
    expect(tick(1)).toEqual(start);
  });

  it('reads the running tracker in live mode and returns to the loop on loss', async () => {
    await loadDancerClip('aist-waack');
    const graph = plates.find(p => p.id === 'verdant-echo')!.make();
    graph.nodes.find(n => n.type === 'poseSilk')!.values.dancer = 'tracked-body';
    const slots = compileGraph(graph).bundle!.manifest.signals!;
    const pose = Array.from({ length: 33 }, (_, i) => ({ x: i / 33, y: i / 40, z: 0, visibility: 1 }));
    expect(trackedPose(pose, true)![1][0]).toBeCloseTo(-trackedPose(pose, false)![1][0]);
    const bus = new SignalRuntime();
    const run = (time: number) => bus.evaluate(slots, { time: () => time, beats: () => 0, read: () => 0 });
    const frame = mediaPipeSource.getLastFrame();
    try {
      vi.spyOn(mediaPipeSource, 'isRunning').mockReturnValue(true);
      vi.spyOn(mediaPipeSource, 'isMirrored').mockReturnValue(false);
      vi.spyOn(mediaPipeSource, 'getLastFrame').mockReturnValue({ ...frame, pose });
      const body = run(1.234).slice();
      expect(body[3]).toBeCloseTo(trackedPose(pose, false)![1][0]);
      pose[11].visibility = 0;
      expect(trackedPose(pose, true)).toBeNull();
      expect(run(1.334)[3]).not.toBeCloseTo(body[3], 4);
    } finally { vi.restoreAllMocks(); }
  });
});
