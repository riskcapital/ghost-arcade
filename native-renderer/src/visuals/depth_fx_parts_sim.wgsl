// ================================================= particles and history (sim)
// parts: two vec4 per particle
//   a = (x, y, vx, vy)        depth pixels (display side), pixels per second
//   b = (life, lifespan, seed, kind)   life 1 -> 0; kind 0 = ambient, 1 = flung
// echo: one u32 per 320x240 cell, bit 0 = mask now, bit k = k advances ago.
@group(0) @binding(2) var<storage, read_write> parts: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> echo: array<u32>;

fn part_count() -> u32 { return u32(uf(96u)); }
fn rnd(i: u32, k: u32) -> f32 { return hash(i * 1664525u + k * 1013904223u + frame_seed() * 22695477u); }

// Ember Body: moving body pixels shed embers that rise and curl.
// p0 peel, p1 rise, p3 lifetime, p5 turbulence.
@compute @workgroup_size(64) fn cs_embers(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    if (i >= part_count()) { return; }
    var a = parts[i * 2u];
    var b = parts[i * 2u + 1u];
    if (b.x <= 0.0) {
        let pd = vec2<f32>(rnd(i, 1u) * f32(DW), rnd(i, 2u) * f32(DH));
        let t = depth_texel(vec2<i32>(pd));
        let prob = t.y * (0.002 + t.z * 0.2 * p(0u) * (1.0 + 2.0 * audio_bass())) * dt() * 60.0;
        if (rnd(i, 3u) < prob) {
            a = vec4<f32>(pd, (rnd(i, 4u) - 0.5) * 40.0, -20.0 - rnd(i, 5u) * 50.0);
            b = vec4<f32>(1.0, p(3u) * (0.5 + rnd(i, 6u)), rnd(i, 7u), 0.0);
        }
    } else {
        let s = a.xy * 0.012;
        let tt = time() * 0.35;
        let turb = vec2<f32>(noise2(s + vec2<f32>(tt, 0.0)) - 0.5, noise2(s + vec2<f32>(3.1, tt + 7.0)) - 0.5);
        var v = a.zw + turb * p(5u) * 420.0 * dt();
        v.y -= p(1u) * 70.0 * dt();
        v *= pow(0.4, dt());
        a = vec4<f32>(a.xy + v * dt(), v);
        b.x -= dt() / max(b.y, 0.05);
    }
    parts[i * 2u] = a;
    parts[i * 2u + 1u] = b;
}

// Plexus: ambient stars drift through the frame; moving limbs fling more
// out of the body. p2 fling.
@compute @workgroup_size(64) fn cs_plexus(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    let n = part_count();
    if (i >= n) { return; }
    var a = parts[i * 2u];
    var b = parts[i * 2u + 1u];
    let ambient = i < n / 3u;
    if (b.x <= 0.0) {
        if (ambient) {
            a = vec4<f32>(rnd(i, 1u) * f32(DW), rnd(i, 2u) * f32(DH), (rnd(i, 3u) - 0.5) * 16.0, (rnd(i, 4u) - 0.5) * 16.0);
            b = vec4<f32>(1.0, 1e6, rnd(i, 5u), 0.0);
        } else {
            let pd = vec2<f32>(rnd(i, 1u) * f32(DW), rnd(i, 2u) * f32(DH));
            let t = depth_texel(vec2<i32>(pd));
            let prob = t.y * t.z * 0.5 * p(2u) * dt() * 60.0;
            if (rnd(i, 3u) < prob) {
                var out = pd - tracked_px(0u);
                out = out / max(length(out), 1.0);
                let sp = (60.0 + rnd(i, 4u) * 200.0) * p(2u);
                a = vec4<f32>(pd, out * sp + (vec2<f32>(rnd(i, 5u), rnd(i, 6u)) - 0.5) * 60.0);
                b = vec4<f32>(1.0, 5.0 + rnd(i, 7u) * 6.0, rnd(i, 8u), 1.0);
            }
        }
    } else {
        var v = a.zw * pow(select(0.25, 0.9, ambient), dt());
        var pos = a.xy + v * dt();
        if (ambient) {
            pos = vec2<f32>((pos.x + f32(DW)) % f32(DW), (pos.y + f32(DH)) % f32(DH));
            if (length(v) < 4.0) { v += (vec2<f32>(rnd(i, 9u), rnd(i, 10u)) - 0.5) * 8.0; }
        }
        a = vec4<f32>(pos, v);
        b.x -= dt() / max(b.y, 0.05);
    }
    parts[i * 2u] = a;
    parts[i * 2u + 1u] = b;
}

// Prism Echo history: bit 0 follows the mask; an advance shifts the rest.
@compute @workgroup_size(64) fn cs_echo(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    if (i >= 320u * 240u) { return; }
    let c = vec2<i32>(i32(i % 320u), i32(i / 320u)) * 2;
    let m = u32(depth_texel(c).y > 0.5);
    var h = echo[i];
    if (uf(63u) > 0.5) { h = h << 1u; }
    echo[i] = (h & ~1u) | m;
}

// Strata history: the newest slot (u103) takes this frame's depth at half
// size, packed as millimetres (bits 0-15), body mask (16) and motion (24-31).
@compute @workgroup_size(64) fn cs_rows_hist(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    if (i >= 320u * 240u) { return; }
    let t = depth_texel(vec2<i32>(i32(i % 320u), i32(i / 320u)) * 2);
    let mm = u32(clamp(t.x * 1000.0, 0.0, 65535.0)) * u32(t.w > 0.5);
    let body = u32(t.y > 0.5 && mm > 0u);
    let motion = u32(clamp(t.z, 0.0, 1.0) * 255.0);
    echo[u32(uf(103u)) * 320u * 240u + i] = mm | (body << 16u) | (motion << 24u);
}
