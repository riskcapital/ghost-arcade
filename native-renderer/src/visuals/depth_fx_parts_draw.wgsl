// ================================================ particles and history (draw)
@group(0) @binding(2) var<storage, read> parts: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> echo: array<u32>;

fn part_count() -> u32 { return u32(uf(96u)); }

struct DotOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) local: vec2<f32>,
    @location(1) col: vec3<f32>,
};

fn uv_to_clip(uv: vec2<f32>) -> vec2<f32> { return vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0); }

fn corner(i: u32) -> vec2<f32> {
    var c = array<vec2<f32>, 6>(
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0),
    );
    return c[i % 6u];
}

fn dot_quad(vi: u32, pd: vec2<f32>, radius_px: f32, col: vec3<f32>) -> DotOut {
    var o: DotOut;
    let k = corner(vi);
    let uv = depth_to_out(pd) + k * radius_px / out_size();
    o.pos = vec4<f32>(uv_to_clip(uv), 0.0, 1.0);
    o.local = k;
    o.col = col;
    return o;
}

fn hidden() -> DotOut {
    var o: DotOut;
    o.pos = vec4<f32>(2.0, 2.0, 2.0, 1.0);
    o.local = vec2<f32>(0.0);
    o.col = vec3<f32>(0.0);
    return o;
}

// A line from a to b (depth pixels), width in output pixels.
fn line_quad(vi: u32, a: vec2<f32>, b: vec2<f32>, width_px: f32, col: vec3<f32>) -> DotOut {
    var o: DotOut;
    let ua = depth_to_out(a) * out_size();
    let ub = depth_to_out(b) * out_size();
    let d = ub - ua;
    let len = max(length(d), 1e-3);
    let n = vec2<f32>(-d.y, d.x) / len * width_px;
    let k = corner(vi);
    let along = select(ua, ub, k.x > 0.0);
    let pix = along + n * k.y;
    o.pos = vec4<f32>(uv_to_clip(pix / out_size()), 0.0, 1.0);
    o.local = vec2<f32>(0.0, k.y);
    o.col = col;
    return o;
}

@fragment fn fs_dot(in: DotOut) -> @location(0) vec4<f32> {
    let r2 = dot(in.local, in.local);
    if (r2 > 1.0) { discard; }
    let w = exp(-r2 * 3.5);
    return vec4<f32>(in.col * w * brightness(), 0.0);
}

@fragment fn fs_line(in: DotOut) -> @location(0) vec4<f32> {
    let w = 1.0 - abs(in.local.y);
    return vec4<f32>(in.col * w * w * brightness(), 0.0);
}

@fragment fn fs_flat(in: DotOut) -> @location(0) vec4<f32> {
    return vec4<f32>(in.col * brightness(), 0.0);
}

// ---------------------------------------------------------------- Ember Body
// p2 ember size, p4 body points.
@vertex fn vs_embers(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DotOut {
    if (ii >= part_count()) { return hidden(); }
    let a = parts[ii * 2u];
    let b = parts[ii * 2u + 1u];
    if (b.x <= 0.0) { return hidden(); }
    let life = clamp(b.x, 0.0, 1.0);
    let size = (1.5 + 3.5 * life) * p(2u) * depth_px_scale() * 0.7;
    let col = palette3(0.3 + life * 0.7) * pow(life, 1.3) * 1.8;
    return dot_quad(vi, a.xy, size, col);
}

// The body as a point cloud on a 4 px grid, lit by depth and motion.
@vertex fn vs_bodypts(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DotOut {
    let cell = vec2<i32>(i32(ii % 160u), i32(ii / 160u)) * 4 + 2;
    let t = depth_texel(cell);
    if (t.y < 0.5) { return hidden(); }
    let near = clamp(1.6 - t.x * 0.4, 0.2, 1.0);
    let col = mix(pal_mid() * 0.5, pal_fringe(), clamp(t.z * 1.5, 0.0, 1.0)) * near * p(4u) * 0.35;
    return dot_quad(vi, vec2<f32>(cell), 1.6 * depth_px_scale(), col);
}

// ---------------------------------------------------------------- Plexus
// p0 nodes across, p1 link distance (fraction of the frame height), p4 node
// size, p5 line brightness.
fn grid_dims() -> vec2<u32> { let gx = u32(p(0u)); return vec2<u32>(gx, max(1u, gx * 3u / 4u)); }

// A body node: the grid cell's jittered point, if it lands on the body.
fn node(c: vec2<i32>) -> vec4<f32> {
    let gd = vec2<i32>(grid_dims());
    if (c.x < 0 || c.y < 0 || c.x >= gd.x || c.y >= gd.y) { return vec4<f32>(0.0); }
    let cs = vec2<f32>(f32(DW), f32(DH)) / vec2<f32>(gd);
    let h = vec2<f32>(hash2(c), hash2(c + vec2<i32>(91, 37)));
    let wob = vec2<f32>(sin(time() * 0.7 + h.x * 6.28), cos(time() * 0.6 + h.y * 6.28)) * 0.12;
    let pd = (vec2<f32>(c) + 0.15 + h * 0.7 + wob) * cs;
    let t = depth_texel(vec2<i32>(pd));
    return vec4<f32>(pd, t.x, t.y * t.w);
}

@vertex fn vs_nodes(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DotOut {
    let gd = grid_dims();
    let nd = node(vec2<i32>(i32(ii % gd.x), i32(ii / gd.x)));
    if (nd.w < 0.5) { return hidden(); }
    return dot_quad(vi, nd.xy, 2.2 * p(4u) * depth_px_scale(), pal_mid() * 1.2);
}

@vertex fn vs_node_links(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DotOut {
    let gd = grid_dims();
    let cellid = ii / 3u;
    let c = vec2<i32>(i32(cellid % gd.x), i32(cellid / gd.x));
    var dirs = array<vec2<i32>, 3>(vec2<i32>(1, 0), vec2<i32>(0, 1), vec2<i32>(1, 1));
    let a = node(c);
    let b = node(c + dirs[ii % 3u]);
    if (a.w < 0.5 || b.w < 0.5 || abs(a.z - b.z) > 0.25) { return hidden(); }
    return line_quad(vi, a.xy, b.xy, 0.9 * depth_px_scale(), pal_mid() * 0.45 * p(5u));
}

@vertex fn vs_stars(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DotOut {
    if (ii >= part_count()) { return hidden(); }
    let a = parts[ii * 2u];
    let b = parts[ii * 2u + 1u];
    if (b.x <= 0.0) { return hidden(); }
    let fade = select(1.0, clamp(b.x * 3.0, 0.0, 1.0), b.w > 0.5);
    let col = select(pal_fringe() * 0.5, pal_extra() * 1.4, b.w > 0.5) * fade;
    return dot_quad(vi, a.xy, (1.6 + b.w * 1.4) * p(4u) * depth_px_scale(), col);
}

// Every pair of stars closer than the link distance is joined.
@vertex fn vs_star_links(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DotOut {
    let n = part_count();
    let i = ii / n;
    let j = ii % n;
    if (j <= i || i >= n) { return hidden(); }
    let a = parts[i * 2u]; let ab = parts[i * 2u + 1u];
    let b = parts[j * 2u]; let bb = parts[j * 2u + 1u];
    if (ab.x <= 0.0 || bb.x <= 0.0) { return hidden(); }
    let reach = p(1u) * (1.0 + audio_high() * 0.8) * f32(DH);
    let d = length(a.xy - b.xy);
    if (d > reach) { return hidden(); }
    let k = 1.0 - d / reach;
    let col = mix(pal_fringe() * 0.25, pal_extra() * 0.6, max(ab.w, bb.w)) * k * k * p(5u)
        * min(select(1.0, clamp(ab.x * 3.0, 0.0, 1.0), ab.w > 0.5), select(1.0, clamp(bb.x * 3.0, 0.0, 1.0), bb.w > 0.5));
    return line_quad(vi, a.xy, b.xy, 0.8 * depth_px_scale(), col);
}

// ---------------------------------------------------------------- Trigger Burst shards
// p0 speed, p2 shards (0..1 of 96 per burst).
@vertex fn vs_shards(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DotOut {
    let bi = ii / 96u;
    let k = ii % 96u;
    let bu = burst(bi);
    if (bu.x < 0.0 || bu.x > 2.5 || f32(k) >= p(2u) * 96.0) { return hidden(); }
    let age = bu.x;
    let seed = k * 7919u + bi * 104729u + u32(bu.y * 13.0 + bu.z * 7.0);
    let ang = hash(seed) * 6.2832;
    let sp = (120.0 + hash(seed + 1u) * 480.0) * p(0u) * (0.5 + bu.w);
    let dir = vec2<f32>(cos(ang), sin(ang));
    let centre = burst_px(bi) + dir * sp * (age - age * age * 0.18) + vec2<f32>(0.0, 140.0 * age * age);
    let size = (3.0 + hash(seed + 2u) * 9.0) * depth_px_scale();
    let rot = hash(seed + 3u) * 6.28 + age * (hash(seed + 4u) - 0.5) * 14.0;
    var tri = array<vec2<f32>, 3>(vec2<f32>(0.0, 1.2), vec2<f32>(-0.8, -0.6), vec2<f32>(0.9, -0.4));
    let cn = tri[vi % 3u];
    let cr = vec2<f32>(cn.x * cos(rot) - cn.y * sin(rot), cn.x * sin(rot) + cn.y * cos(rot));
    let uv = depth_to_out(centre) + cr * size / out_size();
    let fade = pow(1.0 - age / 2.5, 2.0);
    var o: DotOut;
    o.pos = vec4<f32>(uv_to_clip(uv), 0.0, 1.0);
    o.local = vec2<f32>(0.0);
    o.col = palette3(0.4 + hash(seed + 5u) * 0.6) * fade * (0.6 + 0.6 * f32(vi % 3u == 0u)) * 1.6;
    return o;
}

// ---------------------------------------------------------------- Prism Echo
// p0 echoes, p1 spacing (advances between echoes), p2 spread, p3 drift up,
// p4 outline only, p5 prism split (depth px).
fn echo_bit(pd: vec2<f32>, bit: u32) -> f32 {
    let c = vec2<i32>(floor(pd * 0.5));
    if (c.x < 0 || c.y < 0 || c.x >= 320 || c.y >= 240) { return 0.0; }
    return f32((echo[u32(c.y * 320 + c.x)] >> bit) & 1u);
}

fn echo_edge(pd: vec2<f32>) -> f32 {
    let m = echo_bit(pd, 0u);
    let inner = echo_bit(pd + vec2<f32>(4.0, 0.0), 0u) * echo_bit(pd - vec2<f32>(4.0, 0.0), 0u)
        * echo_bit(pd + vec2<f32>(0.0, 4.0), 0u) * echo_bit(pd - vec2<f32>(0.0, 4.0), 0u);
    return m * (1.0 - inner);
}

@fragment fn fs_echo(in: FullOut) -> @location(0) vec4<f32> {
    let pd = out_to_depth(in.uv);
    let centre = select(vec2<f32>(320.0, 260.0), tracked_px(0u), body_present());
    let count = u32(clamp(p(0u), 1.0, 8.0));
    let spacing = u32(clamp(p(1u), 1.0, 8.0));
    var col = vec3<f32>(0.0);
    for (var k = count; k >= 1u; k--) {
        let bit = min(k * spacing, 31u);
        let s = 1.0 + f32(k) * p(2u);
        let q = centre + (pd - centre) / s + vec2<f32>(0.0, f32(k) * p(3u) * 40.0);
        var m = echo_bit(q, bit);
        if (p(4u) > 0.5 && m > 0.5) {
            let inner = echo_bit(q + vec2<f32>(3.0, 0.0), bit) * echo_bit(q - vec2<f32>(3.0, 0.0), bit)
                * echo_bit(q + vec2<f32>(0.0, 3.0), bit) * echo_bit(q - vec2<f32>(0.0, 3.0), bit);
            m = 1.0 - inner;
        }
        let fk = f32(k) / f32(count + 1u);
        col = mix(col, palette3(fract(1.0 - fk + time() * 0.03)) * (1.0 - fk * 0.7), m * 0.85);
    }
    // Now: the live silhouette with a prism split.
    let sp = p(5u) * (1.0 + audio_level() * 2.0);
    // The live silhouette is an outline with a faint fill, so the echoes
    // behind it stay readable; the prism splits its edge into colours.
    let r = echo_edge(pd + vec2<f32>(sp, 0.0));
    let gg = echo_edge(pd);
    let b = echo_edge(pd - vec2<f32>(sp, 0.0));
    col = col * (1.0 - echo_bit(pd, 0u) * 0.6);
    col += vec3<f32>(r, gg, b) * mix(pal_fringe(), vec3<f32>(1.0), 0.4) * 1.2 + pal_mid() * echo_bit(pd, 0u) * 0.12;
    let c = tone(col * 1.4);
    let a = clamp(max(max(c.r, c.g), c.b) + bg_alpha(), 0.0, 1.0);
    return vec4<f32>(c + pal_core() * 0.02 * bg_alpha(), a);
}

// ---------------------------------------------------------------- Strata
// The body as rows of dots seen from the orbit camera. Each row is drawn
// from an older depth frame than the row above it, so a move ripples down
// the body; where it moved, dust peels off the old rows and drifts away.
// p0 row spacing (depth px), p1 dot size, p2 lag (frames to the bottom row),
// p3 ripple, p4 dust, p5 drift, p6 glow, p7 light angle (deg); u103 newest slot.
const ROWS_HIST: u32 = 16u;
const ROWS_CELLS: u32 = 76800u; // 320 x 240

struct RowsCell { z: f32, body: bool, motion: f32 };

fn rows_cell(slot: u32, c: vec2<i32>) -> RowsCell {
    let q = clamp(c, vec2<i32>(0), vec2<i32>(319, 239));
    let v = echo[slot * ROWS_CELLS + u32(q.y) * 320u + u32(q.x)];
    var o: RowsCell;
    o.z = f32(v & 0xffffu) * 0.001;
    o.body = ((v >> 16u) & 1u) == 1u && o.z > 0.0;
    o.motion = f32(v >> 24u) / 255.0;
    return o;
}

fn rows_slot(age: u32) -> u32 {
    let head = u32(uf(103u));
    return (head + ROWS_HIST - (age % ROWS_HIST)) % ROWS_HIST;
}

// A screen-facing dot at a world point, size in output pixels.
fn rows_dot(vi: u32, world: vec3<f32>, size_px: f32, col: vec3<f32>) -> DotOut {
    var o: DotOut;
    let k = corner(vi);
    var clip = view_proj(world);
    if (clip.w <= 0.05) { return hidden(); }
    clip = vec4<f32>(clip.xy + k * size_px / out_size() * 2.0 * clip.w, clip.zw);
    o.pos = clip;
    o.local = k;
    o.col = col;
    return o;
}

fn rows_light() -> vec3<f32> {
    let a = radians(p(7u));
    return normalize(vec3<f32>(sin(a), 0.45, -cos(a)));
}

@vertex fn vs_rows(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DotOut {
    let spacing = max(2.0, p(0u));
    let rows = max(1u, u32(480.0 / spacing));
    // One dot per history cell along the row (every other depth pixel).
    let r = ii / 320u;
    let x = f32(ii % 320u) * 2.0 + 1.0;
    if (r >= rows) { return hidden(); }
    let y = (f32(r) + 0.5) * spacing;
    let fr = f32(r) / max(1.0, f32(rows - 1u));
    // Older frames further down; the ripple sways the lag a little along the row.
    let ripple = p(3u);
    let wave = sin(x * 0.018 + f32(r) * 0.35 - time() * 2.2) * 0.5 + 0.5;
    let age = u32(clamp(round(fr * p(2u) + wave * ripple * 1.5), 0.0, f32(ROWS_HIST - 2u)));
    let slot = rows_slot(age);
    let c = vec2<i32>(i32(x * 0.5), i32(y * 0.5));
    let here = rows_cell(slot, c);
    if (!here.body) { return hidden(); }
    let left = rows_cell(slot, c - vec2<i32>(1, 0));
    let right = rows_cell(slot, c + vec2<i32>(1, 0));
    let up = rows_cell(slot, c - vec2<i32>(0, 1));
    // Surface slope from the neighbours (skip ones off the body).
    let zl = select(here.z, left.z, left.body && abs(left.z - here.z) < 0.15);
    let zr = select(here.z, right.z, right.body && abs(right.z - here.z) < 0.15);
    let zu = select(here.z, up.z, up.body && abs(up.z - here.z) < 0.15);
    let px_m = here.z / FOCAL * 2.0;
    let n = normalize(vec3<f32>(-(zr - zl) / (2.0 * px_m), (zu - here.z) / px_m, -1.0));
    var world = unproject(vec2<f32>(x, y), here.z);
    world.y += sin(x * 0.03 - time() * 3.0 + f32(r) * 0.6) * 0.012 * ripple * (0.3 + here.motion * 3.0);
    let lit = 0.3 + 0.9 * max(dot(n, rows_light()), 0.0);
    let hue = clamp(0.15 + (1.0 - fr) * 0.55 + here.motion * 0.4, 0.0, 1.0);
    var col = palette3(hue) * lit * (0.6 + (1.0 - f32(age) / f32(ROWS_HIST)) * 0.7);
    col += pal_extra() * here.motion * 1.1;
    // Dots stay small next to the row gap so the rows read as rows.
    let size = p(1u) * depth_px_scale() * 0.55 * (1.0 + here.motion * 0.4);
    return rows_dot(vi, world, max(size, 0.75), col * p(6u));
}

@vertex fn vs_rows_dust(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DotOut {
    let per = 160u * 120u;
    let age = 1u + ii / per;
    let cell = ii % per;
    let dust = p(4u);
    if (dust <= 0.01 || age >= ROWS_HIST) { return hidden(); }
    let c = vec2<i32>(i32(cell % 160u) * 2, i32(cell / 160u) * 2);
    let then = rows_cell(rows_slot(age), c);
    if (!then.body || then.motion < 0.15) { return hidden(); }
    // A share of the moving cells shed a mote, more with Dust.
    let k = cell * 2654435761u + age * 40503u;
    if (hash(k) > min(1.0, then.motion * dust * 0.6)) { return hidden(); }
    let a = f32(age) / f32(ROWS_HIST);
    let pd = (vec2<f32>(c) + vec2<f32>(hash(k + 1u), hash(k + 2u)) * 2.0) * 2.0;
    var world = unproject(pd, then.z);
    let dir = normalize(vec3<f32>(hash(k + 3u) - 0.5, hash(k + 4u) * 0.8 + 0.3, hash(k + 5u) - 0.5));
    let swirl = vec3<f32>(sin(time() * 0.9 + hash(k + 6u) * 6.28), 0.0, cos(time() * 0.7 + hash(k + 7u) * 6.28)) * 0.04;
    world += (dir * 0.35 + swirl) * a * p(5u);
    let fade = (1.0 - a) * (1.0 - a);
    let col = mix(pal_fringe(), pal_extra(), hash(k + 8u)) * fade * (0.45 + then.motion * 0.9) * p(6u) * min(dust, 1.5);
    let size = p(1u) * depth_px_scale() * (0.7 + hash(k + 9u) * 0.8) * (1.0 - a * 0.5);
    return rows_dot(vi, world, max(size, 0.6), col);
}

@fragment fn fs_rows(in: DotOut) -> @location(0) vec4<f32> {
    let r2 = dot(in.local, in.local);
    if (r2 > 1.0) { discard; }
    let w = smoothstep(1.0, 0.55, r2) + exp(-r2 * 4.0) * 0.35;
    return vec4<f32>(in.col * w * brightness(), 0.0);
}
