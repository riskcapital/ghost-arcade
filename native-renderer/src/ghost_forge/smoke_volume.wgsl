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
    sim2: vec4f,     // turbulence scale, splat radius (uv), erosion (0..1), unused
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
    // Smoke cools as it climbs: the lift fades in the top of the box.
    v.y += smoke.sim.z * density * dt * (1.0 - smoothstep(0.5, 0.92, uv.y));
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
    // ... and thins out under the ceiling instead of pooling against it.
    d *= mix(1.0, pow(0.93, dt * 60.0), smoothstep(0.62, 0.97, uv.y));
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

// 0. Once: a tiling detail volume. r = billows (inverted cells), g = fbm,
// b = fine fbm, a = fine billows. Every octave wraps on the texture.
fn phash(c: vec3i, period: i32) -> vec3f {
    let w = ((c % period) + period) % period;
    return shash(vec3f(w) + 0.5) * 0.5 + 0.5;
}
fn pvalue(p: vec3f, period: i32) -> f32 {
    let i = vec3i(floor(p));
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = mix(mix(phash(i, period).x, phash(i + vec3i(1, 0, 0), period).x, u.x), mix(phash(i + vec3i(0, 1, 0), period).x, phash(i + vec3i(1, 1, 0), period).x, u.x), u.y);
    let b = mix(mix(phash(i + vec3i(0, 0, 1), period).x, phash(i + vec3i(1, 0, 1), period).x, u.x), mix(phash(i + vec3i(0, 1, 1), period).x, phash(i + vec3i(1, 1, 1), period).x, u.x), u.y);
    return mix(a, b, u.z);
}
fn pcells(p: vec3f, period: i32) -> f32 {
    let i = vec3i(floor(p));
    let f = fract(p);
    var best = 9.0;
    for (var z = -1; z <= 1; z++) {
        for (var y = -1; y <= 1; y++) {
            for (var x = -1; x <= 1; x++) {
                let o = vec3i(x, y, z);
                let d = vec3f(o) + phash(i + o, period) - f;
                best = min(best, dot(d, d));
            }
        }
    }
    return 1.0 - clamp(sqrt(best), 0.0, 1.0);
}
@compute @workgroup_size(4, 4, 4)
fn make_noise(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(out_a).x;
    if (any(id >= vec3u(size))) { return; }
    let uv = (vec3f(id) + 0.5) / f32(size);
    let billow = pcells(uv * 4.0, 4) * 0.6 + pcells(uv * 8.0, 8) * 0.3 + pcells(uv * 16.0, 16) * 0.1;
    let fbm = pvalue(uv * 8.0, 8) * 0.55 + pvalue(uv * 16.0, 16) * 0.3 + pvalue(uv * 32.0, 32) * 0.15;
    let fine = pvalue(uv * 16.0, 16) * 0.5 + pvalue(uv * 32.0, 32) * 0.5;
    let fine_b = pcells(uv * 12.0, 12) * 0.65 + pcells(uv * 24.0, 24) * 0.35;
    textureStore(out_a, id, vec4f(billow, fbm, fine, fine_b));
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
        let od = tau * smoke.look.x * smoke.look.w;
        // 4-octave Wrenninge multi-scattering + Beer-Powder silver lining so
        // dense plumes glow richly from within instead of turning flat grey.
        var ms = 0.0;
        var a = 1.0;
        var b = 1.0;
        for (var oct = 0; oct < 4; oct++) {
            ms += a * exp(-od * b);
            a *= 0.5;
            b *= 0.5;
        }
        let powder = 1.0 - 0.35 * exp(-od * 2.0);
        light += spot_radiance(i, p, l, 1) * (ms * 0.54 * powder);
    }
    // Ambient, dimmed inside dense smoke.
    let amb = smoke.ambient.rgb * smoke.look2.x * exp(-here.a * 0.6);
    textureStore(out_a, id, vec4f(light * smoke.look2.y / (4.0 * PI) + amb, 0.0));
}

// ---- The march (half resolution) ----

@group(1) @binding(5) var dye_tex: texture_3d<f32>;
@group(1) @binding(6) var light_tex: texture_3d<f32>;
@group(1) @binding(7) var scene_depth: texture_depth_2d;
@group(1) @binding(8) var vel_tex: texture_3d<f32>;
@group(1) @binding(9) var noise_tex: texture_3d<f32>;
@group(1) @binding(10) var rep3: sampler;

// Detail finer than the grid, carried by the flow: two phases of the noise
// each ride the local velocity for one period, cross-fading so neither ever
// stretches far (a flow map). Returns the detail in 0..1.
struct Flow { a: vec3f, b: vec3f, w: f32 };
fn flow_at(w: vec3f, q: vec3f) -> Flow {
    var vel = textureSampleLevel(vel_tex, lin3, q, 0.0).xyz / cells() * smoke.box_size.xyz;
    // Fast flow would smear the detail into streaks over a phase: cap the ride.
    let speed = length(vel);
    vel *= min(1.0, 0.5 / max(speed, 1e-4));
    let period = 1.0;
    let ph = smoke.grid.z / period;
    let pa = fract(ph);
    let pb = fract(ph + 0.5);
    // Each phase jumps to a fresh offset when it restarts (at zero weight).
    let ja = floor(ph) * vec3f(0.37, 0.61, 0.23);
    let jb = floor(ph + 0.5) * vec3f(0.53, 0.29, 0.71) + 0.5;
    var f: Flow;
    f.a = w - vel * pa * period + ja;
    f.b = w - vel * pb * period + jb;
    f.w = 1.0 - abs(2.0 * pa - 1.0);
    return f;
}
fn detail(f: Flow, shift: vec3f) -> f32 {
    let s = smoke.look2.z;
    let a = textureSampleLevel(noise_tex, rep3, (f.a + shift) * s * 0.11, 0.0);
    let b = textureSampleLevel(noise_tex, rep3, (f.b + shift) * s * 0.11, 0.0);
    let c = textureSampleLevel(noise_tex, rep3, (f.a + shift) * s * 0.29 + 0.31, 0.0);
    let e = textureSampleLevel(noise_tex, rep3, (f.b + shift) * s * 0.29 + 0.67, 0.0);
    let coarse = mix(b.r, a.r, f.w) * 0.45 + mix(b.g, a.g, f.w) * 0.55;
    let fine = mix(e.a, c.a, f.w) * 0.6 + mix(e.b, c.b, f.w) * 0.4;
    // The cross-fade flattens the noise; stretch it back to full contrast.
    return smoothstep(0.3, 0.74, coarse * 0.68 + fine * 0.32);
}
// The coarse octave only (two fetches): enough for the shadow a short way off.
fn detail_coarse(f: Flow, shift: vec3f) -> f32 {
    let s = smoke.look2.z;
    let a = textureSampleLevel(noise_tex, rep3, (f.a + shift) * s * 0.11, 0.0);
    let b = textureSampleLevel(noise_tex, rep3, (f.b + shift) * s * 0.11, 0.0);
    return smoothstep(0.3, 0.74, mix(b.r, a.r, f.w) * 0.45 + mix(b.g, a.g, f.w) * 0.55);
}
// Erode the coarse density by the detail: thin smoke frays into wisps, the
// core stays whole. Returns the share of the density that remains.
fn erode(dn: f32, det: f32) -> f32 {
    let lo = (1.0 - det) * smoke.sim2.z;
    return clamp((dn - lo) / max(1.0 - lo, 0.05), 0.0, 1.0);
}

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
    // The key light's direction (first spot) and a forward-scatter lobe for it.
    var key_dir = vec3f(0.0, 1.0, 0.0);
    var phase_gain = 1.0;
    if (light_count() > 0u) {
        let mid = smoke.box_min.xyz + smoke.box_size.xyz * 0.5;
        key_dir = normalize(lights[0].pos.xyz - mid);
        let mu = dot(rd, key_dir);
        // Henyey-Greenstein (g 0.35) relative to isotropic, softened.
        let hg = (1.0 - 0.1225) / pow(1.0 + 0.1225 - 0.7 * mu, 1.5);
        phase_gain = mix(1.0, hg, 0.6);
    }
    for (var i = 0u; i < 160u; i++) {
        if (t >= end || f32(i) >= n * 1.5 || trans < 0.01) { break; }
        let w = ro + rd * t;
        let q = uv_world(w);
        let d = textureSampleLevel(dye_tex, lin3, q, 0.0);
        if (d.a > 1e-3) {
            let tint = d.rgb / d.a;
            let dn = 1.0 - exp(-d.a * 1.4);
            let fl = flow_at(w, q);
            let det = detail(fl, vec3f(0.0));
            let keep = erode(dn, det);
            // Fade toward the box faces so the volume never shows its edges.
            let edge = min(q, 1.0 - q);
            let face = smoothstep(0.0, 0.12, min(edge.x, min(edge.y, edge.z)));
            let sigma = d.a * sigma_k * (keep / max(dn, 1e-3)) * face;
            if (sigma > 1e-4) {
                let step_t = exp(-sigma * min(ds, end - t));
                var lit = textureSampleLevel(light_tex, lin3, q, 0.0).rgb;
                // Shadow finer than the grid: the eroded smoke a short way
                // toward the key light, so every curl is modelled by it.
                let reach = smoke.box_min.w * 2.0;
                let det_l = detail_coarse(fl, key_dir * reach);
                let det_f = detail_coarse(fl, key_dir * reach * 2.5);
                let ahead = erode(dn, det_l) + erode(dn, det_f) * 1.5;
                let occ = d.a * sigma_k * (ahead / max(dn, 1e-3)) * reach;
                lit *= mix(1.0, exp(-occ), 0.9);
                // Powder: thin edges catch the light, dense cores darken a little inside.
                let powder = 1.0 - 0.45 * exp(-sigma * ds * 3.0);
                let radiance = tint * (lit * powder * phase_gain + smoke.look.y * (1.0 + smoke.look2.w) * 0.25);
                color += trans * radiance * (1.0 - step_t);
                trans *= step_t;
            }
        }
        t += ds;
    }
    return vec4f(color, trans);
}

