//! IES Photometric Profiles & Theatrical Fixture Shaping (`ies_profiles.rs`).
//!
//! Packs 16 curated real-world photometric profiles into a single `256 x 16`
//! `Rgba16Float` lookup texture (`16 KiB` VRAM, filterable across every
//! WebGPU/Metal/DX12/Vulkan device) and evaluates barn doors, iris aperture,
//! and frost diffusion inside `spot_radiance()`.

pub(crate) const IES_WIDTH: u32 = 256;
pub(crate) const IES_PROFILES: u32 = 16;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub(crate) enum IesProfile {
    #[default]
    Uniform = 0,
    TheatricalLeko = 1,
    ParCanOval = 2,
    Pinspot = 3,
    ScallopedWallWasher = 4,
    ArchitecturalDownlight = 5,
    RingLight = 6,
    SoftFlood = 7,
    DoubleConeAccent = 8,
    NarrowBlade = 9,
    CathedralShaft = 10,
    StageWash = 11,
    EllipsoidalSharp = 12,
    BarnCut = 13,
    StarBurst = 14,
    ArchScallop = 15,
}

impl IesProfile {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().replace(['_', ' '], "-").as_str() {
            "leko" | "theatrical-leko" | "ers" => Self::TheatricalLeko,
            "par" | "par-can" | "par-can-oval" => Self::ParCanOval,
            "pinspot" | "pin" => Self::Pinspot,
            "wall-washer" | "scalloped-wall-washer" | "washer" => Self::ScallopedWallWasher,
            "downlight" | "architectural-downlight" | "recessed" => Self::ArchitecturalDownlight,
            "ring" | "ring-light" => Self::RingLight,
            "flood" | "soft-flood" => Self::SoftFlood,
            "double-cone" | "double-cone-accent" => Self::DoubleConeAccent,
            "blade" | "narrow-blade" => Self::NarrowBlade,
            "cathedral" | "cathedral-shaft" => Self::CathedralShaft,
            "stage-wash" | "wash" => Self::StageWash,
            "ellipsoidal" | "ellipsoidal-sharp" => Self::EllipsoidalSharp,
            "barn-cut" | "shutter" => Self::BarnCut,
            "star-burst" | "starburst" => Self::StarBurst,
            "arch-scallop" | "scallop" => Self::ArchScallop,
            _ => Self::Uniform,
        }
    }
}

/// Optional theatrical fixture shaping per spotlight (paired by light index on
/// `GhostForge` so existing `SpotLight` literals stay 100% source-compatible).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SpotFixture {
    pub(crate) ies_profile: IesProfile,
    /// Beam edge frost diffusion (`0` crisp .. `1` soft frosted lens).
    pub(crate) frost: f32,
    /// Barn door shutter cuts in light NDC space: `[top, bottom, left, right]`
    /// each `0.0` (open) .. `0.95` (closed toward center).
    pub(crate) barn_doors: [f32; 4],
    /// Iris aperture radius (`0.05..=1.0`, `1.0` = fully open).
    pub(crate) iris: f32,
    /// Gobo mip-level blur (`0.0..=3.0`).
    pub(crate) gobo_blur: f32,
}

impl Default for SpotFixture {
    fn default() -> Self {
        Self {
            ies_profile: IesProfile::Uniform,
            frost: 0.0,
            barn_doors: [0.0; 4],
            iris: 1.0,
            gobo_blur: 0.0,
        }
    }
}

impl SpotFixture {
    pub(crate) fn is_default(&self) -> bool {
        self.ies_profile == IesProfile::Uniform
            && self.frost <= 0.0
            && self.barn_doors == [0.0; 4]
            && self.iris >= 0.999
            && self.gobo_blur <= 0.0
    }

    pub(crate) fn shaping_vec(&self) -> [f32; 4] {
        [
            self.ies_profile as u32 as f32,
            self.frost.clamp(0.0, 1.0),
            self.iris.clamp(0.05, 1.0),
            self.gobo_blur.clamp(0.0, 3.0),
        ]
    }
}

fn smoothstep(e0: f32, e1: f32, x: f32) -> f32 {
    let t = ((x - e0) / (e1 - e0).max(1e-6)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Evaluate photometric relative candela intensity for profile `id` at
/// normalized cone radius `u` (`0` = beam center axis, `1` = outer cone edge)
/// and azimuth modulation channel `g` (secondary harmonic for oval/blade/star
/// fixtures).
fn eval_profile(id: u32, u: f32) -> [f32; 4] {
    let u = u.clamp(0.0, 1.0);
    // Primary radial curve (`r`), secondary azimuthal harmonic amplitude (`g`),
    // harmonic frequency (`b`), and outer softness hint (`a`).
    match id {
        // 0: Uniform (matches legacy smoothstep cone)
        0 => [1.0, 0.0, 0.0, 0.0],
        // 1: Theatrical Leko (flat hot field, slight edge ring, razor falloff)
        1 => {
            let core = 0.92 + 0.14 * (-((u - 0.72) / 0.16).powi(2)).exp();
            let cut = 1.0 - smoothstep(0.88, 0.99, u);
            [core * cut, 0.0, 0.0, 0.02]
        }
        // 2: Par Can (oval beam: cos(2*phi) eccentricity baked in g/b)
        2 => {
            let core = (-u * u * 2.4).exp() * (1.0 - smoothstep(0.85, 1.0, u));
            [core, 0.35, 2.0, 0.18]
        }
        // 3: Pinspot (tight laser-like center core + faint corona)
        3 => {
            let core = (-u * u * 18.0).exp() + 0.12 * (-u * u * 2.5).exp();
            [core.min(1.35), 0.0, 0.0, 0.04]
        }
        // 4: Scalloped Wall Washer (classic architectural double-ridge gallery wash)
        4 => {
            let main = (-((u - 0.35) / 0.28).powi(2)).exp() * 0.95;
            let lobe = (-((u - 0.76) / 0.14).powi(2)).exp() * 0.55;
            let dip = 0.55 + 0.45 * smoothstep(0.0, 0.25, u);
            [(main * dip + lobe) * (1.0 - smoothstep(0.9, 1.0, u)), 0.18, 2.0, 0.1]
        }
        // 5: Architectural Downlight (broad center + subtle baffle cutoff ripple)
        5 => {
            let base = (1.0 - u * u * 0.55).max(0.0);
            let ripple = 1.0 + 0.16 * (u * 12.0).cos() * smoothstep(0.3, 0.85, u);
            [base * ripple * (1.0 - smoothstep(0.82, 0.98, u)), 0.0, 0.0, 0.08]
        }
        // 6: Ring Light / Beauty Dish (hollow center, bright ring)
        6 => {
            let ring = (-((u - 0.62) / 0.22).powi(2)).exp();
            let fill = 0.22 * (1.0 - smoothstep(0.0, 0.5, u));
            [(ring + fill) * (1.0 - smoothstep(0.88, 1.0, u)), 0.0, 0.0, 0.06]
        }
        // 7: Soft Flood (cosine^1.4 ultra-smooth studio flood)
        7 => [(1.0 - u * u).max(0.0).powf(0.75), 0.0, 0.0, 0.35],
        // 8: Double-Cone Accent (hot inner pin + wide soft wash ring)
        8 => {
            let inner = 1.15 * (-u * u * 14.0).exp();
            let outer = 0.48 * (-((u - 0.68) / 0.24).powi(2)).exp();
            [(inner + outer) * (1.0 - smoothstep(0.92, 1.0, u)), 0.0, 0.0, 0.12]
        }
        // 9: Narrow Blade (slit beam using 2-fold azimuthal narrowing)
        9 => {
            let core = (1.0 - smoothstep(0.65, 0.98, u)) * (0.4 + 0.6 * (-u * u * 3.0).exp());
            [core, 0.72, 2.0, 0.05]
        }
        // 10: Cathedral Shaft (strong central column + fluted ribbed aura)
        10 => {
            let core = 0.9 * (-u * u * 4.5).exp() + 0.35 * (1.0 - smoothstep(0.5, 0.98, u));
            [core, 0.28, 6.0, 0.1]
        }
        // 11: Stage Wash (flat plateau with velvet falloff)
        11 => [1.0 - smoothstep(0.55, 1.0, u), 0.0, 0.0, 0.28],
        // 12: Ellipsoidal Sharp (hard theatrical spotlight with slight lens aberration ring)
        12 => {
            let disk = 1.0 - smoothstep(0.92, 0.97, u);
            let ring = 0.2 * (-((u - 0.89) / 0.045).powi(2)).exp();
            [disk + ring, 0.0, 0.0, 0.01]
        }
        // 13: Barn Cut (slightly square-biased architectural throw)
        13 => [1.0 - smoothstep(0.84, 0.98, u), 0.22, 4.0, 0.04],
        // 14: Star Burst (8-point fluted decorative stage fixture)
        14 => {
            let body = (1.0 - smoothstep(0.25, 0.98, u)) * (0.45 + 0.55 * (-u * u * 5.0).exp());
            [body, 0.55, 8.0, 0.08]
        }
        // 15: Arch Scallop (3-peak museum sconce pattern)
        _ => {
            let p1 = (-((u - 0.18) / 0.15).powi(2)).exp() * 0.85;
            let p2 = (-((u - 0.54) / 0.16).powi(2)).exp() * 0.75;
            let p3 = (-((u - 0.82) / 0.11).powi(2)).exp() * 0.45;
            [(p1 + p2 + p3) * (1.0 - smoothstep(0.91, 1.0, u)), 0.24, 3.0, 0.07]
        }
    }
}

fn f32_to_f16_bits(v: f32) -> u16 {
    let v = v.clamp(0.0, 65504.0);
    if v < 6.103_515_6e-5 {
        return (v / 5.960_464_5e-8).round() as u16;
    }
    let bits = v.to_bits();
    let exp = ((bits >> 23) & 0xff) as i32 - 127 + 15;
    let mant = bits & 0x7f_ffff;
    let mut h = ((exp as u32) << 10) | (mant >> 13);
    if mant & 0x1000 != 0 {
        h += 1;
    }
    h as u16
}

/// GPU-resident `256 x 16` IES photometric profile lookup atlas.
pub(crate) struct IesAtlas {
    _texture: wgpu::Texture,
    pub(crate) view: wgpu::TextureView,
}

impl IesAtlas {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        use wgpu::util::DeviceExt;
        let mut data = Vec::with_capacity((IES_WIDTH * IES_PROFILES * 4) as usize);
        for row in 0..IES_PROFILES {
            for col in 0..IES_WIDTH {
                let u = (col as f32 + 0.5) / IES_WIDTH as f32;
                let vals = eval_profile(row, u);
                for c in vals {
                    data.push(f32_to_f16_bits(c));
                }
            }
        }
        let texture = device.create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some("Forge IES Profile Atlas"),
                size: wgpu::Extent3d {
                    width: IES_WIDTH,
                    height: IES_PROFILES,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba16Float,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            bytemuck::cast_slice(&data),
        );
        let view = texture.create_view(&Default::default());
        Self { _texture: texture, view }
    }
}

/// WGSL helpers for IES profile evaluation, theatrical barn doors, iris, and frost.
/// Bound at `@group(0) @binding(13)` in `lit_frame_layout`.
pub(crate) const IES_WGSL: &str = r#"
@group(0) @binding(13) var ies_atlas: texture_2d<f32>;

/// Evaluate IES photometric profile + theatrical barn doors + iris + frost.
/// `ndc_xy`: light-space projected xy in `[-1, 1]`.
/// `shaping`: `(ies_profile, frost, iris, gobo_blur)`.
/// `doors`: `(top, bottom, left, right)` shutter cut `0..0.95`.
fn fixture_shaping(ndc_xy: vec2f, shaping: vec4f, doors: vec4f) -> f32 {
    let profile = shaping.x;
    let frost = clamp(shaping.y, 0.0, 1.0);
    let iris = clamp(shaping.z, 0.05, 1.0);
    let has_doors = (doors.x + doors.y + doors.z + doors.w) > 1e-4;
    if (profile < 0.5 && frost <= 1e-4 && iris >= 0.999 && !has_doors) {
        return 1.0;
    }
    let feather = mix(0.015, 0.28, frost);
    var mask = 1.0;

    // Iris circular aperture cut in light space.
    let r = length(ndc_xy);
    if (iris < 0.999) {
        mask *= 1.0 - smoothstep(max(iris - feather, 0.0), iris + feather, r);
    }

    // Four theatrical barn doors (top: +y, bottom: -y, left: -x, right: +x).
    if (has_doors) {
        let top_cut = 1.0 - clamp(doors.x, 0.0, 0.95) * 1.9;
        let bot_cut = -1.0 + clamp(doors.y, 0.0, 0.95) * 1.9;
        let left_cut = -1.0 + clamp(doors.z, 0.0, 0.95) * 1.9;
        let right_cut = 1.0 - clamp(doors.w, 0.0, 0.95) * 1.9;
        mask *= 1.0 - smoothstep(top_cut - feather, top_cut + feather, ndc_xy.y);
        mask *= smoothstep(bot_cut - feather, bot_cut + feather, ndc_xy.y);
        mask *= smoothstep(left_cut - feather, left_cut + feather, ndc_xy.x);
        mask *= 1.0 - smoothstep(right_cut - feather, right_cut + feather, ndc_xy.x);
    }

    // Photometric IES radial + azimuthal profile.
    if (profile >= 0.5) {
        let row = (clamp(floor(profile + 0.5), 0.0, 15.0) + 0.5) / 16.0;
        let u = clamp(r / max(iris, 0.05), 0.0, 1.0);
        let sample_ies = textureSampleLevel(ies_atlas, env_sampler, vec2f(u, row), 0.0);
        let phi = atan2(ndc_xy.y, ndc_xy.x);
        let azim = 1.0 + sample_ies.g * cos(phi * sample_ies.b) * smoothstep(0.05, 0.45, u);
        let ies_val = max(sample_ies.r * azim, 0.0);
        // Frost diffuses harsh IES peaks toward uniform soft wash.
        mask *= mix(ies_val, mix(ies_val, 0.85 * (1.0 - smoothstep(0.5, 1.0, u)), 0.65), frost);
    }
    return max(mask, 0.0);
}
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ies_profiles_are_finite_and_non_negative() {
        for id in 0..IES_PROFILES {
            for i in 0..IES_WIDTH {
                let u = (i as f32 + 0.5) / IES_WIDTH as f32;
                let v = eval_profile(id, u);
                assert!(v.iter().all(|c| c.is_finite() && *c >= 0.0), "profile {id} at {u}: {v:?}");
            }
        }
    }

    #[test]
    fn ies_profile_parser_maps_expected_names() {
        assert_eq!(IesProfile::parse("leko"), IesProfile::TheatricalLeko);
        assert_eq!(IesProfile::parse("wall-washer"), IesProfile::ScallopedWallWasher);
        assert_eq!(IesProfile::parse("ring_light"), IesProfile::RingLight);
        assert_eq!(IesProfile::parse("unknown"), IesProfile::Uniform);
    }
}
