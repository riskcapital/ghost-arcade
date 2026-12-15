// Map Blocks skin pass: every rest vertex of the wall, posed by its cell's
// transform (computed once per cell on the CPU), into the mesh the shadow
// and surface passes both draw.

struct Rest {
    // Sculpted position (bevels and seams).
    pos: vec4f,
    // Flush position (one flat front, no seams).
    flush: vec4f,
    normal: vec4f,
    // x: cell, y: the cell across this face's edge (0xffffffff: none),
    // z: face part (0 front, 1 bevel, 2 side, 3 back), w: the room point
    // this face looks into (packed half2).
    info: vec4u,
};

// Rows of the cell's affine transform; extra.x: how far it has moved (0..1).
struct Pose { r0: vec4f, r1: vec4f, r2: vec4f, extra: vec4f };

struct Out { position: vec3f, uv: u32, normal: vec3f, color: u32 };

// x: seam (0 flush .. 1 sculpted), y: vertex count.
struct Params { seam: f32, count: u32, pad0: u32, pad1: u32 };

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> rest: array<Rest>;
@group(0) @binding(2) var<storage, read> poses: array<Pose>;
@group(0) @binding(3) var<storage, read_write> out: array<Out>;

fn apply(p: Pose, v: vec4f) -> vec3f {
    return vec3f(dot(p.r0, v), dot(p.r1, v), dot(p.r2, v));
}

@compute @workgroup_size(64)
fn skin(@builtin(global_invocation_id) id: vec3u) {
    let i = id.x;
    if (i >= params.count) { return; }
    let r = rest[i];
    let pose = poses[r.info.x];
    let part = r.info.z;
    let local = mix(r.flush.xyz, r.pos.xyz, params.seam);
    // A bevel lies flat in the front until the seams open.
    var normal = r.normal.xyz;
    if (part == 1u) { normal = mix(vec3f(0.0, 0.0, 1.0), normal, params.seam); }
    var exposure = 0.0;
    if (part != 0u) {
        exposure = pose.extra.x;
        if (part != 3u && r.info.y != 0xffffffffu) {
            exposure = max(exposure, poses[r.info.y].extra.x);
        }
    }
    var o: Out;
    o.position = apply(pose, vec4f(local, 1.0));
    o.normal = apply(pose, vec4f(normal, 0.0));
    o.uv = r.info.w;
    o.color = pack4x8unorm(vec4f(f32(part) / 3.0, clamp(exposure, 0.0, 1.0), pose.extra.y, 1.0));
    out[i] = o;
}
