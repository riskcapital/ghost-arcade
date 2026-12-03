/**
 * SVG path data and lengths, read the way browsers read them.
 *
 * Shared by the native SVG layer and the preview renderer, so a logo draws
 * the same in both:
 *  - every path command, including elliptical arcs (A/a) converted to
 *    cubic curves exactly as the SVG spec describes (they used to be drawn
 *    as straight lines, which flattened every rounded logo and icon);
 *  - compact arc flags ("a5 5 0 0110 0": the two flags are single digits
 *    and need no separator) and run-on numbers ("1.5.5" is 1.5 and .5);
 *  - curves flattened by size, not a fixed step count, so a small curve is
 *    not over-sampled and a big one stays smooth;
 *  - CSS lengths (px, pt, pc, mm, cm, in, em, %) instead of NaN.
 */

export type Pt = { x: number; y: number };
export type PathContour = { points: Pt[]; closed: boolean };

/* ── Lengths ───────────────────────────────────────────────────────────── */

const UNIT_PX: Record<string, number> = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, em: 16, rem: 16, ex: 8 };

/**
 * A length attribute in user units. `percentOf` is what 100% means (the
 * viewport's width, height, or its diagonal / sqrt(2) for radii). Returns
 * `fallback` for a missing or unreadable value.
 */
export function svgLength(value: string | null | undefined, fallback = 0, percentOf = 0): number {
  if (value === null || value === undefined) return fallback;
  const m = String(value).trim().match(/^([-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?)\s*(px|pt|pc|mm|cm|in|em|rem|ex|%)?$/i);
  if (!m) return fallback;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return fallback;
  const unit = (m[2] ?? 'px').toLowerCase();
  if (unit === '%') return (n / 100) * percentOf;
  return n * (UNIT_PX[unit] ?? 1);
}

/* ── Scanning ─────────────────────────────────────────────────────────── */

/** Reads path data character by character, as browsers do: numbers run on, flags are one digit. */
class PathScanner {
  i = 0;
  constructor(private readonly s: string) {}
  private skip() {
    while (this.i < this.s.length && /[\s,]/.test(this.s[this.i])) this.i++;
  }
  done(): boolean { this.skip(); return this.i >= this.s.length; }
  peekCommand(): string | null {
    this.skip();
    const c = this.s[this.i];
    return c && /[MmLlHhVvCcSsQqTtAaZz]/.test(c) ? c : null;
  }
  takeCommand(): string { this.skip(); return this.s[this.i++]; }
  hasNumber(): boolean {
    this.skip();
    const c = this.s[this.i];
    return !!c && /[-+.\d]/.test(c);
  }
  number(): number | null {
    this.skip();
    const m = /^[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/.exec(this.s.slice(this.i, this.i + 40));
    if (!m) return null;
    this.i += m[0].length;
    return Number(m[0]);
  }
  flag(): boolean | null {
    this.skip();
    const c = this.s[this.i];
    if (c !== '0' && c !== '1') return null;
    this.i++;
    return c === '1';
  }
  /** Skip one character that is neither a command nor a number (malformed data). */
  junk() { this.i++; }
}

/* ── Curves ────────────────────────────────────────────────────────────── */

/** How many line pieces a curve of this hull length needs, at `tolerance` user units. */
function stepsFor(hullLength: number, tolerance: number): number {
  return Math.max(2, Math.min(64, Math.ceil(Math.sqrt(hullLength / Math.max(tolerance, 1e-4)) * 1.6)));
}

export function flattenCubic(a: Pt, b: Pt, c: Pt, d: Pt, tolerance: number, out: Pt[]): void {
  const hull = Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y) + Math.hypot(d.x - c.x, d.y - c.y);
  const n = stepsFor(hull, tolerance);
  for (let i = 1; i <= n; i++) {
    const t = i / n, q = 1 - t;
    out.push({
      x: q * q * q * a.x + 3 * q * q * t * b.x + 3 * q * t * t * c.x + t * t * t * d.x,
      y: q * q * q * a.y + 3 * q * q * t * b.y + 3 * q * t * t * c.y + t * t * t * d.y,
    });
  }
}

export function flattenQuadratic(a: Pt, b: Pt, c: Pt, tolerance: number, out: Pt[]): void {
  const hull = Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y);
  const n = stepsFor(hull, tolerance);
  for (let i = 1; i <= n; i++) {
    const t = i / n, q = 1 - t;
    out.push({ x: q * q * a.x + 2 * q * t * b.x + t * t * c.x, y: q * q * a.y + 2 * q * t * b.y + t * t * c.y });
  }
}

/**
 * An elliptical arc as cubic segments (each at most 90 degrees), following
 * the SVG implementation notes (F.6.5 endpoint to centre, F.6.6 radii
 * correction). Returns [c1, c2, end] triples.
 */
export function arcToCubics(from: Pt, rxIn: number, ryIn: number, rotationDeg: number, largeArc: boolean, sweep: boolean, to: Pt): Array<[Pt, Pt, Pt]> {
  let rx = Math.abs(rxIn), ry = Math.abs(ryIn);
  if (rx < 1e-9 || ry < 1e-9 || (from.x === to.x && from.y === to.y)) return rx < 1e-9 || ry < 1e-9 ? [[from, to, to]] : [];
  const phi = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (from.x - to.x) / 2, dy = (from.y - to.y) / 2;
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let coef = Math.sqrt(Math.max(0, num / den));
  if (largeArc === sweep) coef = -coef;
  const cxp = (coef * rx * y1) / ry, cyp = (-coef * ry * x1) / rx;
  const cx = cos * cxp - sin * cyp + (from.x + to.x) / 2;
  const cy = sin * cxp + cos * cyp + (from.y + to.y) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta1 = angle(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry);
  let delta = angle((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const segments = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / segments;
  const k = (4 / 3) * Math.tan(step / 4);
  const out: Array<[Pt, Pt, Pt]> = [];
  const pointAt = (t: number) => {
    const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
    return { x: cx + cos * ex - sin * ey, y: cy + sin * ex + cos * ey };
  };
  const derivAt = (t: number) => {
    const ex = -rx * Math.sin(t), ey = ry * Math.cos(t);
    return { x: cos * ex - sin * ey, y: sin * ex + cos * ey };
  };
  let t0 = theta1;
  for (let i = 0; i < segments; i++) {
    const t1 = t0 + step;
    const p0 = pointAt(t0), p1 = pointAt(t1), d0 = derivAt(t0), d1 = derivAt(t1);
    out.push([
      { x: p0.x + k * d0.x, y: p0.y + k * d0.y },
      { x: p1.x - k * d1.x, y: p1.y - k * d1.y },
      i === segments - 1 ? { ...to } : p1,
    ]);
    t0 = t1;
  }
  return out;
}

/* ── Paths ─────────────────────────────────────────────────────────────── */

/**
 * Path data to contours (one per subpath), flattened to `tolerance` user units.
 */
export function parsePathData(d: string, tolerance = 0.25): PathContour[] {
  const sc = new PathScanner(d ?? '');
  const contours: PathContour[] = [];
  let cmd = '';
  let cur: Pt = { x: 0, y: 0 };
  let start: Pt = { x: 0, y: 0 };
  let lastCubic: Pt | null = null;
  let lastQuad: Pt | null = null;
  let pts: Pt[] = [];
  const finish = (closed: boolean) => {
    if (pts.length >= (closed ? 3 : 2)) contours.push({ points: pts, closed });
    pts = [];
  };
  /* Read n numbers or none (a broken command is dropped, as browsers stop there). */
  const nums = (n: number): number[] | null => {
    const out: number[] = [];
    for (let k = 0; k < n; k++) { const v = sc.number(); if (v === null) return null; out.push(v); }
    return out;
  };
  while (!sc.done()) {
    const next = sc.peekCommand();
    if (next) cmd = sc.takeCommand();
    else if (!cmd || !sc.hasNumber()) { sc.junk(); continue; }
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    const P = (x: number, y: number): Pt => (rel ? { x: cur.x + x, y: cur.y + y } : { x, y });
    if (up === 'Z') {
      finish(true);
      cur = { ...start };
      lastCubic = lastQuad = null;
      cmd = '';
      continue;
    }
    if (up === 'M') {
      const v = nums(2); if (!v) break;
      if (pts.length) finish(false);
      cur = P(v[0], v[1]); start = { ...cur }; pts = [{ ...cur }];
      cmd = rel ? 'l' : 'L';
      lastCubic = lastQuad = null;
      continue;
    }
    if (!pts.length) pts = [{ ...cur }];
    if (up === 'L') { const v = nums(2); if (!v) break; cur = P(v[0], v[1]); pts.push({ ...cur }); lastCubic = lastQuad = null; continue; }
    if (up === 'H') { const v = nums(1); if (!v) break; cur = { x: rel ? cur.x + v[0] : v[0], y: cur.y }; pts.push({ ...cur }); lastCubic = lastQuad = null; continue; }
    if (up === 'V') { const v = nums(1); if (!v) break; cur = { x: cur.x, y: rel ? cur.y + v[0] : v[0] }; pts.push({ ...cur }); lastCubic = lastQuad = null; continue; }
    if (up === 'C') {
      const v = nums(6); if (!v) break;
      const c1 = P(v[0], v[1]), c2 = P(v[2], v[3]), end = P(v[4], v[5]);
      flattenCubic(cur, c1, c2, end, tolerance, pts); cur = end; lastCubic = c2; lastQuad = null; continue;
    }
    if (up === 'S') {
      const v = nums(4); if (!v) break;
      const c1: Pt = lastCubic ? { x: 2 * cur.x - lastCubic.x, y: 2 * cur.y - lastCubic.y } : { ...cur };
      const c2 = P(v[0], v[1]), end = P(v[2], v[3]);
      flattenCubic(cur, c1, c2, end, tolerance, pts); cur = end; lastCubic = c2; lastQuad = null; continue;
    }
    if (up === 'Q') {
      const v = nums(4); if (!v) break;
      const c = P(v[0], v[1]), end = P(v[2], v[3]);
      flattenQuadratic(cur, c, end, tolerance, pts); cur = end; lastQuad = c; lastCubic = null; continue;
    }
    if (up === 'T') {
      const v = nums(2); if (!v) break;
      const c: Pt = lastQuad ? { x: 2 * cur.x - lastQuad.x, y: 2 * cur.y - lastQuad.y } : { ...cur };
      const end = P(v[0], v[1]);
      flattenQuadratic(cur, c, end, tolerance, pts); cur = end; lastQuad = c; lastCubic = null; continue;
    }
    if (up === 'A') {
      const r = nums(3); if (!r) break;
      const large = sc.flag(); const sweep = sc.flag();
      if (large === null || sweep === null) break;
      const e = nums(2); if (!e) break;
      const end = P(e[0], e[1]);
      for (const [c1, c2, to] of arcToCubics(cur, r[0], r[1], r[2], large, sweep, end)) {
        flattenCubic(pts[pts.length - 1] ?? cur, c1, c2, to, tolerance, pts);
      }
      cur = end; lastCubic = lastQuad = null;
      continue;
    }
    sc.junk();
  }
  if (pts.length) finish(false);
  return contours;
}

/** A rectangle with optional rounded corners (rx/ry clamp to half the side, per spec). */
export function rectContour(x: number, y: number, w: number, h: number, rxIn: number, ryIn: number, tolerance = 0.25): PathContour | null {
  if (!(w > 0 && h > 0)) return null;
  let rx = rxIn, ry = ryIn;
  if (!(rx > 0) && ry > 0) rx = ry;
  if (!(ry > 0) && rx > 0) ry = rx;
  rx = Math.min(Math.max(rx || 0, 0), w / 2);
  ry = Math.min(Math.max(ry || 0, 0), h / 2);
  if (rx <= 0 || ry <= 0) return { closed: true, points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] };
  const d = `M${x + rx},${y} H${x + w - rx} A${rx},${ry} 0 0 1 ${x + w},${y + ry} V${y + h - ry} A${rx},${ry} 0 0 1 ${x + w - rx},${y + h} H${x + rx} A${rx},${ry} 0 0 1 ${x},${y + h - ry} V${y + ry} A${rx},${ry} 0 0 1 ${x + rx},${y} Z`;
  return parsePathData(d, tolerance)[0] ?? null;
}

/** An ellipse, flattened by its size. */
export function ellipseContourOf(cx: number, cy: number, rx: number, ry: number, tolerance = 0.25): PathContour | null {
  if (!(rx > 0 && ry > 0)) return null;
  const n = Math.max(16, Math.min(128, Math.ceil(Math.PI * Math.sqrt((rx + ry) / Math.max(tolerance, 1e-4)))));
  return { closed: true, points: Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2;
    return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry };
  }) };
}

/* ── Budget ────────────────────────────────────────────────────────────── */

/** Douglas-Peucker: drop points that stay within `eps` of the line through their neighbours. */
export function simplifyPoints(points: Pt[], eps: number, closed: boolean): Pt[] {
  if (points.length <= (closed ? 4 : 2) || eps <= 0) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1; keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const pa = points[a], pb = points[b];
    const dx = pb.x - pa.x, dy = pb.y - pa.y;
    const len = Math.hypot(dx, dy) || 1e-12;
    let worst = -1, idx = -1;
    for (let k = a + 1; k < b; k++) {
      const d = Math.abs((points[k].x - pa.x) * dy - (points[k].y - pa.y) * dx) / len;
      if (d > worst) { worst = d; idx = k; }
    }
    if (worst > eps && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out = points.filter((_, k) => keep[k]);
  return closed && out.length < 3 ? points.slice(0, 3) : out;
}

/**
 * Contours brought under a total point budget by simplifying, finest first,
 * instead of dropping whole shapes. `size` is the artwork's size (for the
 * starting tolerance).
 */
export function fitToPointBudget<T extends { points: Pt[]; closed: boolean }>(contours: T[], budget: number, size: number): T[] {
  const total = (cs: T[]) => cs.reduce((n, c) => n + c.points.length, 0);
  if (total(contours) <= budget) return contours;
  let eps = Math.max(size, 1e-6) / 4000;
  let out = contours;
  for (let pass = 0; pass < 14 && total(out) > budget; pass++) {
    out = contours.map((c) => ({ ...c, points: simplifyPoints(c.points, eps, c.closed) }));
    eps *= 1.8;
  }
  return out;
}
