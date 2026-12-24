import type { NodeDef, ParamDef } from './nodes';

const num = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({
  key,
  label,
  kind: 'number',
  min,
  max,
  step,
  default: def,
});

const toggle = (key: string, label: string, def: boolean): ParamDef => ({
  key,
  label,
  kind: 'toggle',
  default: def,
});

const select = (key: string, label: string, options: Array<[string, string]>, def?: string): ParamDef => ({
  key,
  label,
  kind: 'select',
  default: def ?? options[0][0],
  options: options.map(([value, l]) => ({ value, label: l })),
});

// 3x5 bitmap glyphs (15 bits, MSB top-left):
// 0..9, 10='-', 11='.', 12='X', 13='Y', 14='Z', 15=' '
const GLYPHS = [
  0b111101101101111, // 0
  0b010110010010111, // 1
  0b111001111100111, // 2
  0b111001111001111, // 3
  0b101101111001001, // 4
  0b111100111001111, // 5
  0b111100111101111, // 6
  0b111001001001001, // 7
  0b111101111101111, // 8
  0b111101111001111, // 9
  0b000000111000000, // 10: -
  0b000000000000010, // 11: .
  0b101101010101101, // 12: X
  0b101101010010010, // 13: Y
  0b111001010100111, // 14: Z
  0b000000000000000, // 15: space
]
  .map((g) => `${g}u`)
  .join(',');

// Pass 1: Real-time damped weighted Voronoi blob tracker.
// Stores up to 12 blob centers (x, y) and RMS extents (z) in the first 12x3
// alpha pixels of fx_prev so Pass 2 vector graphics never feed back into tracking.
const detect = `
fn bp_last(i: i32) -> vec3f {
    return vec3f(
        textureLoad(fx_prev, vec2i(i, 0), 0).a,
        textureLoad(fx_prev, vec2i(i, 1), 0).a,
        textureLoad(fx_prev, vec2i(i, 2), 0).a
    );
}
fn fx(uv: vec2f) -> vec4f {
    let raw = src(uv);
    let cell = vec2i(uv * u.res);
    let count = clamp(i32(round(P(0u))), 1, 12);
    if (cell.y >= 3 || cell.x >= 12) { return raw; }
    if (cell.x >= count) { return vec4f(raw.rgb, 0.0); }
    let mode = i32(round(P(1u)));
    let thresh = P(2u);
    let follow = P(3u);
    let drift = P(4u);
    let aspect = vec2f(u.res.x / max(u.res.y, 1.0), 1.0);
    let clock = u.time * 0.45;
    let old = bp_last(cell.x);

    var centers: array<vec2f, 12>;
    for (var j = 0; j < 12; j++) {
        if (j >= count) { break; }
        let angle = TAU * f32(j) / f32(count) + 0.42;
        let radial = vec2f(cos(angle), sin(angle)) * select(1.0, 0.0, count == 1);
        let home = vec2f(0.5) + radial * vec2f(0.27, 0.22);
        let prior = bp_last(j);
        let valid = prior.z > 0.0 && prior.z < 1.0 && u.frame > 0.0;
        centers[j] = mix(home, prior.xy, select(0.0, 0.96, valid));
    }

    var center = centers[cell.x];
    var radius = 0.0;
    if (mode == 3) {
        let a = TAU * f32(cell.x) / f32(count) + clock * 0.65;
        let ell = vec2f(0.36 * cos(a), 0.22 * sin(a)) * select(1.0, 0.0, count == 1);
        center = 0.5 + (ell + drift * vec2f(0.16 * cos(clock * 1.1 + a), 0.11 * sin(clock * 0.8 + a))) / aspect;
        radius = 0.065 + 0.025 * sin(clock * 1.5 + f32(cell.x) * 1.3);
    } else {
        var sum = vec4f(0.0);
        let px = texel() * 2.5;
        for (var y = 0; y < 14; y++) {
            for (var x = 0; x < 18; x++) {
                let p = vec2f((f32(x) + 0.5) / 18.0, (f32(y) + 0.5) / 14.0);
                let c = src(p).rgb;
                var w = 0.0;
                if (mode == 0) {
                    // Highlights
                    w = max(max(c.r, max(c.g, c.b)) - thresh, 0.0);
                    w = w * w;
                } else if (mode == 1) {
                    // Mass / luminance
                    w = max(luma(c) - thresh, 0.0);
                } else {
                    // Edge / contour contrast
                    let gx = luma(src(p + vec2f(px.x, 0.0)).rgb) - luma(src(p - vec2f(px.x, 0.0)).rgb);
                    let gy = luma(src(p + vec2f(0.0, px.y)).rgb) - luma(src(p - vec2f(0.0, px.y)).rgb);
                    w = max(sqrt(gx * gx + gy * gy) - thresh * 0.65, 0.0);
                }
                if (w <= 0.0) { continue; }
                var best = 0;
                var bestD = 1e9;
                for (var j = 0; j < 12; j++) {
                    if (j >= count) { break; }
                    let d = length((p - centers[j]) * aspect);
                    if (d < bestD) { bestD = d; best = j; }
                }
                if (best == cell.x) {
                    let dd = length((p - center) * aspect);
                    sum += vec4f(p * w, dd * dd * w, w);
                }
            }
        }
        if (sum.w > 0.0004) {
            let targetC = sum.xy / sum.w;
            let targetR = clamp(sqrt(max(sum.z / sum.w, 0.0004)), 0.025, 0.24);
            let smoothK = clamp(1.0 - exp(-u.dt * (1.2 + (1.0 - clamp(follow, 0.0, 0.96)) * 12.0)), 0.04, 1.0);
            let hasOld = old.z > 0.0 && old.z < 1.0 && u.frame > 1.0;
            center = mix(old.xy, targetC, select(1.0, smoothK, hasOld));
            radius = mix(old.z, targetR, select(1.0, smoothK, hasOld));
        } else if (old.z > 0.0 && old.z < 1.0 && u.frame > 1.0) {
            center = old.xy;
            radius = old.z * 0.985;
        } else {
            radius = 0.05;
        }
    }
    let outVal = select(select(clamp(radius, 0.015, 0.45), clamp(center.y, 0.02, 0.98), cell.y == 1), clamp(center.x, 0.02, 0.98), cell.y == 0);
    return vec4f(raw.rgb, outVal);
}`;

// Pass 2: 3D Blueprint Architectural Telemetry & Dimension HUD.
// Params:
//  P(0u): blueprintWash (0..1)
//  P(1u): palette (0..4)
//  P(2u): showAxes (0/1)
//  P(3u): originX (-0.45..0.45)
//  P(4u): originY (-0.45..0.45)
//  P(5u): showNotches (0/1)
//  P(6u): notchDensity (4..32)
//  P(7u): showDimensions (0/1)
//  P(8u): connectorMode (0..5)
//  P(9u): boxStyle (0..5)
//  P(10u): showGrid (0/1)
//  P(11u): gridDensity (4..24)
//  P(12u): showLabels (0..3)
//  P(13u): lineWeight (0.4..3.5)
//  P(14u): boxScale (0.3..2.0)
//  P(15u): audioPulse (0..1.5)
const draw = `
fn bp_region(i: i32) -> vec3f {
    return vec3f(
        textureLoad(fx_in0, vec2i(i, 0), 0).a * u.res.x,
        textureLoad(fx_in0, vec2i(i, 1), 0).a * u.res.y,
        textureLoad(fx_in0, vec2i(i, 2), 0).a
    );
}
fn bp_seg(p: vec2f, a: vec2f, b: vec2f, dashed: bool) -> f32 {
    let ab = b - a;
    let len = max(length(ab), 1e-4);
    let t = clamp(dot(p - a, ab) / (len * len), 0.0, 1.0);
    let d = length(p - (a + ab * t));
    if (dashed && fract(t * len / 11.0) > 0.52) { return 1e5; }
    return d;
}
fn bp_notched_seg(p: vec2f, a: vec2f, b: vec2f, stepPx: f32, tickLen: f32) -> f32 {
    let ab = b - a;
    let len = max(length(ab), 1e-4);
    let dir = ab / len;
    let perp = vec2f(-dir.y, dir.x);
    let rel = p - a;
    let along = dot(rel, dir);
    let across = abs(dot(rel, perp));
    if (along < -1.0 || along > len + 1.0) { return 1e5; }
    let snapped = round(along / stepPx) * stepPx;
    if (snapped < 0.0 || snapped > len) { return 1e5; }
    let idx = i32(round(along / stepPx));
    let tLen = select(tickLen * 0.55, tickLen, (idx % 4) == 0);
    let dx = abs(along - snapped);
    let dy = max(across - tLen, 0.0);
    return length(vec2f(dx, dy));
}
fn bp_glyph(pos: vec2i, code: i32) -> bool {
    if (pos.x < 0 || pos.x >= 3 || pos.y < 0 || pos.y >= 5) { return false; }
    let font = array<u32, 16>(${GLYPHS});
    let g = font[clamp(code, 0, 15)];
    return (g & (1u << u32(14 - pos.y * 3 - pos.x))) != 0u;
}
fn bp_axis_num(pos: vec2i, axisCode: i32, valSigned: i32) -> bool {
    // Renders e.g. "X-042" or "Z 128" (5 chars, 4px pitch = 20px wide)
    let ch = pos.x / 4;
    let lx = pos.x - ch * 4;
    if (lx >= 3 || pos.y < 0 || pos.y >= 5 || ch < 0 || ch > 4) { return false; }
    let neg = valSigned < 0;
    let av = min(abs(valSigned), 999);
    var code = 15;
    if (ch == 0) { code = axisCode; }
    else if (ch == 1) { code = select(15, 10, neg); }
    else if (ch == 2) { code = (av / 100) % 10; }
    else if (ch == 3) { code = (av / 10) % 10; }
    else if (ch == 4) { code = av % 10; }
    return bp_glyph(vec2i(lx, pos.y), code);
}

fn fx(uv: vec2f) -> vec4f {
    let raw = src(uv);
    let pt = uv * u.res;
    let wash = clamp(P(0u), 0.0, 1.0);
    let pal = clamp(i32(round(P(1u))), 0, 4);
    let showAxes = P(2u) > 0.5;
    let origin = (vec2f(0.5, 0.5) + vec2f(P(3u), P(4u))) * u.res;
    let showNotches = P(5u) > 0.5;
    let notchDens = clamp(P(6u), 4.0, 32.0);
    let showDims = P(7u) > 0.5;
    let connMode = clamp(i32(round(P(8u))), 0, 5);
    let boxStyle = clamp(i32(round(P(9u))), 0, 5);
    let showGrid = P(10u) > 0.5;
    let gridDens = clamp(P(11u), 4.0, 24.0);
    let labelMode = clamp(i32(round(P(12u))), 0, 3);
    let lw = max(0.35, P(13u)) * max(0.75, u.res.y / 820.0);
    let boxScale = clamp(P(14u), 0.3, 2.0);
    let audioAmt = clamp(P(15u), 0.0, 1.5);
    let pulse = 1.0 + (fft(0.08) * 0.65 + fft(0.62) * 0.35) * audioAmt;

    // 5 Architectural Palettes: [paper, primaryLine, accentLine]
    var paperCol = vec3f(0.032, 0.115, 0.285);
    var inkCol = vec3f(0.86, 0.95, 1.0);
    var accentCol = vec3f(0.24, 0.88, 1.0);
    if (pal == 1) {
        // Technical CAD Dark
        paperCol = vec3f(0.035, 0.045, 0.068);
        inkCol = vec3f(0.42, 0.72, 1.0);
        accentCol = vec3f(1.0, 0.64, 0.18);
    } else if (pal == 2) {
        // Architectural Vellum
        paperCol = vec3f(0.91, 0.89, 0.84);
        inkCol = vec3f(0.09, 0.12, 0.18);
        accentCol = vec3f(0.86, 0.22, 0.14);
    } else if (pal == 3) {
        // Neon Telemetry Black
        paperCol = vec3f(0.015, 0.018, 0.028);
        inkCol = vec3f(0.18, 0.96, 0.92);
        accentCol = vec3f(1.0, 0.24, 0.68);
    } else if (pal == 4) {
        // Phosphor Radar
        paperCol = vec3f(0.018, 0.055, 0.032);
        inkCol = vec3f(0.32, 1.0, 0.56);
        accentCol = vec3f(0.86, 1.0, 0.35);
    }

    // Optional Blueprint Cyanotype / Sobel contour wash over underlying 3D scene
    var col = raw.rgb;
    if (wash > 0.005) {
        let px = texel() * 1.4;
        let lL = luma(src(uv - vec2f(px.x, 0.0)).rgb);
        let lR = luma(src(uv + vec2f(px.x, 0.0)).rgb);
        let lD = luma(src(uv - vec2f(0.0, px.y)).rgb);
        let lU = luma(src(uv + vec2f(0.0, px.y)).rgb);
        let sobel = clamp(sqrt((lR - lL) * (lR - lL) + (lU - lD) * (lU - lD)) * 4.5, 0.0, 1.0);
        let lum = clamp(luma(raw.rgb), 0.0, 1.0);
        let vig = 1.0 - 0.22 * length(uv - vec2f(0.5));
        let grain = (hash21(floor(pt)) - 0.5) * 0.022;
        let bpBase = paperCol * vig + inkCol * (lum * 0.24 + sobel * 0.72) + grain;
        col = mix(col, bpBase, wash);
    }

    // 1. Subtle Drafting Graph Grid (origin-aligned)
    let cellPx = max(18.0, u.res.y / gridDens);
    if (showGrid) {
        let gRel = abs(pt - origin);
        let subPx = cellPx * 0.25;
        let dMaj = min(abs(fract(gRel.x / cellPx + 0.5) - 0.5) * cellPx, abs(fract(gRel.y / cellPx + 0.5) - 0.5) * cellPx);
        let dMin = min(abs(fract(gRel.x / subPx + 0.5) - 0.5) * subPx, abs(fract(gRel.y / subPx + 0.5) - 0.5) * subPx);
        let aMaj = (1.0 - smoothstep(0.0, max(1.0, lw * 0.8), dMaj)) * 0.22;
        let aMin = (1.0 - smoothstep(0.0, 0.9, dMin)) * 0.08;
        col = mix(col, inkCol, max(aMaj, aMin));
    }

    let notchPx = max(12.0, u.res.y / notchDens);
    let unit = max(1.0, round(u.res.y / 520.0));
    var dPrimary = 1e5;
    var dAccent = 1e5;
    var dDim = 1e5;
    var dNotch = 1e5;
    var labelHit = false;
    var labelInk = false;

    // 2. X / Y / Z Origin (0) Datum Axes + Notches + Vector Labels
    if (showAxes) {
        let relO = pt - origin;
        // X axis (horizontal) & Y axis (vertical)
        dAccent = min(dAccent, abs(relO.y));
        dAccent = min(dAccent, abs(relO.x));
        // 3D Isometric Z axis passing through origin (angle -35 deg)
        let zDir = vec2f(0.81915, -0.57358);
        let zPerp = vec2f(-zDir.y, zDir.x);
        let zAlong = dot(relO, zDir);
        let zAcross = abs(dot(relO, zPerp));
        let zSpan = u.res.y * 0.42;
        if (abs(zAlong) <= zSpan) {
            // Dashed Z axis line
            if (fract(abs(zAlong) / 14.0) < 0.68) {
                dAccent = min(dAccent, zAcross);
            }
        }
        // Origin "0" double-ring target
        let rO = length(relO);
        dAccent = min(dAccent, abs(rO - 8.0 * unit));
        dPrimary = min(dPrimary, abs(rO - 3.5 * unit));

        // Ruler notches along X, Y, Z axes & viewport edges
        if (showNotches) {
            let nx = abs(fract(relO.x / notchPx + 0.5) - 0.5) * notchPx;
            let ix = i32(round(relO.x / notchPx));
            let txLen = select(4.0 * unit, 8.5 * unit, (ix % 4) == 0);
            dNotch = min(dNotch, length(vec2f(nx, max(abs(relO.y) - txLen, 0.0))));

            let ny = abs(fract(relO.y / notchPx + 0.5) - 0.5) * notchPx;
            let iy = i32(round(relO.y / notchPx));
            let tyLen = select(4.0 * unit, 8.5 * unit, (iy % 4) == 0);
            dNotch = min(dNotch, length(vec2f(max(abs(relO.x) - tyLen, 0.0), ny)));

            if (abs(zAlong) <= zSpan) {
                let nz = abs(fract(zAlong / notchPx + 0.5) - 0.5) * notchPx;
                let iz = i32(round(zAlong / notchPx));
                let tzLen = select(3.5 * unit, 7.0 * unit, (iz % 4) == 0);
                dNotch = min(dNotch, length(vec2f(nz, max(zAcross - tzLen, 0.0))));
            }
            // Top & left viewport border calibration ticks
            if (pt.y < 14.0 * unit) {
                let bx = abs(fract(relO.x / notchPx + 0.5) - 0.5) * notchPx;
                let bLen = select(4.0 * unit, 9.0 * unit, (ix % 4) == 0);
                dNotch = min(dNotch, length(vec2f(bx, max(pt.y - bLen, 0.0))));
            }
            if (pt.x < 14.0 * unit) {
                let by = abs(fract(relO.y / notchPx + 0.5) - 0.5) * notchPx;
                let bLen = select(4.0 * unit, 9.0 * unit, (iy % 4) == 0);
                dNotch = min(dNotch, length(vec2f(max(pt.x - bLen, 0.0), by)));
            }
        }

        // Vector labels: "0" at origin, "X" at right, "Y" at top, "Z" at Z-tip
        let oLbl = vec2i(floor((pt - (origin + vec2f(11.0, -14.0) * unit)) / (unit * 1.2)));
        if (bp_glyph(oLbl, 0)) { labelHit = true; labelInk = true; }
        let xLbl = vec2i(floor((pt - vec2f(u.res.x - 18.0 * unit, origin.y - 12.0 * unit)) / (unit * 1.4)));
        if (bp_glyph(xLbl, 12)) { labelHit = true; labelInk = true; }
        let yLbl = vec2i(floor((pt - vec2f(origin.x + 8.0 * unit, 16.0 * unit)) / (unit * 1.4)));
        if (bp_glyph(yLbl, 13)) { labelHit = true; labelInk = true; }
        let zTip = origin + zDir * (zSpan + 10.0 * unit);
        let zLbl = vec2i(floor((pt - zTip) / (unit * 1.4)));
        if (bp_glyph(zLbl, 14)) { labelHit = true; labelInk = true; }
    }

    // 3. Tracked Blobs: Frames, 3D Cubes, Dimension Witness Bars, Connectors & XYZ Telemetry
    var prevCenter = vec2f(0.0);
    var firstCenter = vec2f(0.0);
    var seen = 0;
    for (var i = 0; i < 12; i++) {
        if (i >= i32(u.res.x) || u.res.y < 3.0) { break; }
        let info = bp_region(i);
        if (info.z <= 0.005) { break; }
        if (info.z >= 0.99) { continue; }
        let c = info.xy;
        let halfW = clamp(info.z * u.res.y * 0.95 * boxScale, 16.0 * unit, u.res.y * 0.28);
        let halfH = halfW * (0.86 + 0.14 * sin(f32(i) * 1.7));

        if (seen == 0) { firstCenter = c; }
        // Connectors between tracked blobs
        if (connMode > 0) {
            if (connMode == 3) {
                // Origin 0 Hub
                dDim = min(dDim, bp_seg(pt, origin, c, false));
            } else if (seen > 0) {
                if (connMode == 4) {
                    // Orthogonal 90-degree CAD elbow connector
                    let elbow = vec2f(c.x, prevCenter.y);
                    dDim = min(dDim, bp_seg(pt, prevCenter, elbow, false));
                    dDim = min(dDim, bp_seg(pt, elbow, c, false));
                    // Corner solder dot
                    dAccent = min(dAccent, length(pt - elbow) - 2.2 * unit);
                } else {
                    dDim = min(dDim, bp_seg(pt, prevCenter, c, connMode == 5));
                }
            }
        }
        prevCenter = c;
        seen++;

        // Center reticle dot
        let pc = pt - c;
        let apc = abs(pc);
        dAccent = min(dAccent, max(min(apc.x, apc.y), max(apc.x, apc.y) - 5.0 * unit));

        // Blob Frame / 3D Isometric Cube
        if (boxStyle == 0) {
            // CAD Corner Brackets
            let dBox = abs(max(apc.x - halfW, apc.y - halfH));
            let cLen = min(halfW, halfH) * 0.34;
            if (apc.x > halfW - cLen || apc.y > halfH - cLen) {
                dPrimary = min(dPrimary, dBox);
            }
        } else if (boxStyle == 1) {
            // Full Bounding Box
            dPrimary = min(dPrimary, abs(max(apc.x - halfW, apc.y - halfH)));
        } else if (boxStyle == 2) {
            // 3D Isometric Wireframe Cube
            let depthOff = vec2f(halfW * 0.42, -halfH * 0.36);
            dPrimary = min(dPrimary, abs(max(apc.x - halfW, apc.y - halfH)));
            let pBack = abs(pt - (c + depthOff));
            dDim = min(dDim, abs(max(pBack.x - halfW, pBack.y - halfH)));
            let c00 = c + vec2f(-halfW, -halfH);
            let c10 = c + vec2f(halfW, -halfH);
            let c01 = c + vec2f(-halfW, halfH);
            let c11 = c + vec2f(halfW, halfH);
            dDim = min(dDim, bp_seg(pt, c00, c00 + depthOff, false));
            dDim = min(dDim, bp_seg(pt, c10, c10 + depthOff, false));
            dDim = min(dDim, bp_seg(pt, c01, c01 + depthOff, false));
            dDim = min(dDim, bp_seg(pt, c11, c11 + depthOff, false));
        } else if (boxStyle == 3) {
            // Crosshair Reticle
            let r = length(pc);
            dPrimary = min(dPrimary, abs(r - halfW * 0.65));
            dDim = min(dDim, max(min(apc.x, apc.y), max(apc.x, apc.y) - halfW));
        } else if (boxStyle == 4) {
            // Polar Target Ring with 4 notches
            let r = length(pc);
            dPrimary = min(dPrimary, abs(r - halfW * 0.85));
            let tickBand = abs(r - halfW * 0.85) < 5.0 * unit;
            if (tickBand) {
                dAccent = min(dAccent, min(apc.x, apc.y));
            }
        }

        // CAD Dimension Lines, Witness Extensions & Z Depth Vector
        if (showDims) {
            let off = 11.0 * unit;
            let cap = 4.5 * unit;
            // Top horizontal X dimension bar + witness lines
            let yBar = c.y - halfH - off;
            let xA = vec2f(c.x - halfW, yBar);
            let xB = vec2f(c.x + halfW, yBar);
            dDim = min(dDim, bp_seg(pt, xA, xB, false));
            dDim = min(dDim, bp_seg(pt, vec2f(c.x - halfW, c.y - halfH - 2.0), vec2f(c.x - halfW, yBar - cap), false));
            dDim = min(dDim, bp_seg(pt, vec2f(c.x + halfW, c.y - halfH - 2.0), vec2f(c.x + halfW, yBar - cap), false));
            // Right vertical Y dimension bar + witness lines
            let xBar = c.x + halfW + off;
            let yA = vec2f(xBar, c.y - halfH);
            let yB = vec2f(xBar, c.y + halfH);
            dDim = min(dDim, bp_seg(pt, yA, yB, false));
            dDim = min(dDim, bp_seg(pt, vec2f(c.x + halfW + 2.0, c.y - halfH), vec2f(xBar + cap, c.y - halfH), false));
            dDim = min(dDim, bp_seg(pt, vec2f(c.x + halfW + 2.0, c.y + halfH), vec2f(xBar + cap, c.y + halfH), false));
            // Diagonal Z depth dimension callout
            let zVec = vec2f(halfW * 0.42, -halfH * 0.36);
            let zStart = vec2f(c.x + halfW, c.y - halfH);
            dAccent = min(dAccent, bp_seg(pt, zStart, zStart + zVec, false));
            // Dashed drop lines to 0 datum axes
            if (showAxes) {
                dDim = min(dDim, bp_seg(pt, c, vec2f(c.x, origin.y), true));
                dDim = min(dDim, bp_seg(pt, c, vec2f(origin.x, c.y), true));
            }
            // Ruler notches along each blob's X and Y dimension bars
            if (showNotches) {
                let dStep = max(7.0 * unit, notchPx * 0.45);
                dNotch = min(dNotch, bp_notched_seg(pt, xA, xB, dStep, 3.8 * unit));
                dNotch = min(dNotch, bp_notched_seg(pt, yA, yB, dStep, 3.8 * unit));
            }
        }

        // Vector Telemetry Readouts (X / Y / Z, W x H, or ID + Dist)
        if (labelMode > 0) {
            let relX = i32(round((c.x - origin.x) / max(u.res.y, 1.0) * 200.0));
            let relY = i32(round((origin.y - c.y) / max(u.res.y, 1.0) * 200.0));
            let relZ = i32(round((0.18 - info.z) * 480.0));
            let tagOrigin = c + vec2f(-halfW, halfH + 6.0 * unit);
            let lp = vec2i(floor((pt - floor(tagOrigin)) / unit));
            if (labelMode == 1) {
                // 3-line X / Y / Z readout
                if (lp.x >= 0 && lp.x < 20 && lp.y >= 0 && lp.y < 19) {
                    if (lp.y < 5 && bp_axis_num(lp, 12, relX)) { labelHit = true; labelInk = true; }
                    else if (lp.y >= 7 && lp.y < 12 && bp_axis_num(lp - vec2i(0, 7), 13, relY)) { labelHit = true; labelInk = true; }
                    else if (lp.y >= 14 && lp.y < 19 && bp_axis_num(lp - vec2i(0, 14), 14, relZ)) { labelHit = true; labelInk = true; }
                }
            } else if (labelMode == 2) {
                // Width & Height dimensions
                let wVal = i32(round(halfW * 2.0));
                let hVal = i32(round(halfH * 2.0));
                if (lp.x >= 0 && lp.x < 20 && lp.y >= 0 && lp.y < 12) {
                    if (lp.y < 5 && bp_axis_num(lp, 12, wVal)) { labelHit = true; labelInk = true; }
                    else if (lp.y >= 7 && lp.y < 12 && bp_axis_num(lp - vec2i(0, 7), 13, hVal)) { labelHit = true; labelInk = true; }
                }
            } else if (labelMode == 3) {
                // ID + Distance from 0
                let dist0 = i32(round(length(c - origin)));
                if (lp.x >= 0 && lp.x < 20 && lp.y >= 0 && lp.y < 12) {
                    if (lp.y < 5 && bp_axis_num(lp, 0, i + 1)) { labelHit = true; labelInk = true; }
                    else if (lp.y >= 7 && lp.y < 12 && bp_axis_num(lp - vec2i(0, 7), 14, dist0)) { labelHit = true; labelInk = true; }
                }
            }
        }
    }
    if (connMode == 2 && seen > 2) {
        dDim = min(dDim, bp_seg(pt, prevCenter, firstCenter, false));
    }

    // Composite anti-aliased drafting lines with subtle audio pulse
    let aDim = (1.0 - smoothstep(-0.6, 0.65, dDim - lw * 0.38)) * 0.72 * min(pulse, 1.35);
    let aNotch = (1.0 - smoothstep(-0.55, 0.6, dNotch - lw * 0.42)) * 0.88 * min(pulse, 1.4);
    let aPrim = (1.0 - smoothstep(-0.6, 0.65, dPrimary - lw * 0.55)) * 0.96;
    let aAcc = (1.0 - smoothstep(-0.6, 0.65, dAccent - lw * 0.48)) * 0.92 * min(pulse, 1.45);

    col = mix(col, inkCol, clamp(max(aDim, aNotch * 0.9), 0.0, 1.0));
    col = mix(col, inkCol * 1.1, clamp(aPrim, 0.0, 1.0));
    col = mix(col, accentCol, clamp(aAcc, 0.0, 1.0));
    if (labelHit && labelInk) {
        col = mix(col, accentCol * 1.15 + vec3f(0.18), 0.95);
    }

    return vec4f(col, 1.0);
}`;

export const blueprintHud: NodeDef = {
  type: 'blueprintHud',
  label: '3D Blueprint Telemetry',
  family: 'fx',
  description:
    'Architectural 3D blueprint & real-time blob tracking HUD with X/Y/Z 0 datum axes, CAD dimension witness lines, toggleable ruler notches, orthogonal connectors, 3D wireframe cubes, and vector telemetry readouts.',
  inputs: [{ key: 'in', label: 'Picture', type: 'texture' }],
  outputs: [{ key: 'out', label: 'Picture', type: 'texture' }],
  params: [
    num('mix', 'HUD Opacity', 0, 1, 0.92),
    num('blueprintWash', 'Blueprint Wash', 0, 1, 0.35),
    select(
      'palette',
      'Drafting Palette',
      [
        ['0', 'Classic Blueprint (Cobalt)'],
        ['1', 'Technical CAD Dark'],
        ['2', 'Architectural Vellum'],
        ['3', 'Neon Telemetry'],
        ['4', 'Phosphor Radar'],
      ],
      '0',
    ),
    select(
      'trackMode',
      'Blob Track Mode',
      [
        ['0', 'Highlights'],
        ['1', 'Mass / Luma'],
        ['2', 'Edges / Contours'],
        ['3', 'Free Orbit (Loop-Safe)'],
      ],
      '0',
    ),
    num('targetCount', 'Tracked Blobs', 1, 12, 5, 1),
    num('threshold', 'Blob Threshold', 0.01, 0.7, 0.08, 0.01),
    num('follow', 'Track Smoothing', 0, 0.95, 0.45, 0.02),
    num('drift', 'Orbit Drift', 0, 1.5, 0.45, 0.05),
    toggle('showAxes', 'X / Y / Z 0 Datum Axes', true),
    num('originX', '0 Origin X', -0.45, 0.45, 0, 0.01),
    num('originY', '0 Origin Y', -0.45, 0.45, 0, 0.01),
    toggle('showDimensions', 'Dimension Lines', true),
    toggle('showNotches', 'Ruler Notches', true),
    num('notchDensity', 'Notch Density', 4, 32, 16, 1),
    select(
      'connectorMode',
      'Connectors',
      [
        ['0', 'Off'],
        ['1', 'Chain'],
        ['2', 'Closed Circuit'],
        ['3', 'Origin 0 Hub'],
        ['4', 'Orthogonal 90° CAD'],
        ['5', 'Dashed Telemetry'],
      ],
      '4',
    ),
    select(
      'boxStyle',
      'Blob Frame Style',
      [
        ['0', 'CAD Corner Brackets'],
        ['1', 'Full Bounding Box'],
        ['2', '3D Wireframe Cube'],
        ['3', 'Crosshair Reticle'],
        ['4', 'Polar Target Ring'],
        ['5', 'Off'],
      ],
      '2',
    ),
    toggle('showGrid', 'Drafting Grid', true),
    num('gridDensity', 'Grid Density', 4, 24, 10, 1),
    select(
      'showLabels',
      'Telemetry Labels',
      [
        ['0', 'Off'],
        ['1', 'X / Y / Z Coords'],
        ['2', 'W × H Dimensions'],
        ['3', 'ID + Dist from 0'],
      ],
      '1',
    ),
    num('lineWeight', 'Line Weight', 0.4, 3.5, 1.25, 0.05),
    num('boxScale', 'Frame Scale', 0.3, 2.0, 1.0, 0.05),
    num('audioPulse', 'Audio Pulse', 0, 1.5, 0.35, 0.05),
  ],
  fx: (c) => [
    {
      kind: 'custom',
      code: detect,
      mix: 1,
      params: [c.m('targetCount'), Number(c.v('trackMode')), c.m('threshold'), c.m('follow'), c.m('drift')],
    },
    {
      kind: 'custom',
      code: draw,
      mix: c.m('mix'),
      params: [
        c.m('blueprintWash'),
        Number(c.v('palette')),
        c.v('showAxes') ? 1 : 0,
        c.m('originX'),
        c.m('originY'),
        c.v('showNotches') ? 1 : 0,
        c.m('notchDensity'),
        c.v('showDimensions') ? 1 : 0,
        Number(c.v('connectorMode')),
        Number(c.v('boxStyle')),
        c.v('showGrid') ? 1 : 0,
        c.m('gridDensity'),
        Number(c.v('showLabels')),
        c.m('lineWeight'),
        c.m('boxScale'),
        c.m('audioPulse'),
      ],
    },
  ],
};
