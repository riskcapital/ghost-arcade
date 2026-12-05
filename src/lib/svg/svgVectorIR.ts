/**
 * An SVG file read into plain vector shapes, the way a browser reads it.
 *
 * One reader for every place that needs the artwork as geometry (the browser
 * preview's 3D renderer, outline copying, hit tests), so a logo has the same
 * shape everywhere:
 *  - a real document tree, not tag regexes: comments, CDATA, doctype and
 *    processing instructions are skipped, entities decoded;
 *  - nested `<g transform>`, `<use>` (with x/y, and `<symbol>` viewBoxes),
 *    nested `<svg>` viewports; `<defs>`, `<symbol>`, masks, clip paths,
 *    gradients and other non-drawing elements draw nothing by themselves;
 *  - the CSS cascade: `<style>` rules with element, `.class`, `#id`, `*`,
 *    compound and descendant / child selectors, comma lists, `!important`,
 *    inline `style`, presentation attributes and inheritance;
 *  - every path command through svgPath.ts (arcs, S/T, compact flags) and
 *    CSS lengths, including percentages of the viewport;
 *  - compound paths kept as outer rings with their holes (an "O" stays an
 *    O, with no bridge line across it), by fill-rule.
 *
 * Points are in the root viewBox's user units.
 */
import { ellipseContourOf, parsePathData, rectContour, svgLength, type PathContour, type Pt } from './svgPath';

/* ── Document tree ─────────────────────────────────────────────────────── */

export type SvgNode = {
  name: string;
  attrs: Record<string, string>;
  children: SvgNode[];
  parent: SvgNode | null;
  /** Text content (for <style>). */
  text: string;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Local name: `svg:path` is `path`. Attribute names keep their prefix (`xlink:href`). */
function localName(name: string): string {
  const colon = name.indexOf(':');
  return (colon >= 0 ? name.slice(colon + 1) : name).toLowerCase();
}

/**
 * A forgiving XML reader: well-formed files read exactly, broken ones read
 * as far as they make sense (an unclosed tag closes at the end, a stray end
 * tag closes back to its match or is ignored).
 */
export function parseSvgTree(source: string): SvgNode {
  const root: SvgNode = { name: '#document', attrs: {}, children: [], parent: null, text: '' };
  let current = root;
  const s = source ?? '';
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { current.text += decodeEntities(s.slice(i)); break; }
    if (lt > i) current.text += decodeEntities(s.slice(i, lt));
    if (s.startsWith('<!--', lt)) {
      const end = s.indexOf('-->', lt + 4);
      i = end < 0 ? s.length : end + 3;
      continue;
    }
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt + 9);
      current.text += s.slice(lt + 9, end < 0 ? s.length : end);
      i = end < 0 ? s.length : end + 3;
      continue;
    }
    if (s.startsWith('<?', lt)) {
      const end = s.indexOf('?>', lt + 2);
      i = end < 0 ? s.length : end + 2;
      continue;
    }
    if (s.startsWith('<!', lt)) {
      // DOCTYPE, possibly with an internal subset in [...].
      let j = lt + 2;
      let depth = 0;
      while (j < s.length) {
        const c = s[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
        j++;
      }
      i = j + 1;
      continue;
    }
    if (s[lt + 1] === '/') {
      const end = s.indexOf('>', lt);
      const name = localName(s.slice(lt + 2, end < 0 ? s.length : end).trim());
      // Close back to the matching open element, if there is one.
      let node: SvgNode | null = current;
      while (node && node !== root && node.name !== name) node = node.parent;
      if (node && node !== root) current = node.parent ?? root;
      i = end < 0 ? s.length : end + 1;
      continue;
    }
    // Start tag: read the name, then attributes, honouring quotes (a '>'
    // inside an attribute value does not end the tag).
    let j = lt + 1;
    while (j < s.length && !/[\s/>]/.test(s[j])) j++;
    const rawName = s.slice(lt + 1, j);
    if (!rawName) { current.text += '<'; i = lt + 1; continue; }
    const attrs: Record<string, string> = {};
    let selfClosing = false;
    while (j < s.length) {
      while (j < s.length && /\s/.test(s[j])) j++;
      if (s[j] === '>') { j++; break; }
      if (s[j] === '/' ) { selfClosing = true; j++; continue; }
      let k = j;
      while (k < s.length && !/[\s=/>]/.test(s[k])) k++;
      const attrName = s.slice(j, k);
      j = k;
      while (j < s.length && /\s/.test(s[j])) j++;
      let value = '';
      if (s[j] === '=') {
        j++;
        while (j < s.length && /\s/.test(s[j])) j++;
        const q = s[j];
        if (q === '"' || q === "'") {
          const close = s.indexOf(q, j + 1);
          value = s.slice(j + 1, close < 0 ? s.length : close);
          j = close < 0 ? s.length : close + 1;
        } else {
          let e = j;
          while (e < s.length && !/[\s>]/.test(s[e])) e++;
          value = s.slice(j, e);
          j = e;
        }
      }
      if (attrName) attrs[attrName.toLowerCase()] = decodeEntities(value);
      else j++;
    }
    const node: SvgNode = { name: localName(rawName), attrs, children: [], parent: current, text: '' };
    current.children.push(node);
    if (!selfClosing) current = node;
    i = j;
  }
  return root;
}

/* ── CSS ───────────────────────────────────────────────────────────────── */

type SimpleSelector = { tag: string | null; id: string | null; classes: string[] };
type Selector = { parts: SimpleSelector[]; combinators: Array<' ' | '>'>; specificity: number };
type CssRule = { selector: Selector; declarations: Record<string, { value: string; important: boolean }>; order: number };

function parseSimple(text: string): SimpleSelector | null {
  const out: SimpleSelector = { tag: null, id: null, classes: [] };
  const re = /([#.]?)(-?[_a-zA-Z -￿][\w -￿-]*|\*)/g;
  let consumed = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index !== consumed) return null; // something we do not read (attribute selector, pseudo-class)
    consumed = m.index + m[0].length;
    if (m[1] === '#') out.id = m[2];
    else if (m[1] === '.') out.classes.push(m[2]);
    else if (m[2] !== '*') out.tag = localName(m[2]);
  }
  return consumed === text.length && text.length > 0 ? out : null;
}

function parseSelector(text: string): Selector | null {
  const tokens = text.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/).filter(Boolean);
  const parts: SimpleSelector[] = [];
  const combinators: Array<' ' | '>'> = [];
  let pending: ' ' | '>' = ' ';
  for (const token of tokens) {
    if (token === '>') { pending = '>'; continue; }
    const simple = parseSimple(token);
    if (!simple) return null;
    if (parts.length) combinators.push(pending);
    parts.push(simple);
    pending = ' ';
  }
  if (!parts.length) return null;
  let specificity = 0;
  for (const p of parts) specificity += (p.id ? 10000 : 0) + p.classes.length * 100 + (p.tag ? 1 : 0);
  return { parts, combinators, specificity };
}

function parseDeclarations(body: string): Record<string, { value: string; important: boolean }> {
  const out: Record<string, { value: string; important: boolean }> = {};
  for (const part of body.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    let value = part.slice(colon + 1).trim();
    const important = /!\s*important\s*$/i.test(value);
    if (important) value = value.replace(/!\s*important\s*$/i, '').trim();
    if (name) out[name] = { value, important };
  }
  return out;
}

/** Rules from every `<style>` block, in document order. At-rules are skipped. */
export function parseStyleSheets(root: SvgNode): CssRule[] {
  const rules: CssRule[] = [];
  const visit = (node: SvgNode) => {
    if (node.name === 'style') {
      const css = node.text.replace(/\/\*[\s\S]*?\*\//g, '');
      let i = 0;
      while (i < css.length) {
        const open = css.indexOf('{', i);
        if (open < 0) break;
        const prelude = css.slice(i, open).trim();
        // Find the matching close brace (at-rule blocks nest).
        let depth = 1;
        let j = open + 1;
        while (j < css.length && depth > 0) {
          if (css[j] === '{') depth++;
          else if (css[j] === '}') depth--;
          j++;
        }
        const body = css.slice(open + 1, j - 1);
        i = j;
        // `@import url(x);` style statements run up to a ';' before the block.
        const statementEnd = prelude.lastIndexOf(';');
        const selectorText = statementEnd >= 0 ? prelude.slice(statementEnd + 1).trim() : prelude;
        if (!selectorText || selectorText.startsWith('@')) continue;
        const declarations = parseDeclarations(body);
        for (const one of selectorText.split(',')) {
          const selector = parseSelector(one);
          if (selector) rules.push({ selector, declarations, order: rules.length });
        }
      }
    }
    node.children.forEach(visit);
  };
  visit(root);
  return rules;
}

function matchesSimple(node: SvgNode, simple: SimpleSelector): boolean {
  if (simple.tag && node.name !== simple.tag) return false;
  if (simple.id && node.attrs.id !== simple.id) return false;
  if (simple.classes.length) {
    const own = (node.attrs.class ?? '').split(/\s+/);
    if (!simple.classes.every((c) => own.includes(c))) return false;
  }
  return true;
}

export function selectorMatches(node: SvgNode, selector: Selector): boolean {
  const { parts, combinators } = selector;
  const match = (n: SvgNode | null, index: number): boolean => {
    if (!n || n.name === '#document') return false;
    if (!matchesSimple(n, parts[index])) return false;
    if (index === 0) return true;
    const combinator = combinators[index - 1];
    if (combinator === '>') return match(n.parent, index - 1);
    for (let a = n.parent; a && a.name !== '#document'; a = a.parent) if (match(a, index - 1)) return true;
    return false;
  };
  return match(node, parts.length - 1);
}

/* ── Styles ────────────────────────────────────────────────────────────── */

const STYLE_PROPS = [
  'fill', 'stroke', 'stroke-width', 'fill-rule', 'display', 'visibility',
  'opacity', 'fill-opacity', 'stroke-opacity',
] as const;
type StyleProp = typeof STYLE_PROPS[number];
const INHERITED: ReadonlySet<StyleProp> = new Set(['fill', 'stroke', 'stroke-width', 'fill-rule', 'visibility', 'fill-opacity', 'stroke-opacity']);
const INITIAL: Record<StyleProp, string> = {
  fill: 'black', stroke: 'none', 'stroke-width': '1', 'fill-rule': 'nonzero', display: 'inline',
  visibility: 'visible', opacity: '1', 'fill-opacity': '1', 'stroke-opacity': '1',
};

type ComputedStyle = Record<StyleProp, string>;

/** An element's own declared values: inline style, then stylesheet, then attributes. */
function declaredStyle(node: SvgNode, rules: CssRule[]): Partial<Record<StyleProp, string>> {
  const out: Partial<Record<StyleProp, string>> = {};
  for (const prop of STYLE_PROPS) {
    if (node.attrs[prop] !== undefined && node.attrs[prop].trim() !== '' && node.attrs[prop].trim() !== 'inherit') out[prop] = node.attrs[prop].trim();
  }
  const best: Record<string, { rank: number; value: string }> = {};
  for (const rule of rules) {
    if (!selectorMatches(node, rule.selector)) continue;
    for (const [name, decl] of Object.entries(rule.declarations)) {
      if (!(STYLE_PROPS as readonly string[]).includes(name)) continue;
      // Tiers: sheet < inline < sheet !important < inline !important.
      const rank = (decl.important ? 2e12 : 0) + rule.selector.specificity * 1e4 + rule.order;
      if (!best[name] || best[name].rank <= rank) best[name] = { rank, value: decl.value };
    }
  }
  const inline = parseDeclarations(node.attrs.style ?? '');
  for (const [name, decl] of Object.entries(inline)) {
    if (!(STYLE_PROPS as readonly string[]).includes(name)) continue;
    const rank = decl.important ? 3e12 : 1e12;
    if (!best[name] || best[name].rank <= rank) best[name] = { rank, value: decl.value };
  }
  for (const [name, { value }] of Object.entries(best)) {
    if (value && value !== 'inherit') out[name as StyleProp] = value;
  }
  return out;
}

function computeStyle(node: SvgNode, rules: CssRule[], parent: ComputedStyle | null): ComputedStyle {
  const declared = declaredStyle(node, rules);
  const out = {} as ComputedStyle;
  for (const prop of STYLE_PROPS) {
    out[prop] = declared[prop] ?? (INHERITED.has(prop) && parent ? parent[prop] : INITIAL[prop]);
  }
  return out;
}

/* ── Transforms ────────────────────────────────────────────────────────── */

export type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

const numbersIn = (value: string) => (value.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? []).map(Number);

export function parseTransformList(value: string | undefined): Matrix {
  let result = IDENTITY;
  if (!value) return result;
  for (const m of value.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi)) {
    const v = numbersIn(m[2]);
    const name = m[1].toLowerCase();
    let next: Matrix = IDENTITY;
    if (name === 'matrix' && v.length >= 6) next = [v[0], v[1], v[2], v[3], v[4], v[5]];
    else if (name === 'translate') next = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
    else if (name === 'scale') next = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
    else if (name === 'rotate') {
      const a = ((v[0] ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      next = [c, s, -s, c, 0, 0];
      if (v.length >= 3) next = multiply(multiply([1, 0, 0, 1, v[1], v[2]], next), [1, 0, 0, 1, -v[1], -v[2]]);
    } else if (name === 'skewx') next = [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    else if (name === 'skewy') next = [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    result = multiply(result, next);
  }
  return result;
}

const apply = (m: Matrix, p: Pt): Pt => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
/** Average scale of a matrix, for flattening tolerance. */
const matrixScale = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;

/* ── Geometry helpers ──────────────────────────────────────────────────── */

export function signedArea(points: Pt[]): number {
  let a = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) a += (points[j].x * points[i].y) - (points[i].x * points[j].y);
  return a / 2;
}

export function pointInRing(p: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Is `inner` inside `outer`? Majority vote of a few of its points, so a ring touching its parent at one vertex still counts. */
function ringInside(inner: Pt[], outer: Pt[]): boolean {
  const n = inner.length;
  const samples = Math.min(n, 5);
  let votes = 0;
  for (let k = 0; k < samples; k++) if (pointInRing(inner[Math.floor((k * n) / samples)], outer)) votes++;
  return votes * 2 > samples;
}

export type VectorShape = {
  /** The filled outline. */
  outer: Pt[];
  /** Rings cut out of it. */
  holes: Pt[][];
};

/**
 * Closed rings of one element, grouped into outer outlines with their
 * holes. Even-odd: a ring nested at an odd depth is a hole. Non-zero: a ring
 * is a hole when it winds against the filled ring it sits in; a ring that
 * winds the same way stays filled (it adds nothing, but drawing it is
 * harmless), and an island inside a hole is filled again.
 */
export function groupRings(rings: Pt[][], fillRule: 'nonzero' | 'evenodd'): VectorShape[] {
  const items = rings
    .filter((r) => r.length >= 3)
    .map((points) => ({ points, area: signedArea(points), parent: -1, filled: true }))
    .filter((r) => Math.abs(r.area) > 1e-9)
    .sort((a, b) => Math.abs(b.area) - Math.abs(a.area));
  for (let i = 0; i < items.length; i++) {
    // Smallest ring that contains this one (items before i are larger).
    for (let j = i - 1; j >= 0; j--) {
      if (ringInside(items[i].points, items[j].points)) { items[i].parent = j; break; }
    }
    const parent = items[i].parent >= 0 ? items[items[i].parent] : null;
    if (!parent) items[i].filled = true;
    else if (fillRule === 'evenodd') items[i].filled = !parent.filled;
    else items[i].filled = parent.filled ? Math.sign(items[i].area) === Math.sign(parent.area) : true;
  }
  const shapes: VectorShape[] = [];
  const shapeOf = new Map<number, VectorShape>();
  items.forEach((item, index) => {
    if (item.filled) {
      const shape = { outer: item.points, holes: [] as Pt[][] };
      shapeOf.set(index, shape);
      shapes.push(shape);
    } else if (item.parent >= 0) {
      shapeOf.get(item.parent)?.holes.push(item.points);
    }
  });
  return shapes;
}

/* ── The reader ────────────────────────────────────────────────────────── */

export type VectorItem = {
  /** Document order. */
  index: number;
  /** Element name (path, rect, …). */
  element: string;
  /** Filled regions with their holes. Empty when the element is not filled. */
  shapes: VectorShape[];
  /** Outlines to stroke: open subpaths, and closed rings of stroke-only elements. */
  strokes: Array<{ points: Pt[]; closed: boolean }>;
  /** Authored paint, as written (`#ff0000`, `url(#g)`), or null for none. */
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  /** Element opacity times its ancestors'. */
  opacity: number;
};

export type VectorDocument = {
  /** The root viewBox (or width/height box) the points are in. */
  viewBox: { x: number; y: number; width: number; height: number };
  items: VectorItem[];
};

const NON_DRAWING = new Set([
  'defs', 'symbol', 'clippath', 'mask', 'pattern', 'marker', 'lineargradient', 'radialgradient',
  'filter', 'style', 'title', 'desc', 'metadata', 'script', 'foreignobject', 'text', 'image',
]);

function viewBoxOf(node: SvgNode): { x: number; y: number; width: number; height: number } | null {
  const v = numbersIn(node.attrs.viewbox ?? '');
  return v.length >= 4 && v[2] > 0 && v[3] > 0 ? { x: v[0], y: v[1], width: v[2], height: v[3] } : null;
}

/** The matrix that fits `box` into a w×h viewport, per preserveAspectRatio (default xMidYMid meet). */
function viewBoxMatrix(box: { x: number; y: number; width: number; height: number }, w: number, h: number, par = ''): Matrix {
  let sx = w / box.width, sy = h / box.height;
  const [align = 'xmidymid', mode = 'meet'] = par.trim().toLowerCase().split(/\s+/);
  if (align !== 'none') {
    const s = mode === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
    sx = sy = s;
  }
  const ax = align.includes('xmax') ? 1 : align.includes('xmin') ? 0 : 0.5;
  const ay = align.includes('ymax') ? 1 : align.includes('ymin') ? 0 : 0.5;
  const tx = align === 'none' ? 0 : (w - box.width * sx) * ax;
  const ty = align === 'none' ? 0 : (h - box.height * sy) * ay;
  return [sx, 0, 0, sy, tx - box.x * sx, ty - box.y * sy];
}

export type ReadOptions = {
  /** Flattening tolerance in root user units. Default: 1/2000 of the viewBox diagonal. */
  tolerance?: number;
};

/**
 * Read an SVG file into vector items. Never throws: unreadable input gives
 * an empty document.
 */
export function readSvgVectors(source: string, options: ReadOptions = {}): VectorDocument {
  const root = parseSvgTree(source ?? '');
  const svg = findFirst(root, 'svg');
  const empty: VectorDocument = { viewBox: { x: 0, y: 0, width: 100, height: 100 }, items: [] };
  if (!svg) return empty;
  const ownBox = viewBoxOf(svg);
  const width = svgLength(svg.attrs.width, 0, ownBox?.width ?? 100);
  const height = svgLength(svg.attrs.height, 0, ownBox?.height ?? 100);
  const viewBox = ownBox ?? { x: 0, y: 0, width: width > 0 ? width : 100, height: height > 0 ? height : 100 };
  const diag = Math.hypot(viewBox.width, viewBox.height);
  const tolerance = options.tolerance ?? Math.max(diag / 2000, 1e-3);
  const rules = parseStyleSheets(root);
  const ids = new Map<string, SvgNode>();
  const index = (n: SvgNode) => { if (n.attrs.id && !ids.has(n.attrs.id)) ids.set(n.attrs.id, n); n.children.forEach(index); };
  index(root);

  const items: VectorItem[] = [];
  const percentW = viewBox.width, percentH = viewBox.height, percentD = diag / Math.SQRT2;
  const lenX = (v: string | undefined, f = 0) => svgLength(v, f, percentW);
  const lenY = (v: string | undefined, f = 0) => svgLength(v, f, percentH);
  const lenD = (v: string | undefined, f = 0) => svgLength(v, f, percentD);

  const emit = (node: SvgNode, style: ComputedStyle, matrix: Matrix, opacity: number) => {
    const tol = tolerance / matrixScale(matrix);
    let contours: PathContour[] = [];
    const a = node.attrs;
    switch (node.name) {
      case 'path': contours = parsePathData(a.d ?? '', tol); break;
      case 'rect': {
        const c = rectContour(lenX(a.x), lenY(a.y), lenX(a.width), lenY(a.height), lenX(a.rx, NaN), lenY(a.ry, NaN), tol);
        if (c) contours = [c];
        break;
      }
      case 'circle': {
        const r = lenD(a.r);
        const c = ellipseContourOf(lenX(a.cx), lenY(a.cy), r, r, tol);
        if (c) contours = [c];
        break;
      }
      case 'ellipse': {
        const rx = lenX(a.rx, NaN), ry = lenY(a.ry, NaN);
        // "auto": one radius stands in for the other.
        const c = ellipseContourOf(lenX(a.cx), lenY(a.cy), Number.isFinite(rx) ? rx : ry, Number.isFinite(ry) ? ry : rx, tol);
        if (c) contours = [c];
        break;
      }
      case 'line':
        contours = [{ closed: false, points: [{ x: lenX(a.x1), y: lenY(a.y1) }, { x: lenX(a.x2), y: lenY(a.y2) }] }];
        break;
      case 'polyline':
      case 'polygon': {
        const v = numbersIn(a.points ?? '');
        const points: Pt[] = [];
        for (let k = 0; k + 1 < v.length; k += 2) points.push({ x: v[k], y: v[k + 1] });
        if (points.length >= 2) contours = [{ closed: node.name === 'polygon', points }];
        break;
      }
      default: return;
    }
    if (!contours.length) return;
    const fill = paintOf(style.fill);
    const stroke = paintOf(style.stroke);
    const strokeWidth = Math.max(0, lenD(style['stroke-width'], 1)) * matrixScale(matrix);
    if (!fill && !(stroke && strokeWidth > 0)) return;
    const mapped = contours.map((c) => ({ closed: c.closed, points: c.points.map((p) => apply(matrix, p)) }));
    const itemOpacity = clamp01(opacity);
    // The spec fills an open subpath as if it were closed.
    const fillable = fill ? mapped.filter((c) => c.points.length >= 3).map((c) => c.points) : [];
    const rule = style['fill-rule'].toLowerCase() === 'evenodd' ? 'evenodd' : 'nonzero';
    const shapes = node.name === 'line' ? [] : groupRings(fillable, rule);
    const strokes = stroke && strokeWidth > 0 ? mapped : [];
    if (!shapes.length && !strokes.length) return;
    items.push({
      index: items.length,
      element: node.name,
      shapes,
      strokes,
      fill: shapes.length ? fill : null,
      stroke,
      strokeWidth: stroke ? strokeWidth : 0,
      opacity: itemOpacity,
    });
  };

  const walk = (node: SvgNode, parentStyle: ComputedStyle | null, matrix: Matrix, opacity: number, depth: number, viaUse: Set<SvgNode>) => {
    if (depth > 64) return;
    const style = computeStyle(node, rules, parentStyle);
    if (style.display.toLowerCase() === 'none') return;
    const ownOpacity = clamp01(Number.parseFloat(style.opacity));
    const op = opacity * (Number.isFinite(ownOpacity) ? ownOpacity : 1);
    let m = multiply(matrix, parseTransformList(node.attrs.transform));
    if (node.name === 'use') {
      const href = (node.attrs.href ?? node.attrs['xlink:href'] ?? '').trim();
      const target = href.startsWith('#') ? ids.get(href.slice(1)) : undefined;
      if (!target || viaUse.has(target)) return;
      m = multiply(m, [1, 0, 0, 1, lenX(node.attrs.x), lenY(node.attrs.y)]);
      const nextVia = new Set(viaUse).add(target);
      if (target.name === 'symbol' || target.name === 'svg') {
        const box = viewBoxOf(target);
        const w = lenX(node.attrs.width ?? target.attrs.width, NaN);
        const h = lenY(node.attrs.height ?? target.attrs.height, NaN);
        const inner = box && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0
          ? multiply(m, viewBoxMatrix(box, w, h, target.attrs.preserveaspectratio))
          : box ? multiply(m, [1, 0, 0, 1, -box.x, -box.y]) : m;
        const symbolStyle = computeStyle(target, rules, style);
        if (symbolStyle.display.toLowerCase() === 'none' && target.name !== 'symbol') return;
        for (const child of target.children) walk(child, symbolStyle, inner, op, depth + 1, nextVia);
      } else {
        walk(target, style, m, op, depth + 1, nextVia);
      }
      return;
    }
    if (NON_DRAWING.has(node.name)) return;
    if (node.name === 'svg' && node !== svg) {
      // A nested viewport: x/y offset, then its own viewBox.
      m = multiply(m, [1, 0, 0, 1, lenX(node.attrs.x), lenY(node.attrs.y)]);
      const box = viewBoxOf(node);
      const w = lenX(node.attrs.width, NaN), h = lenY(node.attrs.height, NaN);
      if (box && w > 0 && h > 0) m = multiply(m, viewBoxMatrix(box, w, h, node.attrs.preserveaspectratio));
    }
    if (node.name === 'switch') {
      // A switch draws its first child that applies; with no feature tests
      // to evaluate, that is the first drawable one.
      const first = node.children.find((c) => !NON_DRAWING.has(c.name));
      if (first) walk(first, style, m, op, depth + 1, viaUse);
      return;
    }
    if (style.visibility.toLowerCase() !== 'hidden' && style.visibility.toLowerCase() !== 'collapse') {
      emit(node, style, m, op);
    }
    for (const child of node.children) walk(child, style, m, op, depth + 1, viaUse);
  };

  walk(svg, null, IDENTITY, 1, 0, new Set());
  return { viewBox, items };
}

function findFirst(node: SvgNode, name: string): SvgNode | null {
  if (node.name === name) return node;
  for (const child of node.children) {
    const hit = findFirst(child, name);
    if (hit) return hit;
  }
  return null;
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1);

function paintOf(value: string): string | null {
  const v = (value ?? '').trim();
  if (!v || v.toLowerCase() === 'none' || v.toLowerCase() === 'transparent') return null;
  return v;
}

/* ── Framing ───────────────────────────────────────────────────────────── */

export type Box = { minX: number; minY: number; maxX: number; maxY: number };

export function boundsOf(rings: Iterable<Pt[]>): Box | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of rings) for (const p of ring) {
    if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y;
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/** Every outline of a document (shape outers, holes, strokes). */
export function* allRings(doc: VectorDocument): Generator<Pt[]> {
  for (const item of doc.items) {
    for (const s of item.shapes) { yield s.outer; yield* s.holes; }
    for (const s of item.strokes) yield s.points;
  }
}

/**
 * Drop background / artboard plates: a filled shape that is rectangle-like
 * (fills over 92% of its own box, a circle is 78%) and covers at least 85%
 * of the artwork's box. Never drops the only shape. Same rule as the native
 * layer's generated modes, so both renderers frame the same artwork.
 */
export function withoutBackgroundItems(doc: VectorDocument): VectorDocument {
  const shapes = doc.items.reduce((n, it) => n + it.shapes.length + it.strokes.length, 0);
  if (shapes < 2) return doc;
  const all = boundsOf(allRings(doc));
  if (!all) return doc;
  const overall = Math.max(1e-6, (all.maxX - all.minX) * (all.maxY - all.minY));
  const items = doc.items.map((item) => ({
    ...item,
    shapes: item.shapes.filter((s) => {
      const b = boundsOf([s.outer])!;
      const area = Math.max(1e-6, (b.maxX - b.minX) * (b.maxY - b.minY));
      if (area < overall * 0.85) return true;
      return Math.abs(signedArea(s.outer)) / area < 0.92;
    }),
  })).filter((item) => item.shapes.length || item.strokes.length);
  return items.length ? { ...doc, items } : doc;
}
