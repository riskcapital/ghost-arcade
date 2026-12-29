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

// Pass 2: Architectural CAD Blueprint & Moving Point-to-Point Depth Dimension HUD.
// Tracks live blobs in depth space and draws X / Y / Z / XY / XYZ CAD dimension spans
// (witness extensions, double-headed arrowheads, toggleable ruler notches, and numeric
// distance readouts) moving dynamically between pairs of tracked points.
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
//  P(14u): measureAxes (0=XYZ, 1=XY, 2=X, 3=Y, 4=Z, 5=Direct)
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
fn bp_arrow_head(p: vec2f, tip: vec2f, dir: vec2f, arrLen: f32) -> f32 {
    let perp = vec2f(-dir.y, dir.x);
    let base = tip - dir * arrLen;
    let w = arrLen * 0.42;
    let d1 = bp_seg(p, tip, base + perp * w, false);
    let d2 = bp_seg(p, tip, base - perp * w, false);
    return min(d1, d2);
}
fn bp_dim_bar(p: vec2f, a: vec2f, b: vec2f, arrLen: f32, dashed: bool) -> f32 {
    let ab = b - a;
    let len = length(ab);
    if (len < 2.0) { return 1e5; }
    let dir = ab / len;
    var d = bp_seg(p, a, b, dashed);
    let al = min(arrLen, len * 0.35);
    d = min(d, bp_arrow_head(p, a, -dir, al));
    d = min(d, bp_arrow_head(p, b, dir, al));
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
    let measureAxes = clamp(i32(round(P(14u))), 0, 5);
    let audioAmt = clamp(P(15u), 0.0, 1.5);
    let pulse = 1.0 + (fft(0.08) * 0.65 + fft(0.62) * 0.35) * audioAmt;

    // 5 Architectural Palettes: [paper, primaryLine, accentLine]
    var paperCol = vec3f(0.032, 0.115, 0.285);
    var inkCol = vec3f(0.86, 0.95, 1.0);
    var accentCol = vec3f(0.24, 0.88, 1.0);
    if (pal == 1) {
        // Technical CAD Dark (SolidWorks Red/Cyan)
        paperCol = vec3f(0.035, 0.045, 0.068);
        inkCol = vec3f(0.45, 0.78, 1.0);
        accentCol = vec3f(1.0, 0.34, 0.24);
    } else if (pal == 2) {
        // Architectural Vellum
        paperCol = vec3f(0.91, 0.89, 0.84);
        inkCol = vec3f(0.1, 0.38, 0.92);
        accentCol = vec3f(0.88, 0.22, 0.14);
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
        let aMaj = (1.0 - smoothstep(0.0, max(1.0, lw * 0.8), dMaj)) * 0.2;
        let aMin = (1.0 - smoothstep(0.0, 0.9, dMin)) * 0.07;
        col = mix(col, inkCol, max(aMaj, aMin));
    }

    let notchPx = max(12.0, u.res.y / notchDens);
    let unit = max(1.0, round(u.res.y / 520.0));
    let arrLen = 8.5 * unit;
    let zDir = vec2f(0.81915, -0.57358);
    var dPrimary = 1e5;
    var dAccent = 1e5;
    var dDim = 1e5;
    var dNotch = 1e5;
    var labelHit = false;
    var labelInk = false;

    // 2. X / Y / Z Origin (0) Datum Axes + Notches + Vector Labels
    if (showAxes) {
        let relO = pt - origin;
        dDim = min(dDim, abs(relO.y));
        dDim = min(dDim, abs(relO.x));
        let zPerp = vec2f(-zDir.y, zDir.x);
        let zAlong = dot(relO, zDir);
        let zAcross = abs(dot(relO, zPerp));
        let zSpan = u.res.y * 0.42;
        if (abs(zAlong) <= zSpan && fract(abs(zAlong) / 14.0) < 0.68) {
            dDim = min(dDim, zAcross);
        }
        let rO = length(relO);
        dAccent = min(dAccent, abs(rO - 7.5 * unit));
        dPrimary = min(dPrimary, abs(rO - 3.0 * unit));

        if (showNotches) {
            let nx = abs(fract(relO.x / notchPx + 0.5) - 0.5) * notchPx;
            let ix = i32(round(relO.x / notchPx));
            let txLen = select(3.5 * unit, 7.5 * unit, (ix % 4) == 0);
            dNotch = min(dNotch, length(vec2f(nx, max(abs(relO.y) - txLen, 0.0))));

            let ny = abs(fract(relO.y / notchPx + 0.5) - 0.5) * notchPx;
            let iy = i32(round(relO.y / notchPx));
            let tyLen = select(3.5 * unit, 7.5 * unit, (iy % 4) == 0);
            dNotch = min(dNotch, length(vec2f(max(abs(relO.x) - tyLen, 0.0), ny)));

            if (abs(zAlong) <= zSpan) {
                let nz = abs(fract(zAlong / notchPx + 0.5) - 0.5) * notchPx;
                let iz = i32(round(zAlong / notchPx));
                let tzLen = select(3.0 * unit, 6.5 * unit, (iz % 4) == 0);
                dNotch = min(dNotch, length(vec2f(nz, max(zAcross - tzLen, 0.0))));
            }
        }

        let oLbl = vec2i(floor((pt - (origin + vec2f(10.0, -13.0) * unit)) / (unit * 1.15)));
        if (bp_glyph(oLbl, 0)) { labelHit = true; labelInk = true; }
        let xLbl = vec2i(floor((pt - vec2f(u.res.x - 18.0 * unit, origin.y - 12.0 * unit)) / (unit * 1.3)));
        if (bp_glyph(xLbl, 12)) { labelHit = true; labelInk = true; }
        let yLbl = vec2i(floor((pt - vec2f(origin.x + 8.0 * unit, 16.0 * unit)) / (unit * 1.3)));
        if (bp_glyph(yLbl, 13)) { labelHit = true; labelInk = true; }
        let zTip = origin + zDir * (zSpan + 10.0 * unit);
        let zLbl = vec2i(floor((pt - zTip) / (unit * 1.3)));
        if (bp_glyph(zLbl, 14)) { labelHit = true; labelInk = true; }
    }

    // 3. Gather live tracked points (center + estimated depth Z from blob scale)
    var pts: array<vec3f, 12>;
    var seen = 0;
    for (var i = 0; i < 12; i++) {
        if (i >= i32(u.res.x) || u.res.y < 3.0) { break; }
        let info = bp_region(i);
        if (info.z <= 0.005) { break; }
        if (info.z >= 0.99) { continue; }
        pts[seen] = info;
        seen++;
    }

    // 4. Draw Tracked Point Markers & Optional Frames
    for (var i = 0; i < 12; i++) {
        if (i >= seen) { break; }
        let info = pts[i];
        let c = info.xy;
        let halfW = clamp(info.z * u.res.y * 0.65, 10.0 * unit, u.res.y * 0.22);
        let halfH = halfW * 0.88;
        let pc = pt - c;
        let apc = abs(pc);
        let r = length(pc);

        // Crisp tracked point dot & crosshair
        dAccent = min(dAccent, abs(r - 3.2 * unit));
        if (boxStyle == 0) {
            // CAD Point Crosshair (cleanest for point-to-point space measurement!)
            dPrimary = min(dPrimary, max(min(apc.x, apc.y), max(apc.x, apc.y) - 9.0 * unit));
            dDim = min(dDim, abs(r - 12.0 * unit));
        } else if (boxStyle == 1) {
            // CAD Corner Brackets
            let dBox = abs(max(apc.x - halfW, apc.y - halfH));
            let cLen = min(halfW, halfH) * 0.36;
            if (apc.x > halfW - cLen || apc.y > halfH - cLen) { dPrimary = min(dPrimary, dBox); }
        } else if (boxStyle == 2) {
            // Full Bounding Box
            dPrimary = min(dPrimary, abs(max(apc.x - halfW, apc.y - halfH)));
        } else if (boxStyle == 3) {
            // 3D Isometric Wireframe Cube
            let depthOff = zDir * (halfW * 0.55);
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
        } else if (boxStyle == 4) {
            // Polar Target Ring
            dPrimary = min(dPrimary, abs(r - halfW * 0.78));
            if (abs(r - halfW * 0.78) < 4.5 * unit) { dAccent = min(dAccent, min(apc.x, apc.y)); }
        }

        // Per-point coordinate labels (Mode 2 = Point X/Y/Z, Mode 3 = ID + Dist from 0)
        if (labelMode == 2 || labelMode == 3) {
            let tagOrigin = c + vec2f(10.0 * unit, 8.0 * unit);
            let lp = vec2i(floor((pt - floor(tagOrigin)) / unit));
            if (labelMode == 2 && lp.x >= 0 && lp.x < 20 && lp.y >= 0 && lp.y < 19) {
                let relX = i32(round((c.x - origin.x) / max(u.res.y, 1.0) * 200.0));
                let relY = i32(round((origin.y - c.y) / max(u.res.y, 1.0) * 200.0));
                let relZ = i32(round((0.18 - info.z) * 480.0));
                if (lp.y < 5 && bp_axis_num(lp, 12, relX)) { labelHit = true; labelInk = true; }
                else if (lp.y >= 7 && lp.y < 12 && bp_axis_num(lp - vec2i(0, 7), 13, relY)) { labelHit = true; labelInk = true; }
                else if (lp.y >= 14 && lp.y < 19 && bp_axis_num(lp - vec2i(0, 14), 14, relZ)) { labelHit = true; labelInk = true; }
            } else if (labelMode == 3 && lp.x >= 0 && lp.x < 20 && lp.y >= 0 && lp.y < 12) {
                let dist0 = i32(round(length(c - origin)));
                if (lp.y < 5 && bp_axis_num(lp, 0, i + 1)) { labelHit = true; labelInk = true; }
                else if (lp.y >= 7 && lp.y < 12 && bp_axis_num(lp - vec2i(0, 7), 14, dist0)) { labelHit = true; labelInk = true; }
            }
        }
    }

    // 5. Moving Point-to-Point Depth-Space CAD Measurement Spans (X, Y, Z, X+Y, X+Y+Z, Direct)
    if (seen >= 1 && (showDims || connMode > 0)) {
        let pairCount = select(seen, seen - 1, connMode != 2 && connMode != 3);
        for (var i = 0; i < 12; i++) {
            if (i >= pairCount) { break; }
            var infoA = pts[i];
            var infoB = pts[(i + 1) % seen];
            if (connMode == 3) {
                // Measure every tracked point directly against Origin 0!
                infoA = vec3f(origin, 0.12);
                infoB = pts[i];
            }
            let a = infoA.xy;
            let b = infoB.xy;
            let dz = (infoB.z - infoA.z) * u.res.y * 1.45;
            let zShift = zDir * dz;
            let b3 = b + zShift;
            let elbow = vec2f(b.x, a.y);
            let dashedConn = connMode == 5;

            // Optional direct connector line between points
            if (connMode > 0 && !showDims) {
                dPrimary = min(dPrimary, bp_seg(pt, a, b, dashedConn));
            }

            if (showDims) {
                let dStep = max(8.0 * unit, notchPx * 0.55);
                let ext = 10.0 * unit;
                let wantX = measureAxes == 0 || measureAxes == 1 || measureAxes == 2;
                let wantY = measureAxes == 0 || measureAxes == 1 || measureAxes == 3;
                let wantZ = measureAxes == 0 || measureAxes == 4;
                let wantDirect = measureAxes == 5;

                // Subtle dashed chord between A and B so the pair relationship is unmistakable
                if (connMode > 0 && !wantDirect) {
                    dDim = min(dDim, bp_seg(pt, a, b, true));
                }

                // (A) Horizontal X Distance Span between A and B
                if (wantX) {
                    let ySpan = select(min(a.y, b.y) - 18.0 * unit, a.y, measureAxes == 0 || measureAxes == 1);
                    let xA = vec2f(a.x, ySpan);
                    let xB = vec2f(b.x, ySpan);
                    // Witness extension lines from A and B to the X dimension bar
                    if (measureAxes == 2) {
                        dDim = min(dDim, bp_seg(pt, a, xA - vec2f(0.0, ext * 0.5), false));
                        dDim = min(dDim, bp_seg(pt, b, xB - vec2f(0.0, ext * 0.5), false));
                    } else {
                        // Right-angle corner dot at orthogonal elbow
                        dAccent = min(dAccent, length(pt - xB) - 2.4 * unit);
                    }
                    dPrimary = min(dPrimary, bp_dim_bar(pt, xA, xB, arrLen, dashedConn));
                    if (showNotches) { dNotch = min(dNotch, bp_notched_seg(pt, xA, xB, dStep, 4.0 * unit)); }
                    if (labelMode == 1) {
                        let midX = (xA + xB) * 0.5 + vec2f(-10.0 * unit, -9.0 * unit);
                        let dxVal = i32(round(abs(b.x - a.x)));
                        if (bp_axis_num(vec2i(floor((pt - floor(midX)) / unit)), 12, dxVal)) { labelHit = true; labelInk = true; }
                    }
                }

                // (B) Vertical Y Distance Span between A and B
                if (wantY) {
                    let xSpan = select(max(a.x, b.x) + 18.0 * unit, b.x, measureAxes == 0 || measureAxes == 1);
                    let yA = vec2f(xSpan, a.y);
                    let yB = vec2f(xSpan, b.y);
                    if (measureAxes == 3) {
                        dDim = min(dDim, bp_seg(pt, a, yA + vec2f(ext * 0.5, 0.0), false));
                        dDim = min(dDim, bp_seg(pt, b, yB + vec2f(ext * 0.5, 0.0), false));
                    }
                    dPrimary = min(dPrimary, bp_dim_bar(pt, yA, yB, arrLen, dashedConn));
                    if (showNotches) { dNotch = min(dNotch, bp_notched_seg(pt, yA, yB, dStep, 4.0 * unit)); }
                    if (labelMode == 1) {
                        let midY = (yA + yB) * 0.5 + vec2f(6.0 * unit, -2.5 * unit);
                        let dyVal = i32(round(abs(b.y - a.y)));
                        if (bp_axis_num(vec2i(floor((pt - floor(midY)) / unit)), 13, dyVal)) { labelHit = true; labelInk = true; }
                    }
                }

                // (C) Depth Z Vector Span between A and B in 3D Depth Space
                if (wantZ) {
                    let zStart = select(b, a, measureAxes == 4);
                    let zEnd = zStart + zShift;
                    dAccent = min(dAccent, bp_dim_bar(pt, zStart, zEnd, arrLen * 0.9, false));
                    dDim = min(dDim, bp_seg(pt, zEnd, b3, true));
                    if (showNotches) { dNotch = min(dNotch, bp_notched_seg(pt, zStart, zEnd, dStep, 3.6 * unit)); }
                    if (labelMode == 1 && abs(dz) > 6.0) {
                        let midZ = (zStart + zEnd) * 0.5 + vec2f(5.0 * unit, -8.0 * unit);
                        let dzVal = i32(round(abs(dz)));
                        if (bp_axis_num(vec2i(floor((pt - floor(midZ)) / unit)), 14, dzVal)) { labelHit = true; labelInk = true; }
                    }
                }

                // (D) Direct 3D Diagonal Span between A and B
                if (wantDirect) {
                    dPrimary = min(dPrimary, bp_dim_bar(pt, a, b, arrLen, dashedConn));
                    if (showNotches) { dNotch = min(dNotch, bp_notched_seg(pt, a, b, dStep, 4.0 * unit)); }
                    if (labelMode == 1) {
                        let midD = (a + b) * 0.5 + vec2f(-10.0 * unit, -9.0 * unit);
                        let dVal = i32(round(length(b - a)));
                        if (bp_axis_num(vec2i(floor((pt - floor(midD)) / unit)), 14, dVal)) { labelHit = true; labelInk = true; }
                    }
                }
            }
        }
    }

    // Composite anti-aliased drafting lines with subtle audio pulse
    let aDim = (1.0 - smoothstep(-0.6, 0.65, dDim - lw * 0.36)) * 0.62 * min(pulse, 1.35);
    let aNotch = (1.0 - smoothstep(-0.55, 0.6, dNotch - lw * 0.42)) * 0.88 * min(pulse, 1.4);
    let aPrim = (1.0 - smoothstep(-0.6, 0.65, dPrimary - lw * 0.55)) * 0.96;
    let aAcc = (1.0 - smoothstep(-0.6, 0.65, dAccent - lw * 0.5)) * 0.94 * min(pulse, 1.45);

    col = mix(col, inkCol, clamp(max(aDim, aNotch * 0.9), 0.0, 1.0));
    col = mix(col, inkCol * 1.12, clamp(aPrim, 0.0, 1.0));
    col = mix(col, accentCol, clamp(aAcc, 0.0, 1.0));
    if (labelHit && labelInk) {
        col = mix(col, accentCol * 1.15 + vec3f(0.22), 0.96);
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
    select(
      'measureAxes',
      'Measure Axes',
      [
        ['0', 'X + Y + Z (Full 3D)'],
        ['1', 'X + Y (Orthogonal)'],
        ['2', 'X Only'],
        ['3', 'Y Only'],
        ['4', 'Z Depth Only'],
        ['5', 'Direct 3D Distance'],
      ],
      '0',
    ),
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
        Number(c.v('measureAxes')),
        c.m('audioPulse'),
      ],
    },
  ],
};

// ── True 3D CAD MBD Dimension Lines, Witness Bars, Arrowheads, Notches & Connectors ──

export interface BlueprintBox3D {
  center: [number, number, number];
  half: [number, number, number];
}

interface Seg3D {
  a: [number, number, number];
  b: [number, number, number];
  /** 0 = X axis (red), 1 = Y axis (green), 2 = Z axis (blue), 3 = Dimension bar + arrows, 4 = Witness / cage, 5 = Notches, 6 = Connectors, 7 = Floor grid */
  tag: number;
  /** 0 = solid, 1 = dashed */
  dashed: number;
}

function pushArrow3D(
  segs: Seg3D[],
  tip: [number, number, number],
  dir: [number, number, number],
  perp: [number, number, number],
  len: number,
  tag: number,
) {
  const bx = tip[0] - dir[0] * len;
  const by = tip[1] - dir[1] * len;
  const bz = tip[2] - dir[2] * len;
  const w = len * 0.42;
  segs.push({ a: tip, b: [bx + perp[0] * w, by + perp[1] * w, bz + perp[2] * w], tag, dashed: 0 });
  segs.push({ a: tip, b: [bx - perp[0] * w, by - perp[1] * w, bz - perp[2] * w], tag, dashed: 0 });
}

function pushNotches3D(
  segs: Seg3D[],
  a: [number, number, number],
  b: [number, number, number],
  perp: [number, number, number],
  count: number,
  tickLen: number,
  tag: number,
) {
  const n = Math.max(2, Math.min(20, Math.round(count)));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const px = a[0] + (b[0] - a[0]) * t;
    const py = a[1] + (b[1] - a[1]) * t;
    const pz = a[2] + (b[2] - a[2]) * t;
    const s = i % 4 === 0 ? tickLen * 1.45 : tickLen * 0.85;
    segs.push({
      a: [px - perp[0] * s, py - perp[1] * s, pz - perp[2] * s],
      b: [px + perp[0] * s, py + perp[1] * s, pz + perp[2] * s],
      tag,
      dashed: 0,
    });
  }
}

export function buildBlueprint3dSegments(opts: {
  boxes: BlueprintBox3D[];
  showAxes: boolean;
  origin: [number, number, number];
  showDimensions: boolean;
  showNotches: boolean;
  notchDensity: number;
  connectorMode: number;
  boxStyle: number;
  showGrid: boolean;
  gridDensity: number;
}): Seg3D[] {
  const segs: Seg3D[] = [];
  const MAX_SEGS = 480;
  const push = (s: Seg3D) => {
    if (segs.length < MAX_SEGS) segs.push(s);
  };
  const [ox, oy, oz] = opts.origin;
  const tickCount = Math.max(4, Math.min(18, Math.round(opts.notchDensity * 0.65)));

  // 1. 3D Origin (0) Datum Axes (X / Y / Z) + Arrowheads + 3D Ruler Notches
  if (opts.showAxes) {
    const span = 2.6;
    const xA: [number, number, number] = [ox - span, oy, oz];
    const xB: [number, number, number] = [ox + span, oy, oz];
    const yA: [number, number, number] = [ox, oy, oz];
    const yB: [number, number, number] = [ox, oy + span * 1.05, oz];
    const zA: [number, number, number] = [ox, oy, oz - span];
    const zB: [number, number, number] = [ox, oy, oz + span];
    push({ a: xA, b: xB, tag: 0, dashed: 0 });
    push({ a: yA, b: yB, tag: 1, dashed: 0 });
    push({ a: zA, b: zB, tag: 2, dashed: 0 });
    pushArrow3D(segs, xB, [1, 0, 0], [0, 1, 0], 0.16, 0);
    pushArrow3D(segs, yB, [0, 1, 0], [1, 0, 0], 0.16, 1);
    pushArrow3D(segs, zB, [0, 0, 1], [1, 0, 0], 0.16, 2);
    // 3D "0" Origin diamond reticle
    const r0 = 0.09;
    push({ a: [ox - r0, oy, oz], b: [ox, oy + r0, oz], tag: 3, dashed: 0 });
    push({ a: [ox, oy + r0, oz], b: [ox + r0, oy, oz], tag: 3, dashed: 0 });
    push({ a: [ox + r0, oy, oz], b: [ox, oy - r0, oz], tag: 3, dashed: 0 });
    push({ a: [ox, oy - r0, oz], b: [ox - r0, oy, oz], tag: 3, dashed: 0 });

    if (opts.showNotches) {
      pushNotches3D(segs, xA, xB, [0, 1, 0], tickCount, 0.055, 5);
      pushNotches3D(segs, yA, yB, [1, 0, 0], Math.max(4, Math.round(tickCount * 0.6)), 0.055, 5);
      pushNotches3D(segs, zA, zB, [0, 1, 0], tickCount, 0.055, 5);
    }
  }

  // 2. 3D Floor Drafting Grid (Y = 0.005)
  if (opts.showGrid) {
    const gHalf = 2.8;
    const gLines = Math.max(4, Math.min(12, Math.round(opts.gridDensity * 0.6)));
    for (let i = -gLines; i <= gLines; i++) {
      if (i === 0 && opts.showAxes) continue;
      const t = (i / gLines) * gHalf;
      push({ a: [ox + t, 0.005, oz - gHalf], b: [ox + t, 0.005, oz + gHalf], tag: 7, dashed: 0 });
      push({ a: [ox - gHalf, 0.005, oz + t], b: [ox + gHalf, 0.005, oz + t], tag: 7, dashed: 0 });
    }
  }

  // 3. Per-Object 3D Bounding Cages, SolidWorks-style MBD Witness Lines, Double-Headed Arrows & Notches
  const boxes = opts.boxes.length > 0 ? opts.boxes.slice(0, 6) : [{ center: [0, 0.95, 0] as [number, number, number], half: [0.85, 0.85, 0.85] as [number, number, number] }];
  for (let bi = 0; bi < boxes.length; bi++) {
    const { center: [cx, cy, cz], half: [hx, hy, hz] } = boxes[bi];
    const x0 = cx - hx, x1 = cx + hx;
    const y0 = cy - hy, y1 = cy + hy;
    const z0 = cz - hz, z1 = cz + hz;

    // 3D Bounding Box Cage (12 edges or corner brackets)
    if (opts.boxStyle !== 5) {
      const dashedCage = opts.boxStyle === 2 ? 1 : 0;
      if (opts.boxStyle === 0) {
        // 3D CAD Corner Brackets at all 8 corners
        const k = Math.min(hx, hy, hz) * 0.35;
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const px = cx + sx * hx, py = cy + sy * hy, pz = cz + sz * hz;
              push({ a: [px, py, pz], b: [px - sx * k, py, pz], tag: 4, dashed: 0 });
              push({ a: [px, py, pz], b: [px, py - sy * k, pz], tag: 4, dashed: 0 });
              push({ a: [px, py, pz], b: [px, py, pz - sz * k], tag: 4, dashed: 0 });
            }
          }
        }
      } else {
        // Full 12-edge 3D wireframe box
        const corners: [number, number, number][] = [
          [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
          [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1],
        ];
        const edges: [number, number][] = [
          [0, 1], [1, 2], [2, 3], [3, 0],
          [4, 5], [5, 6], [6, 7], [7, 4],
          [0, 4], [1, 5], [2, 6], [3, 7],
        ];
        for (const [e0, e1] of edges) {
          push({ a: corners[e0], b: corners[e1], tag: 4, dashed: dashedCage });
        }
      }
    }

    // 3D SolidWorks MBD Dimension Lines: Witness Extensions + Double-Headed Arrows + Optional Notches
    if (opts.showDimensions) {
      const off = Math.max(0.26, Math.min(0.65, Math.max(hx, hy, hz) * 0.36));
      const ext = 0.08;
      const arr = Math.max(0.08, Math.min(0.16, Math.min(hx, hy, hz) * 0.16));

      // (A) Bottom-Front X Width Dimension Bar (offset +Z)
      const zBar = z1 + off;
      const xBarA: [number, number, number] = [x0, y0, zBar];
      const xBarB: [number, number, number] = [x1, y0, zBar];
      push({ a: [x0, y0, z1 + 0.02], b: [x0, y0, zBar + ext], tag: 4, dashed: 0 });
      push({ a: [x1, y0, z1 + 0.02], b: [x1, y0, zBar + ext], tag: 4, dashed: 0 });
      push({ a: xBarA, b: xBarB, tag: 3, dashed: 0 });
      pushArrow3D(segs, xBarA, [-1, 0, 0], [0, 0, 1], arr, 3);
      pushArrow3D(segs, xBarB, [1, 0, 0], [0, 0, 1], arr, 3);
      if (opts.showNotches) pushNotches3D(segs, xBarA, xBarB, [0, 1, 0], 8, 0.04, 5);

      // (B) Bottom-Right Z Depth Dimension Bar (offset +X)
      const xBar = x1 + off;
      const zBarA: [number, number, number] = [xBar, y0, z0];
      const zBarB: [number, number, number] = [xBar, y0, z1];
      push({ a: [x1 + 0.02, y0, z0], b: [xBar + ext, y0, z0], tag: 4, dashed: 0 });
      push({ a: [x1 + 0.02, y0, z1], b: [xBar + ext, y0, z1], tag: 4, dashed: 0 });
      push({ a: zBarA, b: zBarB, tag: 3, dashed: 0 });
      pushArrow3D(segs, zBarA, [0, 0, -1], [1, 0, 0], arr, 3);
      pushArrow3D(segs, zBarB, [0, 0, 1], [1, 0, 0], arr, 3);
      if (opts.showNotches) pushNotches3D(segs, zBarA, zBarB, [0, 1, 0], 8, 0.04, 5);

      // (C) Front-Left Y Height Dimension Bar (offset -X)
      const xLeft = x0 - off;
      const yBarA: [number, number, number] = [xLeft, y0, z1];
      const yBarB: [number, number, number] = [xLeft, y1, z1];
      push({ a: [x0 - 0.02, y0, z1], b: [xLeft - ext, y0, z1], tag: 4, dashed: 0 });
      push({ a: [x0 - 0.02, y1, z1], b: [xLeft - ext, y1, z1], tag: 4, dashed: 0 });
      push({ a: yBarA, b: yBarB, tag: 3, dashed: 0 });
      pushArrow3D(segs, yBarA, [0, -1, 0], [1, 0, 0], arr, 3);
      pushArrow3D(segs, yBarB, [0, 1, 0], [1, 0, 0], arr, 3);
      if (opts.showNotches) pushNotches3D(segs, yBarA, yBarB, [1, 0, 0], 8, 0.04, 5);

      // (D) Top-Back Secondary X Dimension Callout (offset +Y, just like SolidWorks MBD!)
      const yTop = y1 + off * 0.85;
      const topA: [number, number, number] = [x0, yTop, z0];
      const topB: [number, number, number] = [x1, yTop, z0];
      push({ a: [x0, y1 + 0.02, z0], b: [x0, yTop + ext, z0], tag: 4, dashed: 0 });
      push({ a: [x1, y1 + 0.02, z0], b: [x1, yTop + ext, z0], tag: 4, dashed: 0 });
      push({ a: topA, b: topB, tag: 3, dashed: 0 });
      pushArrow3D(segs, topA, [-1, 0, 0], [0, 1, 0], arr * 0.85, 3);
      pushArrow3D(segs, topB, [1, 0, 0], [0, 1, 0], arr * 0.85, 3);

      // (E) Angled Radius/Center Leader Callout Arrow
      const leadTip: [number, number, number] = [cx, y1, cz];
      const leadElbow: [number, number, number] = [cx + hx * 0.65, y1 + off * 0.72, cz + hz * 0.35];
      const leadEnd: [number, number, number] = [leadElbow[0] + 0.35, leadElbow[1], leadElbow[2]];
      push({ a: leadTip, b: leadElbow, tag: 3, dashed: 0 });
      push({ a: leadElbow, b: leadEnd, tag: 3, dashed: 0 });
      const ldx = leadTip[0] - leadElbow[0], ldy = leadTip[1] - leadElbow[1], ldz = leadTip[2] - leadElbow[2];
      const lLen = Math.max(1e-4, Math.hypot(ldx, ldy, ldz));
      pushArrow3D(segs, leadTip, [ldx / lLen, ldy / lLen, ldz / lLen], [0, 0, 1], arr * 0.85, 3);
    }

    // 4. 3D Connectors (between objects or back to Origin 0)
    if (opts.connectorMode > 0) {
      if (opts.connectorMode === 3) {
        // Origin 0 Hub
        push({ a: [ox, oy, oz], b: [cx, cy, cz], tag: 6, dashed: 1 });
      } else if (bi > 0) {
        const prev = boxes[bi - 1].center;
        if (opts.connectorMode === 4) {
          // 3D Orthogonal X -> Y -> Z Manhattan CAD routing
          const e1: [number, number, number] = [cx, prev[1], prev[2]];
          const e2: [number, number, number] = [cx, cy, prev[2]];
          push({ a: prev, b: e1, tag: 6, dashed: 0 });
          push({ a: e1, b: e2, tag: 6, dashed: 0 });
          push({ a: e2, b: [cx, cy, cz], tag: 6, dashed: 0 });
        } else {
          push({ a: prev, b: [cx, cy, cz], tag: 6, dashed: opts.connectorMode === 5 ? 1 : 0 });
        }
      }
    }
  }
  if (opts.connectorMode === 2 && boxes.length > 2) {
    push({ a: boxes[boxes.length - 1].center, b: boxes[0].center, tag: 6, dashed: 0 });
  }

  return segs.slice(0, MAX_SEGS);
}

export function buildBlueprint3dHelpers(opts: {
  segs: Seg3D[];
  palette: number;
}): string {
  const count = Math.max(1, opts.segs.length);
  const segList =
    opts.segs.length > 0
      ? opts.segs
      : [{ a: [0, 0, 0] as [number, number, number], b: [0, 0.001, 0] as [number, number, number], tag: 4, dashed: 0 }];
  const arrA = segList
    .map((s) => `vec4f(${s.a[0].toFixed(3)},${s.a[1].toFixed(3)},${s.a[2].toFixed(3)},${s.tag}.0)`)
    .join(',');
  const arrB = segList
    .map((s) => `vec4f(${s.b[0].toFixed(3)},${s.b[1].toFixed(3)},${s.b[2].toFixed(3)},${s.dashed}.0)`)
    .join(',');
  const pal = Math.max(0, Math.min(4, Math.round(opts.palette)));

  return `
const BP3_COUNT: u32 = ${count}u;
const BP3_A = array<vec4f, ${count}>(${arrA});
const BP3_B = array<vec4f, ${count}>(${arrB});

fn bp3_palette(tag: i32) -> vec3f {
    // 0=X(red), 1=Y(green), 2=Z(blue), 3=Dim+Arrows, 4=Witness/Cage, 5=Notches, 6=Connectors, 7=Grid
    if (tag == 0) { return vec3f(1.0, 0.24, 0.22); }
    if (tag == 1) { return vec3f(0.18, 0.94, 0.42); }
    if (tag == 2) { return vec3f(0.24, 0.56, 1.0); }
    let pal = ${pal};
    var dimCol = vec3f(0.26, 0.88, 1.0);
    var cageCol = vec3f(0.84, 0.95, 1.0);
    var notchCol = vec3f(0.45, 0.96, 1.0);
    var connCol = vec3f(1.0, 0.68, 0.22);
    var gridCol = vec3f(0.18, 0.44, 0.78);
    if (pal == 1) {
        // SolidWorks / Technical CAD Red + Cobalt
        dimCol = vec3f(1.0, 0.26, 0.22);
        cageCol = vec3f(0.28, 0.68, 1.0);
        notchCol = vec3f(1.0, 0.68, 0.2);
        connCol = vec3f(0.24, 0.92, 0.68);
        gridCol = vec3f(0.2, 0.3, 0.48);
    } else if (pal == 2) {
        // Vellum / SolidWorks Blue & Crimson
        dimCol = vec3f(0.12, 0.42, 0.98);
        cageCol = vec3f(0.2, 0.52, 0.95);
        notchCol = vec3f(0.92, 0.22, 0.16);
        connCol = vec3f(0.1, 0.72, 0.42);
        gridCol = vec3f(0.35, 0.48, 0.68);
    } else if (pal == 3) {
        // Neon Telemetry
        dimCol = vec3f(0.16, 0.98, 0.94);
        cageCol = vec3f(1.0, 0.24, 0.68);
        notchCol = vec3f(0.98, 0.94, 0.24);
        connCol = vec3f(0.54, 0.42, 1.0);
        gridCol = vec3f(0.14, 0.34, 0.46);
    } else if (pal == 4) {
        // Phosphor Radar
        dimCol = vec3f(0.32, 1.0, 0.56);
        cageCol = vec3f(0.22, 0.82, 0.45);
        notchCol = vec3f(0.86, 1.0, 0.34);
        connCol = vec3f(0.45, 1.0, 0.82);
        gridCol = vec3f(0.1, 0.36, 0.2);
    }
    if (tag == 3) { return dimCol; }
    if (tag == 4) { return cageCol; }
    if (tag == 5) { return notchCol; }
    if (tag == 6) { return connCol; }
    return gridCol;
}
`;
}

export function buildBlueprint3dStrandWgsl(opts: {
  lineWeight: number;
  audioPulse: number;
  opacity: number;
}): string {
  const radius = Math.max(0.0025, Math.min(0.024, 0.0048 * opts.lineWeight));
  const pulseAmt = Math.max(0, Math.min(1.5, opts.audioPulse));
  const op = Math.max(0.05, Math.min(1.0, opts.opacity));
  return `
let bp_i = min(strip, BP3_COUNT - 1u);
let bp_a4 = BP3_A[bp_i];
let bp_b4 = BP3_B[bp_i];
let bp_tag = i32(round(bp_a4.w));
let bp_dashed = bp_b4.w > 0.5;
let bp_seg = bp_b4.xyz - bp_a4.xyz;
let bp_len = max(length(bp_seg), 1e-4);
var bp_pos = mix(bp_a4.xyz, bp_b4.xyz, t);
let bp_dir = bp_seg / bp_len;
let bp_beat = 1.0 + (0.48 * u.audio.y + 0.55 * kick()) * ${pulseAmt.toFixed(3)};
var bp_r = ${radius.toFixed(5)};
if (bp_tag == 7) { bp_r *= 0.48; }
else if (bp_tag == 4) { bp_r *= 0.82; }
else if (bp_tag == 3 || bp_tag <= 2) { bp_r *= 1.25; }
if (bp_dashed && fract(t * max(2.0, bp_len * 7.0)) > 0.55) {
    bp_r *= 0.01;
}
if (strip >= BP3_COUNT) {
    bp_pos = vec3f(0.0, -99.0, 0.0);
    bp_r = 0.0001;
}
let bp_col = bp3_palette(bp_tag);
let bp_bright = select(1.9, 0.62, bp_tag == 7) * bp_beat * ${op.toFixed(3)};
s.root = bp_a4.xyz;
s.p = bp_pos;
s.dir = bp_dir;
s.radius = bp_r;
s.flat = 0.05;
s.glow = bp_col * bp_bright;
`;
}

function parseBlueprintCageSegs(c: Parameters<NonNullable<NodeDef['shape']>>[0]): Seg3D[] {
  let boxes: BlueprintBox3D[] = [];
  try {
    const parsed = JSON.parse(String(c.v('boxesJson') || '[]'));
    if (Array.isArray(parsed)) boxes = parsed;
  } catch {
    boxes = [];
  }
  return buildBlueprint3dSegments({
    boxes,
    showAxes: Boolean(c.v('showAxes')),
    origin: [Number(c.v('originX') ?? 0), Number(c.v('originY') ?? 0.05), 0],
    showDimensions: Boolean(c.v('showDimensions')),
    showNotches: Boolean(c.v('showNotches')),
    notchDensity: Number(c.v('notchDensity') ?? 16),
    connectorMode: Number(c.v('connectorMode') ?? 4),
    boxStyle: Number(c.v('boxStyle') ?? 2),
    showGrid: Boolean(c.v('showGrid')),
    gridDensity: Number(c.v('gridDensity') ?? 10),
  });
}

export const blueprintCage3d: NodeDef = {
  type: 'blueprintCage3d',
  label: '3D CAD Dimension Cage',
  family: 'form',
  description:
    'True 3D SolidWorks-style CAD MBD dimension lines, witness extensions, double-headed arrowheads, 0 datum triad, notches, and 3D connectors orbiting in real 3D space.',
  inputs: [],
  outputs: [{ key: 'out', label: 'CAD Lines', type: 'strands' }],
  params: [
    { key: 'boxesJson', label: 'Boxes JSON', kind: 'text', default: '[]' },
    select('palette', 'Palette', [['0', 'Blueprint'], ['1', 'CAD Red/Blue'], ['2', 'Vellum'], ['3', 'Neon'], ['4', 'Radar']], '1'),
    toggle('showAxes', 'X/Y/Z 0 Axes', true),
    num('originX', 'Origin X', -2, 2, 0, 0.05),
    num('originY', 'Origin Y', 0, 2, 0.05, 0.05),
    toggle('showDimensions', 'Dimension Lines', true),
    toggle('showNotches', '3D Notches', true),
    num('notchDensity', 'Notch Density', 4, 32, 16, 1),
    select('connectorMode', 'Connectors', [['0', 'Off'], ['1', 'Chain'], ['2', 'Closed'], ['3', '0 Hub'], ['4', 'Ortho 3D'], ['5', 'Dashed']], '4'),
    select('boxStyle', 'Box Style', [['0', 'Corners'], ['1', 'Full Box'], ['2', 'Dashed Box'], ['3', 'Full Box'], ['4', 'Full Box'], ['5', 'Off']], '2'),
    toggle('showGrid', '3D Floor Grid', true),
    num('gridDensity', 'Grid Density', 4, 24, 10, 1),
    num('lineWeight', 'Line Weight', 0.4, 3.5, 1.25, 0.05),
    num('audioPulse', 'Audio Pulse', 0, 1.5, 0.35, 0.05),
    num('mix', 'Opacity', 0.05, 1, 0.92, 0.02),
  ],
  shape: (c) => {
    const segs = parseBlueprintCageSegs(c);
    return {
      kind: 'strip',
      maxStrips: Math.max(1, segs.length),
      steps: 12,
      lanes: 5,
      castsShadow: false,
    };
  },
  helpers: (c) =>
    buildBlueprint3dHelpers({
      segs: parseBlueprintCageSegs(c),
      palette: Number(c.v('palette') ?? 1),
    }),
  strand: (c) =>
    buildBlueprint3dStrandWgsl({
      lineWeight: Number(c.v('lineWeight') ?? 1.25),
      audioPulse: Number(c.v('audioPulse') ?? 0.35),
      opacity: Number(c.v('mix') ?? 0.92),
    }),
};

