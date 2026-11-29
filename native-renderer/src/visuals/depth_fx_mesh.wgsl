// ================================================================ Crystal Mesh
// p0 facets across (cells), p1 shatter, p2 shard drift, p3 edge glow,
// p4 orbit speed, p5 yaw (deg), p6 fill, p7 jitter
struct CrystalOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) @interpolate(flat) normal: vec3<f32>,
    @location(1) bary: vec3<f32>,
    @location(2) @interpolate(flat) info: vec4<f32>, // depth01, motion, hue, alive
};

fn grid_cells() -> vec2<u32> { return vec2<u32>(u32(uf(44u)), u32(uf(45u))); }

fn grid_point(gx: u32, gy: u32) -> vec2<f32> {
    let cells = grid_cells();
    let base = vec2<f32>(f32(gx) / f32(cells.x) * f32(DW), f32(gy) / f32(cells.y) * f32(DH));
    let k = gy * 4099u + gx * 131u;
    let jitter = (vec2<f32>(hash(k), hash(k + 77u)) - 0.5) * vec2<f32>(f32(DW) / f32(cells.x), f32(DH) / f32(cells.y)) * p(7u);
    let edge = gx == 0u || gy == 0u || gx >= cells.x || gy >= cells.y;
    return select(base + jitter, base, edge);
}

fn view_proj(world: vec3<f32>) -> vec4<f32> {
    // Orbit the camera round the body (target ~ 2.2 m in front of the sensor).
    let tgt = vec3<f32>(uf(47u), uf(48u), uf(46u));
    let yaw = radians(uf(36u));
    let pitch = radians(uf(37u));
    var q = world - tgt;
    q = vec3<f32>(q.x * cos(yaw) - q.z * sin(yaw), q.y, q.x * sin(yaw) + q.z * cos(yaw));
    q = vec3<f32>(q.x, q.y * cos(pitch) - q.z * sin(pitch), q.y * sin(pitch) + q.z * cos(pitch));
    let eye_z = -uf(38u);
    let z = q.z - eye_z;
    let f = 1.0 / tan(radians(uf(39u)) * 0.5);
    let aspect = out_size().x / max(out_size().y, 1.0);
    return vec4<f32>(q.x * f / aspect, q.y * f, clamp(z / 20.0, 0.0, 1.0) * z, z);
}

@vertex fn vs_crystal(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> CrystalOut {
    var o: CrystalOut;
    o.pos = vec4<f32>(0.0, 0.0, -2.0, 1.0);
    o.info = vec4<f32>(0.0);
    let cells = grid_cells();
    let cell_id = ii / 2u;
    let upper = (ii % 2u) == 1u;
    let gx = cell_id % cells.x;
    let gy = cell_id / cells.x;
    var c0 = vec2<u32>(gx, gy); var c1 = vec2<u32>(gx + 1u, gy); var c2 = vec2<u32>(gx, gy + 1u);
    if (upper) { c0 = vec2<u32>(gx + 1u, gy); c1 = vec2<u32>(gx + 1u, gy + 1u); c2 = vec2<u32>(gx, gy + 1u); }
    let q0 = grid_point(c0.x, c0.y); let q1 = grid_point(c1.x, c1.y); let q2 = grid_point(c2.x, c2.y);
    let d0 = depth_texel(vec2<i32>(q0)); let d1 = depth_texel(vec2<i32>(q1)); let d2 = depth_texel(vec2<i32>(q2));
    let body = d0.y * d1.y * d2.y * d0.w * d1.w * d2.w;
    let zmin = min(d0.x, min(d1.x, d2.x)); let zmax = max(d0.x, max(d1.x, d2.x));
    if (body < 0.5 || zmax - zmin > 0.12) { return o; }
    let w0 = unproject(q0, d0.x); let w1 = unproject(q1, d1.x); let w2 = unproject(q2, d2.x);
    var n = normalize(cross(w1 - w0, w2 - w0));
    if (n.z > 0.0) { n = -n; }
    let centre = (w0 + w1 + w2) / 3.0;
    let motion = max(d0.z, max(d1.z, d2.z));
    // Shatter: a moving facet lifts off along its normal, drifts out and
    // spins about its own centre; it knits back when the motion fades.
    let k = ii * 2654435761u;
    let amt = smoothstep(0.08, 0.6, motion) * p(1u);
    let axis = normalize(vec3<f32>(hash(k) - 0.5, hash(k + 1u) - 0.5, hash(k + 2u) - 0.5) + 1e-4);
    let ang = amt * (hash(k + 3u) * 2.0 + 1.0) * 1.8;
    let drift = (n * 0.15 + vec3<f32>(centre.x, centre.y * 0.3, 0.0) * 0.35 + axis * 0.1) * amt * p(2u);
    var corners = array<vec3<f32>, 3>(w0, w1, w2);
    let local = corners[vi] - centre;
    let cs = cos(ang); let sn = sin(ang);
    let rotated = local * cs + cross(axis, local) * sn + axis * dot(axis, local) * (1.0 - cs);
    let world = centre + rotated * (1.0 - amt * 0.25) + drift;
    o.pos = view_proj(world);
    o.normal = n;
    var b = vec3<f32>(0.0); b[vi] = 1.0;
    o.bary = b;
    o.info = vec4<f32>(clamp((centre.z - 0.8) / 3.0, 0.0, 1.0), amt, fract(n.x * 0.35 + n.y * 0.2 + 0.5), 1.0);
    return o;
}

@fragment fn fs_crystal(in: CrystalOut) -> @location(0) vec4<f32> {
    if (in.info.w < 0.5) { discard; }
    let n = in.normal;
    let light = normalize(vec3<f32>(-0.5, 0.7, -0.6));
    let dif = max(dot(n, light), 0.0);
    let fres = pow(1.0 - abs(n.z), 2.0);
    let edge = 1.0 - smoothstep(0.0, 0.06, min(in.bary.x, min(in.bary.y, in.bary.z)));
    let base = palette3(in.info.z);
    var col = base * (0.12 + 0.55 * dif) * p(6u) + pal_fringe() * fres * 0.9;
    col += mix(pal_mid(), vec3<f32>(1.0), 0.4) * edge * p(3u) * (0.6 + in.info.y * 1.5);
    col += pal_fringe() * in.info.y * 0.8;
    col *= 1.0 - in.info.x * 0.5;
    return vec4<f32>(tone(col * 1.2), 1.0);
}

// ================================================================ Room Scan
// p0 rows, p1 line width (px), p2 yaw, p3 pitch, p4 fly speed, p5 ripple,
// p6 body glow, p7 distance
struct LineOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) col: vec4<f32>,
    @location(1) across: f32,
};

fn scan_rows() -> u32 { return u32(uf(44u)); }
fn scan_cols() -> u32 { return u32(uf(45u)); }

fn scan_world(px: vec2<f32>) -> vec4<f32> {
    // xyz + body flag; w < 0 = no reading
    let d = depth_texel(vec2<i32>(px));
    if (d.w < 0.5) { return vec4<f32>(0.0, 0.0, 0.0, -1.0); }
    var w = unproject(px, d.x);
    // Ripple through the body only, faster with the music.
    let ripple = sin(px.x * 0.06 - time() * (3.0 + audio_level() * 6.0)) * 0.04 * p(5u) * (0.5 + audio_level());
    w.z -= ripple * d.y;
    return vec4<f32>(w, d.y);
}

@vertex fn vs_scan(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> LineOut {
    var o: LineOut;
    o.pos = vec4<f32>(0.0, 0.0, -2.0, 1.0);
    o.col = vec4<f32>(0.0);
    o.across = 0.0;
    let rows = scan_rows(); let cols = scan_cols();
    let row = ii / cols; let seg = ii % cols;
    let y = (f32(row) + 0.5) / f32(rows) * f32(DH);
    let x0 = f32(seg) / f32(cols) * f32(DW); let x1 = f32(seg + 1u) / f32(cols) * f32(DW);
    let a = scan_world(vec2<f32>(x0, y)); let b = scan_world(vec2<f32>(x1, y));
    if (a.w < 0.0 || b.w < 0.0 || abs(a.z - b.z) > 0.15) { return o; }
    let pa = view_proj(a.xyz); let pb = view_proj(b.xyz);
    if (pa.w <= 0.05 || pb.w <= 0.05) { return o; }
    let sa = pa.xy / pa.w; let sb = pb.xy / pb.w;
    let res = out_size();
    var dir = (sb - sa) * res; let len = max(length(dir), 1e-4); dir = dir / len;
    let nrm = vec2<f32>(-dir.y, dir.x) / res * p(1u);
    var corner = array<vec2<f32>, 6>(vec2<f32>(0.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(0.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(0.0, 1.0));
    let cv = corner[vi];
    let pc = mix(pa, pb, cv.x);
    let sc = mix(sa, sb, cv.x) + nrm * cv.y * 2.0;
    o.pos = vec4<f32>(sc * pc.w, clamp(pc.w / 20.0, 0.0, 1.0) * pc.w, pc.w);
    let body = max(a.w, b.w);
    let depth01 = clamp((mix(a.z, b.z, cv.x) - 0.8) / 4.0, 0.0, 1.0);
    let room = palette3(0.25 + depth01 * 0.5) * (1.0 - depth01 * 0.5) * 1.1;
    let fig = mix(pal_fringe(), vec3<f32>(1.0), 0.35) * (1.0 + audio_level()) * p(6u);
    o.col = vec4<f32>(mix(room, fig, body), 1.0);
    o.across = cv.y;
    return o;
}

@fragment fn fs_scan(in: LineOut) -> @location(0) vec4<f32> {
    if (in.col.a <= 0.0) { discard; }
    let soft = 1.0 - smoothstep(0.35, 1.0, abs(in.across));
    return vec4<f32>(in.col.rgb * soft, soft);
}


// ================================================================ 3D view
// Any 2D look, drawn first into flat_tex, laid over the depth surface and
// seen from the orbiting camera. q0 relief (0 = a flat card at the body,
// 1 = true depth), grid of 160 x 120 cells.
@group(0) @binding(2) var flat_tex: texture_2d<f32>;
@group(0) @binding(3) var flat_samp: sampler;

struct ReliefOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) shade: f32,
};

const RW: u32 = 160u;
const RH: u32 = 120u;

// (z in metres, 1 if the Kinect has a reading there).
fn relief_z(pd: vec2<f32>) -> vec2<f32> {
    let plane = uf(46u);
    let t = depth_texel(vec2<i32>(clamp(pd, vec2<f32>(0.0), vec2<f32>(f32(DW - 1), f32(DH - 1)))));
    let z = select(plane, t.x, t.w > 0.5);
    return vec2<f32>(mix(plane, z, q(0u)), t.w);
}

fn relief_corner(cell: vec2<u32>, k: u32) -> vec2<f32> {
    var off = array<vec2<u32>, 6>(vec2<u32>(0u, 0u), vec2<u32>(1u, 0u), vec2<u32>(1u, 1u), vec2<u32>(0u, 0u), vec2<u32>(1u, 1u), vec2<u32>(0u, 1u));
    let c = cell + off[k % 6u];
    return vec2<f32>(f32(c.x) / f32(RW) * f32(DW), f32(c.y) / f32(RH) * f32(DH));
}

fn in_picture(pd: vec2<f32>) -> bool {
    let uv = depth_to_out(pd);
    return all(uv >= vec2<f32>(-0.002)) && all(uv <= vec2<f32>(1.002));
}

@vertex fn vs_relief(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> ReliefOut {
    var o: ReliefOut;
    let cell = vec2<u32>(ii % RW, ii / RW);
    let tri = (vi / 3u) * 3u;
    let pd = relief_corner(cell, vi);
    let here = relief_z(pd);
    let c0 = relief_corner(cell, tri);
    let c1 = relief_corner(cell, tri + 1u);
    let c2 = relief_corner(cell, tri + 2u);
    let z0 = relief_z(c0);
    let z1 = relief_z(c1);
    let z2 = relief_z(c2);
    // Hide what the flat picture never showed (cropped to fit the frame);
    // with relief, also the Kinect's holes and the skin a triangle would
    // stretch across a depth jump (the body's edge against the wall), so
    // the body stands free as the camera swings.
    let span = max(max(z0.x, z1.x), z2.x) - min(min(z0.x, z1.x), z2.x);
    let holes = min(min(z0.y, z1.y), z2.y) < 0.5;
    let cut = q(0u) > 0.15 && (span > 0.3 || holes);
    if (cut || !in_picture(c0) || !in_picture(c1) || !in_picture(c2)) {
        o.pos = vec4<f32>(2.0, 2.0, 2.0, 1.0);
        return o;
    }
    let z = here.x;
    let world = vec3<f32>((pd.x - 320.0) * z / FOCAL, -(pd.y - 240.0) * z / FOCAL, z);
    o.pos = view_proj(world);
    o.uv = depth_to_out(pd);
    o.shade = clamp(1.25 - (z - uf(46u)) * 0.25, 0.55, 1.0);
    return o;
}

@fragment fn fs_relief(in: ReliefOut) -> @location(0) vec4<f32> {
    let c = textureSample(flat_tex, flat_samp, in.uv);
    return vec4<f32>(c.rgb * in.shade, max(c.a, bg_alpha()));
}

// ================================================================ Voxel Body
// p0 voxels across, p1 fill, p2 pop on motion, p3 edge glow, p4 room too.
struct VoxOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) face: vec2<f32>,
    @location(1) @interpolate(flat) col: vec3<f32>,
    @location(2) @interpolate(flat) glow: f32,
};

fn cube_vertex(vi: u32) -> array<vec3<f32>, 2> {
    var normals = array<vec3<f32>, 6>(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(-1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0),
        vec3<f32>(0.0, -1.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), vec3<f32>(0.0, 0.0, -1.0));
    var us = array<vec3<f32>, 6>(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0),
        vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(1.0, 0.0, 0.0));
    var corners = array<vec2<f32>, 6>(vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0));
    let f = (vi / 6u) % 6u;
    let n = normals[f];
    let u = us[f];
    let v = cross(n, u);
    let c = corners[vi % 6u];
    return array<vec3<f32>, 2>(n * 0.5 + u * c.x * 0.5 + v * c.y * 0.5, vec3<f32>(c, f32(f)));
}

@vertex fn vs_voxels(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VoxOut {
    var o: VoxOut;
    o.pos = vec4<f32>(2.0, 2.0, 2.0, 1.0);
    let gx = u32(p(0u));
    let gy = max(1u, gx * 3u / 4u);
    let cell = vec2<u32>(ii % gx, ii / gx);
    if (cell.y >= gy) { return o; }
    let cpx = f32(DW) / f32(gx);
    let centre = (vec2<f32>(cell) + 0.5) * cpx;
    let t = depth_texel(vec2<i32>(centre));
    let body = t.y > 0.5;
    if (t.w < 0.5 || (!body && p(4u) < 0.5)) { return o; }
    let vz = cpx * t.x / FOCAL;
    let zq = round(t.x / vz) * vz;
    var world = vec3<f32>((centre.x - 320.0) * zq / FOCAL, -(centre.y - 240.0) * zq / FOCAL, zq);
    let m = select(0.0, t.z, body);
    world.z -= m * p(2u) * vz * 3.0;
    let cv = cube_vertex(vi);
    let size = vz * p(1u) * (1.0 + m * p(2u) * 0.8);
    let pos = world + cv[0] * size;
    o.pos = view_proj(pos);
    o.face = cv[1].xy;
    let f = u32(cv[1].z);
    var normals = array<vec3<f32>, 6>(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(-1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0),
        vec3<f32>(0.0, -1.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), vec3<f32>(0.0, 0.0, -1.0));
    let n = normals[f];
    let light = normalize(vec3<f32>(0.45, 0.75, -0.5));
    let shade = 0.28 + 0.72 * max(dot(n, light), 0.0);
    let hue = fract(world.y * 0.35 + zq * 0.25 + 0.2);
    var col = palette3(hue) * shade;
    if (!body) { col = pal_mid() * shade * 0.25; }
    o.col = col * (1.0 + m * 1.5);
    o.glow = (0.4 + m * 2.0) * select(0.3, 1.0, body);
    return o;
}

@fragment fn fs_voxels(in: VoxOut) -> @location(0) vec4<f32> {
    let e = max(abs(in.face.x), abs(in.face.y));
    let edge = smoothstep(0.82, 0.97, e) * p(3u) * in.glow;
    let c = tone(in.col * 1.3 + pal_fringe() * edge);
    return vec4<f32>(c, 1.0);
}

// ================================================================ Data Dust
// p0 point spacing (depth px), p1 point size, p2 disperse on motion,
// p3 sweep speed, p4 room points, p5 glow.
struct CloudOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) local: vec2<f32>,
    @location(1) col: vec3<f32>,
};

@vertex fn vs_cloud(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> CloudOut {
    var o: CloudOut;
    o.pos = vec4<f32>(2.0, 2.0, 2.0, 1.0);
    let step = max(1.0, p(0u));
    let gx = u32(f32(DW) / step);
    let cell = vec2<u32>(ii % gx, ii / gx);
    let jit = vec2<f32>(hash(ii * 3u + 1u), hash(ii * 3u + 2u)) - 0.5;
    let pd = (vec2<f32>(cell) + 0.5 + jit * 0.8) * step;
    if (pd.y >= f32(DH)) { return o; }
    let t = depth_texel(vec2<i32>(pd));
    let body = t.y > 0.5;
    if (t.w < 0.5 || (!body && p(4u) <= 0.01)) { return o; }
    var world = vec3<f32>((pd.x - 320.0) * t.x / FOCAL, -(pd.y - 240.0) * t.x / FOCAL, t.x);
    let m = select(0.0, t.z, body);
    let dir = normalize(vec3<f32>(hash(ii * 7u + 3u), hash(ii * 7u + 4u), hash(ii * 7u + 5u)) - 0.5 + vec3<f32>(0.0, 0.25, 0.0));
    world += dir * m * p(2u) * 0.35;
    let band = fract(world.y * 0.7 - time() * p(3u) * 0.25);
    let sweep = smoothstep(0.93, 1.0, band) * 2.5;
    let hue = fract(world.y * 0.3 + t.x * 0.25);
    var col = palette3(hue) * (0.45 + sweep + m * 2.0);
    if (!body) { col = mix(pal_mid(), pal_fringe(), sweep * 0.3) * (0.25 + sweep * 0.5) * p(4u); }
    o.col = col * p(5u);
    let k = vec2<f32>(select(-1.0, 1.0, (vi % 6u) == 1u || (vi % 6u) == 2u || (vi % 6u) == 4u),
        select(-1.0, 1.0, (vi % 6u) == 2u || (vi % 6u) == 4u || (vi % 6u) == 5u));
    var clip = view_proj(world);
    let px = p(1u) * (1.0 + m) * 1.4;
    clip = vec4<f32>(clip.xy + k * px / out_size() * 2.0 * clip.w, clip.zw);
    o.pos = clip;
    o.local = k;
    return o;
}

@fragment fn fs_cloud(in: CloudOut) -> @location(0) vec4<f32> {
    let r2 = dot(in.local, in.local);
    if (r2 > 1.0) { discard; }
    return vec4<f32>(in.col * exp(-r2 * 3.0) * brightness(), 0.0);
}
