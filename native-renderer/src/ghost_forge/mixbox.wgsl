// Physical Kubelka-Munk Subtractive Pigment Mixing (`mixbox.wgsl`).
// Maps linear RGB reflectance R into absorption/scattering ratio K/S = (1-R)^2 / (2R),
// blends pigments linearly in K/S space, and inverts back to reflectance so
// Blue + Yellow -> Vibrant Green and darks deepen cleanly without muddy RGB grey.

fn km_from_rgb(rgb: vec3f) -> vec3f {
    let r = clamp(rgb, vec3f(0.015), vec3f(0.995));
    let one_m = vec3f(1.0) - r;
    return (one_m * one_m) / (2.0 * r);
}

fn km_to_rgb(ks: vec3f) -> vec3f {
    let k = max(ks, vec3f(0.0));
    return clamp(vec3f(1.0) + k - sqrt(k * k + 2.0 * k), vec3f(0.0), vec3f(1.0));
}

/// Subtractive Kubelka-Munk pigment blend between linear colors `a` and `b` at factor `t`.
fn mixbox_lerp(a: vec3f, b: vec3f, t: f32) -> vec3f {
    let k = clamp(t, 0.0, 1.0);
    // Preserve HDR luminance headroom while mixing chromaticity physically in K/S space.
    let la = max(max(a.r, a.g), max(a.b, 1.0));
    let lb = max(max(b.r, b.g), max(b.b, 1.0));
    let ks_a = km_from_rgb(a / la);
    let ks_b = km_from_rgb(b / lb);
    let mixed = km_to_rgb(mix(ks_a, ks_b, k));
    return mixed * mix(la, lb, k);
}

/// Subtractive pigment tinting (warm highlights, cool cobalt-umber shadows).
fn pigment_shadow_shift(c: vec3f, luma_val: f32) -> vec3f {
    let cool_shadow = vec3f(0.14, 0.18, 0.34);
    let warm_light = vec3f(1.0, 0.96, 0.86);
    let s = smoothstep(0.0, 0.45, luma_val);
    let base = mixbox_lerp(c * 0.45 + cool_shadow * 0.25, c, s);
    return mix(base, base * warm_light, smoothstep(0.55, 1.2, luma_val) * 0.35);
}
