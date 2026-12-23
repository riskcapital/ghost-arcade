// Apparition 3D for the creative layers (AL3D-1..4): a Lines, Light
// Painting, Text or SVG layer's "Render: Apparition 3D" switch. 2D stays the
// default and its path is untouched; switched on, the layer routes to the
// core's Forge layer as a `creative` producer (native-renderer
// ghost_forge/creative3d.rs): tubes, ribbons or a bevelled slab on the
// layer's own surface, lit, shadowed, reflected and hazed.
//
// The core frames the surface from the output's aspect itself, so the
// geometry lands exactly where the 2D layer drew and never leaves it.
import type { Layer, LightPaintingBrush, LightPaintingContent, SVGContent, TextContent } from '../types';
import type { LineElement, LinesContent } from '../lines/types';
import { lineShapeRenderPoints } from '../lines/geometry';
import { apparitionAvailable } from '../features';

export type Creative3dRender = '2d' | 'apparition3d';
export type Creative3dKind = 'lines' | 'paint' | 'text' | 'svg';

export interface Creative3dSettings {
  render: Creative3dRender;
  /** Lines and paint: their material. Text and SVG: the front's. */
  material: string;
  bevelMaterial?: string;
  sideMaterial?: string;
  /** Text and SVG: extrusion as a share of the surface height (0.01-0.3). */
  depth: number;
  /** Text and SVG: the rounded bevel as a share of the depth (0-0.6). */
  bevel: number;
  /** Tubes and ribbons: their thickness against the 2D width (0.2-4). */
  thickness: number;
  /** How bright what glows is (0-4). */
  glow: number;
  /** Haze in the air (0-1). */
  haze: number;
  /** Depth of field (0-1). */
  focus: number;
  /** The wall behind, catching shadows (0 = none, black). */
  wall: number;
  /** A practical light behind the piece, beaming through the haze. */
  backlight: boolean;
  /** How much smooth music moves it (0-1). */
  music: number;
  /** Lines and paint: housings and rails stay when their light is dark. */
  fixtures: boolean;
  /** Lines and paint: how much of their light falls on the wall (0-2). */
  spill: number;
  /** Lines and paint: the particles they shed ('auto': each look's or brush's own). */
  particles: string;
  /** Lines and paint: how many particles (0-2). */
  particleAmount: number;
}

/** Surface height in metres (creative3d.rs SURFACE_H, SURFACE_Y). */
const SURFACE_H = 2;
const SURFACE_Y = 1.6;
/** The 2D layers' reference height: widths, sizes and fonts are in its pixels. */
const REFERENCE_H = 1080;
const MASK_MAX = 1024;

export const CREATIVE3D_MATERIALS: Record<Creative3dKind, readonly string[]> = {
  lines: ['neon-glass', 'laser', 'liquid-chrome', 'plasma', 'fibre-optic', 'led-tape', 'molten-core', 'electric-arc', 'hologram', 'volumetric'],
  // Light Painting has no material: each stroke's brush is its look in 3D.
  paint: ['brush'],
  text: ['chrome', 'brass', 'frosted-glass', 'neon'],
  svg: ['chrome', 'brass', 'glass', 'emissive'],
};

/** What Lines and Light Painting can shed (creative_sparks.rs). */
export const CREATIVE3D_PARTICLES = ['auto', 'none', 'embers', 'sparks', 'pollen', 'streamers', 'glitter', 'dissolve', 'fireflies', 'orbit', 'motes', 'smoke'] as const;

/** The lit 3D line looks: entries in the Lines style picker beside the 2D
 *  styles. A line keeps its 2D style too: it is the light the look shows. */
export const LINE_LOOKS_3D: readonly { id: string; label: string }[] = [
  { id: 'neon-glass', label: 'Neon glass' },
  { id: 'laser', label: 'Laser through haze' },
  { id: 'liquid-chrome', label: 'Liquid chrome' },
  { id: 'plasma', label: 'Plasma tube' },
  { id: 'fibre-optic', label: 'Fibre optic' },
  { id: 'led-tape', label: 'LED pixel tape' },
  { id: 'molten-core', label: 'Molten core' },
  { id: 'electric-arc', label: 'Electric arc' },
  { id: 'hologram', label: 'Hologram bridge' },
  { id: 'volumetric', label: 'Volumetric light' },
];

/** The lit 3D brushes: entries in the Light Painting brush grid beside the
 *  2D ones. `base` is the 2D brush that draws the stroke's light. */
export const PAINT_BRUSHES_3D: readonly { id: string; label: string; base: string }[] = [
  { id: 'glow', label: 'Glow light', base: 'glow' },
  { id: 'neon', label: 'Neon tube', base: 'neon' },
  { id: 'flame', label: 'Ember flame', base: 'flame' },
  { id: 'electric', label: 'Arc light', base: 'electric' },
  { id: 'laser', label: 'Laser beam', base: 'laser' },
  { id: 'lightning', label: 'Lightning bolt', base: 'lightning' },
  { id: 'plasma', label: 'Plasma jet', base: 'plasma' },
  { id: 'aurora', label: 'Aurora veil', base: 'aurora' },
  { id: 'smoke', label: 'Smoke trail', base: 'smoke' },
  { id: 'particle', label: 'Pollen drift', base: 'particle' },
  { id: 'firefly', label: 'Firefly swarm', base: 'firefly' },
  { id: 'sparkle', label: 'Glitter trail', base: 'sparkle' },
  { id: 'ink', label: 'Ink dissolve', base: 'ink' },
  { id: 'orbit', label: 'Orbit trail', base: 'orbit' },
  { id: 'ribbon', label: 'Light ribbon', base: 'ribbon' },
  { id: 'bubbles', label: 'Glass bubbles', base: 'bubbles' },
];

/**
 * The lit brush entry a stroke's 3D look selects, or null. An old project's
 * "Apparition 3D" layer gave every stroke the 3D treatment of its own brush,
 * some of which (calligraphy, spray, watercolour…) have no lit entry: those
 * keep drawing as they did and show on their 2D brush's button.
 */
export function litBrushEntry(look3d: string | null | undefined): string | null {
  return typeof look3d === 'string' && PAINT_BRUSHES_3D.some((b) => b.id === look3d) ? look3d : null;
}

/** The lit SVG looks: entries in the SVG Render mode picker. Each sets the
 *  front face; bevel and sides are the look's own options. */
export const SVG_LOOKS_3D: readonly { id: string; label: string }[] = [
  { id: 'chrome', label: 'Lit chrome' },
  { id: 'brass', label: 'Lit brass' },
  { id: 'glass', label: 'Lit glass' },
  { id: 'emissive', label: 'Lit emissive' },
];

/** Earlier Lines looks, carried to the nearest of the ten. */
const LINES_RENAMED: Record<string, string> = { 'frosted-neon': 'neon-glass', 'fluted-chrome': 'liquid-chrome', brass: 'liquid-chrome' };

export function defaultCreative3d(kind: Creative3dKind): Creative3dSettings {
  const glowing = false;
  return {
    render: '2d',
    material: CREATIVE3D_MATERIALS[kind][0],
    ...(kind === 'text' || kind === 'svg' ? { bevelMaterial: 'chrome', sideMaterial: kind === 'text' ? 'brass' : 'chrome' } : {}),
    depth: 0.08,
    bevel: 0.22,
    thickness: 1,
    glow: 1,
    haze: 0.3,
    focus: 0.3,
    // Light carries Lines and Light Painting on its own: no wall unless asked.
    wall: kind === 'lines' || kind === 'paint' ? 0 : 0.05,
    backlight: glowing,
    music: 0.5,
    fixtures: false,
    spill: 1,
    particles: 'auto',
    particleAmount: 1,
  };
}

const clamp = (x: unknown, lo: number, hi: number, fallback: number) => {
  const n = typeof x === 'number' && Number.isFinite(x) ? x : fallback;
  return Math.min(hi, Math.max(lo, n));
};

/** Stored settings with every field present and in range. */
export function normalizeCreative3d(kind: Creative3dKind, value: Partial<Creative3dSettings> | null | undefined): Creative3dSettings {
  const d = defaultCreative3d(kind);
  const v = value ?? {};
  const pick = (m: unknown, list: readonly string[], fallback: string) => (typeof m === 'string' && list.includes(m) ? m : fallback);
  const faces = [...CREATIVE3D_MATERIALS.text, ...CREATIVE3D_MATERIALS.svg];
  return {
    render: v.render === 'apparition3d' ? 'apparition3d' : '2d',
    material: pick(kind === 'lines' && typeof v.material === 'string' ? LINES_RENAMED[v.material] ?? v.material : v.material, CREATIVE3D_MATERIALS[kind], d.material),
    ...(kind === 'text' || kind === 'svg'
      ? { bevelMaterial: pick(v.bevelMaterial, faces, d.bevelMaterial!), sideMaterial: pick(v.sideMaterial, faces, d.sideMaterial!) }
      : {}),
    depth: clamp(v.depth, 0.01, 0.3, d.depth),
    bevel: clamp(v.bevel, 0, 0.6, d.bevel),
    thickness: clamp(v.thickness, 0.2, 4, d.thickness),
    glow: clamp(v.glow, 0, 4, d.glow),
    haze: clamp(v.haze, 0, 1, d.haze),
    focus: clamp(v.focus, 0, 1, d.focus),
    wall: clamp(v.wall, 0, 1, d.wall),
    backlight: v.backlight === true,
    music: clamp(v.music, 0, 1, d.music),
    fixtures: v.fixtures === true,
    spill: clamp(v.spill, 0, 2, d.spill),
    particles: pick(v.particles, CREATIVE3D_PARTICLES, d.particles),
    particleAmount: clamp(v.particleAmount, 0, 2, d.particleAmount),
  };
}

export function creative3dKindOf(layer: Pick<Layer, 'type'>): Creative3dKind | null {
  switch (layer.type) {
    case 'lines': return 'lines';
    case 'lightpainting': return 'paint';
    case 'text': return 'text';
    case 'svg': return 'svg';
    default: return null;
  }
}

type CreativeLayer = Pick<Layer, 'type' | 'linesContent' | 'lightPaintingContent' | 'textContent' | 'svgContent'>;

function contentOf(layer: CreativeLayer): { apparition3d?: Partial<Creative3dSettings> } | null {
  switch (layer.type) {
    case 'lines': return layer.linesContent ?? null;
    case 'lightpainting': return layer.lightPaintingContent ?? null;
    case 'text': return layer.textContent ?? null;
    case 'svg': return layer.svgContent ?? null;
    default: return null;
  }
}

/** The layer's settings, when it is one of the four creative layers. */
export function creative3dSettings(layer: CreativeLayer): Creative3dSettings | null {
  const kind = creative3dKindOf(layer);
  const content = contentOf(layer);
  return kind && content ? normalizeCreative3d(kind, content.apparition3d) : null;
}

/** Whether the layer renders through Apparition 3D (else its 2D path, untouched). */
export function creative3dOn(layer: CreativeLayer): boolean {
  // Lines, Light Painting and SVG: on when a 3D look is picked.
  if (layer.type === 'lines' || layer.type === 'lightpainting') return apparitionAvailable() && creative3dLooksInUse(layer);
  if (layer.type === 'svg') return apparitionAvailable() && !!layer.svgContent?.svgSource && svgLook3d(layer.svgContent) !== null;
  const content = contentOf(layer);
  if (content?.apparition3d?.render !== 'apparition3d') return false;
  // No engine in this build: the layer draws its flat look.
  return apparitionAvailable();
}

type LitContent = { apparition3d?: Partial<Creative3dSettings> };

/** A line's 3D look, or null for its 2D style. A project saved with the old
 *  "Apparition 3D" render switch gives every line the layer's look. */
export function lineLook3d(e: Pick<LineElement, 'look3d'>, content?: LitContent | null): string | null {
  if (typeof e.look3d === 'string') return LINE_LOOKS_3D.some((l) => l.id === e.look3d) ? e.look3d : LINES_RENAMED[e.look3d] ?? 'neon-glass';
  if (e.look3d === null) return null;
  if (content?.apparition3d?.render !== 'apparition3d') return null;
  const m = String(content.apparition3d.material ?? '');
  return LINES_RENAMED[m] ?? (LINE_LOOKS_3D.some((l) => l.id === m) ? m : 'neon-glass');
}

/** A stroke's 3D brush, or null for its 2D brush. A project saved with the
 *  old render switch gives every stroke the 3D treatment of its brush. */
export function strokeLook3d(brush: Pick<LightPaintingBrush, 'look3d' | 'type'>, content?: LitContent | null): string | null {
  if (typeof brush.look3d === 'string') return brush.look3d;
  if (brush.look3d === null) return null;
  return content?.apparition3d?.render === 'apparition3d' ? brush.type : null;
}

/** An SVG layer's lit look, or null for its 2D mode. A project saved with
 *  the old render switch keeps the front face it showed. */
export function svgLook3d(content: Pick<SVGContent, 'look3d' | 'apparition3d'> | null | undefined): string | null {
  if (!content) return null;
  if (typeof content.look3d === 'string') return SVG_LOOKS_3D.some((l) => l.id === content.look3d) ? content.look3d : 'chrome';
  if (content.look3d === null) return null;
  if (content.apparition3d?.render !== 'apparition3d') return null;
  const m = String(content.apparition3d.material ?? '');
  return SVG_LOOKS_3D.some((l) => l.id === m) ? m : 'chrome';
}

/** Whether any visible line or stroke of the layer has a 3D look. */
export function creative3dLooksInUse(layer: CreativeLayer): boolean {
  if (layer.type === 'lines') {
    const c = layer.linesContent;
    return !!c?.elements?.some((e) => e.visible !== false && lineLook3d(e, c) !== null);
  }
  if (layer.type === 'lightpainting') {
    const c = layer.lightPaintingContent;
    return !!c?.strokes?.some((s) => s.visible !== false && strokeLook3d(s.brush, c) !== null);
  }
  return false;
}

/** An old project's "Apparition 3D" layer, as looks: every line or stroke
 *  takes the 3D look the layer showed, and the switch goes. The picture is
 *  the same. Other layers come back unchanged. */
export function migrateCreative3dLayer<T extends CreativeLayer>(layer: T): T {
  if (layer.type === 'lines' && layer.linesContent?.apparition3d?.render === 'apparition3d') {
    const c = layer.linesContent;
    const { render: _render, ...rest } = c.apparition3d!;
    return { ...layer, linesContent: { ...c, apparition3d: rest, elements: (c.elements ?? []).map((e) => ({ ...e, look3d: lineLook3d(e, c) })) } };
  }
  if (layer.type === 'svg' && layer.svgContent?.apparition3d?.render === 'apparition3d') {
    const c = layer.svgContent;
    const { render: _render, ...rest } = c.apparition3d!;
    return { ...layer, svgContent: { ...c, apparition3d: rest, look3d: svgLook3d(c) } };
  }
  if (layer.type === 'lightpainting' && layer.lightPaintingContent?.apparition3d?.render === 'apparition3d') {
    const c = layer.lightPaintingContent;
    const { render: _render, ...rest } = c.apparition3d!;
    return { ...layer, lightPaintingContent: { ...c, apparition3d: rest, strokes: (c.strokes ?? []).map((st) => ({ ...st, brush: { ...st.brush, look3d: strokeLook3d(st.brush, c) } })) } };
  }
  return layer;
}

/** sRGB 0-1 to linear. */
const lin = (c: number) => Math.pow(Math.min(1, Math.max(0, c)), 2.2);
const round4 = (x: number) => Math.round(x * 10000) / 10000;

function cssLinear(css: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const s = (css ?? '').trim();
  let m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) {
    const n = parseInt(m[1], 16);
    return [lin(((n >> 16) & 255) / 255), lin(((n >> 8) & 255) / 255), lin((n & 255) / 255)];
  }
  m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return [0, 1, 2].map((i) => lin(parseInt(m![1][i] + m![1][i], 16) / 255)) as [number, number, number];
  const r = /^rgba?\(([^)]+)\)/i.exec(s);
  if (r) {
    const p = r[1].split(',').map((x) => parseFloat(x));
    if (p.length >= 3 && p.slice(0, 3).every(Number.isFinite)) return [lin(p[0] / 255), lin(p[1] / 255), lin(p[2] / 255)];
  }
  return fallback;
}

/** The source the app renders a 3D Lines or Light Painting layer's own 2D
 *  graph into: its light (creative_light.rs). */
export function creative3dEmissionSourceId(layerId: string): string {
  return `creative-emission:${layerId}`;
}

/** Whether the layer's 3D fixtures are lit by its own 2D frame. */
export function creative3dLitByFrame(layer: CreativeLayer): boolean {
  return (layer.type === 'lines' || layer.type === 'lightpainting') && creative3dOn(layer);
}

/** A Lines layer's fixtures: each visible line's rendered points (uv) and
 *  its 2D width as a share of the surface height. Only the shapes: what
 *  lights them, and when, is the 2D frame's (animations, sequences,
 *  patterns, the Timeline, keyframes, modulation, colours). */
export function linesCreative3dProducer(content: LinesContent, settings: Creative3dSettings): Record<string, unknown> {
  const lines = (content.elements ?? [])
    .filter((e) => e.visible !== false && (e.shape?.points?.length ?? 0) >= 2)
    .slice()
    .sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0))
    .slice(0, 512)
    .map((e) => {
      const pts = lineShapeRenderPoints(e, REFERENCE_H * 16 / 9, REFERENCE_H);
      const stroke = e.stroke as { width?: number; glowSize?: number };
      const look = lineLook3d(e, content);
      // A 2D line: shown flat from its own frame, over its width and glow.
      const flat = look === null ? { hw: round4((clamp(stroke.width, 0.5, 200, 3) / 2 + clamp(stroke.glowSize, 0, 200, 12) * 1.5 + 10) / REFERENCE_H) } : {};
      return {
        look: look ?? 'flat',
        ...flat,
        // Line points are y up (the 2D layer draws y = 0 at the bottom);
        // the surface's uv runs y down.
        p: pts.flatMap((p) => [round4(p.x), round4(1 - p.y)]),
        closed: e.shape.type === 'pointClick' && !!e.shape.closed,
        w: round4(clamp(stroke.width, 0.5, 200, 3) / REFERENCE_H),
      };
    });
  return { kind: 'creative', mode: 'lines', lines, ...common(settings) };
}

/** A Light Painting layer's ribbons: per point x, y, pressure, tilt and
 *  speed (from the stroke's own timing). */
export function paintCreative3dProducer(content: LightPaintingContent, settings: Creative3dSettings): Record<string, unknown> {
  // The stroke being drawn shows flat, exactly as 2D, until it is finished.
  const live = content.livePreviewStroke && (content.livePreviewStroke.points?.length ?? 0) >= 2
    ? [{ ...content.livePreviewStroke, visible: true, live: true } as unknown as LightPaintingContent['strokes'][number] & { live?: boolean }]
    : [];
  const strokes = [...(content.strokes ?? []), ...live]
    .filter((s) => s.visible !== false && (s.points?.length ?? 0) >= 2)
    .slice(0, 512)
    .map((s) => {
      const look = (s as { live?: boolean }).live ? null : strokeLook3d(s.brush ?? {}, content);
      const pts = s.points.length > 4096 ? s.points.filter((_, i) => i % Math.ceil(s.points.length / 4096) === 0) : s.points;
      const p: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        const dt = Math.max(1, (b.timestamp ?? 0) - (a.timestamp ?? 0));
        // Surface heights per second: 2 or more is a fast flick.
        const speed = Math.min(1, Math.hypot(b.x - a.x, b.y - a.y) / dt * 1000 / 2);
        const pressure = s.brush.pressureSensitive === false ? 0.7 : clamp(pts[i].pressure, 0, 1, 0.5);
        p.push(round4(pts[i].x), round4(pts[i].y), round4(pressure), round4(clamp(pts[i].tilt, -1, 1, 0)), round4(speed));
      }
      return {
        p,
        w: round4(clamp(s.brush.size, 1, 200, 12) / REFERENCE_H),
        // Its 3D brush (a 2D one shows flat from its frame, over its width
        // and glow); its speed paces that look; its particle count scales
        // what it sheds.
        b: look ?? 'flat',
        ...(look === null ? { hw: round4((clamp(s.brush.size, 1, 200, 12) * (1 + clamp(s.brush.glow, 0, 10, 2) * 0.5) + 12) / REFERENCE_H) } : {}),
        sp: round4(clamp(s.brush.speed, 0.1, 5, 1)),
        pc: round4(clamp((s.brush.gpuParticleCount ?? 800) / 800, 0, 5, 1)),
      };
    });
  return { kind: 'creative', mode: 'paint', strokes, ...common(settings) };
}

function common(settings: Creative3dSettings) {
  return {
    glow: settings.glow, thickness: settings.thickness, wall: settings.wall, music: settings.music, fixtures: settings.fixtures, spill: settings.spill,
    haze: settings.haze, particles: settings.particles, particleAmount: settings.particleAmount,
  };
}

/** A pen's tilt as one signed amount (-1..1), for a ribbon's twist. */
export function penTilt(e: { tiltX?: number; tiltY?: number; pointerType?: string }): number {
  if (e.pointerType !== 'pen') return 0;
  const x = Number(e.tiltX) || 0;
  const y = Number(e.tiltY) || 0;
  const amount = Math.min(1, Math.hypot(x, y) / 90);
  return Math.round((x < 0 ? -amount : amount) * 1000) / 1000;
}

// ---------------------------------------------------------------- masks

export interface Creative3dMask { w: number; h: number; b64: string; rect: [number, number, number, number] }

export function canvas2d(w: number, h: number): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c.getContext('2d', { willReadFrequently: true });
  }
  return null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Crop a reference-canvas alpha to what is drawn (plus a margin) at most
 *  MASK_MAX on its long side; its rect in surface uv. */
function cropMask(alpha: Uint8ClampedArray, cw: number, ch: number, scale: number): Creative3dMask | null {
  let [x0, y0, x1, y1] = [cw, ch, -1, -1];
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (alpha[(y * cw + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const pad = 4;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(cw - 1, x1 + pad); y1 = Math.min(ch - 1, y1 + pad);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const bytes = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bytes[y * w + x] = alpha[((y + y0) * cw + x + x0) * 4 + 3];
  const sw = cw / scale;
  const sh = ch / scale;
  return { w, h, b64: bytesToBase64(bytes), rect: [round4(x0 / scale / sw), round4(y0 / scale / sh), round4(w / scale / sw), round4(h / scale / sh)] };
}

/** A canvas of the reference frame, scaled so its long side is at most MASK_MAX * 2. */
function referenceCanvas(): { ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D; w: number; h: number; scale: number } | null {
  const scale = Math.min(1, (MASK_MAX * 1.6) / (REFERENCE_H * 16 / 9));
  const w = Math.round(REFERENCE_H * 16 / 9 * scale);
  const h = Math.round(REFERENCE_H * scale);
  const ctx = canvas2d(w, h);
  return ctx ? { ctx, w, h, scale } : null;
}

/** Shrink a mask whose long side passes MASK_MAX. */
function fitMask(m: Creative3dMask | null): Creative3dMask | null {
  if (!m || Math.max(m.w, m.h) <= MASK_MAX) return m;
  const k = MASK_MAX / Math.max(m.w, m.h);
  const w = Math.max(4, Math.round(m.w * k));
  const h = Math.max(4, Math.round(m.h * k));
  const src = Uint8Array.from(atob(m.b64), (c) => c.charCodeAt(0));
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = src[Math.min(m.h - 1, Math.floor(y / k)) * m.w + Math.min(m.w - 1, Math.floor(x / k))];
  return { ...m, w, h, b64: bytesToBase64(out) };
}

/** Text masks by what they draw, not by object: a slider edit clones the
 *  text content, and a mask is a full canvas readback. Least recent go first. */
const textMasks = new Map<string, Creative3dMask | null>();
const TEXT_MASKS_MAX = 16;

/** What a text mask depends on (only the fields the drawing reads). */
export function textCreative3dMaskKey(content: TextContent): string {
  return JSON.stringify([
    content.text ?? '', content.fontFamily ?? '', content.fontSize ?? null, content.fontWeight ?? null,
    content.fontStyle ?? '', content.lineHeight ?? null, content.alignment ?? '', content.letterSpacing ?? null,
  ]);
}

/** The text drawn flat, centred as the 2D layer draws it, as alpha. */
export function textCreative3dMask(content: TextContent): Creative3dMask | null {
  const cacheKey = textCreative3dMaskKey(content);
  if (textMasks.has(cacheKey)) {
    const hit = textMasks.get(cacheKey) ?? null;
    textMasks.delete(cacheKey);
    textMasks.set(cacheKey, hit);
    return hit;
  }
  const ref = referenceCanvas();
  let mask: Creative3dMask | null = null;
  if (ref && (content.text ?? '').trim()) {
    const { ctx, w, h, scale } = ref;
    const size = clamp(content.fontSize, 4, 1000, 120) * scale;
    const famRaw = String(content.fontFamily || 'Helvetica Neue').trim();
    const famCss = famRaw.includes(',') || /^['"]/.test(famRaw) ? famRaw : `${JSON.stringify(famRaw)}, sans-serif`;
    const isDisplay = /Impact|Copperplate|Phosphate|Chalkduster|Marker Felt|Brush Script|Snell Roundhand/i.test(famRaw);
    const weightStr = isDisplay ? '' : `${clamp(content.fontWeight, 100, 900, 700)} `;
    ctx.font = `${content.fontStyle === 'italic' ? 'italic ' : ''}${weightStr}${size}px ${famCss}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    const lines = String(content.text).split('\n');
    const lh = size * clamp(content.lineHeight, 0.5, 4, 1.2);
    const align = content.alignment ?? 'center';
    const x = align === 'left' ? w * 0.08 : align === 'right' ? w * 0.92 : w / 2;
    ctx.textAlign = align === 'left' ? 'left' : align === 'right' ? 'right' : 'center';
    if ('letterSpacing' in ctx) (ctx as { letterSpacing: string }).letterSpacing = `${clamp(content.letterSpacing, -50, 200, 0) * scale}px`;
    lines.forEach((line, i) => ctx.fillText(line, x, h / 2 + (i - (lines.length - 1) / 2) * lh));
    mask = fitMask(cropMask(ctx.getImageData(0, 0, w, h).data, w, h, scale));
  }
  textMasks.set(cacheKey, mask);
  if (textMasks.size > TEXT_MASKS_MAX) textMasks.delete(textMasks.keys().next().value!);
  return mask;
}

const svgMasks = new Map<string, Creative3dMask | null | 'pending'>();

/** The SVG drawn flat (fit, pan and scale as the 2D layer), as alpha.
 *  Decoding is async: null until ready, then the next frame picks it up. */
export function svgCreative3dMask(content: SVGContent): Creative3dMask | null {
  const key = `${content.panX}|${content.panY}|${content.contentScale}|${content.svgSource}`;
  const have = svgMasks.get(key);
  if (have === 'pending') return null;
  if (have !== undefined) return have;
  svgMasks.set(key, 'pending');
  if (svgMasks.size > 16) svgMasks.delete(svgMasks.keys().next().value!);
  const ref = referenceCanvas();
  if (!ref || typeof Image === 'undefined' || typeof Blob === 'undefined') {
    svgMasks.set(key, null);
    return null;
  }
  const url = URL.createObjectURL(new Blob([content.svgSource], { type: 'image/svg+xml' }));
  const img = new Image();
  img.onload = () => {
    const { ctx, w, h, scale } = ref;
    const iw = img.naturalWidth || 512;
    const ih = img.naturalHeight || 512;
    const fit = Math.min(w / iw, h / ih) * clamp(content.contentScale, 0.05, 5, 1);
    const dw = iw * fit;
    const dh = ih * fit;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, (w - dw) / 2 + clamp(content.panX, -1, 1, 0) * w / 2, (h - dh) / 2 + clamp(content.panY, -1, 1, 0) * h / 2, dw, dh);
    svgMasks.set(key, fitMask(cropMask(ctx.getImageData(0, 0, w, h).data, w, h, scale)));
    URL.revokeObjectURL(url);
  };
  img.onerror = () => {
    svgMasks.set(key, null);
    URL.revokeObjectURL(url);
  };
  img.src = url;
  return null;
}

// ---------------------------------------------------------------- scene

/** The Apparition scene around a creative producer: a long lens on the
 *  surface (the core solves it from the output's aspect), a key light
 *  raking from the upper left so the geometry shadows the wall, a cool
 *  fill, and for a backlit piece a practical behind it, beaming through the
 *  haze between the letters. Mirrored in creative3d_stills.rs `scene`. */
export const CREATIVE3D_SURFACE = { height: SURFACE_H, centreY: SURFACE_Y, referenceH: REFERENCE_H } as const;

export function creative3dScene(producer: Record<string, unknown>, settings: Creative3dSettings, aspect = 16 / 9) {
  const width = aspect * SURFACE_H;
  const distance = aspect * SURFACE_H * 85 / 36;
  const lights: Record<string, unknown>[] = [
    { position: [-width * 0.75, SURFACE_Y + 1.9, 2.6], target: [0.1, SURFACE_Y - 0.1, 0], angle: 0.85, innerAngle: 0.4, intensity: 260, color: [1, 0.93, 0.84], softness: 0.8 },
    { position: [width * 0.8, SURFACE_Y - 0.6, 3.4], target: [0, SURFACE_Y, 0], angle: 0.8, innerAngle: 0.3, intensity: 90, color: [0.62, 0.74, 1], softness: 1.6 },
  ];
  if (settings.backlight) {
    const c = (producer.color as number[] | undefined) ?? [1, 0.42, 0.2];
    lights.push({ position: [0, SURFACE_Y + 0.15, -1.6], target: [0, SURFACE_Y - 0.2, distance], angle: 0.45, innerAngle: 0.15, intensity: 160, color: c, softness: 0.5 });
  }
  return {
    forge: {
      camera: { position: [0, SURFACE_Y, distance], target: [0, SURFACE_Y, 0], focalLength: 85, fStop: 16 - 14 * settings.focus, focusDistance: distance },
      lights,
      ambient: { sky: [0.01, 0.011, 0.013], ground: [0.004, 0.004, 0.004], strips: 0.12 },
      fog: { density: settings.haze * 0.012, heightFalloff: 0.04, anisotropy: 0.62, noise: 0.55, albedo: [0.9, 0.92, 0.96], ambient: 0, far: distance + 8 },
      smoke: { density: 0 },
      optics: { taa: true, ssr: 0.7, bloom: 0.32, streak: 0.06, dispersion: 0, vignette: 0, maxCoc: Math.round(settings.focus * 10), shutter: 0, exposure: 1 },
      producers: [producer],
    },
  };
}

/** The stage for light (Lines and Light Painting): the fixtures light it.
 *  Black lacquer behind them takes their spill and reflects them; a dim key
 *  shapes the housings; no studio strips (the lacquer would mirror them).
 *  Mirrored in creative3d_stills.rs `light_scene`. */
export function creative3dLightScene(producer: Record<string, unknown>, settings: Creative3dSettings, emissionSource: string, aspect = 16 / 9) {
  const width = aspect * SURFACE_H;
  const distance = aspect * SURFACE_H * 85 / 36;
  return {
    forge: {
      emissionSource,
      camera: { position: [0, SURFACE_Y, distance], target: [0, SURFACE_Y, 0], focalLength: 85, fStop: 16 - 14 * settings.focus, focusDistance: distance },
      lights: [{ position: [-width * 0.73, SURFACE_Y + 1.9, 2.6], target: [0.1, SURFACE_Y - 0.1, 0], angle: 0.85, innerAngle: 0.4, intensity: 170, color: [1, 0.93, 0.84], softness: 1.2 }],
      ambient: { sky: [0.002, 0.002, 0.0025], ground: [0.001, 0.001, 0.001], strips: 0 },
      fog: { density: settings.haze * 0.012, heightFalloff: 0.04, anisotropy: 0.62, noise: 0.55, albedo: [0.9, 0.92, 0.96], ambient: 0, far: distance + 8 },
      smoke: { density: 0 },
      optics: { taa: true, ssr: 0.8, bloom: 0.55, streak: 0.02, dispersion: 0, vignette: 0.15, maxCoc: Math.round(settings.focus * 10), shutter: 0, exposure: 1 },
      producers: [producer],
    },
  };
}

const sceneMemo = new WeakMap<object, { key: string; params: Record<string, unknown> }>();

/** The layer's Forge params. Text and SVG (whose masks are large) come back
 *  as the same object until they change, so the sync keys them once. */
export function creative3dForgeParams(layer: CreativeLayer & Pick<Layer, 'id'>): Record<string, unknown> {
  const settings = creative3dSettings(layer);
  if (!settings) return {};
  // Lines and Light Painting: the shapes, lit by the layer's own 2D frame.
  // The same object until the shapes or settings change, so it is keyed once.
  const lit = layer.type === 'lines' ? layer.linesContent : layer.type === 'lightpainting' ? layer.lightPaintingContent : null;
  if (lit) {
    const key = `${layer.id}|${JSON.stringify(lit.apparition3d ?? null)}`;
    const memo = sceneMemo.get(lit);
    if (memo && memo.key === key) return memo.params;
    const producer = layer.type === 'lines'
      ? linesCreative3dProducer(layer.linesContent!, settings)
      : paintCreative3dProducer(layer.lightPaintingContent!, settings);
    const params = creative3dLightScene(producer, settings, creative3dEmissionSourceId(layer.id));
    sceneMemo.set(lit, { key, params });
    return params;
  }
  const content = layer.type === 'text' ? layer.textContent : layer.svgContent;
  if (!content) return {};
  const mask = layer.type === 'text' ? textCreative3dMask(layer.textContent!) : svgCreative3dMask(layer.svgContent!);
  const svgFront = layer.type === 'svg' ? svgLook3d(layer.svgContent) : null;
  const key = `${JSON.stringify(content.apparition3d ?? null)}|${svgFront}|${mask ? mask.b64.length + ':' + mask.rect.join(',') : 'none'}`;
  const memo = sceneMemo.get(content);
  if (memo && memo.key === key) return memo.params;
  const color = layer.type === 'text' ? cssLinear(layer.textContent?.color, [1, 0.4, 0.15]) : [0.3, 0.65, 1];
  const producer = {
    kind: 'creative',
    mode: 'extrude',
    // An SVG's front is its lit look from the picker.
    material: svgFront ?? settings.material,
    bevelMaterial: settings.bevelMaterial,
    sideMaterial: settings.sideMaterial,
    depth: round4(settings.depth * SURFACE_H),
    bevel: round4(settings.depth * SURFACE_H * settings.bevel),
    color,
    ...common(settings),
    mask: mask ?? { w: 0, h: 0, b64: '', rect: [0, 0, 1, 1] },
  };
  const params = creative3dScene(producer, settings);
  sceneMemo.set(content, { key, params });
  return params;
}
