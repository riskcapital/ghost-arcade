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
    // Shading from the density gradient over a wide footprint (a few sim
    // cells), so the light rolls over billows instead of catching cells.
    let e = 3.0 / vec2<f32>(sim_size()) * vec2<f32>(0.75, 1.0);
    let gx = smoke_at(uv + vec2<f32>(e.x, 0.0)).a - smoke_at(uv - vec2<f32>(e.x, 0.0)).a;
    let gy = smoke_at(uv + vec2<f32>(0.0, e.y)).a - smoke_at(uv - vec2<f32>(0.0, e.y)).a;
    let lit = clamp(0.75 - (gx * 0.6 + gy * 0.9) * 1.2, 0.35, 1.25);
    let dens = 1.0 - exp(-s.a * 1.4);
    let tint = s.rgb / max(s.a, 1e-3);
    var col = tint * dens * lit;
    // Glow: the density spread over two rings of taps, added as light.
    var halo = 0.0;
    for (var k = 0; k < 8; k++) {
        let a = f32(k) * 0.785398;
        let o = vec2<f32>(cos(a), sin(a));
        halo += smoke_at(uv + o * e * 2.5).a * 0.6 + smoke_at(uv + o * e * 6.0).a * 0.4;
    }
    halo = 1.0 - exp(-halo / 8.0 * 1.2);
    col += mix(tint, pal_fringe(), 0.35) * halo * 0.45;
    // Body: a soft palette rim so the smoke pours off a figure.
    let pd = out_to_depth(uv);
    let mk = depth_soft(pd, 1.5).x;
    let wide = depth_soft(pd, 7.0).x;
    let rim = clamp((mk - wide) * 3.0, 0.0, 1.0) + clamp((wide - mk) * 1.5, 0.0, 1.0) * mk;
    col += pal_fringe() * rim * p(5u);
    col = mix(col, col * 0.4, mk * 0.5 * (1.0 - dens));
    let c = tone(col * 1.5);
    let a = clamp(max(max(dens, halo * 0.6), rim * p(5u)) + bg_alpha(), 0.0, 1.0);
    return vec4<f32>(c, a);
}

// Ink Flow: the same fluid drawn as marbled ink on a dark ground.
@fragment fn fs_ink(in: FullOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    let s = smoke_at(uv);
    let e = 2.0 / vec2<f32>(sim_size()) * vec2<f32>(0.75, 1.0);
    let gx = smoke_at(uv + vec2<f32>(e.x, 0.0)).a - smoke_at(uv - vec2<f32>(e.x, 0.0)).a;
    let gy = smoke_at(uv + vec2<f32>(0.0, e.y)).a - smoke_at(uv - vec2<f32>(0.0, e.y)).a;
    let dens = 1.0 - exp(-s.a * 2.2);
    let tint = s.rgb / max(s.a, 1e-3);
    // A faint sheen along the folds, like wet ink.
    let sheen = clamp(abs(gx) + abs(gy), 0.0, 1.0);
    var col = tint * dens * 1.3 + pal_fringe() * sheen * dens * 0.35 * p(5u);
    let pd = out_to_depth(uv);
    let mk = depth_soft(pd, 1.5).x;
    let rim = clamp((mk - depth_soft(pd, 6.0).x) * 3.0, 0.0, 1.0);
    col += pal_fringe() * rim * 0.4 * p(5u);
    let c = tone(col * 1.3);
    let a = clamp(max(dens, rim * p(5u) * 0.4) + bg_alpha(), 0.0, 1.0);
    return vec4<f32>(c + pal_core() * 0.06 * bg_alpha() * (1.0 - dens), a);
}
