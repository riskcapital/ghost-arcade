// Millions of points rasterized in compute, without 64-bit atomics: a
// nearest-depth pass (32-bit atomicMax on 1/w), then every point within a
// short depth window of that front adds its lit colour, weight and screen
// motion in fixed point. The resolve turns the sums into a soft-edged,
// depth-coherent surface of grains: dense regions become opaque matter
// (with depth, so fog, focus and temporal AA see them), thin ones a veil.

@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var<storage, read> pos: array<vec4f>;
@group(1) @binding(2) var<storage, read> vel: array<vec4f>;
@group(1) @binding(3) var<storage, read> home_b: array<vec4f>;
@group(1) @binding(4) var<storage, read_write> dbuf: array<atomic<u32>>;
@group(1) @binding(5) var<storage, read_write> abuf: array<atomic<u32>>;
@group(1) @binding(6) var scene_depth: texture_depth_2d;
@group(1) @binding(7) var shade_tex: texture_3d<f32>;
@group(1) @binding(8) var glow_tex: texture_3d<f32>;
@group(1) @binding(9) var grad_tex: texture_3d<f32>;
@group(1) @binding(10) var vsmp: sampler;
@group(1) @binding(11) var lit_tex: texture_3d<f32>;
// The front grain's screen motion, one packed word a pixel. Kept apart from
// the colour sums so neither buffer passes the 128 MiB binding limit at 4K.
@group(1) @binding(12) var<storage, read_write> mbuf: array<atomic<u32>>;

const W_FIX: f32 = 4096.0;

struct Projected { ok: bool, px: vec2f, z: f32, w: f32, radius: f32 };

fn project(p: vec4f) -> Projected {
    var out: Projected;
    out.ok = false;
    let clip = frame.view_proj * vec4f(p.xyz, 1.0);
    if (clip.w <= frame.cam_pos.w) { return out; }
    let ndc = clip.xyz / clip.w;
    if (any(abs(ndc.xy) > vec2f(1.02)) || ndc.z > 1.0 || ndc.z < 0.0) { return out; }
    let size = frame.cam_params.yz;
    out.px = (ndc.xy * vec2f(0.5, -0.5) + 0.5) * size;
    out.z = ndc.z;
    out.w = clip.w;
    out.radius = p.w * frame.proj[1][1] * 0.5 * size.y / clip.w * field.look2.z;
    out.ok = true;
    return out;
}

// Grain j of the dispatch: which particle, and which of its flythrough copies.
fn grain_of(j: u32) -> vec2u {
    let len = field.r_splat.y - field.r_splat.x;
    return vec2u(field.r_splat.x + j % max(len, 1u), j / max(len, 1u));
}

@compute @workgroup_size(256)
fn splat_depth(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let j = id.x + id.y * groups.x * 256u;
    if (j >= (field.r_splat.y - field.r_splat.x) * tunnel_copies()) { return; }
    let g = grain_of(j);
    let i = g.x;
    let placed = tunnel_place(pos[i], g.y);
    if (placed.fade <= 0.002) { return; }
    let pr = project(placed.p);
    if (!pr.ok) { return; }
    let size = vec2i(frame.cam_params.yz);
    let key = bitcast<u32>(1.0 / pr.w);
    let r = i32(min(ceil(pr.radius - 0.5), 3.0));
    let c = vec2i(floor(pr.px));
    for (var y = -r; y <= r; y++) {
        for (var x = -r; x <= r; x++) {
            let q = c + vec2i(x, y);
            if (any(q < vec2i(0)) || any(q >= size)) { continue; }
            if (r > 0 && length(vec2f(q) + 0.5 - pr.px) > pr.radius + 0.5) { continue; }
            // No scene-depth test here: a front hidden behind a surface is
            // dropped by the resolve's depth test, and grains between are
            // tested below.
            atomicMax(&dbuf[u32(q.y * size.x + q.x)], key);
        }
    }
}

@compute @workgroup_size(256)
fn splat_color(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let j = id.x + id.y * groups.x * 256u;
    if (j >= (field.r_splat.y - field.r_splat.x) * tunnel_copies()) { return; }
    let g = grain_of(j);
    let i = g.x;
    let tunnel = field.tunnel.x > 0.5;
    let placed = tunnel_place(pos[i], g.y);
    if (placed.fade <= 0.002) { return; }
    let p4 = placed.p;
    let pr = project(p4);
    if (!pr.ok) { return; }
    let size = vec2i(frame.cam_params.yz);
    let c = vec2i(floor(pr.px));
    if (any(c < vec2i(0)) || any(c >= size)) { return; }
    let front_key = atomicLoad(&dbuf[u32(c.y * size.x + c.x)]);
    let front = 1.0 / bitcast<f32>(max(front_key, 1u));
    let behind = pr.w - front;
    let thickness = field.look2.y;
    if (behind > thickness * 3.5) { return; }
    if (pr.z > textureLoad(scene_depth, c, 0)) { return; }
    let seed = rnd(i * 7919u + 13u);
    let v = vel[i];
    let uvw = vol_uvw(p4.xyz);
    var lit: vec4f;
    // Down a flythrough every slab is lit where it is, by the lights directly.
    if (tunnel || any(uvw < vec3f(0.0)) || any(uvw > vec3f(1.0))) {
        lit = vec4f(light_matter(p4.xyz, vec3f(1.0), normalize(frame.cam_pos.xyz - p4.xyz), VolumeSample(vec4f(1.0, 1.0, 1.0, 0.0), vec3f(0.0), vec3f(0.0))), 0.0);
    } else {
        lit = textureSampleLevel(lit_tex, vsmp, uvw, 0.0);
    }
    let albedo = base_color(i, seed, pos[i].xyz, v.xyz, v.w, lit.w);
    let color = min(albedo * lit.rgb + spark_glow(seed, albedo), vec3f(64.0));
    // Screen motion against last frame (uv units, as the G-buffer stores).
    // A flythrough's slabs slide toward the lens as well.
    let travel = select(vec3f(0.0), vec3f(0.0, 0.0, field.tunnel2.y), tunnel);
    let prev = frame.prev_view_proj * vec4f(p4.xyz - (v.xyz + travel) * field.time.y, 1.0);
    let cur = frame.view_proj * vec4f(p4.xyz, 1.0);
    let motion = (cur.xy / cur.w - prev.xy / max(prev.w, 1e-4)) * vec2f(0.5, -0.5);
    let r = i32(min(ceil(pr.radius - 0.5), 3.0));
    // Grains passing the lens fade rather than smear across the frame.
    let show = placed.fade * select(1.0, smoothstep(0.06, 0.45, pr.w), tunnel);
    let base_w = field.look2.x * show * exp(-max(behind, 0.0) / max(thickness, 1e-4));
    for (var y = -r; y <= r; y++) {
        for (var x = -r; x <= r; x++) {
            let q = c + vec2i(x, y);
            if (any(q < vec2i(0)) || any(q >= size)) { continue; }
            var cover = 1.0;
            if (r > 0) {
                cover = clamp(pr.radius + 0.5 - length(vec2f(q) + 0.5 - pr.px), 0.0, 1.0);
                if (cover <= 0.0) { continue; }
            }
            let pix = u32(q.y * size.x + q.x);
            var w = base_w * cover;
            if (r > 0) {
                let f = 1.0 / bitcast<f32>(max(atomicLoad(&dbuf[pix]), 1u));
                w = field.look2.x * show * cover * exp(-max(pr.w - f, 0.0) / max(thickness, 1e-4));
            }
            let wf = w * W_FIX;
            if (wf < 1.0) { continue; }
            let o = pix * 4u;
            atomicAdd(&abuf[o], u32(color.r * wf));
            atomicAdd(&abuf[o + 1u], u32(color.g * wf));
            atomicAdd(&abuf[o + 2u], u32(color.b * wf));
            atomicAdd(&abuf[o + 3u], u32(wf));
            // The front grain's own motion stands for the pixel's (one plain
            // store, not two more sums).
            if (r == 0 && bitcast<u32>(1.0 / pr.w) == front_key) {
                atomicStore(&mbuf[pix], pack2x16float(clamp(motion, vec2f(-0.5), vec2f(0.5))));
            }
        }
    }
}
