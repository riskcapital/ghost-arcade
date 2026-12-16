/**
 * Apparition Studio's creative nodes, in four families:
 * - form (Forms & Emitters): start a strip or block mesh, or define a field;
 * - deform (Deformers & Physics): reshape the mesh that flows through;
 * - look (Materials, Lights & Optics): materials, glass, glow, lights, camera;
 * - signal (Signals & Live Control): numbers that move: audio, LFOs, controls.
 *
 * Every number and color setting is also an input pin: wire a signal into
 * it and the value follows the signal live, in the GPU kernel. Each node
 * writes plain WGSL for its step (compiler.ts assembles them). Strip code
 * works on `s` (StrandState) with `strip` and `t` (0 root .. 1 tip); block
 * code works on `b` (BlockState) with `index`.
 */
import type { MeshMaterial, GlassDecl, LightDecl } from '../schema';
import { apparitionControls } from '../../forge/apparitionLook';
import { mercurialControls, SPECIES_OPTIONS } from '../../forge/mercurial';
import type { Family, ParamValue, PortType } from './graph';

export interface ParamDef {
  key: string;
  label: string;
  kind: 'number' | 'int' | 'select' | 'toggle' | 'color' | 'code' | 'text';
  min?: number;
  max?: number;
  step?: number;
  default: ParamValue;
  options?: { value: string; label: string }[];
}

export interface PortDef {
  key: string;
  label: string;
  type: PortType;
  multi?: boolean;
}

/** What a node's code generator can ask about its settings. */
export interface EmitContext {
  /** WGSL-safe node id. */
  id: string;
  /** A number setting as a WGSL f32 expression (the wired signal, or the literal). */
  n(key: string): string;
  /** A color setting as a linear vec3f expression. */
  col(key: string): string;
  /** A setting's compile-time value. */
  v(key: string): ParamValue;
  /** A manifest-level number: the literal, or `$key` when an Expose node feeds it. */
  m(key: string): number | string;
  /** The same for colors (linear RGB, or `$key`). */
  mc(key: string): [number, number, number] | string;
  /** The parameter slot of this control node (Expose / Color Control). */
  slot(): number;
}

export interface MeshShape {
  kind: 'strip' | 'blocks';
  maxStrips: number;
  steps: number;
  lanes: number;
}

export interface NodeDef {
  type: string;
  label: string;
  family: Family;
  description: string;
  /** Non-setting inputs (geometry, fields, materials). Settings add their own pins. */
  inputs: PortDef[];
  outputs: PortDef[];
  params: ParamDef[];
  /** Emitters: the mesh they start. */
  shape?(c: EmitContext): MeshShape;
  /** Strip-mesh code (emitter or deformer). */
  strand?(c: EmitContext): string;
  /** Block-mesh code (emitter or deformer). */
  block?(c: EmitContext): string;
  /** A field's distance at `v`, as a WGSL expression. `fields` gives the input fields' function names. */
  field?(c: EmitContext, fields: Record<string, string>): string;
  /** A signal output as a WGSL expression. */
  signal?(c: EmitContext, port: string): string;
  material?(c: EmitContext): MeshMaterial;
  glass?(c: EmitContext): GlassDecl;
  light?(c: EmitContext): LightDecl;
  camera?(c: EmitContext): Record<string, number>;
  smoke?(c: EmitContext): number;
  motion?(c: EmitContext): Record<string, number | string>;
}

const num = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({ key, label, kind: 'number', min, max, step, default: def });
const int = (key: string, label: string, min: number, max: number, def: number): ParamDef => ({ key, label, kind: 'int', min, max, step: 1, default: def });
const color = (key: string, label: string, def: [number, number, number]): ParamDef => ({ key, label, kind: 'color', default: def });
const select = (key: string, label: string, options: Array<[string, string]>, def?: string): ParamDef => ({ key, label, kind: 'select', default: def ?? options[0][0], options: options.map(([value, l]) => ({ value, label: l })) });

const GEO_IN: PortDef[] = [{ key: 'in', label: 'Mesh', type: 'geo' }];
const GEO_OUT: PortDef[] = [{ key: 'out', label: 'Mesh', type: 'geo' }];
const FIELD_IN: PortDef = { key: 'field', label: 'Field', type: 'field' };
const HUB = 'vec3f(0.0, 0.9, 0.0)';
const DETAIL = select('detail', 'Detail', [['48', 'Light · 48 rows'], ['96', 'Fine · 96 rows'], ['144', 'Ultra · 144 rows']], '96');
const LANES = select('lanes', 'Sides', [['6', '6'], ['9', '9'], ['12', '12']], '9');
const stripShape = (c: EmitContext): MeshShape => ({ kind: 'strip', maxStrips: Number(c.v('count')), steps: Number(c.v('detail') ?? 96), lanes: Number(c.v('lanes') ?? 9) });

// ── Forms & Emitters ───────────────────────────────────────────────────
const forms: NodeDef[] = [
  {
    type: 'tide', label: 'Porcelain Courses', family: 'form',
    description: 'Nested elliptical rims flare in a traveling pressure wave, with a delayed ripple at the lip.',
    inputs: [], outputs: [{ key: 'out', label: 'Shells', type: 'strands' }],
    params: [int('count','Courses',8,90,36),num('flare','Opening',0,0.45,0.17),num('pace','Travel',0,3,0.72),
      num('edge','Rim width',0.005,0.055,0.022,0.001),num('lobes','Folds',1,9,3,1),DETAIL,LANES],
    shape: stripShape,
    strand: (c) => `let h = f32(strip) / max(1.0, f32(u.stripCount) - 1.0);
    let a = TAU * t;
    let phase0 = u.phase * ${c.n('pace')} - h * 4.8;
    let fold0 = a * round(${c.n('lobes')}) + h * 3.4;
    let pulse0 = pow(0.5 + 0.5 * cos(phase0 + 0.34 * sin(fold0)), 6.0);
    let ring0 = 0.34 + 0.21 * sin(PI * h) + 0.04 * cos(fold0)
        + ${c.n('flare')} * pulse0 + 0.012 * sin(phase0 * 4.0 + fold0);
    s.dir = vec3f(cos(a),0.0,sin(a));
    s.root = vec3f(0.0,0.17 + 1.48 * h,0.0);
    s.p = s.root + vec3f(ring0 * cos(a),0.035 * sin(fold0) + pulse0 * 0.07,0.76 * ring0 * sin(a));
    s.radius = ${c.n('edge')} * (0.91 + 0.09 * cos(fold0));
    s.glow = vec3f(0.34,0.095,0.019) * pulse0 * pulse0;`,
  },
  {
    type: 'ribbonArray', label: 'Ribbon / Cable Array', family: 'form',
    description: 'Strands that rise from a ring, line, grid, sphere or spiral: cables, foils, wires.',
    inputs: [], outputs: [{ key: 'out', label: 'Strands', type: 'strands' }],
    params: [int('count', 'Strands', 1, 2000, 120), select('layout', 'Layout', [['ring', 'Ring'], ['line', 'Line'], ['grid', 'Grid'], ['sphere', 'Sphere'], ['spiral', 'Spiral']]),
      num('length', 'Length (m)', 0.05, 3, 1.2), num('spread', 'Spread (m)', 0, 2, 0.5), num('radius', 'Thickness (mm)', 0.2, 40, 3, 0.1), num('flat', 'Foil', 0, 1, 0), DETAIL, LANES],
    shape: stripShape,
    strand: (c) => {
      const roots: Record<string, string> = {
        ring: 'let a = f * TAU;\n    s.root = vec3f(cos(a), 0.0, sin(a)) * spread + vec3f(0.0, 0.05, 0.0);',
        line: 's.root = vec3f((f - 0.5) * 2.0 * spread, 0.05, 0.0);',
        grid: 'let side = ceil(sqrt(n));\n    let g = vec2f(k % side, floor(k / side)) / max(side - 1.0, 1.0) - 0.5;\n    s.root = vec3f(g.x * 2.0 * spread, 0.05, g.y * 2.0 * spread);',
        sphere: `let y0 = f * 2.0 - 1.0;\n    let ring = sqrt(max(0.0, 1.0 - y0 * y0));\n    let a = k * 2.39996323;\n    s.dir = vec3f(cos(a) * ring, y0, sin(a) * ring);\n    s.root = ${HUB} + s.dir * spread;`,
        spiral: 'let a = k * 2.39996323;\n    s.root = vec3f(cos(a), 0.0, sin(a)) * sqrt(f) * spread + vec3f(0.0, 0.05, 0.0);',
      };
      return `let k = f32(strip);
    let n = max(f32(u.stripCount), 1.0);
    let f = (k + 0.5) / n;
    let spread = ${c.n('spread')};
    ${roots[String(c.v('layout'))] ?? roots.ring}
    s.p = s.root + s.dir * t * ${c.n('length')};
    s.radius = ${c.n('radius')} * 0.001;
    s.flat = ${c.n('flat')};`;
    },
  },
  {
    type: 'catenary', label: 'Hanging Cables', family: 'form',
    description: 'Cables slung between two rails, sagging in catenary curves.',
    inputs: [], outputs: [{ key: 'out', label: 'Strands', type: 'strands' }],
    params: [int('count', 'Cables', 1, 1000, 40), num('span', 'Span (m)', 0.2, 4, 2.2), num('sag', 'Sag (m)', 0, 1.5, 0.35), num('height', 'Height (m)', 0.2, 3, 1.6), num('depth', 'Depth (m)', 0, 2, 0.8), num('radius', 'Thickness (mm)', 0.2, 30, 2.5, 0.1), DETAIL, LANES],
    shape: stripShape,
    strand: (c) => `let f = (f32(strip) + 0.5) / max(f32(u.stripCount), 1.0);
    let z = (f - 0.5) * ${c.n('depth')};
    let halfSpan = ${c.n('span')} * 0.5;
    s.root = vec3f(-halfSpan, ${c.n('height')}, z);
    s.dir = vec3f(1.0, 0.0, 0.0);
    let bow = (cosh(1.2) - cosh(2.4 * t - 1.2)) / (cosh(1.2) - 1.0);
    s.p = mix(s.root, vec3f(halfSpan, ${c.n('height')}, z), t) - vec3f(0.0, ${c.n('sag')} * bow, 0.0);
    s.radius = ${c.n('radius')} * 0.001;`,
  },
  {
    type: 'petals', label: 'Petal Fan', family: 'form',
    description: 'Flat foil petals opening from a hub, curling at the tips.',
    inputs: [], outputs: [{ key: 'out', label: 'Petals', type: 'strands' }],
    params: [int('count', 'Petals', 1, 600, 48), num('length', 'Length (m)', 0.05, 2, 0.7), num('open', 'Open', -1.5, 1.5, 0.3), num('curl', 'Curl', -2, 2, 0.6), num('width', 'Width (mm)', 1, 120, 28, 0.5), DETAIL, LANES],
    shape: stripShape,
    strand: (c) => `let k = f32(strip);
    let a = k * 2.39996323;
    let open = ${c.n('open')} + 0.4 * (fract(k * 0.618) - 0.5);
    s.dir = vec3f(cos(a) * cos(open), sin(open), sin(a) * cos(open));
    s.root = ${HUB};
    s.p = s.root + s.dir * t * ${c.n('length')} + vec3f(0.0, ${c.n('curl')} * t * t * ${c.n('length')} * 0.5, 0.0);
    s.radius = ${c.n('width')} * 0.001 * sin(PI * clamp(t, 0.02, 0.98));
    s.flat = 1.0;`,
  },
  {
    type: 'helix', label: 'Helix Coil', family: 'form',
    description: 'Strands wound in helices around the vertical axis.',
    inputs: [], outputs: [{ key: 'out', label: 'Coils', type: 'strands' }],
    params: [int('count', 'Coils', 1, 400, 6), num('turns', 'Turns', 0.1, 12, 3), num('radiusM', 'Radius (m)', 0.02, 2, 0.5), num('height', 'Height (m)', 0.1, 3, 1.6), num('radius', 'Thickness (mm)', 0.2, 40, 6, 0.1), DETAIL, LANES],
    shape: stripShape,
    strand: (c) => `let a = t * ${c.n('turns')} * TAU + f32(strip) * TAU / max(f32(u.stripCount), 1.0) + u.phase * 0.2;
    s.root = vec3f(${c.n('radiusM')}, 0.1, 0.0);
    s.p = vec3f(cos(a) * ${c.n('radiusM')}, 0.1 + t * ${c.n('height')}, sin(a) * ${c.n('radiusM')});
    s.dir = vec3f(0.0, 1.0, 0.0);
    s.radius = ${c.n('radius')} * 0.001;`,
  },
  {
    type: 'mirrorOrbs', label: 'Analytic Mirror Orbs', family: 'form',
    description: 'Polished spheres orbiting the center.',
    inputs: [], outputs: [{ key: 'out', label: 'Orbs', type: 'strands' }],
    params: [int('count', 'Orbs', 1, 400, 24), num('orbit', 'Orbit (m)', 0, 3, 1.1), num('size', 'Size (m)', 0.005, 0.5, 0.06, 0.005), num('speed', 'Speed', -3, 3, 0.4), select('detail', 'Detail', [['24', 'Light'], ['48', 'Fine']], '24'), select('lanes', 'Sides', [['12', '12'], ['18', '18']], '12')],
    shape: stripShape,
    strand: (c) => `let k = f32(strip);
    let a = k * 2.39996323 + u.phase * ${c.n('speed')};
    let y = 0.9 + (hashU(strip + 17u) - 0.5) * 0.9;
    s.root = vec3f(cos(a) * ${c.n('orbit')}, y, sin(a) * ${c.n('orbit')});
    let h = t * 2.0 - 1.0;
    s.p = s.root + vec3f(0.0, h * ${c.n('size')}, 0.0);
    s.radius = ${c.n('size')} * sqrt(max(0.0, 1.0 - h * h));`,
  },
  {
    type: 'blockGrid', label: 'Beveled Block Grid', family: 'form',
    description: 'A wall of blocks: brick bond, grid, louvers, hex or scattered.',
    inputs: [], outputs: [{ key: 'out', label: 'Blocks', type: 'blocks' }],
    params: [int('columns', 'Columns', 1, 120, 24), int('rows', 'Rows', 1, 80, 16), select('layout', 'Layout', [['brick', 'Brick'], ['grid', 'Grid'], ['louvers', 'Louvers'], ['hex', 'Hex'], ['scatter', 'Scatter']]),
      num('width', 'Width (m)', 0.2, 8, 3.2), num('height', 'Height (m)', 0.2, 5, 2), num('depth', 'Depth (m)', 0.01, 1, 0.12), num('gap', 'Gap', 0, 0.6, 0.06)],
    shape: (c) => ({ kind: 'blocks', maxStrips: Number(c.v('columns')) * Number(c.v('rows')), steps: 1, lanes: 1 }),
    block: (c) => {
      const cols = Math.max(1, Math.round(Number(c.v('columns'))));
      const layout = String(c.v('layout'));
      const shift = layout === 'brick' || layout === 'hex' ? 'select(0.0, 0.5, (index / ' + cols + 'u) % 2u == 1u)' : '0.0';
      const extra: Record<string, string> = {
        louvers: '\n    b.size.y = cell.y * 0.3;\n    b.rotation.x = 0.7;',
        hex: '\n    b.center.y *= 0.866;',
        scatter: '\n    b.center += vec3f(hashU(index) - 0.5, hashU(index + 3u) - 0.5, (hashU(index + 7u) - 0.5) * 4.0) * vec3f(cell, b.size.z);\n    b.rotation = vec3f(hashU(index + 9u), hashU(index + 4u), hashU(index + 5u)) * 0.6;',
      };
      return `let cols = ${cols}u;
    let rows = max(f32(u.stripCount) / f32(cols), 1.0);
    let cell = vec2f(${c.n('width')} / f32(cols), ${c.n('height')} / ceil(rows));
    let cr = vec2f(f32(index % cols) + ${shift}, f32(index / cols));
    b.center = vec3f((cr.x - f32(cols) * 0.5 + 0.5) * cell.x, 0.05 + (cr.y + 0.5) * cell.y, 0.0);
    b.size = vec3f(cell * (1.0 - ${c.n('gap')}), ${c.n('depth')});${extra[layout] ?? ''}
    b.root = b.center;`;
    },
  },
  {
    type: 'blockRing', label: 'Shard Ring', family: 'form',
    description: 'Thin tiles drifting on a ring around the center.',
    inputs: [], outputs: [{ key: 'out', label: 'Shards', type: 'blocks' }],
    params: [int('count', 'Shards', 1, 4000, 200), num('radiusM', 'Radius (m)', 0.1, 4, 1.1), num('spreadY', 'Height spread (m)', 0, 3, 1), num('size', 'Size (m)', 0.005, 0.6, 0.07, 0.005), num('speed', 'Speed', -3, 3, 0.2)],
    shape: (c) => ({ kind: 'blocks', maxStrips: Number(c.v('count')), steps: 1, lanes: 1 }),
    block: (c) => `let k = f32(index);
    let a = k * 2.39996323 + u.phase * ${c.n('speed')} * (0.6 + hashU(index));
    let r = ${c.n('radiusM')} * (0.85 + 0.3 * hashU(index + 11u));
    b.center = vec3f(cos(a) * r, 0.9 + (hashU(index + 5u) - 0.5) * ${c.n('spreadY')}, sin(a) * r);
    b.size = vec3f(1.0, 1.0, 0.07) * ${c.n('size')} * (0.6 + 0.8 * hashU(index + 2u));
    b.rotation = vec3f(u.phase * 0.6 + k, a + 1.2, k * 0.37);
    b.root = b.center;`,
  },
  {
    type: 'sdfShape', label: 'SDF Shape', family: 'form',
    description: 'An invisible distance field (sphere, torus, box, pillars, gyroid shell) for anchoring and pushing meshes.',
    inputs: [], outputs: [{ key: 'out', label: 'Field', type: 'field' }],
    params: [select('shape', 'Shape', [['sphere', 'Sphere'], ['torus', 'Torus'], ['box', 'Box'], ['pillars', 'Fluted pillars'], ['gyroid', 'Gyroid shell']]),
      num('size', 'Size (m)', 0.05, 3, 0.6), num('x', 'X', -3, 3, 0), num('y', 'Y', -1, 4, 0.9), num('z', 'Z', -3, 3, 0)],
    field: (c) => {
      const q = `(v - vec3f(${c.n('x')}, ${c.n('y')}, ${c.n('z')}))`;
      const r = c.n('size');
      switch (String(c.v('shape'))) {
        case 'torus': return `length(vec2f(length(${q}.xz) - ${r}, ${q}.y)) - ${r} * 0.25`;
        case 'box': return `length(max(abs(${q}) - vec3f(${r}), vec3f(0.0))) + min(max(abs(${q}).x, max(abs(${q}).y, abs(${q}).z)) - ${r}, 0.0)`;
        case 'pillars': return `max(length(vec2f(fract(${q}.x / (${r} * 0.8) + 0.5) - 0.5, ${q}.z / (${r} * 0.8))) * ${r} * 0.8 - ${r} * 0.18 + 0.01 * cos(12.0 * atan2(${q}.z, ${q}.x)), abs(${q}.y) - ${r} * 1.5)`;
        case 'gyroid': return `max(length(${q}) - ${r}, abs(dot(sin(${q} * 9.0 / ${r}), cos(${q}.zxy * 9.0 / ${r}))) * ${r} / 14.0 - 0.01)`;
        default: return `length(${q}) - ${r}`;
      }
    },
  },
  {
    type: 'sdfCombine', label: 'SDF Combine', family: 'form',
    description: 'Blend two fields: smooth union, subtract or intersect.',
    inputs: [{ key: 'a', label: 'Field A', type: 'field' }, { key: 'b', label: 'Field B', type: 'field' }], outputs: [{ key: 'out', label: 'Field', type: 'field' }],
    params: [select('mode', 'Mode', [['union', 'Smooth union'], ['subtract', 'Subtract'], ['intersect', 'Intersect']]), num('k', 'Blend (m)', 0, 0.5, 0.1)],
    field: (c, f) => {
      const a = f.a ? `${f.a}(v)` : '1e3';
      const b = f.b ? `${f.b}(v)` : '1e3';
      if (c.v('mode') === 'subtract') return `-smin(-(${a}), ${b}, ${c.n('k')})`;
      if (c.v('mode') === 'intersect') return `-smin(-(${a}), -(${b}), ${c.n('k')})`;
      return `smin(${a}, ${b}, ${c.n('k')})`;
    },
  },
  {
    type: 'customWgsl', label: 'Custom WGSL', family: 'form',
    description: 'Your own WGSL step. Strips: change s.p, s.radius, s.glow, s.flat (with strip, t). Blocks: change b.center, b.size, b.rotation, b.glow (with index). The pins a and k are numbers you can wire.',
    inputs: GEO_IN, outputs: GEO_OUT,
    params: [num('a', 'a', -10, 10, 0.5), num('k', 'k', -10, 10, 1), { key: 'code', label: 'Code', kind: 'code', default: 's.p.y += a * sin(t * TAU * k + u.phase) * t;' }],
    strand: (c) => `let a = ${c.n('a')};\n    let k = ${c.n('k')};\n    ${String(c.v('code'))}`,
    block: (c) => `let a = ${c.n('a')};\n    let k = ${c.n('k')};\n    ${String(c.v('code'))}`,
  },
];

// ── Deformers & Physics ────────────────────────────────────────────────
const deformers: NodeDef[] = [
  {
    type: 'anchor', label: 'SDF Surface Anchor', family: 'deform',
    description: 'Locks each strand\'s root (or each block) onto a field\'s surface, such as the glass core.',
    inputs: [...GEO_IN, FIELD_IN], outputs: GEO_OUT, params: [num('strength', 'Strength', 0, 1, 1)],
    strand: (c) => `let moved = (anchorToField(s.root) - s.root) * ${c.n('strength')};\n    s.p += moved;\n    s.root += moved;\n    s.dir = normalize(mix(s.dir, fieldNormal(s.root), ${c.n('strength')}));`,
    block: (c) => `b.center = mix(b.center, anchorToField(b.center), ${c.n('strength')});`,
  },
  {
    type: 'curl', label: 'Curl Noise Flow', family: 'deform',
    description: 'Organic, swirling flow that grows toward the tips.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('amount', 'Amount (m)', 0, 1, 0.08), num('scale', 'Scale', 0.1, 10, 1.6), num('speed', 'Speed', 0, 3, 0.2)],
    strand: (c) => `s.p += curl3(s.p * ${c.n('scale')} + vec3f(0.0, u.phase * ${c.n('speed')}, 0.0)) * ${c.n('amount')} * t;`,
    block: (c) => `b.center += curl3(b.center * ${c.n('scale')} + vec3f(0.0, u.phase * ${c.n('speed')}, 0.0)) * ${c.n('amount')};`,
  },
  {
    type: 'standingWave', label: 'Standing-Wave Harmonics', family: 'deform',
    description: 'Strings vibrate in a harmonic mode; walls ripple in rows.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('mode', 'Mode', 1, 9, 3, 1), num('amplitude', 'Amplitude (m)', 0, 0.5, 0.04), num('speed', 'Speed', 0, 12, 4)],
    strand: (c) => `let side = normalize(cross(s.dir, vec3f(0.0, 0.0, 1.0)) + vec3f(1e-4, 0.0, 0.0));\n    s.p += side * sin(round(${c.n('mode')}) * PI * t) * sin(u.phase * ${c.n('speed')} + f32(strip) * 0.37) * ${c.n('amplitude')};`,
    block: (c) => `b.center.z += sin(b.center.x * ${c.n('mode')} * 2.0 + u.phase * ${c.n('speed')}) * ${c.n('amplitude')};`,
  },
  {
    type: 'radialWave', label: 'Radial / Golden-Ratio Wave', family: 'deform',
    description: 'Rings of motion spreading out from the center.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('amplitude', 'Amplitude (m)', 0, 0.6, 0.08), num('frequency', 'Frequency', 0.1, 20, 4), num('speed', 'Speed', -6, 6, 1.6)],
    strand: (c) => `s.p.y += sin(length(s.p.xz) * ${c.n('frequency')} - u.phase * ${c.n('speed')}) * ${c.n('amplitude')} * t;`,
    block: (c) => `b.center.z += sin(length(b.center.xy - vec2f(0.0, 1.0)) * ${c.n('frequency')} - u.phase * ${c.n('speed')}) * ${c.n('amplitude')};`,
  },
  {
    type: 'twist', label: 'Twist', family: 'deform',
    description: 'Twists everything about the vertical axis, more the higher it is.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('amount', 'Turns per meter', -6, 6, 1)],
    strand: (c) => `s.p = rotY(s.p, ${c.n('amount')} * s.p.y);`,
    block: (c) => `let tw = ${c.n('amount')} * b.center.y;\n    b.center = rotY(b.center, tw);\n    b.rotation.y += tw;`,
  },
  {
    type: 'bend', label: 'Bend', family: 'deform',
    description: 'Bends the form sideways along its height.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('amount', 'Amount', -3, 3, 0.4)],
    strand: (c) => `s.p = rotZ(s.p, ${c.n('amount')} * s.p.y * 0.3);`,
    block: (c) => `let bendA = ${c.n('amount')} * b.center.y * 0.3;\n    b.center = rotZ(b.center, bendA);\n    b.rotation.z += bendA;`,
  },
  {
    type: 'radialClone', label: 'Mirror / Radial Clone', family: 'deform',
    description: 'Splits the strands or blocks into copies turned evenly around the center.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [int('copies', 'Copies', 2, 16, 4)],
    strand: (c) => `let turn = f32(strip % ${Math.round(Number(c.v('copies')))}u) * TAU / ${Number(c.v('copies')).toFixed(1)};\n    s.p = ${HUB} + rotY(s.p - ${HUB}, turn);\n    s.root = ${HUB} + rotY(s.root - ${HUB}, turn);\n    s.dir = rotY(s.dir, turn);`,
    block: (c) => `let turn = f32(index % ${Math.round(Number(c.v('copies')))}u) * TAU / ${Number(c.v('copies')).toFixed(1)};\n    b.center = ${HUB} + rotY(b.center - ${HUB}, turn);\n    b.rotation.y += turn;`,
  },
  {
    type: 'shatter', label: 'Tectonic Shatter & Cleave', family: 'deform',
    description: 'Breaks the form apart as Fracture (memory) builds, and lets it reassemble.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('amount', 'Distance (m)', 0, 2, 0.4), num('spin', 'Spin', 0, 3, 1)],
    strand: (c) => `s.p += normalize(s.p - ${HUB} + vec3f(1e-4)) * u.released * ${c.n('amount')} * t * hashU(strip);`,
    block: (c) => `let away = normalize(b.center - ${HUB} + vec3f(1e-4));\n    let crack = u.released * ${c.n('amount')};\n    b.center += away * crack * (0.3 + hashU(index));\n    b.rotation += vec3f(hashU(index + 1u), hashU(index + 2u), hashU(index + 3u)) * crack * ${c.n('spin')} * 6.0;`,
  },
  {
    type: 'perimeterLock', label: 'Perimeter Lock', family: 'deform',
    description: 'Keeps everything inside a frame, for mapping onto a wall or window.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('width', 'Width (m)', 0.1, 10, 3.2), num('bottom', 'Bottom (m)', -1, 3, 0), num('top', 'Top (m)', 0, 6, 2.2)],
    strand: (c) => `s.p = vec3f(clamp(s.p.x, -${c.n('width')} * 0.5, ${c.n('width')} * 0.5), clamp(s.p.y, ${c.n('bottom')}, ${c.n('top')}), s.p.z);`,
    block: (c) => `b.center = vec3f(clamp(b.center.x, -${c.n('width')} * 0.5, ${c.n('width')} * 0.5), clamp(b.center.y, ${c.n('bottom')}, ${c.n('top')}), b.center.z);`,
  },
  {
    type: 'gravity', label: 'Droop & Collapse', family: 'deform',
    description: 'Strands droop toward the tips; blocks fall as Fracture builds and stack on the floor.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('sag', 'Sag (m)', 0, 2, 0.25)],
    strand: (c) => `s.p.y -= ${c.n('sag')} * t * t;`,
    block: (c) => `b.center.y = max(b.center.y - ${c.n('sag')} * u.released * (1.0 + 3.0 * hashU(index + 13u)), b.size.y * 0.5);`,
  },
  {
    type: 'transform', label: 'Move / Scale / Turn', family: 'deform',
    description: 'Places the mesh: offset, uniform scale and turn about the vertical axis.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('x', 'X (m)', -5, 5, 0), num('y', 'Y (m)', -3, 5, 0), num('z', 'Z (m)', -5, 5, 0), num('scale', 'Scale', 0.05, 5, 1), num('turn', 'Turn (rad)', -6.28, 6.28, 0)],
    strand: (c) => `s.p = rotY(s.p * ${c.n('scale')}, ${c.n('turn')}) + vec3f(${c.n('x')}, ${c.n('y')}, ${c.n('z')});\n    s.root = rotY(s.root * ${c.n('scale')}, ${c.n('turn')}) + vec3f(${c.n('x')}, ${c.n('y')}, ${c.n('z')});\n    s.radius *= ${c.n('scale')};`,
    block: (c) => `b.center = rotY(b.center * ${c.n('scale')}, ${c.n('turn')}) + vec3f(${c.n('x')}, ${c.n('y')}, ${c.n('z')});\n    b.size *= ${c.n('scale')};\n    b.rotation.y += ${c.n('turn')};`,
  },
  {
    type: 'fieldRepel', label: 'Field Repel', family: 'deform',
    description: 'Pushes the mesh out of a field, along its surface normal.',
    inputs: [...GEO_IN, FIELD_IN], outputs: GEO_OUT, params: [num('strength', 'Push (m)', 0, 2, 0.35), num('reach', 'Reach (m)', 0.01, 2, 0.3)],
    strand: (c) => `let rd = apparitionField(s.p, u.core);\n    s.p += fieldNormal(s.p) * clamp(1.0 - rd / ${c.n('reach')}, 0.0, 1.0) * ${c.n('strength')};`,
    block: (c) => `let rd = apparitionField(b.center, u.core);\n    let push = clamp(1.0 - rd / ${c.n('reach')}, 0.0, 1.0);\n    b.center += fieldNormal(b.center) * push * ${c.n('strength')};\n    b.rotation.x += push * hashU(index) * 1.2;`,
  },
  {
    type: 'taper', label: 'Taper & Thickness', family: 'deform',
    description: 'Thins strands toward the tips; scales blocks.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('thickness', 'Thickness', 0, 4, 1), num('tip', 'Tip', 0, 1, 0.2)],
    strand: (c) => `s.radius *= ${c.n('thickness')} * mix(1.0, ${c.n('tip')}, t);`,
    block: (c) => `b.size *= ${c.n('thickness')};`,
  },
  {
    type: 'kickBurst', label: 'Kick Burst', family: 'deform',
    description: 'Throws the mesh outward on every kick drum.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('amount', 'Distance (m)', 0, 1, 0.12)],
    strand: (c) => `s.p += s.dir * kick() * ${c.n('amount')} * t;`,
    block: (c) => `b.center += normalize(b.center - ${HUB} + vec3f(1e-4)) * kick() * ${c.n('amount')};`,
  },
];

// ── Materials, Lights & Optics ─────────────────────────────────────────
const looks: NodeDef[] = [
  {
    type: 'pbrMetal', label: 'PBR Metal / Stone', family: 'look',
    description: 'The surface: base color, metal, roughness, clear coat and glow strength.',
    inputs: [], outputs: [{ key: 'out', label: 'Material', type: 'material' }],
    params: [color('albedo', 'Base color', [184, 188, 196]), num('metallic', 'Metallic', 0, 1, 1), num('roughness', 'Roughness', 0.02, 1, 0.1), num('clearcoat', 'Clear coat', 0, 1, 0.3), num('glow', 'Glow', 0, 40, 4, 0.1)],
    material: (c) => ({ albedo: c.mc('albedo') as never, metallic: c.m('metallic'), roughness: c.m('roughness'), clearcoat: c.m('clearcoat'), glow: c.m('glow') }),
  },
  {
    type: 'glassCore', label: 'Refractive Glass', family: 'look',
    description: 'The engine\'s refractive glass core: gyroid, blobs or octahedral fractal. Its field anchors strands.',
    inputs: [], outputs: [{ key: 'out', label: 'Glass', type: 'glass' }, { key: 'field', label: 'Field', type: 'field' }],
    params: [select('core', 'Form', [['lattice', 'Gyroid'], ['blobs', 'Blobs'], ['fold', 'Octahedral fractal']]), num('ior', 'IOR', 1, 2.4, 1.49), num('dispersion', 'Dispersion', 0, 0.1, 0.016, 0.001), num('frost', 'Frost', 0, 1, 0.035, 0.005), num('rotation', 'Rotation', -2, 2, 0.4), num('evolution', 'Evolution', 0, 1, 0.6)],
    glass: (c) => ({ enabled: true, core: String(c.v('core')) as never, ior: c.m('ior'), dispersion: c.m('dispersion'), frost: c.m('frost'), rotation: c.m('rotation'), evolution: c.m('evolution'), backdrop: 'black' }),
    field: () => 'glassField(v)',
  },
  {
    type: 'glowPulse', label: 'Inner Reveal Glow', family: 'look',
    description: 'Pulses of light traveling up each strand, or breathing through blocks.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [color('color', 'Color', [255, 170, 60]), num('speed', 'Speed', 0, 4, 0.25), num('sharpness', 'Sharpness', 1, 80, 22, 1), num('gain', 'Gain', 0, 4, 1)],
    strand: (c) => `s.glow += ${c.col('color')} * exp(-abs(t - fract(u.phase * ${c.n('speed')} + hashU(strip + 3u))) * ${c.n('sharpness')}) * ${c.n('gain')};`,
    block: (c) => `b.glow += ${c.col('color')} * (0.5 + 0.5 * sin(u.phase * ${c.n('speed')} * TAU + f32(index) * 0.7)) * ${c.n('gain')};`,
  },
  {
    type: 'emissionTint', label: 'Emission Tint', family: 'look',
    description: 'A steady glow color over the whole mesh.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [color('color', 'Color', [80, 200, 255]), num('amount', 'Amount', 0, 1, 0.08)],
    strand: (c) => `s.glow += ${c.col('color')} * ${c.n('amount')};`,
    block: (c) => `b.glow += ${c.col('color')} * ${c.n('amount')};`,
  },
  {
    type: 'spotlight', label: 'Spotlight', family: 'look',
    description: 'A shadow-casting spotlight aimed at the sculpture.',
    inputs: [], outputs: [{ key: 'out', label: 'Light', type: 'light' }],
    params: [num('x', 'X (m)', -6, 6, -2), num('y', 'Height (m)', 0, 8, 3.9), num('z', 'Z (m)', -6, 6, 1.4), color('color', 'Color', [255, 240, 212]), num('intensity', 'Power', 0, 6000, 1100, 10), num('angle', 'Cone (rad)', 0.05, 1.4, 0.47)],
    light: (c) => ({ position: [Number(c.v('x')), Number(c.v('y')), Number(c.v('z'))], color: (c.v('color') as number[]).map((x) => Math.pow(x / 255, 2.2)) as [number, number, number], intensity: c.m('intensity'), angle: Number(c.v('angle')) }),
  },
  {
    type: 'rimLight', label: 'Rim Light', family: 'look',
    description: 'A cool light from behind that outlines the edges.',
    inputs: [], outputs: [{ key: 'out', label: 'Light', type: 'light' }],
    params: [color('color', 'Color', [163, 207, 255]), num('intensity', 'Power', 0, 6000, 1500, 10)],
    light: (c) => ({ position: [1.8, 2.6, -2.3], color: (c.v('color') as number[]).map((x) => Math.pow(x / 255, 2.2)) as [number, number, number], intensity: c.m('intensity'), angle: 0.47 }),
  },
  {
    type: 'smoke', label: 'Haze', family: 'look',
    description: 'Haze in the air that catches the light beams.',
    inputs: [], outputs: [{ key: 'out', label: 'Smoke', type: 'smoke' }], params: [num('haze', 'Haze', 0, 0.15, 0.012, 0.001)],
    smoke: (c) => Number(c.v('haze')),
  },
  {
    type: 'pelagic', label: 'Mercurial Life', family: 'form',
    description: 'Liquid mirrors, tendril creatures and optional glowing plants. Connect to Life and frame with the stage camera.',
    inputs: [], outputs: [{ key: 'out', label: 'Life', type: 'pelagic' }],
    params: [num('scale','Body scale',0.2,2.5,1),num('lifeSpeed','Life speed',0,4,1),
      int('mirrors','Mercury bodies',0,128,64),int('medusae','Tendril creatures',0,48,24),
      num('travelSpeed','Travel speed (m/s)',0,8,2.2),num('fusion','Liquid fusion',0,1,0.89),
      num('glassShare','Glass fraction',0,1,0.23),int('crystals','Prisms / orbital knots',0,96,40),
      num('water','Surface light',0,2,1),int('space','Outer space',0,1,0),
      int('hue','Hue shift',0,360,0),num('spectrum','Color spread',0,1,0.78),
      num('electric','Electric glow',0,3,1.24),num('shadow','Shadow depth',0,1,0.82),
      num('turbulence','Turbulence',0,2,0.68),num('noiseScale','Noise scale',0.1,3,1),
      num('audioDrive','Audio drive',0,3,1.55),num('bassForce','Bass fusion',0,2,1),
      num('impact','Beat impact',0,2,1),num('spark','Treble sparks',0,2,1),
      num('release','Release (s)',0.08,3,0.65),
      num('filament','Tendril length',0.1,3,1),num('thickness','Tendril width',0.1,4,1),
      num('scaleVariety','Scale variety',0,1,0.65),num('headVariety','Head variety',0,1,1),
      num('tendrilFlow','Tendril flow',0,2,1),int('plants','Plant clusters',0,64,0),
      num('plantHeight','Plant height',0.1,3,1),num('plantGlow','Plant glow',0,3,1.2),
      num('anemoneGlow','Anemone glow',0,3,1.1),int('seed','World seed',0,65535,407)],
  },
  {
    type: 'school', label: 'Ray School', family: 'world',
    description: 'Banking schools of winged rays. Connect Plankton to see the wake.',
    inputs: [], outputs: [{ key: 'out', label: 'School', type: 'school' }],
    params: [int('rays','School size',0,256,96),num('wakeStrength','Wake impulse',0,3,1.1)],
  },
  {
    type: 'plankton', label: 'Plankton Swarm', family: 'world',
    description: 'Pair with Mercurial Life to connect drifting particles with electric filaments.',
    inputs: [], outputs: [{ key: 'out', label: 'Particles', type: 'plankton' }],
    params: [num('flow','Current speed',0,3,0.24),num('grains','Particle count',0,1000000,160000,10000),
      num('size','Particle radius',0.001,0.03,0.006,0.001),
      int('nodes','Linked particles',0,1536,640),num('reach','Connection radius',0.2,4,1.7),
      num('lineWidth','Line thickness',0.1,4,1)],
  },
  {
    type: 'thermocline', label: 'Thermocline Splats', family: 'world',
    description: 'Two braided currents of elongated Gaussian splats with live curl deformation.',
    inputs: [], outputs: [{ key: 'out', label: 'Splats', type: 'thermocline' }],
    params: [num('gain','Splat brightness',0,4,0.85),num('curl','Splat curl',0,0.5,0.24)],
  },
  {
    type: 'fluidSmoke', label: 'Volumetric Smoke', family: 'look',
    description: 'Simulated smoke driven by lift and swirl. Connect to Fluid on Output.',
    inputs: [], outputs: [{ key: 'out', label: 'Fluid', type: 'fluid' }],
    params: [num('density','Density',0,3,0.75),num('lift','Lift',-1.5,1.5,0.48),num('swirl','Swirl',-3,3,1.15),
      ...worldSettings('smokeSpeed', 'smokeWind', 'smokeTurbulence', 'smokeWrap', 'smokeLife', 'smokeWidth',
        'smokeX', 'smokeY', 'smokeZ'), color('smokeTint', 'Smoke tint', [189, 211, 244])],
  },
  {
    type: 'camera', label: 'Cinema Camera Rig', family: 'look',
    description: 'Where the camera stands and its lens: focal length, focus, aperture, bloom, exposure.',
    inputs: [], outputs: [{ key: 'out', label: 'Camera', type: 'camera' }],
    params: [num('orbit', 'Orbit', -3.14, 3.14, 0.2), num('distance', 'Distance (m)', 0.5, 12, 3.3), num('height', 'Height (m)', -2, 4, 0.25), num('targetY', 'Look at height (m)', 0, 3, 0.85), num('lens', 'Lens (mm)', 18, 120, 50, 1), num('focus', 'Focus (m)', 0.5, 12, 3.2), num('fStop', 'Aperture (f)', 0.7, 16, 3.2, 0.1), num('bloom', 'Bloom', 0, 0.6, 0.04), num('exposure', 'Exposure', 0.1, 3, 1)],
    camera: (c) => Object.fromEntries(['orbit', 'distance', 'height', 'targetY', 'lens', 'focus', 'fStop', 'bloom', 'exposure'].map((k) => [k, Number(c.v(k))])),
  },
];

// ── Signals & Live Control ─────────────────────────────────────────────
const scalarOut = (key: string, label: string): PortDef => ({ key, label, type: 'scalar' });
const signals: NodeDef[] = [
  {
    type: 'audioBands', label: 'Audio Bands', family: 'signal', description: 'The music\'s level and bass, mid and high bands, 0 to 1.',
    inputs: [], outputs: [scalarOut('level', 'Level'), scalarOut('bass', 'Bass'), scalarOut('mid', 'Mid'), scalarOut('high', 'High')],
    params: [num('gain', 'Gain', 0, 4, 1)],
    signal: (c, port) => `(u.audio.${({ level: 'x', bass: 'y', mid: 'z', high: 'w' } as Record<string, string>)[port] ?? 'x'} * ${c.n('gain')})`,
  },
  {
    type: 'kickSnare', label: 'Kick & Snare', family: 'signal', description: 'Drum hits: each jumps to 1 on a hit and falls away.',
    inputs: [], outputs: [scalarOut('kick', 'Kick'), scalarOut('snare', 'Snare')], params: [num('gain', 'Gain', 0, 4, 1)],
    signal: (c, port) => `(${port === 'snare' ? 'snare()' : 'kick()'} * ${c.n('gain')})`,
  },
  {
    type: 'memory', label: 'Asymmetric Memory', family: 'signal',
    description: 'Strain that rises fast and releases slowly, and fracture that remembers: the system\'s motion. Pressure and Fracture can follow a control.',
    inputs: [], outputs: [scalarOut('strain', 'Strain'), scalarOut('released', 'Fracture'), scalarOut('phase', 'Phase')],
    params: [num('speed', 'Speed', 0, 4, 1), num('pressure', 'Pressure', 0, 1, 0.3), num('fracture', 'Fracture', 0, 1, 0.3), num('memory', 'Memory', 0, 1, 0.5), num('regrowth', 'Regrowth', 0, 1, 0.5)],
    signal: (_c, port) => (port === 'released' ? 'u.released' : port === 'phase' ? 'u.phase' : 'u.strain'),
    motion: (c) => ({ speed: c.m('speed'), pressure: c.m('pressure'), fracture: c.m('fracture'), memory: c.m('memory'), regrowth: c.m('regrowth') }),
  },
  {
    type: 'lfo', label: 'LFO', family: 'signal', description: 'A repeating wave: sine, triangle, saw or square.',
    inputs: [], outputs: [scalarOut('out', 'Value')],
    params: [select('shape', 'Shape', [['sine', 'Sine'], ['triangle', 'Triangle'], ['saw', 'Saw'], ['square', 'Square']]), num('rate', 'Rate (Hz)', 0, 8, 0.25), num('depth', 'Depth', 0, 4, 1), num('offset', 'Offset', -4, 4, 0)],
    signal: (c) => {
      const ph = `fract(u.time * ${c.n('rate')})`;
      const w: Record<string, string> = { sine: `sin(${ph} * TAU)`, triangle: `(abs(${ph} * 2.0 - 1.0) * 2.0 - 1.0)`, saw: `(${ph} * 2.0 - 1.0)`, square: `select(-1.0, 1.0, ${ph} < 0.5)` };
      return `(${c.n('offset')} + ${c.n('depth')} * ${w[String(c.v('shape'))] ?? w.sine})`;
    },
  },
  {
    type: 'beatEnvelope', label: 'Beat Envelope', family: 'signal', description: 'Peaks on each beat of the tempo and decays before the next.',
    inputs: [], outputs: [scalarOut('out', 'Value')], params: [num('decay', 'Decay', 0.5, 20, 5)],
    signal: (c) => `exp(-u.transients.z * ${c.n('decay')})`,
  },
  {
    type: 'touch', label: 'Touch Stage (Conduct)', family: 'signal', description: 'A finger on the iPad Touch Stage or the mouse: position and pressure.',
    inputs: [], outputs: [scalarOut('x', 'X'), scalarOut('y', 'Y'), scalarOut('strength', 'Pressure')],
    params: [select('finger', 'Finger', [['0', '1'], ['1', '2'], ['2', '3'], ['3', '4']])],
    signal: (c, port) => `u.conduct[${Number(c.v('finger')) | 0}].${port === 'x' ? 'x' : port === 'y' ? 'y' : 'w'}`,
  },
  {
    type: 'time', label: 'Time', family: 'signal', description: 'Seconds since start, and the motion phase (time at the system\'s speed).',
    inputs: [], outputs: [scalarOut('time', 'Seconds'), scalarOut('phase', 'Phase')], params: [],
    signal: (_c, port) => (port === 'phase' ? 'u.phase' : 'u.time'),
  },
  {
    type: 'strandCoords', label: 'Strand Coordinates', family: 'signal', description: 'Where a point is: along its strand (0 root, 1 tip), which strand, and a random number per strand.',
    inputs: [], outputs: [scalarOut('along', 'Along'), scalarOut('index', 'Index'), scalarOut('fraction', 'Index 0-1'), scalarOut('random', 'Random')], params: [],
    signal: (_c, port) => ({ along: 't', index: 'f32(strip)', fraction: '(f32(strip) / max(f32(u.stripCount) - 1.0, 1.0))', random: 'hashU(strip + 101u)' } as Record<string, string>)[port] ?? 't',
  },
  {
    type: 'math', label: 'Math', family: 'signal', description: 'Combine two values: add, subtract, multiply, min, max or mix.',
    inputs: [], outputs: [scalarOut('out', 'Value')],
    params: [select('op', 'Operation', [['add', 'Add'], ['subtract', 'Subtract'], ['multiply', 'Multiply'], ['min', 'Min'], ['max', 'Max'], ['mix', 'Mix']], 'multiply'), num('a', 'A', -10, 10, 1), num('b', 'B', -10, 10, 1), num('mixT', 'Mix amount', 0, 1, 0.5)],
    signal: (c) => {
      const [a, b] = [c.n('a'), c.n('b')];
      const ops: Record<string, string> = { add: `(${a} + ${b})`, subtract: `(${a} - ${b})`, multiply: `(${a} * ${b})`, min: `min(${a}, ${b})`, max: `max(${a}, ${b})`, mix: `mix(${a}, ${b}, ${c.n('mixT')})` };
      return ops[String(c.v('op'))] ?? ops.multiply;
    },
  },
  {
    type: 'remap', label: 'Remap', family: 'signal', description: 'Maps a value from one range to another, clamped.',
    inputs: [], outputs: [scalarOut('out', 'Value')],
    params: [num('in', 'Input', -10, 10, 0), num('inMin', 'From min', -10, 10, 0), num('inMax', 'From max', -10, 10, 1), num('outMin', 'To min', -10, 10, 0), num('outMax', 'To max', -10, 10, 1)],
    signal: (c) => `mix(${c.n('outMin')}, ${c.n('outMax')}, clamp((${c.n('in')} - ${c.n('inMin')}) / max(${c.n('inMax')} - ${c.n('inMin')}, 1e-5), 0.0, 1.0))`,
  },
  {
    type: 'expose', label: 'Expose Control', family: 'signal',
    description: 'A slider on the layer: it appears in the inspector and can be mapped to MIDI, audio and the Timeline.',
    inputs: [], outputs: [scalarOut('out', 'Value')],
    params: [{ key: 'name', label: 'Name', kind: 'text', default: 'Amount' }, { key: 'group', label: 'Group', kind: 'text', default: 'Controls' }, num('min', 'Min', -1000, 1000, 0), num('max', 'Max', -1000, 1000, 1), num('default', 'Default', -1000, 1000, 0.5)],
    signal: (c) => `param(${c.slot()}u)`,
  },
  {
    type: 'colorControl', label: 'Color Control', family: 'signal',
    description: 'A color picker on the layer, for glows and materials.',
    inputs: [], outputs: [{ key: 'out', label: 'Color', type: 'color' }],
    params: [{ key: 'name', label: 'Name', kind: 'text', default: 'Color' }, { key: 'group', label: 'Group', kind: 'text', default: 'Color' }, color('default', 'Default', [255, 160, 60])],
    signal: (c) => `paramColor(${c.slot()}u)`,
  },
  {
    type: 'midiCc', label: 'MIDI / OSC Control', family: 'signal',
    description: 'A control meant for a MIDI knob or OSC address: map it with MIDI learn on the layer.',
    inputs: [], outputs: [scalarOut('out', 'Value')],
    params: [{ key: 'name', label: 'Name', kind: 'text', default: 'Knob' }, { key: 'group', label: 'Group', kind: 'text', default: 'MIDI' }, num('min', 'Min', -1000, 1000, 0), num('max', 'Max', -1000, 1000, 1), num('default', 'Default', -1000, 1000, 0)],
    signal: (c) => `param(${c.slot()}u)`,
  },
];

// ── Output ─────────────────────────────────────────────────────────────
const output: NodeDef = {
  type: 'output', label: 'Apparition Output', family: 'output',
  description: 'What the system renders: up to two meshes with their materials, the glass core, lights, camera and smoke.',
  inputs: [
    { key: 'meshA', label: 'Mesh 1', type: 'geo' }, { key: 'materialA', label: 'Material 1', type: 'material' },
    { key: 'meshB', label: 'Mesh 2', type: 'geo' }, { key: 'materialB', label: 'Material 2', type: 'material' },
    { key: 'glass', label: 'Glass', type: 'glass' }, { key: 'lights', label: 'Lights', type: 'light', multi: true },
    { key: 'pelagic', label: 'Life', type: 'pelagic' }, { key: 'school', label: 'School', type: 'school' },
    { key: 'plankton', label: 'Particles', type: 'plankton' }, { key: 'thermocline', label: 'Splats', type: 'thermocline' },
    { key: 'camera', label: 'Camera', type: 'camera' }, { key: 'smoke', label: 'Haze', type: 'smoke' }, { key:'fluid',label:'Fluid',type:'fluid' },
  ],
  outputs: [], params: [],
};

// Keep the ranges, units and defaults of the native Specter. Counts live in
// the inspector and can also be published to the layer like other integers.
function worldSettings(...keys: string[]): ParamDef[] {
  return keys.map(key => {
    const c = mercurialControls.find(c => c.key === key);
    if (c?.kind !== 'slider') throw new Error('Missing Mercurial slider ' + key);
    return c.step === 1 && key !== 'hue'
      ? int(key, c.label, c.min, c.max, c.default)
      : num(key, c.label, c.min, c.max, c.default, c.step);
  });
}

const socket = (key: PortType, label: string): PortDef => ({ key, type: key, label });
const part = (type: PortType, label: string, description: string, params: ParamDef[], inputs: PortDef[] = []): NodeDef =>
  ({ type, label, description, family: 'world', inputs, outputs: [{ key: 'out', label, type }], params });

const worlds: NodeDef[] = [
  {
    type: 'world', label: 'Mercurial World', family: 'world',
    description: 'Connect to Life for endless flight. Wire in populations, color and sound. Add a Cinema Camera Rig to frame a fixed view.',
    inputs: [socket('mercury', 'Mercury'), socket('creatures', 'Creatures'), socket('relics', 'Relics'),
      socket('garden', 'Garden'), socket('palette', 'Palette'), socket('response', 'Sound'), socket('flight', 'Flight'), socket('coating', 'Surface')],
    outputs: [{ key: 'out', label: 'Life', type: 'pelagic' }],
    params: [select('space', 'Environment', [['0', 'Underwater'], ['1', 'Outer space']]),
      ...worldSettings('travelSpeed', 'turbulence', 'scaleVariety', 'scale', 'lifeSpeed', 'noiseScale', 'loopPeriod', 'seed')],
  },
  part('coating', 'World Surface', 'Choose a finish, coating, reflections and render quality for the whole world.',
    apparitionControls.map((c): ParamDef => {
      if (c.kind === 'slider') return num(c.key, c.label, c.min, c.max, c.default, c.step);
      if (c.kind === 'select') return select(c.key, c.label, c.options.map(o => [o.value, o.label]), c.default);
      if (c.kind === 'color') return color(c.key, c.label, [...c.default]);
      if (c.kind === 'toggle') return { key: c.key, label: c.label, kind: 'toggle', default: c.default };
      throw new Error('Unsupported world surface setting ' + c.key);
    })),
  part('flight', 'Flight Camera', 'Follow the passage, recall a view or fly free. A Cinema Camera Rig on Output takes priority.',
    [select('flightMode', 'Flight mode', [['0','Endless passage'], ['1','Free flight'], ['2','Camera recall']]),
      ...worldSettings('lens', 'focus', 'iris', 'cameraRoll', 'exposure'),
      num('bloom', 'Bloom', 0, 0.6, 0.095, 0.005), ...worldSettings('bankStrength'),
      select('recallSlot', 'Saved view', [['0','Passage flank'], ['1','Western shoal'], ['2','Deep drift'], ['3','Overhead']]),
      ...worldSettings('freeX', 'freeY', 'freeZ', 'freeYaw', 'freePitch')]),
  part('mercury', 'Liquid Mercury', 'Colliding mirror bodies with glass inclusions and incandescent seams.',
    worldSettings('fusion', 'glassShare', 'mirrors', 'lavaGlow')),
  part('creatures', 'Tendril Creatures', 'Choose a head form and blend in other species. Attach Flowing Tendrils to sculpt the motion.',
    [select('species', 'Head shape', SPECIES_OPTIONS.map((s, i) => [String(i), s.label])),
      ...worldSettings('medusae', 'headVariety', 'anemoneGlow')], [socket('tendrils', 'Tendrils')]),
  part('tendrils', 'Flowing Tendrils', 'Shape the radial strands around each creature. Lag controls how slowly the wake settles.',
    worldSettings('tendrilFlow', 'filament', 'thickness', 'recoverySeconds')),
  part('relics', 'Orbital Relics', 'Faceted prisms underwater and orbital knots in space.', worldSettings('crystals')),
  part('garden', 'Luminous Garden', 'Clusters of luminous fronds rooted along the seabed.',
    worldSettings('plantHeight', 'plantGlow', 'plants')),
  part('palette', 'Electric Palette', 'Rotate the spectrum across the world, then balance glow, shadow and surface light.',
    worldSettings('hue', 'electric', 'spectrum', 'shadow', 'water')),
  part('response', 'Sound Response', 'Use the master audio to drive fusion, strikes and sparks. Unplug to let the world run silently.',
    worldSettings('audioDrive', 'impact', 'bassForce', 'spark', 'release')),
];

export const NODE_DEFS: NodeDef[] = [...forms, ...worlds, ...deformers, ...looks, ...signals, output];
export const NODE_BY_TYPE = new Map(NODE_DEFS.map((d) => [d.type, d]));
/** Nodes that become a parameter slot (an inspector control). */
export const CONTROL_NODE_TYPES = new Set(['expose', 'colorControl', 'midiCc']);

export const FAMILY_LABELS: Record<Family, string> = {
  world: 'Mercurial Worlds',
  form: 'Forms & Emitters',
  deform: 'Deformers & Physics',
  look: 'Materials, Lights & Optics',
  signal: 'Signals & Live Control',
  output: 'Output',
};

/** A setting's pin type: numbers take scalar wires, colors take color wires. */
export function paramPinType(p: ParamDef): PortType | null {
  if (p.kind === 'number') return 'scalar';
  if (p.kind === 'color') return 'color';
  return null;
}

/** Every input pin of a node: its own inputs, then one per number or color setting. */
export function inputPins(def: NodeDef): PortDef[] {
  // Flight optics become the common layer camera controls.
  if (def.type === 'flight' || def.type === 'coating') return def.inputs;
  return [...def.inputs, ...def.params.flatMap((p) => {
    const type = paramPinType(p);
    return type ? [{ key: p.key, label: p.label, type }] : [];
  })];
}

export function defaultValues(def: NodeDef): Record<string, ParamValue> {
  return Object.fromEntries(def.params.map((p) => [p.key, Array.isArray(p.default) ? ([...p.default] as ParamValue) : p.default]));
}
