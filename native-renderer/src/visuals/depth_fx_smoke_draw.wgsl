// Motion Smoke drawing: reads the solved dye (read-only here).
@group(0) @binding(5) var<storage, read> dye_b: array<vec4<f32>>;
fn idx(c: vec2<i32>) -> u32 {
    let s = vec2<i32>(sim_size());
    let q = clamp(c, vec2<i32>(0), s - 1);
    return u32(q.y * s.x + q.x);
}
fn smoke_at(uv: vec2<f32>) -> vec4<f32> {
    let pd = out_to_depth(uv);
    let pos = pd / vec2<f32>(f32(DW), f32(DH)) * vec2<f32>(sim_size());
    let i = vec2<i32>(floor(pos - 0.5)); let f = fract(pos - 0.5);
    return mix(mix(dye_b[idx(i)], dye_b[idx(i + vec2<i32>(1, 0))], f.x), mix(dye_b[idx(i + vec2<i32>(0, 1))], dye_b[idx(i + vec2<i32>(1, 1))], f.x), f.y);
}

@fragment fn fs_smoke(in: FullOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    let s = smoke_at(uv);
    let e = 1.5 / out_size();
    let gx = smoke_at(uv + vec2<f32>(e.x, 0.0)).a - smoke_at(uv - vec2<f32>(e.x, 0.0)).a;
    let gy = smoke_at(uv + vec2<f32>(0.0, e.y)).a - smoke_at(uv - vec2<f32>(0.0, e.y)).a;
    // Light from above-left: billows read as volume.
    let lit = clamp(0.65 - (gx * 0.8 + gy * 1.1) * 3.0, 0.2, 1.4);
    let dens = 1.0 - exp(-s.a * 1.6);
    let tint = s.rgb / max(s.a, 1e-3);
    var col = tint * dens * lit;
    // Body: a dark core with a palette rim, so the smoke pours off a figure.
    let pd = out_to_depth(uv);
    let mk = depth_bilinear_mask(pd);
    let rim = clamp(mk - depth_bilinear_mask(pd + vec2<f32>(3.0, 3.0)), 0.0, 1.0) + clamp(mk - depth_bilinear_mask(pd - vec2<f32>(3.0, 3.0)), 0.0, 1.0);
    col += pal_fringe() * rim * p(5u) * 1.5;
    col = mix(col, col * 0.35, mk * 0.6 * (1.0 - dens));
    let c = tone(col * 1.4);
    let a = clamp(max(dens, rim * p(5u)) + bg_alpha(), 0.0, 1.0);
    return vec4<f32>(c, a);
}

