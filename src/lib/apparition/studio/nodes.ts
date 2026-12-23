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
import { POUR_SETTINGS } from '../schema';
import { ENVIRONMENT_ROOMS } from '$lib/forge/environmentRooms';
import type { AreaLightDecl, ClothDecl, EnvironmentDecl, GlassDecl, GooDecl, LensDecl, LightDecl, MaterialFinish, MatterDecl, MeshMaterial, ParticlesDecl, SkydomeDecl, StageDecl, SurfaceDecl } from '../schema';
import { CLOTH_FABRIC_OPTIONS, apparitionControls, apparitionFinish, clothFinish, type ClothFabric, type ClothWeave } from '../../forge/apparitionLook';
import { THEATRICAL_GELS } from '../../forge/colorScience';
import { CINEMA_LIGHTING_RIGS, getLightingRig } from '../../forge/lightingRigs';
import { mercurialControls, SPECIES_OPTIONS } from '../../forge/mercurial';
import { INK_NODES } from './inkNodes';
import { PARTICLE_NODES } from './particleNodes';
import { GOO_BACKGROUND_OPTIONS, GOO_CENTRE_FINISH_OPTIONS, GOO_CENTRE_OPTIONS } from '../gooControls';
import type { Family, ParamValue, PortType } from './graph';
import type { SigArg, SignalSlot } from '../signals';
import { SOUND_NODES } from './soundNodes';
import { FX_NODES } from './fxNodes';
import { FORM_NODES } from './formNodes';
import { PHASE_FORMS } from './phaseForms';
import { negativePlate } from './negativePlate';
import { INSTRUMENT_NODES } from './visualV3Showcases';
import { TEXTILE_NODES } from './textiles';
import { STUDY_NODES } from './fieldStudies';
import { MATERIAL_FORMS } from './materialForms';
import { MEDIA_NODES, type MediaKind } from './mediaNodes';
import { ETERNAL_BLOOM_NODE } from './eternalBloomNode';
import { LUMEN_FLORA_NODE } from './lumenFloraNode';
import { FRONTIER_NODES } from './frontierGenerators';

type PicturePass = { kind: 'feedback' | 'warp' | 'custom'; params: Array<number | string>; mix: number | string; code?: string };

export interface ParamDef {
  key: string;
  label: string;
  kind: 'number' | 'int' | 'select' | 'toggle' | 'color' | 'code' | 'text';
  min?: number;
  max?: number;
  step?: number;
  default: ParamValue;
  options?: { value: string; label: string }[];
  /** false: a setting of the block itself, never an input pin (a Sound & Motion block's feel). */
  pin?: false;
}

export interface PortDef {
  key: string;
  label: string;
  type: PortType;
  multi?: boolean;
}

export interface FieldAccess {
  /** WGSL f32 expression evaluating the wired SDF at `p`. */
  eval(p: string): string;
  /** WGSL vec3f expression computing the wired SDF normal at `p`. */
  normal(p: string): string;
  /** WGSL vec3f expression snapping `p` onto the wired SDF surface. */
  anchor(p: string): string;
}

/** What a node's code generator can ask about its settings. */
export interface EmitContext {
  /** WGSL-safe node id. */
  id: string;
  /** Current geometry sample position expression (`s.p` for strands, `b.center` for blocks, `v` in fields). */
  geoPos: string;
  /** A number setting as a WGSL f32 expression (the wired signal, or the literal). */
  n(key: string): string;
  /** A color setting as a linear vec3f expression. */
  col(key: string): string;
  /** A setting's compile-time value. */
  v(key: string): ParamValue;
  /** A manifest-level number: the literal, `$key` when an Expose node feeds it, or a signal binding (`{ $sig }`) when a live signal does. */
  m(key: string): number | string;
  /** A manifest-level number that is never a layer control: the literal, or a signal binding when wired. */
  s(key: string): number;
  /** The same for colors (linear RGB, or `$key`). */
  mc(key: string): [number, number, number] | string;
  /** The parameter slot of this control node (Expose / Color Control). */
  slot(): number;
  /** Accessor for a wired `field` input pin on this node. */
  field(key: string): FieldAccess;
  /** Reserve signal-bus slots evaluated on the host (a dancer's joint positions); returns the first slot. */
  slots(list: SignalSlot[]): number;
}

export interface MeshShape {
  kind: 'strip' | 'blocks' | 'sdf' | 'sim';
  /** False for thin or glowing parts that need not cast shadows (saves the shadow pass). */
  castsShadow?: boolean;
  /** World-scale forms: how far the mesh may reach (m) at its largest settings; the core's test allows it. */
  span?: number;
  /** SDF surfaces: the grid's half extent, metres. */
  extent?: number;
  maxStrips: number;
  steps: number;
  lanes: number;
}

/** What a node's host-side signal (the signal bus, ../signals.ts) can ask. */
export interface HostContext {
  v(key: string): ParamValue;
  /** A setting: the slot of the signal wired into it, or its number. */
  arg(key: string): SigArg;
  /** Add a slot; returns its index. */
  push(slot: SignalSlot): number;
  /** A Sound & Motion output: its 0..1 slot (with feel), then mapped to `range`. Returns the mapped slot. */
  out(norm: SignalSlot, range: [number, number]): number;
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
  /** Evaluate the strand chain across an open sheet at panelV, with clothUV in rest space. */
  panelMaterial?(c: EmitContext): MeshMaterial;
  /** Strip-mesh code (emitter or deformer). */
  strand?(c: EmitContext): string;
  /** Block-mesh code (emitter or deformer). */
  block?(c: EmitContext): string;
  /** Optional regular prism profile (side count and wire radius in metres). */
  prism?(c: EmitContext): string;
  /** A field's distance at `v`, as a WGSL expression (or function body with `return`). `fields` gives the input fields' function names. */
  field?(c: EmitContext, fields: Record<string, string>): string;
  /** A signal output as a WGSL expression. */
  signal?(c: EmitContext, port: string): string;
  /** The same output as a signal-bus slot, evaluated once a frame on the host; null when it cannot be (it varies per point). */
  host?(c: HostContext, port: string): number | null;
  /** A Sound & Motion block: its outputs exist only on the signal bus (kernels read them through `sig()`). */
  bus?: true;
  material?(c: EmitContext): MeshMaterial;
  glass?(c: EmitContext): GlassDecl;
  lens?(c: EmitContext): LensDecl;
  matter?(c: EmitContext): MatterDecl;
  cloth?(c: EmitContext): ClothDecl;
  surface?(c: EmitContext): SurfaceDecl;
  particles?(c: EmitContext): ParticlesDecl;
  goo?(c: EmitContext): GooDecl;
  /** Ordered passes stay adjacent when an effect needs intermediate GPU state. */
  fx?(c: EmitContext): PicturePass | PicturePass[];
  /** A 2D picture source: 'fft' or 'layer:<name or id>'. */
  picture?(c: EmitContext): string;
  /** A media form's description (mediaNodes.ts): what it draws and where. */
  media?(c: EmitContext): { kind: MediaKind; source: string; text?: string; font?: string; weight?: number; position: number[]; scale: number; turn: number; spin: number; depth: number };
  /** Module-level WGSL a node's step needs (declared once, before the mesh functions). */
  helpers?(c: EmitContext): string;
  /** A simulation's code (Custom Magic in Physics mode): spawn and step function bodies. */
  sim?(c: EmitContext): { spawn: string; step: string };
  /** A material's own per-vertex shading: a WGSL body using p, n, uv and glow, returning vec3f. */
  surfaceCode?(c: EmitContext): string;
  /** Particle field nodes: their part of the field's description (particleNodes.ts). */
  fieldPart?(c: EmitContext): Record<string, unknown>;
  environment?(c: EmitContext): { environment: EnvironmentDecl; optics?: StageDecl['optics']; fog?: StageDecl['fog'] };
  skydome?(c: EmitContext): SkydomeDecl;
  lightingRig?(c: EmitContext): { lights?: LightDecl[]; areaLights?: AreaLightDecl[]; environment?: EnvironmentDecl; optics?: StageDecl['optics']; fog?: StageDecl['fog'] };
  light?(c: EmitContext): LightDecl;
  areaLight?(c: EmitContext): AreaLightDecl;
  fur?(c: EmitContext): Record<string, unknown>;
  artMedium?(c: EmitContext): { medium: Record<string, unknown>; painterlySplats?: Record<string, unknown> };
  opticalLens?(c: EmitContext): NonNullable<StageDecl['optics']>;
  camera?(c: EmitContext): Record<string, unknown>;
  smoke?(c: EmitContext): number;
  motion?(c: EmitContext): Record<string, number | string>;
}

const num = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({ key, label, kind: 'number', min, max, step, default: def });
const int = (key: string, label: string, min: number, max: number, def: number): ParamDef => ({ key, label, kind: 'int', min, max, step: 1, default: def });
const color = (key: string, label: string, def: [number, number, number]): ParamDef => ({ key, label, kind: 'color', default: def });
const toggle = (key: string, label: string, def: boolean): ParamDef => ({ key, label, kind: 'toggle', default: def });
const select = (key: string, label: string, options: Array<[string, string]>, def?: string): ParamDef => ({ key, label, kind: 'select', default: def ?? options[0][0], options: options.map(([value, l]) => ({ value, label: l })) });

const FINISH_OPTIONS: Array<[string, string]> = [
  ['polished', 'Polished'], ['brushed', 'Brushed metal'], ['turned', 'Turned'], ['hammered', 'Hammered'],
  ['iridescent', 'Iridescent'], ['frosted', 'Frosted'], ['porcelain', 'Porcelain'], ['velvet', 'Velvet'],
  ['opal', 'Opal'], ['wax', 'Wax'], ['wet-rock', 'Wet rock'], ['mercury', 'Mercury'],
  ['felt', 'Felt'], ['corduroy', 'Corduroy'], ['leather', 'Leather'], ['denim', 'Denim'],
  ['cloth-felt', 'Cloth: felt'], ['cloth-wool', 'Cloth: wool'], ['cloth-velvet', 'Cloth: velvet'], ['cloth-silk', 'Cloth: silk'],
  ['cloth-satin', 'Cloth: satin'], ['cloth-denim', 'Cloth: denim'], ['cloth-cotton', 'Cloth: cotton'], ['cloth-linen', 'Cloth: linen'],
  ['crushed-diamond', 'Crushed diamond'], ['glitter-snow', 'Glitter snow'], ['holographic-foil', 'Holographic foil'],
  ['bismuth', 'Bismuth crystal'], ['marschner-hair', 'Marschner hair'], ['kintsugi-gold', 'Kintsugi gold'],
  ['frosted-crystal', 'Frosted crystal'], ['verdigris-patina', 'Verdigris patina'], ['clay-thumbprint', 'Clay thumbprint'],
];

const GEO_IN: PortDef[] = [{ key: 'in', label: 'Mesh', type: 'geo' }];
const GEO_OUT: PortDef[] = [{ key: 'out', label: 'Mesh', type: 'geo' }];
const FIELD_IN: PortDef = { key: 'field', label: 'Field', type: 'field' };
const HUB = 'vec3f(0.0, 0.9, 0.0)';
/** Blocks per ring of each Block Passage pattern. */
const PASSAGE_COLUMNS: Record<string, number> = { suture: 48, faultChoir: 64, vesper: 36 };
const DETAIL = select('detail', 'Detail', [['48', 'Light · 48 rows'], ['96', 'Fine · 96 rows'], ['144', 'Ultra · 144 rows']], '96');
const LANES = select('lanes', 'Sides', [['6', '6'], ['9', '9'], ['12', '12']], '9');
const stripShape = (c: EmitContext): MeshShape => ({ kind: 'strip', maxStrips: Number(c.v('count')), steps: Number(c.v('detail') ?? 96), lanes: Number(c.v('lanes') ?? 9) });

// ── Forms & Emitters ───────────────────────────────────────────────────
const forms: NodeDef[] = [
  ...MATERIAL_FORMS,
  ...STUDY_NODES,
  ...INSTRUMENT_NODES,
  ...TEXTILE_NODES,
  ...PHASE_FORMS,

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
    strand: (c) => `let a = t * ${c.n('turns')} * TAU + f32(strip) * TAU / max(f32(u.stripCount), 1.0) + loopSpin(0.2);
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
    let a = k * 2.39996323 + loopSpin(${c.n('speed')});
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
    params: [int('count', 'Shards', 1, 100_000, 200), num('radiusM', 'Radius (m)', 0.1, 4, 1.1), num('spreadY', 'Height spread (m)', 0, 3, 1), num('size', 'Size (m)', 0.005, 0.6, 0.07, 0.005), num('speed', 'Speed', -3, 3, 0.2)],
    shape: (c) => ({ kind: 'blocks', maxStrips: Number(c.v('count')), steps: 1, lanes: 1 }),
    block: (c) => `let k = f32(index);
    let a = k * 2.39996323 + loopSpin(${c.n('speed')} * (0.6 + hashU(index)));
    let r = ${c.n('radiusM')} * (0.85 + 0.3 * hashU(index + 11u));
    b.center = vec3f(cos(a) * r, 0.9 + (hashU(index + 5u) - 0.5) * ${c.n('spreadY')}, sin(a) * r);
    b.size = vec3f(1.0, 1.0, 0.07) * ${c.n('size')} * (0.6 + 0.8 * hashU(index + 2u));
    b.rotation = vec3f(loopSpin(0.6) + k, a + 1.2, k * 0.37);
    b.root = b.center;`,
  },
  {
    type: 'blockPassage', label: 'Block Passage', family: 'form',
    description: 'An endless corridor of blocks flowing toward the camera: a ring of stones, terraced columns or two banks of fins, with a seam of light running through.',
    inputs: [], outputs: [{ key: 'out', label: 'Blocks', type: 'blocks' }],
    params: [
      select('pattern', 'Pattern', [['suture', 'Ring of stones'], ['faultChoir', 'Terraced fault'], ['vesper', 'Two banks of fins']]),
      int('rings', 'Rings', 24, 96, 64),
      num('blocks', 'Blocks shown', 0.05, 1, 1), num('size', 'Block size', 0.25, 2, 1),
      num('variety', 'Size variety', 0, 1, 0.3), num('spacing', 'Spacing', 0.6, 2.5, 1),
      num('travel', 'Travel speed', 0, 4, 1.32), num('speed', 'Motion speed', 0, 3, 1),
      num('fold', 'Fold', 0, 1.65, 0.92), num('pulse', 'Beat response', 0, 2, 1),
      color('glowColor', 'Seam glow color', [255, 48, 12]), num('glow', 'Seam glow', 0, 3, 1),
    ],
    shape: (c) => ({ kind: 'blocks', maxStrips: PASSAGE_COLUMNS[String(c.v('pattern'))] * Math.round(Number(c.v('rings'))), steps: 1, lanes: 1 }),
    block: (c) => {
      const pattern = String(c.v('pattern'));
      const cols = PASSAGE_COLUMNS[pattern];
      const rings = Math.max(24, Math.round(Number(c.v('rings'))));
      const head = `let cols = ${cols}u;
    let ring = 0.42 * ${c.n('spacing')};
    let period = ${rings}.0 * ring;
    let clock = loopSpin(0.6 * ${c.n('speed')});
    let beat = (u.strain + u.audio.y * 0.38 + kick() * 0.24) * ${c.n('pulse')};
    let fold = ${c.n('fold')};
    let stride = select(u.phase * ${c.n('travel')}, loopCount(${c.n('travel')} / max(period, 1e-4)) * period, loopOn());
    let scroll = stride - floor(stride / period) * period;
    let p = f32(index / cols);
    let depth = p * ring - scroll;
    let dist = depth - floor(depth / period) * period;
    let fade = 1.0 - smoothstep(period - 4.0, period, dist);
    // Blocks shrink away as they reach the lens, so none fills the frame
    // (the fins, which can swing across the middle, a little sooner).
    let near = smoothstep(2.35, ${pattern === 'vesper' ? '4.6' : '3.1'}, dist);
    let grow = ${c.n('size')} * (1.0 + ${c.n('variety')} * (hashU(index + 5u) * 2.0 - 1.0))
      * clamp((${c.n('blocks')} * 1.06 - hashU(index + 23u)) / 0.06, 0.0, 1.0);
    var ink = 0.0;`;
      const body: Record<string, string> = {
        suture: `let j = f32(index % cols);
    let t = j * TAU / f32(cols);
    let r = 2.3 + 0.42 * sin(p * 0.29 + clock) + fold * 0.48 * cos(3.0 * t + p * 0.21 + beat);
    let phi = t + 0.45 * sin(p * 0.16 + clock * 0.5);
    b.center = vec3f(r * cos(phi) + 0.63 * sin(p * 0.15), 1.0 + r * sin(phi) + 0.38 * cos(p * 0.18), 5.0 - dist);
    b.rotation = vec3f(0.0, 0.0, phi);
    b.size = vec3f(0.535, 0.235, 0.38) * grow * fade * near;
    ink = select(0.0, 1.0, fract(j / 12.0 + p / 48.0) < 0.09);`,
        faultChoir: `let x = (f32(index % cols) - (f32(cols) - 1.0) * 0.5) * 0.35;
    let d = abs(x - 1.4 * sin(p * 0.18 + clock * 0.25));
    let h = (0.18 + smoothstep(0.2, 5.0, d) * (1.6 + 1.34 * sin(p * 0.19 + x * 0.6 + clock)
      + fold * (0.45 + 0.45 * sin(x * 1.3 + p * 0.43 + beat)) + hashU(index) * 0.49)) * grow;
    b.center = vec3f(x, -1.8 + h * 0.5, 5.0 - dist);
    b.size = vec3f(0.327 * grow, h, 0.39 * grow) * fade * near;
    b.rotation = vec3f(0.0, 0.15 * sin(clock + p * 0.26), 0.0);
    ink = 1.0 - smoothstep(0.06, 0.3, abs(d - 1.3 - 0.38 * sin(p * 0.37 + clock)));`,
        vesper: `let half = cols / 2u;
    let ju = index % half;
    let side = select(-1.0, 1.0, index % cols >= half);
    let turn = 0.35 + 0.48 * sin(p * 0.17 + clock) + 0.24 * beat;
    let t = f32(ju) / f32(half - 1u);
    let x = side * (2.1 + 1.2 * sin(p * 0.17 + clock * 0.38) + 1.15 * cos(t * PI + turn));
    b.center = vec3f(x + 0.48 * sin(p * 0.2), -1.85 + t * 6.2, 5.0 - dist);
    b.rotation = vec3f(0.0, side * fold * (0.68 * sin(p * 0.25 + t * 5.0 + clock) + 0.28 * beat), side * 0.23 * cos(t * PI));
    b.size = vec3f(0.96, 0.302, 0.09) * grow * fade * near;
    ink = select(0.0, 1.0, ju == u32(8.0 + 6.0 * sin(p * 0.21 + clock)) || ju == half - 1u);`,
      };
      return `${head}
    ${body[pattern] ?? body.suture}
    b.glow = ${c.col('glowColor')} * ink * fade * (0.36 + 0.55 * beat + 0.25 * sin(dist * 1.2 - clock * 3.0)) * ${c.n('glow')};
    b.root = b.center;`;
    },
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
    type: 'torusKnot', label: 'Torus Knot Braid', family: 'form',
    description: 'Closed (p, q) harmonic torus-knot braids weaving around the center.',
    inputs: [], outputs: [{ key: 'out', label: 'Braids', type: 'strands' }],
    params: [
      int('count', 'Strands', 1, 240, 36), int('p', 'P lobes', 1, 9, 3), int('q', 'Q twists', 1, 13, 5),
      num('major', 'Major radius (m)', 0.15, 2.2, 0.72), num('minor', 'Minor radius (m)', 0.05, 1.2, 0.28),
      num('spread', 'Braid spread (m)', 0, 0.35, 0.09), num('radius', 'Thickness (mm)', 0.5, 35, 7, 0.1),
      num('flat', 'Foil', 0, 1, 0.35), num('spin', 'Spin', -3, 3, 0.35), DETAIL, LANES,
    ],
    shape: stripShape,
    strand: (c) => `let k = f32(strip);
    let n = max(f32(u.stripCount), 1.0);
    let f = k / n;
    let ang = t * TAU + loopSpin(${c.n('spin')} * 0.25) + f * TAU * 0.15;
    let pf = ${Math.round(Number(c.v('p'))).toFixed(1)};
    let qf = ${Math.round(Number(c.v('q'))).toFixed(1)};
    let braidA = f * TAU + ang * 2.0;
    let spreadR = ${c.n('spread')} * (0.25 + 0.75 * fract(k * 0.6180339));
    let minorR = ${c.n('minor')} + cos(braidA) * spreadR;
    let ringR = ${c.n('major')} + minorR * cos(qf * ang);
    let knotP = vec3f(ringR * cos(pf * ang), minorR * sin(qf * ang) + sin(braidA) * spreadR, ringR * sin(pf * ang));
    s.root = ${HUB};
    s.dir = normalize(knotP + vec3f(1e-4, 0.0, 0.0));
    s.p = s.root + knotP;
    s.radius = ${c.n('radius')} * 0.001;
    s.flat = ${c.n('flat')};`,
  },
  {
    type: 'attractor', label: 'Strange Attractor', family: 'form',
    description: 'Chaotic dynamical trajectories (Lorenz, Aizawa, Thomas, Halvorsen) integrated live on the GPU.',
    inputs: [], outputs: [{ key: 'out', label: 'Trajectories', type: 'strands' }],
    params: [
      select('system', 'System', [['aizawa', 'Aizawa'], ['lorenz', 'Lorenz'], ['thomas', 'Thomas'], ['halvorsen', 'Halvorsen']]),
      int('count', 'Trajectories', 4, 280, 72), num('scale', 'Scale', 0.15, 2.5, 0.9),
      num('stepSize', 'Step size', 0.003, 0.045, 0.015, 0.001), num('spin', 'Spin', -2, 2, 0.22),
      num('radius', 'Thickness (mm)', 0.5, 25, 5, 0.1), num('flat', 'Foil', 0, 1, 0.25),
      select('detail', 'Detail', [['32', 'Light · 32 rows'], ['48', 'Fine · 48 rows'], ['64', 'Ultra · 64 rows']], '48'), LANES,
    ],
    shape: (c) => ({ kind: 'strip', maxStrips: Number(c.v('count')), steps: Number(c.v('detail') ?? 48), lanes: Number(c.v('lanes') ?? 9) }),
    strand: (c) => {
      const sys = String(c.v('system'));
      const cfg = sys === 'lorenz'
        ? {
            init: 'rotY(vec3f((h1 - 0.5) * 14.0, (h2 - 0.5) * 14.0, 14.0 + h3 * 16.0), drift)',
            dp: 'vec3f(10.0 * (q.y - q.x), q.x * (28.0 - q.z) - q.y, q.x * q.y - 2.6667 * q.z) * 0.35',
            map: 'vec3f(q.x, q.z - 24.0, q.y) * 0.042',
          }
        : sys === 'thomas'
          ? {
              init: 'rotY((vec3f(h1, h2, h3) - 0.5) * 4.4, drift)',
              dp: '(sin(q.yzx) - 0.19 * q) * 9.5',
              map: 'q * 0.34',
            }
          : sys === 'halvorsen'
            ? {
                init: 'vec3f(-1.5, -1.5, -1.5) + rotY((vec3f(h1, h2, h3) - 0.5) * 4.6, drift)',
                dp: '(-1.4 * q - 4.0 * q.yzx - 4.0 * q.zxy - q.yzx * q.yzx) * 0.42',
                map: '(q + vec3f(1.5)) * 0.14',
              }
            : {
                init: 'rotY(vec3f(0.1 + (h1 - 0.5) * 1.3, (h2 - 0.5) * 1.3, (h3 - 0.5) * 1.1), drift)',
                dp: 'vec3f((q.z - 0.7) * q.x - 3.5 * q.y, 3.5 * q.x + (q.z - 0.7) * q.y, 0.6 + 0.95 * q.z - (q.z * q.z * q.z) / 3.0 - (q.x * q.x + q.y * q.y) * (1.0 + 0.25 * q.z) + 0.1 * q.z * q.x * q.x * q.x) * 2.2',
                map: 'vec3f(q.x, q.z - 0.35, q.y) * 0.68',
              };
      return `let h1 = hashU(strip * 3u + 11u);
    let h2 = hashU(strip * 3u + 29u);
    let h3 = hashU(strip * 3u + 53u);
    let drift = loopSpin(0.08);
    let dtStep = ${c.n('stepSize')};
    let targetStep = 16u + u32(clamp(t, 0.0, 1.0) * 31.0);
    var q = ${cfg.init};
    for (var stepI = 0u; stepI < 48u; stepI = stepI + 1u) {
        let dp = ${cfg.dp};
        if (stepI < targetStep) {
            q = clamp(q + clamp(dp * dtStep, vec3f(-1.5), vec3f(1.5)), vec3f(-45.0), vec3f(45.0));
        }
    }
    let centered = ${cfg.map};
    s.root = ${HUB};
    s.p = s.root + rotY(centered * ${c.n('scale')}, loopSpin(${c.n('spin')}));
    s.dir = normalize(s.p - s.root + vec3f(1e-4, 0.0, 0.0));
    s.radius = ${c.n('radius')} * 0.001 * (0.4 + 0.6 * sin(PI * clamp(t, 0.02, 0.98)));
    s.flat = ${c.n('flat')};`;
    },
  },
  {
    type: 'monolithArray', label: 'Monolith Field', family: 'form',
    description: 'Brutalist architectural slab arrays: radial colonnade, spiral towers, terraces, monolith ring or cathedral ribs.',
    inputs: [], outputs: [{ key: 'out', label: 'Monoliths', type: 'blocks' }],
    params: [
      select('layout', 'Layout', [['radial', 'Radial colonnade'], ['spiral', 'Fibonacci spiral'], ['terrace', 'Stepped terrace'], ['ring', 'Monolith ring'], ['cathedral', 'Cathedral ribs']]),
      int('count', 'Monoliths', 8, 1200, 96), num('radiusM', 'Span (m)', 0.3, 4, 1.45),
      num('height', 'Height (m)', 0.2, 3.5, 1.35), num('thickness', 'Thickness (m)', 0.02, 0.6, 0.12),
      num('twist', 'Twist', -3, 3, 0.35), num('wave', 'Wave motion', 0, 1.5, 0.32),
    ],
    shape: (c) => ({ kind: 'blocks', maxStrips: Number(c.v('count')), steps: 1, lanes: 1 }),
    block: (c) => {
      const layout = String(c.v('layout'));
      const body = layout === 'spiral'
        ? `let a = k * 2.39996323 + loopSpin(0.08);
    let r = sqrt(f) * ${c.n('radiusM')};
    let h = ${c.n('height')} * (0.25 + 0.85 * (1.0 - f) + 0.25 * sin(loopSpin(1.4) - r * 3.0) * ${c.n('wave')});
    b.center = vec3f(cos(a) * r, h * 0.5, sin(a) * r);
    b.size = vec3f(${c.n('thickness')}, max(0.06, h), ${c.n('thickness')} * 1.35);
    b.rotation = vec3f(0.0, -a + ${c.n('twist')} * f, 0.0);`
        : layout === 'terrace'
          ? `let rings = 6.0;
    let ringIdx = floor(f * rings);
    let inRing = fract(f * rings);
    let a = inRing * TAU + ringIdx * 0.35 + loopSpin(0.06);
    let r = (0.3 + ringIdx / rings) * ${c.n('radiusM')};
    let h = ${c.n('height')} * (1.0 - ringIdx / (rings + 1.0)) + sin(a * 3.0 + loopSpin(1.6)) * 0.22 * ${c.n('wave')};
    b.center = vec3f(cos(a) * r, max(0.05, h) * 0.5, sin(a) * r);
    b.size = vec3f(${c.n('thickness')} * 1.8, max(0.08, h), ${c.n('thickness')} * 0.7);
    b.rotation = vec3f(0.0, -a + PI * 0.5, ${c.n('twist')} * 0.15);`
          : layout === 'ring'
            ? `let a = f * TAU + loopSpin(0.1);
    let r = ${c.n('radiusM')};
    let lift = sin(a * 4.0 - loopSpin(1.8)) * ${c.n('wave')} * 0.38;
    b.center = vec3f(cos(a) * r, 0.95 + lift, sin(a) * r);
    b.size = vec3f(${c.n('thickness')}, ${c.n('height')} * (0.45 + 0.55 * hashU(index + 5u)), ${c.n('thickness')} * 2.4);
    b.rotation = vec3f(lift * 0.9, -a, ${c.n('twist')} * sin(a * 2.0 + loopSpin(0.6)));`
            : layout === 'cathedral'
              ? `let side = select(-1.0, 1.0, index % 2u == 0u);
    let bay = f32(index / 2u) / max(n * 0.5, 1.0);
    let z = (bay - 0.5) * ${c.n('radiusM')} * 2.4;
    let lean = 0.22 + 0.18 * sin(bay * PI * 2.0 - loopSpin(1.2)) * ${c.n('wave')};
    let h = ${c.n('height')} * (0.7 + 0.4 * sin(bay * PI));
    b.center = vec3f(side * (${c.n('radiusM')} * 0.52 - lean * 0.25), h * 0.52, z);
    b.size = vec3f(${c.n('thickness')}, h, ${c.n('thickness')} * 1.6);
    b.rotation = vec3f(0.0, ${c.n('twist')} * 0.15 * side, side * lean);`
              : `let a = f * TAU;
    let tier = 0.45 + 0.55 * fract(k * 0.6180339);
    let r = ${c.n('radiusM')} * tier;
    let h = ${c.n('height')} * (0.4 + 0.7 * (1.0 - tier) + 0.35 * sin(a * 3.0 - loopSpin(1.5)) * ${c.n('wave')});
    b.center = vec3f(cos(a) * r, max(0.05, h) * 0.5, sin(a) * r);
    b.size = vec3f(${c.n('thickness')}, max(0.08, h), ${c.n('thickness')} * 0.65);
    b.rotation = vec3f(0.0, -a + ${c.n('twist')} * tier, 0.0);`;
      return `let k = f32(index);
    let n = max(f32(u.stripCount), 1.0);
    let f = (k + 0.5) / n;
    ${body}
    b.root = b.center;`;
    },
  },
  {
    type: 'sdfScatter', label: 'SDF Surface Scatter', family: 'form',
    description: 'Crystallizes faceted blocks directly onto any wired SDF field surface, oriented along its normal.',
    inputs: [FIELD_IN], outputs: [{ key: 'out', label: 'Shards', type: 'blocks' }],
    params: [
      int('count', 'Shards', 16, 2400, 320), num('spread', 'Seed radius (m)', 0.3, 3, 1.15),
      num('size', 'Size (m)', 0.01, 0.4, 0.075, 0.005), num('thickness', 'Aspect', 0.05, 1.5, 0.28),
      num('jitter', 'Spin jitter', 0, 1, 0.35), num('offset', 'Surface lift (m)', -0.4, 0.5, 0.01),
    ],
    shape: (c) => ({ kind: 'blocks', maxStrips: Number(c.v('count')), steps: 1, lanes: 1 }),
    block: (c) => {
      const f = c.field('field');
      return `let k = f32(index);
    let n = max(f32(u.stripCount), 1.0);
    let y0 = 1.0 - 2.0 * (k + 0.5) / n;
    let ring = sqrt(max(0.0, 1.0 - y0 * y0));
    let a = k * 2.39996323;
    let seedP = ${HUB} + vec3f(cos(a) * ring, y0, sin(a) * ring) * ${c.n('spread')};
    let surfP = ${f.anchor('seedP')};
    let nrm = ${f.normal('surfP')};
    b.center = surfP + nrm * ${c.n('offset')};
    let sz = ${c.n('size')} * (0.55 + 0.9 * hashU(index + 3u));
    b.size = vec3f(sz, sz * (0.65 + 0.7 * hashU(index + 11u)), sz * ${c.n('thickness')});
    b.rotation = vec3f(asin(clamp(-nrm.y, -0.99, 0.99)), atan2(nrm.x, nrm.z), (hashU(index + 7u) - 0.5) * ${c.n('jitter')} * TAU);
    b.root = b.center;`;
    },
  },
  {
    type: 'sdfWarp', label: 'SDF Domain Warp', family: 'form',
    description: 'Bends, twists, polar-folds, mirrors or curl-warps space before evaluating an SDF field.',
    inputs: [{ key: 'in', label: 'Field', type: 'field' }], outputs: [{ key: 'out', label: 'Field', type: 'field' }],
    params: [
      select('mode', 'Warp', [['twist', 'Axis twist'], ['polar', 'Polar kaleidoscope'], ['curl', 'Curl flow'], ['ripple', 'Surface ripple'], ['mirror', 'Quad mirror']]),
      num('amount', 'Amount', -3, 3, 0.65), num('scale', 'Scale', 0.2, 6, 1.8),
      num('speed', 'Speed', -3, 3, 0.45), int('folds', 'Polar folds', 2, 16, 6),
    ],
    field: (c, f) => {
      const fn = f.in;
      if (!fn) return '1e3';
      switch (String(c.v('mode'))) {
        case 'polar':
          return `let rel = v - ${HUB};
    let folds = ${Math.max(2, Math.round(Number(c.v('folds')))).toFixed(1)};
    let sector = TAU / folds;
    let ang = atan2(rel.z, rel.x) + loopSpin(${c.n('speed')} * 0.3);
    let wrapped = ang - sector * floor(ang / sector);
    let folded = abs(wrapped - sector * 0.5);
    let rad = length(rel.xz);
    let q = vec3f(cos(folded) * rad, rel.y, sin(folded) * rad) + ${HUB};
    return ${fn}(q);`;
        case 'curl':
          return `let sw = loopSpin(${c.n('speed')});
    let driftV = select(vec3f(0.0, u.phase * ${c.n('speed')}, 0.0), vec3f(cos(sw), sin(sw), 0.0), loopOn());
    let q = v + curl3(v * ${c.n('scale')} + driftV) * ${c.n('amount')} * 0.35;
    return ${fn}(q);`;
        case 'ripple':
          return `return ${fn}(v) + sin(length(v - ${HUB}) * ${c.n('scale')} * 6.0 - loopSpin(${c.n('speed')} * 3.0)) * ${c.n('amount')} * 0.14;`;
        case 'mirror':
          return `let rel = v - ${HUB};
    let q = vec3f(abs(rel.x), rel.y, abs(rel.z)) + ${HUB};
    return ${fn}(q);`;
        default:
          return `let rel = v - ${HUB};
    let q = rotY(rel, ${c.n('amount')} * rel.y + loopSpin(${c.n('speed')})) + ${HUB};
    return ${fn}(q);`;
      }
    },
  },
  {
    type: 'clothSheet', label: 'GPU Cloth Sheet', family: 'form',
    description: 'Real XPBD GPU fabric draped and blown by wind and smoke. Connect to Cloth on Output.',
    inputs: [], outputs: [{ key: 'out', label: 'Cloth', type: 'cloth' }],
    params: [
      num('x', 'X (m)', -4, 4, 0), num('y', 'Top height (m)', 0.5, 5, 2.2), num('z', 'Z (m)', -4, 4, -0.45),
      num('width', 'Width (m)', 0.4, 6, 2.4), num('drop', 'Drop (m)', 0.4, 5, 2.1),
      select('pin', 'Pinned', [['top', 'Top edge'], ['corners', 'Top corners'], ['none', 'Free fall']]),
      select('lay', 'Starts', [['hang', 'Hanging'], ['flat', 'Lying flat']], 'hang'),
      num('windX', 'Wind X', -6, 6, 0.35), num('windZ', 'Wind Z', -6, 6, 0.55),
      num('stretch', 'Stretch', 0, 1, 0.06), num('bend', 'Softness', 0, 1, 0.62),
      color('albedo', 'Fabric color', [185, 38, 56]), num('roughness', 'Roughness', 0.04, 1, 0.58),
      num('metallic', 'Metallic', 0, 1, 0), num('sss', 'Backlight SSS', 0, 1, 0.45),
      select('finish', 'Finish', FINISH_OPTIONS, 'velvet'), num('finishAmount', 'Finish amount', 0, 1, 0.65),
    ],
    cloth: (c) => {
      const finish = String(c.v('finish'));
      return {
        position: [Number(c.v('x')), Number(c.v('y')), Number(c.v('z'))],
        size: [Number(c.v('width')), Number(c.v('drop'))],
        cols: 48, rows: 48,
        pin: String(c.v('pin')) as 'top' | 'corners' | 'none',
        ...(c.v('lay') === 'flat' ? { lay: 'flat' as const } : {}),
        wind: [Number(c.v('windX')), 0, Number(c.v('windZ'))],
        stretch: c.m('stretch'), bend: c.m('bend'),
        material: {
          albedo: c.mc('albedo') as never, roughness: c.m('roughness'), metallic: c.m('metallic'), sss: c.m('sss'),
          ...(finish !== 'polished' ? { finish, finishAmount: c.m('finishAmount') } : {}),
        },
      };
    },
  },
  {
    type: 'particleSwarm', label: 'GPU Particle Swarm', family: 'form',
    description: 'Up to 1.5M volumetric dust & star particles lit by every spotlight beam. Connect to Swarm on Output.',
    inputs: [], outputs: [{ key: 'out', label: 'Swarm', type: 'particles' }],
    params: [
      int('count', 'Particles', 1000, 1500000, 180000), num('centerY', 'Height (m)', -1, 5, 1.3),
      num('spread', 'Spread (m)', 0.5, 10, 3.6), num('height', 'Vertical span (m)', 0.5, 8, 2.6),
      num('size', 'Particle size', 0.001, 0.04, 0.005, 0.001), num('flow', 'Flow speed', 0, 4, 0.28),
      color('color', 'Color', [195, 218, 255]),
    ],
    particles: (c) => ({
      count: c.m('count'),
      center: [0, Number(c.v('centerY')), 0],
      extent: [Number(c.v('spread')), Number(c.v('height')), Number(c.v('spread'))],
      size: c.m('size'),
      flow: c.m('flow'),
      color: c.mc('color') as never,
    }),
  },
  {
    type: 'goo', label: 'Goo', family: 'form',
    description: 'Stylised liquid: blobs that drift on a current in zero gravity, string out, split and merge, splash onto the floor and stage spheres, and burst on the beat. Pink and blue swirls, chrome, glass or glow; a picture can ride it. Connect to Goo on Output.',
    inputs: [], outputs: [{ key: 'out', label: 'Goo', type: 'goo' }],
    params: [
      select('finish', 'Finish', [['milk', 'Milk'], ['gloss', 'Gloss paint'], ['chrome', 'Chrome'], ['iridescent', 'Iridescent'], ['glass', 'Glass'], ['glow', 'Glow']], 'milk'),
      select('motion', 'Motion', [['cloud', 'Drifting cloud'], ['vortex', 'Vortex'], ['tendrils', 'Tendrils']], 'cloud'),
      num('flatten', 'Sheets', 0, 1, 0), num('tip', 'Strand tip', 0.02, 1, 0.12),
      color('colorA', 'Color A', [245, 92, 172]), color('colorB', 'Color B', [72, 150, 255]),
      num('swirl', 'Swirl', 0, 3, 0.6), num('swirlScale', 'Swirl scale', 0.1, 8, 1.6),
      int('count', 'Blobs', 4, 256, 72), num('sizeMin', 'Smallest (m)', 0.01, 0.5, 0.05, 0.005), num('sizeMax', 'Largest (m)', 0.02, 1, 0.22, 0.01),
      num('centerY', 'Height (m)', -1, 5, 1.2), num('spread', 'Spread (m)', 0.2, 4, 1.1),
      num('flow', 'Current', 0, 6, 1.2), num('flowScale', 'Current scale', 0.1, 6, 1.3), num('speed', 'Speed', 0, 4, 1),
      num('cohesion', 'Cohesion', 0, 6, 0.9), num('merge', 'Merge', 0.01, 0.5, 0.12, 0.005), num('stretch', 'Stretch', 0, 1.5, 0.35),
      num('wobble', 'Wobble', 0, 2, 0.6), num('gravity', 'Gravity (m/s²)', -20, 20, 0), num('drag', 'Drag', 0, 8, 0.9),
      { key: 'floor', label: 'Splash on the floor', kind: 'toggle', default: true },
      num('splash', 'Beat splash', 0, 12, 3), num('react', 'Kick reaction', 0, 2, 0.6),
      num('roughness', 'Roughness', 0.01, 1, 0.08), num('glow', 'Glow', 0, 8, 0), num('ior', 'Glass IOR', 1, 2.5, 1.33),
      num('beads', 'Beads', 0, 1, 0), num('beadMetal', 'Metal beads', 0, 1, 0.5), color('beadColor', 'Bead color', [70, 165, 180]),
      num('beadSize', 'Ball size', 0.2, 5, 1.3), num('beadVariety', 'Ball size variety', 0, 1, 0), num('vortexWidth', 'Vortex width', 0.2, 3, 1),
      select('background', 'Background', GOO_BACKGROUND_OPTIONS, 'stage'),
      num('backdrop', 'Sweep brightness', 0, 4, 1), color('backdropTop', 'Sweep top', [190, 200, 215]), color('backdropLow', 'Sweep bottom', [90, 100, 120]),
      select('centre', 'Center object', GOO_CENTRE_OPTIONS, 'none'), select('centreFinish', 'Center finish', GOO_CENTRE_FINISH_OPTIONS, 'auto'),
      num('centreSize', 'Center size (m)', 0.05, 3, 0.55), num('centreHeight', 'Center height (m)', -2, 3, 0),
      num('centreSpin', 'Center spin', -6, 6, 0.3), num('centreReact', 'Center beat response', 0, 2, 0.8),
      color('centreColor', 'Center color', [255, 255, 255]), num('centreGlow', 'Center glow', 0, 8, 0),
      num('pictureMix', 'Picture', 0, 1, 0), num('pictureScale', 'Picture scale', 0.1, 8, 1),
      int('seed', 'Seed', 0, 9999, 7),
    ],
    goo: (c) => ({
      finish: String(c.v('finish')) as GooDecl['finish'],
      motion: String(c.v('motion')) as GooDecl['motion'],
      background: String(c.v('background')) as GooDecl['background'],
      centre: String(c.v('centre')), centreFinish: String(c.v('centreFinish')),
      colorA: c.mc('colorA') as never, colorB: c.mc('colorB') as never, beadColor: c.mc('beadColor') as never,
      backdropTop: c.mc('backdropTop') as never, backdropLow: c.mc('backdropLow') as never, centreColor: c.mc('centreColor') as never,
      center: [0, Number(c.v('centerY')), 0],
      floor: !!c.v('floor'),
      ...Object.fromEntries(['swirl', 'swirlScale', 'count', 'sizeMin', 'sizeMax', 'spread', 'flow', 'flowScale', 'speed', 'cohesion',
        'merge', 'stretch', 'wobble', 'gravity', 'drag', 'splash', 'react', 'roughness', 'glow', 'ior', 'pictureMix', 'pictureScale', 'seed',
        'flatten', 'beads', 'beadMetal', 'backdrop', 'tip', 'beadSize', 'beadVariety', 'vortexWidth',
        'centreSize', 'centreHeight', 'centreSpin', 'centreReact', 'centreGlow']
        .map((k) => [k, c.m(k)])),
    }),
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
    strand: (c) => {
      const f = c.field('field');
      return `let moved = (${f.anchor('s.root')} - s.root) * ${c.n('strength')};\n    s.p += moved;\n    s.root += moved;\n    s.dir = normalize(mix(s.dir, ${f.normal('s.root')}, ${c.n('strength')}));`;
    },
    block: (c) => {
      const f = c.field('field');
      return `b.center = mix(b.center, ${f.anchor('b.center')}, ${c.n('strength')});`;
    },
  },
  {
    type: 'curl', label: 'Curl Noise Flow', family: 'deform',
    description: 'Organic, swirling flow that grows toward the tips.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('amount', 'Amount (m)', 0, 1, 0.08), num('scale', 'Scale', 0.1, 10, 1.6), num('speed', 'Speed', 0, 3, 0.2)],
    strand: (c) => `let cPh = loopSpin(${c.n('speed')});
    let cDrift = select(vec3f(0.0, u.phase * ${c.n('speed')}, 0.0), vec3f(cos(cPh), sin(cPh), 0.0), loopOn());
    s.p += curl3(s.p * ${c.n('scale')} + cDrift) * ${c.n('amount')} * t;`,
    block: (c) => `let cPh = loopSpin(${c.n('speed')});
    let cDrift = select(vec3f(0.0, u.phase * ${c.n('speed')}, 0.0), vec3f(cos(cPh), sin(cPh), 0.0), loopOn());
    b.center += curl3(b.center * ${c.n('scale')} + cDrift) * ${c.n('amount')};`,
  },
  {
    type: 'standingWave', label: 'Standing-Wave Harmonics', family: 'deform',
    description: 'Strings vibrate in a harmonic mode; walls ripple in rows.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('mode', 'Mode', 1, 9, 3, 1), num('amplitude', 'Amplitude (m)', 0, 0.5, 0.04), num('speed', 'Speed', 0, 12, 4)],
    strand: (c) => `let side = normalize(cross(s.dir, vec3f(0.0, 0.0, 1.0)) + vec3f(1e-4, 0.0, 0.0));\n    s.p += side * sin(round(${c.n('mode')}) * PI * t) * sin(loopSpin(${c.n('speed')}) + f32(strip) * 0.37) * ${c.n('amplitude')};`,
    block: (c) => `b.center.z += sin(b.center.x * ${c.n('mode')} * 2.0 + loopSpin(${c.n('speed')})) * ${c.n('amplitude')};`,
  },
  {
    type: 'radialWave', label: 'Radial / Golden-Ratio Wave', family: 'deform',
    description: 'Rings of motion spreading out from the center.',
    inputs: GEO_IN, outputs: GEO_OUT, params: [num('amplitude', 'Amplitude (m)', 0, 0.6, 0.08), num('frequency', 'Frequency', 0.1, 20, 4), num('speed', 'Speed', -6, 6, 1.6)],
    strand: (c) => `s.p.y += sin(length(s.p.xz) * ${c.n('frequency')} - loopSpin(${c.n('speed')})) * ${c.n('amplitude')} * t;`,
    block: (c) => `b.center.z += sin(length(b.center.xy - vec2f(0.0, 1.0)) * ${c.n('frequency')} - loopSpin(${c.n('speed')})) * ${c.n('amplitude')};`,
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
    strand: (c) => {
      const f = c.field('field');
      return `let rd = ${f.eval('s.p')};\n    s.p += ${f.normal('s.p')} * clamp(1.0 - rd / ${c.n('reach')}, 0.0, 1.0) * ${c.n('strength')};`;
    },
    block: (c) => {
      const f = c.field('field');
      return `let rd = ${f.eval('b.center')};\n    let push = clamp(1.0 - rd / ${c.n('reach')}, 0.0, 1.0);\n    b.center += ${f.normal('b.center')} * push * ${c.n('strength')};\n    b.rotation.x += push * hashU(index) * 1.2;`;
    },
  },
  {
    type: 'vortex', label: 'Vortex & Swirl', family: 'deform',
    description: 'Spirals geometry around a vertical core with radial pull and vertical wave lift.',
    inputs: GEO_IN, outputs: GEO_OUT,
    params: [num('swirl', 'Swirl', -6, 6, 2.2), num('pull', 'Radial pull', -1, 1, 0.15), num('lift', 'Wave lift (m)', -1.5, 1.5, 0.2), num('speed', 'Speed', -3, 3, 0.45)],
    strand: (c) => `let vrel = s.p - ${HUB};
    let vr = length(vrel.xz);
    let vang = (${c.n('swirl')} / (0.35 + vr) + loopSpin(${c.n('speed')})) * (0.2 + 0.8 * t);
    let vrad = max(0.15, 1.0 - ${c.n('pull')} * t * 0.4);
    let vspun = rotY(vrel, vang);
    s.p = ${HUB} + vec3f(vspun.x * vrad, vspun.y + ${c.n('lift')} * t * sin(vr * 2.5 - loopSpin(1.0)), vspun.z * vrad);`,
    block: (c) => `let vrel = b.center - ${HUB};
    let vr = length(vrel.xz);
    let vang = ${c.n('swirl')} / (0.4 + vr) + loopSpin(${c.n('speed')});
    let vrad = max(0.2, 1.0 - ${c.n('pull')} * 0.25);
    let vspun = rotY(vrel, vang);
    b.center = ${HUB} + vec3f(vspun.x * vrad, vspun.y + ${c.n('lift')} * sin(vr * 2.5 - loopSpin(1.0)) * 0.5, vspun.z * vrad);
    b.rotation.y += vang;`,
  },
  {
    type: 'noiseDisplace', label: '3D Noise Displace', family: 'deform',
    description: 'Organic 3D turbulence that ripples vertices or tumbles blocks through noise space.',
    inputs: GEO_IN, outputs: GEO_OUT,
    params: [num('amount', 'Amount (m)', 0, 1, 0.14), num('scale', 'Scale', 0.2, 8, 2.2), num('speed', 'Speed', -3, 3, 0.45)],
    strand: (c) => `let nPh = loopSpin(${c.n('speed')});
    let nDrift = select(vec3f(0.0, u.phase * ${c.n('speed')}, 0.0), vec3f(cos(nPh), sin(nPh), 0.0), loopOn());
    let np = s.p * ${c.n('scale')} + nDrift;
    let disp = vec3f(noise3(np), noise3(np + vec3f(19.3, 7.1, 3.7)), noise3(np + vec3f(5.2, 23.8, 11.4)));
    s.p += disp * ${c.n('amount')} * (0.15 + 0.85 * t);`,
    block: (c) => `let nPh = loopSpin(${c.n('speed')});
    let nDrift = select(vec3f(0.0, u.phase * ${c.n('speed')}, 0.0), vec3f(cos(nPh), sin(nPh), 0.0), loopOn());
    let np = b.center * ${c.n('scale')} + nDrift;
    let disp = vec3f(noise3(np), noise3(np + vec3f(19.3, 7.1, 3.7)), noise3(np + vec3f(5.2, 23.8, 11.4)));
    b.center += disp * ${c.n('amount')};
    b.rotation += disp * ${c.n('amount')} * 1.6;`,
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
    description: 'The surface: base color, metal, roughness, clear coat, glow and physical finish (iridescent, porcelain, opal, velvet, mercury, brushed, hammered).',
    inputs: [], outputs: [{ key: 'out', label: 'Material', type: 'material' }],
    params: [
      color('albedo', 'Base color', [184, 188, 196]), num('metallic', 'Metallic', 0, 1, 1),
      num('roughness', 'Roughness', 0.02, 1, 0.1), num('clearcoat', 'Clear coat', 0, 1, 0.3),
      num('glow', 'Glow', 0, 40, 4, 0.1),
      select('finish', 'Surface finish', FINISH_OPTIONS, 'polished'),
      num('finishAmount', 'Finish amount', 0, 1, 0.65),
      color('coatingColor', 'Coating tint', [255, 255, 255]),
      num('lightReach', 'Subsurface reach', 0, 1, 0.5),
    ],
    material: (c) => {
      const finish = String(c.v('finish'));
      const base: MeshMaterial = {
        albedo: c.mc('albedo') as never, metallic: c.m('metallic'),
        roughness: c.m('roughness'), clearcoat: c.m('clearcoat'), glow: c.m('glow'),
      };
      if (finish && finish !== 'polished') {
        base.finish = finish;
        base.finishAmount = c.m('finishAmount');
        if (['porcelain', 'velvet', 'opal', 'wax', 'wet-rock', 'mercury'].includes(finish)) {
          base.coatingColor = c.mc('coatingColor') as never;
        }
        if (['porcelain', 'wax', 'opal'].includes(finish)) {
          base.lightReach = c.m('lightReach');
        }
      }
      return base;
    },
  },
  {
    type: 'clothMaterial', label: 'Cloth', family: 'look',
    description: 'Fabric in the cloth model: fibre sheen that glows at grazing angles and on fold rims, light through the weave, soft shadow edges, loose fibres on the silhouette and the weave itself. The adjustments scale the fabric as made (1).',
    inputs: [], outputs: [{ key: 'out', label: 'Material', type: 'material' }],
    params: [
      select('fabric', 'Fabric', CLOTH_FABRIC_OPTIONS.map((o) => [o.value, o.label] as [string, string]), 'velvet'),
      color('albedo', 'Base color', [118, 24, 52]),
      num('sheen', 'Sheen', 0, 2, 1), color('sheenColor', 'Sheen color', [255, 255, 255]),
      num('softness', 'Sheen softness', 0.25, 2, 1),
      num('through', 'Light through', 0, 3, 1), color('throughColor', 'Light through tint', [255, 255, 255]),
      num('fuzz', 'Fuzz', 0, 2, 1), num('grain', 'Thread sheen', 0, 2, 1), num('wrap', 'Soft shadow edges', 0, 2, 1),
      select('pattern', 'Weave', [['fabric', 'As the fabric'], ['felt', 'Felt'], ['corduroy', 'Corduroy'], ['denim', 'Denim twill'], ['plain', 'Plain weave'], ['satin', 'Satin weave'], ['none', 'None']], 'fabric'),
      num('weave', 'Weave size', 0.25, 4, 1), num('depth', 'Weave depth', 0, 1, 0.65),
      num('glow', 'Glow', 0, 40, 0, 0.1),
    ],
    material: (c) => {
      const linear = (key: string) => {
        const v = c.v(key);
        return Array.isArray(v) ? v.map((x) => Math.pow(Math.min(255, Math.max(0, Number(x))) / 255, 2.2)) as [number, number, number] : undefined;
      };
      const sheenColor = linear('sheenColor');
      const throughColor = linear('throughColor');
      const finish = clothFinish(String(c.v('fabric')) as ClothFabric, {
        sheen: Number(c.v('sheen')), softness: Number(c.v('softness')), through: Number(c.v('through')),
        fuzz: Number(c.v('fuzz')), grain: Number(c.v('grain')), weave: Number(c.v('weave')), amount: Number(c.v('depth')),
        wrap: Number(c.v('wrap') ?? 1),
        ...(c.v('pattern') && c.v('pattern') !== 'fabric' ? { pattern: String(c.v('pattern')) as ClothWeave } : {}),
        // White: the fibres take a lighter tone of the base color.
        ...(sheenColor && sheenColor.some((x) => x < 0.99) ? { sheenColor } : {}),
        ...(throughColor ? { throughColor } : {}),
      });
      return {
        albedo: c.mc('albedo') as never, metallic: 0, roughness: 0.85, clearcoat: 0, glow: c.m('glow'),
        finish: finish as MeshMaterial['finish'],
      };
    },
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
    type: 'crownLens', label: 'Optical Lens', family: 'form',
    description: 'Volumetric crown-glass optical lens (Chrono Orrery family). Add multiple independent lenses with 7 optical cuts, live 4D curl warp, prism dispersion, and full 3D placement.',
    inputs: [], outputs: [{ key: 'out', label: 'Optical Lens', type: 'lens' }],
    params: [
      select('style', 'Lens style', [
        ['biconvex', 'Crown Biconvex'],
        ['concave', 'Gravity Meniscus'],
        ['toric', 'Halo Torus'],
        ['prism', 'Twisted Prism'],
        ['droplet', 'Droplet Cluster'],
        ['pill', 'Anamorphic Rod'],
        ['eye', 'Compound Eye'],
      ], 'biconvex'),
      num('radius', 'Lens radius', 0.25, 1.35, 0.58),
      num('thickness', 'Thickness', 0.35, 2.0, 1.0),
      num('warp', 'Surface warp', 0, 1, 0.14),
      num('warpFreq', 'Warp detail', 0.5, 6.0, 2.2, 0.05),
      num('warpSpeed', 'Warp speed', 0, 2.5, 0.55, 0.05),
      num('erode', 'Hammered relief', 0, 0.45, 0),
      num('spin', 'Spin', -3, 3, 0.2, 0.05),
      num('twist', 'Prism twist', -4, 4, 1.2, 0.05),
      num('ior', 'Refraction (IOR)', 1.04, 2.25, 1.56),
      num('dispersion', 'Prism rainbow', 0, 0.12, 0.036, 0.002),
      num('frost', 'Frost', 0, 0.55, 0.02, 0.005),
      color('tint', 'Glass tint', [236, 245, 255]),
      num('tintAmount', 'Tint strength', 0, 1, 0.14),
      num('x', 'Pos X (m)', -5, 5, 0),
      num('y', 'Pos Y (m)', -2, 4, 0),
      num('z', 'Pos Z (m)', -5, 5, 0),
      num('turn', 'Turn (°)', -180, 180, 0, 1),
      num('pitch', 'Pitch (°)', -180, 180, 0, 1),
      num('roll', 'Roll (°)', -180, 180, 0, 1),
      num('scale', 'Scale', 0.2, 3.0, 1.0),
    ],
    lens: (c) => ({
      style: String(c.v('style')) as LensDecl['style'],
      radius: c.m('radius'),
      thickness: c.m('thickness'),
      warp: c.m('warp'),
      warpFreq: c.m('warpFreq'),
      warpSpeed: c.m('warpSpeed'),
      erode: c.m('erode'),
      spin: c.m('spin'),
      twist: c.m('twist'),
      ior: c.m('ior'),
      dispersion: c.m('dispersion'),
      frost: c.m('frost'),
      tint: c.mc('tint') as never,
      tintAmount: c.m('tintAmount'),
      backdrop: 'black',
      position: [c.m('x'), c.m('y'), c.m('z')] as [number | string, number | string, number | string],
      turn: c.m('turn'),
      pitch: c.m('pitch'),
      roll: c.m('roll'),
      scale: c.m('scale'),
    }),
  },
  {
    type: 'matterSystem', label: 'Liquid / Morph Matter', family: 'look',
    description: 'MLS-MPM liquid pours (molten gold, viscous ink, gold over glass) or morphing dispersive glass. Connect to Matter on Output.',
    inputs: [], outputs: [{ key: 'out', label: 'Matter', type: 'matter' }],
    params: [
      select('preset', 'Preset', [['gold-pour', 'Molten Gold Pour'], ['gold-over-glass', 'Gold Over Glass'], ['viscous-ink', 'Viscous Ink'], ['morph-glass', 'Morph Glass']]),
      select('material', 'Liquid', [['auto', 'Preset default'], ['gold', 'Molten gold'], ['ink', 'Black ink'], ['jelly', 'Refractive jelly']]),
      select('style', 'Style', [['ink', 'Opaque / glossy'], ['water', 'Clear water'], ['lava', 'Glowing lava'], ['chocolate', 'Thick glaze'], ['mercury', 'Mirror mercury']]),
      num('viscosity', 'Viscosity', 0.1, 6, 1), num('pour', 'Master pour', 0, 3, 1.15),
      num('morphSpeed', 'Morph speed', 0, 3, 0.85), num('ior', 'Glass IOR', 1.05, 2.4, 1.52),
      num('dispersion', 'Dispersion', 0, 0.1, 0.024, 0.001), num('frost', 'Frost', 0, 0.5, 0.02, 0.005),
      num('size', 'Scale', 0.35, 2.2, 1), num('deform', 'Curl deform', 0, 1, 0.22),
      num('goo', 'Blend goo', 0.2, 2.5, 1.1), num('twist', 'Twist', -3, 3, 1),
      num('clarity', 'Clarity', 0, 1, 0.1), color('tint', 'Glass tint', [255, 255, 255]),
      num('tintAmount', 'Tint strength', 0, 1, 0.35), color('liquidColour', 'Liquid color', [242, 184, 68]),
      select('backdrop', 'Backdrop', [['black', 'Black'], ['space', 'Light rings'], ['room', 'Stage room']]),
      toggle('floor', 'Catch floor', true),
      toggle('stageCollision', 'Collide with stage meshes', true),
      toggle('liquidSurface', 'Volume surface: wet trails, foam, spray', false),
      ...POUR_SETTINGS.map(([key, label, min, max, def]) => num(key, label, min, max, def, key.endsWith('Radius') ? 0.0005 : 0.01)),
    ],
    matter: (c) => ({
      ...(c.v('preset') !== 'morph-glass' ? {
        flow: Object.fromEntries(POUR_SETTINGS.map(([key]) => [key, c.m(key)])),
        stageCollision: !!c.v('stageCollision'), liquidSurface: !!c.v('liquidSurface'),
      } : {}),
      preset: String(c.v('preset')) as MatterDecl['preset'],
      material: String(c.v('material')) as MatterDecl['material'],
      style: String(c.v('style')) as MatterDecl['style'],
      viscosity: c.m('viscosity'), pour: c.m('pour'), morphSpeed: c.m('morphSpeed'),
      ior: c.m('ior'), dispersion: c.m('dispersion'), frost: c.m('frost'),
      size: c.m('size'), deform: c.m('deform'), goo: c.m('goo'), twist: c.m('twist'),
      clarity: c.m('clarity'), tint: c.mc('tint') as never, tintAmount: c.m('tintAmount'),
      liquidColour: c.mc('liquidColour') as never,
      backdrop: String(c.v('backdrop')) as MatterDecl['backdrop'],
      floor: !!c.v('floor'),
    }),
  },
  {
    type: 'stageSurface', label: 'Stage Floor / Plinth', family: 'look',
    description: 'Reflective obsidian floor, sculptural plinth, backdrop or orbiting mirror sphere sharing the G-buffer.',
    inputs: [], outputs: [{ key: 'out', label: 'Surface', type: 'surface' }],
    params: [
      select('shape', 'Shape', [['plane', 'Floor plane'], ['cube', 'Plinth / wall'], ['sphere', 'Sphere']]),
      num('x', 'X (m)', -6, 6, 0), num('y', 'Y (m)', -2, 6, 0), num('z', 'Z (m)', -6, 6, 0),
      num('scaleX', 'Width (m)', 0.05, 40, 24), num('scaleY', 'Height (m)', 0.05, 20, 1), num('scaleZ', 'Depth (m)', 0.05, 40, 24),
      num('spin', 'Spin', -4, 4, 0), color('albedo', 'Color', [22, 24, 28]),
      num('metallic', 'Metallic', 0, 1, 0.2), num('roughness', 'Roughness', 0.02, 1, 0.08),
      num('clearcoat', 'Clear coat', 0, 1, 0.9), num('glow', 'Glow', 0, 10, 0),
      select('finish', 'Finish', FINISH_OPTIONS, 'polished'), num('finishAmount', 'Finish amount', 0, 1, 0.6),
    ],
    surface: (c) => {
      const finish = String(c.v('finish'));
      return {
        shape: String(c.v('shape')) as SurfaceDecl['shape'],
        position: [Number(c.v('x')), Number(c.v('y')), Number(c.v('z'))],
        scale: [Number(c.v('scaleX')), Number(c.v('scaleY')), Number(c.v('scaleZ'))],
        spin: c.m('spin'),
        material: {
          albedo: c.mc('albedo') as never, metallic: c.m('metallic'),
          roughness: c.m('roughness'), clearcoat: c.m('clearcoat'), glow: c.m('glow'),
          ...(finish !== 'polished' ? { finish, finishAmount: c.m('finishAmount') } : {}),
        },
      };
    },
  },
  {
    type: 'environment', label: 'Sky & Optics', family: 'look',
    description: 'Studio softboxes, a dusk horizon or a lit room (cathedral, neon corridor, concert rig and more), screen-space mirror reflections, TAA, caustics and cinema lens optics.',
    inputs: [], outputs: [{ key: 'out', label: 'Sky & Optics', type: 'environment' }],
    params: [
      select('kind', 'Environment', [['studio', 'Dark studio'], ['dusk', 'Dusk horizon'], ...ENVIRONMENT_ROOMS.map((r): [string, string] => [r.value, r.label])]),
      num('intensity', 'Environment intensity', 0, 4, 1, 0.05),
      num('azimuth', 'Sun azimuth', -3.14, 3.14, 0.95), num('elevation', 'Sun elevation', -0.1, 1.4, 0.28),
      num('sunIntensity', 'Sun power', 0, 600, 95, 1), num('strips', 'Softbox strips', 0, 30, 8, 0.5),
      toggle('mirrorRoom', 'Mirror floor and ceiling controls', false),
      select('mirrorFloor', 'Mirror floor', [['water', 'Water'], ['mirror', 'Flat mirror'], ['off', 'Off']]),
      num('mirrorLow', 'Mirror floor height', -5, 0, -0.65), num('mirrorWaves', 'Ripple strength', 0, 2, 0.85),
      toggle('mirrorCeiling', 'Ceiling mirror', true), num('mirrorHigh', 'Ceiling height', 3.5, 12, 4.35),
      int('mirrorOrders', 'Reflections per side', 1, 4, 2),
      select('background', 'Background', [['scene', 'Scene'], ['color', 'Colour'], ['none', 'None (see-through)']]),
      color('backgroundColor', 'Background colour', [12, 14, 20]),
      num('ssr', 'Mirror reflections', 0, 1, 0.85), toggle('taa', 'Temporal AA', true),
      select('caustics', 'Caustics', [['off', 'Off'], ['auto', 'Auto'], ['floor', 'Floor only'], ['full', 'Every surface']], 'auto'),
      num('causticStrength', 'Caustic strength', 0, 3, 1.25),
      num('streak', 'Anamorphic streak', 0, 0.12, 0.008, 0.001),
      num('dispersion', 'Lens dispersion', 0, 0.025, 0.003, 0.001),
      num('vignette', 'Vignette', 0, 1.2, 0.28), num('shutter', 'Motion blur', 0, 0.8, 0),
      num('mist', 'Floor mist', 0, 1, 0, 0.01),
      num('fogReach', 'Haze reach (m)', 4, 200, 7, 1), num('fogScale', 'Haze thickness', 0, 40, 1, 0.1),
      num('fogGlow', 'Haze glow', 0, 0.3, 0.001, 0.001), color('fogColor', 'Haze color', [235, 235, 242]), num('fogLift', 'Haze height falloff', 0, 2, 0.1),
    ],
    environment: (c) => ({
      environment: {
        kind: String(c.v('kind')) as NonNullable<EnvironmentDecl['kind']>,
        azimuth: Number(c.v('azimuth')),
        elevation: Number(c.v('elevation')),
        sunIntensity: Number(c.v('sunIntensity')),
        strips: Number(c.v('strips')),
        ...(Number(c.v('intensity')) !== 1 ? { intensity: Number(c.v('intensity')) } : {}),
      },
      optics: {
        ...(c.v('mirrorRoom') ? {
          mirrorRoom: true,
          mirrorFloor: String(c.v('mirrorFloor')) as 'off' | 'mirror' | 'water', mirrorCeiling: !!c.v('mirrorCeiling'),
          mirrorLow: Number(c.v('mirrorLow')), mirrorHigh: Number(c.v('mirrorHigh')),
          mirrorWaves: Number(c.v('mirrorWaves')), mirrorOrders: Number(c.v('mirrorOrders')),
        } : {}),
        ...(c.v('background') && c.v('background') !== 'scene' ? { background: String(c.v('background')) as 'color' | 'none' } : {}),
        ...(c.v('background') === 'color' ? { backgroundColor: c.v('backgroundColor') as [number, number, number] } : {}),
        ssr: c.m('ssr') as number,
        taa: !!c.v('taa'),
        caustics: String(c.v('caustics')) as 'off' | 'auto' | 'floor' | 'full',
        causticStrength: Number(c.v('causticStrength')),
        streak: Number(c.v('streak')),
        dispersion: Number(c.v('dispersion')),
        vignette: Number(c.v('vignette')),
        shutter: Number(c.v('shutter')),
      },
      ...(() => {
        // Only what differs from the studio haze, so existing scenes keep their manifests.
        const fog: NonNullable<StageDecl['fog']> = {};
        if (Number(c.v('mist')) > 0) fog.mist = Number(c.v('mist'));
        const reach = c.m('fogReach'), thick = c.m('fogScale');
        if (reach !== 7) fog.far = reach as number;
        if (thick !== 1) fog.scale = thick as number;
        if (Number(c.v('fogGlow')) !== 0.001) fog.ambient = Number(c.v('fogGlow'));
        if (Number(c.v('fogLift')) !== 0.1) fog.falloff = Number(c.v('fogLift'));
        const col = c.v('fogColor') as number[];
        if (col.join() !== '235,235,242') fog.albedo = col.map((x) => Math.pow(x / 255, 2.2)) as [number, number, number];
        return Object.keys(fog).length ? { fog } : {};
      })(),
    }),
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
    description: 'A shadow-casting spotlight with optional gobo pattern aimed at the sculpture.',
    inputs: [], outputs: [{ key: 'out', label: 'Light', type: 'light' }],
    params: [
      num('x', 'X (m)', -6, 6, -2), num('y', 'Height (m)', 0, 8, 3.9), num('z', 'Z (m)', -6, 6, 1.4),
      num('targetX', 'Target X (m)', -6, 6, 0), num('targetY', 'Target Y (m)', -2, 6, 0.85), num('targetZ', 'Target Z (m)', -6, 6, 0),
      color('color', 'Color', [255, 240, 212]), num('intensity', 'Power', 0, 6000, 1100, 10),
      num('angle', 'Cone (rad)', 0.05, 1.4, 0.47),
      num('gobo', 'Gobo pattern', 0, 1, 0), num('goboScale', 'Gobo scale', 0.4, 10, 2.4),
      num('softness', 'Softness', 0, 4, 1.4),
    ],
    light: (c) => {
      const gobo = Number(c.v('gobo'));
      const softness = Number(c.v('softness'));
      const tx = Number(c.v('targetX'));
      const ty = Number(c.v('targetY'));
      const tz = Number(c.v('targetZ'));
      const customTarget = Math.abs(tx) > 1e-4 || Math.abs(ty - 0.85) > 1e-4 || Math.abs(tz) > 1e-4;
      return {
        position: [Number(c.v('x')), Number(c.v('y')), Number(c.v('z'))],
        ...(customTarget ? { target: [tx, ty, tz] as [number, number, number] } : {}),
        color: (c.v('color') as number[]).map((x) => Math.pow(x / 255, 2.2)) as [number, number, number],
        intensity: c.m('intensity'),
        angle: Number(c.v('angle')),
        ...(gobo > 0 ? { gobo, goboScale: Number(c.v('goboScale')) } : {}),
        ...(Math.abs(softness - 1.4) > 1e-3 ? { softness } : {}),
      };
    },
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
      int('mirrors','Mercury bodies',0,128,64),int('medusae','Medusae',0,48,24),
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
    description: 'Where the camera stands, its lens and optional continuous orbit/dolly/drift motion.',
    inputs: [], outputs: [{ key: 'out', label: 'Camera', type: 'camera' }],
    params: [
      num('orbit', 'Orbit', -3.14, 3.14, 0.2), num('distance', 'Distance (m)', 0.5, 12, 3.3),
      num('height', 'Height (m)', -2, 4, 0.25), num('targetX', 'Look at X (m)', -6, 6, 0),
      num('targetY', 'Look at height (m)', 0, 3, 0.85), num('targetZ', 'Look at Z (m)', -6, 6, 0),
      num('lens', 'Lens (mm)', 18, 135, 50, 1), num('sensorWidth', 'Sensor (mm)', 12, 70, 36, 1),
      num('roll', 'Dutch roll (°)', -45, 45, 0, 1), num('focus', 'Focus (m)', 0.5, 12, 3.2),
      num('fStop', 'Aperture (f)', 0.7, 16, 3.2, 0.1), num('bloom', 'Bloom', 0, 0.6, 0.04),
      num('exposure', 'Exposure', 0.1, 3, 1),
      num('orbitSpeed', 'Auto orbit', -1.5, 1.5, 0), num('dolly', 'Dolly breath (m)', 0, 3, 0),
      num('dollyPeriod', 'Dolly period (s)', 4, 120, 24, 1), num('drift', 'Handheld drift', 0, 1, 0),
    ],
    camera: (c) => {
      const out: Record<string, number> = Object.fromEntries(
        ['orbit', 'lens', 'focus', 'fStop', 'bloom', 'exposure'].map((k) => [k, c.s(k)]),
      );
      const sw = Number(c.v('sensorWidth'));
      if (sw && sw !== 36) out.sensorWidth = sw;
      const roll = Number(c.v('roll'));
      if (roll) out.roll = roll;
      // Placement and motion may follow a layer control (`$key`).
      for (const k of ['distance', 'height', 'targetX', 'targetY', 'targetZ']) out[k] = c.m(k) as number;
      const orbitSpeed = c.m('orbitSpeed') as number;
      const dolly = c.m('dolly') as number;
      const drift = c.m('drift') as number;
      if (orbitSpeed) out.orbitSpeed = orbitSpeed;
      if (dolly) { out.dolly = dolly; out.dollyPeriod = Number(c.v('dollyPeriod')); }
      if (drift) out.drift = drift;
      return out;
    },
  },
];

// ── Signals & Live Control ─────────────────────────────────────────────
const scalarOut = (key: string, label: string): PortDef => ({ key, label, type: 'scalar' });
/** A host slot times the node's Gain setting. */
const mulGain = (c: HostContext, slot: number) => {
  const g = c.arg('gain');
  return typeof g === 'number' && g === 1 ? slot : c.push({ kind: 'math', op: 'multiply', args: [{ s: slot }, g] });
};
const signals: NodeDef[] = [
  {
    type: 'audioBands', label: 'Audio Bands', family: 'signal', description: 'The music\'s level and bass, mid and high bands, 0 to 1.',
    inputs: [], outputs: [scalarOut('level', 'Level'), scalarOut('bass', 'Bass'), scalarOut('mid', 'Mid'), scalarOut('high', 'High')],
    params: [num('gain', 'Gain', 0, 4, 1)],
    signal: (c, port) => `(u.audio.${({ level: 'x', bass: 'y', mid: 'z', high: 'w' } as Record<string, string>)[port] ?? 'x'} * ${c.n('gain')})`,
    host: (c, port) => mulGain(c, c.push({ kind: 'source', source: `visual:${['level', 'bass', 'mid', 'high'].includes(port) ? port : 'level'}`, raw: true })),
  },
  {
    type: 'kickSnare', label: 'Kick & Snare', family: 'signal', description: 'Drum hits: each jumps to 1 on a hit and falls away.',
    inputs: [], outputs: [scalarOut('kick', 'Kick'), scalarOut('snare', 'Snare')], params: [num('gain', 'Gain', 0, 4, 1)],
    signal: (c, port) => `(${port === 'snare' ? 'snare()' : 'kick()'} * ${c.n('gain')})`,
    host: (c, port) => mulGain(c, c.push({ kind: 'source', source: port === 'snare' ? 'visual:snare' : 'visual:kick', raw: true })),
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
    host: (c) => c.push({ kind: 'lfo', shape: (['sine', 'triangle', 'saw', 'square'].includes(String(c.v('shape'))) ? String(c.v('shape')) : 'sine') as 'sine', rate: c.arg('rate'), depth: c.arg('depth'), offset: c.arg('offset') }),
  },
  {
    type: 'beatEnvelope', label: 'Beat Envelope', family: 'signal', description: 'Peaks on each beat of the tempo and decays before the next.',
    inputs: [], outputs: [scalarOut('out', 'Value')], params: [num('decay', 'Decay', 0.5, 20, 5)],
    signal: (c) => `exp(-u.transients.z * ${c.n('decay')})`,
    host: (c) => c.push({ kind: 'beat', decay: c.arg('decay') }),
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
    host: (c, port) => (port === 'time' ? c.push({ kind: 'time' }) : null),
  },
  {
    type: 'strandCoords', label: 'Strand Coordinates', family: 'signal', description: 'Where a point is: along its strand (0 root, 1 tip), which strand, and a random number per strand.',
    inputs: [], outputs: [scalarOut('along', 'Along'), scalarOut('index', 'Index'), scalarOut('fraction', 'Index 0-1'), scalarOut('random', 'Random')], params: [],
    signal: (_c, port) => ({ along: 't', index: 'f32(strip)', fraction: '(f32(strip) / max(f32(u.stripCount) - 1.0, 1.0))', random: 'hashU(strip + 101u)' } as Record<string, string>)[port] ?? 't',
  },
  {
    type: 'math', label: 'Math', family: 'signal', description: 'Combine or shape signals: add, subtract, multiply, divide, min, max, mix, sin, cos, abs, pow, fract, smoothstep or clamp.',
    inputs: [], outputs: [scalarOut('out', 'Value')],
    params: [
      select('op', 'Operation', [
        ['add', 'Add'], ['subtract', 'Subtract'], ['multiply', 'Multiply'], ['divide', 'Divide'],
        ['min', 'Min'], ['max', 'Max'], ['mix', 'Mix'],
        ['sin', 'Sin(A * B)'], ['cos', 'Cos(A * B)'], ['abs', 'Abs(A)'], ['pow', 'Pow(|A|, B)'],
        ['fract', 'Fract(A)'], ['smoothstep', 'Smoothstep'], ['clamp', 'Clamp 0..1'],
      ], 'multiply'),
      num('a', 'A', -10, 10, 1), num('b', 'B', -10, 10, 1), num('mixT', 'Mix amount', 0, 1, 0.5),
    ],
    signal: (c) => {
      const [a, b] = [c.n('a'), c.n('b')];
      const ops: Record<string, string> = {
        add: `(${a} + ${b})`,
        subtract: `(${a} - ${b})`,
        multiply: `(${a} * ${b})`,
        divide: `(${a} / select(${b}, 1e-4, abs(${b}) < 1e-4))`,
        min: `min(${a}, ${b})`,
        max: `max(${a}, ${b})`,
        mix: `mix(${a}, ${b}, ${c.n('mixT')})`,
        sin: `sin(${a} * ${b})`,
        cos: `cos(${a} * ${b})`,
        abs: `abs(${a})`,
        pow: `pow(max(abs(${a}), 1e-4), clamp(${b}, -4.0, 4.0))`,
        fract: `fract(${a})`,
        smoothstep: `smoothstep(min(${b}, ${c.n('mixT')}), max(${b}, ${c.n('mixT')}) + 1e-4, ${a})`,
        clamp: `clamp(${a}, 0.0, 1.0)`,
      };
      return ops[String(c.v('op'))] ?? ops.multiply;
    },
    host: (c) => {
      const op = String(c.v('op'));
      const known = ['add', 'subtract', 'multiply', 'divide', 'min', 'max', 'mix', 'sin', 'cos', 'abs', 'pow', 'fract', 'smoothstep', 'clamp'];
      return c.push({ kind: 'math', op: (known.includes(op) ? op : 'multiply') as 'add', args: [c.arg('a'), c.arg('b'), c.arg('mixT')] });
    },
  },
  {
    type: 'colorPalette', label: 'Cosine Color Palette', family: 'signal',
    description: 'Turns any scalar signal (along strand, audio, LFO, field proximity) into a continuous linear RGB spectrum right in the GPU kernel.',
    inputs: [], outputs: [{ key: 'out', label: 'Color', type: 'color' }],
    params: [
      select('palette', 'Palette', [
        ['iridescent', 'Iridescent prism'], ['molten', 'Molten ember'], ['bioluminescent', 'Bioluminescent'],
        ['ultraviolet', 'Ultraviolet'], ['aurora', 'Aurora borealis'], ['porcelain', 'Warm porcelain'],
        ['obsidian-gold', 'Obsidian gold'], ['acid-chrome', 'Acid chrome'],
      ]),
      num('input', 'Input', -10, 10, 0), num('shift', 'Phase shift', -2, 2, 0),
      num('cycles', 'Cycles', 0.1, 4, 1), num('gain', 'Brightness', 0, 3, 1),
    ],
    signal: (c) => {
      const palettes: Record<string, [string, string, string, string]> = {
        iridescent: ['vec3f(0.5, 0.5, 0.5)', 'vec3f(0.5, 0.5, 0.5)', 'vec3f(1.0, 1.0, 1.0)', 'vec3f(0.0, 0.33, 0.67)'],
        molten: ['vec3f(0.55, 0.22, 0.06)', 'vec3f(0.45, 0.32, 0.14)', 'vec3f(1.0, 0.8, 0.5)', 'vec3f(0.0, 0.12, 0.28)'],
        bioluminescent: ['vec3f(0.18, 0.48, 0.56)', 'vec3f(0.28, 0.45, 0.44)', 'vec3f(1.0, 1.0, 0.8)', 'vec3f(0.42, 0.12, 0.04)'],
        ultraviolet: ['vec3f(0.38, 0.16, 0.55)', 'vec3f(0.42, 0.35, 0.45)', 'vec3f(1.0, 1.0, 1.0)', 'vec3f(0.68, 0.25, 0.08)'],
        aurora: ['vec3f(0.24, 0.52, 0.42)', 'vec3f(0.32, 0.46, 0.48)', 'vec3f(1.0, 0.9, 1.0)', 'vec3f(0.22, 0.05, 0.58)'],
        porcelain: ['vec3f(0.72, 0.64, 0.56)', 'vec3f(0.22, 0.18, 0.15)', 'vec3f(1.0, 1.0, 1.0)', 'vec3f(0.0, 0.08, 0.18)'],
        'obsidian-gold': ['vec3f(0.48, 0.34, 0.12)', 'vec3f(0.46, 0.34, 0.16)', 'vec3f(1.0, 0.9, 0.7)', 'vec3f(0.04, 0.12, 0.24)'],
        'acid-chrome': ['vec3f(0.45, 0.56, 0.32)', 'vec3f(0.5, 0.44, 0.5)', 'vec3f(1.0, 1.0, 1.0)', 'vec3f(0.14, 0.02, 0.62)'],
      };
      const [a, b, freq, ph] = palettes[String(c.v('palette'))] ?? palettes.iridescent;
      return `(max(vec3f(0.0), (${a} + ${b} * cos(TAU * (${freq} * ((${c.n('input')}) * ${c.n('cycles')} + ${c.n('shift')}) + ${ph})))) * ${c.n('gain')})`;
    },
  },
  {
    type: 'fieldProbe', label: 'Field Distance Probe', family: 'signal',
    description: 'Samples a wired SDF field at every vertex, outputting signed distance and a glowing surface-proximity pulse.',
    inputs: [FIELD_IN], outputs: [scalarOut('dist', 'Distance'), scalarOut('proximity', 'Proximity')],
    params: [num('sharpness', 'Falloff', 0.2, 20, 4)],
    signal: (c, port) => {
      const f = c.field('field');
      const d = f.eval(c.geoPos);
      return port === 'proximity' ? `exp(-abs(${d}) * ${c.n('sharpness')})` : `(${d})`;
    },
  },
  {
    type: 'remap', label: 'Remap', family: 'signal', description: 'Maps a value from one range to another, clamped.',
    inputs: [], outputs: [scalarOut('out', 'Value')],
    params: [num('in', 'Input', -10, 10, 0), num('inMin', 'From min', -10, 10, 0), num('inMax', 'From max', -10, 10, 1), num('outMin', 'To min', -10, 10, 0), num('outMax', 'To max', -10, 10, 1)],
    signal: (c) => `mix(${c.n('outMin')}, ${c.n('outMax')}, clamp((${c.n('in')} - ${c.n('inMin')}) / max(${c.n('inMax')} - ${c.n('inMin')}, 1e-5), 0.0, 1.0))`,
    host: (c) => c.push({ kind: 'math', op: 'remap', args: [c.arg('in'), c.arg('inMin'), c.arg('inMax'), c.arg('outMin'), c.arg('outMax')] }),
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
    type: 'menuControl', label: 'Menu Control', family: 'signal',
    description: 'A menu on the layer. Its output is the chosen entry\'s number (0 for the first): wire it into a setting that picks by number.',
    inputs: [], outputs: [scalarOut('out', 'Choice')],
    params: [{ key: 'name', label: 'Name', kind: 'text', default: 'Choice' }, { key: 'group', label: 'Group', kind: 'text', default: 'Controls' },
      { key: 'options', label: 'Entries (value=Label|…)', kind: 'text', default: 'a=First|b=Second' }, { key: 'default', label: 'Default value', kind: 'text', default: 'a' }],
    signal: (c) => `param(${c.slot()}u)`,
  },
  {
    type: 'toggleControl', label: 'Toggle Control', family: 'signal',
    description: 'An on/off switch on the layer: 1 when on, 0 when off.',
    inputs: [], outputs: [scalarOut('out', 'On')],
    params: [{ key: 'name', label: 'Name', kind: 'text', default: 'On' }, { key: 'group', label: 'Group', kind: 'text', default: 'Controls' }, toggle('default', 'On by default', true)],
    signal: (c) => `param(${c.slot()}u)`,
  },
  {
    type: 'midiCc', label: 'MIDI / OSC Control', family: 'signal',
    description: 'A control meant for a MIDI knob or OSC address: map it with MIDI learn on the layer.',
    inputs: [], outputs: [scalarOut('out', 'Value')],
    params: [{ key: 'name', label: 'Name', kind: 'text', default: 'Knob' }, { key: 'group', label: 'Group', kind: 'text', default: 'MIDI' }, num('min', 'Min', -1000, 1000, 0), num('max', 'Max', -1000, 1000, 1), num('default', 'Default', -1000, 1000, 0)],
    signal: (c) => `param(${c.slot()}u)`,
  },
];

// ── Sub-block (its pins come from the blocks folded inside: subBlocks.ts) ──
const subBlock: NodeDef = {
  type: 'subBlock', label: 'Sub-block', family: 'custom',
  description: 'Blocks folded into one (⌘G). Save it to My blocks to use it in any graph; Ungroup unfolds it.',
  inputs: [], outputs: [],
  params: [{ key: 'title', label: 'Name', kind: 'text', default: 'Sub-block' }, { key: 'inner', label: 'Blocks', kind: 'text', default: '' }],
};

// ── Reroute ────────────────────────────────────────────────────────────
const reroute: NodeDef = {
  type: 'reroute', label: 'Reroute', family: 'output',
  description: 'A dot that bends a wire, to keep a busy graph tidy.',
  inputs: [{ key: 'in', label: 'In', type: 'any' }], outputs: [{ key: 'out', label: 'Out', type: 'any' }], params: [],
};

// ── Output ─────────────────────────────────────────────────────────────
const output: NodeDef = {
  type: 'output', label: 'Apparition Output', family: 'output',
  description: 'What the system renders: meshes with materials, glass or liquid matter, cloth, stage surfaces, particle swarms, lights, camera, sky & smoke.',
  inputs: [
    { key: 'meshA', label: 'Mesh 1', type: 'geo' }, { key: 'materialA', label: 'Material 1', type: 'material' },
    { key: 'meshB', label: 'Mesh 2', type: 'geo' }, { key: 'materialB', label: 'Material 2', type: 'material' },
    { key: 'glass', label: 'Glass', type: 'glass' }, { key: 'lenses', label: 'Optical Lenses', type: 'lens', multi: true }, { key: 'matter', label: 'Matter', type: 'matter' },
    { key: 'cloth', label: 'Cloth', type: 'cloth', multi: true },
    { key: 'surfaces', label: 'Stage', type: 'surface', multi: true },
    { key: 'particles', label: 'Swarm', type: 'particles' },
    { key: 'goo', label: 'Goo', type: 'goo' },
    { key: 'ink', label: 'Ink', type: 'ink' },
    { key: 'field', label: 'Particle Field', type: 'pfield' },
    { key: 'lights', label: 'Lights', type: 'light', multi: true },
    { key: 'environment', label: 'Sky & Optics', type: 'environment' },
    { key: 'skydome', label: '3D Skydome', type: 'skydome' },
    { key: 'fur', label: 'Fur', type: 'fur' },
    { key: 'artMedium', label: 'Art Medium', type: 'artMedium' },
    { key: 'opticalLens', label: 'Lens & GI', type: 'opticalLens' },
    { key: 'pelagic', label: 'Life', type: 'pelagic' }, { key: 'school', label: 'School', type: 'school' },
    { key: 'plankton', label: 'Particles', type: 'plankton' }, { key: 'thermocline', label: 'Splats', type: 'thermocline' },
    { key: 'camera', label: 'Camera', type: 'camera' }, { key: 'smoke', label: 'Haze', type: 'smoke' }, { key:'fluid',label:'Fluid',type:'fluid' },
    { key: 'picture', label: 'Picture effects', type: 'texture' },
    { key: 'forms', label: 'More forms', type: 'geo', multi: true },
    { key: 'media', label: 'Media', type: 'media', multi: true },
  ],
  outputs: [], params: [],
};

// ── Built-in Specter vocabulary ────────────────────────────────────────
// Forms, motions, surfaces and lamps taken from the hand-made Specters
// (Molting Mill, Cathedral Loom, Obsidian Flora, Fracture Engine, Chrono
// Orrery), so a graph, and Random, can reach the same look.
const MICRO = select('micro', 'Micro surface', [['none', 'Smooth'], ['brushed', 'Brushed'], ['hammered', 'Hammered'], ['frost', 'Frosted'], ['stone', 'Stone'], ['liquid', 'Liquid']], 'none');
const specterForms: NodeDef[] = [
  {
    type: 'peelFoils', label: 'Peeling Foils', family: 'form',
    description: 'Foils and wires rooted on a sphere, peeling back in families like Molting Mill. A share of the wires run hot.',
    inputs: [], outputs: [{ key: 'out', label: 'Foils', type: 'strands' }],
    params: [int('count', 'Strands', 4, 600, 140), num('radiusM', 'Core radius (m)', 0.1, 1.5, 0.48), num('length', 'Length (m)', 0.1, 2.5, 0.95),
      num('peel', 'Peel', -2, 2, 0.9), int('families', 'Families', 1, 7, 5), num('width', 'Foil width (mm)', 0.5, 60, 14, 0.5), num('wires', 'Wire share', 0, 1, 0.55),
      num('hot', 'Hot share', 0, 0.4, 0.08, 0.005), color('hotColor', 'Hot color', [185, 255, 14]), DETAIL, LANES],
    shape: stripShape,
    strand: (c) => `let k = f32(strip);
    let n = max(f32(u.stripCount), 1.0);
    let y0 = 1.0 - 2.0 * (k + 0.5) / n;
    let ring = sqrt(max(0.0, 1.0 - y0 * y0));
    let a = k * 2.39996323;
    let normal = vec3f(cos(a) * ring, y0, sin(a) * ring);
    let fam = f32(strip % max(1u, u32(${c.n('families')})));
    let side = normalize(cross(normal, vec3f(0.0, 1.0, 0.0)) + vec3f(1e-4, 0.0, 0.0));
    let yaw = (fam / max(1.0, ${c.n('families')}) - 0.5) * 1.4;
    let along = rotY(side, yaw);
    let bendA = ${c.n('peel')} * t * t * (0.7 + 0.6 * hashU(strip + 9u));
    s.dir = normalize(normal * cos(bendA) + along * sin(bendA));
    s.root = ${HUB} + normal * ${c.n('radiusM')};
    s.p = s.root + (normal * t * (1.0 - 0.3 * abs(bendA)) + along * 0.45 * bendA * t) * ${c.n('length')};
    let wire = hashU(strip + 31u) < ${c.n('wires')};
    s.radius = select(${c.n('width')} * 0.001 * pow(sin(PI * clamp(t, 0.02, 0.98)), 0.5), 0.0012, wire);
    s.flat = select(1.0, 0.0, wire);
    if (hashU(strip + 77u) < ${c.n('hot')}) { s.glow += ${c.col('hotColor')} * 0.8; }`,
  },
  {
    type: 'whorl', label: 'Golden Whorl Blades', family: 'form',
    description: 'Cupped blades on a golden spiral, inner ones closed and outer ones open, like Obsidian Flora.',
    inputs: [], outputs: [{ key: 'out', label: 'Blades', type: 'strands' }],
    params: [int('count', 'Blades', 3, 400, 55), num('length', 'Length (m)', 0.1, 2, 0.75), num('open', 'Open', 0, 1.6, 0.85), num('closed', 'Heart closed', 0, 1.6, 0.15),
      num('cup', 'Cup', -1, 1, 0.35), num('width', 'Width (mm)', 2, 200, 70, 1), num('rise', 'Rise (m)', 0, 1, 0.22), DETAIL, LANES],
    shape: stripShape,
    strand: (c) => `let k = f32(strip);
    let f = (k + 0.5) / max(f32(u.stripCount), 1.0);
    let a = k * 2.39996323;
    let lift = mix(${c.n('closed')}, ${c.n('open')}, sqrt(f));
    s.dir = vec3f(cos(a) * sin(1.5707963 - lift), cos(1.5707963 - lift), sin(a) * sin(1.5707963 - lift));
    s.root = ${HUB} + vec3f(0.0, -${c.n('rise')} * (1.0 - f), 0.0);
    let out = vec3f(cos(a), 0.0, sin(a));
    s.p = s.root + s.dir * t * ${c.n('length')} * (0.55 + 0.45 * f) - out * ${c.n('cup')} * t * t * 0.25 * ${c.n('length')};
    s.radius = ${c.n('width')} * 0.0005 * pow(sin(PI * clamp(t, 0.01, 0.99)), 0.7) * (0.6 + 0.4 * f);
    s.flat = 1.0;`,
  },
  {
    type: 'gimbalRings', label: 'Gimbal Rings', family: 'form',
    description: 'Nested flat bands that counter-rotate on tilted axes, like Chrono Orrery.',
    inputs: [], outputs: [{ key: 'out', label: 'Rings', type: 'strands' }],
    params: [int('count', 'Rings', 1, 24, 7), num('radiusM', 'Inner radius (m)', 0.1, 2, 0.42), num('gap', 'Gap (m)', 0.02, 0.6, 0.12), num('band', 'Band (mm)', 2, 120, 34, 1),
      num('spin', 'Spin', -3, 3, 0.61), num('tilt', 'Precession', 0, 1.5, 0.82), select('detail', 'Detail', [['96', 'Fine · 96 rows'], ['144', 'Ultra · 144 rows'], ['192', 'Max · 192 rows']], '144'), LANES],
    shape: stripShape,
    strand: (c) => `let k = f32(strip);
    let a = TAU * t;
    let r = ${c.n('radiusM')} + k * ${c.n('gap')};
    let dirSign = select(1.0, -1.0, (strip % 2u) == 1u);
    let spin = loopSpin(${c.n('spin')} * (1.0 + 0.13 * k)) * dirSign;
    let tilt = ${c.n('tilt')} * (0.35 + 0.65 * hashU(strip + 4u)) * sin(loopSpin(0.21) + k);
    var q = vec3f(cos(a) * r, 0.0, sin(a) * r);
    q = rotY(rotX(rotY(q, spin), tilt), k * 0.9);
    s.root = ${HUB};
    s.dir = normalize(q + vec3f(1e-4));
    s.p = ${HUB} + q;
    s.radius = ${c.n('band')} * 0.0005;
    s.flat = 1.0;`,
  },
  {
    type: 'archStrings', label: 'Arch Strings', family: 'form',
    description: 'Banks of strings strung from a floor rail up to an arch, like Cathedral Loom.',
    inputs: [], outputs: [{ key: 'out', label: 'Strings', type: 'strands' }],
    params: [int('count', 'Strings', 2, 800, 230), int('banks', 'Banks', 1, 9, 5), num('span', 'Span (m)', 0.3, 6, 2.6), num('top', 'Arch top (m)', 0.4, 4, 2.3),
      num('curve', 'Arch curve', 0, 1.5, 0.45), num('depth', 'Bank depth (m)', 0, 1, 0.16), num('slack', 'Slack (m)', 0, 0.3, 0.03), num('radius', 'Thickness (mm)', 0.2, 12, 1.4, 0.1), DETAIL, select('lanes', 'Sides', [['6', '6'], ['8', '8']], '8')],
    shape: stripShape,
    strand: (c) => `let banks = max(1u, u32(${c.n('banks')}));
    let perBank = max(1u, u.stripCount / banks);
    let b = f32(strip % banks);
    let i = f32(strip / banks);
    let x = (i / max(1.0, f32(perBank) - 1.0) - 0.5) * ${c.n('span')};
    let z = (b - (f32(banks) - 1.0) * 0.5) * ${c.n('depth')};
    let top = ${c.n('top')} - ${c.n('curve')} * x * x;
    s.root = vec3f(x, 0.05, z);
    s.dir = vec3f(0.0, 1.0, 0.0);
    s.p = mix(s.root, vec3f(x, top, z), t) + vec3f(0.0, 0.0, ${c.n('slack')} * sin(PI * t));
    s.radius = ${c.n('radius')} * 0.001;`,
  },
  {
    type: 'needles', label: 'Ferro Needles', family: 'form',
    description: 'Tapered spikes standing out of a sphere, growing with the bass, like the Fracture Engine needles.',
    inputs: [], outputs: [{ key: 'out', label: 'Needles', type: 'strands' }],
    params: [int('count', 'Needles', 8, 2000, 520), num('radiusM', 'Sphere radius (m)', 0.1, 1.5, 0.5), num('length', 'Length (m)', 0.02, 1.2, 0.32), num('react', 'Bass growth', 0, 2, 0.8),
      num('radius', 'Base (mm)', 0.5, 40, 9, 0.5), select('detail', 'Detail', [['24', 'Light'], ['48', 'Fine']], '24'), select('lanes', 'Sides', [['6', '6'], ['9', '9']], '6')],
    shape: stripShape,
    strand: (c) => `let k = f32(strip);
    let n = max(f32(u.stripCount), 1.0);
    let y0 = 1.0 - 2.0 * (k + 0.5) / n;
    let ring = sqrt(max(0.0, 1.0 - y0 * y0));
    let a = k * 2.39996323;
    s.dir = vec3f(cos(a) * ring, y0, sin(a) * ring);
    s.root = ${HUB} + s.dir * ${c.n('radiusM')};
    let grow = ${c.n('length')} * (0.35 + hashU(strip + 2u) * 0.65) * (1.0 + ${c.n('react')} * u.audio.y);
    s.p = s.root + s.dir * t * grow;
    s.radius = ${c.n('radius')} * 0.001 * (1.0 - t * 0.96);`,
  },
  {
    type: 'faultSlabs', label: 'Fault Slabs', family: 'form',
    description: 'A drum, obelisk or hourglass of slabs cut along staggered fault lines, like the Fracture Engine shell.',
    inputs: [], outputs: [{ key: 'out', label: 'Slabs', type: 'blocks' }],
    params: [int('rings', 'Rings', 2, 40, 10), int('lanes', 'Lanes', 3, 64, 16), select('silhouette', 'Silhouette', [['drum', 'Drum'], ['obelisk', 'Obelisk'], ['hourglass', 'Hourglass'], ['diamond', 'Diamond']]),
      num('radiusM', 'Radius (m)', 0.2, 2.5, 0.75), num('height', 'Height (m)', 0.3, 4, 1.9), num('depth', 'Thickness (m)', 0.01, 0.5, 0.09), num('gap', 'Gap', 0, 0.5, 0.07), num('stagger', 'Fault stagger', 0, 1, 0.5)],
    shape: (c) => ({ kind: 'blocks', maxStrips: Number(c.v('rings')) * Number(c.v('lanes')), steps: 1, lanes: 1 }),
    block: (c) => {
      const lanes = Math.max(3, Math.round(Number(c.v('lanes'))));
      const sil: Record<string, string> = {
        drum: '1.0', obelisk: '(1.0 - 0.7 * h)', hourglass: '(0.45 + 0.55 * abs(h * 2.0 - 1.0))', diamond: '(1.0 - abs(h * 2.0 - 1.0) * 0.85)',
      };
      return `let lanes = ${lanes}u;
    let rings = max(1.0, ceil(f32(u.stripCount) / f32(lanes)));
    let ri = f32(index / lanes);
    let h = (ri + 0.5) / rings;
    let shift = ${c.n('stagger')} * select(0.0, 0.5, (index / lanes) % 2u == 1u) + 0.15 * hashU(index / lanes + 40u);
    let a = (f32(index % lanes) + shift) / f32(lanes) * TAU;
    let r = ${c.n('radiusM')} * ${sil[String(c.v('silhouette'))] ?? sil.drum};
    let ringH = ${c.n('height')} / rings;
    b.center = vec3f(cos(a) * r, 0.08 + (ri + 0.5) * ringH, sin(a) * r);
    b.size = vec3f(TAU * r / f32(lanes) * (1.0 - ${c.n('gap')}), ringH * (1.0 - ${c.n('gap')}), ${c.n('depth')});
    b.rotation = vec3f(0.0, 1.5707963 - a, 0.0);
    b.root = b.center;`;
    },
  },
];

const specterDeformers: NodeDef[] = [
  {
    type: 'pluck', label: 'Pluck', family: 'deform',
    description: 'Strings ring in a harmonic when the kick (or any wired signal) strikes, then decay, like Cathedral Loom.',
    inputs: GEO_IN, outputs: GEO_OUT,
    params: [num('mode', 'Harmonic', 1, 7, 3, 1), num('amplitude', 'Amplitude (m)', 0, 0.3, 0.05), num('strike', 'Strike', 0, 1, 1), num('pitch', 'Pitch', 1, 40, 14)],
    strand: (c) => `let side = normalize(cross(s.dir, vec3f(0.0, 0.0, 1.0)) + vec3f(1e-4, 0.0, 0.0));
    let hit = max(kick(), 0.0) * ${c.n('strike')} * (0.6 + 0.4 * hashU(strip + 61u));
    s.p += side * sin(round(${c.n('mode')}) * PI * t) * sin(loopSpin(${c.n('pitch')}) + f32(strip)) * hit * ${c.n('amplitude')};
    s.glow += vec3f(0.9, 0.75, 0.5) * hit * 0.08 * sin(PI * t);`,
    block: (c) => `b.center.z += sin(loopSpin(${c.n('pitch')}) + f32(index)) * kick() * ${c.n('strike')} * ${c.n('amplitude')};`,
  },
  {
    type: 'counterRotate', label: 'Counter-Rotate', family: 'deform',
    description: 'Turns alternate strands or blocks in opposite directions about the vertical axis.',
    inputs: GEO_IN, outputs: GEO_OUT,
    params: [num('speed', 'Speed', -3, 3, 0.35), num('spread', 'Speed spread', 0, 1, 0.3)],
    strand: (c) => `let dirSign = select(1.0, -1.0, (strip % 2u) == 1u);
    let turn = loopSpin(${c.n('speed')} * (1.0 + ${c.n('spread')} * hashU(strip + 5u))) * dirSign;
    s.p = ${HUB} + rotY(s.p - ${HUB}, turn);
    s.root = ${HUB} + rotY(s.root - ${HUB}, turn);
    s.dir = rotY(s.dir, turn);`,
    block: (c) => `let dirSign = select(1.0, -1.0, (index % 2u) == 1u);
    let turn = loopSpin(${c.n('speed')} * (1.0 + ${c.n('spread')} * hashU(index + 5u))) * dirSign;
    b.center = ${HUB} + rotY(b.center - ${HUB}, turn);
    b.rotation.y += turn;`,
  },
];

/** Named surfaces from the built-ins: [albedo, metallic, roughness, clearcoat, glow, finish]. */
export const SURFACES: Record<string, { label: string; albedo: [number, number, number]; metallic: number; roughness: number; clearcoat: number; glow: number; iridescence?: number; film?: number; anisotropy?: number; sss?: number; sheen?: number; micro?: string; microStrength?: number }> = {
  chrome: { label: 'Mill chrome', albedo: [208, 214, 221], metallic: 1, roughness: 0.085, clearcoat: 0.3, glow: 4 },
  steel: { label: 'Loom steel', albedo: [222, 232, 243], metallic: 1, roughness: 0.1, clearcoat: 0.35, glow: 3, anisotropy: 0.55, micro: 'brushed', microStrength: 0.35 },
  silver: { label: 'Flora silver', albedo: [196, 198, 204], metallic: 0.92, roughness: 0.145, clearcoat: 0.38, glow: 4, iridescence: 0.25, film: 420 },
  porcelain: { label: 'Orrery porcelain', albedo: [241, 225, 199], metallic: 0.03, roughness: 0.39, clearcoat: 0.52, glow: 1.5, sss: 0.35 },
  obsidian: { label: 'Obsidian', albedo: [22, 22, 26], metallic: 0.2, roughness: 0.06, clearcoat: 0.9, glow: 6, iridescence: 0.45, film: 640 },
  oilslick: { label: 'Oil slick', albedo: [60, 62, 70], metallic: 1, roughness: 0.12, clearcoat: 0.6, glow: 5, iridescence: 0.9, film: 520 },
  gold: { label: 'Brushed gold', albedo: [232, 188, 112], metallic: 1, roughness: 0.2, clearcoat: 0.2, glow: 3, anisotropy: 0.7, micro: 'brushed', microStrength: 0.45 },
  slate: { label: 'Fracture slate', albedo: [74, 72, 70], metallic: 0.15, roughness: 0.55, clearcoat: 0.1, glow: 8, micro: 'stone', microStrength: 0.5 },
  pearl: { label: 'Pearl', albedo: [236, 232, 226], metallic: 0.2, roughness: 0.22, clearcoat: 0.8, glow: 2, iridescence: 0.55, film: 380, sheen: 0.4 },
  copper: { label: 'Hammered copper', albedo: [214, 134, 96], metallic: 1, roughness: 0.24, clearcoat: 0.15, glow: 4, micro: 'hammered', microStrength: 0.5 },
};

const specterLooks: NodeDef[] = [
  {
    type: 'surface', label: 'Surface Finish', family: 'look',
    description: 'A full surface: base color, metal and roughness, plus thin-film iridescence, brushed anisotropy, subsurface glow, sheen and a micro pattern.',
    inputs: [], outputs: [{ key: 'out', label: 'Material', type: 'material' }],
    params: [select('preset', 'Start from', Object.entries(SURFACES).map(([k, s]) => [k, s.label]), 'chrome'),
      color('albedo', 'Base color', [208, 214, 221]), num('metallic', 'Metallic', 0, 1, 1), num('roughness', 'Roughness', 0.02, 1, 0.085), num('clearcoat', 'Clear coat', 0, 1, 0.3), num('glow', 'Glow', 0, 40, 4, 0.1),
      num('iridescence', 'Iridescence', 0, 1, 0), num('film', 'Film (nm)', 50, 1200, 450, 5), num('anisotropy', 'Brushed', -1, 1, 0), num('sss', 'Subsurface', 0, 1, 0), num('sheen', 'Sheen', 0, 1, 0),
      MICRO, num('microStrength', 'Micro strength', 0, 1, 0.3)],
    material: (c) => ({
      albedo: c.mc('albedo') as never, metallic: c.m('metallic'), roughness: c.m('roughness'), clearcoat: c.m('clearcoat'), glow: c.m('glow'),
      finish: {
        iridescence: Number(c.v('iridescence')), filmThicknessNm: Number(c.v('film')), anisotropy: Number(c.v('anisotropy')),
        sss: Number(c.v('sss')), sheen: Number(c.v('sheen')),
        ...(c.v('micro') !== 'none' ? { microPattern: String(c.v('micro')) as MaterialFinish['microPattern'], microStrength: Number(c.v('microStrength')), microScale: 90 } : {}),
      },
    }),
  },
  {
    type: 'practicalLamp', label: 'Practical Lamp', family: 'look',
    description: 'A lamp you can see: a glowing bulb in the scene that also casts a shadowing spot, like the Mill and Loom lamps.',
    inputs: [], outputs: [{ key: 'out', label: 'Light', type: 'light' }],
    params: [num('x', 'X (m)', -4, 4, 0.9), num('y', 'Height (m)', 0, 5, 2.3), num('z', 'Z (m)', -4, 4, 0.6), color('color', 'Color', [255, 196, 140]),
      num('intensity', 'Power', 0, 4000, 420, 10), num('angle', 'Cone (rad)', 0.2, 1.6, 1.0), num('bulb', 'Bulb (m)', 0.005, 0.3, 0.035, 0.005), num('glowAmount', 'Bulb glow', 0, 200, 60, 1)],
    light: (c) => ({
      position: [Number(c.v('x')), Number(c.v('y')), Number(c.v('z'))],
      color: (c.v('color') as number[]).map((x) => Math.pow(x / 255, 2.2)) as [number, number, number],
      intensity: c.m('intensity'), angle: Number(c.v('angle')),
      lamp: { radius: Number(c.v('bulb')), glow: Number(c.v('glowAmount')) },
    }),
  },
  {
    type: 'areaLight', label: 'Cinema Area Light', family: 'look',
    description: 'Physically shaded LTC softbox, LED strip, beauty-dish disc or neon tube with Kelvin temperature, theatrical gels and optional camera-visible light card.',
    inputs: [], outputs: [{ key: 'out', label: 'Light', type: 'light' }],
    params: [
      select('kind', 'Fixture shape', [['rect', 'Softbox (Rect)'], ['strip', 'LED Strip'], ['disc', 'Beauty Dish (Disc)'], ['tube', 'Neon Tube']], 'rect'),
      num('x', 'X (m)', -8, 8, -2.2), num('y', 'Height (m)', 0, 8, 2.4), num('z', 'Z (m)', -8, 8, 1.8),
      num('targetX', 'Aim X (m)', -4, 4, 0), num('targetY', 'Aim Y (m)', 0, 4, 0.9), num('targetZ', 'Aim Z (m)', -4, 4, 0),
      num('width', 'Width (m)', 0.05, 6, 1.4), num('height', 'Height (m)', 0.05, 6, 0.9), num('radius', 'Radius (m)', 0.02, 3, 0.5),
      num('kelvin', 'Kelvin (K)', 1500, 15000, 5600, 50),
      select('gel', 'Theatrical gel', THEATRICAL_GELS.map((g): [string, string] => [g.id, g.id === 'none' ? g.label : `${g.code} · ${g.label}`]), 'none'),
      num('intensity', 'Power', 0, 120, 14, 0.5),
      num('roll', 'Roll (rad)', -3.14, 3.14, 0),
      num('visible', 'Visible card', 0, 2, 0.45),
      toggle('twoSided', 'Two-sided', false),
      num('softFalloff', 'Soft falloff', 0.2, 4, 1),
    ],
    areaLight: (c) => {
      const gel = String(c.v('gel'));
      return {
        kind: String(c.v('kind')) as AreaLightDecl['kind'],
        position: [Number(c.v('x')), Number(c.v('y')), Number(c.v('z'))],
        target: [Number(c.v('targetX')), Number(c.v('targetY')), Number(c.v('targetZ'))],
        width: c.m('width'),
        height: c.m('height'),
        radius: c.m('radius'),
        kelvin: c.m('kelvin'),
        ...(gel !== 'none' ? { gel } : {}),
        intensity: c.m('intensity'),
        roll: c.m('roll'),
        visible: c.m('visible'),
        twoSided: !!c.v('twoSided'),
        softFalloff: Number(c.v('softFalloff')),
      };
    },
  },
  {
    type: 'skydome', label: 'Animated 3D Skydome', family: 'look',
    description: 'Loop-exact 360° procedural 3D skydome / cubemap (Aurora, Nebula, Sunset Clouds, Stained Glass, Underwater Caustics, Cyber Rain, Holodeck, Sumi Sky) visible behind all geometry and refracted by lenses.',
    inputs: [], outputs: [{ key: 'out', label: '3D Skydome', type: 'skydome' }],
    params: [
      select('mode', 'Skydome style', [
        ['aurora', 'Aurora Borealis Ribbons'],
        ['nebula', 'Deep Space Nebula'],
        ['sunset-clouds', 'Volumetric Sunset Clouds'],
        ['stained-glass', 'Cathedral Stained Glass'],
        ['underwater-caustics', 'Underwater Caustics Dome'],
        ['cyber-rain', 'Cyberpunk Neon Rain'],
        ['holodeck', 'Sci-Fi Holodeck Grid'],
        ['sumi-sky', 'Sumi-e Ink Wash Sky'],
      ], 'aurora'),
      num('intensity', 'Brightness', 0.05, 4, 1.15, 0.05),
      num('speed', 'Animation speed', -4, 4, 1.0, 0.05),
      num('rotation', 'Azimuth spin (rad)', -6.28, 6.28, 0, 0.05),
      num('scale', 'Pattern scale', 0.25, 4, 1.0, 0.05),
      color('colorA', 'Primary sky color', [28, 224, 178]),
      color('colorB', 'Secondary sky color', [118, 62, 245]),
      color('colorC', 'Zenith / shadow color', [6, 12, 28]),
    ],
    skydome: (c) => ({
      mode: String(c.v('mode')) as SkydomeDecl['mode'],
      intensity: c.m('intensity'),
      speed: c.m('speed'),
      rotation: c.m('rotation'),
      scale: c.m('scale'),
      colorA: c.mc('colorA') as [number, number, number],
      colorB: c.mc('colorB') as [number, number, number],
      colorC: c.mc('colorC') as [number, number, number],
    }),
  },
  {
    type: 'physicalSky', label: 'Physical Atmospheric Sky', family: 'look',
    description: 'Physically based Rayleigh + Mie + Ozone atmospheric sky dome with solar eclipse and clouds, feeding the IBL cubemap in real time.',
    inputs: [], outputs: [{ key: 'out', label: 'Sky & Optics', type: 'environment' }],
    params: [
      num('sunElevationDeg', 'Sun elevation (°)', -15, 90, 14, 0.5),
      num('sunAzimuthDeg', 'Sun azimuth (°)', -180, 180, 48, 1),
      num('turbidity', 'Atmospheric turbidity', 1, 10, 2.6, 0.1),
      num('ozone', 'Ozone tint', 0, 3, 1, 0.05),
      num('groundAlbedo', 'Ground bounce', 0, 1, 0.12),
      num('eclipse', 'Solar eclipse', 0, 1, 0),
      num('cloudCover', 'Cloud cover', 0, 1, 0.22),
      num('intensity', 'Sky brightness', 0, 4, 1.25),
      color('skyTint', 'Sky tint', [255, 255, 255]),
    ],
    environment: (c) => ({
      environment: {
        kind: 'physical-sky',
        sunElevationDeg: c.m('sunElevationDeg'),
        sunAzimuthDeg: c.m('sunAzimuthDeg'),
        turbidity: c.m('turbidity'),
        ozone: c.m('ozone'),
        groundAlbedo: c.m('groundAlbedo'),
        eclipse: c.m('eclipse'),
        cloudCover: c.m('cloudCover'),
        intensity: c.m('intensity'),
        skyTint: (c.v('skyTint') as number[]).map((x) => Math.pow(x / 255, 2.2)) as [number, number, number],
      },
    }),
  },
  {
    type: 'lightingRig', label: 'Cinema Lighting Rig', family: 'look',
    description: 'One-click DP cinematography lighting rig combining calibrated LTC softboxes, theatrical IES/gel spots, sky IBL and lens optics.',
    inputs: [], outputs: [{ key: 'out', label: 'Sky & Optics', type: 'environment' }],
    params: [
      select('preset', 'Cinematography rig', Object.values(CINEMA_LIGHTING_RIGS).map((r): [string, string] => [r.id, r.label]), 'caravaggio-chiaroscuro'),
      num('intensityScale', 'Exposure scale', 0.1, 4, 1, 0.05),
      num('keyKelvinShift', 'Kelvin shift (K)', -3000, 3000, 0, 50),
    ],
    lightingRig: (c) => {
      const rig = getLightingRig(String(c.v('preset'))) ?? CINEMA_LIGHTING_RIGS['caravaggio-chiaroscuro'];
      const scale = Number(c.v('intensityScale'));
      const kShift = Number(c.v('keyKelvinShift'));
      return {
        environment: { ...rig.environment } as EnvironmentDecl,
        lights: rig.lights.map((l) => ({
          ...l,
          intensity: typeof l.intensity === 'number' ? l.intensity * scale : l.intensity,
          ...(l.kelvin !== undefined && kShift !== 0 ? { kelvin: Math.max(1500, Math.min(15000, l.kelvin + kShift)) } : {}),
        })),
        areaLights: rig.areaLights.map((a) => ({
          ...a,
          intensity: typeof a.intensity === 'number' ? a.intensity * scale : a.intensity,
          ...(typeof a.kelvin === 'number' && kShift !== 0 ? { kelvin: Math.max(1500, Math.min(15000, a.kelvin + kShift)) } : {}),
        })),
        ...(rig.optics ? { optics: { ...rig.optics } as StageDecl['optics'] } : {}),
        ...(rig.fog ? { fog: { ...rig.fog } as StageDecl['fog'] } : {}),
      };
    },
  },
  {
    type: 'hairFur', label: 'Hair & Shell Fur', family: 'look',
    description: 'Real-time GPU strand hair dynamics (simulated guide chains, child clumping, Marschner sheen & shadows) or 8-to-32-layer GPU instanced shell fur. Connect to Fur on Output.',
    inputs: [], outputs: [{ key: 'out', label: 'Fur', type: 'fur' }],
    params: [
      toggle('enabled', 'Enabled', true),
      toggle('plume', 'Outward groom', false),
      select('mode', 'Fur model', [['shells', 'Shell fur'], ['strands', 'GPU strand hair']], 'shells'),
      int('layers', 'Shell layers', 8, 32, 16),
      num('length', 'Strand length (m)', 0.01, 1.2, 0.08, 0.005),
      num('density', 'Density', 10, 600, 110, 1),
      num('thickness', 'Strand thickness', 0.1, 1.5, 0.65),
      num('taper', 'Tip taper', 0.2, 3, 1.35),
      num('clump', 'Clumping', 0, 1, 0.6),
      num('stiffness', 'Stiffness', 0, 1, 0.45),
      num('gravity', 'Gravity droop', 0, 2, 0.35),
      num('curl', 'Curl', 0, 1.5, 0.25),
      num('windStrength', 'Wind sway', 0, 2, 0.25),
      num('windFreq', 'Wind frequency', 0.5, 8, 2, 0.1),
      color('rootColor', 'Root color', [38, 26, 22]),
      color('tipColor', 'Tip color', [218, 178, 136]),
      num('roughness', 'Hair roughness', 0.05, 0.9, 0.32),
      num('shift', 'Cuticle shift', -0.3, 0.3, 0.05),
      num('glowWave', 'Bio glow wave', 0, 4, 0, 0.05),
      num('glowSpeed', 'Wave speed', -6, 6, 1.8, 0.1),
      num('glowFreq', 'Wave ripples', 0.5, 10, 2.4, 0.1),
      color('glowColor', 'Wave color', [46, 235, 255]),
    ],
    fur: (c) => {
      const gw = c.m('glowWave');
      const hasWave = typeof gw !== 'number' || gw > 0.001;
      return {
        enabled: !!c.v('enabled'),
        ...(String(c.v('mode')) === 'strands' ? { mode: 'strands', ...(c.v('plume') ? { plume: true } : {}) } : {}),
        shells: Number(c.v('layers')),
        length: c.m('length'),
        density: c.m('density'),
        thickness: c.m('thickness'),
        taper: c.m('taper'),
        clump: c.m('clump'),
        stiffness: c.m('stiffness'),
        gravity: c.m('gravity'),
        curl: c.m('curl'),
        wind: c.m('windStrength'),
        windFreq: c.m('windFreq'),
        rootColor: c.mc('rootColor'),
        tipColor: c.mc('tipColor'),
        roughness: c.m('roughness'),
        shift: c.m('shift'),
        rootAo: 0.78,
        ...(hasWave ? {
          glowWave: gw,
          glowSpeed: c.m('glowSpeed'),
          glowFreq: c.m('glowFreq'),
          glowColor: c.mc('glowColor'),
        } : {}),
      };
    },
  },
  {
    type: 'materialLayer', label: 'Exotic Material Layer', family: 'look',
    description: 'Physical micro-flake glitter, rainbow diffraction gratings, Marschner hair shading, parallax occlusion and living surface growth (frost, kintsugi, patina, rain, moss, clay).',
    inputs: [], outputs: [{ key: 'out', label: 'Material', type: 'material' }],
    params: [
      color('albedo', 'Base color', [190, 196, 210]),
      num('metallic', 'Metallic', 0, 1, 0.65),
      num('roughness', 'Roughness', 0.02, 1, 0.18),
      num('clearcoat', 'Clear coat', 0, 1, 0.35),
      num('glow', 'Glow', 0, 20, 1.5, 0.1),
      num('glitter', 'Glitter sparkle', 0, 2, 0),
      num('glitterScale', 'Glitter scale', 4, 500, 120, 1),
      num('glitterSpread', 'Flake spread', 0.05, 1, 0.35),
      color('glitterColor', 'Glitter tint', [255, 248, 232]),
      num('diffraction', 'Diffraction grating', 0, 2, 0),
      num('gratingSpacingNm', 'Grating pitch (nm)', 400, 3500, 950, 10),
      num('gratingAngle', 'Grating angle (°)', -360, 360, 0, 1),
      num('hair', 'Marschner hair', 0, 1, 0),
      num('hairShift', 'Hair cuticle shift', -0.35, 0.35, 0.06),
      num('hairRoughness', 'Hair roughness', 0.06, 0.85, 0.28),
      select('growthMode', 'Surface growth', [
        ['none', 'None'], ['frost', 'Frost crystal'], ['kintsugi', 'Kintsugi gold seams'],
        ['patina', 'Verdigris patina'], ['rain-streaks', 'Rain streaks'], ['snow-moss', 'Snow & moss'],
        ['edge-wear', 'Edge wear'], ['clay-thumbprint', 'Clay thumbprint'],
      ], 'none'),
      num('growthAmount', 'Growth amount', 0, 1, 0),
      num('growthScale', 'Growth scale', 0.1, 20, 4, 0.1),
      color('growthTint', 'Growth tint', [240, 210, 115]),
      num('pomScale', 'Parallax relief', 0, 0.25, 0, 0.005),
      num('sss', 'Subsurface', 0, 1, 0),
      num('iridescence', 'Thin-film iridescence', 0, 1, 0),
      select('finish', 'Surface finish', [
        ['authored', 'None'], ['velvet', 'Velvet'], ['silk', 'Silk'], ['denim', 'Denim'],
        ['wool', 'Wool'], ['linen', 'Linen'], ['rawsilk', 'Raw silk'], ['organza', 'Organza'],
        ['tweed', 'Tweed'], ['iridescent', 'Oil-slick'], ['brushed', 'Brushed'],
        ['hammertone', 'Hammered'], ['frosted', 'Frosted'], ['porcelain', 'Porcelain'],
        ['wax', 'Wax'], ['leather', 'Leather'],
      ], 'authored'),
      num('finishAmount', 'Finish amount', 0, 1, 0.7),
    ],
    material: (c) => {
      const growthMode = String(c.v('growthMode')) as NonNullable<MaterialFinish['growthMode']>;
      const finishPreset = String(c.v('finish') ?? 'authored');
      const presetFields = finishPreset !== 'authored'
        ? (apparitionFinish({ finish: finishPreset, finishAmount: Number(c.v('finishAmount')) }) ?? {})
        : {};
      const irid = Number(c.v('iridescence'));
      return {
        albedo: c.mc('albedo') as never,
        metallic: c.m('metallic'),
        roughness: c.m('roughness'),
        clearcoat: c.m('clearcoat'),
        glow: c.m('glow'),
        finish: {
          ...presetFields,
          ...(irid > 0 ? { iridescence: irid } : {}),
          sss: Number(c.v('sss')),
          ...(Number(c.v('glitter')) > 0 ? {
            glitter: Number(c.v('glitter')),
            glitterScale: Number(c.v('glitterScale')),
            glitterSpread: Number(c.v('glitterSpread')),
            glitterColor: (c.v('glitterColor') as number[]).map((x) => Math.pow(x / 255, 2.2)) as [number, number, number],
          } : {}),
          ...(Number(c.v('diffraction')) > 0 ? {
            diffraction: Number(c.v('diffraction')),
            gratingSpacingNm: Number(c.v('gratingSpacingNm')),
            gratingAngle: Number(c.v('gratingAngle')),
          } : {}),
          ...(Number(c.v('hair')) > 0 ? {
            hair: Number(c.v('hair')),
            hairShift: Number(c.v('hairShift')),
            hairRoughness: Number(c.v('hairRoughness')),
          } : {}),
          ...(growthMode !== 'none' && Number(c.v('growthAmount')) > 0 ? {
            growthMode,
            growthAmount: Number(c.v('growthAmount')),
            growthScale: Number(c.v('growthScale')),
            growthTint: (c.v('growthTint') as number[]).map((x) => Math.pow(x / 255, 2.2)) as [number, number, number],
          } : {}),
          ...(Number(c.v('pomScale')) > 0 ? { pomScale: Number(c.v('pomScale')) } : {}),
        },
      };
    },
  },
  {
    type: 'artMedium', label: '3D Art Medium', family: 'look',
    description: 'Depth-, normal- and velocity-aware physical 3D art mediums (Oil Impasto, Hand-Drawn Ink with 12 fps boil, Watercolor, Cel, Risograph, Woodblock, Stained Glass, Claymation, Cyanotype) plus optional 3D Painterly Brush Splats.',
    inputs: [], outputs: [{ key: 'out', label: 'Art Medium', type: 'artMedium' }],
    params: [
      select('mode', 'Art medium', [
        ['oil', 'Oil Impasto (Kuwahara)'], ['signal-ink', 'Signal Pass Ink Print'], ['ink', 'Hand-Drawn Ink & Hatch'],
        ['charcoal', 'Charcoal & Chalk Sketch'], ['scratchboard', 'Scratchboard / Linocut'], ['manga', 'Manga G-Pen & Screentone'],
        ['sumi-e', 'Sumi-e Brush Wash'], ['pastel', 'Oil Pastel & Chalk'], ['architect', 'Architect Technical Pen'],
        ['watercolor', 'Watercolor Wash'], ['cel', 'Cel & Halftone'], ['risograph', 'Risograph Print'],
        ['woodblock', 'Woodblock Ukiyo-e'], ['stained-glass', 'Stained Glass Lead'], ['claymation', 'Stop-Motion Claymation'],
        ['cyanotype', 'Cyanotype Blueprint'],
        ['holo-scan', '3D Depth Topo Scan'], ['xray', 'Electron X-Ray Glass'], ['chrono-smear', '3D Velocity Chrono-Smear'],
        ['thermal', 'Thermal Depth Vision'], ['none', 'Off (Photoreal)'],
      ], 'oil'),
      num('amount', 'Blend amount', 0, 1, 0.85),
      num('strokeSize', 'Stroke scale', 0.25, 4, 1.2, 0.05),
      num('impasto', 'Impasto relief', 0, 2, 0.7, 0.05),
      num('edgeInk', 'Outline ink', 0, 2, 0.45, 0.05),
      num('paperGrain', 'Canvas / paper grain', 0, 1, 0.35),
      int('boilFps', 'Line boil FPS', 0, 24, 12),
      num('pigmentMix', 'Kubelka-Munk pigment', 0, 1, 0.85),
      toggle('painterlySplats', '3D Painterly Brush Splats', false),
      int('splatCount', 'Brush splats', 2000, 250000, 48000),
      num('splatSize', 'Brush size (m)', 0.01, 0.25, 0.06, 0.005),
    ],
    artMedium: (c) => ({
      medium: {
        kind: String(c.v('mode')),
        strength: c.m('amount'),
        strokeScale: c.m('strokeSize'),
        relief: c.m('impasto'),
        inkWeight: c.m('edgeInk'),
        paperGrain: c.m('paperGrain'),
        boilFps: Number(c.v('boilFps')),
        pigment: c.m('pigmentMix'),
      },
      ...(c.v('painterlySplats') ? {
        painterlySplats: {
          enabled: true,
          count: Number(c.v('splatCount')),
          length: c.m('splatSize'),
          impasto: c.m('impasto'),
        },
      } : {}),
    }),
  },
  {
    type: 'opticalLens', label: 'Cinema Lens & GI', family: 'look',
    description: 'Kodak film halation, 6-point aperture diffraction starbursts, swirled cat\'s-eye bokeh, separable subsurface scattering, HRC global illumination and Neural Radiance Cache.',
    inputs: [], outputs: [{ key: 'out', label: 'Lens & GI', type: 'opticalLens' }],
    params: [
      num('halation', 'Film halation', 0, 2, 0.35),
      num('starburst', 'Aperture starburst', 0, 2, 0.25),
      num('catsEye', 'Cat\'s-eye bokeh', 0, 1, 0.3),
      num('denoise', 'HDR Denoise', 0, 1, 0),
      num('streak', 'Anamorphic streak', 0, 0.12, 0.012, 0.001),
      num('dispersion', 'Lens dispersion', 0, 0.025, 0.004, 0.001),
      num('vignette', 'Vignette', 0, 1.2, 0.3),
      num('sssss', 'Screen-space SSS', 0, 1, 0),
      num('hrcGi', 'HRC Global Illumination', 0, 2, 0),
      num('nrcGi', 'Neural Radiance Cache', 0, 2, 0),
      select('caustics', 'Spectral caustics', [['auto', 'Auto'], ['full', 'Every surface'], ['floor', 'Floor only'], ['off', 'Off']], 'auto'),
      num('causticStrength', 'Caustic strength', 0, 3, 1.25),
      num('shutter', 'Motion blur', 0, 1, 0),
      num('maxCoc', 'Bokeh blur (px)', 0, 48, 13, 1),
      toggle('cinematic', 'Filmic grade', false),
      num('grain', 'Film grain', 0, 1, 0.14),
      select('tone', 'Tone curve', [['0', 'Filmic'], ['1', 'Kodak'], ['2', 'Crisp'], ['3', 'Noir']], '0'),
    ],
    opticalLens: (c) => ({
      halation: c.m('halation') as number,
      starburst: c.m('starburst') as number,
      catsEye: c.m('catsEye') as number,
      ...(Number(c.v('denoise')) > 0 ? { denoise: c.m('denoise') as number } : {}),
      streak: Number(c.v('streak')),
      dispersion: Number(c.v('dispersion')),
      vignette: Number(c.v('vignette')),
      ...(Number(c.v('sssss')) > 0 ? { sssss: c.m('sssss') as number } : {}),
      ...(Number(c.v('hrcGi')) > 0 ? { hrc: { enabled: true, intensity: c.m('hrcGi') } } : {}),
      ...(Number(c.v('nrcGi')) > 0 ? { nrc: { enabled: true, strength: c.m('nrcGi'), intensity: c.m('nrcGi') } } : {}),
      caustics: String(c.v('caustics')) as 'auto' | 'full' | 'floor' | 'off',
      causticStrength: Number(c.v('causticStrength')),
      ...(Number(c.v('shutter')) > 0 ? { shutter: Number(c.v('shutter')) } : {}),
      ...(Number(c.v('maxCoc')) !== 13 ? { maxCoc: Number(c.v('maxCoc')) } : {}),
      ...(c.v('cinematic') ? { cinematic: true, grain: Number(c.v('grain')), tone: Number(c.v('tone')) } : {}),
    }),
  },
];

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
  part('mercury', 'Liquid Mercury', 'Colliding mirror bodies with glass inclusions and incandescent seams. Shape them wider, longer or deeper; Trail stretches them back into space as they flow, and Breakup lets the tail pinch off and rejoin.',
    worldSettings('fusion', 'glassShare', 'mirrors', 'lavaGlow', 'mercuryWidth', 'mercuryLength', 'mercuryDepth', 'mercuryTrail', 'mercuryBreakup')),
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

export const NODE_DEFS: NodeDef[] = [...forms, ...specterForms, ETERNAL_BLOOM_NODE, LUMEN_FLORA_NODE, ...FRONTIER_NODES, ...worlds, ...INK_NODES, ...PARTICLE_NODES, ...deformers, ...specterDeformers, ...looks, ...specterLooks, ...SOUND_NODES, ...signals, ...FX_NODES, ...FORM_NODES, ...MEDIA_NODES, output, reroute, subBlock];
export const NODE_BY_TYPE = new Map(NODE_DEFS.map((d) => [d.type, d]));
// Keep the original Floating Negative available to previously saved compositions.
NODE_BY_TYPE.set('negativePlate', negativePlate);
// Preserve graphs saved while the field studies shipped their own switch.
NODE_BY_TYPE.set('layerSwitch', NODE_BY_TYPE.get('toggleControl')!);
/** Nodes that become a parameter slot (an inspector control). */
export const CONTROL_NODE_TYPES = new Set(['expose', 'colorControl', 'midiCc', 'phaseGeometry', 'menuControl', 'toggleControl', 'layerSwitch']);

export const FAMILY_LABELS: Record<Family, string> = {
  ink: 'Ink Worlds',
  world: 'Mercurial Worlds',
  particle: 'Particle Fields',
  form: 'Forms & Emitters',
  deform: 'Deformers & Physics',
  look: 'Materials, Lights & Optics',
  signal: 'Sound & Motion',
  fx: 'Atmosphere & Feedback',
  custom: 'Custom code',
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
    if (p.pin === false) return [];
    const type = paramPinType(p);
    return type ? [{ key: p.key, label: p.label, type }] : [];
  })];
}

export function defaultValues(def: NodeDef): Record<string, ParamValue> {
  return Object.fromEntries(def.params.map((p) => [p.key, Array.isArray(p.default) ? ([...p.default] as ParamValue) : p.default]));
}
