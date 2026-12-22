//! Exotic Material Layering, Stochastic Micro-Flake Glitter, Physical
//! Diffraction Gratings, Parallax Occlusion Mapping (POM), and Living Surface
//! Growth Modifiers (`material_layers.rs`).
//!
//! Compiled into the mesh shader (`gbuffer.rs`) and completely bypassed at zero
//! cost when unused (`bare_finish` compiles these lobes out).

/// Living surface growth modifier mode.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub(crate) enum GrowthMode {
    #[default]
    None = 0,
    /// Branching crystalline frost / ice creep across faces.
    Frost = 1,
    /// Molten blackbody gold Kintsugi cracks splitting ceramic/stone.
    Kintsugi = 2,
    /// Oxidized copper/bronze verdigris patina in cavities & edges.
    Patina = 3,
    /// Animated vertical wet rain streaks darkening roughness into glossy trails.
    RainStreaks = 4,
    /// Up-normal snow / moss accumulation over top-facing surfaces.
    SnowMoss = 5,
    /// Edge-wear chipped paint revealing bare metallic substrate.
    EdgeWear = 6,
    /// Hand-sculpted Claymation thumbprint micro-relief.
    ClayThumbprint = 7,
}

impl GrowthMode {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().replace(['_', ' '], "-").as_str() {
            "frost" | "ice" | "crystallize" => Self::Frost,
            "kintsugi" | "gold-cracks" | "cracks" => Self::Kintsugi,
            "patina" | "corrosion" | "verdigris" => Self::Patina,
            "rain" | "rain-streaks" | "wet-streaks" => Self::RainStreaks,
            "snow" | "moss" | "snow-moss" | "up-normal" => Self::SnowMoss,
            "edge-wear" | "chipped" | "wear" => Self::EdgeWear,
            "clay" | "thumbprint" | "clay-thumbprint" => Self::ClayThumbprint,
            _ => Self::None,
        }
    }
}

/// WGSL library for:
/// 1. Stochastic 3D Voronoi micro-flake glitter with view-cone clamping
/// 2. Physical optical diffraction gratings (`d * (sin(theta_i) + sin(theta_o)) = m * lambda`)
/// 3. Living Surface Growth & Multi-Layer Material Masks (Frost, Kintsugi,
///    Patina, Rain Streaks, Snow/Moss, Edge Wear, Claymation Thumbprints)
/// 4. 8-step analytic Parallax Occlusion Mapping (POM) relief helper.
pub(crate) const MATERIAL_LAYERS_WGSL: &str = r#"
// CIE-like spectral wavelength -> linear RGB (wavelength in nm, 380..720).
fn spectral_nm_to_rgb(lambda: f32) -> vec3f {
    let t = clamp((lambda - 380.0) / 340.0, 0.0, 1.0);
    let r = smoothstep(0.45, 0.68, t) * (1.0 - smoothstep(0.88, 1.0, t)) + 0.25 * (1.0 - smoothstep(0.0, 0.22, t));
    let g = smoothstep(0.16, 0.42, t) * (1.0 - smoothstep(0.62, 0.85, t));
    let b = smoothstep(0.0, 0.24, t) * (1.0 - smoothstep(0.38, 0.56, t));
    return max(vec3f(r, g, b), vec3f(0.0));
}

// 1. Stochastic 3D Micro-Flake Glitter (Crushed Diamond, Snow, Car Flake, Opal).
// Evaluates 3D cell normal perturbation with view-footprint clamping so glints
// sparkle crisply without aliasing shimmer at distance.
fn micro_flake_glint(
    world: vec3f,
    n: vec3f,
    v: vec3f,
    l: vec3f,
    scale: f32,
    spread: f32,
) -> f32 {
    let p = world * max(scale, 4.0);
    let cell = floor(p);
    let f = fract(p) - 0.5;
    let h1 = hash3(cell);
    let h2 = hash3(cell + vec3f(17.3, 31.7, 53.1));
    let h3 = hash3(cell + vec3f(73.9, 11.1, 29.7));
    // Flake occupancy mask inside cell.
    let dist = length(f - (vec3f(h1, h2, h3) - 0.5) * 0.5);
    let flake_mask = 1.0 - smoothstep(0.22, 0.42, dist);
    if (flake_mask <= 0.001) { return 0.0; }

    // Random micro-facet normal tilted around surface normal `n`.
    let up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.9);
    let tx = normalize(cross(up, n));
    let ty = cross(n, tx);
    let tilt = spread * 0.75;
    let fn_dir = normalize(n + tx * (h1 * 2.0 - 1.0) * tilt + ty * (h2 * 2.0 - 1.0) * tilt);

    let h = normalize(l + v);
    let ndh = max(dot(fn_dir, h), 0.0);
    // Footprint clamping from screen-space derivatives prevents distant pixel popping.
    let fw = length(fwidth(p));
    let clamped_exp = mix(420.0, 28.0, clamp(fw * 0.35, 0.0, 1.0));
    return pow(ndh, clamped_exp) * flake_mask * (1.8 + 2.4 * h3);
}

// 2. Physical Optical Diffraction Grating (Holographic Foil, Bismuth, Vinyl, Peacock).
// Evaluates d * (sin(theta_i) + sin(theta_o)) = m * lambda across orders m = 1..3.
fn diffraction_grating(
    n: vec3f,
    t: vec3f,
    b: vec3f,
    v: vec3f,
    l: vec3f,
    spacing_nm: f32,
    angle: f32,
) -> vec3f {
    let cs = cos(angle);
    let sn = sin(angle);
    let g_dir = normalize(t * cs + b * sn);
    let u = abs(dot(g_dir, l) + dot(g_dir, v));
    let d = max(spacing_nm, 400.0);
    var col = vec3f(0.0);
    for (var m = 1; m <= 3; m++) {
        let lambda = d * u / f32(m);
        if (lambda >= 380.0 && lambda <= 720.0) {
            col += spectral_nm_to_rgb(lambda) / f32(m);
        }
    }
    let grazing = 0.25 + 0.75 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 1.5);
    return col * grazing * max(dot(n, l), 0.0);
}

// 3. Living Surface Growth & Multi-Layer Mask Output.
struct GrowthMod {
    albedo: vec3f,
    rough: f32,
    metal: f32,
    cc: f32,
    glow: vec3f,
    normal: vec3f,
};

fn apply_surface_growth(
    mode: u32,
    amount: f32,
    scale: f32,
    world: vec3f,
    n_in: vec3f,
    t_dir: vec3f,
    b_dir: vec3f,
    albedo_in: vec3f,
    rough_in: f32,
    metal_in: f32,
    cc_in: f32,
    overlay_tint: vec3f,
) -> GrowthMod {
    var out = GrowthMod(albedo_in, rough_in, metal_in, cc_in, vec3f(0.0), n_in);
    if (mode == 0u || amount <= 0.001) { return out; }

    let s = max(scale, 0.2);
    let t = frame.cam_params.w;
    let period = frame.fog_range.w;
    var anim = t * 0.45;
    if (period > 0.0) {
        let cycles = max(round(0.45 * period / 6.2831853), 1.0);
        anim = 6.2831853 * fract(t / period) * cycles;
    }

    if (mode == 1u) {
        // Frost / Ice Crystallization: dendritic crystal creep with frosty specular glaze.
        let c1 = cells(world * s * 6.0);
        let c2 = fbm(world * s * 2.2);
        let mask = smoothstep(1.0 - amount, 1.0 - amount * 0.35, c2 * 0.7 + (1.0 - c1) * 0.45);
        let ice_col = mix(vec3f(0.76, 0.89, 1.0), overlay_tint, 0.45);
        out.albedo = mix(out.albedo, ice_col, mask * 0.85);
        out.rough = mix(out.rough, 0.14 + 0.25 * c1, mask);
        out.cc = mix(out.cc, 0.92, mask);
        out.metal *= 1.0 - mask * 0.8;
    } else if (mode == 2u) {
        // Kintsugi Molten Gold Cracks: branching Voronoi fissures glowing with blackbody gold.
        let p = world * s * 2.8;
        let c0 = cells(p);
        let c1 = cells(p + vec3f(0.06, 0.04, 0.05));
        let seam = 1.0 - smoothstep(0.0, 0.075 * (0.4 + amount), abs(c0 - c1));
        let branch = smoothstep(0.25, 0.75, fbm(p * 1.4));
        let crack = seam * branch * clamp(amount * 1.35, 0.0, 1.0);
        let gold = mix(vec3f(1.0, 0.72, 0.18), overlay_tint, 0.35);
        out.albedo = mix(out.albedo, gold, crack);
        out.metal = mix(out.metal, 0.98, crack);
        out.rough = mix(out.rough, 0.12, crack);
        // Hot molten gold veins emit blackbody warmth proportional to amount.
        out.glow = gold * vec3f(2.6, 1.45, 0.45) * crack * (0.5 + 1.8 * amount);
    } else if (mode == 3u) {
        // Patina / Verdigris Corrosion: oxidized turquoise crust in noise cavities.
        let n_val = fbm(world * s * 3.5);
        let cav = clamp(1.0 - abs(n_in.y), 0.0, 1.0);
        let mask = smoothstep(1.0 - amount, 1.0 - amount * 0.25, n_val * 0.75 + cav * 0.35);
        let verdigris = mix(vec3f(0.14, 0.48, 0.42), overlay_tint, 0.4);
        out.albedo = mix(out.albedo, verdigris, mask);
        out.rough = mix(out.rough, 0.86, mask);
        out.metal *= 1.0 - mask * 0.92;
    } else if (mode == 4u) {
        // Animated Rain Streaks: vertical wet trails darkening albedo & glossing roughness.
        let q = vec3f(world.x * s * 7.0, world.y * s * 1.6 + anim * 2.4, world.z * s * 7.0);
        let streak = smoothstep(0.58, 0.82, fbm(q)) * smoothstep(0.0, 0.35, 1.0 - abs(n_in.y));
        let wet = streak * amount;
        out.albedo *= 1.0 - 0.38 * wet * (1.0 - out.metal);
        out.rough = mix(out.rough, 0.04, wet);
        out.cc = mix(out.cc, 1.0, wet);
    } else if (mode == 5u) {
        // Up-Normal Snow / Moss accumulation on upward-facing geometry.
        let up_mask = smoothstep(0.35, 0.85, n_in.y + (fbm(world * s * 2.5) - 0.5) * 0.45);
        let mask = up_mask * amount;
        out.albedo = mix(out.albedo, overlay_tint, mask);
        out.rough = mix(out.rough, 0.82, mask);
        out.metal *= 1.0 - mask;
    } else if (mode == 6u) {
        // Edge-Wear / Chipped Paint: screen-space normal curvature exposes bare metal.
        let curv = clamp(length(fwidth(n_in)) * 6.5, 0.0, 1.0);
        let chip = smoothstep(0.32, 0.72, curv + (fbm(world * s * 8.0) - 0.5) * 0.45) * amount;
        out.albedo = mix(out.albedo, overlay_tint, chip);
        out.metal = mix(out.metal, 0.96, chip);
        out.rough = mix(out.rough, 0.22, chip);
    } else if (mode == 7u) {
        // Stop-Motion Claymation Thumbprint micro-relief.
        let p = world * s * 14.0;
        let swirl = fbm(p * 0.25) * 6.2831853;
        let ridges = sin(length(fract(p * 0.35) - 0.5) * 42.0 + swirl);
        let e = 0.05;
        let gx = sin(length(fract((p + vec3f(e, 0.0, 0.0)) * 0.35) - 0.5) * 42.0 + swirl) - ridges;
        let gy = sin(length(fract((p + vec3f(0.0, e, 0.0)) * 0.35) - 0.5) * 42.0 + swirl) - ridges;
        let slope = (t_dir * gx + b_dir * gy) * amount * 0.16;
        out.normal = normalize(n_in - slope);
        out.rough = clamp(mix(out.rough, 0.72, amount * 0.7), 0.35, 0.96);
    }
    return out;
}

// 4. 8-Step Analytic Parallax Occlusion Mapping (POM) UV offset for carved relief.
fn pom_relief_offset(uv: vec2f, view_ts: vec3f, height_scale: f32, scale: f32) -> vec2f {
    if (height_scale <= 0.0005) { return uv; }
    let steps = 8.0;
    let layer_d = 1.0 / steps;
    let delta_uv = (view_ts.xy / max(abs(view_ts.z), 0.25)) * (height_scale / steps);
    var cur_uv = uv;
    var cur_d = 0.0;
    var h = fbm(vec3f(cur_uv * scale, 0.5));
    for (var i = 0; i < 8; i++) {
        if (cur_d >= h) { break; }
        cur_uv -= delta_uv;
        h = fbm(vec3f(cur_uv * scale, 0.5));
        cur_d += layer_d;
    }
    return cur_uv;
}
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn growth_mode_parses_all_variants() {
        assert_eq!(GrowthMode::parse("frost"), GrowthMode::Frost);
        assert_eq!(GrowthMode::parse("kintsugi"), GrowthMode::Kintsugi);
        assert_eq!(GrowthMode::parse("patina"), GrowthMode::Patina);
        assert_eq!(GrowthMode::parse("rain-streaks"), GrowthMode::RainStreaks);
        assert_eq!(GrowthMode::parse("snow-moss"), GrowthMode::SnowMoss);
        assert_eq!(GrowthMode::parse("edge-wear"), GrowthMode::EdgeWear);
        assert_eq!(GrowthMode::parse("clay-thumbprint"), GrowthMode::ClayThumbprint);
    }
}
