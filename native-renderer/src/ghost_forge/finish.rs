//! Surface finishes over the base PBR material: thin-film iridescence,
//! anisotropic highlights, light through translucent surfaces and procedural
//! micro-detail (`Finish`, read from a material's or a scene's `finish` keys
//! in layer.rs), and the WGSL the mesh shader shades them with. See
//! docs/APPARITION.md.

/// Procedural micro-detail on a surface, in world space or fabric UVs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum MicroPattern {
    #[default]
    None = 0,
    Brushed = 1,
    Hammered = 2,
    Concrete = 3,
    Stone = 4,
    Weave = 5,
    Frost = 6,
    Liquid = 7,
    Felt = 8,
    Corduroy = 9,
    Leather = 10,
    Denim = 11,
}

impl MicroPattern {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().as_str() {
            "brushed" => Self::Brushed,
            "hammered" => Self::Hammered,
            "concrete" => Self::Concrete,
            "stone" => Self::Stone,
            "weave" => Self::Weave,
            "frost" => Self::Frost,
            "liquid" | "ripple" => Self::Liquid,
            "felt" => Self::Felt,
            "corduroy" => Self::Corduroy,
            "leather" => Self::Leather,
            "denim" => Self::Denim,
            _ => Self::None,
        }
    }
}

/// The luxury layer over the base PBR material.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Finish {
    /// Thin-film interference over the base (0 off .. 1), the film's
    /// thickness (nm) and refractive index: oil slick, beetle chrome.
    pub(crate) iridescence: f32,
    pub(crate) film_thickness_nm: f32,
    pub(crate) film_ior: f32,
    /// Highlights stretched along the surface's tangent (-1..1) and that
    /// tangent's turn about the normal (radians): brushed and turned metal.
    pub(crate) anisotropy: f32,
    pub(crate) anisotropy_rotation: f32,
    /// Light through the surface (0..1) and its colour: wrapped diffuse plus
    /// back light attenuated by the thickness the shadow map sees.
    pub(crate) sss: f32,
    pub(crate) attenuation: f32,
    pub(crate) sheen: f32,
    // Optional coating overlay: coverage, roughness, glaze, and target metalness (0 dielectric, 1 liquid metal).
    pub(crate) coating: [f32; 3],
    pub(crate) coat_metal: f32,
    pub(crate) tint: [f32; 3],
    pub(crate) sss_color: [f32; 3],
    pub(crate) micro: MicroPattern,
    /// Pattern cells per metre and how strongly they bend the normal.
    pub(crate) micro_scale: f32,
    pub(crate) micro_strength: f32,
    /// A real object in front of the projector: lit only by the effects'
    /// own lights (firelight, glowing orbs), never by the rig lights
    /// (`SpotLight::softness` < 0), so the projector paints nothing on it
    /// but what the effects throw.
    pub(crate) catcher: bool,
    /// Casts its shadow but is not drawn: the shape behind a soft body's shadow.
    pub(crate) shadow_only: bool,
}

impl Finish {
    pub(crate) const NONE: Self = Self {
        iridescence: 0.0,
        film_thickness_nm: 380.0,
        film_ior: 1.45,
        anisotropy: 0.0,
        anisotropy_rotation: 0.0,
        sss: 0.0,
        attenuation: 18.0,
        sheen: 0.0,
        coating: [0., 0.03, 0.],
        coat_metal: 0.0,
        tint: [1.; 3],
        sss_color: [1.0, 0.45, 0.3],
        micro: MicroPattern::None,
        micro_scale: 40.0,
        micro_strength: 0.0,
        catcher: false,
        shadow_only: false,
    };

    pub(crate) fn is_none(&self) -> bool {
        self.coating[0] <= 0.0 && self.sheen <= 0.0 && self.iridescence <= 0.0 && self.anisotropy == 0.0 && self.sss <= 0.0 && (self.micro == MicroPattern::None || self.micro_strength <= 0.0)
    }
}

impl Default for Finish {
    fn default() -> Self {
        Self::NONE
    }
}

/// The mesh shader's finish helpers (compiled after the frame prelude and
/// the light functions: `sss_through` reads the shadow maps).
pub(crate) const FINISH_WGSL: &str = r#"
// --- finish: anisotropic GGX (tangent t, bitangent b).
fn d_ggx_aniso(n_h: f32, t_h: f32, b_h: f32, at: f32, ab: f32) -> f32 {
    let d = t_h * t_h / (at * at) + b_h * b_h / (ab * ab) + n_h * n_h;
    return 1.0 / (PI * at * ab * d * d);
}

// Thin-film interference: the film's reflectance at red, green and blue
// for the light's angle inside it (Airy, first order), as a tint on F.
fn thin_film(cos_i: f32, thickness_nm: f32, film_ior: f32) -> vec3f {
    let sin_t2 = (1.0 - cos_i * cos_i) / (film_ior * film_ior);
    let cos_t = sqrt(max(1.0 - sin_t2, 0.0));
    let opd = 2.0 * film_ior * thickness_nm * cos_t;
    let phase = 2.0 * PI * opd / vec3f(650.0, 532.0, 450.0) + PI;
    return 0.5 + 0.5 * cos(phase);
}

// Cellular distance: the nearest jittered point of the 2x2x2 cells around p
// (points stay inside their cell's middle, so this is enough).
fn cells(p: vec3f) -> f32 {
    let i = floor(p - 0.5);
    let f = p - i;
    var best = 8.0;
    for (var z = 0; z <= 1; z++) {
        for (var y = 0; y <= 1; y++) {
            for (var x = 0; x <= 1; x++) {
                let o = vec3f(f32(x), f32(y), f32(z));
                let c = o + 0.25 + 0.5 * vec3f(hash3(i + o), hash3(i + o + 17.3), hash3(i + o + 41.7)) - f;
                best = min(best, dot(c, c));
            }
        }
    }
    return sqrt(best);
}

// Micro-detail height at p (metres x scale) in the surface's frame.
fn micro_height(kind: i32, p: vec3f, t: vec3f, b: vec3f) -> f32 {
    if (kind == 1) { // brushed: fine streaks along the tangent
        return value_noise(vec3f(dot(p, t) * 0.08, dot(p, b) * 6.0, dot(p, cross(t, b)) * 6.0)) * 0.7
            + value_noise(vec3f(dot(p, t) * 0.3, dot(p, b) * 19.0, 3.1)) * 0.3;
    }
    if (kind == 2) { // hammered: overlapping round dents
        let c = cells(p * 0.6);
        return 1.0 - c * c;
    }
    if (kind == 3) { return fbm(p * 1.7) * 0.8 + value_noise(p * 9.0) * 0.2; } // concrete
    if (kind == 4) { return abs(fbm(p * 0.35) * 2.0 - 1.0) * 0.7 + value_noise(p * 4.0) * 0.3; } // stone
    if (kind == 5) { // weave: over-under strands
        let u = dot(p, t);
        let v = dot(p, b);
        let warp = abs(sin(u * PI)) * step(0.0, sin(v * PI * 0.5) * sin(u * PI * 0.5));
        let weft = abs(sin(v * PI)) * (1.0 - step(0.0, sin(v * PI * 0.5) * sin(u * PI * 0.5)));
        return max(warp, weft);
    }
    if (kind == 6) { return smoothstep(0.55, 0.9, cells(p * 1.3)) + value_noise(p * 7.0) * 0.25; } // frost
    if (kind == 7) { // liquid mercury: slow organic capillary ripples
        // Perfect Loop (frame.fog_range.w > 0): the drift goes round a closed
        // circle in noise space instead, so the ripples close at the seam.
        let t = frame.cam_params.w;
        let period = frame.fog_range.w;
        var drift = vec3f(0.0, t * 0.22, t * 0.11);
        if (period > 0.0) {
            let ang = 6.2831853 * fract(t / period);
            let r = max(0.22 * period / 6.2831853, 0.3);
            drift = vec3f(0.0, cos(ang) * r, sin(ang) * r * 0.5);
        }
        return fbm(p * 0.45 + drift) * 0.75 + value_noise(p * 1.6 - drift * 1.4) * 0.25;
    }
    return 0.0;
}

/// Light from spot `i` that passes through a translucent surface toward the
/// eye (back light), attenuated by the thickness between the light's first
/// hit (its shadow map) and this point. Spot lights see 0.2..60 m.
fn sss_through(i: u32, world: vec3f, n: vec3f, v: vec3f, l: vec3f, attenuation: f32) -> vec3f {
    let li = lights[i];
    let to_light = li.pos.xyz - world;
    let d2 = max(dot(to_light, to_light), 1e-4);
    let cone = smoothstep(li.dir.w, li.color.w, dot(-l, li.dir.xyz));
    if (cone <= 0.0) { return vec3f(0.0); }
    let lp = li.view_proj * vec4f(world - n * 0.01, 1.0);
    let ndc = lp.xyz / lp.w;
    let uv = ndc.xy * vec2f(0.5, -0.5) + 0.5;
    var thickness = 0.05;
    if (li.pos.w >= 0.0 && all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0))) {
        let size = vec2f(textureDimensions(shadow_map));
        let first = textureLoad(shadow_map, min(vec2i(uv * size), vec2i(size) - 1), i32(li.pos.w), 0);
        let range = 60.0 / (0.2 - 60.0);
        let here = range * 0.2 / (ndc.z + range);
        let occluder = range * 0.2 / (first + range);
        thickness = max(here - occluder, 0.0);
    }
    let back = pow(clamp(dot(v, -l), 0.0, 1.0), 3.0) * 0.8 + 0.2 * clamp(-dot(n, l), 0.0, 1.0);
    return li.color.rgb * cone * gobo(li, ndc.xy) / d2 * back * exp(-thickness * attenuation);
}
"#;
