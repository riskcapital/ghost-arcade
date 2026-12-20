// Apparition prelude: every .apparition kernel is compiled after this text.
// The bundle's field.wgsl and mesh.wgsl follow it; the engine's entry points
// come last. Names starting with `apparition_` are the engine's own.

struct ApparitionUniforms {
    time: f32,
    dt: f32,
    phase: f32,
    strain: f32,
    released: f32,
    regrowth: f32,
    meshIndex: u32,
    stripCount: u32,
    steps: u32,
    lanes: u32,
    seed: u32,
    frame: u32,
    // level, bass, mid, high
    audio: vec4f,
    // kick, snare, beat phase, bpm
    transients: vec4f,
    // the glass core: mode, rotation, evolution, morph time
    core: vec4f,
    // fingers on the Touch Stage: xyz, strength (w = 0 when lifted)
    conduct: array<vec4f, 4>,
    // the manifest's controls, in order: slider/toggle/select in x, colors in xyz
    params: array<vec4f, 64>,
    // the signal bus: 256 live values evaluated once a frame (sig(i) reads one)
    signals: array<vec4f, 64>,
    // Perfect Loop export: period (s, 0 off), time within the loop, phase per second, _
    loopInfo: vec4f,
};

struct Vertex { position: vec3f, uv: u32, normal: vec3f, color: u32 };

// One point along a strip: weave() returns one per row.
struct Strand {
    position: vec3f,
    radius: f32,
    emission: vec3f,
    // 0 round tube, 1 flat foil ribbon, -2 sphere with polar angle PI*t
    flatness: f32,
};

// One beveled block: block() returns one per index.
struct Block {
    center: vec3f,
    size: vec3f,
    // radians about x, y, z
    rotation: vec3f,
    emission: vec3f,
};

@group(0) @binding(0) var<uniform> u: ApparitionUniforms;
@group(0) @binding(1) var<storage, read_write> apparition_vertices: array<Vertex>;

const PI: f32 = 3.14159265;
const TAU: f32 = 6.28318531;

fn param(i: u32) -> f32 { return u.params[min(i, 63u)].x; }
fn paramColor(i: u32) -> vec3f { return u.params[min(i, 63u)].xyz; }
fn sig(i: u32) -> f32 { let k = min(i, 255u); return u.signals[k / 4u][k % 4u]; }
fn kick() -> f32 { return u.transients.x; }

// Loop-safe time (Perfect Loop export). `loopSpin(w)` is the angle u.phase * w,
// `loopCount(f)` the count u.phase * f, and `loopBeats(f)` the count u.time * f;
// while a loop period is set each advances a whole number of turns or cycles
// per loop, so a system built on them returns exactly to its first frame.
fn loopOn() -> bool { return u.loopInfo.x > 0.0; }
// Seconds, wrapped to the loop when one is set (for per-frame flicker hashes).
fn loopTime() -> f32 { return select(u.time, u.loopInfo.y - u.loopInfo.x * floor(u.loopInfo.y / max(u.loopInfo.x, 1e-6)), u.loopInfo.x > 0.0); }
fn loopSpin(w: f32) -> f32 {
    if (u.loopInfo.x <= 0.0) { return u.phase * w; }
    let base = TAU / u.loopInfo.x;
    let rate = w * u.loopInfo.z;
    let n = select(sign(rate) * max(1.0, round(abs(rate) / base)), 0.0, rate == 0.0);
    return u.loopInfo.y * n * base;
}
fn loopCycles(f: f32) -> f32 { return select(0.0, round(f * u.loopInfo.z * u.loopInfo.x), u.loopInfo.x > 0.0); }
fn loopCount(f: f32) -> f32 {
    if (u.loopInfo.x <= 0.0) { return u.phase * f; }
    return u.loopInfo.y / u.loopInfo.x * loopCycles(f);
}
fn loopBeats(f: f32) -> f32 {
    if (u.loopInfo.x <= 0.0) { return u.time * f; }
    return u.loopInfo.y / u.loopInfo.x * round(f * u.loopInfo.x);
}
// A cycle count wrapped to the loop's own cycles (for hashes keyed on it).
fn loopWrap(n: f32, perLoop: f32) -> f32 { return select(n, n - perLoop * floor(n / max(perLoop, 1.0)), perLoop > 0.5); }
fn snare() -> f32 { return u.transients.y; }

fn hashU(n: u32) -> f32 {
    var x = n * 747796405u + 2891336453u + u.seed * 277803737u;
    x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
    x = (x >> 22u) ^ x;
    return f32(x) / 4294967295.0;
}
fn hash11(x: f32) -> f32 { return fract(sin(x * 127.1 + 311.7) * 43758.5453); }
fn hash31(p: vec3f) -> f32 { return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453); }

fn noise3(p: vec3f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let w = f * f * (3.0 - 2.0 * f);
    let a = mix(hash31(i), hash31(i + vec3f(1, 0, 0)), w.x);
    let b = mix(hash31(i + vec3f(0, 1, 0)), hash31(i + vec3f(1, 1, 0)), w.x);
    let c = mix(hash31(i + vec3f(0, 0, 1)), hash31(i + vec3f(1, 0, 1)), w.x);
    let d = mix(hash31(i + vec3f(0, 1, 1)), hash31(i + vec3f(1, 1, 1)), w.x);
    return mix(mix(a, b, w.y), mix(c, d, w.y), w.z) * 2.0 - 1.0;
}
fn curl3(p: vec3f) -> vec3f {
    let e = 0.1;
    let dx = vec3f(e, 0, 0);
    let dy = vec3f(0, e, 0);
    let dz = vec3f(0, 0, e);
    let x = noise3(p + dy + vec3f(31.4)) - noise3(p - dy + vec3f(31.4)) - noise3(p + dz + vec3f(17.1)) + noise3(p - dz + vec3f(17.1));
    let y = noise3(p + dz) - noise3(p - dz) - noise3(p + dx + vec3f(31.4)) + noise3(p - dx + vec3f(31.4));
    let z = noise3(p + dx + vec3f(17.1)) - noise3(p - dx + vec3f(17.1)) - noise3(p + dy) + noise3(p - dy);
    return vec3f(x, y, z) / (2.0 * e);
}

fn rotX(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(v.x, c * v.y - s * v.z, s * v.y + c * v.z); }
fn rotY(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(c * v.x + s * v.z, v.y, c * v.z - s * v.x); }
fn rotZ(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(c * v.x - s * v.y, s * v.x + c * v.y, v.z); }
fn rot3(v: vec3f, a: vec3f) -> vec3f { return rotY(rotX(rotZ(v, a.z), a.x), a.y); }

fn smin(a: f32, b: f32, k: f32) -> f32 {
    let h = clamp(0.5 + 0.5 * (b - a) / max(k, 1e-5), 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}
fn packColor(rgb: vec3f) -> u32 { return pack4x8unorm(vec4f(clamp(rgb, vec3f(0.0), vec3f(1.0)), 1.0)); }

// The glass core the engine renders (Gyroid, Blobs, Octahedral), centered 0.8 m up.
fn glassField(p: vec3f) -> f32 {
    if (u.core.x <= 0.0) { return length(p - vec3f(0.0, 0.8, 0.0)) - 0.6; }
    return millField(p - vec3f(0.0, 0.8, 0.0), u.core);
}
fn fieldNormal(p: vec3f) -> vec3f {
    let e = vec2f(0.002, 0.0);
    let n = vec3f(
        apparitionField(p + e.xyy, u.core) - apparitionField(p - e.xyy, u.core),
        apparitionField(p + e.yxy, u.core) - apparitionField(p - e.yxy, u.core),
        apparitionField(p + e.yyx, u.core) - apparitionField(p - e.yyx, u.core));
    let l = length(n);
    return select(vec3f(0.0, 1.0, 0.0), n / l, l > 1e-6);
}
// Pull a point onto the field's surface (a few Newton steps).
fn anchorToField(p: vec3f) -> vec3f {
    var q = p;
    for (var i = 0; i < 6; i++) {
        q -= fieldNormal(q) * apparitionField(q, u.core);
    }
    return q;
}
