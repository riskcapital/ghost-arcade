/**
 * Icon geometry: SVG path data read into absolute commands, moved and
 * scaled, measured and written back. The icon catalog uses it to bring every
 * set onto one 24 by 24 grid; the icon styles use it to tell closed shapes
 * from open lines and which shape sits inside which.
 *
 * No imports, so the catalog build script can load this file as it is.
 */

export type PathCmd =
  | { c: 'M' | 'L'; x: number; y: number }
  | { c: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { c: 'Q'; x1: number; y1: number; x: number; y: number }
  | { c: 'A'; rx: number; ry: number; rot: number; large: number; sweep: number; x: number; y: number }
  | { c: 'Z' };

const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

/** Path data as absolute M, L, C, Q, A and Z commands; null when it doesn't read. */
export function parsePath(d: string): PathCmd[] | null {
  const out: PathCmd[] = [];
  const s = String(d ?? '');
  let i = 0;
  const skip = () => { while (i < s.length && /[\s,]/.test(s[i])) i++; };
  const number = (): number | null => {
    skip();
    const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i, i + 40));
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  };
  const flag = (): number | null => {
    skip();
    if (s[i] === '0' || s[i] === '1') return Number(s[i++]);
    return null;
  };
  let x = 0, y = 0, sx = 0, sy = 0;
  let lastC: [number, number] | null = null, lastQ: [number, number] | null = null;
  let cmd = '';
  while (true) {
    skip();
    if (i >= s.length) break;
    if (/[a-zA-Z]/.test(s[i])) {
      cmd = s[i++];
      if (!(cmd.toLowerCase() in ARGS)) return null;
    } else if (!cmd || cmd === 'z' || cmd === 'Z') return null;
    const lower = cmd.toLowerCase();
    const rel = cmd !== cmd.toUpperCase();
    if (lower === 'z') {
      out.push({ c: 'Z' });
      x = sx; y = sy; lastC = lastQ = null;
      continue;
    }
    const n: number[] = [];
    for (let k = 0; k < ARGS[lower]; k++) {
      const v = lower === 'a' && (k === 3 || k === 4) ? flag() : number();
      if (v === null || !Number.isFinite(v)) return null;
      n.push(v);
    }
    const ox = rel ? x : 0, oy = rel ? y : 0;
    let nextC: [number, number] | null = null, nextQ: [number, number] | null = null;
    switch (lower) {
      case 'm':
        x = ox + n[0]; y = oy + n[1]; sx = x; sy = y;
        out.push({ c: 'M', x, y });
        cmd = rel ? 'l' : 'L'; // further pairs are lines
        break;
      case 'l': x = ox + n[0]; y = oy + n[1]; out.push({ c: 'L', x, y }); break;
      case 'h': x = (rel ? x : 0) + n[0]; out.push({ c: 'L', x, y }); break;
      case 'v': y = (rel ? y : 0) + n[0]; out.push({ c: 'L', x, y }); break;
      case 'c': {
        const c = { c: 'C' as const, x1: ox + n[0], y1: oy + n[1], x2: ox + n[2], y2: oy + n[3], x: ox + n[4], y: oy + n[5] };
        out.push(c); x = c.x; y = c.y; nextC = [c.x2, c.y2];
        break;
      }
      case 's': {
        const x1: number = lastC ? 2 * x - lastC[0] : x, y1: number = lastC ? 2 * y - lastC[1] : y;
        const c = { c: 'C' as const, x1, y1, x2: ox + n[0], y2: oy + n[1], x: ox + n[2], y: oy + n[3] };
        out.push(c); x = c.x; y = c.y; nextC = [c.x2, c.y2];
        break;
      }
      case 'q': {
        const q = { c: 'Q' as const, x1: ox + n[0], y1: oy + n[1], x: ox + n[2], y: oy + n[3] };
        out.push(q); x = q.x; y = q.y; nextQ = [q.x1, q.y1];
        break;
      }
      case 't': {
        const x1: number = lastQ ? 2 * x - lastQ[0] : x, y1: number = lastQ ? 2 * y - lastQ[1] : y;
        const q = { c: 'Q' as const, x1, y1, x: ox + n[0], y: oy + n[1] };
        out.push(q); x = q.x; y = q.y; nextQ = [x1, y1];
        break;
      }
      case 'a':
        x = ox + n[5]; y = oy + n[6];
        out.push({ c: 'A', rx: Math.abs(n[0]), ry: Math.abs(n[1]), rot: n[2], large: n[3], sweep: n[4], x, y });
        break;
    }
    lastC = nextC; lastQ = nextQ;
    if (out.length > 4000) return null;
  }
  return out.length && out[0].c === 'M' ? out : null;
}

const fmt = (v: number, places: number) => {
  const r = Number(v.toFixed(places));
  return String(Object.is(r, -0) ? 0 : r);
};

/**
 * Commands back to path data, rounded to `places` decimals. `relative`
 * writes each point from the one before (shorter); the points are rounded
 * first, so the drawing doesn't drift.
 */
export function writePath(cmds: PathCmd[], places = 2, relative = false): string {
  const r = (v: number) => Number(v.toFixed(places));
  // Numbers joined as tightly as path data allows: "-" and "." can start a number.
  const join = (vals: number[]) => {
    let s = '';
    let dot = false;
    for (const v of vals) {
      const t = fmt(v, places).replace(/^(-?)0\./, '$1.');
      // "-" always starts a number; "." does after a number that has its point.
      if (s && t[0] !== '-' && !(t[0] === '.' && dot)) s += ' ';
      s += t;
      dot = t.includes('.');
    }
    return s;
  };
  let x = 0, y = 0, sx = 0, sy = 0;
  let out = '';
  for (const p of cmds) {
    if (p.c === 'Z') { out += relative ? 'z' : 'Z'; x = sx; y = sy; continue; }
    const px = r(p.x), py = r(p.y);
    const ox = relative ? x : 0, oy = relative ? y : 0;
    const k = relative ? p.c.toLowerCase() : p.c;
    switch (p.c) {
      case 'M': out += k + join([px - ox, py - oy]); sx = px; sy = py; break;
      case 'L':
        if (px === x && py !== y) out += (relative ? 'v' : 'V') + join([py - oy]);
        else if (py === y && px !== x) out += (relative ? 'h' : 'H') + join([px - ox]);
        else out += k + join([px - ox, py - oy]);
        break;
      case 'C': out += k + join([r(p.x1) - ox, r(p.y1) - oy, r(p.x2) - ox, r(p.y2) - oy, px - ox, py - oy]); break;
      case 'Q': out += k + join([r(p.x1) - ox, r(p.y1) - oy, px - ox, py - oy]); break;
      case 'A': out += k + join([r(p.rx), r(p.ry), r(p.rot)]) + ` ${p.large} ${p.sweep} ` + join([px - ox, py - oy]); break;
    }
    x = px; y = py;
  }
  return out;
}

/** An affine matrix [a b c d e f], as in SVG's matrix(). */
export type Matrix = [number, number, number, number, number, number];

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}

/** An SVG transform attribute as one matrix; null for anything it can't follow. */
export function parseTransform(t: string): Matrix | null {
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let rest = String(t ?? '');
  for (const hit of rest.matchAll(re)) {
    const a = hit[2].split(/[\s,]+/).filter(Boolean).map(Number);
    if (a.some((v) => !Number.isFinite(v))) return null;
    let n: Matrix;
    switch (hit[1]) {
      case 'matrix': if (a.length !== 6) return null; n = a as Matrix; break;
      case 'translate': n = [1, 0, 0, 1, a[0] ?? 0, a[1] ?? 0]; break;
      case 'scale': n = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0]; break;
      case 'rotate': {
        const r = ((a[0] ?? 0) * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
        n = [cos, sin, -sin, cos, 0, 0];
        if (a.length === 3) n = multiply(multiply([1, 0, 0, 1, a[1], a[2]], n), [1, 0, 0, 1, -a[1], -a[2]]);
        break;
      }
      case 'skewX': n = [1, 0, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 1, 0, 0]; break;
      default: n = [1, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    }
    m = multiply(m, n);
    rest = rest.replace(hit[0], '');
  }
  return rest.trim() ? null : m;
}

/** Commands moved by a matrix. Arcs follow rotation and even scale; an uneven scale scales their radii along the axes. */
export function transformPath(cmds: PathCmd[], m: Matrix): PathCmd[] {
  const pt = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
  const det = m[0] * m[3] - m[1] * m[2];
  const angle = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
  return cmds.map((p): PathCmd => {
    switch (p.c) {
      case 'M': case 'L': { const [x, y] = pt(p.x, p.y); return { c: p.c, x, y }; }
      case 'C': {
        const [x1, y1] = pt(p.x1, p.y1), [x2, y2] = pt(p.x2, p.y2), [x, y] = pt(p.x, p.y);
        return { c: 'C', x1, y1, x2, y2, x, y };
      }
      case 'Q': { const [x1, y1] = pt(p.x1, p.y1), [x, y] = pt(p.x, p.y); return { c: 'Q', x1, y1, x, y }; }
      case 'A': {
        const [x, y] = pt(p.x, p.y);
        return { c: 'A', rx: p.rx * sx, ry: p.ry * sy, rot: p.rot + angle, large: p.large, sweep: det < 0 ? 1 - p.sweep : p.sweep, x, y };
      }
      default: return p;
    }
  });
}

/** The arc's center form, for sampling points along it. */
function arcPoints(x0: number, y0: number, p: Extract<PathCmd, { c: 'A' }>, steps = 8): [number, number][] {
  let { rx, ry } = p;
  if (!rx || !ry) return [[p.x, p.y]];
  const phi = (p.rot * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x0 - p.x) / 2, dy = (y0 - p.y) / 2;
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let k = Math.sqrt(Math.max(0, num / (den || 1)));
  if (p.large === p.sweep) k = -k;
  const cx1 = (k * rx * y1) / ry, cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (x0 + p.x) / 2, cy = sin * cx1 + cos * cy1 + (y0 + p.y) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!p.sweep && dt > 0) dt -= 2 * Math.PI;
  if (p.sweep && dt < 0) dt += 2 * Math.PI;
  const pts: [number, number][] = [];
  for (let i = 1; i <= steps; i++) {
    const t = t1 + (dt * i) / steps;
    pts.push([cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos]);
  }
  return pts;
}

/** Points that outline the path (curve control points stand in for the curve). */
export function pathPoints(cmds: PathCmd[]): [number, number][] {
  const pts: [number, number][] = [];
  let x = 0, y = 0;
  for (const p of cmds) {
    if (p.c === 'Z') continue;
    if (p.c === 'C') pts.push([p.x1, p.y1], [p.x2, p.y2]);
    if (p.c === 'Q') pts.push([p.x1, p.y1]);
    if (p.c === 'A') pts.push(...arcPoints(x, y, p));
    pts.push([p.x, p.y]);
    x = p.x; y = p.y;
  }
  return pts;
}

export interface Box { x0: number; y0: number; x1: number; y1: number }

export function boxOf(pts: [number, number][]): Box {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of pts) { b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y); }
  return b;
}

/** The path cut at each move: one piece per stroke. */
export function subpaths(cmds: PathCmd[]): PathCmd[][] {
  const out: PathCmd[][] = [];
  for (const p of cmds) {
    if (p.c === 'M' || !out.length) out.push([]);
    out[out.length - 1].push(p);
  }
  // A piece that is only a move draws nothing.
  return out.filter((sp) => sp.length > 1);
}

/** True when a piece ends where it began, so it can be filled. */
export function closedPiece(cmds: PathCmd[]): boolean {
  if (cmds.some((p) => p.c === 'Z')) return true;
  const first = cmds[0], last = cmds[cmds.length - 1];
  if (!first || first.c === 'Z' || !last || last.c === 'Z' || cmds.length < 3) return false;
  return Math.abs(first.x - last.x) < 0.01 && Math.abs(first.y - last.y) < 0.01;
}

/** A circle, ellipse, rectangle, polygon or polyline as path commands. */
export function shapeToPath(tag: string, a: Record<string, string>): PathCmd[] | null {
  const n = (k: string, d = 0) => { const v = Number.parseFloat(a[k] ?? ''); return Number.isFinite(v) ? v : d; };
  switch (tag) {
    case 'path': return parsePath(a.d ?? '');
    case 'circle': case 'ellipse': {
      const cx = n('cx'), cy = n('cy'), rx = tag === 'circle' ? n('r') : n('rx'), ry = tag === 'circle' ? n('r') : n('ry');
      if (rx <= 0 || ry <= 0) return null;
      return [{ c: 'M', x: cx - rx, y: cy }, { c: 'A', rx, ry, rot: 0, large: 1, sweep: 0, x: cx + rx, y: cy }, { c: 'A', rx, ry, rot: 0, large: 1, sweep: 0, x: cx - rx, y: cy }, { c: 'Z' }];
    }
    case 'rect': {
      const x = n('x'), y = n('y'), w = n('width'), h = n('height');
      if (w <= 0 || h <= 0) return null;
      let rx = a.rx !== undefined ? n('rx') : n('ry'), ry = a.ry !== undefined ? n('ry') : rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!rx || !ry) return [{ c: 'M', x, y }, { c: 'L', x: x + w, y }, { c: 'L', x: x + w, y: y + h }, { c: 'L', x, y: y + h }, { c: 'Z' }];
      const arc = (ex: number, ey: number): PathCmd => ({ c: 'A', rx, ry, rot: 0, large: 0, sweep: 1, x: ex, y: ey });
      return [
        { c: 'M', x: x + rx, y }, { c: 'L', x: x + w - rx, y }, arc(x + w, y + ry), { c: 'L', x: x + w, y: y + h - ry }, arc(x + w - rx, y + h),
        { c: 'L', x: x + rx, y: y + h }, arc(x, y + h - ry), { c: 'L', x, y: y + ry }, arc(x + rx, y), { c: 'Z' },
      ];
    }
    case 'line': return [{ c: 'M', x: n('x1'), y: n('y1') }, { c: 'L', x: n('x2'), y: n('y2') }];
    case 'polyline': case 'polygon': {
      const v = String(a.points ?? '').trim().split(/[\s,]+/).map(Number);
      if (v.length < 4 || v.some((k) => !Number.isFinite(k))) return null;
      const cmds: PathCmd[] = [];
      for (let k = 0; k + 1 < v.length; k += 2) cmds.push({ c: k ? 'L' : 'M', x: v[k], y: v[k + 1] });
      if (tag === 'polygon') cmds.push({ c: 'Z' });
      return cmds;
    }
  }
  return null;
}
