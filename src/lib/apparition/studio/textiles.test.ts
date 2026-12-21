import { expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { apparitionParams, stageControls } from '../scene';
import { buildGraph, FEATURED_VERSIONS } from './templates';
import { textileSeries } from './textiles';
import { textileWorlds } from './textileWorlds';
import { autoControls } from './autoControls';

it('preserves the material coordinates through a deform chain beside an ordinary strand', () => {
  const g = buildGraph(
    'cloth-mix',
    'Cloth mix',
    [
      ['thread', 'helix'],
      ['cloth', 'cloth-pleat-fault'],
      ['bend', 'twist'],
      ['out', 'output'],
    ],
    [
      ['thread', 'out.meshA'],
      ['cloth', 'bend.in'],
      ['bend', 'out.meshB'],
    ],
  );
  const result = compileGraph(g);
  expect(result.issues).toEqual([]);
  const mesh = result.files!.mesh;
  expect(mesh).toContain('fn hasPanel(i: u32) -> bool { return i == 1u; }');
  expect(mesh).toContain('fn mesh0(strip: u32');
  expect(mesh.slice(mesh.indexOf('fn panel1'), mesh.indexOf('return Panel('))).toContain('(bend)');
  // Corduroy pile in the cloth model: velvet's sheen over Astra's wales.
  expect(result.bundle!.manifest.meshes[1].material).toMatchObject({
    finish: { cloth: 1, microPattern: 'corduroy' },
    glow: 0,
  });
});

it('publishes live dye, audio and independent weave controls on the featured robe', () => {
  const graph = textileSeries(buildGraph)
    .find((d) => d.id === 'empty-dojo')!
    .make();
  const { bundle, issues } = compileGraph(autoControls(graph));
  expect(issues).toEqual([]);
  const controls = stageControls(bundle!.manifest);
  expect(controls.filter((c) => c.key.startsWith('meshWeave'))).toHaveLength(3);
  const { producers } = apparitionParams(bundle!, {
    meshWeave0: 2,
    meshFinish2: 'denim',
    meshFinishAmount2: 0.72,
    accentDye: [0, 255, 0],
    audioResponse: 0,
  }).forge;
  const [producer] = producers as { meshes: { material: unknown }[]; params: unknown[] }[];
  expect(producer.meshes.map((m) => m.material)).toMatchObject([
    { microPattern: 'plain', microScale: 20, cloth: 0.42 },
    { microPattern: 'leather', microScale: 16 },
    { microPattern: 'denim', microScale: 16, microStrength: 0.72 },
  ]);
  expect(producer.meshes.map((m) => (m.material as { cloth?: number }).cloth)).toEqual([0.42, undefined, undefined]);
  const slot = (key: string) => bundle!.manifest.controls.findIndex((c) => c.key === key);
  expect(producer.params[slot('accentDye')]).toEqual([0, 1, 0]);
  expect(producer.params[slot('audioResponse')]).toEqual(0);
});

it.each(textileSeries(buildGraph))('$label keeps every cut on the same performance controls', (design) => {
  const graph = autoControls(design.make());
  const { bundle, issues } = compileGraph(graph);
  expect(issues).toEqual([]);
  expect(FEATURED_VERSIONS[design.id]).toBeGreaterThanOrEqual(3);
  const { meshes, controls } = bundle!.manifest;
  const panels = graph.nodes.filter((n) => n.type === 'cloth-' + design.id);
  expect(panels).toHaveLength(meshes.length);
  for (const input of ['cold', 'hot', 'trim', 'drive', 'wind', 'speed', 'detail', 'span']) {
    const destinations = graph.wires.filter((w) => w.from.node === input).map((w) => w.to.node);
    expect(new Set(destinations)).toEqual(new Set(panels.map((n) => n.id)));
  }
  expect(controls.map((c) => c.key)).toEqual(
    expect.arrayContaining(['speed', 'audioResponse', 'groundDye', 'secondDye', 'accentDye']),
  );
  const weave = stageControls(bundle!.manifest).filter((c) => c.key.startsWith('meshWeave'));
  expect(weave).toHaveLength(meshes.length);
  const world = textileWorlds.find((entry) => entry.id === design.id);
  for (const [i, mesh] of meshes.entries()) {
    // Backdrops and glowing embroidery should never block the key.
    expect(mesh.castsShadow).toBe(world?.cuts[i].shadow ?? true);
    if (mesh.material.finish !== 'leather') expect(mesh.material.finish).toMatchObject({ cloth: expect.any(Number) });
  }
});

it.each(textileWorlds)('$label exposes all three performance controls and retains its authored materials', (world) => {
  const template = textileSeries(buildGraph).find((t) => t.id === world.id)!;
  const graph = autoControls(template.make());
  const { bundle } = compileGraph(graph);
  const { controls, meshes } = bundle!.manifest;
  expect(meshes).toHaveLength(world.cuts.length);
  if (world.stage!.fly) expect(meshes.every((m) => (m.span ?? 0) >= 80)).toBe(true);
  world.stage!.macros.forEach((macro, i) => {
    const label = typeof macro === 'string' ? macro : macro.label;
    expect(controls.filter((c) => c.label === label)).toHaveLength(1);
    expect(graph.wires.filter((w) => w.from.node === 'performance' + i)).toHaveLength(world.cuts.length);
  });
  const [producer] = apparitionParams(bundle!).forge.producers as { meshes: { material: { glow: number } }[] }[];
  expect(producer.meshes.map((m) => m.material.glow)).toEqual(world.cuts.map((cut) => cut.glow ?? 0));
});

it('keeps the sash count in whole units from the performance slider through to the GPU', () => {
  const graph = textileSeries(buildGraph)
    .find((d) => d.id === 'shrine-of-air')!
    .make();
  const { bundle } = compileGraph(autoControls(graph));
  const slot = bundle!.manifest.controls.findIndex((c) => c.key === 'sashCount');
  expect(bundle!.manifest.controls[slot]).toMatchObject({ min: 0, max: 96, default: 18, step: 1 });
  for (const sashCount of [0, 18, 96]) {
    const [scene] = apparitionParams(bundle!, { sashCount }).forge.producers as { params: unknown[] }[];
    expect(scene.params[slot]).toBe(sashCount);
  }
});

it('switches the entire Leviathan between a central knot and a rising curtain with one checkbox', () => {
  const graph = autoControls(
    textileSeries(buildGraph)
      .find((d) => d.id === 'velvet-leviathan')!
      .make(),
  );
  const { bundle, issues } = compileGraph(graph);
  expect(issues).toEqual([]);
  const { controls } = bundle!.manifest;
  const slot = controls.findIndex((c) => c.key === 'riseFromBelow');
  expect(controls[slot]).toMatchObject({ kind: 'toggle', default: false });
  expect(controls.some((c) => c.key === 'eyeFire')).toBe(false);
  const panels = graph.nodes.filter((n) => n.type === 'cloth-velvet-leviathan');
  expect(panels.map((n) => n.values.cut)).not.toContain('Eyes');
  const wiring = graph.wires.filter((w) => w.from.node === 'performance2' && w.to.port === 'performance2');
  expect(wiring.map((w) => w.to.node).sort()).toEqual(panels.map((n) => n.id).sort());
  for (const riseFromBelow of [false, true]) {
    const [scene] = apparitionParams(bundle!, { riseFromBelow }).forge.producers as { params: unknown[] }[];
    expect(scene.params[slot]).toBe(Number(riseFromBelow));
  }
});
