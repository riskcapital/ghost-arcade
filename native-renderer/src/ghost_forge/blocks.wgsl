// Map Blocks skin pass: every rest vertex of the wall, posed by its cell's
// transform (computed once per cell on the CPU), into the mesh the shadow
// and surface passes both draw.

struct Rest {
    // Sculpted position (bevels, seams and per-stone relief).
    pos: vec4f,
    // Flush position (one flat front, no seams).
    flush: vec4f,
    // xyz: rest normal, w: depth fraction along the stone (0 front .. 1 back).
    normal: vec4f,
    // x: cell, y: the cell across this face's edge (0xffffffff: none),
    // z: face part (0 front, 1 bevel, 2 side, 3 back), w: the room point
    // this face looks into (packed half2).
    info: vec4u,
};

// Rows of the cell's affine transform.
// extra: x = moved (0..1), y = per-stone hash (0..1), z = fissure stress (part 1) or front recess AO (part 0), w = cell extrusion Z.
struct Pose { r0: vec4f, r1: vec4f, r2: vec4f, extra: vec4f };

struct Out { position: vec3f, uv: u32, normal: vec3f, color: u32 };

// x: seam (0 flush .. 1 sculpted), y: vertex count, z: relief jitter (metres), w: unused.
struct Params { seam: f32, count: u32, relief: f32, pad1: u32 };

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
    let stone_seed = pose.extra.y;
    var local = mix(r.flush.xyz, r.pos.xyz, params.seam);
    // Subtle per-stone Z relief when sculpted so masonry reads as real stonework.
    if (part != 3u && params.relief > 0.0) {
        let z_jitter = (stone_seed - 0.5) * params.relief * params.seam;
        local.z += z_jitter * (1.0 - r.normal.w);
    }
    // A bevel lies flat in the front until the seams open.
    var normal = r.normal.xyz;
    if (part == 1u) { normal = mix(vec3f(0.0, 0.0, 1.0), normal, params.seam); }
    var exposure = 0.0;
    var stress = pose.extra.z;
    var crevice_ao = pose.extra.z;
    if (part != 0u) {
        exposure = pose.extra.x;
        if (part != 3u && r.info.y != 0xffffffffu) {
            let nb = poses[r.info.y];
            exposure = max(exposure, nb.extra.x);
            stress = max(stress, nb.extra.z);
            // Deeper into a recessed slot between protruding neighbours => silky crevice AO.
            let recess_step = max(0.0, nb.extra.w - pose.extra.w);
            let protrude_base = max(0.0, pose.extra.w - nb.extra.w);
            crevice_ao = clamp(r.normal.w * 0.58 + recess_step * 0.72 + r.normal.w * protrude_base * 0.42, 0.0, 0.94);
        } else {
            crevice_ao = clamp(r.normal.w * 0.5, 0.0, 0.85);
        }
    }
    var o: Out;
    o.position = apply(pose, vec4f(local, 1.0));
    let n_rot = apply(pose, vec4f(normal, 0.0));
    let n_len = length(n_rot);
    o.normal = select(vec3f(0.0, 0.0, 1.0), n_rot / n_len, n_len > 1e-6);
    o.uv = r.info.w;
    // Pack into RGBA8:
    //   r: part (0..3 -> 0..1)
    //   g: exposure (0..1, seam opening)
    //   b: per-stone seed (0..1, tonal/roughness variation)
    //   a: front recess AO (part 0), fissure stress (part 1), crevice AO (part 2)
    let a_chan = select(crevice_ao, stress, part == 1u);
    o.color = pack4x8unorm(vec4f(f32(part) / 3.0, clamp(exposure, 0.0, 1.0), clamp(stone_seed, 0.0, 1.0), clamp(a_chan, 0.0, 1.0)));
    out[i] = o;
}
