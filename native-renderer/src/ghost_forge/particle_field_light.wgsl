@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var<storage, read> accum: array<u32>;
@group(1) @binding(2) var density_tex: texture_3d<f32>;
@group(1) @binding(3) var vsmp: sampler;
@group(1) @binding(4) var shade_out: texture_storage_3d<rgba16float, write>;
@group(1) @binding(5) var glow_out: texture_storage_3d<rgba16float, write>;
@group(1) @binding(6) var grad_out: texture_storage_3d<rgba16float, write>;
@group(1) @binding(7) var lit_out: texture_storage_3d<rgba16float, write>;

fn dens(uvw: vec3f) -> f32 {
    return textureSampleLevel(density_tex, vsmp, uvw, 0.0).x;
}

/// Transmittance from a voxel toward a light: optical depth summed along
/// the ray until it leaves the volume (jittered start, 40 steps at most).
fn transmittance(p: vec3f, light_pos: vec3f, jitter: f32) -> f32 {
    let to_light = light_pos - p;
    let dist = length(to_light);
    let dir = to_light / max(dist, 1e-4);
    let step = field.vol_min.w * 2.0;
    var t = step * (0.5 + jitter);
    var depth = 0.0;
    let ext = field.vol_par.z;
    for (var k = 0; k < 32; k++) {
        if (t > dist) { break; }
        let uvw = vol_uvw(p + dir * t);
        if (any(uvw < vec3f(0.0)) || any(uvw > vec3f(1.0))) { break; }
        depth += dens(uvw) * step;
        t += step * (1.0 + f32(k) * 0.06);
    }
    return exp(-depth * ext);
}

const AO_DIRS = array(
    vec3f(0.0, 1.0, 0.0), vec3f(0.0, -1.0, 0.0), vec3f(1.0, 0.0, 0.0), vec3f(-1.0, 0.0, 0.0),
    vec3f(0.0, 0.0, 1.0), vec3f(0.0, 0.0, -1.0), vec3f(0.577, 0.577, 0.577), vec3f(-0.577, 0.577, -0.577));

@compute @workgroup_size(4, 4, 4)
fn light_volume(@builtin(global_invocation_id) id: vec3u) {
    let r = u32(field.vol_par.x);
    if (any(id >= vec3u(r))) { return; }
    let voxel = field.vol_min.w;
    let uvw = (vec3f(id) + 0.5) / f32(r);
    let p = field.vol_min.xyz + (vec3f(id) + 0.5) * voxel;
    let d = dens(uvw);
    let jitter = rnd(id.x * 73u + id.y * 9277u + id.z * 26699u + field.n.z * 3u);
    var t1 = 1.0;
    var t2 = 1.0;
    let lc = light_count();
    if (lc > 0u) { t1 = transmittance(p, lights[0].pos.xyz, jitter); }
    if (lc > 1u) { t2 = transmittance(p, lights[1].pos.xyz, jitter); } else { t2 = t1; }
    // Sky occlusion: density around at three radii, eight directions
    // (up-weighted, as sky light mostly comes from above).
    var occ = 0.0;
    for (var k = 0; k < 8; k++) {
        let dir = AO_DIRS[k];
        let up = 0.6 + 0.4 * dir.y;
        for (var s = 1; s < 4; s++) {
            let rr = f32(1 << u32(s)) * voxel;
            occ += dens(vol_uvw(p + dir * rr)) * rr * up;
        }
    }
    let ao = exp(-occ * field.vol_par.w * field.vol_par.z * 0.125);
    // The glow the sparks throw: a 3x3x3 gather at a two-voxel stride,
    // inverse-square, so a glowing knot lights its own cloud.
    var glow = vec3f(0.0);
    if (field.look.x > 0.0) {
        let ri = i32(r);
        for (var z = -1; z <= 1; z++) {
            for (var y = -1; y <= 1; y++) {
                for (var x = -1; x <= 1; x++) {
                    let c = vec3i(id) + vec3i(x, y, z) * 2;
                    if (any(c < vec3i(0)) || any(c >= vec3i(ri))) { continue; }
                    let base = u32((c.z * ri + c.y) * ri + c.x) * 8u;
                    let e = vec3f(f32(accum[base + 4u]), f32(accum[base + 5u]), f32(accum[base + 6u])) / 64.0;
                    glow += e / (f32(x * x + y * y + z * z) * 4.0 + 1.0);
                }
            }
        }
        glow *= 0.12;
    }
    let h = 1.5 / f32(r);
    let grad = vec3f(
        dens(uvw + vec3f(h, 0.0, 0.0)) - dens(uvw - vec3f(h, 0.0, 0.0)),
        dens(uvw + vec3f(0.0, h, 0.0)) - dens(uvw - vec3f(0.0, h, 0.0)),
        dens(uvw + vec3f(0.0, 0.0, h)) - dens(uvw - vec3f(0.0, 0.0, h))) / (2.0 * voxel);
    textureStore(shade_out, id, vec4f(t1, t2, ao, d));
    textureStore(glow_out, id, vec4f(glow, 0.0));
    textureStore(grad_out, id, vec4f(grad, 0.0));
    // A radiance cache: what a white grain here sends toward the camera.
    // Grains look it up instead of lighting themselves, one fetch each.
    let view = normalize(frame.cam_pos.xyz - p);
    var lit = light_matter(p, vec3f(1.0), view, VolumeSample(vec4f(t1, t2, ao, d), glow, grad));
    // Emissive cores inside the cloud (the first nuclei): their light
    // marched through the grains, so it visibly scatters out between them.
    let cores = min(u32(field.extra.w), 4u);
    for (var k = 0u; k < cores; k++) {
        let c = field.nuclei[k];
        let to_core = c.xyz - p;
        let d2 = dot(to_core, to_core);
        let l = to_core * inverseSqrt(max(d2, 1e-6));
        let tr = transmittance(p, c.xyz, jitter);
        let hg = henyey_greenstein(dot(-l, view), field.look3.x) * 12.566;
        let size2 = field.extra2.w * field.extra2.w;
        lit += field.extra2.rgb * field.extra.z * c.w * tr * hg * 0.318 / (d2 + size2);
    }
    textureStore(lit_out, id, vec4f(lit, d));
}
