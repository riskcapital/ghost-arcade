/**
 * The `.apparition` bundle contract (schema version 1).
 *
 * A bundle is a folder (or a zip of one, named `<id>.apparition`):
 *   manifest.json   metadata, controls, looks, meshes, glass, motion, stage
 *   mesh.wgsl       weave() for strip meshes, block() for block meshes
 *   field.wgsl      optional apparitionField(): an SDF the kernels can use
 *   thumbnail.jpg   optional preview card
 *
 * This module checks the manifest and normalizes it. The WGSL is checked
 * by the render core (`apparition_validate`), which owns the compiler.
 * The Rust side of the contract: native-renderer/src/ghost_forge/apparition/.
 */
import type { ParamControl } from '$lib/renderer/gpuShaderTypes';

export const APPARITION_SCHEMA_VERSION = 1;
/** Kernel parameter slots: the first 16 controls, in order, are param(0)..param(15). */
export const PARAM_SLOTS = 16;
export const MAX_MESHES = 2;
export const MAX_VERTICES = 400_000;
export const MAX_STEPS = 192;
export const MAX_LANES = 33;
export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;

export type MeshKind = 'strip' | 'blocks';
export type GlassCore = 'lattice' | 'blobs' | 'fold' | 'still';
/** A number, or `$key` for a control's value. */
export type Ref<T> = T | string;

/** Surface finish the render core reads per mesh (thin film, brushed metal,
 *  subsurface, sheen, micro pattern). Plain values, not control refs. */
export interface MaterialFinish {
  iridescence?: number;
  filmThicknessNm?: number;
  filmIor?: number;
  anisotropy?: number;
  sss?: number;
  sheen?: number;
  microPattern?: 'brushed' | 'hammered' | 'frost' | 'stone' | 'liquid';
  microScale?: number;
  microStrength?: number;
}
const FINISH_NUMBERS: Record<string, [number, number]> = {
  iridescence: [0, 1], filmThicknessNm: [50, 1200], filmIor: [1, 3], anisotropy: [-1, 1], sss: [0, 1], sheen: [0, 1], microScale: [1, 400], microStrength: [0, 1],
};
const MICRO_PATTERNS = ['brushed', 'hammered', 'frost', 'stone', 'liquid'];

export interface MeshMaterial {
  finish?: MaterialFinish;
  albedo?: Ref<[number, number, number]>;
  metallic?: Ref<number>;
  roughness?: Ref<number>;
  clearcoat?: Ref<number>;
  /** Emission strength; the kernel's emission color is multiplied by it. */
  glow?: Ref<number>;
}

export interface MeshDecl {
  name: string;
  kind: MeshKind;
  /** Strips (or blocks) the buffers hold. */
  maxStrips: number;
  /** Rows along each strip (strip meshes). */
  steps: number;
  /** Vertices around each row (strip meshes). */
  lanes: number;
  /** How many to draw: a number, or the key of a slider (its value) or toggle (all or none). */
  count?: number | string;
  castsShadow: boolean;
  material: MeshMaterial;
}

export interface GlassDecl {
  enabled: Ref<boolean>;
  core: Ref<GlassCore>;
  backdrop?: 'black' | 'layer' | 'space';
  ior?: Ref<number>;
  dispersion?: Ref<number>;
  frost?: Ref<number>;
  rotation?: Ref<number>;
  evolution?: Ref<number>;
  detail?: 'live' | 'balanced' | 'full';
}

export interface MotionDecl {
  speed?: Ref<number>;
  pressure?: Ref<number>;
  fracture?: Ref<number>;
  memory?: Ref<number>;
  regrowth?: Ref<number>;
}

export interface LightDecl {
  position: [number, number, number];
  target?: [number, number, number];
  color?: [number, number, number];
  intensity?: Ref<number>;
  angle?: number;
  /** A visible bulb at the light: a glowing sphere of this radius (m). */
  lamp?: { radius: number; glow: number };
}

/** A cloth sheet a bundle hangs in its stage (needs the `cloth` capability). */
export interface ClothDecl {
  position: [number, number, number];
  size?: [number, number];
  cols?: number;
  rows?: number;
  pin?: 'top' | 'corners' | 'none';
  wind?: [number, number, number];
  stretch?: number;
  bend?: number;
  material?: { albedo?: [number, number, number]; roughness?: number; metallic?: number; sss?: number };
}

export interface StageDecl {
  camera?: { orbit?: number; distance?: number; height?: number; target?: [number, number, number]; lens?: number; focus?: number; fStop?: number };
  lights?: LightDecl[];
  fog?: { density?: number };
  optics?: { bloom?: number; exposure?: number };
  /** The shared fluid's smoke (needs the `fluid` capability). */
  smoke?: { density?: number; swirl?: number; lift?: number };
  cloth?: ClothDecl[];
}

/** Engine services a bundle opts into: the shared 64³ fluid (its smoke
 *  swirls, Conduct fingers stir it) and GPU cloth. */
export type ApparitionCapability = 'fluid' | 'cloth';
export const APPARITION_CAPABILITIES: readonly ApparitionCapability[] = ['fluid', 'cloth'];

export interface ApparitionLook {
  id: string;
  label: string;
  params: Record<string, unknown>;
}

export interface ApparitionManifest {
  schemaVersion: 1;
  id: string;
  label: string;
  author: string;
  description: string;
  category: string;
  tags: string[];
  meshes: MeshDecl[];
  glass?: GlassDecl;
  motion: MotionDecl;
  controls: ParamControl[];
  looks: ApparitionLook[];
  stage: StageDecl;
  capabilities?: ApparitionCapability[];
}

export interface ApparitionBundle {
  manifest: ApparitionManifest;
  mesh: string;
  field: string;
  /** A data: URL, when the bundle has one. */
  thumbnail?: string;
}

/** A problem with a bundle, in one of its files. Line and column are 1-based; 0 = the whole file. */
export interface BundleIssue {
  file: string;
  line: number;
  column: number;
  message: string;
}

export function issueText(issue: BundleIssue): string {
  return issue.line > 0 ? `${issue.file}:${issue.line}:${issue.column}: ${issue.message}` : `${issue.file}: ${issue.message}`;
}

export function meshVertices(kind: MeshKind, strips: number, steps: number, lanes: number): number {
  return kind === 'blocks' ? strips * 24 : strips * (steps + 1) * lanes;
}

const CONTROL_KINDS = new Set(['slider', 'toggle', 'select', 'color']);

const isObject = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every(isNum);

/**
 * Check a parsed manifest.json. Returns the normalized manifest when it can
 * be used, and every problem found either way.
 */
export function validateManifest(raw: unknown): { manifest?: ApparitionManifest; issues: BundleIssue[] } {
  const issues: BundleIssue[] = [];
  const bad = (message: string): void => {
    issues.push({ file: 'manifest.json', line: 0, column: 0, message });
  };
  if (!isObject(raw)) {
    bad('must be a JSON object');
    return { issues };
  }
  if (raw.schemaVersion !== APPARITION_SCHEMA_VERSION) bad(`schemaVersion must be ${APPARITION_SCHEMA_VERSION}`);
  const id = String(raw.id ?? '');
  if (!ID_PATTERN.test(id)) bad('id must be lowercase letters, digits and dashes, up to 48 characters');
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 80) : '';
  if (!label) bad('label is required');

  // Controls: the kernel's param slots, in order.
  const controls: ParamControl[] = [];
  const keys = new Set<string>();
  const rawControls = Array.isArray(raw.controls) ? raw.controls : [];
  if (raw.controls !== undefined && !Array.isArray(raw.controls)) bad('controls must be an array');
  if (rawControls.length > PARAM_SLOTS) bad(`has ${rawControls.length} controls; the limit is ${PARAM_SLOTS}`);
  rawControls.slice(0, PARAM_SLOTS).forEach((c: unknown, i: number) => {
    const where = `controls[${i}]`;
    if (!isObject(c) || !CONTROL_KINDS.has(c.kind)) return bad(`${where}: kind must be slider, toggle, select or color`);
    const key = String(c.key ?? '');
    if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(key)) return bad(`${where}: key must be a short identifier`);
    if (keys.has(key)) return bad(`${where}: key "${key}" is used twice`);
    if (RESERVED_KEYS.has(key)) return bad(`${where}: key "${key}" is used by the stage controls`);
    keys.add(key);
    const base = { key, label: typeof c.label === 'string' && c.label ? c.label.slice(0, 40) : key, group: typeof c.group === 'string' ? c.group.slice(0, 24) : 'Controls' };
    if (c.kind === 'slider') {
      if (!isNum(c.min) || !isNum(c.max) || !(c.max > c.min)) return bad(`${where}: a slider needs min < max`);
      const def = isNum(c.default) ? Math.min(c.max, Math.max(c.min, c.default)) : c.min;
      const step = isNum(c.step) && c.step > 0 ? c.step : (c.max - c.min) / 100;
      controls.push({ kind: 'slider', ...base, min: c.min, max: c.max, step, default: def });
    } else if (c.kind === 'toggle') {
      controls.push({ kind: 'toggle', ...base, default: c.default === true });
    } else if (c.kind === 'select') {
      const options = Array.isArray(c.options) ? c.options.filter((o: any) => isObject(o) && typeof o.value === 'string').map((o: any) => ({ value: o.value, label: String(o.label ?? o.value) })) : [];
      if (options.length === 0) return bad(`${where}: a select needs options`);
      const def = options.some((o: { value: string }) => o.value === c.default) ? String(c.default) : options[0].value;
      controls.push({ kind: 'select', ...base, options, default: def });
    } else {
      const def: [number, number, number] = isVec3(c.default) ? (c.default.map((x) => Math.min(255, Math.max(0, Math.round(x)))) as [number, number, number]) : [255, 255, 255];
      controls.push({ kind: 'color', ...base, default: def });
    }
  });

  const refOk = (where: string, v: unknown, check: (v: unknown) => boolean) => {
    if (v === undefined) return;
    if (typeof v === 'string' && v.startsWith('$')) {
      if (!keys.has(v.slice(1))) bad(`${where}: "${v}" names no control`);
      return;
    }
    if (!check(v)) bad(`${where}: has the wrong type`);
  };

  // Meshes.
  const rawMeshes = Array.isArray(raw.meshes) ? raw.meshes : isObject(raw.mesh) ? [raw.mesh] : [];
  if (rawMeshes.length === 0) bad('declares no meshes');
  if (rawMeshes.length > MAX_MESHES) bad(`declares ${rawMeshes.length} meshes; the limit is ${MAX_MESHES}`);
  let vertices = 0;
  const meshes: MeshDecl[] = rawMeshes.slice(0, MAX_MESHES).flatMap((m: unknown, i: number) => {
    const where = `meshes[${i}]`;
    if (!isObject(m)) {
      bad(`${where}: must be an object`);
      return [];
    }
    const kind: MeshKind = m.kind === 'blocks' ? 'blocks' : 'strip';
    if (m.kind !== undefined && m.kind !== 'strip' && m.kind !== 'blocks') bad(`${where}: kind must be "strip" or "blocks"`);
    const int = (v: unknown, lo: number, hi: number, d: number) => (isNum(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
    const maxStrips = int(m.maxStrips, 1, 16384, 64);
    const steps = kind === 'strip' ? int(m.steps, 2, MAX_STEPS, 64) : 1;
    const lanes = kind === 'strip' ? int(m.lanes, 3, MAX_LANES, 9) : 1;
    vertices += meshVertices(kind, maxStrips, steps, lanes);
    let count: number | string | undefined = m.count;
    if (typeof count === 'string') {
      const control = controls.find((c) => c.key === count);
      if (!control || (control.kind !== 'slider' && control.kind !== 'toggle')) bad(`${where}: count "${count}" must name a slider or toggle`);
    } else if (count !== undefined && !isNum(count)) {
      bad(`${where}: count must be a number or a control key`);
      count = undefined;
    }
    const mat = isObject(m.material) ? m.material : {};
    refOk(`${where}.material.albedo`, mat.albedo, isVec3);
    for (const k of ['metallic', 'roughness', 'clearcoat', 'glow']) refOk(`${where}.material.${k}`, mat[k], isNum);
    let finish: MaterialFinish | undefined;
    if (isObject(mat.finish)) {
      finish = {};
      for (const [k, v] of Object.entries(mat.finish)) {
        if (k === 'microPattern') {
          if (MICRO_PATTERNS.includes(v as string)) finish.microPattern = v as MaterialFinish['microPattern'];
          else bad(`${where}.material.finish.microPattern must be one of ${MICRO_PATTERNS.join(', ')}`);
        } else if (FINISH_NUMBERS[k] && isNum(v)) {
          (finish as Record<string, number>)[k] = Math.min(FINISH_NUMBERS[k][1], Math.max(FINISH_NUMBERS[k][0], v as number));
        } else bad(`${where}.material.finish.${k} is not a finish setting`);
      }
    }
    return [{
      name: typeof m.name === 'string' && m.name ? m.name.slice(0, 40) : `Mesh ${i + 1}`,
      kind, maxStrips, steps, lanes, count,
      castsShadow: m.castsShadow !== false,
      material: { albedo: mat.albedo, metallic: mat.metallic, roughness: mat.roughness, clearcoat: mat.clearcoat, glow: mat.glow, ...(finish ? { finish } : {}) },
    }];
  });
  if (vertices > MAX_VERTICES) bad(`meshes hold ${vertices.toLocaleString('en-US')} vertices; the limit is ${MAX_VERTICES.toLocaleString('en-US')}`);

  let glass: GlassDecl | undefined;
  if (isObject(raw.glass)) {
    const g = raw.glass;
    refOk('glass.enabled', g.enabled, (v) => typeof v === 'boolean');
    refOk('glass.core', g.core, (v) => ['lattice', 'blobs', 'fold', 'still'].includes(v as string));
    for (const k of ['ior', 'dispersion', 'frost', 'rotation', 'evolution']) refOk(`glass.${k}`, g[k], isNum);
    glass = { enabled: g.enabled ?? true, core: g.core ?? 'lattice', backdrop: ['black', 'layer', 'space'].includes(g.backdrop) ? g.backdrop : 'black', ior: g.ior, dispersion: g.dispersion, frost: g.frost, rotation: g.rotation, evolution: g.evolution, detail: ['live', 'balanced', 'full'].includes(g.detail) ? g.detail : undefined };
  }
  const motion: MotionDecl = {};
  if (isObject(raw.motion)) {
    for (const k of ['speed', 'pressure', 'fracture', 'memory', 'regrowth'] as const) {
      refOk(`motion.${k}`, raw.motion[k], isNum);
      if (raw.motion[k] !== undefined) motion[k] = raw.motion[k];
    }
  }

  const looks: ApparitionLook[] = (Array.isArray(raw.looks) ? raw.looks : []).flatMap((l: unknown, i: number) => {
    if (!isObject(l) || !isObject(l.params)) {
      bad(`looks[${i}]: needs params`);
      return [];
    }
    const params = Object.fromEntries(Object.entries(l.params).filter(([k]) => keys.has(k)));
    return [{ id: String(l.id ?? `look-${i + 1}`).slice(0, 32), label: String(l.label ?? l.id ?? `Look ${i + 1}`).slice(0, 40), params }];
  });

  const stage: StageDecl = isObject(raw.stage) ? normalizeStage(raw.stage, bad) : {};
  const capabilities: ApparitionCapability[] = (Array.isArray(raw.capabilities) ? raw.capabilities : []).flatMap((c: unknown) => {
    if (APPARITION_CAPABILITIES.includes(c as ApparitionCapability)) return [c as ApparitionCapability];
    bad(`capabilities: "${String(c)}" is not one of ${APPARITION_CAPABILITIES.join(', ')}`);
    return [];
  });

  if (issues.length) return { issues };
  return {
    issues,
    manifest: {
      schemaVersion: 1,
      id,
      label,
      author: typeof raw.author === 'string' ? raw.author.slice(0, 80) : '',
      description: typeof raw.description === 'string' ? raw.description.slice(0, 400) : '',
      category: typeof raw.category === 'string' && raw.category ? raw.category.slice(0, 32) : 'Custom',
      tags: Array.isArray(raw.tags) ? raw.tags.filter((t: unknown) => typeof t === 'string').slice(0, 12) : [],
      meshes, glass, motion, controls, looks, stage, capabilities,
    },
  };
}

function normalizeStage(s: Record<string, any>, bad: (m: string) => void): StageDecl {
  const out: StageDecl = {};
  if (isObject(s.camera)) {
    const c = s.camera;
    out.camera = {};
    for (const k of ['orbit', 'distance', 'height', 'lens', 'focus', 'fStop'] as const) if (isNum(c[k])) out.camera[k] = c[k];
    if (isVec3(c.target)) out.camera.target = c.target;
  }
  if (Array.isArray(s.lights)) {
    out.lights = s.lights.slice(0, 6).flatMap((l: unknown, i: number) => {
      if (!isObject(l) || !isVec3(l.position)) {
        bad(`stage.lights[${i}]: needs a position [x, y, z]`);
        return [];
      }
      return [{ position: l.position, target: isVec3(l.target) ? l.target : undefined, color: isVec3(l.color) ? l.color : undefined, intensity: l.intensity, angle: isNum(l.angle) ? l.angle : undefined,
        ...(isObject(l.lamp) && isNum(l.lamp.radius) && isNum(l.lamp.glow)
          ? { lamp: { radius: Math.min(0.5, Math.max(0.002, l.lamp.radius)), glow: Math.min(400, Math.max(0, l.lamp.glow)) } } : {}) }];
    });
  }
  if (isObject(s.fog) && isNum(s.fog.density)) out.fog = { density: s.fog.density };
  if (isObject(s.optics)) out.optics = { bloom: isNum(s.optics.bloom) ? s.optics.bloom : undefined, exposure: isNum(s.optics.exposure) ? s.optics.exposure : undefined };
  if (isObject(s.smoke)) out.smoke = { density: isNum(s.smoke.density) ? s.smoke.density : undefined, swirl: isNum(s.smoke.swirl) ? s.smoke.swirl : undefined, lift: isNum(s.smoke.lift) ? s.smoke.lift : undefined };
  if (Array.isArray(s.cloth)) {
    out.cloth = s.cloth.slice(0, 2).flatMap((c: unknown, i: number) => {
      if (!isObject(c) || !isVec3(c.position)) {
        bad(`stage.cloth[${i}]: needs a position [x, y, z]`);
        return [];
      }
      const pin = c.pin === 'corners' || c.pin === 'none' ? c.pin : 'top';
      return [{
        position: c.position, size: Array.isArray(c.size) && c.size.length >= 2 && isNum(c.size[0]) && isNum(c.size[1]) ? [c.size[0], c.size[1]] : undefined,
        cols: isNum(c.cols) ? c.cols : undefined, rows: isNum(c.rows) ? c.rows : undefined, pin,
        wind: isVec3(c.wind) ? c.wind : undefined, stretch: isNum(c.stretch) ? c.stretch : undefined, bend: isNum(c.bend) ? c.bend : undefined,
        material: isObject(c.material) ? { albedo: isVec3(c.material.albedo) ? c.material.albedo : undefined, roughness: isNum(c.material.roughness) ? c.material.roughness : undefined, metallic: isNum(c.material.metallic) ? c.material.metallic : undefined, sss: isNum(c.material.sss) ? c.material.sss : undefined } : undefined,
      } as ClothDecl];
    });
  }
  return out;
}

/** Stage controls every bundle gets after its own (not kernel params). */
export const STAGE_CONTROL_KEYS = ['orbit', 'lens', 'focus', 'aperture', 'haze', 'bloom', 'exposure', 'cameraRoll'] as const;
const RESERVED_KEYS = new Set<string>(STAGE_CONTROL_KEYS);

/** Parse and check a bundle from its files' text. */
export function parseBundle(files: { manifest: string; mesh: string; field?: string; thumbnail?: string }): { bundle?: ApparitionBundle; issues: BundleIssue[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(files.manifest);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const at = /position (\d+)/.exec(message);
    let line = 0;
    let column = 0;
    if (at) {
      const before = files.manifest.slice(0, Number(at[1]));
      line = before.split('\n').length;
      column = before.length - before.lastIndexOf('\n');
    }
    return { issues: [{ file: 'manifest.json', line, column, message: `is not valid JSON: ${message}` }] };
  }
  const { manifest, issues } = validateManifest(raw);
  if (!files.mesh.trim()) issues.push({ file: 'mesh.wgsl', line: 0, column: 0, message: 'is missing or empty' });
  if (!manifest || issues.length) return { issues };
  return { bundle: { manifest, mesh: files.mesh, field: files.field ?? '', thumbnail: files.thumbnail }, issues };
}
