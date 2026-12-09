// Depth FX: visuals driven by a depth camera (Kinect v1).
//
// Input: the core's packed depth data (depth_source.rs, view `data`), read
// with textureLoad only: R,G = depth in mm (hi, lo byte), B = body mask,
// A = motion energy. Every look's shader starts with this file; see
// depth_fx.rs for the looks and the uniform layout.

struct U { v: array<vec4<f32>, 32> };
@group(0) @binding(0) var<uniform> u: U;

fn uf(i: u32) -> f32 { return u.v[i / 4u][i % 4u]; }
fn out_size() -> vec2<f32> { return vec2<f32>(uf(0u), uf(1u)); }
fn time() -> f32 { return uf(2u); }
fn dt() -> f32 { return uf(3u); }
fn brightness() -> f32 { return uf(9u); }
fn audio_level() -> f32 { return uf(10u); }
fn pal_core() -> vec3<f32> { return vec3<f32>(uf(12u), uf(13u), uf(14u)); }
fn pal_mid() -> vec3<f32> { return vec3<f32>(uf(16u), uf(17u), uf(18u)); }
fn pal_fringe() -> vec3<f32> { return vec3<f32>(uf(20u), uf(21u), uf(22u)); }
fn p(i: u32) -> f32 { return uf(24u + i); }
fn mirror() -> bool { return uf(34u) > 0.5; }
fn sim_size() -> vec2<u32> { return vec2<u32>(u32(uf(40u)), u32(uf(41u))); }
fn has_depth() -> bool { return uf(42u) > 0.5; }
fn bg_alpha() -> f32 { return uf(43u); }
fn audio_bass() -> f32 { return uf(11u); }
fn audio_mid() -> f32 { return uf(8u); }
fn audio_high() -> f32 { return uf(15u); }
fn pal_extra() -> vec3<f32> { return vec3<f32>(uf(49u), uf(50u), uf(51u)); }
// Extra per-look controls beyond p0..p7.
fn q(i: u32) -> f32 { return uf(80u + i); }
// Tracked points (depth pixels, display side): 0 body, 1 left hand, 2 right hand.
fn body_present() -> bool { return uf(58u) > 0.5; }
fn body_motion() -> f32 { return uf(59u); }
fn hand_reach(i: u32) -> f32 { return uf(60u + i); }
fn tracked_px(i: u32) -> vec2<f32> {
    var v = vec2<f32>(uf(52u + i * 2u), uf(53u + i * 2u));
    if (mirror()) { v.x = f32(DW - 1) - v.x; }
    return v;
}
// Bursts (Trigger Burst): age in s (<0 = none), depth px x/y, strength.
fn burst(i: u32) -> vec4<f32> { return vec4<f32>(uf(64u + i * 4u), uf(65u + i * 4u), uf(66u + i * 4u), uf(67u + i * 4u)); }
fn burst_px(i: u32) -> vec2<f32> {
    var v = vec2<f32>(uf(65u + i * 4u), uf(66u + i * 4u));
    if (mirror()) { v.x = f32(DW - 1) - v.x; }
    return v;
}
fn frame_seed() -> u32 { return u32(uf(62u)); }

const DW: i32 = 640;
const DH: i32 = 480;
// Kinect v1 RGB camera (depth is registered to it).
const FOCAL: f32 = 525.0;

// ---------------------------------------------------------------- depth input
fn depth_texel(q: vec2<i32>) -> vec4<f32> {
    // (metres, mask, motion, valid)
    if (!has_depth()) { return vec4<f32>(0.0); }
    var c = clamp(q, vec2<i32>(0), vec2<i32>(DW - 1, DH - 1));
    if (mirror()) { c.x = DW - 1 - c.x; }
    let dims = vec2<f32>(textureDimensions(depth_tex));
    let origin = vec2<i32>(floor(vec2<f32>(uf(4u), uf(5u)) * dims + 0.5));
    let t = textureLoad(depth_tex, origin + c, 0);
    let mm = round(t.r * 255.0) * 256.0 + round(t.g * 255.0);
    return vec4<f32>(mm * 0.001, step(0.5, t.b), t.a, step(1.0, mm));
}

// Output uv (0..1, y down) to depth pixel, "cover" fit of 4:3 into the frame.
fn out_to_depth(uv: vec2<f32>) -> vec2<f32> {
    let oa = out_size().x / max(out_size().y, 1.0);
    let da = f32(DW) / f32(DH);
    var d = uv - 0.5;
    if (oa > da) { d.y = d.y * da / oa; } else { d.x = d.x * oa / da; }
    return (d + 0.5) * vec2<f32>(f32(DW), f32(DH));
}

// Depth pixel (display side) back to output uv.
fn depth_to_out(pd: vec2<f32>) -> vec2<f32> {
    let oa = out_size().x / max(out_size().y, 1.0);
    let da = f32(DW) / f32(DH);
    var d = pd / vec2<f32>(f32(DW), f32(DH)) - 0.5;
    if (oa > da) { d.y = d.y * oa / da; } else { d.x = d.x * da / oa; }
    return d + 0.5;
}
// Output pixels per depth pixel.
fn depth_px_scale() -> f32 {
    return max(out_size().x / f32(DW), out_size().y / f32(DH));
}

fn depth_bilinear_mask(pd: vec2<f32>) -> f32 {
    let i = vec2<i32>(floor(pd - 0.5));
    let f = fract(pd - 0.5);
    let a = depth_texel(i).y; let b = depth_texel(i + vec2<i32>(1, 0)).y;
    let c = depth_texel(i + vec2<i32>(0, 1)).y; let d = depth_texel(i + vec2<i32>(1, 1)).y;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Mask and motion, bilinear, averaged over a small footprint (r depth px):
// soft enough that a coarse grid never sees the sensor's pixel steps.
fn depth_soft(pd: vec2<f32>, r: f32) -> vec2<f32> {
    var acc = vec2<f32>(0.0);
    for (var k = 0; k < 5; k++) {
        let o = select(vec2<f32>(0.0), vec2<f32>(cos(f32(k) * 1.5708), sin(f32(k) * 1.5708)) * r, k > 0);
        let q = pd + o;
        let i = vec2<i32>(floor(q - 0.5));
        let f = fract(q - 0.5);
        let a = depth_texel(i).yz; let b = depth_texel(i + vec2<i32>(1, 0)).yz;
        let c = depth_texel(i + vec2<i32>(0, 1)).yz; let d = depth_texel(i + vec2<i32>(1, 1)).yz;
        acc += mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    return acc / 5.0;
}

fn unproject(px: vec2<f32>, z: f32) -> vec3<f32> {
    return vec3<f32>((px.x - 320.0) * z / FOCAL, -(px.y - 240.0) * z / FOCAL, z);
}

// The 3D looks' orbit camera: world (metres, sensor space) to clip.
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

fn hash(n: u32) -> f32 {
    var x = n * 747796405u + 2891336453u;
    x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
    x = (x >> 22u) ^ x;
    return f32(x) / 4294967295.0;
}

fn hash2(c: vec2<i32>) -> f32 { return hash(u32(c.x) * 73856093u ^ u32(c.y) * 19349663u); }
// Value noise, 0..1.
fn noise2(p: vec2<f32>) -> f32 {
    let i = vec2<i32>(floor(p));
    let f = fract(p);
    let w = f * f * (3.0 - 2.0 * f);
    let a = hash2(i); let b = hash2(i + vec2<i32>(1, 0));
    let c = hash2(i + vec2<i32>(0, 1)); let d = hash2(i + vec2<i32>(1, 1));
    return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
fn fbm2(p: vec2<f32>) -> f32 {
    return noise2(p) * 0.5 + noise2(p * 2.03 + 17.1) * 0.3 + noise2(p * 4.1 + 41.7) * 0.2;
}

fn palette3(t: f32) -> vec3<f32> {
    let a = mix(pal_core(), pal_mid(), clamp(t * 2.0, 0.0, 1.0));
    return mix(a, pal_fringe(), clamp(t * 2.0 - 1.0, 0.0, 1.0));
}

fn tone(c: vec3<f32>) -> vec3<f32> { return vec3<f32>(1.0) - exp(-max(c, vec3<f32>(0.0)) * brightness()); }

@group(0) @binding(1) var depth_tex: texture_2d<f32>;

struct FullOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };

@vertex fn vs_full(@builtin(vertex_index) i: u32) -> FullOut {
    let xy = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
    var o: FullOut;
    o.pos = vec4<f32>(xy * 2.0 - 1.0, 0.0, 1.0);
    o.uv = vec2<f32>(xy.x, 1.0 - xy.y);
    return o;
}

@fragment fn fs_clear(in: FullOut) -> @location(0) vec4<f32> {
    let g = 0.012 + 0.02 * (1.0 - in.uv.y);
    return vec4<f32>(pal_core() * g, bg_alpha());
}
