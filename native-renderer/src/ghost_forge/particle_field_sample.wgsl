/// The particle's own colour: the palette, driven by seed, speed, height,
/// density, age or radius, mixed toward its picture colour.
fn base_color(i: u32, seed: f32, p: vec3f, v: vec3f, age: f32, density: f32) -> vec3f {
    let c = base_color_raw(i, seed, p, v, age, density);
    if (field.ink.w <= 0.0) { return c; }
    // Emitters: each particle fades toward the fade colour over its life.
    let t = life_t(seed_u(seed), age);
    return mix(c, field.ink.rgb * field.look.z, t * field.ink.w);
}

fn base_color_raw(i: u32, seed: f32, p: vec3f, v: vec3f, age: f32, density: f32) -> vec3f {
    if (field.ramp0.w > 0.5) { return ramp_color(i, seed, p, v, age, density) * chase_at(p); }
    let driver = u32(field.pal_a.w + 0.5);
    var t = seed;
    switch driver {
        case 1u: { t = length(v); }
        case 2u: { t = p.y; }
        case 3u: { t = density; }
        case 4u: { t = age; }
        case 5u: { t = length(p - field.swirl_c.xyz); }
        case 6u: {
            // Which nucleus the particle belongs to (atoms).
            let nn = max(u32(field.atoms.x), 1u);
            t = f32(pcg(seed_u(seed) ^ 0xa511e9b3u) % nn) / f32(nn);
        }
        default: {}
    }
    t = t * field.pal_b.w + field.pal_d.w + field.audio.z * 0.25;
    let image = unpack_color(home_b[i].w);
    // Grain: each particle a little lighter or darker than its neighbours.
    let grain = 1.0 + field.look3.w * (fract(seed * 7.31) * 2.0 - 1.0);
    return mix(palette(t), image, field.pal_c.w) * field.look.z * grain;
}

fn volume_at(p: vec3f) -> VolumeSample {
    let uvw = vol_uvw(p);
    if (any(uvw < vec3f(0.0)) || any(uvw > vec3f(1.0))) {
        return VolumeSample(vec4f(1.0, 1.0, 1.0, 0.0), vec3f(0.0), vec3f(0.0));
    }
    return VolumeSample(
        textureSampleLevel(shade_tex, vsmp, uvw, 0.0),
        textureSampleLevel(glow_tex, vsmp, uvw, 0.0).rgb,
        textureSampleLevel(grad_tex, vsmp, uvw, 0.0).xyz);
}


fn hue_rgb(h: f32, s: f32, v: f32) -> vec3f {
    let k = fract(vec3f(h) + vec3f(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0;
    return v * mix(vec3f(1.0), clamp(abs(k) - 1.0, vec3f(0.0), vec3f(1.0)), s);
}

fn rgb_hsv(c: vec3f) -> vec3f {
    let k = vec4f(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    let p = mix(vec4f(c.bg, k.wz), vec4f(c.gb, k.xy), step(c.b, c.g));
    let q = mix(vec4f(p.xyw, c.r), vec4f(c.r, p.yzx), step(p.x, c.r));
    let d = q.x - min(q.w, q.y);
    return vec3f(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}

/// The stop palette (ramp0.w = mode): solid, two to four stops along the
/// driver, a rainbow, a random hue each, or one stop per group; then the
/// saturation, brightness and hue travel, in display colour, returned linear.
fn ramp_color(i: u32, seed: f32, p: vec3f, v: vec3f, age: f32, density: f32) -> vec3f {
    let driver = u32(field.pal_a.w + 0.5);
    let period = field.time.z;
    var t = seed;
    switch driver {
        case 1u: { t = length(v) * 0.3; }
        case 2u: { t = (p.y - field.swirl_c.y) * 0.5 + 0.5; }
        case 3u: { t = density; }
        case 4u: { t = age; }
        case 5u: { t = length(p - field.swirl_c.xyz) / 1.5; }
        case 6u: {
            let nn = max(u32(field.atoms.x), 1u);
            t = f32(pcg(seed_u(seed) ^ 0xa511e9b3u) % nn) / f32(nn);
        }
        case 7u: { t = f32(i % max(u32(field.ramp5.x), 1u)) / 16.0; }
        case 8u: { t = (p.z - field.swirl_c.z) * 0.5 + 0.5; }
        case 9u: { t = gnoise((p - field.swirl_c.xyz) * 3.0 + vec3f(0.0, 0.0, sin(lf(0.2, period) * field.time.x) * 2.0)).x * 0.5 + 0.5; }
        case 10u: { t = f32(i) / max(f32(field.n.x), 1.0); }
        default: {}
    }
    t = clamp(t * field.pal_b.w + field.pal_d.w, 0.0, 1.0);
    let travel = lf(field.ramp1.w * 6.2831853, period) * field.time.x / 6.2831853 + field.audio.z * 0.25;
    var c = field.ramp0.rgb;
    switch u32(field.ramp0.w + 0.5) {
        case 2u: { c = mix(field.ramp0.rgb, field.ramp1.rgb, t); }
        case 3u: {
            c = select(mix(field.ramp1.rgb, field.ramp2.rgb, t * 2.0 - 1.0), mix(field.ramp0.rgb, field.ramp1.rgb, t * 2.0), t < 0.5);
        }
        case 4u: {
            let s = t * 3.0;
            if (s < 1.0) { c = mix(field.ramp0.rgb, field.ramp1.rgb, s); }
            else if (s < 2.0) { c = mix(field.ramp1.rgb, field.ramp2.rgb, s - 1.0); }
            else { c = mix(field.ramp2.rgb, field.ramp3.rgb, s - 2.0); }
        }
        case 5u: { c = hue_rgb(fract(t + travel), 1.0, 1.0); }
        case 6u: { c = hue_rgb(fract(fract(seed * 91.7) + travel), field.ramp2.w, field.ramp3.w); }
        case 7u: {
            let g = i % 4u;
            c = select(select(select(field.ramp3.rgb, field.ramp2.rgb, g == 2u), field.ramp1.rgb, g == 1u), field.ramp0.rgb, g == 0u);
        }
        default: {}
    }
    c = mix(vec3f(0.6), c, field.ramp4.w);
    var hsv = rgb_hsv(max(c, vec3f(0.0)));
    hsv.x = fract(hsv.x + lf(field.ramp4.z * 6.2831853, period) * field.time.x / 6.2831853);
    hsv.y = clamp(hsv.y * field.ramp4.x, 0.0, 1.0);
    hsv.z = clamp(hsv.z * field.ramp4.y, 0.0, 4.0);
    let display = hue_rgb(hsv.x, hsv.y, hsv.z);
    let grain = 1.0 + field.look3.w * (fract(seed * 7.31) * 2.0 - 1.0);
    return display * display * field.look.z * grain;
}
