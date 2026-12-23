/**
 * Many forms: Scatter places copies of a form's pieces on a layout (a grid,
 * a ring, a sphere, a spiral, a dancer's moving body or a field of waves the
 * music bends), up to 100,000 of them; Combine forms gathers several forms
 * into one output (the blocks after it apply to each); Dress gives a form
 * its own material.
 */
import { DANCER_LIBRARY, DEFAULT_DANCER } from '../../dancer/catalog';
import type { SignalSlot } from '../signals';
import type { EmitContext, NodeDef, ParamDef } from './nodes';

const num = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({ key, label, kind: 'number', min, max, step, default: def });
const select = (key: string, label: string, options: Array<[string, string]>, def?: string): ParamDef => ({ key, label, kind: 'select', default: def ?? options[0][0], options: options.map(([value, l]) => ({ value, label: l })) });

/** Pairs of the dancer's 18 joints (dancer/motion.ts bodyJointsOf order) that make its limbs. */
const BONES = [[6, 8], [8, 1], [1, 16], [7, 9], [9, 2], [2, 17], [10, 12], [12, 14], [11, 13], [13, 15], [4, 0], [0, 5], [6, 7], [10, 11], [3, 4], [5, 10], [5, 11]];

/** WGSL: the place of piece `k` (a u32 expression) on the layout. */
function place(c: EmitContext, k: string): string {
  const spread = c.n('spread');
  const layout = String(c.v('layout'));
  const h = (salt: number) => `hashU(${k} * ${salt}u + ${salt + 1}u)`;
  switch (layout) {
    case 'grid':
      return `(vec3f((f32(${k} % 48u) / 47.0 - 0.5) * 2.0, (f32((${k} / 48u) % 48u) / 47.0) * 1.6 + 0.1, (f32(${k} / 2304u % 48u) / 47.0 - 0.5) * 2.0) * ${spread})`;
    case 'ring': {
      return `(vec3f(cos(${h(3)} * TAU), 0.0, sin(${h(3)} * TAU)) * (1.0 + (${h(5)} - 0.5) * 0.25) * ${spread} + vec3f(0.0, 0.9 + (${h(7)} - 0.5) * 0.3, 0.0))`;
    }
    case 'spiral':
      return `(vec3f(cos(f32(${k}) * 2.39996) * sqrt(f32(${k}) / max(f32(u.stripCount), 1.0)), 0.0, sin(f32(${k}) * 2.39996) * sqrt(f32(${k}) / max(f32(u.stripCount), 1.0))) * ${spread} * 1.4 + vec3f(0.0, 0.9 + (f32(${k}) / max(f32(u.stripCount), 1.0) - 0.5) * 0.6, 0.0))`;
    case 'wave':
      return `(vec3f((${h(3)} - 0.5) * 2.0, 0.0, (${h(5)} - 0.5) * 2.0) * ${spread} * 1.6 + vec3f(0.0, 0.3 + 0.25 * sin(length(vec2f(${h(3)}, ${h(5)}) - 0.5) * 18.0 - loopSpin(2.0)) * (0.3 + u.audio.y * 1.5), 0.0))`;
    case 'dancer': {
      const dancer = String(c.v('dancer'));
      const slots: SignalSlot[] = Array.from({ length: 54 }, (_, i) => ({ kind: 'joint', dancer, index: i }));
      const base = c.slots(slots);
      const bones = `array<vec2u, ${BONES.length}>(${BONES.map(([a, b]) => `vec2u(${a}u, ${b}u)`).join(', ')})`;
      return `scatter_dancer_${c.id}(${k}, ${base}u, ${bones}, ${spread})`;
    }
    default: {
      const z = `(${h(7)} * 2.0 - 1.0)`;
      return `(vec3f(sqrt(1.0 - ${z} * ${z}) * cos(${h(3)} * TAU), ${z}, sqrt(1.0 - ${z} * ${z}) * sin(${h(3)} * TAU)) * ${spread} * (0.85 + 0.15 * ${h(9)}) + vec3f(0.0, 1.0, 0.0))`;
    }
  }
}

/** A dancer layout's helper: a point on one of the body's limbs (declared once per node, before its use). */
export function scatterHelper(id: string): string {
  return `fn scatter_dancer_${id}(k: u32, base: u32, bones: array<vec2u, ${BONES.length}>, spread: f32) -> vec3f {
    let b = bones[min(u32(hashU(k * 7u + 3u) * ${BONES.length}.0), ${BONES.length - 1}u)];
    let pa = vec3f(sig(base + b.x * 3u), sig(base + b.x * 3u + 1u), sig(base + b.x * 3u + 2u));
    let pb = vec3f(sig(base + b.y * 3u), sig(base + b.y * 3u + 1u), sig(base + b.y * 3u + 2u));
    let off = (vec3f(hashU(k * 3u), hashU(k * 5u + 1u), hashU(k * 11u + 2u)) - 0.5) * 0.12 * spread;
    return mix(pa, pb, hashU(k * 13u + 5u)) + off;
}
`;
}

export const FORM_NODES: NodeDef[] = [
  {
    type: 'scatter', label: 'Scatter', family: 'deform',
    description: 'Places each piece of the form coming in: on a grid, a ring, a sphere, a golden spiral, a dancer\'s moving body or waves the bass lifts. Raise the form\'s count for up to 100,000 pieces.',
    inputs: [{ key: 'in', label: 'Mesh', type: 'geo' }], outputs: [{ key: 'out', label: 'Mesh', type: 'geo' }],
    params: [
      select('layout', 'Layout', [['sphere', 'Sphere'], ['grid', 'Grid'], ['ring', 'Ring'], ['spiral', 'Golden spiral'], ['dancer', 'Dancer'], ['wave', 'Sound waves']], 'sphere'),
      select('dancer', 'Dancer', DANCER_LIBRARY.map((d) => [d.id, d.name] as [string, string]), DEFAULT_DANCER),
      num('spread', 'Spread (m)', 0.1, 4, 1), num('scale', 'Piece size', 0.05, 3, 0.4), num('spin', 'Spin', -6, 6, 0.6), num('keep', 'Keep shape', 0, 1, 0.25),
    ],
    helpers: (c) => (String(c.v('layout')) === 'dancer' ? scatterHelper(c.id) : ''),
    block: (c) => `let home = ${place(c, 'index')};
    b.center = mix(home, b.center, ${c.n('keep')});
    b.size *= ${c.n('scale')};
    b.rotation += vec3f(hashU(index * 17u), hashU(index * 19u + 1u), hashU(index * 23u + 2u)) * TAU + vec3f(0.0, loopSpin(${c.n('spin')}), 0.0);`,
    strand: (c) => `let home = ${place(c, 'strip')};
    s.p = mix(home + (s.p - vec3f(0.0, 0.9, 0.0)) * ${c.n('scale')}, s.p, ${c.n('keep')});
    s.radius *= ${c.n('scale')};`,
  },
  {
    type: 'combineForms', label: 'Combine forms', family: 'form',
    description: 'Gathers several forms into one: wire them all in, then this into the Output (or through deformers, which then apply to every one of them).',
    inputs: [{ key: 'forms', label: 'Forms', type: 'geo', multi: true }], outputs: [{ key: 'out', label: 'Forms', type: 'geo' }], params: [],
  },
  {
    type: 'dressForm', label: 'Dress', family: 'look',
    description: 'Gives the form passing through its own material, so several forms on More forms can each look different.',
    inputs: [{ key: 'in', label: 'Mesh', type: 'geo' }, { key: 'material', label: 'Material', type: 'material' }], outputs: [{ key: 'out', label: 'Mesh', type: 'geo' }], params: [],
  },
];
