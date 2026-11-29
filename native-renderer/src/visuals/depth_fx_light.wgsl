// ===================================== Volumetric light (any look)
// The look is drawn into lit_tex first. This pass marches from each pixel
// toward a light and gathers what lies on the way: a backlight the body
// blocks (so shafts stream past its edges) and the look's own bright parts
// (so its glow scatters into beams), as if the air were hazy.
@group(0) @binding(2) var lit_tex: texture_2d<f32>;
@group(0) @binding(3) var lit_samp: sampler;

fn vol_amount() -> f32 { return uf(88u); }
fn vol_reach() -> f32 { return uf(91u); }
fn vol_backlight() -> f32 { return uf(92u); }
fn vol_mode() -> u32 { return u32(uf(93u)); }
fn vol_mask_ok() -> bool { return uf(94u) > 0.5; }
fn vol_threshold() -> f32 { return uf(95u); }
fn vol_haze() -> f32 { return uf(97u); }
fn vol_tint() -> f32 { return uf(98u); }
fn vol_colour() -> vec3<f32> { return vec3<f32>(uf(99u), uf(100u), uf(101u)); }
// The light's colour: the picked colour, mixed toward the look's own.
fn vol_light_colour() -> vec3<f32> { return mix(vol_colour(), pal_fringe() * 1.4 + 0.1, vol_tint()); }

fn vol_light() -> vec2<f32> {
    let fixed = vec2<f32>(uf(89u), uf(90u));
    let mode = vol_mode();
    if (mode == 1u) { return vec2<f32>(0.5, -0.08); }
    if (mode == 4u || !body_present()) {
        if (mode == 0u) { return vec2<f32>(0.5, 0.3); }
        if (mode != 4u) { return vec2<f32>(0.5, -0.08); }
        return fixed;
    }
    if (mode == 2u) { return depth_to_out(tracked_px(1u)); }
    if (mode == 3u) { return depth_to_out(tracked_px(2u)); }
    // Behind the body, a little above its middle.
    return depth_to_out(tracked_px(0u)) - vec2<f32>(0.0, 0.12);
}

fn vol_mask(uv: vec2<f32>) -> f32 {
    if (!vol_mask_ok()) { return 0.0; }
    return depth_texel(vec2<i32>(out_to_depth(uv))).y;
}

fn vol_src(uv: vec2<f32>, light: vec2<f32>) -> vec3<f32> {
    let c = textureSampleLevel(lit_tex, lit_samp, uv, 0.0).rgb;
    let lum = max(max(c.r, c.g), c.b);
    var s = c * smoothstep(vol_threshold(), vol_threshold() + 0.35, lum);
    // A hidden lamp: bright at the light, blocked wherever the body is.
    let d = length((uv - light) * vec2<f32>(out_size().x / max(out_size().y, 1.0), 1.0));
    let lamp = exp(-d * 5.0) * 0.5 + exp(-d * 16.0) * 0.9;
    // In the flat view the body mask blocks the lamp. In 3D views the mask no
    // longer lines up, so whatever the look draws solid blocks it instead.
    var block = vol_mask(uv);
    if (!vol_mask_ok()) { block = smoothstep(0.04, 0.25, lum); }
    s += vol_light_colour() * lamp * vol_backlight() * uf(102u) * (1.0 - block) * select(0.45, 1.0, vol_mask_ok());
    return s;
}

@fragment fn fs_volumetric(in: FullOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    let base = textureSampleLevel(lit_tex, lit_samp, uv, 0.0);
    let light = vol_light();
    let steps = 40;
    let jitter = hash(u32(in.pos.x) * 1973u + u32(in.pos.y) * 9277u + frame_seed() * 26699u);
    let stepv = (light - uv) * vol_reach() / f32(steps);
    var pos = uv + stepv * jitter;
    var acc = vec3<f32>(0.0);
    var decay = 1.0;
    for (var k = 0; k < steps; k++) {
        acc += vol_src(pos, light) * decay;
        decay *= 0.96;
        pos += stepv;
    }
    acc = acc / f32(steps);
    // Drifting haze so the beams read as light through air, not a blur.
    let asp = out_size().x / max(out_size().y, 1.0);
    let drift = time() * 0.06;
    let mist = fbm2(uv * vec2<f32>(asp, 1.0) * 2.5 + vec2<f32>(drift, -drift * 0.4));
    let haze = mix(1.0, 0.35 + mist * 1.3, vol_haze());
    // Glow beams keep some of the look's own colour; the lamp is all light colour.
    let tint = mix(vec3<f32>(1.0), vol_light_colour() * 1.2, 0.7);
    let rays = acc * tint * haze * vol_amount() * (2.6 + audio_level() * 1.2);
    let col = base.rgb + (vec3<f32>(1.0) - exp(-rays * 1.4)) * (vec3<f32>(1.0) - min(base.rgb, vec3<f32>(1.0)));
    let a = clamp(max(base.a, max(max(rays.r, rays.g), rays.b) * 1.5), 0.0, 1.0);
    return vec4<f32>(col, a);
}
