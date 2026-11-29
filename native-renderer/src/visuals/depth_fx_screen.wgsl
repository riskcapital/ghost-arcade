// ==================================================== full-frame looks
// Contour Field, Lumen Fog, Kaleido Bloom, Hand Arcs, Trigger Burst rings.
// Each reads only the depth data and the uniforms.

fn aspect() -> f32 { return out_size().x / max(out_size().y, 1.0); }
fn body_uv(i: u32) -> vec2<f32> { return depth_to_out(tracked_px(i)); }
fn soft_mask(uv: vec2<f32>, r: f32) -> f32 { return depth_soft(out_to_depth(uv), r).x; }
fn soft_motion(uv: vec2<f32>, r: f32) -> f32 { return depth_soft(out_to_depth(uv), r).y; }

// Body depth (m) averaged over a few valid taps, for steady topo lines.
fn body_depth(pd: vec2<f32>) -> vec2<f32> {
    var z = 0.0;
    var n = 0.0;
    for (var k = 0; k < 5; k++) {
        let o = select(vec2<f32>(0.0), vec2<f32>(cos(f32(k) * 1.5708), sin(f32(k) * 1.5708)) * 2.0, k > 0);
        let t = depth_texel(vec2<i32>(pd + o));
        if (t.y > 0.5 && t.w > 0.5) { z += t.x; n += 1.0; }
    }
    return vec2<f32>(z / max(n, 1.0), n / 5.0);
}

fn finish(col: vec3<f32>) -> vec4<f32> {
    let c = tone(col);
    let a = clamp(max(max(c.r, c.g), c.b) * 1.5 + bg_alpha(), 0.0, 1.0);
    return vec4<f32>(c + pal_core() * 0.03 * bg_alpha(), a);
}

// ---------------------------------------------------------------- Contour Field
// p0 topo lines per metre, p1 field lines, p2 bend, p3 flow, p4 width, p5 fill.
@fragment fn fs_contour(in: FullOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    let pd = out_to_depth(uv);
    let bd = body_depth(pd);
    let m = soft_mask(uv, 1.5);
    let blur = soft_mask(uv, 10.0) * 0.45 + soft_mask(uv, 26.0) * 0.35 + soft_mask(uv, 52.0) * 0.2;
    let mot = soft_motion(uv, 12.0);
    let w = p(4u);
    // Field lines: horizontal streamlines lifted over the body.
    let lines = p(1u) * (1.0 + audio_mid() * 0.6);
    let psi = (uv.y - blur * 0.22 * p(2u)) * lines + time() * p(3u);
    let fpsi = fract(psi);
    let dpsi = min(fpsi, 1.0 - fpsi) / max(fwidth(psi), 1e-4);
    let field = 1.0 - clamp(dpsi - w * 0.5, 0.0, 1.0);
    // Topo lines on the body from its depth.
    let topo_v = bd.x * p(0u) * (1.0 + audio_mid() * 0.6);
    let ft = fract(topo_v);
    let dt_ = min(ft, 1.0 - ft) / max(fwidth(topo_v), 1e-4);
    let topo = (1.0 - clamp(dt_ - w * 0.6, 0.0, 1.0)) * step(0.6, bd.y);
    var col = pal_mid() * field * (0.25 + blur * 1.2 + mot * 1.5) * (1.0 - m * 0.85);
    col += palette3(fract(bd.x * 0.45 + 0.3)) * topo * m * (1.2 + mot * 2.0);
    col += pal_core() * 2.0 * m * p(5u) + pal_fringe() * clamp((m - soft_mask(uv, 5.0)) * 4.0, 0.0, 1.0) * 0.6;
    return finish(col * 1.3);
}

// ---------------------------------------------------------------- Lumen Fog
// p0 fog, p1 ray length, p2 light height, p3 rim, p4 drift, p5 body darkness.
@fragment fn fs_fog(in: FullOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    var light = vec2<f32>(0.5, 0.22);
    if (body_present()) { light = body_uv(0u) - vec2<f32>(0.0, p(2u) * 0.35); }
    let fog = p(0u) * (0.7 + audio_level() * 0.8);
    let drift = time() * p(4u);
    let mist = fbm2(uv * vec2<f32>(aspect(), 1.0) * 3.0 + vec2<f32>(drift * 0.6, -drift * 0.25));
    // March toward the light: unblocked steps add light, so shafts stream
    // past the body's edges and the body itself stands dark against them.
    let steps = 28;
    let jitter = hash(u32(in.pos.x) * 1973u + u32(in.pos.y) * 9277u + frame_seed() * 26699u);
    let stepv = (light - uv) * p(1u) / f32(steps);
    var pos = uv + stepv * jitter;
    var shafts = 0.0;
    var decay = 1.0;
    for (var k = 0; k < steps; k++) {
        let t = depth_texel(vec2<i32>(out_to_depth(pos)));
        shafts += (1.0 - t.y) * decay;
        decay *= 0.955;
        pos += stepv;
    }
    shafts = shafts / f32(steps);
    let dl = length((uv - light) * vec2<f32>(aspect(), 1.0));
    let glow = exp(-dl * 3.2) * 1.4 + exp(-dl * 12.0) * 2.0;
    let m = soft_mask(uv, 2.5);
    let rim = clamp((m - soft_mask(uv, 9.0)) * 2.5, 0.0, 1.0);
    var col = mix(pal_mid(), pal_fringe(), 0.4) * shafts * shafts * fog * (0.55 + mist * 0.9) * 2.2;
    col += pal_fringe() * glow * fog * 0.5 * (1.0 - m);
    col += pal_mid() * mist * fog * 0.08;
    col = col * (1.0 - m * p(5u));
    col += pal_fringe() * rim * p(3u) * (0.6 + glow);
    return finish(col);
}

// ---------------------------------------------------------------- Kaleido Bloom
// p0 folds, p1 open on motion, p2 spin, p3 dot size, p4 zoom, p5 dot spacing.
@fragment fn fs_kaleido(in: FullOut) -> @location(0) vec4<f32> {
    let c = (in.uv - 0.5) * vec2<f32>(aspect(), 1.0);
    let r = length(c);
    let folds = max(2.0, round(p(0u)));
    let sector = 6.2831853 / folds;
    let spin = time() * p(2u) * 0.3 + audio_level() * 0.4;
    var a = atan2(c.y, c.x) + spin;
    a = a - floor(a / sector) * sector;
    a = min(a, sector - a);
    let open = 1.0 + body_motion() * p(1u) * 2.5 + audio_level() * 0.3;
    let rr = r / (p(4u) * open);
    let centre = select(vec2<f32>(320.0, 240.0), tracked_px(0u), body_present());
    let src = centre + vec2<f32>(cos(a + 1.5708), -sin(a + 1.5708)) * rr * f32(DH) * 0.95;
    let spacing = max(2.0, p(5u));
    let cell = floor(src / spacing);
    let cc = (cell + 0.5) * spacing;
    let inside = f32(all(cc >= vec2<f32>(0.0)) && all(cc < vec2<f32>(f32(DW), f32(DH))));
    let t = depth_texel(vec2<i32>(cc)) * inside;
    let d = length(src - cc) / spacing;
    let size = p(3u) * 0.5 * (0.6 + t.z * 0.8);
    let dotv = smoothstep(size, size * 0.4, d) * t.y;
    let halo = exp(-d * d * 5.0) * t.y * 0.25;
    let hue = fract(t.x * 0.35 + r * 0.9 - time() * 0.04);
    var col = palette3(hue) * (dotv * 1.6 + halo) * (0.8 + t.z * 2.0);
    col += pal_mid() * exp(-r * 6.0) * 0.15 * (1.0 + audio_level());
    return finish(col);
}

// ---------------------------------------------------------------- Hand Arcs
// p0 brightness, p1 jaggedness, p2 branches to the body, p3 width,
// p4 flicker rate, p5 body glow.
fn bolt(pp: vec2<f32>, a: vec2<f32>, b: vec2<f32>, seed: f32, amp: f32) -> f32 {
    let ab = b - a;
    let len2 = max(dot(ab, ab), 1e-6);
    let t = dot(pp - a, ab) / len2;
    let len = sqrt(len2);
    let n = vec2<f32>(-ab.y, ab.x) / len;
    let tc = clamp(t, 0.0, 1.0);
    let env = sin(3.14159 * tc);
    let off = ((noise2(vec2<f32>(tc * 7.0, seed)) - 0.5) * 1.0
        + (noise2(vec2<f32>(tc * 23.0, seed + 5.3)) - 0.5) * 0.35) * amp * len * env;
    let along = dot(pp - a, n) - off;
    if (t < 0.0) { return length(pp - a); }
    if (t > 1.0) { return length(pp - b); }
    return abs(along);
}

@fragment fn fs_arcs(in: FullOut) -> @location(0) vec4<f32> {
    let asp = vec2<f32>(aspect(), 1.0);
    let pp = in.uv * asp;
    let m = soft_mask(in.uv, 1.5);
    let edge = clamp((m - soft_mask(in.uv, 6.0)) * 3.0, 0.0, 1.0);
    var col = pal_mid() * edge * p(5u) * 0.6 + pal_core() * m * 0.5 * p(5u);
    if (body_present()) {
        let l = body_uv(1u) * asp;
        let r = body_uv(2u) * asp;
        let b = body_uv(0u) * asp;
        let rate = p(4u) * (1.0 + audio_high() * 1.5);
        let seed = floor(time() * rate);
        let span = length(r - l);
        // Hands close: a loose, wild arc; far apart: drawn tight.
        let amp = p(1u) * 0.32 / (1.0 + span * 2.5) * (1.0 + audio_high());
        let w = 0.0015 * p(3u);
        var d = bolt(pp, l, r, seed, amp);
        d = min(d, bolt(pp, l, r, seed + 31.7, amp * 0.8) + 0.0005);
        var arcs = w / (d + w) * 0.9 + exp(-d / (w * 0.6)) * 1.5;
        let bd = min(bolt(pp, l, b, seed + 11.0, amp * 1.4), bolt(pp, r, b, seed + 17.0, amp * 1.4));
        arcs += (w / (bd + w) * 0.5 + exp(-bd / (w * 0.5)) * 0.7) * p(2u);
        let reach = clamp(hand_reach(0u) + hand_reach(1u), 0.0, 1.0);
        let hands = exp(-length(pp - l) * 40.0) + exp(-length(pp - r) * 40.0);
        let flick = 0.75 + 0.25 * hash(u32(seed) * 977u);
        col += (mix(pal_mid(), pal_fringe(), clamp(arcs - 0.6, 0.0, 1.0)) * arcs + pal_fringe() * hands * 1.5)
            * p(0u) * flick * (0.5 + reach);
    }
    return finish(col);
}

// ---------------------------------------------------------------- Trigger Burst
// p0 speed, p1 ring width, p3 floor rings, p5 body glow.
@fragment fn fs_burst(in: FullOut) -> @location(0) vec4<f32> {
    let asp = vec2<f32>(aspect(), 1.0);
    let pp = in.uv * asp;
    let m = soft_mask(in.uv, 1.5);
    let edge = clamp((m - soft_mask(in.uv, 6.0)) * 3.0, 0.0, 1.0);
    var energy = 0.0;
    var col = vec3<f32>(0.0);
    for (var i = 0u; i < 4u; i++) {
        let bu = burst(i);
        if (bu.x < 0.0 || bu.x > 3.0) { continue; }
        let age = bu.x;
        let fade = pow(1.0 - age / 3.0, 2.0) * bu.w;
        energy += exp(-age * 3.0) * bu.w;
        let c = depth_to_out(burst_px(i)) * asp;
        let rad = age * 0.75 * p(0u);
        let w = 0.006 * p(1u) * (1.0 + age);
        let dist = length(pp - c);
        let ring = vec3<f32>(
            exp(-abs(dist - rad * 1.02) / w),
            exp(-abs(dist - rad) / w),
            exp(-abs(dist - rad * 0.98) / w),
        );
        col += (pal_fringe() * ring + pal_mid() * ring.g * 0.6) * fade * 1.6;
        // Floor rings: flat ellipses at the bottom of the frame.
        let fc = vec2<f32>(c.x, 0.93);
        let fd = length((pp - fc) * vec2<f32>(1.0, 4.5));
        let fr = age * 0.6 * p(0u);
        col += pal_mid() * exp(-abs(fd - fr) / 0.02) * fade * p(3u) * 1.2;
        col += pal_fringe() * exp(-age * 9.0) * 0.25 * bu.w;
    }
    col += (pal_fringe() * edge + pal_mid() * m * 0.15) * p(5u) * (0.5 + energy * 2.0);
    return finish(col);
}
