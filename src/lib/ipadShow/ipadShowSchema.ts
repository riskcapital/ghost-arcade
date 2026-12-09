/**
 * The `.ghostshow` package: what the desktop's Export for iPad writes and Ghost Arcade Pro for
 * iPad reads. One file, shared byte for byte by both apps (a test pins its SHA-256 on each side:
 * change both together).
 *
 * No imports, on purpose: the file must build unchanged in either tree.
 *
 * Package layout (a stored ZIP, ZIP64 when large; every entry uncompressed):
 *   manifest.json            first entry; every other file with its SHA-256
 *   show.json                IpadShow
 *   report.json              the desktop's pre-flight report (IpadReportItem[])
 *   thumbs/…, media/…, shaders/…
 *
 * Conventions in show.json: positions are 0..1 of the program, y down; mesh lattices are row-major
 * with row 0 at the top; curve handles are offsets from their point; surfaces are listed bottom
 * first; times are show seconds.
 *
 * Everything read from a package is untrusted. `normalizeIpadManifest` and `normalizeIpadShow`
 * check and clamp every value and return clean objects, or throw an Error whose message can be
 * shown as it is.
 */

// ── Versions and limits ──────────────────────────────────────────────────

export const IPAD_SHOW_VERSION = 1;
export const IPAD_SHOW_MINOR = 0;
export const IPAD_SHOW_EXTENSION = '.ghostshow';
export const IPAD_SHOW_UTI = 'live.ghostarcade.show';

export const IPAD_SHOW_MESSAGES = {
  damaged: 'This show file is damaged or incomplete.',
  newer: 'This show was made by a newer version of Ghost Arcade. Update the app to open it.',
  notShow: 'This file is not a Ghost Arcade show.',
} as const;

export type IpadTier = 'economy' | 'balanced' | 'high';

export type IpadTierLimits = {
  /** The program (output) the iPad renders. */
  program: { width: number; height: number; fps: 30 | 60 };
  /** Different pictures (shader or video renders) at once. */
  pictures: number;
  /** Videos decoding at once. */
  videos: number;
  surfaces: number;
};

/** Starting values (spec 1.12); the floor row ships after the bench on the 2018 iPad Pro. */
export const IPAD_TIER_LIMITS: Readonly<Record<IpadTier, IpadTierLimits>> = {
  economy: { program: { width: 1280, height: 720, fps: 30 }, pictures: 4, videos: 2, surfaces: 32 },
  balanced: { program: { width: 1920, height: 1080, fps: 30 }, pictures: 6, videos: 4, surfaces: 64 },
  high: { program: { width: 2560, height: 1440, fps: 60 }, pictures: 12, videos: 8, surfaces: 128 },
};

/** Hard caps on what a package may hold, whatever the tier. */
export const IPAD_SHOW_CAPS = {
  files: 20000,
  surfaces: 128,
  media: 4096,
  presets: 512,
  programs: 4,
  sections: 512,
  segmentsPerTrack: 20000,
  envelopes: 4096,
  envelopePoints: 100000,
  cues: 2048,
  cueActions: 64,
  meshSide: 9,
  pathPoints: 128,
  masks: 8,
  effects: 8,
  reportItems: 5000,
  nameLength: 200,
} as const;

/** Mesh sides on the iPad: 2..9 points. */
export const IPAD_MESH_MIN = 2;

/** The desktop's 26 blend modes, by name. */
export const IPAD_BLEND_MODES = [
  'normal', 'add', 'screen', 'multiply', 'overlay', 'softlight', 'hardlight', 'difference', 'exclusion', 'lighten',
  'darken', 'color-dodge', 'color-burn', 'linear-light', 'vivid-light', 'pin-light', 'hard-mix', 'subtract', 'divide',
  'negation', 'phoenix', 'average', 'hue', 'saturation', 'color', 'luminosity',
] as const;
export type IpadBlend = (typeof IPAD_BLEND_MODES)[number];

/** Package paths other than the three JSON files: media/, shaders/ or thumbs/, lower case, no `..`. */
export const IPAD_SHOW_PATH = /^(media|shaders|thumbs)\/[a-z0-9_-]+(\/[a-z0-9_-]+)*\.[a-z0-9]+$/;

// ── Types (spec 1.3, 1.4, 5.4) ───────────────────────────────────────────

export type Pt = { x: number; y: number };
export type PathPt = Pt & { in?: Pt; out?: Pt };
export type MeshTangent = { right?: Pt; down?: Pt; left?: Pt; up?: Pt };

export type IpadShowFile = { path: string; bytes: number; sha256: string; type: string };

export type IpadShowManifest = {
  format: 'ghost-arcade-show-package';
  version: 1;
  minor: number;
  id: string;
  projectId: string;
  name: string;
  created: string;
  producer: { app: string; version: string; platform: 'win32' | 'darwin' | 'linux' };
  target: {
    tier: 'all' | 'high';
    output: { sliceId: string | null; name: string; width: number; height: number };
    fps: 30 | 60;
  };
  requires: string[];
  files: IpadShowFile[];
  totalBytes: number;
  show: 'show.json';
  report: 'report.json';
};

export type IpadOutput = {
  rotation: 0 | 90 | 180 | 270;
  warp?: { corners: [Pt, Pt, Pt, Pt]; grid?: { cols: number; rows: number }; points?: Pt[] };
  grade?: { brightness: number; gamma: number; contrast: number; black: [number, number, number] };
  edgeBlend?: { left: number; right: number; top: number; bottom: number; gamma: number };
  effects?: IpadEffect[];
};

export type IpadMedia =
  | { id: string; kind: 'video'; name: string; file: string; width: number; height: number; fps: number;
      duration: number; codec: 'hevc' | 'h264'; alpha: 'none' | 'stacked'; thumb?: string;
      origin?: { prerendered?: true; reacted?: boolean; from: string } }
  | { id: string; kind: 'image'; name: string; file: string; width: number; height: number; alpha: boolean; thumb?: string }
  | { id: string; kind: 'shader'; name: string; file: string; libraryPath?: string;
      defaults?: Record<string, number | boolean | number[]>; fallback?: string }
  | { id: string; kind: 'voice'; name: string; libraryPath: string; fallback?: string }
  | { id: string; kind: 'color'; name: string; rgba: [number, number, number, number] }
  | { id: string; kind: 'camera'; name: string; facing: 'environment' | 'user' };

export type IpadMask = {
  id: string; name: string; kind: 'polygon' | 'ellipse' | 'freehand' | 'image';
  op: 'add' | 'subtract'; invert: boolean; feather: number;
  points?: PathPt[]; ellipse?: { cx: number; cy: number; rx: number; ry: number };
  image?: { file: string; channel: 'alpha' | 'luma' };
};

export type IpadSurface = {
  id: string;
  name: string;
  kind: 'quad' | 'mesh' | 'shape';
  corners?: [Pt, Pt, Pt, Pt];
  grid?: { cols: number; rows: number };
  points?: Pt[];
  bezier?: boolean;
  tangents?: (MeshTangent | null)[];
  outline?: PathPt[];
  masks?: IpadMask[];
  feather?: number;
  linkedTo?: string;
  locked?: boolean;
  group?: string;
  warpError?: number;
};

export type IpadAuto = { mode: 'loop' | 'pingpong'; timing: 'free' | 'beat'; speedHz: number; cycleBeats?: number;
  min: number; max: number; phase: number };
export type IpadEffect = { type: string; enabled: boolean; params: Record<string, number>; opacity?: number; blend?: string;
  auto?: Record<string, IpadAuto> };
export type IpadLook = { id: string; palette: string; enabled: boolean; amount: number; speed: number; width: number;
  stack?: unknown[]; cornerRadius?: number };

export type IpadContent =
  | { media: string; params?: Record<string, number | boolean | number[]>; auto?: Record<string, IpadAuto> }
  | { deck: 'mix' | 0 | 1 | 2 | 3 }
  | null;

export type IpadSurfaceState = {
  surface: string;
  visible: boolean;
  z: number;
  content: IpadContent;
  opacity: number;
  blend: string;
  fit: 'stretch' | 'contain' | 'fill';
  placement?: { x: number; y: number; w: number; h: number; angle: number; flipH?: boolean; flipV?: boolean };
  effects?: IpadEffect[];
  look?: IpadLook | null;
  rate?: number;
  loops?: { period: number; envelopes: IpadEnvelope[] };
};

export type IpadPreset = { id: string; name: string; thumb?: string; states: IpadSurfaceState[];
  transition?: { style: 'dissolve' | 'dipToBlack' | 'additive'; duration: number } };

export type IpadSectionAction = 'through' | 'hold' | 'vamp' | 'jump' | 'live';
export type IpadSection = { id: string; name: string; color: string; start: number; end: number; action: IpadSectionAction;
  jumpTo?: string | null; passes?: number; exit?: 'end' | 'bar'; livePieces?: 'all' | string[] };
export type IpadTempo = { offset: number; segments: { bar: number; bpm: number; beatsPerBar: number; beatUnit: number }[] };

export type IpadSegment = {
  start: number; end: number;
  state: IpadSurfaceState;
  mediaIn: number; rate: number;
  endBehaviour: 'loop' | 'hold' | 'stop'; loopStart?: number;
  fadeIn: number; fadeOut: number;
  holdStops?: boolean;
};
export type IpadEnvelope = { target: string; points: [number, number][] };

export type IpadProgram = {
  id: string; label: 'Show' | 'Timeline';
  duration: number; loop: boolean; endAction: 'hold' | 'rewind' | 'blackout';
  tempo: IpadTempo | null;
  audio: { file: string; start: number; gain: number }[];
  sections: IpadSection[];
  tracks: { surface: string; segments: IpadSegment[] }[];
  envelopes: IpadEnvelope[];
  presetsAt: { start: number; end: number; preset: string }[];
  markers: { time: number; cue: string }[];
};

export type IpadCueAction =
  | { kind: 'preset'; preset: string }
  | { kind: 'blackout'; on: boolean }
  | { kind: 'timeline'; op: 'play' | 'pause' | 'stop' | 'seek'; seconds: number }
  | { kind: 'surfaceOpacity'; surface: string; value: number; fade: number };
export type IpadCue = { id: string; number: string; name: string; actions: IpadCueAction[];
  follow: { mode: 'go' | 'auto'; wait: number; unit: 'seconds' | 'beats'; target: 'next' | 'jump' | 'loop' | 'end'; jumpTo: string | null } };

export type IpadShow = {
  format: 'ghost-arcade-show';
  version: 1;
  minor: number;
  name: string;
  canvas: { width: number; height: number };
  output: IpadOutput;
  media: IpadMedia[];
  surfaces: IpadSurface[];
  groups: { id: string; name: string; surfaces: string[] }[];
  presets: IpadPreset[];
  programs: IpadProgram[];
  cues?: IpadCue[];
  deck?: unknown;
};

export type IpadReportCategory = 'wont-show' | 'limit' | 'looks-different' | 'prerendered' | 'not-on-ipad' | 'missing';
export type IpadReportItem = {
  code: string;
  category: IpadReportCategory;
  subject: string;
  where?: { preset?: string; surface?: string; section?: string; time?: [number, number] };
  values?: Record<string, string | number>;
  fix?: string;
};

// ── Report wording (spec 5) ──────────────────────────────────────────────

/** On-screen order of the categories, with their headings. */
export const IPAD_REPORT_CATEGORIES: readonly { id: IpadReportCategory; title: string }[] = [
  { id: 'wont-show', title: 'Won’t show' },
  { id: 'limit', title: 'Limit of this iPad' },
  { id: 'looks-different', title: 'Looks different' },
  { id: 'prerendered', title: 'Pre-rendered' },
  { id: 'not-on-ipad', title: 'Not on the iPad' },
  { id: 'missing', title: 'Missing files' },
];

/** Code → sentence. `{subject}`, `{time}` and any `values` key are filled in; plain words only. */
export const IPAD_REPORT_TEMPLATES: Readonly<Record<string, string>> = {
  'geometry.mesh-simplified': '{subject}: the warp moves by up to {px} px.',
  'blend.approximated': '{subject}: blend mode {from} plays as {to}.',
  'content.prerendered': '{subject} is a {seconds}-second video. It no longer follows the music.',
  'content.live-input': '{subject} can’t come to the iPad. {surface} stays dark.',
  'content.camera': '{subject} is swapped for this iPad’s camera.',
  'content.color': '{subject} is a plain colour. Its surfaces stay dark on the iPad for now.',
  'mask.image-dropped': '{subject}: its painted mask is left out.',
  'effect.missing': '{subject}: the {effect} effect is left out.',
  'effect.params-dropped': '{subject}: some {effect} settings are left out.',
  'look.part-dropped': '{subject}: part of its edge look is left out.',
  'limit.pictures-at-once': 'At {time} the show plays {count} different pictures at once. This iPad plays {max}: {subject} shows black.',
  'limit.videos-at-once': 'At {time} the show plays {count} videos at once. This iPad plays {max}: {subject} shows black.',
  'limit.surfaces': 'The show has {count} surfaces. This iPad shows the first {max}.',
  'shader.heavy': '{subject} is drawn at a lower detail on this iPad.',
  'shader.compile-failed': '{subject} can’t be drawn on this iPad. It shows black.',
  'shader.fallback': '{subject} plays its pre-rendered video on this iPad.',
  'media.missing': '{subject} could not be found when the show was exported.',
  'media.unreadable': '{subject} is missing from the show file.',
  'show.left-out': '{subject} don’t play on the iPad ({count}).',
  'output.surface-outside': '{subject} sits outside the picture.',
  'feature.unknown': '{subject} needs a newer version of the app.',
};

/** The sentence for an item, in the user's words. */
export function ipadReportText(item: Pick<IpadReportItem, 'code' | 'subject' | 'values' | 'where'>): string {
  const template = IPAD_REPORT_TEMPLATES[item.code] ?? '{subject}';
  const values: Record<string, string | number> = { ...(item.values ?? {}), subject: item.subject };
  if (item.where?.time && values.time === undefined) values.time = formatShowTime(item.where.time[0]);
  if (item.where?.surface && values.surface === undefined) values.surface = item.where.surface;
  return template.replace(/\{([a-z]+)\}/gi, (whole, key: string) => (values[key] !== undefined ? String(values[key]) : whole));
}

/** Seconds as m:ss (h:mm:ss from an hour). */
export function formatShowTime(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// ── Checking ─────────────────────────────────────────────────────────────

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const damaged = (): never => { throw new Error(IPAD_SHOW_MESSAGES.damaged); };
const num = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
};
const int = (v: unknown, lo: number, hi: number, fallback: number) => Math.round(num(v, lo, hi, fallback));
const text = (v: unknown, fallback = '', max: number = IPAD_SHOW_CAPS.nameLength): string =>
  (typeof v === 'string' ? v : fallback).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) || fallback;
const id = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9._:/-]{1,160}$/.test(v) ? v : null);
const pick = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const list = (v: unknown, cap: number): unknown[] => (Array.isArray(v) ? v.slice(0, cap) : []);
const color = (v: unknown, fallback = '#5b8def') => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : fallback);
/** A package path to a file the manifest lists. */
const path = (v: unknown): string | null => (typeof v === 'string' && IPAD_SHOW_PATH.test(v) && !v.includes('..') ? v : null);
const TIME_MAX = 24 * 3600;
const time = (v: unknown, fallback = 0) => num(v, 0, TIME_MAX, fallback);

function pt(v: unknown, lo = -0.5, hi = 1.5): Pt | null {
  if (!isObject(v)) return null;
  const x = typeof v.x === 'number' && Number.isFinite(v.x) ? v.x : null, y = typeof v.y === 'number' && Number.isFinite(v.y) ? v.y : null;
  return x === null || y === null ? null : { x: Math.max(lo, Math.min(hi, x)), y: Math.max(lo, Math.min(hi, y)) };
}
const offset = (v: unknown) => pt(v, -2, 2);
function pathPt(v: unknown): PathPt | null {
  const p = pt(v);
  if (!p || !isObject(v)) return null;
  const out: PathPt = { ...p };
  const a = offset(v.in), b = offset(v.out);
  if (a) out.in = a;
  if (b) out.out = b;
  return out;
}
function corners(v: unknown): [Pt, Pt, Pt, Pt] | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const c = v.map((p) => pt(p));
  return c.every(Boolean) ? (c as [Pt, Pt, Pt, Pt]) : null;
}
const numberRecord = (v: unknown, cap = 256): Record<string, number> => {
  const out: Record<string, number> = {};
  if (!isObject(v)) return out;
  for (const [k, x] of Object.entries(v).slice(0, cap)) if (/^[A-Za-z0-9_.-]{1,64}$/.test(k) && typeof x === 'number' && Number.isFinite(x)) out[k] = Math.max(-1e6, Math.min(1e6, x));
  return out;
};
const paramRecord = (v: unknown, cap = 256): Record<string, number | boolean | number[]> => {
  const out: Record<string, number | boolean | number[]> = {};
  if (!isObject(v)) return out;
  for (const [k, x] of Object.entries(v).slice(0, cap)) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(k)) continue;
    if (typeof x === 'boolean') out[k] = x;
    else if (typeof x === 'number' && Number.isFinite(x)) out[k] = Math.max(-1e6, Math.min(1e6, x));
    else if (Array.isArray(x) && x.length <= 4 && x.every((n) => typeof n === 'number' && Number.isFinite(n))) out[k] = x.map((n) => Math.max(-1e6, Math.min(1e6, n as number)));
  }
  return out;
};

export function normalizeIpadManifest(raw: unknown): IpadShowManifest {
  if (!isObject(raw) || raw.format !== 'ghost-arcade-show-package') throw new Error(IPAD_SHOW_MESSAGES.notShow);
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version)) damaged();
  if ((raw.version as number) > IPAD_SHOW_VERSION) throw new Error(IPAD_SHOW_MESSAGES.newer);
  if ((raw.version as number) < 1) damaged();
  if (!Array.isArray(raw.files) || raw.files.length > IPAD_SHOW_CAPS.files) damaged();
  const seen = new Set<string>();
  const files: IpadShowFile[] = (raw.files as unknown[]).map((f) => {
    if (!isObject(f)) return damaged();
    const p = f.path === 'show.json' || f.path === 'report.json' ? (f.path as string) : path(f.path);
    if (!p || seen.has(p)) return damaged();
    seen.add(p);
    const bytes = typeof f.bytes === 'number' && Number.isInteger(f.bytes) && f.bytes >= 0 && f.bytes <= 2 ** 50 ? f.bytes : damaged();
    const sha256 = typeof f.sha256 === 'string' && /^[0-9a-f]{64}$/.test(f.sha256) ? f.sha256 : damaged();
    return { path: p, bytes, sha256, type: text(f.type, 'application/octet-stream', 100) };
  });
  if (!seen.has('show.json')) damaged();
  const target = isObject(raw.target) ? raw.target : {};
  const out = isObject(target.output) ? target.output : {};
  const producer = isObject(raw.producer) ? raw.producer : {};
  return {
    format: 'ghost-arcade-show-package',
    version: 1,
    minor: int(raw.minor, 0, 1e6, 0),
    id: id(raw.id) ?? damaged(),
    projectId: id(raw.projectId) ?? (id(raw.id) as string),
    name: text(raw.name, 'Desktop show'),
    created: text(raw.created, '', 40),
    producer: { app: text(producer.app, 'Ghost Arcade Pro', 60), version: text(producer.version, '', 40), platform: pick(producer.platform, ['win32', 'darwin', 'linux'] as const, 'win32') },
    target: {
      tier: pick(target.tier, ['all', 'high'] as const, 'all'),
      output: { sliceId: id(out.sliceId), name: text(out.name, 'Output'), width: int(out.width, 16, 16384, 1920), height: int(out.height, 16, 16384, 1080) },
      fps: target.fps === 60 ? 60 : 30,
    },
    requires: list(raw.requires, 64).filter((r): r is string => typeof r === 'string' && /^[a-z0-9-]{1,40}$/.test(r)),
    files,
    totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
    show: 'show.json',
    report: 'report.json',
  };
}

/** Features this reader runs. A show needing another one still opens; the report lists it. */
export const IPAD_SHOW_FEATURES: readonly string[] = ['core', 'program', 'cues', 'surface-blend', 'stacked-alpha', 'sections'];

/** Required features this reader lacks. `core` missing means the show can't open at all. */
export function missingFeatures(manifest: Pick<IpadShowManifest, 'requires'>, known: readonly string[] = IPAD_SHOW_FEATURES): string[] {
  return manifest.requires.filter((r) => !known.includes(r));
}

function normalizeMedia(v: unknown, files: Set<string>): IpadMedia | null {
  if (!isObject(v)) return null;
  const mid = id(v.id);
  if (!mid) return null;
  const name = text(v.name, 'Media');
  const file = path(v.file);
  const thumb = path(v.thumb);
  const withThumb = <T extends object>(m: T): T => (thumb && files.has(thumb) ? { ...m, thumb } : m);
  switch (v.kind) {
    case 'video': {
      if (!file || !files.has(file)) return null;
      const origin = isObject(v.origin) ? { ...(v.origin.prerendered === true ? { prerendered: true as const } : {}), ...(typeof v.origin.reacted === 'boolean' ? { reacted: v.origin.reacted } : {}), from: text(v.origin.from, '', 120) } : undefined;
      return withThumb({ id: mid, kind: 'video' as const, name, file, width: int(v.width, 2, 16384, 1920), height: int(v.height, 2, 16384, 1080), fps: num(v.fps, 1, 240, 30),
        duration: num(v.duration, 0, TIME_MAX, 0), codec: pick(v.codec, ['hevc', 'h264'] as const, 'h264'), alpha: pick(v.alpha, ['none', 'stacked'] as const, 'none'), ...(origin ? { origin } : {}) });
    }
    case 'image':
      if (!file || !files.has(file)) return null;
      return withThumb({ id: mid, kind: 'image' as const, name, file, width: int(v.width, 1, 16384, 1024), height: int(v.height, 1, 16384, 1024), alpha: v.alpha === true });
    case 'shader': {
      if (!file || !files.has(file)) return null;
      const lib = typeof v.libraryPath === 'string' && /^[A-Za-z0-9 _./-]{1,160}$/.test(v.libraryPath) && !v.libraryPath.includes('..') ? v.libraryPath : undefined;
      const fallback = id(v.fallback);
      return { id: mid, kind: 'shader', name, file, ...(lib ? { libraryPath: lib } : {}), ...(isObject(v.defaults) ? { defaults: paramRecord(v.defaults) } : {}), ...(fallback ? { fallback } : {}) };
    }
    case 'voice': {
      const lib = typeof v.libraryPath === 'string' && /^[A-Za-z0-9 _./-]{1,160}$/.test(v.libraryPath) && !v.libraryPath.includes('..') ? v.libraryPath : null;
      if (!lib) return null;
      const fallback = id(v.fallback);
      return { id: mid, kind: 'voice', name, libraryPath: lib, ...(fallback ? { fallback } : {}) };
    }
    case 'color': {
      const c = Array.isArray(v.rgba) && v.rgba.length === 4 ? v.rgba.map((x) => num(x, 0, 1, 0)) : [0, 0, 0, 1];
      return { id: mid, kind: 'color', name, rgba: c as [number, number, number, number] };
    }
    case 'camera':
      return { id: mid, kind: 'camera', name, facing: pick(v.facing, ['environment', 'user'] as const, 'environment') };
    default:
      return null;
  }
}

function normalizeMask(v: unknown, files: Set<string>): IpadMask | null {
  if (!isObject(v)) return null;
  const mid = id(v.id) ?? 'mask';
  const kind = pick(v.kind, ['polygon', 'ellipse', 'freehand', 'image'] as const, 'polygon');
  const base = { id: mid, name: text(v.name, 'Mask'), kind, op: pick(v.op, ['add', 'subtract'] as const, 'add'), invert: v.invert === true, feather: num(v.feather, 0, 0.5, 0) };
  if (kind === 'ellipse') {
    const e = isObject(v.ellipse) ? v.ellipse : {};
    return { ...base, ellipse: { cx: num(e.cx, -0.5, 1.5, 0.5), cy: num(e.cy, -0.5, 1.5, 0.5), rx: num(e.rx, 0.001, 2, 0.25), ry: num(e.ry, 0.001, 2, 0.25) } };
  }
  if (kind === 'image') {
    const img = isObject(v.image) ? v.image : {};
    const file = path(img.file);
    return file && files.has(file) ? { ...base, image: { file, channel: pick(img.channel, ['alpha', 'luma'] as const, 'alpha') } } : null;
  }
  const points = list(v.points, IPAD_SHOW_CAPS.pathPoints).map(pathPt).filter((p): p is PathPt => !!p);
  return points.length >= 3 ? { ...base, points } : null;
}

function normalizeSurface(v: unknown, files: Set<string>): IpadSurface | null {
  if (!isObject(v)) return null;
  const sid = id(v.id);
  if (!sid) return null;
  const kind = pick(v.kind, ['quad', 'mesh', 'shape'] as const, 'quad');
  const out: IpadSurface = { id: sid, name: text(v.name, 'Surface'), kind };
  const c = corners(v.corners);
  if (kind === 'mesh') {
    const g = isObject(v.grid) ? v.grid : {};
    const cols = int(g.cols, IPAD_MESH_MIN, IPAD_SHOW_CAPS.meshSide, 0), rows = int(g.rows, IPAD_MESH_MIN, IPAD_SHOW_CAPS.meshSide, 0);
    const points = list(v.points, 81).map((p) => pt(p));
    if (!cols || !rows || points.length !== cols * rows || points.some((p) => !p)) return null;
    out.grid = { cols, rows };
    out.points = points as Pt[];
    if (v.bezier === true) out.bezier = true;
    if (Array.isArray(v.tangents) && v.tangents.length === points.length) {
      out.tangents = v.tangents.map((t) => {
        if (!isObject(t)) return null;
        const m: MeshTangent = {};
        for (const k of ['right', 'down', 'left', 'up'] as const) { const o = offset(t[k]); if (o) m[k] = o; }
        return Object.keys(m).length ? m : null;
      });
    }
  } else {
    if (!c) return null;
    out.corners = c;
    if (kind === 'shape') {
      const outline = list(v.outline, IPAD_SHOW_CAPS.pathPoints).map(pathPt).filter((p): p is PathPt => !!p);
      if (outline.length < 3) return null;
      out.outline = outline;
    }
  }
  const masks = list(v.masks, IPAD_SHOW_CAPS.masks).map((m) => normalizeMask(m, files)).filter((m): m is IpadMask => !!m);
  if (masks.length) out.masks = masks;
  if (v.feather !== undefined) out.feather = num(v.feather, 0, 0.4, 0);
  const linked = id(v.linkedTo), group = id(v.group);
  if (linked) out.linkedTo = linked;
  if (group) out.group = group;
  if (v.locked === true) out.locked = true;
  if (typeof v.warpError === 'number') out.warpError = num(v.warpError, 0, 1e4, 0);
  return out;
}

function normalizeAuto(v: unknown): Record<string, IpadAuto> | undefined {
  if (!isObject(v)) return undefined;
  const out: Record<string, IpadAuto> = {};
  for (const [k, a] of Object.entries(v).slice(0, 64)) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(k) || !isObject(a)) continue;
    out[k] = { mode: pick(a.mode, ['loop', 'pingpong'] as const, 'loop'), timing: pick(a.timing, ['free', 'beat'] as const, 'free'), speedHz: num(a.speedHz, 0, 60, 0.25),
      ...(a.cycleBeats !== undefined ? { cycleBeats: num(a.cycleBeats, 0.0625, 1024, 4) } : {}), min: num(a.min, -1e6, 1e6, 0), max: num(a.max, -1e6, 1e6, 1), phase: num(a.phase, 0, 1, 0) };
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeEffect(v: unknown): IpadEffect | null {
  if (!isObject(v) || typeof v.type !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.type)) return null;
  const auto = normalizeAuto(v.auto);
  return { type: v.type, enabled: v.enabled !== false, params: numberRecord(v.params),
    ...(v.opacity !== undefined ? { opacity: num(v.opacity, 0, 1, 1) } : {}), ...(typeof v.blend === 'string' ? { blend: pick(v.blend, IPAD_BLEND_MODES, 'normal') } : {}), ...(auto ? { auto } : {}) };
}
const effects = (v: unknown) => list(v, IPAD_SHOW_CAPS.effects).map(normalizeEffect).filter((e): e is IpadEffect => !!e);

function normalizeEnvelope(v: unknown): IpadEnvelope | null {
  if (!isObject(v) || typeof v.target !== 'string' || !/^(surface\/[A-Za-z0-9._:/-]+|output\/effect\/\d+\/[A-Za-z0-9_.-]+)$/.test(v.target) || v.target.length > 300) return null;
  const points = list(v.points, IPAD_SHOW_CAPS.envelopePoints)
    .filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)))
    .map(([t, x]) => [time(t), Math.max(-1e6, Math.min(1e6, x))] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  return points.length ? { target: v.target, points } : null;
}

function normalizeState(v: unknown, surfaces: Set<string>, media: Set<string>): IpadSurfaceState | null {
  if (!isObject(v)) return null;
  const surface = id(v.surface);
  if (!surface || !surfaces.has(surface)) return null;
  let content: IpadContent = null;
  if (isObject(v.content)) {
    const c = v.content;
    if (typeof c.media === 'string' && media.has(c.media)) {
      const auto = normalizeAuto(c.auto);
      content = { media: c.media, ...(isObject(c.params) ? { params: paramRecord(c.params) } : {}), ...(auto ? { auto } : {}) };
    } else if (c.deck === 'mix' || [0, 1, 2, 3].includes(c.deck as number)) content = { deck: c.deck as 'mix' | 0 | 1 | 2 | 3 };
  }
  const state: IpadSurfaceState = { surface, visible: v.visible !== false, z: int(v.z, -1e4, 1e4, 0), content, opacity: num(v.opacity, 0, 1, 1),
    blend: pick(v.blend, IPAD_BLEND_MODES, 'normal'), fit: pick(v.fit, ['stretch', 'contain', 'fill'] as const, 'stretch') };
  if (isObject(v.placement)) {
    const p = v.placement;
    state.placement = { x: num(p.x, -4, 4, 0), y: num(p.y, -4, 4, 0), w: num(p.w, 0.01, 16, 1), h: num(p.h, 0.01, 16, 1), angle: num(p.angle, -360, 360, 0),
      ...(p.flipH === true ? { flipH: true } : {}), ...(p.flipV === true ? { flipV: true } : {}) };
  }
  const fx = effects(v.effects);
  if (fx.length) state.effects = fx;
  if (v.look === null) state.look = null;
  else if (isObject(v.look) && id(v.look.id)) {
    const l = v.look;
    state.look = { id: id(l.id)!, palette: text(l.palette, 'default', 60), enabled: l.enabled !== false, amount: num(l.amount, 0, 1, 1), speed: num(l.speed, 0, 8, 1), width: num(l.width, 0, 1, 0.2),
      ...(Array.isArray(l.stack) ? { stack: l.stack.slice(0, 16) } : {}), ...(l.cornerRadius !== undefined ? { cornerRadius: num(l.cornerRadius, 0, 0.5, 0) } : {}) };
  }
  if (v.rate !== undefined) state.rate = num(v.rate, -8, 8, 1);
  if (isObject(v.loops)) {
    const envelopes = list(v.loops.envelopes, 256).map(normalizeEnvelope).filter((e): e is IpadEnvelope => !!e);
    if (envelopes.length) state.loops = { period: num(v.loops.period, 0.05, 3600, 4), envelopes };
  }
  return state;
}

function normalizeTempo(v: unknown): IpadTempo | null {
  if (!isObject(v)) return null;
  const segments = list(v.segments, 512).filter(isObject).map((s) => ({ bar: int(s.bar, -1e5, 1e6, 1), bpm: num(s.bpm, 20, 400, 120),
    beatsPerBar: int(s.beatsPerBar, 1, 32, 4), beatUnit: [2, 4, 8, 16].includes(s.beatUnit as number) ? (s.beatUnit as number) : 4 }));
  return segments.length ? { offset: num(v.offset, -TIME_MAX, TIME_MAX, 0), segments: segments.sort((a, b) => a.bar - b.bar) } : null;
}

function normalizeProgram(v: unknown, files: Set<string>, surfaces: Set<string>, media: Set<string>, presets: Set<string>, cues: Set<string>): IpadProgram | null {
  if (!isObject(v)) return null;
  const pid = id(v.id);
  if (!pid) return null;
  const duration = time(v.duration);
  const sections = list(v.sections, IPAD_SHOW_CAPS.sections).filter(isObject).map((s): IpadSection | null => {
    const sid = id(s.id);
    const start = time(s.start), end = time(s.end);
    if (!sid || !(end > start)) return null;
    const action = pick(s.action, ['through', 'hold', 'vamp', 'jump', 'live'] as const, 'through');
    const out: IpadSection = { id: sid, name: text(s.name, 'Section', 80), color: color(s.color), start, end, action };
    if (action === 'jump') { out.jumpTo = id(s.jumpTo); out.passes = int(s.passes, 1, 999, 1); }
    if (action === 'vamp') out.exit = s.exit === 'bar' ? 'bar' : 'end';
    if (action === 'live') out.livePieces = Array.isArray(s.livePieces) ? s.livePieces.filter((x): x is string => typeof x === 'string' && surfaces.has(x)).slice(0, IPAD_SHOW_CAPS.surfaces) : 'all';
    return out;
  }).filter((s): s is IpadSection => !!s).sort((a, b) => a.start - b.start);
  const tracks = list(v.tracks, IPAD_SHOW_CAPS.surfaces).filter(isObject).map((t) => {
    const surface = id(t.surface);
    if (!surface || !surfaces.has(surface)) return null;
    const segments = list(t.segments, IPAD_SHOW_CAPS.segmentsPerTrack).filter(isObject).map((g): IpadSegment | null => {
      const start = time(g.start), end = time(g.end);
      const state = normalizeState(g.state, surfaces, media);
      if (!(end > start) || !state) return null;
      return { start, end, state, mediaIn: num(g.mediaIn, 0, TIME_MAX, 0), rate: num(g.rate, -8, 8, 1), endBehaviour: pick(g.endBehaviour, ['loop', 'hold', 'stop'] as const, 'loop'),
        ...(g.loopStart !== undefined ? { loopStart: num(g.loopStart, 0, TIME_MAX, 0) } : {}), fadeIn: num(g.fadeIn, 0, 600, 0), fadeOut: num(g.fadeOut, 0, 600, 0), ...(g.holdStops === true ? { holdStops: true } : {}) };
    }).filter((g): g is IpadSegment => !!g).sort((a, b) => a.start - b.start);
    return { surface, segments };
  }).filter((t): t is IpadProgram['tracks'][number] => !!t);
  return {
    id: pid, label: v.label === 'Timeline' ? 'Timeline' : 'Show', duration, loop: v.loop === true, endAction: pick(v.endAction, ['hold', 'rewind', 'blackout'] as const, 'hold'),
    tempo: normalizeTempo(v.tempo),
    audio: list(v.audio, 16).filter(isObject).map((a) => ({ file: path(a.file), start: time(a.start), gain: num(a.gain, 0, 4, 1) })).filter((a): a is { file: string; start: number; gain: number } => !!a.file && files.has(a.file)),
    sections, tracks,
    envelopes: list(v.envelopes, IPAD_SHOW_CAPS.envelopes).map(normalizeEnvelope).filter((e): e is IpadEnvelope => !!e),
    presetsAt: list(v.presetsAt, 20000).filter(isObject).map((p) => ({ start: time(p.start), end: time(p.end), preset: id(p.preset) })).filter((p): p is { start: number; end: number; preset: string } => !!p.preset && presets.has(p.preset) && p.end > p.start),
    markers: list(v.markers, 20000).filter(isObject).map((m) => ({ time: time(m.time), cue: id(m.cue) })).filter((m): m is { time: number; cue: string } => !!m.cue && cues.has(m.cue)).sort((a, b) => a.time - b.time),
  };
}

function normalizeCue(v: unknown, surfaces: Set<string>, presets: Set<string>): IpadCue | null {
  if (!isObject(v)) return null;
  const cid = id(v.id);
  if (!cid) return null;
  const actions = list(v.actions, IPAD_SHOW_CAPS.cueActions).filter(isObject).map((a): IpadCueAction | null => {
    switch (a.kind) {
      case 'preset': return typeof a.preset === 'string' && presets.has(a.preset) ? { kind: 'preset', preset: a.preset } : null;
      case 'blackout': return { kind: 'blackout', on: a.on !== false };
      case 'timeline': return { kind: 'timeline', op: pick(a.op, ['play', 'pause', 'stop', 'seek'] as const, 'play'), seconds: time(a.seconds) };
      case 'surfaceOpacity': return typeof a.surface === 'string' && surfaces.has(a.surface) ? { kind: 'surfaceOpacity', surface: a.surface, value: num(a.value, 0, 1, 1), fade: num(a.fade, 0, 600, 0) } : null;
      default: return null;
    }
  }).filter((a): a is IpadCueAction => !!a);
  const f = isObject(v.follow) ? v.follow : {};
  return { id: cid, number: text(v.number, '', 16), name: text(v.name, 'Cue', 120), actions,
    follow: { mode: f.mode === 'auto' ? 'auto' : 'go', wait: num(f.wait, 0, TIME_MAX, 0), unit: f.unit === 'beats' ? 'beats' : 'seconds', target: pick(f.target, ['next', 'jump', 'loop', 'end'] as const, 'next'), jumpTo: id(f.jumpTo) } };
}

/**
 * The show, checked against the files the manifest lists. References to things that are not in
 * the package are dropped (the report says what), never followed.
 */
export function normalizeIpadShow(raw: unknown, manifest: Pick<IpadShowManifest, 'files'>): IpadShow {
  if (!isObject(raw) || raw.format !== 'ghost-arcade-show') throw new Error(IPAD_SHOW_MESSAGES.notShow);
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) damaged();
  if ((raw.version as number) > IPAD_SHOW_VERSION) throw new Error(IPAD_SHOW_MESSAGES.newer);
  const files = new Set(manifest.files.map((f) => f.path));
  const canvas = isObject(raw.canvas) ? raw.canvas : {};
  const outRaw = isObject(raw.output) ? raw.output : {};
  const unique = <T extends { id: string }>(items: T[]) => { const seen = new Set<string>(); return items.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true))); };

  const media = unique(list(raw.media, IPAD_SHOW_CAPS.media).map((m) => normalizeMedia(m, files)).filter((m): m is IpadMedia => !!m));
  const mediaIds = new Set(media.map((m) => m.id));
  const surfaces = unique(list(raw.surfaces, IPAD_SHOW_CAPS.surfaces).map((s) => normalizeSurface(s, files)).filter((s): s is IpadSurface => !!s));
  const surfaceIds = new Set(surfaces.map((s) => s.id));
  const presets = unique(list(raw.presets, IPAD_SHOW_CAPS.presets).filter(isObject).map((p): IpadPreset | null => {
    const pid = id(p.id);
    if (!pid) return null;
    const thumb = path(p.thumb);
    const t = isObject(p.transition) ? p.transition : null;
    return { id: pid, name: text(p.name, 'Preset', 120), ...(thumb && files.has(thumb) ? { thumb } : {}),
      states: list(p.states, IPAD_SHOW_CAPS.surfaces).map((s) => normalizeState(s, surfaceIds, mediaIds)).filter((s): s is IpadSurfaceState => !!s),
      ...(t ? { transition: { style: pick(t.style, ['dissolve', 'dipToBlack', 'additive'] as const, 'dissolve'), duration: num(t.duration, 0, 60, 1) } } : {}) };
  }).filter((p): p is IpadPreset => !!p));
  const presetIds = new Set(presets.map((p) => p.id));
  const cues = unique(list(raw.cues, IPAD_SHOW_CAPS.cues).map((c) => normalizeCue(c, surfaceIds, presetIds)).filter((c): c is IpadCue => !!c));
  const cueIds = new Set(cues.map((c) => c.id));
  const programs = unique(list(raw.programs, IPAD_SHOW_CAPS.programs).map((p) => normalizeProgram(p, files, surfaceIds, mediaIds, presetIds, cueIds)).filter((p): p is IpadProgram => !!p));

  const output: IpadOutput = { rotation: ([0, 90, 180, 270] as const).find((r) => r === outRaw.rotation) ?? 0 };
  if (isObject(outRaw.warp)) {
    const c = corners(outRaw.warp.corners);
    if (c) output.warp = { corners: c };
  }
  if (isObject(outRaw.grade)) {
    const g = outRaw.grade;
    const black = Array.isArray(g.black) && g.black.length === 3 ? g.black.map((x) => num(x, 0, 1, 0)) : [0, 0, 0];
    output.grade = { brightness: num(g.brightness, 0, 4, 1), gamma: num(g.gamma, 0.1, 4, 1), contrast: num(g.contrast, 0, 4, 1), black: black as [number, number, number] };
  }
  if (isObject(outRaw.edgeBlend)) {
    const e = outRaw.edgeBlend;
    output.edgeBlend = { left: num(e.left, 0, 0.5, 0), right: num(e.right, 0, 0.5, 0), top: num(e.top, 0, 0.5, 0), bottom: num(e.bottom, 0, 0.5, 0), gamma: num(e.gamma, 0.1, 4, 1) };
  }
  const outFx = effects(outRaw.effects);
  if (outFx.length) output.effects = outFx;

  return {
    format: 'ghost-arcade-show', version: 1, minor: int(raw.minor, 0, 1e6, 0), name: text(raw.name, 'Desktop show'),
    canvas: { width: int(canvas.width, 16, 16384, 1920), height: int(canvas.height, 16, 16384, 1080) },
    output, media, surfaces,
    groups: list(raw.groups, 256).filter(isObject).map((g) => ({ id: id(g.id) ?? '', name: text(g.name, 'Group', 80), surfaces: list(g.surfaces, IPAD_SHOW_CAPS.surfaces).filter((x): x is string => typeof x === 'string' && surfaceIds.has(x)) })).filter((g) => g.id),
    presets, programs,
    ...(cues.length ? { cues } : {}),
    ...(raw.deck !== undefined ? { deck: raw.deck } : {}),
  };
}

/** The desktop's pre-flight report, checked. */
export function normalizeIpadReport(raw: unknown): IpadReportItem[] {
  const cats = IPAD_REPORT_CATEGORIES.map((c) => c.id);
  return list(Array.isArray(raw) ? raw : isObject(raw) ? raw.items : [], IPAD_SHOW_CAPS.reportItems).filter(isObject).map((r): IpadReportItem | null => {
    if (typeof r.code !== 'string' || !/^[a-z0-9.-]{1,64}$/.test(r.code)) return null;
    const item: IpadReportItem = { code: r.code, category: pick(r.category, cats, 'looks-different'), subject: text(r.subject, 'Something', 160) };
    if (isObject(r.where)) {
      const w = r.where;
      const where: NonNullable<IpadReportItem['where']> = {};
      for (const k of ['preset', 'surface', 'section'] as const) if (typeof w[k] === 'string') where[k] = text(w[k], '', 160);
      if (Array.isArray(w.time) && w.time.length === 2) where.time = [time(w.time[0]), time(w.time[1])];
      if (Object.keys(where).length) item.where = where;
    }
    if (isObject(r.values)) {
      const values: Record<string, string | number> = {};
      for (const [k, x] of Object.entries(r.values).slice(0, 16)) if (/^[a-z]{1,24}$/i.test(k) && (typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x)))) values[k] = typeof x === 'string' ? text(x, '', 160) : x;
      item.values = values;
    }
    if (typeof r.fix === 'string' && /^[a-z0-9.-]{1,64}$/.test(r.fix)) item.fix = r.fix;
    return item;
  }).filter((r): r is IpadReportItem => !!r);
}
