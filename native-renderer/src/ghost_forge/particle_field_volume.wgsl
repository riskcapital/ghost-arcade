// The field's coarse volume: every particle is binned (count, velocity and
// emitted light in fixed point), then resolved into a density/velocity
// texture. `light_volume` turns that into what makes a dense cloud read as
// matter: transmittance toward the two key lights (a deep shadow volume,
// marched per voxel), sky occlusion, the light the glowing particles throw
// on their neighbours, and the density gradient (a normal for the cloud).

@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var<storage, read> pos: array<vec4f>;
@group(1) @binding(2) var<storage, read> vel: array<vec4f>;
@group(1) @binding(3) var<storage, read> home_b: array<vec4f>;
@group(1) @binding(4) var<storage, read_write> accum: array<atomic<u32>>;
@group(1) @binding(5) var density_out: texture_storage_3d<rgba16float, write>;

const VOL_STRIDE: u32 = 8u;
const VEL_FIX: f32 = 256.0;
const GLOW_FIX: f32 = 64.0;

fn voxel_index(c: vec3u) -> u32 {
    let r = u32(field.vol_par.x);
    return (c.z * r + c.y) * r + c.x;
}

@compute @workgroup_size(256)
fn splat_volume(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    // Half the particles a frame, alternating, each counting twice: the
    // volume only lights and steers, and a frame later the other half lands.
    let i = (id.x + id.y * groups.x * 256u) * 2u + (field.n.z & 1u);
    if (i >= field.n.x) { return; }
    let p = pos[i].xyz;
    let uvw = vol_uvw(p);
    if (any(uvw < vec3f(0.0)) || any(uvw >= vec3f(1.0))) { return; }
    // Stochastic rounding to a neighbouring voxel: a trilinear splat in
    // expectation for one atomic per channel rather than eight.
    let r = field.vol_par.x;
    let jitter = vec3f(rnd(i * 3u + field.n.z * 7919u), rnd(i * 3u + 1u + field.n.z * 104729u), rnd(i * 3u + 2u + field.n.z * 1299709u));
    let c = vec3u(clamp(uvw * r - 0.5 + jitter, vec3f(0.0), vec3f(r - 1.0)));
    let base = voxel_index(c) * VOL_STRIDE;
    atomicAdd(&accum[base], 2u);
    if (field.boids.x > 0.0) {
        // The shared heading only feeds flocking.
        let v = clamp(vel[i].xyz, vec3f(-60.0), vec3f(60.0)) * VEL_FIX;
        atomicAdd(&accum[base + 1u], bitcast<u32>(i32(v.x) * 2));
        atomicAdd(&accum[base + 2u], bitcast<u32>(i32(v.y) * 2));
        atomicAdd(&accum[base + 3u], bitcast<u32>(i32(v.z) * 2));
    }
    // Sparks: the share of particles that glow light up their neighbours.
    let seed = rnd(i * 7919u + 13u);
    if (seed < field.look.x) {
        let glow = min(unpack_color(home_b[i].w) * field.look.y, vec3f(500.0)) * GLOW_FIX;
        atomicAdd(&accum[base + 4u], u32(glow.r) * 2u);
        atomicAdd(&accum[base + 5u], u32(glow.g) * 2u);
        atomicAdd(&accum[base + 6u], u32(glow.b) * 2u);
    }
}

@compute @workgroup_size(4, 4, 4)
fn resolve_volume(@builtin(global_invocation_id) id: vec3u) {
    let r = u32(field.vol_par.x);
    if (any(id >= vec3u(r))) { return; }
    let base = voxel_index(id) * VOL_STRIDE;
    let count = f32(atomicLoad(&accum[base]));
    let v = vec3f(
        f32(bitcast<i32>(atomicLoad(&accum[base + 1u]))),
        f32(bitcast<i32>(atomicLoad(&accum[base + 2u]))),
        f32(bitcast<i32>(atomicLoad(&accum[base + 3u])))) / (VEL_FIX * max(count, 1.0));
    textureStore(density_out, id, vec4f(count * field.vol_par.y, v));
}
