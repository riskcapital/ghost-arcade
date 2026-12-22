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
    /// One over, one under (cotton, linen), with slubs in the yarn.
    Plain = 12,
    /// Long warp floats with staggered ties (satin, silk charmeuse).
    Satin = 13,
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
            "plain" => Self::Plain,
            "satin" => Self::Satin,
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
    /// The cloth model (`CLOTH_WGSL`), on when `cloth` > 0: how strongly
    /// the fibres glow at grazing angles (0..1). It replaces `sheen`.
    pub(crate) cloth: f32,
    /// The fibres' colour (linear; any channel < 0: a lighter tone of the
    /// base colour) and the sheen's spread (0 tight .. 1 soft).
    pub(crate) sheen_color: [f32; 3],
    pub(crate) sheen_roughness: f32,
    /// Light through the weave from behind (0..1) and its tint.
    pub(crate) translucency: f32,
    pub(crate) translucency_color: [f32; 3],
    /// Loose fibres along the silhouette (0..1), and how far the light
    /// wraps past the terminator (0 hard .. 1 soft).
    pub(crate) fuzz: f32,
    pub(crate) wrap: f32,
    /// Specular roughness for the cloth (0: the material's own).
    pub(crate) cloth_roughness: f32,
    /// Stochastic 3D micro-flake glitter (crushed diamond, snow, car flake, opal).
    pub(crate) glitter: f32,
    pub(crate) glitter_scale: f32,
    pub(crate) glitter_spread: f32,
    pub(crate) glitter_color: [f32; 3],
    /// Physical optical diffraction grating (holographic foil, bismuth, vinyl).
    pub(crate) diffraction: f32,
    pub(crate) grating_spacing_nm: f32,
    pub(crate) grating_angle: f32,
    /// Marschner strand hair shading (R / TT / TRT lobes along strand tangent).
    pub(crate) hair: f32,
    pub(crate) hair_shift: f32,
    pub(crate) hair_roughness: f32,
    /// Living surface growth & multi-layer material mask (`material_layers::GrowthMode`).
    pub(crate) growth_mode: u32,
    pub(crate) growth_amount: f32,
    pub(crate) growth_scale: f32,
    pub(crate) growth_tint: [f32; 3],
    /// Analytic Parallax Occlusion Mapping (POM) relief depth scale.
    pub(crate) pom_scale: f32,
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
        cloth: 0.0,
        sheen_color: [-1.0; 3],
        sheen_roughness: 0.6,
        translucency: 0.0,
        translucency_color: [1.0; 3],
        fuzz: 0.0,
        wrap: 0.0,
        cloth_roughness: 0.0,
        glitter: 0.0,
        glitter_scale: 85.0,
        glitter_spread: 0.45,
        glitter_color: [1.0, 0.98, 0.94],
        diffraction: 0.0,
        grating_spacing_nm: 1200.0,
        grating_angle: 0.0,
        hair: 0.0,
        hair_shift: 0.07,
        hair_roughness: 0.28,
        growth_mode: 0,
        growth_amount: 0.0,
        growth_scale: 1.0,
        growth_tint: [0.95, 0.85, 0.45],
        pom_scale: 0.0,
    };

    pub(crate) fn is_none(&self) -> bool {
        self.cloth <= 0.0
            && self.coating[0] <= 0.0
            && self.sheen <= 0.0
            && self.iridescence <= 0.0
            && self.anisotropy == 0.0
            && self.sss <= 0.0
            && self.glitter <= 0.0
            && self.diffraction <= 0.0
            && self.hair <= 0.0
            && (self.growth_mode == 0 || self.growth_amount <= 0.0)
            && self.pom_scale <= 0.0
            && (self.micro == MicroPattern::None || self.micro_strength <= 0.0)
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

/// The cloth model's lobes, pure functions of the angles (tested on the GPU
/// in `cloth_tests`). Fibre sheen: the Charlie distribution with Estevez and
/// Kulla's shadowing (a tight lobe at grazing angles that stays bounded at
/// the silhouette), layered over the base by its directional albedo
/// (`CLOTH_SHEEN_E`) so it moves light to the rim instead of adding it.
/// Then a wrapped, energy-normalised diffuse for the soft terminator, loose
/// fibres at grazing view, and diffuse plus forward transmission for light
/// through a thin sheet.
pub(crate) const CLOTH_WGSL: &str = r#"
// Directional albedo of the sheen lobe: 8 spreads (0.07..1) x 10 angles
// (sqrt(cos) 0..1), integrated offline and clamped to 1.
const CLOTH_SHEEN_E = array<f32, 80>(
    1.0000, 1.0000, 0.3988, 0.0964, 0.0126, 0.0006, 0.0000, 0.0000, 0.0000, 0.0000,
    1.0000, 1.0000, 0.7978, 0.5011, 0.2777, 0.1295, 0.0468, 0.0112, 0.0012, 0.0000,
    1.0000, 1.0000, 0.8144, 0.6054, 0.4232, 0.2727, 0.1559, 0.0745, 0.0256, 0.0023,
    0.9854, 0.9644, 0.8107, 0.6435, 0.4918, 0.3575, 0.2412, 0.1462, 0.0742, 0.0211,
    0.9509, 0.9390, 0.8082, 0.6626, 0.5291, 0.4083, 0.2987, 0.2033, 0.1242, 0.0562,
    0.9291, 0.9216, 0.8032, 0.6704, 0.5490, 0.4383, 0.3359, 0.2442, 0.1659, 0.0946,
    0.9051, 0.8999, 0.7905, 0.6674, 0.5554, 0.4532, 0.3579, 0.2715, 0.1971, 0.1281,
    0.8703, 0.8671, 0.7662, 0.6525, 0.5494, 0.4555, 0.3676, 0.2875, 0.2186, 0.1542
);

fn cloth_sheen_e(mu: f32, r: f32) -> f32 {
    let x = clamp((r - 0.07) / 0.93, 0.0, 1.0) * 7.0;
    let y = sqrt(clamp(mu, 0.0, 1.0)) * 9.0;
    let i = min(u32(x), 6u);
    let j = min(u32(y), 8u);
    let fx = x - f32(i);
    let fy = y - f32(j);
    let k = i * 10u + j;
    let lo = mix(CLOTH_SHEEN_E[k], CLOTH_SHEEN_E[k + 10u], fx);
    let hi = mix(CLOTH_SHEEN_E[k + 1u], CLOTH_SHEEN_E[k + 11u], fx);
    return mix(lo, hi, fy);
}

// Charlie: sin(theta_h)^(1/alpha), alpha = spread^2.
fn cloth_sheen_d(n_h: f32, r: f32) -> f32 {
    let inv_a = 1.0 / max(r * r, 0.0049);
    let sin2 = max(1.0 - n_h * n_h, 1e-7);
    return (2.0 + inv_a) * pow(sin2, 0.5 * inv_a) / (2.0 * PI);
}

fn cloth_sheen_l(x: f32, r: f32) -> f32 {
    let t = (1.0 - r) * (1.0 - r);
    let a = mix(21.5473, 25.3245, t);
    let b = mix(3.82987, 3.32435, t);
    let c = mix(0.19823, 0.16801, t);
    let d = mix(-1.9776, -1.27393, t);
    let e = mix(-4.32054, -4.85967, t);
    return a / (1.0 + b * pow(max(x, 1e-6), c)) + d * x + e;
}

// log of the shadowing term Lambda (the view's is shared by every light).
fn cloth_sheen_ln_lambda(cos_t: f32, r: f32) -> f32 {
    let x = clamp(abs(cos_t), 0.0, 1.0);
    if (x < 0.5) { return cloth_sheen_l(x, r); }
    return 2.0 * cloth_sheen_l(0.5, r) - cloth_sheen_l(1.0 - x, r);
}

// The sheen's BRDF times cos(theta_l), with the softened terminator;
// `lv`: Lambda toward the eye, exp(cloth_sheen_ln_lambda(n_v, r)).
fn cloth_sheen(lv: f32, n_v: f32, n_l: f32, n_h: f32, r: f32) -> f32 {
    if (n_l <= 0.0) { return 0.0; }
    let t = 1.0 - n_l;
    let t2 = t * t;
    let t4 = t2 * t2;
    let ll = exp(cloth_sheen_ln_lambda(n_l, r) * (1.0 + 2.0 * t4 * t4));
    return cloth_sheen_d(n_h, r) / ((1.0 + lv + ll) * 4.0 * max(n_v, 1e-4));
}

/// What one fabric needs per pixel (`cloth_look` in the mesh pass).
struct ClothLook {
    sheen: vec3f,     // fibre colour x amount
    spread: f32,      // sheen roughness
    sheen_max: f32,   // brightest channel of `sheen`
    e_v: f32,         // the sheen's albedo toward the eye
    lv: f32,          // its shadowing toward the eye (Lambda)
    through: vec3f,   // translucency x tint x dye
    trans: f32,       // translucency
    wrap: f32,
    fuzz: vec3f,      // loose fibres' colour x amount x grazing
    cover: f32,       // what those fibres hide of the layers below
    aniso: f32,       // highlight stretch along the warp
};

// Light from in front: the base (diffuse wrapped past the terminator,
// specular) under the fibres, plus their sheen and fuzz. Per unit radiance.
fn cloth_front(c: ClothLook, diffuse: vec3f, spec: vec3f, raw_n_l: f32, n_v: f32, n_h: f32) -> vec3f {
    let n_l = max(raw_n_l, 0.0);
    let w = c.wrap;
    let wrapped = max((raw_n_l + w) / ((1.0 + w) * (1.0 + w)), 0.0);
    // Three layers: loose fibres over the sheen over the base, each
    // passing on what the one above does not reflect.
    let lift = 1.0 - c.cover;
    let keep = max(1.0 - c.sheen_max * max(c.e_v, cloth_sheen_e(n_l, c.spread)), 0.0) * lift;
    // What goes through the sheet is not scattered back.
    let base = (diffuse * wrapped * (1.0 - 0.5 * c.trans) + spec * n_l) * keep;
    // Fibres stand off the surface, so they catch light a little past the
    // terminator; normalised to reflect `fuzz` in all.
    let fibres = c.fuzz * max((raw_n_l + 0.6) / 1.6, 0.0) * (1.6 / 2.2) / PI;
    return base + c.sheen * cloth_sheen(c.lv, n_v, n_l, n_h, c.spread) * lift + fibres;
}

// Light from behind a thin sheet: spread through the weave, plus a forward
// lobe toward the eye when the light is straight behind it.
fn cloth_back(c: ClothLook, raw_n_l: f32, v_dot_into: f32) -> vec3f {
    let spread = max((-raw_n_l + c.wrap) / (1.0 + c.wrap), 0.0) / PI;
    let forward = pow(max(v_dot_into, 0.0), 6.0) * 7.0 / (2.0 * PI);
    return c.through * (0.75 * spread + 0.25 * forward * step(raw_n_l, 0.0));
}
"#;

#[cfg(test)]
mod cloth_tests {
    use super::CLOTH_WGSL;

    /// Per (spread, angle): the sheen lobe's directional albedo, the layered
    /// cloth's (a white base under white fibres, wrap 0.5, full fuzz), the
    /// table's albedo, and 1 where any value at that angle was not finite.
    const PROBE: &str = r#"
const PI = 3.14159265358979;
@group(0) @binding(0) var<storage, read_write> out: array<vec4f>;

fn bad(x: f32) -> bool { return !(x == x) || abs(x) > 1e30; }

@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= 8u * 17u) { return; }
    let r = 0.07 + 0.93 * f32(id.x / 17u) / 7.0;
    let mu = f32(id.x % 17u) / 16.0;
    let v = vec3f(sqrt(max(1.0 - mu * mu, 0.0)), 0.0, mu);
    let e_v = cloth_sheen_e(mu, r);
    let fuzz = pow(1.0 - mu, 3.0);
    let lv = exp(cloth_sheen_ln_lambda(mu, r));
    let c = ClothLook(vec3f(1.0), r, 1.0, e_v, lv, vec3f(0.6), 0.6, 0.5, vec3f(fuzz), fuzz, 0.0);
    var sheen = 0.0;
    var total = 0.0;
    var broken = 0.0;
    let nt = 96u;
    let np = 192u;
    for (var i = 0u; i < nt; i++) {
        let th = (f32(i) + 0.5) / f32(nt) * PI * 0.5;
        for (var j = 0u; j < np; j++) {
            let ph = (f32(j) + 0.5) / f32(np) * 2.0 * PI;
            let l = vec3f(sin(th) * cos(ph), sin(th) * sin(ph), cos(th));
            let hv = l + v;
            let h = hv / max(length(hv), 1e-6);
            let dw = sin(th) * (PI * 0.5 / f32(nt)) * (2.0 * PI / f32(np));
            let s = cloth_sheen(lv, mu, l.z, h.z, r);
            let f = cloth_front(c, vec3f(1.0 / PI), vec3f(0.0), l.z, mu, h.z);
            let b = cloth_back(c, -l.z, dot(v, l));
            sheen += s * dw;
            total += f.x * dw;
            if (bad(s) || bad(f.x) || bad(f.y) || bad(b.x)) { broken = 1.0; }
        }
    }
    // The exact grazing configurations.
    for (var k = 0u; k < 4u; k++) {
        let n_l = select(0.0, 1.0, k == 1u);
        let n_h = select(1.0, 0.0, k == 2u);
        let l0 = exp(cloth_sheen_ln_lambda(0.0, r));
        let s = cloth_sheen(l0, 0.0, n_l, n_h, r) + cloth_sheen(lv, mu, 1e-7, n_h, r) + cloth_sheen(l0, 1e-7, n_l, n_h, r);
        let f = cloth_front(c, vec3f(1.0 / PI), vec3f(1.0), n_l, 0.0, n_h);
        let b = cloth_back(c, -n_l, 1.0);
        if (bad(s) || bad(f.x) || bad(b.x) || bad(cloth_sheen_e(-0.5, r)) || bad(cloth_sheen_e(2.0, -1.0))) { broken = 1.0; }
    }
    out[id.x] = vec4f(sheen, total, e_v, broken);
}
"#;

    #[test]
    fn cloth_sheen_stays_within_energy_and_finite_at_grazing_angles() {
        let Some(gpu) = super::super::test_gpu() else { return };
        let device = &gpu.device;
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Cloth Probe"),
            source: wgpu::ShaderSource::Wgsl(format!("{CLOTH_WGSL}{PROBE}").into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: None, layout: None, module: &module, entry_point: Some("probe"), compilation_options: Default::default(), cache: None,
        });
        let count = 8 * 17;
        let size = (count * 16) as u64;
        let buffer = device.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
        let staging = device.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None, layout: &pipeline.get_bind_group_layout(0),
            entries: &[wgpu::BindGroupEntry { binding: 0, resource: buffer.as_entire_binding() }],
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_compute_pass(&Default::default());
            pass.set_pipeline(&pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups((count as u32).div_ceil(64), 1, 1);
        }
        encoder.copy_buffer_to_buffer(&buffer, 0, &staging, 0, size);
        gpu.queue.submit([encoder.finish()]);
        staging.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let rows: Vec<[f32; 4]> = bytemuck::cast_slice::<u8, [f32; 4]>(&staging.slice(..).get_mapped_range().unwrap()).to_vec();
        assert!(gpu.errors.lock().unwrap().is_empty(), "{:?}", gpu.errors.lock().unwrap());
        for (k, [sheen, total, table, broken]) in rows.iter().copied().enumerate() {
            let (r, mu) = (0.07 + 0.93 * (k / 17) as f32 / 7.0, (k % 17) as f32 / 16.0);
            assert_eq!(broken, 0.0, "not finite at spread {r} cos {mu}");
            assert!(sheen.is_finite() && total.is_finite(), "spread {r} cos {mu}");
            // The sheen lobe reflects at most what arrives (a hair over 1 at
            // the silhouette from the shadowing fit).
            assert!((0.0..=1.08).contains(&sheen), "sheen albedo {sheen} at spread {r} cos {mu}");
            // The layered cloth gives back no more than arrives.
            assert!((0.0..=1.02).contains(&total), "cloth albedo {total} at spread {r} cos {mu}");
            // The table the base is scaled by matches the lobe.
            if mu >= 0.06 {
                assert!((sheen.min(1.0) - table).abs() < 0.13, "table {table} vs {sheen} at spread {r} cos {mu}");
            }
        }
    }
}
