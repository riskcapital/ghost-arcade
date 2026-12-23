/**
 * Frontier 3D GPU Generators:
 *   1. `fractal3d`     — 3D Fractals & Mathematical Worlds (Menger Sponge, Mandelbulb,
 *                         Apollonian Gasket, Hyperbolic Tessellation, Escher Megastructure)
 *   2. `terrainOcean`  — Seamless continuous 3D Procedural Terrain & Gerstner Storm Ocean
 *                         (Gerstner Ocean, Alpine Ridges, Wind Dunes, Hexagonal Basalt, Lunar Craters)
 *   3. `organicGrowth` — Procedural 3D L-System & Branching Biology
 *                         (Deep-Sea Coral, Bioluminescent Mycelium, Sculpture Tree, Ice Dendrite, 3D Lightning)
 *
 * Every moving term uses `loopSpin(...)` so all three generators are 100% loop-exact
 * and unlock exact Perfect Loop video export in both Studio and 3D Specter Creator.
 */
import type { EmitContext, NodeDef, ParamDef } from './nodes';
import {
  buildLightPaintHelpers,
  buildLightPaintParticlesWgsl,
  buildLightPaintStrandWgsl,
  LIGHT_PAINT_BRUSH_OPTIONS,
  makeLightPaintPreset,
  parseLightPaintStrokes,
  serializeLightPaintStrokes,
  type LightPaintAnimMode,
  type LightPaintBrushStyle,
} from '../lightPaint3d';

const num = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({
  key,
  label,
  kind: 'number',
  min,
  max,
  step,
  default: def,
});
const int = (key: string, label: string, min: number, max: number, def: number): ParamDef => ({
  key,
  label,
  kind: 'int',
  min,
  max,
  step: 1,
  default: def,
});
const select = (key: string, label: string, options: Array<[string, string]>, def?: string): ParamDef => ({
  key,
  label,
  kind: 'select',
  default: def ?? options[0][0],
  options: options.map(([value, l]) => ({ value, label: l })),
});
const color = (key: string, label: string, def: [number, number, number]): ParamDef => ({
  key,
  label,
  kind: 'color',
  default: def,
});

function fractalHelpers(): string {
  return `
fn frontier_rot_y(p: vec3f, a: f32) -> vec3f {
    let c = cos(a); let s = sin(a);
    return vec3f(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}
fn frontier_rot_x(p: vec3f, a: f32) -> vec3f {
    let c = cos(a); let s = sin(a);
    return vec3f(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
}
fn frontier_menger_alive(ix: i32, iy: i32, iz: i32) -> bool {
    var x = ix; var y = iy; var z = iz;
    for (var lv = 0; lv < 3; lv++) {
        let mx = x % 3; let my = y % 3; let mz = z % 3;
        let mid = i32(mx == 1) + i32(my == 1) + i32(mz == 1);
        if (mid >= 2) { return false; }
        x = x / 3; y = y / 3; z = z / 3;
    }
    return true;
}
`;
}

function terrainHelpers(): string {
  return `
fn frontier_hash2(p: vec2f) -> f32 {
    let q = fract(p * vec2f(123.34, 456.21));
    let d = dot(q, q + 34.45);
    return fract(q.x * q.y + d);
}
fn frontier_vnoise2(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = frontier_hash2(i);
    let b = frontier_hash2(i + vec2f(1.0, 0.0));
    let c = frontier_hash2(i + vec2f(0.0, 1.0));
    let d = frontier_hash2(i + vec2f(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
fn frontier_ridged(p_in: vec2f) -> f32 {
    var p = p_in;
    var sum = 0.0;
    var amp = 0.55;
    var weight = 1.0;
    for (var i = 0; i < 4; i++) {
        let n = 1.0 - abs(frontier_vnoise2(p) * 2.0 - 1.0);
        let sq = n * n * weight;
        weight = clamp(sq * 1.8, 0.15, 1.0);
        sum += sq * amp;
        p = mat2x2f(1.62, -1.21, 1.21, 1.62) * p + vec2f(4.3, 1.7);
        amp *= 0.48;
    }
    return sum;
}
fn frontier_hex_cell(p: vec2f) -> vec2f {
    let s = vec2f(1.0, 1.7320508);
    let h = s * 0.5;
    let a = p - s * floor(p / s + 0.5);
    let b = (p - h) - s * floor((p - h) / s + 0.5);
    let gv = select(b, a, dot(a, a) < dot(b, b));
    return p - gv;
}
`;
}

function fractalBlockWgsl(c: EmitContext): string {
  const preset = String(c.v('preset') || 'menger');
  const power = c.n('power');
  const scale = c.n('scale');
  const fold = c.n('fold');
  const speed = c.n('speed');
  const glowCol = c.col('glowColor');
  const glowStr = c.n('glowStrength');
  const drive = c.n('audioDrive');

  const common = `
    let total = max(f32(u.stripCount), 1.0);
    let fi = f32(index);
    let frac = fi / total;
    let spd = ${speed};
    let ph = loopSpin(spd);
    let ph2 = loopSpin(spd * 2.0);
    let beat = min(1.5, ${drive} * (0.45 * u.audio.y + 0.55 * kick() + 0.35 * u.strain));
    let hi = min(1.5, ${drive} * (0.6 * u.audio.w + 0.45 * snare()));
    let sc = ${scale};
    let fl = ${fold};
    let pwr = ${power};
  `;

  if (preset === 'mandelbulb') {
    return `${common}
    // Fibonacci sphere directions converged onto a 3D Mandelbulb shell (loop-exact breathing power).
    let golden = 2.39996323;
    let y0 = 1.0 - 2.0 * (fi + 0.5) / total;
    let r_xy = sqrt(max(1.0 - y0 * y0, 0.0));
    let theta0 = fi * golden + ph * 0.5;
    let dir = vec3f(cos(theta0) * r_xy, y0, sin(theta0) * r_xy);
    let n_pow = max(2.5, pwr + sin(ph) * fl * 1.4 + beat * 0.6);
    // Radial binary search for the Mandelbulb boundary along dir.
    var rad = 0.92;
    var step_r = 0.42;
    var trap = 1e3;
    for (var s_it = 0; s_it < 6; s_it++) {
        let c0 = dir * rad;
        var z = c0;
        var escaped = false;
        var min_d = 1e3;
        for (var it = 0; it < 5; it++) {
            let zr = length(z);
            min_d = min(min_d, zr);
            if (zr > 2.0) { escaped = true; break; }
            let inv_r = 1.0 / max(zr, 1e-4);
            let th = acos(clamp(z.y * inv_r, -1.0, 1.0)) * n_pow;
            let ph_z = atan2(z.z, z.x) * n_pow + ph * fl * 0.35;
            let rp = pow(max(zr, 1e-4), n_pow);
            z = c0 + rp * vec3f(sin(th) * cos(ph_z), cos(th), sin(th) * sin(ph_z));
        }
        trap = min_d;
        rad += select(step_r, -step_r, escaped);
        step_r *= 0.52;
    }
    var pos = frontier_rot_y(dir * rad * sc, ph * 0.5);
    pos = frontier_rot_x(pos, sin(ph) * 0.22 * fl);
    let cell = (0.045 + 0.065 * (1.0 - clamp(trap, 0.0, 1.0))) * sc * (0.9 + 0.28 * beat);
    b.center = pos + vec3f(0.0, 1.15, 0.0);
    b.size = vec3f(cell, cell * (0.7 + 0.6 * hashU(index * 7u + 1u)), cell);
    b.rotation = vec3f(atan2(pos.y, length(pos.xz) + 1e-4), atan2(pos.x, pos.z) + ph * 0.5, trap * 3.14);
    b.glow = ${glowCol} * ${glowStr} * (0.18 + 1.35 * pow(1.0 - clamp(trap * 0.75, 0.0, 1.0), 2.5) + 0.5 * hi);
    b.root = vec3f(0.0, 1.15, 0.0);`;
  }

  if (preset === 'apollonian') {
    return `${common}
    // 3D Kleinian / Apollonian sphere-inversion gasket folding blocks into nested cathedral arches.
    let side = max(floor(pow(total, 0.3333333)), 4.0);
    let su = u32(side);
    let ix = f32(index % su) / max(side - 1.0, 1.0) * 2.0 - 1.0;
    let iy = f32((index / su) % su) / max(side - 1.0, 1.0) * 2.0 - 1.0;
    let iz = f32((index / (su * su)) % su) / max(side - 1.0, 1.0) * 2.0 - 1.0;
    var p = vec3f(ix, iy, iz) * 1.45;
    let fold_k = 1.05 + 0.22 * sin(ph) * fl + beat * 0.14;
    var orb = 0.0;
    var sc_acc = 1.0;
    for (var it = 0; it < 4; it++) {
        p = -1.0 + 2.0 * fract(0.5 * p + 0.5);
        let r2 = max(dot(p, p), 0.14);
        let k = fold_k / r2;
        p *= k;
        sc_acc *= k;
        orb += clamp(1.0 / (r2 + 0.2), 0.0, 2.0);
    }
    p = clamp(p / max(sc_acc * 0.22, 0.65), vec3f(-2.4), vec3f(2.4));
    p = frontier_rot_y(p, ph * 0.5);
    let s_cell = clamp(0.055 + 0.12 / (1.0 + orb * 0.4), 0.028, 0.16) * sc;
    b.center = p * sc * 0.72 + vec3f(0.0, 1.25, 0.0);
    b.size = vec3f(s_cell, s_cell * (1.1 + 0.4 * sin(orb + ph)), s_cell);
    b.rotation = vec3f(p.z * fl * 0.45, ph * 0.5 + orb * 0.5, p.x * fl * 0.45);
    b.glow = ${glowCol} * ${glowStr} * (0.12 + 0.9 * smoothstep(2.2, 5.2, orb) + 0.45 * beat);
    b.root = vec3f(0.0, 1.25, 0.0);`;
  }

  if (preset === 'hyperbolic') {
    return `${common}
    // Non-Euclidean Poincare-ball hyperbolic honeycomb tessellation curving toward an infinite horizon.
    let rings = 14.0;
    let r_idx = floor(frac * rings);
    let r_norm = (r_idx + 0.5) / rings;
    let in_ring = fract(frac * rings);
    let petals = max(6.0, floor(6.0 + r_idx * (3.0 + pwr * 0.5)));
    let cell_a = floor(in_ring * petals) / petals * TAU + r_idx * 0.27 + ph * 0.5 * select(1.0, -1.0, (u32(r_idx) & 1u) == 1u);
    let h_rad = tanh(r_norm * (1.65 + 0.35 * sin(ph) * fl)) * 1.95 * sc;
    let curl_y = (r_norm * r_norm * 1.15 - 0.35) * sc + 0.18 * sin(cell_a * 4.0 - ph2) * (0.4 + beat);
    let scale_h = (1.0 - r_norm * 0.72) * 0.17 * sc;
    var pos = vec3f(cos(cell_a) * h_rad, curl_y, sin(cell_a) * h_rad);
    pos = frontier_rot_x(pos, 0.28 * sin(ph) * fl);
    b.center = pos + vec3f(0.0, 1.1, 0.0);
    b.size = vec3f(scale_h * 1.35, scale_h * (0.42 + 0.9 * (1.0 - r_norm)), scale_h * 0.85);
    b.rotation = vec3f(r_norm * 0.7 * fl, -cell_a + PI * 0.5, sin(ph + r_norm * 4.0) * 0.25);
    b.glow = ${glowCol} * ${glowStr} * (0.12 + pow(r_norm, 2.2) * 1.15 + 0.5 * pow(0.5 + 0.5 * sin(r_norm * 12.0 - ph2), 4.0) * (0.6 + hi));
    b.root = vec3f(0.0, 1.1, 0.0);`;
  }

  if (preset === 'megastructure') {
    return `${common}
    // Brutalist Dyson-ring & impossible Escher monolith corridors with warm glowing architectural slits.
    let segs = 32u;
    let ring = index / segs;
    let seg = index % segs;
    let ang = (f32(seg) / f32(segs)) * TAU + ph * 0.25 * select(1.0, -1.0, (ring & 1u) == 1u);
    let tier = f32(ring % 8u) - 3.5;
    let arm = f32((ring / 8u) % 4u);
    let base_r = (0.85 + arm * 0.42 + 0.18 * sin(f32(seg) * 0.75 + ph) * fl) * sc;
    let step_y = tier * 0.36 * sc + 0.16 * sin(ang * 3.0 + ph) * sc;
    let h_blk = (0.08 + 0.28 * hashU(index * 13u + 3u)) * sc * (1.0 + 0.25 * beat);
    let w_blk = (0.06 + 0.16 * hashU(index * 17u + 7u)) * sc;
    let d_blk = (0.08 + 0.24 * hashU(index * 23u + 11u)) * sc;
    var pos = vec3f(cos(ang) * base_r, step_y, sin(ang) * base_r);
    pos = frontier_rot_x(pos, 0.22 * fl);
    let slit = step(0.82, hashU(index * 29u + 5u));
    b.center = pos + vec3f(0.0, 1.25, 0.0);
    b.size = vec3f(w_blk, h_blk, d_blk);
    b.rotation = vec3f(0.0, -ang + select(0.0, PI * 0.5, (index & 3u) == 0u), 0.15 * sin(ph + arm));
    b.glow = ${glowCol} * ${glowStr} * (slit * (0.95 + 1.1 * hi) + 0.08 * beat);
    b.root = vec3f(0.0, 1.25, 0.0);`;
  }

  // Default: 'menger' — 3D Recursive Menger Sponge Cathedral
  return `${common}
    // Level-3 recursive Menger Sponge (27x27x27 carved cathedral lattice, deterministic dense sampling).
    let g_n = 9;
    let g_tot = 729u;
    let cell_id = (index * 37u + 11u) % g_tot;
    let ix = i32(cell_id % 9u);
    let iy = i32((cell_id / 9u) % 9u);
    let iz = i32((cell_id / 81u) % 9u);
    let sub = index / g_tot;
    let alive = frontier_menger_alive(ix, iy, iz);
    var p = (vec3f(f32(ix), f32(iy), f32(iz)) / 4.0 - 1.0) * 1.15 * sc;
    // Place carved-out indices onto an outer orbital halo of fractal satellites so zero blocks are wasted.
    if (!alive) {
        let a = fi * 2.399963 + ph * 0.5;
        let elev = (hashU(index * 19u + 3u) * 2.0 - 1.0) * 1.25 * sc;
        let r_o = (1.52 + 0.35 * hashU(index * 23u + 7u)) * sc;
        p = vec3f(cos(a) * r_o, elev, sin(a) * r_o);
    } else if (sub > 0u) {
        let off = (vec3f(hashU(index * 5u + 1u), hashU(index * 7u + 2u), hashU(index * 11u + 3u)) - 0.5) * 0.16 * sc;
        p += off;
    }
    let breathe = 1.0 + 0.12 * sin(ph + length(p) * 1.8) * fl + 0.16 * beat;
    p = frontier_rot_y(p * breathe, ph * 0.5);
    p = frontier_rot_x(p, sin(ph) * 0.25 * fl);
    let voxel = select(0.042, 0.125 / (1.0 + f32(sub) * 0.55), alive) * sc;
    let core_prox = exp(-length(p) * 1.25);
    b.center = p + vec3f(0.0, 1.2, 0.0);
    b.size = vec3f(voxel);
    b.rotation = vec3f(sin(ph) * 0.25 * fl, ph * 0.5, select(fi * 0.1, 0.0, alive));
    b.glow = ${glowCol} * ${glowStr} * (0.06 + core_prox * (1.2 + 1.1 * beat) + select(0.45, 0.0, alive) * (0.4 + hi));
    b.root = vec3f(0.0, 1.2, 0.0);`;
}

function terrainStrandWgsl(c: EmitContext): string {
  const preset = String(c.v('preset') || 'ocean');
  const width = c.n('width');
  const depth = c.n('depth');
  const height = c.n('height');
  const freq = c.n('frequency');
  const speed = c.n('speed');
  const crestCol = c.col('crestColor');
  const crestGlow = c.n('crestGlow');
  const drive = c.n('audioDrive');

  const common = `
    let n_strips = max(f32(u.stripCount), 1.0);
    let v_grid = (f32(strip) + panelV) / n_strips;
    let u_grid = t;
    let x0 = (u_grid - 0.5) * ${width};
    let z0 = (v_grid - 0.5) * ${depth};
    let spd = ${speed};
    let ph = loopSpin(spd);
    let ph2 = loopSpin(spd * 2.0);
    let h_amp = ${height};
    let fq = ${freq};
    let beat = min(1.5, ${drive} * (0.5 * u.audio.y + 0.55 * kick() + 0.3 * u.strain));
    let hi = min(1.5, ${drive} * (0.55 * u.audio.w + 0.45 * snare()));
    let xz = vec2f(x0, z0);
  `;

  if (preset === 'mountains') {
    return `${common}
    let ridge_a = frontier_ridged(xz * 0.38 * fq + vec2f(cos(ph) * 0.12, sin(ph) * 0.12));
    let ridge_b = frontier_ridged(xz * 0.85 * fq + vec2f(4.2, -2.7));
    let bowl = 1.0 - smoothstep(0.65, 1.05, length(vec2f(u_grid - 0.5, v_grid - 0.5)) * 2.0);
    let elev = (ridge_a * 0.78 + ridge_b * 0.34) * h_amp * (0.75 + 0.35 * bowl) * (1.0 + 0.16 * beat);
    let snow = smoothstep(h_amp * 0.52, h_amp * 0.98, elev);
    s.root = vec3f(0.0, 0.0, 0.0);
    s.p = vec3f(x0, elev - 0.35, z0);
    s.dir = vec3f(0.0, 1.0, 0.0);
    s.glow = ${crestCol} * ${crestGlow} * (snow * (0.55 + 0.85 * hi) + 0.04);`;
  }

  if (preset === 'dunes') {
    return `${common}
    let w1 = sin(x0 * 0.85 * fq + sin(z0 * 0.42 * fq) * 1.65 + ph * 0.5);
    let sharp = pow(0.5 + 0.5 * w1, 2.2) - 0.35;
    let w2 = sin((x0 * 0.45 + z0 * 0.75) * 1.4 * fq - ph) * 0.25;
    let ripples = sin((x0 * 4.8 + z0 * 1.9) * fq + ph2) * 0.032;
    let elev = (sharp * 0.92 + w2 + ripples) * h_amp * (1.0 + 0.14 * beat);
    let rim = pow(clamp(0.5 + 0.5 * w1, 0.0, 1.0), 5.0);
    s.root = vec3f(0.0, 0.0, 0.0);
    s.p = vec3f(x0, elev + 0.1, z0);
    s.dir = vec3f(0.0, 1.0, 0.0);
    s.glow = ${crestCol} * ${crestGlow} * (rim * (0.65 + 0.75 * hi) + 0.03);`;
  }

  if (preset === 'basalt') {
    return `${common}
    let hex_c = frontier_hex_cell(xz * 1.15 * fq);
    let n_col = frontier_ridged(hex_c * 0.45 + vec2f(1.3, 2.7));
    let step_h = floor(n_col * 7.0) / 7.0;
    let pulse = 0.08 * sin(length(hex_c) * 1.4 - ph2) * (0.4 + beat);
    let dist_edge = length(xz * 1.15 * fq - hex_c);
    let crack = smoothstep(0.36, 0.52, dist_edge);
    let elev = (step_h + pulse) * h_amp - crack * 0.12 * h_amp;
    s.root = vec3f(0.0, 0.0, 0.0);
    s.p = vec3f(x0, elev - 0.2, z0);
    s.dir = vec3f(0.0, 1.0, 0.0);
    s.glow = ${crestCol} * ${crestGlow} * (crack * (0.95 + 1.1 * beat) + 0.06 * step_h);`;
  }

  if (preset === 'lunar') {
    return `${common}
    var elev = (frontier_vnoise2(xz * 0.55 * fq) - 0.5) * 0.35 * h_amp;
    var rim_glow = 0.0;
    // 5 deterministic multi-scale impact craters with raised rims and central rebound peaks.
    let c0 = vec2f(-1.2, 0.8); let c1 = vec2f(1.5, -0.6); let c2 = vec2f(0.2, 1.8);
    let c3 = vec2f(-1.8, -1.5); let c4 = vec2f(0.6, 0.1);
    let cs = array<vec3f, 5>(
      vec3f(c0.x, c0.y, 1.35), vec3f(c1.x, c1.y, 1.65), vec3f(c2.x, c2.y, 0.95),
      vec3f(c3.x, c3.y, 1.15), vec3f(c4.x, c4.y, 0.72)
    );
    for (var ci = 0; ci < 5; ci++) {
        let d = length(xz - cs[ci].xy) / max(cs[ci].z, 0.2);
        let bowl = -smoothstep(0.95, 0.12, d) * 0.52;
        let rim = exp(-pow((d - 0.92) * 4.5, 2.0)) * 0.36;
        let peak = exp(-d * d * 24.0) * 0.22;
        elev += (bowl + rim + peak) * h_amp;
        rim_glow += rim * (0.8 + 0.6 * sin(ph + f32(ci) * 1.4));
    }
    elev += 0.04 * sin(length(xz) * 2.2 - ph2) * beat * h_amp;
    s.root = vec3f(0.0, 0.0, 0.0);
    s.p = vec3f(x0, elev + 0.15, z0);
    s.dir = vec3f(0.0, 1.0, 0.0);
    s.glow = ${crestCol} * ${crestGlow} * (rim_glow * (0.9 + 0.8 * hi) + 0.05);`;
  }

  // Default: 'ocean' — 6-Wave Trochoidal Gerstner Storm Ocean
  return `${common}
    var disp = vec3f(0.0);
    var crest = 0.0;
    let dirs = array<vec2f, 6>(
      vec2f(0.92, 0.39), vec2f(-0.68, 0.73), vec2f(0.31, -0.95),
      vec2f(-0.94, -0.34), vec2f(0.55, 0.83), vec2f(-0.24, -0.97)
    );
    let ks = array<f32, 6>(0.72, 1.18, 1.74, 2.55, 3.40, 4.65);
    let amps = array<f32, 6>(0.36, 0.25, 0.16, 0.11, 0.075, 0.05);
    let mults = array<f32, 6>(1.0, 1.0, 2.0, 2.0, 3.0, 3.0);
    for (var wi = 0; wi < 6; wi++) {
        let d_w = dirs[wi];
        let k = ks[wi] * fq;
        let a = amps[wi] * h_amp * (1.0 + 0.26 * beat);
        let theta = dot(d_w, xz) * k - ph * mults[wi];
        let c_t = cos(theta);
        let s_t = sin(theta);
        let steep = 0.48 / max(k * a * 6.0, 1.0);
        disp.x += d_w.x * (steep * a * c_t);
        disp.z += d_w.y * (steep * a * c_t);
        disp.y += a * s_t;
        crest += max(s_t, 0.0) * amps[wi];
    }
    let foam = smoothstep(0.32, 0.72, crest);
    s.root = vec3f(0.0, 0.0, 0.0);
    s.p = vec3f(x0 + disp.x, disp.y + 0.12, z0 + disp.z);
    s.dir = vec3f(0.0, 1.0, 0.0);
    s.glow = ${crestCol} * ${crestGlow} * (foam * (0.85 + 1.1 * hi) + 0.04);`;
}

function organicStrandWgsl(c: EmitContext): string {
  const preset = String(c.v('preset') || 'coral');
  const spread = c.n('spread');
  const height = c.n('height');
  const branchiness = c.n('branchiness');
  const thickness = c.n('thickness');
  const speed = c.n('speed');
  const tipCol = c.col('tipColor');
  const tipGlow = c.n('tipGlow');
  const drive = c.n('audioDrive');

  const common = `
    let n_str = max(f32(u.stripCount), 1.0);
    let fi = f32(strip);
    let h1 = hashU(strip * 7u + 1u);
    let h2 = hashU(strip * 13u + 5u);
    let h3 = hashU(strip * 23u + 11u);
    let h4 = hashU(strip * 31u + 17u);
    let spd = ${speed};
    let ph = loopSpin(spd);
    let ph2 = loopSpin(spd * 2.0);
    let sp = ${spread};
    let ht = ${height};
    let br = ${branchiness};
    let rad0 = ${thickness};
    let beat = min(1.5, ${drive} * (0.48 * u.audio.y + 0.55 * kick() + 0.3 * u.strain));
    let hi = min(1.5, ${drive} * (0.55 * u.audio.w + 0.45 * snare()));
  `;

  if (preset === 'mycelium') {
    return `${common}
    // Bioluminescent neural/mycelium hyphae fanning across a 3D dome with traveling synaptic pulses.
    let hub = strip % 7u;
    let hub_a = f32(hub) * (TAU / 7.0);
    let hub_r = select(0.0, 0.55 * sp, hub > 0u);
    let origin = vec3f(cos(hub_a) * hub_r, 0.08 + 0.25 * sin(f32(hub) * 1.9), sin(hub_a) * hub_r);
    let az = h1 * TAU + 0.35 * sin(ph + h2 * TAU) * 0.25;
    let reach = (0.55 + 0.85 * h2) * sp;
    let climb = (0.25 + 0.85 * h3) * ht;
    let bend = sin(t * (3.5 + br * 4.5) + h4 * TAU) * 0.24 * br * t;
    let dir2 = vec2f(cos(az), sin(az));
    let perp2 = vec2f(-dir2.y, dir2.x);
    let xz = origin.xz + dir2 * (t * reach) + perp2 * bend;
    let y = origin.y + sin(t * PI * (0.65 + 0.4 * h4)) * climb * (0.45 + 0.55 * h3) + 0.06 * sin(t * 9.0 - ph2) * beat;
    let pulse = exp(-abs(t - fract(ph * 0.15915494 + h1)) * 14.0);
    s.root = origin;
    s.p = vec3f(xz.x, max(y, 0.03), xz.y);
    s.dir = normalize(vec3f(dir2.x, 0.35, dir2.y));
    s.radius = rad0 * (1.1 - 0.72 * t) * (0.55 + 0.5 * pulse);
    s.glow = ${tipCol} * ${tipGlow} * (0.14 + pulse * (1.45 + 1.2 * beat) + pow(t, 3.0) * (0.6 + 0.5 * hi));`;
  }

  if (preset === 'tree') {
    return `${common}
    // Recursive multi-order sculpture tree: unified gnarled trunk splitting into primary boughs & fine twigs.
    let trunk_split = 0.26 + 0.14 * h3;
    let twig_split = 0.62 + 0.16 * h4;
    let bough_id = strip % 9u;
    let bough_a = f32(bough_id) * (TAU / 9.0) + (h1 - 0.5) * 0.38;
    let twig_a = bough_a + (h2 - 0.5) * 2.1 * br;
    let sway = vec2f(sin(ph + h1 * 2.0), cos(ph + h2 * 2.0)) * (0.08 + 0.06 * beat) * t * t;
    let t_bough = max(0.0, (t - trunk_split) / max(1.0 - trunk_split, 0.1));
    let t_twig = max(0.0, (t - twig_split) / max(1.0 - twig_split, 0.1));
    let trunk_curve = vec2f(sin(t * 2.4) * 0.09, cos(t * 2.1) * 0.07) * (1.0 - t_bough * 0.5);
    let out_bough = vec2f(cos(bough_a), sin(bough_a)) * pow(t_bough, 1.15) * (0.45 + 0.55 * h3) * sp * br;
    let out_twig = vec2f(cos(twig_a), sin(twig_a)) * pow(t_twig, 1.2) * (0.35 + 0.45 * h4) * sp * br;
    let xz = trunk_curve + out_bough + out_twig + sway;
    let y = t * ht * (0.78 + 0.34 * h3) - pow(t_twig, 2.0) * 0.22 * ht;
    let bud = smoothstep(0.84, 1.0, t);
    s.root = vec3f(0.0, 0.0, 0.0);
    s.p = vec3f(xz.x, max(y, 0.0), xz.y);
    s.dir = normalize(vec3f(xz.x, 1.0, xz.y));
    s.radius = rad0 * mix(2.1, 0.22, pow(t, 0.72)) * (1.0 + bud * 0.65);
    s.glow = ${tipCol} * ${tipGlow} * (bud * (0.95 + 1.1 * hi) + 0.04 * beat);`;
  }

  if (preset === 'ice-dendrite') {
    return `${common}
    // 6-fold crystallographic snowflake / frost fern growing along 60-degree hexagonal axes.
    let arm_i = strip % 6u;
    let arm_a = f32(arm_i) * (TAU / 6.0) + ph * 0.25;
    let sub_i = strip / 6u;
    let branch_t = clamp(0.18 + 0.68 * h1, 0.15, 0.86);
    let side = select(-1.0, 1.0, (sub_i & 1u) == 1u);
    let sub_a = arm_a + side * (PI / 3.0) * (0.85 + 0.25 * br);
    let is_spine = sub_i < 2u;
    let t_branch = select(max(0.0, (t - branch_t) / max(1.0 - branch_t, 0.1)), 0.0, is_spine);
    let spine_len = min(t, select(branch_t, 1.0, is_spine)) * sp * (1.0 + 0.14 * beat);
    let side_len = t_branch * (1.0 - branch_t * 0.72) * sp * (0.45 + 0.55 * br);
    let p2 = vec2f(cos(arm_a), sin(arm_a)) * spine_len + vec2f(cos(sub_a), sin(sub_a)) * side_len;
    let lift = (h2 - 0.5) * 0.28 * ht * (1.0 - abs(t - 0.5) * 1.4) + sin(t * 6.0 - ph2) * 0.03 * ht;
    var p3 = vec3f(p2.x, 1.15 + lift, p2.y);
    // Tilt the crystal gracefully into 3D space.
    let tilt = 0.55 + 0.2 * sin(ph);
    let c_t = cos(tilt); let s_t = sin(tilt);
    let rel = p3 - vec3f(0.0, 1.15, 0.0);
    p3 = vec3f(rel.x, rel.y * c_t - rel.z * s_t, rel.y * s_t + rel.z * c_t) + vec3f(0.0, 1.15, 0.0);
    s.root = vec3f(0.0, 1.15, 0.0);
    s.p = p3;
    s.dir = normalize(p3 - s.root + vec3f(0.0, 0.001, 0.0));
    s.radius = rad0 * (0.95 - 0.68 * t) * select(0.75, 1.35, is_spine);
    s.glow = ${tipCol} * ${tipGlow} * (0.18 + 0.95 * pow(t, 2.0) + 0.65 * hi * pow(0.5 + 0.5 * sin(t * 14.0 - ph2), 3.0));`;
  }

  if (preset === 'lightning') {
    return `${common}
    // 3D Volumetric Lichtenberg plasma lightning arcs branching from a central orb.
    let main_id = strip % 12u;
    let main_a = f32(main_id) * (TAU / 12.0) + ph * 0.5;
    let elev_a = (hashU(main_id * 17u + 3u) * 2.0 - 1.0) * 1.1;
    let dir0 = normalize(vec3f(cos(main_a) * cos(elev_a), sin(elev_a), sin(main_a) * cos(elev_a)));
    let fork_t = 0.25 + 0.5 * h1;
    let fork_dir = normalize(dir0 + (vec3f(h2, h3, h4) - 0.5) * 1.45 * br);
    let base_p = mix(dir0 * min(t, fork_t), dir0 * fork_t + fork_dir * max(0.0, t - fork_t), step(fork_t, t)) * sp * 1.15;
    // Jagged quantized zig-zag displacement that loops cleanly on discrete phase steps.
    let seg_q = floor(t * 16.0);
    let j_ph = sin(ph * 4.0 + seg_q * 2.3 + fi * 1.7);
    let jag = vec3f(
      sin(seg_q * 11.3 + fi * 3.1 + ph2),
      cos(seg_q * 13.7 + fi * 2.7 - ph2),
      sin(seg_q * 17.1 + fi * 4.3 + ph)
    ) * (0.14 * sp * br * t * (1.0 - t * 0.3)) * (0.65 + 0.6 * beat + 0.35 * abs(j_ph));
    let arc_p = base_p + jag + vec3f(0.0, 1.15, 0.0);
    let bolt_flash = 0.55 + 0.45 * sin(ph2 * 2.0 + fi * 1.9);
    s.root = vec3f(0.0, 1.15, 0.0);
    s.p = arc_p;
    s.dir = dir0;
    s.radius = rad0 * (0.85 - 0.62 * t) * (0.75 + 0.5 * beat);
    s.glow = ${tipCol} * ${tipGlow} * (0.9 + 1.8 * bolt_flash + 1.4 * beat) * (1.15 - 0.45 * t);`;
  }

  // Default: 'coral' — Deep-Sea Gorgonian Reef Coral Fan
  return `${common}
    // Multi-tiered dichotomous sea coral with undulating ocean current sway and glowing polyp tips.
    let stem_id = strip % 11u;
    let stem_a = f32(stem_id) * (TAU / 11.0) + (h1 - 0.5) * 0.35;
    let split1 = 0.28 + 0.16 * h2;
    let split2 = 0.62 + 0.16 * h3;
    let fork1_a = stem_a + select(-1.0, 1.0, (strip & 1u) == 1u) * (0.38 + 0.42 * br);
    let fork2_a = fork1_a + select(-1.0, 1.0, (strip & 2u) == 2u) * (0.45 + 0.48 * br);
    let t1 = max(0.0, (t - split1) / max(1.0 - split1, 0.1));
    let t2 = max(0.0, (t - split2) / max(1.0 - split2, 0.1));
    let r_base = 0.16 * sp * (0.4 + 0.6 * h4);
    let p_stem = vec2f(cos(stem_a), sin(stem_a)) * (r_base + min(t, split1) * 0.45 * sp);
    let p_f1 = vec2f(cos(fork1_a), sin(fork1_a)) * pow(t1, 1.05) * 0.55 * sp * br;
    let p_f2 = vec2f(cos(fork2_a), sin(fork2_a)) * pow(t2, 1.12) * 0.42 * sp * br;
    let current = vec2f(sin(ph + t * 2.4 + h1 * 3.0), cos(ph + t * 2.1 + h2 * 3.0)) * (0.09 + 0.08 * beat) * t * t;
    let xz = p_stem + p_f1 + p_f2 + current;
    let y = pow(t, 0.88) * ht * (0.72 + 0.38 * h3);
    let polyp = smoothstep(0.76, 1.0, t);
    s.root = vec3f(0.0, 0.0, 0.0);
    s.p = vec3f(xz.x, y, xz.y);
    s.dir = normalize(vec3f(xz.x, 1.0, xz.y));
    s.radius = rad0 * mix(1.45, 0.32, pow(t, 0.65)) * (1.0 + polyp * 0.55);
    s.glow = ${tipCol} * ${tipGlow} * (0.08 + polyp * (0.95 + 1.15 * hi) + 0.25 * beat * t);`;
}

function seaAnemoneStrandWgsl(c: EmitContext): string {
  const species = String(c.v('species') || 'anemone');
  const scale = c.n('scale');
  const pulse = c.n('pulse');
  const speed = c.n('speed');
  const cold = c.col('bodyColor');
  const hot = c.col('glowColor');
  const glowStr = c.n('glowStrength');
  const drive = c.n('audioDrive');

  const common = `
    let lon = TAU * t;
    let z_lat = (panelV * 2.0 - 1.0) * 0.99996;
    let eq = sqrt(max(0.0, 1.0 - z_lat * z_lat));
    let sp = vec3f(eq * cos(lon), z_lat, eq * sin(lon));
    let spd = ${speed};
    let ph = loopSpin(spd);
    let ph2 = loopSpin(spd * 2.0);
    let beat = min(1.5, ${drive} * (0.48 * u.audio.y + 0.55 * kick() + 0.32 * u.strain));
    let hi = min(1.5, ${drive} * (0.6 * u.audio.w + 0.45 * snare()));
    let sc = ${scale};
    let pls = ${pulse};
    let wave_bio = pow(0.5 + 0.5 * sin(z_lat * 8.0 + lon * 2.0 - ph2 * 1.5), 3.0);
  `;

  if (species === 'jellyfish') {
    return `${common}
    // Abyssal Moon Jellyfish bell (8192-tri scalp panel — GPU Strand Hair trails like glowing oral arms!).
    let stroke = sin(ph - z_lat * 1.8) * (0.14 * pls + 0.1 * beat);
    let bell_r = (0.62 + 0.24 * (1.0 - abs(z_lat)) + stroke) * (1.0 + 0.1 * cos(lon * 8.0 + ph) * smoothstep(0.1, -0.85, z_lat));
    let dome_y = select(z_lat * 0.55 + 0.22, -0.18 + 0.16 * (1.0 + z_lat) * 0.5 + 0.08 * sin(lon * 12.0 - ph2), z_lat < -0.1);
    let bob = sin(ph) * 0.16 * pls;
    let p_bell = vec3f(eq * cos(lon) * bell_r, dome_y + bob, eq * sin(lon) * bell_r) * sc;
    let canal = pow(0.5 + 0.5 * cos(lon * 8.0), 6.0);
    let margin = smoothstep(0.15, -0.75, z_lat);
    s.root = vec3f(0.0, 1.15, 0.0);
    s.p = p_bell + vec3f(0.0, 1.15, 0.0);
    s.dir = normalize(sp);
    s.glow = mix(${cold}, ${hot}, clamp(canal * 0.65 + margin * 0.55 + wave_bio * 0.4, 0.0, 1.0)) * ${glowStr} * (0.28 + 1.15 * wave_bio + 0.75 * canal + 0.6 * beat);`;
  }

  if (species === 'comb-jelly') {
    return `${common}
    // Bioluminescent Ctenophore (Comb Jelly) with 8 meridional prismatic cilia rows!
    let rib = pow(0.5 + 0.5 * cos(lon * 8.0), 5.0);
    let breathe = 1.0 + 0.12 * sin(ph + z_lat * 2.5) * pls + 0.12 * beat;
    let rx = (0.52 + 0.08 * rib) * breathe;
    let ry = 0.86 * (1.0 + 0.06 * cos(ph) * pls);
    let p_ct = vec3f(eq * cos(lon) * rx, z_lat * ry, eq * sin(lon) * rx) * sc;
    let rot_a = ph * 0.35;
    let cr = cos(rot_a); let sr = sin(rot_a);
    let pr = vec3f(p_ct.x * cr + p_ct.z * sr, p_ct.y, -p_ct.x * sr + p_ct.z * cr);
    let cilia = rib * (0.45 + 0.55 * sin(z_lat * 18.0 - ph2 * 2.0));
    let prism = 0.5 + 0.5 * cos(vec3f(0.0, 2.094, 4.188) + z_lat * 5.0 - ph2);
    s.root = vec3f(0.0, 1.15, 0.0);
    s.p = pr + vec3f(0.0, 1.15, 0.0);
    s.dir = normalize(sp);
    s.glow = (mix(${cold}, ${hot}, rib) * 0.55 + prism * cilia * (1.45 + hi)) * ${glowStr} * (0.35 + 0.85 * beat);`;
  }

  if (species === 'nudibranch') {
    return `${common}
    // Deep-sea Nudibranch / Spanish Dancer mantle with undulating ruffled skirt & glowing cerata.
    let ruffle = sin(lon * 6.0 - ph2) * 0.18 * pls * (1.0 - abs(z_lat));
    let undul = sin(z_lat * 4.2 - ph) * 0.24 * pls;
    let rx = (0.48 + 0.28 * eq + ruffle) * (1.0 + 0.1 * beat);
    let rz = (0.85 + 0.15 * cos(lon * 2.0 + ph)) * (1.0 + 0.08 * beat);
    let ry = 0.34 + 0.16 * sin(lon * 4.0 + ph) * eq + undul;
    let p_nb = vec3f(eq * cos(lon) * rx, z_lat * ry + 0.15 * sin(z_lat * 3.0 - ph), eq * sin(lon) * rz) * sc;
    let skirt_edge = smoothstep(0.45, 0.98, eq);
    s.root = vec3f(0.0, 1.05, 0.0);
    s.p = p_nb + vec3f(0.0, 1.05, 0.0);
    s.dir = normalize(sp);
    s.glow = mix(${cold}, ${hot}, clamp(skirt_edge * 0.8 + wave_bio * 0.5, 0.0, 1.0)) * ${glowStr} * (0.25 + 1.2 * skirt_edge * (0.6 + wave_bio) + 0.55 * hi);`;
  }

  // Default: 'anemone' — Bioluminescent Sea Anemone Crown (8192-tri scalp for GPU Strand Hair tentacles!)
  return `${common}
    // Fluted fleshy Sea Anemone polyp crown & breathing oral disc (paired with GPU Strand Hair tentacles + glowing waves!).
    let crown = smoothstep(-0.35, 0.65, z_lat);
    let flute = 1.0 + (0.14 * crown + 0.05) * cos(lon * 10.0 + sin(ph) * 0.6);
    let breathe = 1.0 + 0.14 * sin(ph - z_lat * 2.2) * pls + 0.15 * beat;
    let waist = mix(0.44, 0.78, crown);
    let r_an = waist * flute * breathe;
    let y_an = z_lat * 0.58 + 0.12 * crown * sin(lon * 5.0 - ph) * pls - 0.14 * smoothstep(0.65, 1.0, z_lat);
    let sway = vec2f(sin(ph + z_lat), cos(ph * 0.5 + z_lat)) * 0.08 * (z_lat + 1.0) * pls;
    let p_an = vec3f(eq * cos(lon) * r_an + sway.x, y_an, eq * sin(lon) * r_an + sway.y) * sc;
    let oral_ring = smoothstep(0.15, 0.85, z_lat);
    s.root = vec3f(0.0, 1.05, 0.0);
    s.p = p_an + vec3f(0.0, 1.05, 0.0);
    s.dir = normalize(sp);
    s.glow = mix(${cold}, ${hot}, clamp(oral_ring * 0.72 + wave_bio * 0.55, 0.0, 1.0)) * ${glowStr} * (0.22 + 1.25 * wave_bio + 0.65 * oral_ring + 0.5 * hi);`;
}

export const FRONTIER_NODES: NodeDef[] = [
  {
    type: 'fractal3d',
    label: '3D Fractal World',
    family: 'form',
    description:
      'Loop-exact GPU 3D mathematical sculptures: recursive Menger Sponge Cathedral, Mandelbulb shell, Apollonian sphere-inversion gasket, Hyperbolic tessellation, or Escher Megastructure.',
    inputs: [],
    outputs: [{ key: 'out', label: 'Blocks', type: 'blocks' }],
    params: [
      select(
        'preset',
        'Fractal architecture',
        [
          ['menger', 'Menger Sponge Cathedral'],
          ['mandelbulb', 'Mandelbulb Shell'],
          ['apollonian', 'Apollonian Gasket'],
          ['hyperbolic', 'Hyperbolic Tessellation'],
          ['megastructure', 'Escher Megastructure'],
        ],
        'menger',
      ),
      int('count', 'Block count', 64, 4096, 1600),
      num('power', 'Fractal order', 2.5, 10, 6.0, 0.25),
      num('scale', 'World scale', 0.4, 3.0, 1.35, 0.05),
      num('fold', 'Fold breath', 0, 2.0, 0.55, 0.05),
      num('speed', 'Cycle speed', -2, 2, 0.28, 0.02),
      color('glowColor', 'Core light', [255, 168, 76]),
      num('glowStrength', 'Core glow', 0, 4, 0.85, 0.05),
      num('audioDrive', 'Audio pulse', 0, 2, 0.65, 0.05),
    ],
    shape: (c) => ({
      kind: 'blocks',
      maxBlocks: Math.max(64, Math.min(4096, Math.round(Number(c.v('count') ?? 1600)))),
    }),
    helpers: () => fractalHelpers(),
    block: (c) => fractalBlockWgsl(c),
  },
  {
    type: 'terrainOcean',
    label: 'Terrain & Ocean',
    family: 'form',
    description:
      'Continuous high-resolution 3D procedural landscape & water sheet: 6-wave Gerstner Storm Ocean, Alpine Ridged Mountains, Desert Wind Dunes, Hexagonal Basalt Cliffs, or Alien Lunar Craters.',
    inputs: [],
    outputs: [{ key: 'out', label: 'Surface', type: 'strands' }],
    params: [
      select(
        'preset',
        'Landscape type',
        [
          ['ocean', 'Gerstner Storm Ocean'],
          ['mountains', 'Alpine Mountain Range'],
          ['dunes', 'Desert Wind Dunes'],
          ['basalt', 'Hexagonal Basalt Cliffs'],
          ['lunar', 'Alien Lunar Craters'],
        ],
        'ocean',
      ),
      num('width', 'Width (m)', 2, 16, 8.5, 0.25),
      num('depth', 'Depth (m)', 2, 16, 8.5, 0.25),
      num('height', 'Elevation (m)', 0.1, 3.2, 1.15, 0.05),
      num('frequency', 'Feature frequency', 0.2, 4.0, 1.1, 0.05),
      num('speed', 'Wave / drift speed', -2, 2, 0.45, 0.02),
      color('crestColor', 'Crest / fissure glow', [120, 215, 255]),
      num('crestGlow', 'Crest glow', 0, 3, 0.55, 0.05),
      num('audioDrive', 'Audio swell', 0, 2, 0.6, 0.05),
    ],
    panelMaterial: () => ({ albedo: [0.22, 0.34, 0.46], metallic: 0.12, roughness: 0.18, clearcoat: 0.72, glow: 0 }),
    shape: () => ({ kind: 'strip', maxStrips: 64, steps: 80, lanes: 4, castsShadow: true }),
    helpers: () => terrainHelpers(),
    strand: (c) => terrainStrandWgsl(c),
  },
  {
    type: 'organicGrowth',
    label: 'Organic Growth & Coral',
    family: 'form',
    description:
      'Loop-exact procedural 3D branching biology: Deep-Sea Gorgonian Coral, Bioluminescent Mycelium, Recursive Sculpture Tree, 6-Fold Dendritic Ice Crystal, or 3D Volumetric Lightning Arcs.',
    inputs: [],
    outputs: [{ key: 'out', label: 'Strands', type: 'strands' }],
    params: [
      select(
        'preset',
        'Growth species',
        [
          ['coral', 'Deep-Sea Gorgonian Coral'],
          ['mycelium', 'Bioluminescent Mycelium'],
          ['tree', 'Recursive Sculpture Tree'],
          ['ice-dendrite', '6-Fold Dendritic Ice Crystal'],
          ['lightning', '3D Volumetric Lightning'],
        ],
        'coral',
      ),
      int('count', 'Branch count', 32, 360, 200),
      num('spread', 'Spread (m)', 0.5, 3.5, 1.75, 0.05),
      num('height', 'Height (m)', 0.4, 4.0, 2.1, 0.05),
      num('branchiness', 'Branching spread', 0.1, 1.5, 0.72, 0.02),
      num('thickness', 'Branch radius', 0.005, 0.09, 0.028, 0.002),
      num('speed', 'Sway / pulse speed', -2, 2, 0.35, 0.02),
      color('tipColor', 'Tip bioluminescence', [82, 238, 255]),
      num('tipGlow', 'Tip glow', 0, 4, 1.1, 0.05),
      num('audioDrive', 'Audio pulse', 0, 2, 0.7, 0.05),
    ],
    shape: (c) => ({
      kind: 'strip',
      maxStrips: Math.max(32, Math.min(360, Math.round(Number(c.v('count') ?? 200)))),
      steps: 36,
    }),
    strand: (c) => organicStrandWgsl(c),
  },
  {
    type: 'seaAnemone',
    label: 'Sea Anemone & Abyssal Creature',
    family: 'form',
    description:
      'Loop-exact 8192-triangle abyssal creature body (Sea Anemone Crown, Moon Jellyfish, Comb Jelly, or Nudibranch) designed to pair with GPU Strand Hair & bioluminescent traveling glow waves.',
    inputs: [],
    outputs: [{ key: 'out', label: 'Creature', type: 'strands' }],
    params: [
      select(
        'species',
        'Abyssal species',
        [
          ['anemone', 'Sea Anemone Crown'],
          ['jellyfish', 'Abyssal Moon Jellyfish'],
          ['comb-jelly', 'Bioluminescent Comb Jelly'],
          ['nudibranch', 'Spanish Dancer Nudibranch'],
        ],
        'anemone',
      ),
      num('scale', 'Body scale', 0.4, 2.2, 1.05, 0.05),
      num('pulse', 'Breathing pulse', 0, 2, 1.0, 0.05),
      num('speed', 'Cycle speed', -2, 2, 0.55, 0.05),
      color('bodyColor', 'Mantle color', [28, 18, 72]),
      color('glowColor', 'Bioluminescent color', [42, 238, 255]),
      num('glowStrength', 'Mantle glow', 0, 4, 0.85, 0.05),
      num('audioDrive', 'Audio pulse', 0, 2, 0.75, 0.05),
    ],
    panelMaterial: () => ({ albedo: [0.16, 0.12, 0.34], metallic: 0.02, roughness: 0.72, clearcoat: 0.25, glow: 0.85 }),
    shape: () => ({ kind: 'strip', maxStrips: 1, steps: 128, lanes: 33, castsShadow: true }),
    strand: (c) => seaAnemoneStrandWgsl(c),
  },
  {
    type: 'lightPaint3d',
    label: '3D Light Painting',
    family: 'form',
    description:
      'Sculptural 3D light-painted ribbons authored directly in the 3D viewport with radial symmetry and loop-exact Static, Draw-On Loop, Pulse Chase, or Zero-G Float animation.',
    inputs: [],
    outputs: [{ key: 'out', label: 'Strokes', type: 'strands' }],
    params: [
      select(
        'brushStyle',
        'Brush style',
        LIGHT_PAINT_BRUSH_OPTIONS.map((b): [string, string] => [b.value, b.label]),
        'neon-plasma',
      ),
      select(
        'animMode',
        'Animation mode',
        [
          ['pulse-chase', 'Pulse Chase'],
          ['draw-loop', 'Draw-On Loop'],
          ['float-curl', 'Zero-G Float'],
          ['static', 'Static Sculpture'],
        ],
        'pulse-chase',
      ),
      int('symmetry', 'Radial symmetry', 1, 8, 1),
      num('widthScale', 'Stroke width', 0.2, 3.0, 1.0, 0.05),
      num('glow', 'Light intensity', 0.1, 6.0, 1.8, 0.05),
      num('speed', 'Cycle speed', -4, 4, 1.0, 0.05),
      num('audioDrive', 'Audio pulse', 0, 2, 0.65, 0.05),
      {
        key: 'strokesData',
        label: '3D Strokes JSON',
        kind: 'text',
        default: serializeLightPaintStrokes(makeLightPaintPreset('spiral-halo')),
      },
    ],
    shape: (c) => {
      const strokes = parseLightPaintStrokes(c.v('strokesData'));
      const sym = Math.max(1, Math.min(8, Math.round(Number(c.v('symmetry') ?? 1))));
      return {
        kind: 'strip',
        maxStrips: Math.max(1, Math.min(256, strokes.length * sym * 2)),
        steps: 64,
        lanes: 7,
        castsShadow: false,
      };
    },
    helpers: (c) =>
      buildLightPaintHelpers(
        parseLightPaintStrokes(c.v('strokesData')),
        String(c.v('brushStyle') || 'neon-plasma') as LightPaintBrushStyle,
        String(c.v('animMode') || 'pulse-chase') as LightPaintAnimMode,
        'LP',
      ),
    strand: (c) =>
      buildLightPaintStrandWgsl({
        brushStyle: String(c.v('brushStyle') || 'neon-plasma') as LightPaintBrushStyle,
        animMode: String(c.v('animMode') || 'pulse-chase') as LightPaintAnimMode,
        symmetry: Number(c.v('symmetry') ?? 1),
        widthScaleExpr: c.n('widthScale'),
        glowExpr: c.n('glow'),
        speedExpr: c.n('speed'),
        audioDriveExpr: c.n('audioDrive'),
      }),
  },
  {
    type: 'lightPaintParticles',
    label: '3D Light Paint Particles',
    family: 'form',
    description: 'Real disconnected 3D GPU micro-particles, rising embers, aurora motes, and zero-G droplets emitted along 3D painted strokes.',
    inputs: [],
    outputs: [{ key: 'out', label: 'Blocks', type: 'blocks' }],
    params: [
      select('brushStyle', 'Default brush', LIGHT_PAINT_BRUSH_OPTIONS.map((b): [string, string] => [b.value, b.label]), 'particle-sparks'),
      int('count', 'Particle count', 256, 3600, 1800),
      int('symmetry', 'Radial symmetry', 1, 8, 1),
      num('widthScale', 'Particle size', 0.2, 3.0, 1.0, 0.05),
      num('glow', 'Glow', 0.1, 6.0, 2.0, 0.05),
      num('speed', 'Cycle speed', -4, 4, 1.0, 0.05),
      num('audioDrive', 'Audio pulse', 0, 2, 0.7, 0.05),
      { key: 'strokesData', label: '3D Strokes JSON', kind: 'text', default: serializeLightPaintStrokes(makeLightPaintPreset('spiral-halo')) },
    ],
    shape: (c) => ({
      kind: 'blocks',
      maxBlocks: Math.max(256, Math.min(3600, Math.round(Number(c.v('count') ?? 1800)))),
      castsShadow: false,
    }),
    helpers: (c) =>
      buildLightPaintHelpers(
        parseLightPaintStrokes(c.v('strokesData')),
        String(c.v('brushStyle') || 'particle-sparks') as LightPaintBrushStyle,
        'pulse-chase',
        'LPP',
      ),
    block: (c) =>
      buildLightPaintParticlesWgsl({
        symmetry: Number(c.v('symmetry') ?? 1),
        widthScaleExpr: c.n('widthScale'),
        glowExpr: c.n('glow'),
        speedExpr: c.n('speed'),
        audioDriveExpr: c.n('audioDrive'),
      }),
  },
];
