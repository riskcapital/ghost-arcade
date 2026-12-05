/**
 * Icon looks. Any icon, from any set, drawn as lines, flat filled, duotone
 * or 3D. The look is worked out here once, as a list of parts with theme
 * paints ("accent", "accent2", a darker accent for the sides of a 3D icon),
 * so the slide page, the picker and the PowerPoint pictures draw the same
 * thing and every icon follows the deck's brand colors.
 *
 * Parts carry only the shapes' own numbers (checked by cleanIconNodes) and
 * paints; the page sets them as attributes, never as markup.
 */
import { boxOf, closedPiece, pathPoints, shapeToPath, subpaths, writePath, type Box } from './deckIconPath';

export type DeckIconLook = 'line' | 'filled' | 'duotone' | '3d';
export const ICON_LOOKS: readonly DeckIconLook[] = ['line', 'filled', 'duotone', '3d'];

type Node = [string, Record<string, string>];

/**
 * A paint: a theme color ('accent', 'accent2', 'ink', 'muted'), a '#rrggbb',
 * or 'surface' (what the icon sits on: its badge, or the slide). A '~k'
 * suffix shades it: toward black for k < 0, toward white for k > 0.
 */
export type IconPaint = string;

export interface IconPart {
  tag: string;
  /** The shape's own numbers. */
  a: Record<string, string>;
  fill?: IconPaint;
  stroke?: IconPaint;
  /** Line thickness on the 24 grid, as a multiple of the icon's thickness. */
  width?: number;
  opacity?: number;
  /** Moved by this much on the grid (3D depth, duotone offset). */
  dx?: number;
  dy?: number;
  fillRule?: 'evenodd';
}

export interface IconArt {
  /** The SVG viewBox. */
  box: string;
  parts: IconPart[];
}

export interface IconArtOptions {
  color: IconPaint;
  /** Duotone's second tone. */
  color2?: IconPaint;
}

interface Piece {
  tag: string;
  a: Record<string, string>;
  fillDrawn: boolean;
  closed: boolean;
  box: Box | null;
  /** How many closed line shapes it sits inside. */
  depth: number;
  fillRule?: 'evenodd';
}

const GEOMETRY = (a: Record<string, string>) => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(a)) if (k !== 'paint' && k !== 'fill-rule') out[k] = v;
  return out;
};

/** The icon cut into pieces that can each be filled or not. */
function pieces(nodes: Node[], split: boolean): Piece[] {
  const out: Piece[] = [];
  for (const [tag, a] of nodes) {
    const fillDrawn = a.paint === 'fill';
    const geo = GEOMETRY(a);
    const fillRule = a['fill-rule'] === 'evenodd' ? ('evenodd' as const) : undefined;
    const cmds = shapeToPath(tag, geo);
    if (tag === 'path' && split && !fillDrawn && cmds) {
      for (const sp of subpaths(cmds)) {
        out.push({ tag: 'path', a: { d: writePath(sp, 3) }, fillDrawn, closed: closedPiece(sp), box: boxOf(pathPoints(sp)), depth: 0 });
      }
      continue;
    }
    const closed = fillDrawn || tag === 'circle' || tag === 'ellipse' || tag === 'rect' || tag === 'polygon' || (!!cmds && closedPiece(cmds));
    out.push({ tag, a: geo, fillDrawn, closed, box: cmds ? boxOf(pathPoints(cmds)) : null, depth: 0, fillRule });
  }
  // Which closed shapes each piece sits inside, by their bounds.
  const area = (b: Box) => (b.x1 - b.x0) * (b.y1 - b.y0);
  const holders = out.filter((p) => p.closed && !p.fillDrawn && p.box && area(p.box) > 0.5);
  for (const p of out) {
    if (!p.box || p.fillDrawn) continue;
    const b = p.box;
    p.depth = holders.filter((h) => h !== p && h.box && area(h.box) > area(b) * 1.15 &&
      h.box.x0 <= b.x0 + 0.05 && h.box.y0 <= b.y0 + 0.05 && h.box.x1 >= b.x1 - 0.05 && h.box.y1 >= b.y1 - 0.05).length;
  }
  // Outer shapes first, so what sits inside one is drawn over it.
  return out.map((p, i) => ({ p, i })).sort((a, b) => a.p.depth - b.p.depth || a.i - b.i).map((x) => x.p);
}

/** Light inside a filled shape is cut out in the color it sits on. */
function filledParts(list: Piece[], face: IconPaint, edge: IconPaint, dx = 0, dy = 0): IconPart[] {
  return list.map((p) => {
    const move = dx || dy ? { dx, dy } : {};
    if (p.fillDrawn) return { tag: p.tag, a: p.a, fill: face, ...(p.fillRule ? { fillRule: p.fillRule } : {}), ...move };
    const even = p.depth % 2 === 0;
    if (p.closed) return { tag: p.tag, a: p.a, fill: even ? face : 'surface', stroke: edge, width: 1, ...move };
    return { tag: p.tag, a: p.a, stroke: even ? edge : 'surface', width: 1, ...move };
  });
}

/** 3D: this many layers behind the face, this far apart on the grid. */
const DEPTH_LAYERS = 6;
const DEPTH_STEP = 0.24;

/** The icon in a look, as parts to draw. */
export function iconArt(nodes: Node[], look: DeckIconLook | undefined, options: IconArtOptions): IconArt {
  const c = options.color;
  const c2 = options.color2 || 'accent2';
  if (!look || look === 'line') {
    return {
      box: '0 0 24 24',
      parts: nodes.map(([tag, a]) => {
        const fillRule = a['fill-rule'] === 'evenodd' ? { fillRule: 'evenodd' as const } : {};
        return a.paint === 'fill' ? { tag, a: GEOMETRY(a), fill: c, ...fillRule } : { tag, a: GEOMETRY(a), stroke: c, width: 1 };
      }),
    };
  }
  const list = pieces(nodes, true);
  if (look === 'filled') return { box: '0 0 24 24', parts: filledParts(list, c, c) };
  if (look === 'duotone') {
    const tone: IconPart[] = [];
    const lines: IconPart[] = [];
    for (const p of list) {
      if (p.fillDrawn) {
        // A solid drawing: its second tone sits behind it, a little down and across.
        tone.push({ tag: p.tag, a: p.a, fill: c2, opacity: 0.55, dx: 1.1, dy: 1.1, ...(p.fillRule ? { fillRule: p.fillRule } : {}) });
        lines.push({ tag: p.tag, a: p.a, fill: c, ...(p.fillRule ? { fillRule: p.fillRule } : {}) });
        continue;
      }
      if (p.closed && p.depth % 2 === 0) tone.push({ tag: p.tag, a: p.a, fill: c2, opacity: 0.4 });
      lines.push({ tag: p.tag, a: p.a, stroke: c, width: 1 });
    }
    return { box: list.some((p) => p.fillDrawn) ? '0 0 25.2 25.2' : '0 0 24 24', parts: [...tone, ...lines] };
  }
  // 3D: the icon pushed back in layers of a darker shade of its color, the
  // face on top with a lighter edge, like a pressed metal badge.
  const side = `${c}~-0.5`;
  const parts: IconPart[] = [];
  for (let i = DEPTH_LAYERS; i >= 1; i--) {
    const d = i * DEPTH_STEP;
    const shade = `${c}~${(-0.38 - (0.3 * i) / DEPTH_LAYERS).toFixed(2)}`;
    for (const p of list) {
      if (p.fillDrawn) parts.push({ tag: p.tag, a: p.a, fill: shade, stroke: shade, width: 0.35, dx: d, dy: d, ...(p.fillRule ? { fillRule: p.fillRule } : {}) });
      else if (p.closed && p.depth % 2 === 0) parts.push({ tag: p.tag, a: p.a, fill: shade, stroke: shade, width: 1, dx: d, dy: d });
      else parts.push({ tag: p.tag, a: p.a, stroke: p.depth % 2 === 0 ? shade : side, width: 1, dx: d, dy: d });
    }
  }
  parts.push(...filledParts(list, c, `${c}~0.28`));
  const far = DEPTH_LAYERS * DEPTH_STEP;
  return { box: `-0.6 -0.6 ${(25.2 + far).toFixed(2)} ${(25.2 + far).toFixed(2)}`, parts };
}

export interface IconColors {
  accent: string;
  accent2: string;
  ink: string;
  muted: string;
  /** What the icon sits on. */
  surface: string;
}

function hexRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace('#', '').slice(0, 6) || '0', 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (rgb: number[]) => '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

/** A paint as a '#rrggbb' color (or 'none'). The page has the same rule. */
export function resolveIconPaint(paint: IconPaint | undefined, colors: IconColors): string {
  if (!paint || paint === 'none') return 'none';
  const [name, shade] = paint.split('~');
  const base = name === 'accent' ? colors.accent : name === 'accent2' ? colors.accent2 : name === 'ink' ? colors.ink
    : name === 'muted' ? colors.muted : name === 'surface' ? colors.surface : name;
  if (!/^#[0-9a-f]{6}$/i.test(base)) return 'none';
  const k = Number(shade);
  if (!shade || !Number.isFinite(k) || !k) return base.toLowerCase();
  const to = k < 0 ? 0 : 255;
  return toHex(hexRgb(base).map((v) => v + (to - v) * Math.min(1, Math.abs(k))));
}

/** A part's SVG attributes, with its paints as colors. */
export function iconPartAttrs(p: IconPart, colors: IconColors, strokeWidth: number): Record<string, string> {
  const out: Record<string, string> = { ...p.a };
  out.fill = resolveIconPaint(p.fill, colors);
  out.stroke = resolveIconPaint(p.stroke, colors);
  if (p.stroke) out['stroke-width'] = String(+(strokeWidth * (p.width ?? 1)).toFixed(3));
  if (p.opacity !== undefined && p.opacity < 1) out.opacity = String(p.opacity);
  if (p.dx || p.dy) out.transform = `translate(${p.dx ?? 0} ${p.dy ?? 0})`;
  if (p.fillRule) out['fill-rule'] = p.fillRule;
  return out;
}

/** The icon in a look as a whole SVG file (for exports and pictures). */
export function iconArtSvg(art: IconArt, colors: IconColors, strokeWidth = 2, size = 240): string {
  const esc = (v: string) => v.replace(/[^#\w\s.,+\-()~]/g, '');
  const shapes = art.parts.map((p) => {
    const attrs = iconPartAttrs(p, colors, strokeWidth);
    return `<${p.tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${esc(v)}"`).join(' ')}/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${esc(art.box)}" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`;
}
