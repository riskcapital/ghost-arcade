/**
 * Particle field nodes: a Particle Field hub fed by an emitter, forces,
 * render modes, finishes and quality. Each node writes part of the
 * field's description (`stage.field` in the manifest), which the render
 * core reads as a `particleField` producer, key for key with its
 * `FieldSpec`. Vectors may be partial: a null entry keeps what another
 * node or the default set.
 */
import { PARTICLE_FORMS, PARTICLE_WAVES } from '../../forge/particleForms';
import { DANCER_BARS_OPTIONS, DANCER_OPTIONS, DANCER_TEMPO_OPTIONS } from '../../dancer/dancerField';
import { BODY_OPTIONS } from '../../dancer/bodies';
import { DEFAULT_DANCER } from '../../dancer/catalog';
import type { EmitContext, NodeDef, ParamDef, PortDef } from './nodes';

type Part = Record<string, unknown>;
type Num = number | string;

const num = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({ key, label, kind: 'number', min, max, step, default: def });
const int = (key: string, label: string, min: number, max: number, def: number): ParamDef => ({ key, label, kind: 'int', min, max, step: 1, default: def });
const color = (key: string, label: string, def: [number, number, number]): ParamDef => ({ key, label, kind: 'color', default: def });
const select = (key: string, label: string, options: Array<[string, string]>, def?: string): ParamDef => ({ key, label, kind: 'select', default: def ?? options[0][0], options: options.map(([value, l]) => ({ value, label: l })) });
const text = (key: string, label: string, def: string): ParamDef => ({ key, label, kind: 'text', default: def });
const toggle = (key: string, label: string, def: boolean): ParamDef => ({ key, label, kind: 'toggle', default: def });

export const POINT_SETS: Array<[string, string]> = [
  ['ball', 'Ball'], ['shell', 'Sphere shell'], ['ring', 'Ring'], ['knot', 'Knot'], ['knotSkin', 'Knot lattice'],
  ['sheet', 'Folding sheet'], ['funnel', 'Funnel'], ['cloud', 'Billowing cloud'], ['gyroid', 'Gyroid'],
  ...PARTICLE_FORMS,
  ['column', 'Twisting column'], ['text', 'Text'], ['picture', 'Layer picture'],
];
const MORPH_SETS = POINT_SETS.filter(([k]) => k !== 'picture');

/** A linear colour (0..255 sRGB setting to 0..1 linear). */
const lin = (c: unknown): [number, number, number] =>
  (Array.isArray(c) ? c : [255, 255, 255]).slice(0, 3).map((x) => Math.pow(Math.max(0, Number(x)) / 255, 2.2)) as [number, number, number];

/** A cosine palette `a + b cos(2π(c t + d))` through three colours at t = 0, ½, 1. */
export function fitPalette(cols: [number, number, number][]): { a: number[]; b: number[]; c: number[]; d: number[] } {
  const a: number[] = [], b: number[] = [], d: number[] = [];
  for (let ch = 0; ch < 3; ch++) {
    const ys = cols.map((col) => col[ch]);
    let best = { err: Infinity, a: ys[1], b: 0, d: 0 };
    for (let di = 0; di < 200; di++) {
      const dd = di / 200;
      const xs = [0, 0.5, 1].map((t) => Math.cos(2 * Math.PI * (0.5 * t + dd)));
      const mx = (xs[0] + xs[1] + xs[2]) / 3, my = (ys[0] + ys[1] + ys[2]) / 3;
      const vx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
      if (vx < 1e-6) continue;
      const bb = xs.reduce((s, x, k) => s + (x - mx) * (ys[k] - my), 0) / vx;
      const aa = my - bb * mx;
      const err = xs.reduce((s, x, k) => s + (aa + bb * x - ys[k]) ** 2, 0);
      if (err < best.err) best = { err, a: aa, b: bb, d: dd };
    }
    a.push(best.a); b.push(best.b); d.push(best.d);
  }
  return { a, b, c: [0.5, 0.5, 0.5], d };
}

/** Where `count` nuclei or cores sit: a ring, a line receding from the lens, or a cluster. */
export function layoutCentres(count: number, layout: string, y: number, spread: number, radius: number): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < count; k++) {
    const a = (k / Math.max(1, count)) * Math.PI * 2;
    if (layout === 'recede') out.push([0.55 - 1.5 * k + 0.4 * Math.sin(k * 2.1), y + 0.2 * Math.sin(k * 1.7), 1.6 - 3.4 * k, radius]);
    else if (layout === 'cluster') out.push([Math.cos(a * 1.7) * spread * 0.45, y + Math.sin(a * 2.3) * spread * 0.35, Math.sin(a) * spread * 0.4, radius * (1 - 0.25 * (k % 3) / 2)]);
    else out.push([Math.cos(a) * spread, y + 0.3 * Math.sin(2 * a), Math.sin(a) * spread * 0.75, radius]);
  }
  return out;
}

const emitOut = (label: string): PortDef[] => [{ key: 'out', label, type: 'pemit' }];
const forceOut: PortDef[] = [{ key: 'out', label: 'Force', type: 'pforce' }];
const renderOut: PortDef[] = [{ key: 'out', label: 'Render', type: 'prender' }];
const finishOut: PortDef[] = [{ key: 'out', label: 'Finish', type: 'pfinish' }];

const fam = 'particle' as const;
const N = (c: EmitContext, k: string): Num => c.m(k);
const V = (c: EmitContext, k: string) => Number(c.v(k));

export const PARTICLE_NODES: NodeDef[] = [
  {
    type: 'particleField', label: 'Particle Field', family: fam,
    description: 'Up to four million particles, simulated and lit on the GPU. Wire an emitter, forces, render modes and finishes in, and Particle Field into the Output.',
    inputs: [
      { key: 'emitter', label: 'Emitter', type: 'pemit' },
      { key: 'forces', label: 'Forces', type: 'pforce', multi: true },
      { key: 'render', label: 'Render', type: 'prender', multi: true },
      { key: 'finish', label: 'Finish', type: 'pfinish', multi: true },
      { key: 'quality', label: 'Quality', type: 'pquality' },
    ],
    outputs: [{ key: 'out', label: 'Particle Field', type: 'pfield' }],
    params: [
      num('count', 'Particles', 1000, 2_000_000, 400_000, 1000), int('seed', 'Seed', 0, 9999, 1),
      num('speed', 'Speed', 0, 3, 1), num('centerY', 'Volume height (m)', -2, 6, 1.7), num('volume', 'Volume size (m)', 0.5, 8, 2.2),
      color('background', 'Background', [4, 4, 6]), num('backgroundFill', 'Background fill', 0, 1, 1),
      num('music', 'Music motion', 0, 1, 0),
    ],
    fieldPart: (c) => ({ count: N(c, 'count'), seed: V(c, 'seed'), speed: N(c, 'speed'), volumeCenter: [0, V(c, 'centerY'), 0], volumeHalf: V(c, 'volume'),
      background: { color: c.v('background'), fill: V(c, 'backgroundFill') }, music: V(c, 'music') }),
  },
  // ── Emitters ──
  {
    type: 'pointSet', label: 'Point Set', family: fam,
    description: 'Particles start on a shape, a line of text or the picture of another layer (pick the layer on the layer itself).',
    inputs: [], outputs: emitOut('Emitter'),
    params: [
      select('shape', 'Shape', POINT_SETS, 'knot'), num('size', 'Size (m)', 0.1, 6, 1.1), num('centerY', 'Height (m)', -2, 6, 1.6),
      num('offsetX', 'Offset X (m)', -4, 4, 0), num('jitter', 'Jitter (m)', 0, 0.5, 0.04), text('text', 'Text', 'GHOST'),
      num('relief', 'Picture relief (m)', 0, 1.5, 0.25),
    ],
    fieldPart: (c) => {
      const shape = String(c.v('shape'));
      const size = V(c, 'size'), y = V(c, 'centerY'), x = V(c, 'offsetX');
      const start = { shape, size, center: [x, y, 0], jitter: V(c, 'jitter'), text: String(c.v('text')) };
      if (shape !== 'picture') return { start };
      // A picture plane, `size` metres tall and wide, born from the layer.
      return { start, layer: [x, y, 0, size * 2], layer2: [size * 2, N(c, 'relief')], picture: true };
    },
  },
  {
    type: 'ballEmitter', label: 'Ball Emitter', family: fam,
    description: 'Particles born inside a ball, flung out and reborn when their life ends.',
    inputs: [], outputs: emitOut('Emitter'),
    params: [num('radius', 'Radius (m)', 0.05, 4, 0.6), num('centerY', 'Height (m)', -2, 6, 1.6), num('speed', 'Launch speed', 0, 6, 0.4),
      num('lifeMin', 'Life min (s)', 0.2, 30, 3), num('lifeMax', 'Life max (s)', 0.2, 60, 8)],
    fieldPart: (c) => ({ start: { shape: 'ball', size: V(c, 'radius'), center: [0, V(c, 'centerY'), 0] },
      emit: [2, N(c, 'lifeMin'), N(c, 'lifeMax'), N(c, 'radius')], emitCenter: [0, V(c, 'centerY'), 0, N(c, 'speed')] }),
  },
  {
    type: 'ringEmitter', label: 'Ring Emitter', family: fam,
    description: 'Particles born on a ring, launched around it: fountains and vortices.',
    inputs: [], outputs: emitOut('Emitter'),
    params: [num('radius', 'Radius (m)', 0.05, 4, 0.3), num('centerY', 'Height (m)', -2, 6, 0.15), num('speed', 'Launch speed', 0, 6, 0.4),
      num('lifeMin', 'Life min (s)', 0.2, 30, 5), num('lifeMax', 'Life max (s)', 0.2, 60, 8)],
    fieldPart: (c) => ({ start: { shape: 'funnel', size: 1.6, center: [0, 1.7, 0] },
      emit: [3, N(c, 'lifeMin'), N(c, 'lifeMax'), N(c, 'radius')], emitCenter: [0, V(c, 'centerY'), 0, N(c, 'speed')] }),
  },
  // ── Forces ──
  {
    type: 'pLife', label: 'Life', family: fam,
    description: 'Give particles a lifetime and choose where they are reborn.',
    inputs: [], outputs: forceOut,
    params: [select('respawn', 'Reborn at', [['1', 'Their target'], ['2', 'The emitter ball'], ['3', 'The emitter ring']]),
      num('lifeMin', 'Life min (s)', 0.2, 30, 3), num('lifeMax', 'Life max (s)', 0.2, 60, 8)],
    fieldPart: (c) => ({ emit: [Number(c.v('respawn')), N(c, 'lifeMin'), N(c, 'lifeMax'), null] }),
  },
  {
    type: 'pFlow', label: 'Flow', family: fam,
    description: 'A swirling flow that never bunches particles up. Closes exactly on a Perfect Loop.',
    inputs: [], outputs: forceOut,
    params: [num('amount', 'Amount (m/s)', 0, 3, 0.4), num('scale', 'Scale', 0.1, 6, 1.0), num('evolve', 'Evolve', 0, 1, 0.1),
      num('detail', 'Detail', 0, 1, 0.4), num('follow', 'Follow', 0, 6, 1.5)],
    fieldPart: (c) => ({ curl: [N(c, 'amount'), N(c, 'scale'), N(c, 'evolve'), N(c, 'detail')], drift: [null, null, null, N(c, 'follow')] }),
  },
  {
    type: 'pSwirl', label: 'Swirl', family: fam,
    description: 'A vortex round an upright axis: a tornado, a galaxy arm.',
    inputs: [], outputs: forceOut,
    params: [num('strength', 'Strength', -4, 4, 0.9), num('pull', 'Pull in', -1, 1, 0), num('centerY', 'Height (m)', -2, 6, 0), num('tilt', 'Tilt', -1, 1, 0)],
    fieldPart: (c) => {
      const t = V(c, 'tilt');
      return { swirl: [Math.sin(t), Math.cos(t), 0, N(c, 'strength')], swirlCenter: [0, V(c, 'centerY'), 0, N(c, 'pull')] };
    },
  },
  {
    type: 'pNuclei', label: 'Attractors', family: fam,
    description: 'Points that pull free particles in, with a sideways orbit.',
    inputs: [], outputs: forceOut,
    params: [int('count', 'Attractors', 1, 8, 2), num('pull', 'Pull', 0, 6, 1.5), num('orbit', 'Orbit', 0, 3, 0.8),
      select('layout', 'Layout', [['ring', 'Ring'], ['cluster', 'Cluster'], ['recede', 'Receding']]), num('spread', 'Spread (m)', 0, 4, 1.2), num('centerY', 'Height (m)', -2, 6, 1.8)],
    fieldPart: (c) => ({ atoms: [V(c, 'count'), N(c, 'pull'), N(c, 'orbit'), null],
      nuclei: layoutCentres(V(c, 'count'), String(c.v('layout')), V(c, 'centerY'), V(c, 'spread'), 1) }),
  },
  {
    type: 'pAtoms', label: 'Atoms', family: fam,
    description: 'Nuclei of packed spheres (render them with Spheres), electrons on tilted rings and orbital clouds.',
    inputs: [], outputs: forceOut,
    params: [int('count', 'Atoms', 1, 6, 3), select('layout', 'Layout', [['recede', 'Receding'], ['ring', 'Ring'], ['cluster', 'Cluster']]),
      int('shells', 'Shells', 1, 4, 3), num('shell', 'Shell radius', 0.5, 4, 1.6), num('nucleus', 'Nucleus (m)', 0.05, 0.6, 0.17),
      num('cloud', 'Cloud share', 0, 1, 0.35), num('thickness', 'Ring thickness', 0, 0.3, 0.05), num('orbit', 'Orbit speed', 0, 2, 0.35),
      num('spread', 'Spread (m)', 0, 4, 1.3), num('centerY', 'Height (m)', -2, 6, 1.8)],
    fieldPart: (c) => ({
      target: [2, 9, null, null], target2: [4.5, null, null, null],
      atoms: [V(c, 'count'), 0, N(c, 'orbit'), N(c, 'shell')], atoms2: [N(c, 'shells'), N(c, 'thickness'), 1.4, N(c, 'cloud')],
      nuclei: layoutCentres(V(c, 'count'), String(c.v('layout')), V(c, 'centerY'), V(c, 'spread'), V(c, 'nucleus')),
    }),
  },
  {
    type: 'pMorph', label: 'Target / Morph', family: fam,
    description: 'Particles hold to their starting shape or morph into another, matched so the morph never tangles.',
    inputs: [], outputs: forceOut,
    params: [select('shape', 'Morph to', [['none', 'Hold the start'], ...MORPH_SETS], 'none'), num('size', 'Size (m)', 0.1, 6, 1),
      num('centerY', 'Height (m)', -2, 6, 1.6), num('offsetX', 'Offset X (m)', -4, 4, 0), num('seek', 'Hold', 0, 12, 1.2),
      num('damping', 'Damping', 0, 8, 0.6), num('morph', 'Morph', 0, 1, 0), num('spread', 'Sweep', 0, 10, 1),
      num('turn', 'Turn', -1, 1, 0), num('breath', 'Breath', 0, 1, 0)],
    fieldPart: (c) => {
      const shape = String(c.v('shape'));
      return {
        ...(shape !== 'none' ? { morph: { shape, size: V(c, 'size'), center: [V(c, 'offsetX'), V(c, 'centerY'), 0] } } : {}),
        target: [1, N(c, 'seek'), N(c, 'morph'), N(c, 'spread')], target2: [N(c, 'damping'), N(c, 'turn'), N(c, 'breath'), null],
      };
    },
  },
  {
    type: 'pDancer', label: 'Dancer', family: fam,
    description: 'A recorded dancer loop the particles live on: each particle keeps to one limb of the moving body. The layer picks the dancer, its tempo and where it stands. Flow, swirl, palette and Music motion still apply.',
    inputs: [], outputs: forceOut,
    params: [
      select('dancer', 'Dancer', DANCER_OPTIONS.filter(([id]) => id !== 'imported'), DEFAULT_DANCER),
      select('body', 'Body', BODY_OPTIONS, 'auto'), select('tempo', 'Tempo', DANCER_TEMPO_OPTIONS, 'beat'), select('bars', 'Loop length', DANCER_BARS_OPTIONS, '0'),
      num('speed', 'Speed', 0.1, 3, 1), num('height', 'Height (m)', 0.3, 8, 1.75), num('offsetX', 'Offset X (m)', -4, 4, 0),
      num('floor', 'Floor (m)', -2, 4, 0), num('facing', 'Facing (°)', -180, 180, 0, 1), toggle('mirror', 'Mirror', false),
      num('thickness', 'Thickness', 0.2, 3, 1), num('hold', 'Hold', 0, 20, 10), num('lifeMin', 'Life min (s)', 0.2, 30, 1.6), num('lifeMax', 'Life max (s)', 0.2, 60, 3.4),
    ],
    fieldPart: (c) => {
      const hold = V(c, 'hold'), height = V(c, 'height'), floor = V(c, 'floor'), x = V(c, 'offsetX');
      return {
        dancer: { dancer: String(c.v('dancer')), body: String(c.v('body')), tempo: String(c.v('tempo')), bars: Number(c.v('bars')), speed: V(c, 'speed'), place: 'world',
          x, y: floor, size: height, facing: V(c, 'facing'), mirror: c.v('mirror') === true, thickness: V(c, 'thickness') },
        start: { shape: 'ball', size: Math.round(height * 20) / 100, center: [x, floor + height * 0.55, 0] },
        // Particles live a while, then are born again on their limb: what a fast move tears off drifts away.
        target: [4, hold, 1, 0], target2: [Math.round(2 * Math.sqrt(hold) * 0.8 * 100) / 100, 1, null, 0],
        emit: [1, V(c, 'lifeMin'), V(c, 'lifeMax'), 0.015], emitCenter: [0, 0, 0, 0.04],
      };
    },
  },
  {
    type: 'pFlock', label: 'Flock', family: fam,
    description: 'Boids: the first agents align, gather and keep apart through the neighbour grid; the rest follow the flock’s heading.',
    inputs: [], outputs: forceOut,
    params: [int('agents', 'Agents', 0, 400_000, 160_000), num('align', 'Align', 0, 4, 1.0), num('cohesion', 'Cohesion', 0, 4, 0),
      num('separation', 'Separation', 0, 6, 0.6), num('maxSpeed', 'Max speed', 0, 8, 2), num('cell', 'Neighbour radius (m)', 0.02, 1, 0.06)],
    fieldPart: (c) => ({ agents: V(c, 'agents'), boids: [N(c, 'align'), N(c, 'cohesion'), N(c, 'separation'), N(c, 'maxSpeed')], cell: V(c, 'cell') }),
  },
  {
    type: 'pFluid', label: 'Fluid-lite', family: fam,
    description: 'SPH-lite pressure keeps a rest spacing; below it, cohesion gathers strands and droplets.',
    inputs: [], outputs: forceOut,
    params: [int('agents', 'Agents', 0, 400_000, 60_000), num('rest', 'Rest neighbours', 0.5, 20, 6), num('pressure', 'Pressure', 0, 6, 1),
      num('viscosity', 'Viscosity', 0, 2, 0.2), num('volume', 'Crowd pressure', 0, 4, 0.5)],
    fieldPart: (c) => ({ agents: V(c, 'agents'), sph: [N(c, 'rest'), N(c, 'pressure'), N(c, 'viscosity'), N(c, 'volume')] }),
  },
  {
    type: 'pGravity', label: 'Gravity & Floor', family: fam,
    description: 'Gravity, air drag and a floor to bounce on.',
    inputs: [], outputs: forceOut,
    params: [num('gravity', 'Gravity', -10, 10, 0), num('floor', 'Floor (m)', -10, 3, 0), num('bounce', 'Bounce', 0, 1, 0.3), num('drag', 'Drag', 0, 4, 0.1)],
    fieldPart: (c) => ({ phys: [N(c, 'gravity'), N(c, 'floor'), N(c, 'bounce'), N(c, 'drag')] }),
  },
  {
    type: 'pWave', label: 'Traveling Wave', family: fam,
    description: 'Send a wave through a Target / Morph formation. Its particles follow with spring inertia.',
    inputs: [], outputs: forceOut,
    params: [select('waveMode', 'Motion', PARTICLE_WAVES, '1'), num('depth', 'Depth', 0, 1, 0.34),
      num('frequency', 'Frequency', 0.1, 14, 4), num('speed', 'Speed', -6, 6, 1.8)],
    fieldPart: (c) => ({ deformation: [Number(c.v('waveMode')), N(c, 'depth'), N(c, 'frequency'), N(c, 'speed')] }),
  },
  {
    type: 'pShock', label: 'Audio Shock', family: fam,
    description: 'Each musical surge sends a shockwave out from a point (smooth music on the layer).',
    inputs: [], outputs: forceOut,
    params: [num('x', 'X (m)', -4, 4, 0), num('y', 'Height (m)', -2, 6, 1.6), num('z', 'Z (m)', -4, 4, 0)],
    fieldPart: (c) => ({ shockOrigin: [V(c, 'x'), V(c, 'y'), V(c, 'z')] }),
  },
  // ── Render ──
  {
    type: 'pGrains', label: 'Grains', family: fam,
    description: 'Millions of points rasterized in compute: dense clouds read as lit, self-shadowed matter.',
    inputs: [], outputs: renderOut,
    params: [num('size', 'Grain size (m)', 0.0005, 0.02, 0.0018, 0.0001), num('opacity', 'Opacity', 0.05, 1, 0.5),
      num('depth', 'Depth window (m)', 0.005, 0.3, 0.04, 0.005), num('surface', 'Surface', 0, 1, 0.7), num('phase', 'Forward scatter', -0.5, 0.9, 0.3)],
    fieldPart: (c) => ({ modes: { grains: true, grainSize: V(c, 'size') }, look2: [N(c, 'opacity'), N(c, 'depth'), 1, N(c, 'surface')], look3: [N(c, 'phase'), null, null, null] }),
  },
  {
    type: 'pSpheres', label: 'Spheres', family: fam,
    description: 'Ray-traced sphere impostors that reflect and shadow each other (give them a Mirror, Glass or Coat Metal finish).',
    inputs: [], outputs: renderOut,
    params: [num('share', 'Share of particles', 0, 1, 1, 0.001), num('min', 'Size min (m)', 0.002, 0.3, 0.008, 0.001), num('max', 'Size max (m)', 0.002, 0.3, 0.016, 0.001),
      int('trace', 'Traced steps', 0, 10, 6), num('traceDistance', 'Trace within (m)', 0, 30, 5)],
    fieldPart: (c) => ({ modes: { spheres: V(c, 'share'), sphereSize: [V(c, 'min'), V(c, 'max')], grains: false }, sphere2: [null, null, null, V(c, 'trace')], traceDistance: V(c, 'traceDistance') }),
  },
  {
    type: 'pMeshes', label: 'Meshes', family: fam,
    description: 'A small solid on every particle, tumbling and stretched along its motion.',
    inputs: [], outputs: renderOut,
    params: [num('share', 'Share of particles', 0, 1, 1, 0.001), select('shape', 'Shape', [['cube', 'Cube'], ['octahedron', 'Octahedron']]),
      num('min', 'Size min (m)', 0.005, 0.5, 0.05, 0.001), num('max', 'Size max (m)', 0.005, 0.5, 0.13, 0.001), num('spin', 'Spin', 0, 6, 1.1), num('stretch', 'Stretch', 0, 2, 0)],
    fieldPart: (c) => ({ modes: { meshes: V(c, 'share'), meshSize: [V(c, 'min'), V(c, 'max')], grains: false }, meshShape: String(c.v('shape')), mesh: [null, null, null, N(c, 'spin')], mesh2: [1, N(c, 'stretch'), null, null] }),
  },
  {
    type: 'pWires', label: 'Wire Shapes', family: fam,
    description: 'Glowing wireframe solids on particles, drawn as clean screen-width lines.',
    inputs: [], outputs: renderOut,
    params: [num('share', 'Share of particles', 0, 1, 0.01, 0.001), select('shape', 'Shape', [['octahedron', 'Octahedron'], ['icosahedron', 'Icosahedron'], ['cube', 'Cube'], ['tetrahedron', 'Tetrahedron']]),
      num('min', 'Size min (m)', 0.005, 0.5, 0.03, 0.001), num('max', 'Size max (m)', 0.005, 0.5, 0.07, 0.001), num('width', 'Line width (px)', 0.5, 6, 1.3), num('glow', 'Glow', 0, 10, 2.6)],
    fieldPart: (c) => ({ modes: { wires: V(c, 'share'), wireSize: [V(c, 'min'), V(c, 'max')] }, wireShape: String(c.v('shape')), wire: [N(c, 'width'), null, N(c, 'glow'), 1] }),
  },
  {
    type: 'pConnectors', label: 'Connectors', family: fam,
    description: 'Lines between near neighbours through the neighbour grid: a plexus, a lattice, a web.',
    inputs: [], outputs: renderOut,
    params: [num('share', 'Nodes (share)', 0, 1, 0.2, 0.001), num('radius', 'Reach (m)', 0.02, 1, 0.12), int('links', 'Links each', 1, 6, 2),
      num('width', 'Line width (px)', 0.5, 6, 1.1), num('glow', 'Glow', 0, 10, 3), num('node', 'Node size (m)', 0.0005, 0.05, 0.0045, 0.0005)],
    fieldPart: (c) => ({ modes: { links: V(c, 'share'), linkSize: V(c, 'node') }, conn: [N(c, 'radius'), V(c, 'links'), N(c, 'width'), N(c, 'glow')], cell: V(c, 'radius') }),
  },
  {
    type: 'pPuffs', label: 'Soft Puffs', family: fam,
    description: 'Soft billows that fade against surfaces, lit from the field’s volume.',
    inputs: [], outputs: renderOut,
    params: [num('share', 'Share of particles', 0, 0.2, 0.004, 0.0005), num('size', 'Size (m)', 0.05, 1.5, 0.24), num('opacity', 'Opacity', 0, 0.3, 0.03, 0.005),
      num('fade', 'Fade (m)', 0.01, 2, 0.4), num('noise', 'Billow scale', 0.2, 8, 2.2), num('emission', 'Glow', 0, 4, 0)],
    fieldPart: (c) => ({ modes: { puffs: V(c, 'share') }, puff: [N(c, 'size'), N(c, 'fade'), N(c, 'opacity'), N(c, 'noise')], puff2: [N(c, 'emission'), 1, null, null] }),
  },
  {
    type: 'pCores', label: 'Inner Light', family: fam,
    description: 'Glowing cores inside the cloud: their light is marched through the grains, so it scatters out and is shadowed by them.',
    inputs: [], outputs: renderOut,
    params: [int('count', 'Cores', 1, 4, 3), num('intensity', 'Intensity', 0, 30, 5), color('color', 'Color', [255, 205, 150]), num('size', 'Core size (m)', 0.02, 1, 0.12),
      select('layout', 'Layout', [['cluster', 'Cluster'], ['ring', 'Ring']]), num('spread', 'Spread (m)', 0, 3, 0.6), num('centerY', 'Height (m)', -2, 6, 1.9)],
    fieldPart: (c) => ({ cores: V(c, 'count'), coreIntensity: N(c, 'intensity'), coreColor: c.mc('color'), coreSize: V(c, 'size'),
      nuclei: layoutCentres(V(c, 'count'), String(c.v('layout')), V(c, 'centerY'), V(c, 'spread'), 1) }),
  },
  {
    type: 'pShadows', label: 'Shadows', family: fam,
    description: 'How the cloud shadows itself and how much light glass lets through its shadow.',
    inputs: [], outputs: renderOut,
    params: [num('density', 'Density per grain', 0, 0.3, 0.05, 0.001), num('extinction', 'Darkness', 0, 30, 7), num('occlusion', 'Sky occlusion', 0, 4, 1),
      num('glass', 'Light through glass', 0, 1, 0.6)],
    fieldPart: (c) => ({ density: V(c, 'density'), extinction: V(c, 'extinction'), occlusion: V(c, 'occlusion'), glassShadow: V(c, 'glass') }),
  },
  // ── Finishes ──
  {
    type: 'pMirror', label: 'Mirror', family: fam,
    description: 'Liquid-metal mirror spheres.',
    inputs: [], outputs: finishOut,
    params: [num('roughness', 'Roughness', 0.01, 0.6, 0.025), color('tint', 'Tint', [235, 237, 242])],
    fieldPart: (c) => ({ sphere: [1, N(c, 'roughness'), 0, 1], ...solid(c, 'tint') }),
  },
  {
    type: 'pGlass', label: 'Glass', family: fam,
    description: 'Clear glass spheres and blocks that bend what is behind them.',
    inputs: [], outputs: finishOut,
    params: [num('ior', 'IOR', 1.05, 2.4, 1.5), num('absorption', 'Absorption', 0, 4, 0.6), num('roughness', 'Roughness', 0.01, 0.5, 0.02), color('tint', 'Tint', [220, 236, 242])],
    fieldPart: (c) => ({ sphere: [0, N(c, 'roughness'), 0, 2], sphere2: [N(c, 'ior'), N(c, 'absorption'), null, null], mesh: [0, N(c, 'roughness'), 1, null], mesh2: [null, null, null, 0.2], ...solid(c, 'tint') }),
  },
  {
    type: 'pCoat', label: 'Coat Metal', family: fam,
    description: 'Lacquered metal or pearl: a coloured base under a clear coat.',
    inputs: [], outputs: finishOut,
    params: [num('metal', 'Metallic', 0, 1, 1), num('roughness', 'Roughness', 0.01, 1, 0.16), num('coat', 'Clear coat', 0, 1, 1), num('glow', 'Glow', 0, 4, 0.25)],
    fieldPart: (c) => ({ sphere: [N(c, 'metal'), N(c, 'roughness'), N(c, 'coat'), 0], sphere2: [null, null, N(c, 'glow'), null], mesh: [N(c, 'metal'), N(c, 'roughness'), 0, null] }),
  },
  {
    type: 'pMatter', label: 'Lit Matter', family: fam,
    description: 'How grains take the light: brightness, sky, rim and a grain-to-grain tone variation.',
    inputs: [], outputs: finishOut,
    params: [num('albedo', 'Brightness', 0, 2, 1), num('sky', 'Sky light', 0, 1, 0.12), num('rim', 'Rim', 0, 2, 0.5), num('grain', 'Grain', 0, 1, 0.25)],
    fieldPart: (c) => ({ look: [null, null, N(c, 'albedo'), N(c, 'sky')], look3: [null, N(c, 'rim'), null, N(c, 'grain')] }),
  },
  {
    type: 'pEmissive', label: 'Emissive', family: fam,
    description: 'Sparks: a share of particles glow and light their neighbours.',
    inputs: [], outputs: finishOut,
    params: [num('share', 'Spark share', 0, 0.2, 0.01, 0.001), num('gain', 'Spark brightness', 0, 60, 10), num('glow', 'Light on neighbours', 0, 6, 1),
      num('surfaceGlow', 'Surface glow', 0, 4, 0)],
    fieldPart: (c) => ({ look: [N(c, 'share'), N(c, 'gain'), null, null], look3: [null, null, N(c, 'glow'), null], sphere2: [null, null, N(c, 'surfaceGlow'), null], mesh2: [null, null, N(c, 'surfaceGlow'), null] }),
  },
  {
    type: 'pPalette', label: 'Palette / Marbling', family: fam,
    description: 'Colour the particles: a three-colour gradient driven by speed, height or age; marbled dye bands the flow carries; or the picture.',
    inputs: [], outputs: finishOut,
    params: [select('mode', 'Colour', [['marble', 'Marbled dye'], ['gradient', 'Gradient'], ['picture', 'The picture'], ['atoms', 'By atom']]),
      color('a', 'Colour 1', [245, 75, 15]), color('b', 'Colour 2', [10, 15, 40]), color('c', 'Colour 3', [237, 230, 215]),
      select('driver', 'Gradient by', [['0', 'Each particle'], ['1', 'Speed'], ['2', 'Height'], ['4', 'Age'], ['5', 'Radius']], '1'),
      num('scale', 'Gradient scale', 0, 4, 1.3), num('bands', 'Dye bands', 0, 20, 7), num('hue', 'Hue shift', -1, 1, 0)],
    fieldPart: (c) => {
      const mode = String(c.v('mode'));
      const cols = [lin(c.v('a')), lin(c.v('b')), lin(c.v('c'))];
      if (mode === 'marble' || mode === 'picture') {
        return { palette: { a: [0.5, 0.5, 0.5, 0], b: [0, 0, 0, 0], c: [0, 0, 0, 1], d: [0, 0, 0, 0] },
          ...(mode === 'marble' ? { dye: { colors: cols, bands: V(c, 'bands') / 6, shares: [0.06, 0.34] } } : {}) };
      }
      const p = fitPalette(mode === 'atoms' ? [cols[2], cols[0], cols[1]] : cols);
      const driver = mode === 'atoms' ? 6 : Number(c.v('driver'));
      return { palette: { a: [...p.a, driver], b: [...p.b, mode === 'atoms' ? 1 : V(c, 'scale')], c: [...p.c, 0], d: [...p.d, N(c, 'hue')] } };
    },
  },
  // ── Quality ──
  {
    type: 'pQuality', label: 'Particle Quality', family: fam,
    description: 'The lighting volume’s detail and how smoothly a Perfect Loop closes.',
    inputs: [], outputs: [{ key: 'out', label: 'Quality', type: 'pquality' }],
    params: [int('volume', 'Light volume', 32, 128, 96), num('loopBlend', 'Loop closing share', 0.05, 0.6, 0.25)],
    fieldPart: (c) => ({ volumeRes: V(c, 'volume'), loopBlend: V(c, 'loopBlend') }),
  },
];

function solid(c: EmitContext, key: string): Part {
  const col = lin(c.v(key));
  return { palette: { a: [...col, 0], b: [0, 0, 0, null], c: [0, 0, 0, 0], d: [0, 0, 0, 0] } };
}

/** Merge parts: objects key by key, vectors entry by entry (null keeps). */
export function mergeField(into: Part, part: Part): Part {
  for (const [k, v] of Object.entries(part)) {
    const prev = into[k];
    if (Array.isArray(v) && Array.isArray(prev) && !Array.isArray(v[0])) {
      into[k] = v.map((x, i) => (x === null || x === undefined ? prev[i] ?? null : x)).concat(prev.slice(v.length));
    } else if (v && typeof v === 'object' && !Array.isArray(v) && prev && typeof prev === 'object' && !Array.isArray(prev)) {
      into[k] = mergeField({ ...(prev as Part) }, v as Part);
    } else {
      into[k] = v;
    }
  }
  return into;
}

/** Budget: counts the render core can hold at the looks' measured cost. */
export const PARTICLE_BUDGET = { grains: 2_000_000, spheres: 200_000, meshes: 8_000, wires: 2_000, puffs: 6_000, links: 60_000 };
