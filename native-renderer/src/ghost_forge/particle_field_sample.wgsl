/// The particle's own colour: the palette, driven by seed, speed, height,
/// density, age or radius, mixed toward its picture colour.
fn base_color(i: u32, seed: f32, p: vec3f, v: vec3f, age: f32, density: f32) -> vec3f {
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

