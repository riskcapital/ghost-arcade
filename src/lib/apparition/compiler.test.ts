// The graph compiler. Its WGSL for the templates and for graphs that use
// every node is kept as fixtures in native-renderer/src/ghost_forge/
// apparition/fixtures/, which the Rust tests compile with naga: the
// generated code must stay valid WGSL for the engine's prelude.
// Regenerate them with UPDATE_APPARITION_FIXTURES=1 npx vitest run src/lib/apparition.
import { particleKitchenSink } from './studio/particleTemplates';
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomize } from './studio/random';
import { compileGraph, lit } from './compiler';
import { readGraphReply, catalogText } from './copilot';
import { NODE_BY_TYPE, NODE_DEFS } from './studio/nodes';
import { GRAPH_TEMPLATES, buildGraph } from './studio/templates';
import { randomGraph } from './studio/creative';

const FIXTURES = join(__dirname, '..', '..', '..', 'native-renderer', 'src', 'ghost_forge', 'apparition', 'fixtures');

const STRAND_EMITTERS = ['ribbonArray', 'catenary', 'petals', 'helix', 'mirrorOrbs'];
const BLOCK_EMITTERS = ['blockGrid', 'blockRing'];

/** Every deformer and signal on one strand chain and one block chain. */
function everything(strand: string, block: string, n: number) {
  return buildGraph(`kitchen-sink-${n}`, `Kitchen Sink ${n}`, [
    ['e1', strand], ['e2', block],
    ['glass', 'glassCore'], ['ball', 'sdfShape', { shape: n % 2 ? 'torus' : 'pillars' }], ['box', 'sdfShape', { shape: n % 2 ? 'box' : 'gyroid' }], ['both', 'sdfCombine', { mode: ['union', 'subtract', 'intersect'][n % 3] }],
    ['anchor', 'anchor'], ['curl', 'curl'], ['wave', 'standingWave'], ['radial', 'radialWave'], ['twist', 'twist'], ['bend', 'bend'], ['clone', 'radialClone'],
    ['shatter', 'shatter'], ['lock', 'perimeterLock'], ['droop', 'gravity'], ['move', 'transform'], ['repel', 'fieldRepel'], ['taper', 'taper'], ['burst', 'kickBurst'],
    ['custom', 'customWgsl'], ['pulse', 'glowPulse'], ['tint', 'emissionTint'],
    ['banchor', 'anchor'], ['bcurl', 'curl'], ['bwave', 'standingWave'], ['bradial', 'radialWave'], ['btwist', 'twist'], ['bbend', 'bend'], ['bclone', 'radialClone'],
    ['bshatter', 'shatter'], ['block', 'perimeterLock'], ['bdroop', 'gravity'], ['bmove', 'transform'], ['brepel', 'fieldRepel'], ['btaper', 'taper'], ['bburst', 'kickBurst'],
    ['bcustom', 'customWgsl', { code: 'b.rotation.y += a * u.phase * 0.1 + k * 0.0;' }], ['bpulse', 'glowPulse'], ['btint', 'emissionTint'],
    ['bands', 'audioBands'], ['drums', 'kickSnare'], ['mem', 'memory'], ['lfo', 'lfo', { shape: ['sine', 'triangle', 'saw', 'square'][n % 4] }], ['env', 'beatEnvelope'], ['touch', 'touch'],
    ['time', 'time'], ['coords', 'strandCoords'], ['math', 'math', { op: ['add', 'subtract', 'multiply', 'min', 'max', 'mix'][n % 6] }], ['remap', 'remap'],
    ['amount', 'expose', { name: 'Amount' }], ['knob', 'midiCc'], ['hue', 'colorControl'], ['glowCtl', 'expose', { name: 'Glow', min: 0, max: 10, default: 4 }],
    ['metal', 'pbrMetal'], ['stone', 'pbrMetal'], ['spot', 'spotlight'], ['rim', 'rimLight'], ['cam', 'camera'], ['haze', 'smoke'], ['out', 'output'],
  ], [
    ['e1', 'anchor.in'], ['both', 'anchor.field'], ['ball', 'both.a'], ['box', 'both.b'], ['anchor', 'curl.in'], ['curl', 'wave.in'], ['wave', 'radial.in'], ['radial', 'twist.in'],
    ['twist', 'bend.in'], ['bend', 'clone.in'], ['clone', 'shatter.in'], ['shatter', 'lock.in'], ['lock', 'droop.in'], ['droop', 'move.in'], ['move', 'repel.in'], ['both', 'repel.field'],
    ['repel', 'taper.in'], ['taper', 'burst.in'], ['burst', 'custom.in'], ['custom', 'pulse.in'], ['pulse', 'tint.in'], ['tint', 'out.meshA'],
    ['e2', 'banchor.in'], ['both', 'banchor.field'], ['banchor', 'bcurl.in'], ['bcurl', 'bwave.in'], ['bwave', 'bradial.in'], ['bradial', 'btwist.in'], ['btwist', 'bbend.in'],
    ['bbend', 'bclone.in'], ['bclone', 'bshatter.in'], ['bshatter', 'block.in'], ['block', 'bdroop.in'], ['bdroop', 'bmove.in'], ['bmove', 'brepel.in'], ['both', 'brepel.field'],
    ['brepel', 'btaper.in'], ['btaper', 'bburst.in'], ['bburst', 'bcustom.in'], ['bcustom', 'bpulse.in'], ['bpulse', 'btint.in'], ['btint', 'out.meshB'],
    ['bands.bass', 'curl.amount'], ['drums.snare', 'shatter.amount'], ['lfo', 'twist.amount'], ['env', 'pulse.gain'], ['touch.x', 'bend.amount'], ['time.phase', 'math.a'],
    ['math', 'remap.in'], ['remap', 'wave.amplitude'], ['coords.along', 'taper.tip'], ['mem.strain', 'burst.amount'], ['amount', 'radial.amplitude'], ['knob', 'move.turn'],
    ['hue', 'pulse.color'], ['hue', 'bpulse.color'], ['drums.kick', 'btint.amount'], ['coords.random', 'bcurl.amount'], ['bands.high', 'ball.size'], ['mem.released', 'custom.a'],
    ['metal', 'out.materialA'], ['stone', 'out.materialB'], ['glowCtl', 'metal.glow'], ['hue', 'stone.albedo'], ['glass', 'out.glass'], ['amount', 'mem.pressure'],
    ['spot', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera'], ['haze', 'out.smoke'],
  ]);
}

const kitchenSinks = STRAND_EMITTERS.map((s, i) => everything(s, BLOCK_EMITTERS[i % 2], i + 1));

/** The Specter vocabulary: each new form through pluck and counter-rotation, with finishes and a practical lamp. */
const SPECTER_FORMS = ['peelFoils', 'whorl', 'gimbalRings', 'archStrings', 'needles'];
const specterKits = SPECTER_FORMS.map((form, i) => buildGraph(`specter-kit-${i + 1}`, `Specter Kit ${i + 1}`, [
  ['a', form], ['pa', 'pluck'], ['ca', 'counterRotate'], ['slabs', 'faultSlabs', { silhouette: ['drum', 'obelisk', 'hourglass', 'diamond', 'drum'][i] }], ['pb', 'pluck'], ['cb', 'counterRotate'],
  ['skin', 'surface', { micro: ['none', 'brushed', 'hammered', 'frost', 'liquid'][i], iridescence: 0.4, anisotropy: 0.3 }], ['shell', 'surface', { metallic: 0.1, sss: 0.4 }],
  ['lamp', 'practicalLamp'], ['key', 'spotlight'], ['cam', 'camera'], ['drums', 'kickSnare'], ['air', 'fluidSmoke'], ['out', 'output'],
], [
  ['a', 'pa.in'], ['pa', 'ca.in'], ['ca', 'out.meshA'], ['slabs', 'pb.in'], ['pb', 'cb.in'], ['cb', 'out.meshB'], ['drums.snare', 'pb.strike'],
  ['skin', 'out.materialA'], ['shell', 'out.materialB'], ['lamp', 'out.lights'], ['key', 'out.lights'], ['cam', 'out.camera'], ['air', 'out.fluid'],
]));
// Extra Naga-verified multi-field & all-archetype fixtures (covers glass+warped-SDF multi-field,
// all 4 strange attractors, monolithArray, torusKnot, sdfScatter, fieldProbe, colorPalette, vortex, noiseDisplace).
const extraFixtures = [
  { ...randomGraph(0, 'wild'), id: 'wild-archetype-0' },
  { ...randomGraph(1, 'wild'), id: 'wild-archetype-1' },
  { ...randomGraph(2, 'wild'), id: 'wild-archetype-2' },
  { ...randomGraph(3, 'wild'), id: 'wild-archetype-3' },
  { ...randomGraph(4, 'wild'), id: 'wild-archetype-4' },
  { ...randomGraph(5, 'wild'), id: 'wild-archetype-5' },
  { ...randomGraph(6, 'wild'), id: 'wild-archetype-6' },
];

/** Every Sound & Motion block: into kernels (through sig()) and into the stage. */
const soundKit = buildGraph('sound-kit-1', 'Sound Kit 1', [
  ['a', 'ribbonArray'], ['w', 'standingWave'], ['t', 'twist'], ['g', 'glowPulse'], ['m', 'pbrMetal'], ['spot', 'spotlight'], ['cam', 'camera'],
  ['mm', 'musicMotion'], ['bs', 'beatStems'], ['lab', 'audioLabLive'], ['dn', 'dancerSignal'], ['li', 'liveInput'], ['st', 'stepSwitch'], ['out', 'output'], ['rr', 'reroute'],
], [
  ['a', 'rr.in'], ['rr', 'w.in'], ['w', 't.in'], ['t', 'g.in'], ['g', 'out.meshA'], ['m', 'out.materialA'], ['spot', 'out.lights'], ['cam', 'out.camera'],
  ['mm.swell', 'w.amplitude'], ['bs.kick', 'g.gain'], ['dn.spread', 't.amount'], ['lab.beat', 'm.glow'], ['bs.snare', 'st.trigger'],
  ['st', 'spot.intensity'], ['li', 'cam.orbit'],
]);

/** Picture effects (feedback, warp, custom 2D over the spectrum) and a custom SDF drawn as a lit surface with custom shading. */
const pictureKit = buildGraph('picture-kit-1', 'Picture Kit 1', [
  ['shape', 'customMagic', { mode: 'sdf' }], ['skin', 'customMagic', { mode: 'surface' }], ['surf', 'sdfSurface'],
  ['fb', 'feedback'], ['wp', 'warp', { mode: '1' }], ['rd', 'customMagic'], ['fft', 'spectrumPicture'], ['live', 'livePicture', { layer: 'Camera' }],
  ['bs', 'beatStems'], ['key', 'spotlight'], ['out', 'output'],
], [
  ['shape.field', 'surf.field'], ['surf', 'out.meshA'], ['skin.material', 'out.materialA'], ['key', 'out.lights'],
  ['rd', 'fb.in'], ['fb', 'wp.in'], ['wp', 'out.picture'], ['fft', 'rd.picture'],
  ['bs.kick', 'rd.d'], ['bs.bass', 'fb.zoom'], ['bs.vocal', 'shape.b'],
]);

/** Many forms: a dancer-scattered crystal swarm and helix combined, a custom boids simulation dressed in its own material, and feedback trails. */
const swarmKit = buildGraph('swarm-kit-1', 'Swarm Kit 1', [
  ['ring', 'blockRing', { count: 4000 }], ['sc', 'scatter', { layout: 'dancer' }], ['coil', 'helix'], ['both', 'combineForms'], ['tw', 'twist'],
  ['boids', 'customMagic', { mode: 'sim', count: 8000 }], ['glass', 'pbrMetal', { metallic: 0.1 }], ['dress', 'dressForm'],
  ['metal', 'pbrMetal'], ['fb', 'feedback'], ['bs', 'beatStems'], ['key', 'spotlight'], ['out', 'output'],
], [
  ['ring', 'sc.in'], ['sc', 'both.forms'], ['coil', 'both.forms'], ['both', 'tw.in'], ['tw', 'out.meshA'], ['metal', 'out.materialA'],
  ['boids.swarm', 'dress.in'], ['glass', 'dress.material'], ['dress', 'out.forms'], ['key', 'out.lights'],
  ['fb', 'out.picture'], ['bs.kick', 'boids.d'], ['bs.bass', 'sc.spread'],
]);

/** Cloth: a helix dressed in silk in the cloth model, and a velvet sheet dropped flat over a ball. */
const clothKit = buildGraph('cloth-kit-1', 'Cloth Kit 1', [
  ['coil', 'helix'], ['silk', 'clothMaterial', { fabric: 'silk' }],
  ['sheet', 'clothSheet', { finish: 'cloth-velvet', lay: 'flat', pin: 'none' }], ['key', 'spotlight'], ['out', 'output'],
], [['coil', 'out.meshA'], ['silk', 'out.materialA'], ['sheet', 'out.cloth'], ['key', 'out.lights']]);

/** Visual Engine v3: LTC area light, cinematography rig, exotic material, shell fur, 3D art medium, lens optics & physical sky. */
const visualV3Kits = [
  buildGraph('visual-v3-kit-1', 'Visual Engine v3 Kit 1', [
    ['pod', 'phasePod'],
    ['mat', 'materialLayer', { glitter: 0.9, diffraction: 0.7, growthMode: 'kintsugi', growthAmount: 0.5, pomScale: 0.04 }],
    ['area', 'areaLight', { kind: 'rect', kelvin: 3400, gel: 'bastard-amber', intensity: 16 }],
    ['rig', 'lightingRig', { preset: 'caravaggio-chiaroscuro' }],
    ['fur', 'hairFur', { enabled: true, layers: 16 }],
    ['med', 'artMedium', { mode: 'oil', amount: 0.85, painterlySplats: true }],
    ['lens', 'opticalLens', { halation: 0.5, starburst: 0.35, catsEye: 0.4, sssss: 0.3, hrcGi: 0.6, nrcGi: 0.4 }],
    ['out', 'output'],
  ], [
    ['pod', 'out.meshA'], ['mat', 'out.materialA'], ['area', 'out.lights'], ['rig', 'out.environment'],
    ['fur', 'out.fur'], ['med', 'out.artMedium'], ['lens', 'out.opticalLens'],
  ]),
  buildGraph('visual-v3-kit-2', 'Visual Engine v3 Physical Sky', [
    ['pod', 'phasePod'], ['sky', 'physicalSky', { sunElevationDeg: 8, turbidity: 3.2, eclipse: 0.5 }],
    ['pf', 'prismaticFold', { fieldMix: 0 }], ['out', 'output'],
  ], [['pod', 'out.meshA'], ['sky', 'out.environment'], ['pf', 'out.picture']]),
];

/** Media forms: a word scattered into pieces, a model shown as itself, a text that becomes a particle field. */
const mediaKit = buildGraph('media-kit-1', 'Media Kit 1', [
  ['word', 'mediaForm', { kind: 'text', text: 'ECHO' }], ['sc', 'scatter', { layout: 'ring', keep: 0.6 }], ['model', 'mediaForm', { kind: 'model', source: 'Statue' }],
  ['bs', 'beatStems'], ['metal', 'pbrMetal'], ['key', 'spotlight'], ['out', 'output'],
], [
  ['word.shape', 'sc.in'], ['sc', 'out.meshA'], ['metal', 'out.materialA'], ['model', 'out.media'], ['key', 'out.lights'], ['bs.bass', 'model.scale'],
]);

/** Glow Chase on blocks (the Phase Cells path), every route and wave source, so the core checks those kernels too. */
const chaseFixtures = (['spiral', 'lanes', 'star', 'scatter'] as const).map((route, i) => buildGraph(`glow-chase-${route}`, `Glow Chase ${route}`, [
  ['cells', 'phaseCells', { layout: ['estate', 'tide', 'equinox', 'vault'][i] }], ['chase', 'glowChase', { route, per: 8, source: ['centre', 'floor', 'chain', 'centre'][i] }],
  ['pods', 'phasePod', { layout: i % 2 ? 'stream' : 'cloud', shell: i === 3 ? 'lantern' : 'glass' }], ['podChase', 'glowChase', { route, per: 13 }],
  ['metal', 'pbrMetal'], ['glass', 'pbrMetal', { glow: 4 }], ['bs', 'beatStems'], ['out', 'output'],
], [['cells', 'chase.in'], ['chase', 'out.meshA'], ['metal', 'out.materialA'], ['pods', 'podChase.in'], ['podChase', 'out.meshB'], ['glass', 'out.materialB'], ['bs.kick', 'podChase.wave']]));

/** Wild mix draws: cross-family graphs, so their kernels and effect code are checked by the core's tests too. */
const wildMixFixtures = [3, 11, 19, 27, 35, 43, 51, 59].map((seed, i) => ({ ...randomize(null, { mode: 'surprise', set: 'mix', seed, intensity: 'wild' }).graph!, id: `wild-mix-${i}` }));

describe('the Apparition Studio compiler', () => {
  it('writes literals WGSL accepts', () => {
    expect([lit(1), lit(-2), lit(0.25), lit(1e-7), lit(NaN)]).toEqual(['1.0', '-2.0', '0.25', '0.0', '0.0']);
  });

  it('has the creative node set: about forty nodes in four families', () => {
    expect(NODE_DEFS.length).toBeGreaterThanOrEqual(40);
    for (const family of ['form', 'deform', 'look', 'signal']) expect(NODE_DEFS.some((d) => d.family === family)).toBe(true);
    expect(new Set(NODE_DEFS.map((d) => d.type)).size).toBe(NODE_DEFS.length);
  });

  it('compiles every template and graphs that use every node, fast', () => {
    // Existing projects can still contain both first-edition material forms.
    const legacy = buildGraph('material-legacy', 'Material Legacy', [
      ['cells', 'splitLattice'], ['stream', 'emberStream'], ['out', 'output'],
    ], [['cells', 'out.forms'], ['stream', 'out.forms']]);
    const graphs = [legacy, ...GRAPH_TEMPLATES.map((t) => t.make()), ...kitchenSinks, ...specterKits, ...extraFixtures, particleKitchenSink(), soundKit, pictureKit, swarmKit, mediaKit, clothKit, ...visualV3Kits, ...chaseFixtures, ...wildMixFixtures];
    const used = new Set(graphs.flatMap((g) => g.nodes.map((n) => n.type)));
    // A sub-block is a fold of other blocks (subBlocks.ts has its own tests).
    expect(NODE_DEFS.filter((d) => !used.has(d.type) && d.type !== 'subBlock').map((d) => d.type)).toEqual([]);
    mkdirSync(FIXTURES, { recursive: true });
    const update = !!process.env.UPDATE_APPARITION_FIXTURES;
    for (const graph of graphs) {
      const result = compileGraph(graph);
      expect(result.issues, graph.id).toEqual([]);
      expect(result.bundle?.manifest.id).toBe(graph.id);
      expect(result.ms).toBeLessThan(20);
      for (const [name, text] of [['manifest.json', result.files!.manifest], ['mesh.wgsl', result.files!.mesh], ['field.wgsl', result.files!.field ?? '']] as const) {
        const file = join(FIXTURES, `${graph.id}.${name}`);
        if (update || !existsSync(file)) writeFileSync(file, text);
        expect(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), `${graph.id}.${name} is stale: rerun with UPDATE_APPARITION_FIXTURES=1`).toBe(text);
      }
    }
  });

  it('turns wired signals into kernel expressions and controls into slots', () => {
    const result = compileGraph(kitchenSinks[0]);
    const mesh = result.files!.mesh;
    expect(mesh).toContain('u.audio.y');
    expect(mesh).toContain('paramColor(2u)');
    expect(mesh).toMatch(/fn weave\(strip: u32, t: f32\) -> Strand/);
    expect(mesh).toMatch(/fn block\(index: u32\) -> Block/);
    expect(result.files!.field).toContain('fn apparitionField(v: vec3f, core: vec4f) -> f32');
    const manifest = JSON.parse(result.files!.manifest);
    expect(manifest.controls.map((c: any) => c.key)).toEqual(['amount', 'knob', 'color', 'glow']);
    expect(manifest.meshes[0].material.glow).toBe('$glow');
    expect(manifest.meshes[1].material.albedo).toBe('$color');
    expect(manifest.motion.pressure).toBe('$amount');
    expect(manifest.glass.core).toBe('lattice');
    expect(manifest.stage.lights).toHaveLength(2);
  });

  it('explains what is wrong with a broken graph', () => {
    const msgs = (g: ReturnType<typeof buildGraph>) => compileGraph(g).issues.map((i) => i.message).join('\n');
    expect(msgs(buildGraph('x', 'X', [['a', 'ribbonArray']], []))).toContain('add an Apparition Output node');
    expect(msgs(buildGraph('x', 'X', [['out', 'output'], ['a', 'nope']], []))).toContain('unknown node type');
    expect(msgs(buildGraph('x', 'X', [['out', 'output'], ['a', 'ribbonArray'], ['m', 'pbrMetal']], [['m', 'out.meshA']]))).toContain('takes geo, not material');
    expect(msgs(buildGraph('x', 'X', [['out', 'output']], []))).toContain('wire a mesh into the output');
    const loop = buildGraph('x', 'X', [['out', 'output'], ['a', 'math'], ['b', 'math']], [['a', 'b.a'], ['b', 'a.a']]);
    expect(msgs(loop)).toContain('loop');
    const noField = buildGraph('x', 'X', [['out', 'output'], ['a', 'ribbonArray'], ['k', 'anchor']], [['a', 'k.in'], ['k', 'out.meshA']]);
    expect(msgs(noField)).toContain('needs a field');
    const live = buildGraph('x', 'X', [['out', 'output'], ['a', 'ribbonArray'], ['m', 'pbrMetal'], ['l', 'strandCoords']], [['a', 'out.meshA'], ['m', 'out.materialA'], ['l.along', 'm.roughness']]);
    expect(msgs(live)).toContain('not a signal that changes along the shape');
    // A live signal into a material setting is evaluated once a frame on the signal bus.
    const lfo = buildGraph('x', 'X', [['out', 'output'], ['a', 'ribbonArray'], ['m', 'pbrMetal'], ['l', 'lfo']], [['a', 'out.meshA'], ['m', 'out.materialA'], ['l', 'm.roughness']]);
    expect(msgs(lfo)).toBe('');
    const huge = buildGraph('x', 'X', [['out', 'output'], ['a', 'ribbonArray', { count: 2000, detail: '144', lanes: '12' }]], [['a', 'out.meshA']]);
    expect(msgs(huge)).toContain('one mesh can hold 2,400,000');
    const blocksOnly = buildGraph('x', 'X', [['out', 'output'], ['a', 'blockGrid'], ['d', 'anchor'], ['s', 'sdfShape']], [['a', 'd.in'], ['s', 'd.field'], ['d', 'out.meshA']]);
    expect(compileGraph(blocksOnly).issues).toEqual([]);
    const twoFields = buildGraph('x', 'X', [['out', 'output'], ['a', 'ribbonArray'], ['d', 'anchor'], ['r', 'fieldRepel'], ['s', 'sdfShape'], ['g', 'glassCore']],
      [['a', 'd.in'], ['s', 'd.field'], ['d', 'r.in'], ['g.field', 'r.field'], ['r', 'out.meshA']]);
    const twoRes = compileGraph(twoFields);
    expect(twoRes.issues).toEqual([]);
    expect(twoRes.files!.field).toContain('fn sdf_s');
    expect(twoRes.files!.field).toContain('fn sdf_g');
    expect(twoRes.files!.field).toContain('fn anchor_s');
    expect(twoRes.files!.field).toContain('fn normal_g');
  });
});

describe('the Apparition Studio copilot', () => {
  it('lists the catalog for the model', () => {
    const text = catalogText();
    expect(text).toContain('ribbonArray (Ribbon / Cable Array, form)');
    expect(text).toContain('meshA:geo');
  });

  it('reads a graph reply, laid out and ready to compile', () => {
    const reply = '```json\n' + JSON.stringify({
      label: 'Gold Rain', nodes: [{ id: 'c', type: 'catenary' }, { id: 'm', type: 'pbrMetal', values: { albedo: [255, 200, 80] } }, { id: 'o', type: 'output' }],
      wires: [['c', 'o.meshA'], ['m.out', 'o.materialA']],
    }) + '\n```';
    const graph = readGraphReply(reply, ['gold-rain'])!;
    expect(graph.id).toBe('gold-rain-2');
    expect(graph.nodes.find((n) => n.id === 'c')!.x).toBeLessThan(graph.nodes.find((n) => n.id === 'o')!.x);
    expect(compileGraph(graph).issues).toEqual([]);
    expect(readGraphReply('nothing')).toBeNull();
  });
});

it('publishes live ocean and fluid controls through the stage manifest', async () => {
  const { apparitionParams } = await import('./scene');
  const graph = GRAPH_TEMPLATES.find(t => t.id === 'pelagic')!.make();
  Object.assign(graph.nodes.find(n => n.type === 'pelagic')!.values, { space: 1, hue: 90, impact: 1.8, headVariety: 0.54, scaleVariety: 0, tendrilFlow: 1.5, plants: 16, plantGlow: 2.2 });
  Object.assign(graph.nodes.find(n => n.type === 'plankton')!.values, { nodes: 352, reach: 2 });
  // Pinned settings publish as layer controls under their own labels.
  const wanted = ['Body scale', 'School size', 'Density', 'Current speed', 'Splat curl'];
  for (const n of graph.nodes) for (const p of NODE_BY_TYPE.get(n.type)?.params ?? []) {
    if (wanted.includes(p.label)) n.layerControls = { ...n.layerControls, [p.key]: { mode: 'pin' } };
  }
  const { bundle } = compileGraph(JSON.parse(JSON.stringify(graph)));
  const controls = bundle!.manifest.controls;
  const values = Object.fromEntries([['Body scale', 1.7], ['School size', 23], ['Density', 0.39],
    ['Current speed', 0.66], ['Splat curl', 0.41]].map(([label, value]) =>
    [controls.find(c => c.label === label)!.key, value]));
  const { forge } = apparitionParams(bundle!, values);
  expect(forge.smoke).toMatchObject({ density: 0.39 });
  expect(forge.producers).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'mercurial', stageCamera: true, scale: 1.7, rays: 23, space: true, hue: 0.25, impact: 1.8, nodes: 352, reach: 2,
      headVariety: 0.54, scaleVariety: 0, tendrilFlow: 1.5, plants: 16, plantGlow: 2.2 }),
    expect.objectContaining({ kind: 'particles', flow: 0.66 }),
    expect.objectContaining({ kind: 'splat', curl: 0.41 }),
  ]));
});
