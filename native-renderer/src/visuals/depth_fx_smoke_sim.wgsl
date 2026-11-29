// ================================================================ Motion Smoke
// p0 emission, p1 rise, p2 swirl, p3 fade, p4 push, p5 body glow, p6 obstacle
@group(0) @binding(2) var<storage, read_write> vel_a: array<vec2<f32>>;
@group(0) @binding(3) var<storage, read_write> vel_b: array<vec2<f32>>;
@group(0) @binding(4) var<storage, read_write> dye_a: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> dye_b: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read_write> prs_a: array<f32>;
@group(0) @binding(7) var<storage, read_write> prs_b: array<f32>;
@group(0) @binding(8) var<storage, read_write> aux: array<f32>; // divergence, then curl

fn cell(id: u32) -> vec2<i32> { let s = sim_size(); return vec2<i32>(i32(id % s.x), i32(id / s.x)); }
fn idx(c: vec2<i32>) -> u32 {
    let s = vec2<i32>(sim_size());
    let q = clamp(c, vec2<i32>(0), s - 1);
    return u32(q.y * s.x + q.x);
}
fn cell_to_depth(c: vec2<i32>) -> vec2<f32> {
    let s = vec2<f32>(sim_size());
    return (vec2<f32>(c) + 0.5) / s * vec2<f32>(f32(DW), f32(DH));
}
fn sample_vel(pos: vec2<f32>) -> vec2<f32> {
    let i = vec2<i32>(floor(pos - 0.5)); let f = fract(pos - 0.5);
    return mix(mix(vel_a[idx(i)], vel_a[idx(i + vec2<i32>(1, 0))], f.x), mix(vel_a[idx(i + vec2<i32>(0, 1))], vel_a[idx(i + vec2<i32>(1, 1))], f.x), f.y);
}
fn sample_vel_b(pos: vec2<f32>) -> vec2<f32> {
    let i = vec2<i32>(floor(pos - 0.5)); let f = fract(pos - 0.5);
    return mix(mix(vel_b[idx(i)], vel_b[idx(i + vec2<i32>(1, 0))], f.x), mix(vel_b[idx(i + vec2<i32>(0, 1))], vel_b[idx(i + vec2<i32>(1, 1))], f.x), f.y);
}
fn sample_dye(pos: vec2<f32>) -> vec4<f32> {
    let i = vec2<i32>(floor(pos - 0.5)); let f = fract(pos - 0.5);
    return mix(mix(dye_a[idx(i)], dye_a[idx(i + vec2<i32>(1, 0))], f.x), mix(dye_a[idx(i + vec2<i32>(0, 1))], dye_a[idx(i + vec2<i32>(1, 1))], f.x), f.y);
}
fn in_sim(id: u32) -> bool { let s = sim_size(); return id < s.x * s.y; }

// Moving body pixels inject smoke and push it out of the body and upward.
@compute @workgroup_size(64) fn cs_inject(@builtin(global_invocation_id) g: vec3<u32>) {
    if (!in_sim(g.x)) { return; }
    let c = cell(g.x);
    let pd = cell_to_depth(c);
    let here = depth_soft(pd, 2.0);
    let d = vec4<f32>(0.0, here.x, here.y, 1.0);
    // Outward = away from the body, from the soft mask's gradient.
    let r = 6.0;
    let ml = depth_soft(pd + vec2<f32>(-r, 0.0), 3.0).x;
    let mr = depth_soft(pd + vec2<f32>(r, 0.0), 3.0).x;
    let mu = depth_soft(pd + vec2<f32>(0.0, -r), 3.0).x;
    let mdn = depth_soft(pd + vec2<f32>(0.0, r), 3.0).x;
    let outward = -vec2<f32>(mr - ml, mdn - mu);
    let m = smoothstep(0.05, 0.6, d.z) * (0.6 + 0.8 * audio_level());
    var v = vel_a[g.x];
    let swirl_seed = sin(f32(c.x) * 0.31 + time() * 1.7) * cos(f32(c.y) * 0.27 - time() * 1.3);
    v += (outward * 60.0 * p(4u) + vec2<f32>(swirl_seed * 10.0, -p(1u) * 18.0)) * m * dt() * 4.0;
    // Edge glow: the body outline breathes a little smoke even when still.
    let edge = clamp(length(outward), 0.0, 1.0) * d.y;
    let amount = (m * p(0u) + edge * 0.01 * p(5u)) * dt() * 5.0;
    let hue = fract(f32(c.y) / f32(sim_size().y) * 0.6 + time() * 0.03);
    var col = palette3(hue);
    if (uf(35u) > 0.5) {
        // Ink Flow: one ink per limb, by the direction from the body centre
        // (up = head, the sides = arms, down = legs). The beat rotates them.
        let rel = pd - tracked_px(0u);
        let ang = atan2(rel.y, rel.x) / 6.2831853 + 0.5;
        let limb = (u32(floor(ang * 4.0 + 0.5)) + u32(uf(33u))) % 4u;
        var inks = array<vec3<f32>, 4>(pal_mid(), pal_fringe(), pal_extra(), mix(pal_mid(), pal_extra(), 0.5) * 1.2);
        col = inks[limb];
    }
    var dye = dye_a[g.x];
    dye = vec4<f32>(dye.rgb + col * amount, dye.a + amount);
    if (p(6u) > 0.5 && d.y > 0.5 && d.z < 0.05) { v = v * 0.5; }
    vel_a[g.x] = v;
    dye_a[g.x] = dye;
}

@compute @workgroup_size(64) fn cs_advect_vel(@builtin(global_invocation_id) g: vec3<u32>) {
    if (!in_sim(g.x)) { return; }
    let c = vec2<f32>(cell(g.x)) + 0.5;
    let back = c - vel_a[g.x] * dt();
    // Buoyancy from the smoke itself, plus velocity decay.
    var v = sample_vel(back) * 0.995;
    v.y -= dye_a[g.x].a * p(1u) * dt() * 2.0;
    vel_b[g.x] = v;
}

@compute @workgroup_size(64) fn cs_curl(@builtin(global_invocation_id) g: vec3<u32>) {
    if (!in_sim(g.x)) { return; }
    let c = cell(g.x);
    let r = vel_b[idx(c + vec2<i32>(1, 0))].y; let l = vel_b[idx(c - vec2<i32>(1, 0))].y;
    let t = vel_b[idx(c + vec2<i32>(0, 1))].x; let b = vel_b[idx(c - vec2<i32>(0, 1))].x;
    aux[g.x] = 0.5 * ((r - l) - (t - b));
}

@compute @workgroup_size(64) fn cs_vorticity(@builtin(global_invocation_id) g: vec3<u32>) {
    if (!in_sim(g.x)) { return; }
    let c = cell(g.x);
    let dx = abs(aux[idx(c + vec2<i32>(1, 0))]) - abs(aux[idx(c - vec2<i32>(1, 0))]);
    let dy = abs(aux[idx(c + vec2<i32>(0, 1))]) - abs(aux[idx(c - vec2<i32>(0, 1))]);
    let n = vec2<f32>(dx, dy) / (length(vec2<f32>(dx, dy)) + 1e-5);
    let w = aux[g.x];
    vel_a[g.x] = vel_b[g.x] + vec2<f32>(n.y * w, -n.x * w) * p(2u) * 5.0 * dt();
}

@compute @workgroup_size(64) fn cs_divergence(@builtin(global_invocation_id) g: vec3<u32>) {
    if (!in_sim(g.x)) { return; }
    let c = cell(g.x);
    let r = vel_a[idx(c + vec2<i32>(1, 0))].x; let l = vel_a[idx(c - vec2<i32>(1, 0))].x;
    let t = vel_a[idx(c + vec2<i32>(0, 1))].y; let b = vel_a[idx(c - vec2<i32>(0, 1))].y;
    aux[g.x] = 0.5 * ((r - l) + (t - b));
}

@compute @workgroup_size(64) fn cs_jacobi_ab(@builtin(global_invocation_id) g: vec3<u32>) {
    if (!in_sim(g.x)) { return; }
    let c = cell(g.x);
    prs_b[g.x] = 0.25 * (prs_a[idx(c + vec2<i32>(1, 0))] + prs_a[idx(c - vec2<i32>(1, 0))]
        + prs_a[idx(c + vec2<i32>(0, 1))] + prs_a[idx(c - vec2<i32>(0, 1))] - aux[g.x]);
}

@compute @workgroup_size(64) fn cs_jacobi_ba(@builtin(global_invocation_id) g: vec3<u32>) {
    if (!in_sim(g.x)) { return; }
    let c = cell(g.x);
    prs_a[g.x] = 0.25 * (prs_b[idx(c + vec2<i32>(1, 0))] + prs_b[idx(c - vec2<i32>(1, 0))]
        + prs_b[idx(c + vec2<i32>(0, 1))] + prs_b[idx(c - vec2<i32>(0, 1))] - aux[g.x]);
}

@compute @workgroup_size(64) fn cs_project(@builtin(global_invocation_id) g: vec3<u32>) {
    if (!in_sim(g.x)) { return; }
    let c = cell(g.x);
    let gx = prs_a[idx(c + vec2<i32>(1, 0))] - prs_a[idx(c - vec2<i32>(1, 0))];
    let gy = prs_a[idx(c + vec2<i32>(0, 1))] - prs_a[idx(c - vec2<i32>(0, 1))];
    var v = vel_a[g.x] - 0.5 * vec2<f32>(gx, gy);
    let s = vec2<i32>(sim_size());
    if (c.x <= 0 || c.y <= 0 || c.x >= s.x - 1 || c.y >= s.y - 1) { v = v * 0.5; }
    vel_b[g.x] = v;
}

@compute @workgroup_size(64) fn cs_advect_dye(@builtin(global_invocation_id) g: vec3<u32>) {
    if (!in_sim(g.x)) { return; }
    let c = vec2<f32>(cell(g.x)) + 0.5;
    let back = c - vel_b[g.x] * dt();
    // Fade: p3 is how much smoke survives a second.
    let keep = pow(clamp(p(3u), 0.01, 0.999), dt());
    dye_b[g.x] = sample_dye(back) * keep;
}

@compute @workgroup_size(64) fn cs_commit(@builtin(global_invocation_id) g: vec3<u32>) {
    if (!in_sim(g.x)) { return; }
    vel_a[g.x] = vel_b[g.x];
    dye_a[g.x] = dye_b[g.x];
}

