// Smoke volume (smoke_volume.rs): a coloured Stable-Fluids grid in a box,
// lit per voxel by the forge's spots (through their shadow maps and the
// smoke's own density), marched per pixel at half resolution.
//
// The grid is in uv space (0..1 on each axis of the box); velocities are in
// cells a second. Dye is premultiplied: rgb = colour * density, a = density.

struct Smoke {
    grid: vec4f,     // cells a side, dt, time, jacobi iterations
    box_min: vec4f,  // world corner xyz, cell edge (world, the longest axis)
    box_size: vec4f, // world size xyz, march steps
    sim: vec4f,      // velocity persistence, density persistence (a 60 Hz frame), lift, turbulence
    sim2: vec4f,     // turbulence scale, splat radius (uv), splat strength, splat velocity
    wind: vec4f,     // force xyz (cells/s²), splat gate (1 this frame)
    emit: vec4f,     // emitter count, burst multiplier, hold toward the centre, turbulence evolution
    look: vec4f,     // density (extinction per world unit at density 1), emission, shadow steps, shadow step (world)
    look2: vec4f,    // ambient, scatter gain, anisotropy, music glow
    ambient: vec4f,  // ambient colour (linear), lights to read
    emitters: array<vec4f, 24>, // per emitter: centre uv + radius, colour + strength, velocity (cells/s) + spin
};

@group(1) @binding(0) var<uniform> smoke: Smoke;
@group(1) @binding(1) var tex_a: texture_3d<f32>;
@group(1) @binding(2) var tex_b: texture_3d<f32>;
@group(1) @binding(3) var lin3: sampler;
@group(1) @binding(4) var out_a: texture_storage_3d<rgba16float, write>;

fn cells() -> f32 { return smoke.grid.x; }
fn uv_of(id: vec3u) -> vec3f { return (vec3f(id) + 0.5) / cells(); }
fn at(t: texture_3d<f32>, p: vec3i) -> vec4f {
    let n = i32(cells()) - 1;
    return textureLoad(t, clamp(p, vec3i(0), vec3i(n)), 0);
}
fn inside(id: vec3u) -> bool { return all(vec3f(id) < vec3f(cells())); }
// Walls: the box fades its contents in its last cells so nothing piles on a face.
fn walls(uv: vec3f) -> f32 {
    let q = min(uv, 1.0 - uv);
    return smoothstep(0.0, 2.5 / cells(), min(q.x, min(q.y, q.z)));
}

fn shash(p: vec3f) -> vec3f {
    var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.xxy + q.yxx) * q.zyx) * 2.0 - 1.0;
}
fn snoise(p: vec3f) -> vec3f {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(shash(i), shash(i + vec3f(1, 0, 0)), u.x), mix(shash(i + vec3f(0, 1, 0)), shash(i + vec3f(1, 1, 0)), u.x), u.y),
               mix(mix(shash(i + vec3f(0, 0, 1)), shash(i + vec3f(1, 0, 1)), u.x), mix(shash(i + vec3f(0, 1, 1)), shash(i + vec3f(1, 1, 1)), u.x), u.y), u.z);
}
// A curl of a vector noise: a swirling, divergence-free push.
fn curl_noise(p: vec3f) -> vec3f {
    let e = 0.1;
    let dx = (snoise(p + vec3f(e, 0, 0)) - snoise(p - vec3f(e, 0, 0))) / (2.0 * e);
    let dy = (snoise(p + vec3f(0, e, 0)) - snoise(p - vec3f(0, e, 0))) / (2.0 * e);
    let dz = (snoise(p + vec3f(0, 0, e)) - snoise(p - vec3f(0, 0, e))) / (2.0 * e);
    return vec3f(dy.z - dz.y, dz.x - dx.z, dx.y - dy.x);
}

// Each emitter's splat weight at uv (anisotropic: uv is stretched to cells).
fn splat_w(k: u32, uv: vec3f) -> f32 {
    let c = smoke.emitters[k * 3u];
    let d = (uv - c.xyz);
    return exp(-dot(d, d) / max(c.w * c.w, 1e-6));
}

// 1. Velocity: carried by itself, then pushed (splats, lift, wind, turbulence).
@compute @workgroup_size(4, 4, 4)
fn step_velocity(@builtin(global_invocation_id) id: vec3u) {
    if (!inside(id)) { return; }
    let uv = uv_of(id);
    let dt = smoke.grid.y;
    let here = textureSampleLevel(tex_a, lin3, uv, 0.0).xyz;
    let back = uv - here * dt / cells();
    var v = textureSampleLevel(tex_a, lin3, back, 0.0).xyz;
    let density = textureSampleLevel(tex_b, lin3, uv, 0.0).a;
    v *= pow(smoke.sim.x, dt * 60.0);
    v.y += smoke.sim.z * density * dt;
    v += smoke.wind.xyz * dt;
    if (smoke.sim.w > 0.0) {
        let q = uv * smoke.sim2.x + vec3f(0.0, smoke.grid.z * smoke.emit.w * 0.4, smoke.grid.z * smoke.emit.w * 0.17);
        v += curl_noise(q) * smoke.sim.w * cells() * 0.25 * dt;
    }
    // A gentle hold toward the centre line: hits never scatter it for good.
    v.x -= (uv.x - 0.5) * smoke.emit.z * cells() * dt;
    v.z -= (uv.z - 0.5) * smoke.emit.z * cells() * dt;
    if (smoke.wind.w > 0.5) {
        let n = u32(smoke.emit.x);
        for (var k = 0u; k < n; k++) {
            let w = splat_w(k, uv);
            if (w < 1e-4) { continue; }
            let vel = smoke.emitters[k * 3u + 2u];
            v = mix(v, vel.xyz * smoke.emit.y, clamp(w * dt * 12.0, 0.0, 1.0));
        }
    }
    textureStore(out_a, id, vec4f(v * walls(uv), 0.0));
}

// 2. The divergence of the pushed velocity (y), pressure 0 (x).
@compute @workgroup_size(4, 4, 4)
fn divergence(@builtin(global_invocation_id) id: vec3u) {
    if (!inside(id)) { return; }
    let p = vec3i(id);
    let div = 0.5 * (at(tex_a, p + vec3i(1, 0, 0)).x - at(tex_a, p - vec3i(1, 0, 0)).x
        + at(tex_a, p + vec3i(0, 1, 0)).y - at(tex_a, p - vec3i(0, 1, 0)).y
        + at(tex_a, p + vec3i(0, 0, 1)).z - at(tex_a, p - vec3i(0, 0, 1)).z);
    textureStore(out_a, id, vec4f(0.0, div, 0.0, 0.0));
}

// 3. Jacobi pressure steps.
@compute @workgroup_size(4, 4, 4)
fn jacobi(@builtin(global_invocation_id) id: vec3u) {
    if (!inside(id)) { return; }
    let p = vec3i(id);
    let div = at(tex_a, p).y;
    let sum = at(tex_a, p + vec3i(1, 0, 0)).x + at(tex_a, p - vec3i(1, 0, 0)).x
        + at(tex_a, p + vec3i(0, 1, 0)).x + at(tex_a, p - vec3i(0, 1, 0)).x
        + at(tex_a, p + vec3i(0, 0, 1)).x + at(tex_a, p - vec3i(0, 0, 1)).x;
    textureStore(out_a, id, vec4f((sum - div) / 6.0, div, 0.0, 0.0));
}

// 4. Subtract the pressure gradient (a = velocity, b = pressure).
@compute @workgroup_size(4, 4, 4)
fn project(@builtin(global_invocation_id) id: vec3u) {
    if (!inside(id)) { return; }
    let p = vec3i(id);
    let grad = 0.5 * vec3f(at(tex_b, p + vec3i(1, 0, 0)).x - at(tex_b, p - vec3i(1, 0, 0)).x,
        at(tex_b, p + vec3i(0, 1, 0)).x - at(tex_b, p - vec3i(0, 1, 0)).x,
        at(tex_b, p + vec3i(0, 0, 1)).x - at(tex_b, p - vec3i(0, 0, 1)).x);
    textureStore(out_a, id, vec4f((at(tex_a, p).xyz - grad) * walls(uv_of(id)), 0.0));
}

// 5. Dye: carried by the velocity (a), faded, and fed by the emitters (b = dye).
@compute @workgroup_size(4, 4, 4)
fn step_dye(@builtin(global_invocation_id) id: vec3u) {
    if (!inside(id)) { return; }
    let uv = uv_of(id);
    let dt = smoke.grid.y;
    let v = textureSampleLevel(tex_a, lin3, uv, 0.0).xyz;
    var d = textureSampleLevel(tex_b, lin3, uv - v * dt / cells(), 0.0);
    d *= pow(smoke.sim.y, dt * 60.0);
    if (smoke.wind.w > 0.5) {
        let n = u32(smoke.emit.x);
        for (var k = 0u; k < n; k++) {
            let w = splat_w(k, uv);
            if (w < 1e-4) { continue; }
            let c = smoke.emitters[k * 3u + 1u];
            let add = c.w * w * dt * smoke.emit.y;
            d += vec4f(c.rgb * add, add);
        }
    }
    d = min(d * walls(uv), vec4f(8.0));
    textureStore(out_a, id, d);
}

fn world_of(uv: vec3f) -> vec3f { return smoke.box_min.xyz + uv * smoke.box_size.xyz; }
fn uv_world(p: vec3f) -> vec3f { return (p - smoke.box_min.xyz) / smoke.box_size.xyz; }

// 6. Light each voxel (a = dye): every spot through its shadow map and through
// the smoke toward it, isotropic, plus the ambient.
@compute @workgroup_size(4, 4, 4)
fn light_voxels(@builtin(global_invocation_id) id: vec3u) {
    if (!inside(id)) { return; }
    let uv = uv_of(id);
    let p = world_of(uv);
    let here = textureSampleLevel(tex_a, lin3, uv, 0.0);
    if (here.a < 1e-3) { textureStore(out_a, id, vec4f(0.0)); return; }
    var light = vec3f(0.0);
    let lights_n = min(light_count(), u32(smoke.ambient.w));
    let steps = u32(smoke.look.z);
    for (var i = 0u; i < lights_n; i++) {
        let l = normalize(lights[i].pos.xyz - p);
        var tau = 0.0;
        for (var s = 1u; s <= steps; s++) {
            let q = uv_world(p + l * smoke.look.w * f32(s));
            if (any(q < vec3f(0.0)) || any(q > vec3f(1.0))) { break; }
            tau += textureSampleLevel(tex_a, lin3, q, 0.0).a;
        }
        light += spot_radiance(i, p, l, 1) * exp(-tau * smoke.look.x * smoke.look.w);
    }
    // Ambient, dimmed inside dense smoke.
    let amb = smoke.ambient.rgb * smoke.look2.x * exp(-here.a * 0.6);
    textureStore(out_a, id, vec4f(light * smoke.look2.y / (4.0 * PI) + amb, 0.0));
}

// ---- The march (half resolution) ----

@group(1) @binding(5) var dye_tex: texture_3d<f32>;
@group(1) @binding(6) var light_tex: texture_3d<f32>;
@group(1) @binding(7) var scene_depth: texture_depth_2d;

struct MarchOut { @builtin(position) pos: vec4f, @location(0) ndc: vec2f };

@vertex
fn vs_march(@builtin(vertex_index) v: u32) -> MarchOut {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u)) * 2.0 - 1.0;
    var out: MarchOut;
    out.pos = vec4f(p, 0.0, 1.0);
    out.ndc = p;
    return out;
}

@fragment
fn fs_march(in: MarchOut) -> @location(0) vec4f {
    let far = frame.inv_view_proj * vec4f(in.ndc, 1.0, 1.0);
    let ro = frame.cam_pos.xyz;
    let rd = normalize(far.xyz / far.w - ro);
    let lo = smoke.box_min.xyz;
    let hi = lo + smoke.box_size.xyz;
    let inv = 1.0 / rd;
    let t0 = (lo - ro) * inv;
    let t1 = (hi - ro) * inv;
    let tn = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));
    let tf = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
    if (tf <= max(tn, 0.0)) { return vec4f(0.0, 0.0, 0.0, 1.0); }
    // Stop at the scene: its depth at the matching full-resolution pixel.
    let hi_px = vec2i(textureDimensions(scene_depth)) - 1;
    let px = clamp(vec2i(in.pos.xy * 2.0), vec2i(0), hi_px);
    let fwd = -vec3f(frame.view[0][2], frame.view[1][2], frame.view[2][2]);
    let scene_t = linear_depth(textureLoad(scene_depth, px, 0)) / max(dot(rd, fwd), 1e-3);
    let start = max(tn, frame.cam_pos.w);
    let end = min(tf, scene_t);
    if (end <= start) { return vec4f(0.0, 0.0, 0.0, 1.0); }
    let n = smoke.box_size.w;
    let ds = (tf - max(tn, 0.0)) / n;
    // Interleaved gradient noise, turned each frame: TAA smooths the steps.
    let jitter = fract(52.9829189 * fract(dot(in.pos.xy + frame.misc.z * vec2f(5.588238, 5.588238), vec2f(0.06711056, 0.00583715))));
    var t = start + ds * jitter;
    var trans = 1.0;
    var color = vec3f(0.0);
    let sigma_k = smoke.look.x;
    for (var i = 0u; i < 160u; i++) {
        if (t >= end || f32(i) >= n * 1.5 || trans < 0.01) { break; }
        let w = ro + rd * t;
        let q = uv_world(w);
        let d = textureSampleLevel(dye_tex, lin3, q, 0.0);
        if (d.a > 1e-3) {
            let tint = d.rgb / d.a;
            // Wisps finer than the grid: a folded lace that drifts with the
            // clock, carving the coarse density into curls and sheets.
            // (Turned off the axes so no lattice shows.)
            let r = mat3x3f(0.80, 0.36, -0.48, -0.60, 0.48, -0.64, 0.0, 0.80, 0.60);
            let k = r * (w * smoke.look2.z) + vec3f(0.0, -smoke.grid.z * 0.35, smoke.grid.z * 0.11);
            let fold = dot(sin(k), cos(k.zxy * 1.31 + 0.7));
            let lace = dot(sin(r * k * 2.37 + fold), cos(k.yzx * 2.11));
            let wisps = mix(1.0, smoothstep(-1.2, 1.3, fold + 0.55 * lace + d.a * 0.7) * 1.8, 0.85);
            // Fade toward the box faces so the volume never shows its edges.
            let edge = min(q, 1.0 - q);
            let face = smoothstep(0.0, 0.12, min(edge.x, min(edge.y, edge.z)));
            let sigma = d.a * sigma_k * wisps * face;
            let step_t = exp(-sigma * min(ds, end - t));
            let lit = textureSampleLevel(light_tex, lin3, q, 0.0).rgb;
            let radiance = tint * (lit + smoke.look.y * (1.0 + smoke.look2.w) * 0.25);
            color += trans * radiance * (1.0 - step_t);
            trans *= step_t;
        }
        t += ds;
    }
    return vec4f(color, trans);
}

