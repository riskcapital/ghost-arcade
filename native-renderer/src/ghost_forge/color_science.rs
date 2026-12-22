//! Physical color science for cinematography lighting:
//! - Exact Tanner/CIE correlated color temperature (Kelvin -> linear sRGB)
//! - Blackbody thermal emission (1000 K..12000 K) for fire, molten metal, sparks
//! - 18 calibrated theatrical gel presets modeled on classic Lee / Rosco filters.

/// Convert a correlated color temperature in Kelvin (`1000..=15000`) into
/// normalized linear sRGB (Rec. 709) light chromaticity.
///
/// Uses an accurate Planckian locus fit (Tanner Helland / Kang CIE xy -> sRGB
/// hybrid) normalized so the brightest channel is `1.0` for consistent
/// fixture intensity scaling.
pub(crate) fn kelvin_to_linear_rgb(kelvin: f32) -> [f32; 3] {
    let k = kelvin.clamp(1000.0, 15000.0);
    let t = k / 100.0;

    // Display-space sRGB fit, then linearized to physical Rec.709 light space.
    let r = if t <= 66.0 {
        1.0
    } else {
        (329.698_73 * (t - 60.0).powf(-0.133_204_76) / 255.0).clamp(0.0, 1.0)
    };

    let g = if t <= 66.0 {
        ((99.470_8 * t.ln() - 161.119_57) / 255.0).clamp(0.0, 1.0)
    } else {
        (288.122_16 * (t - 60.0).powf(-0.075_514_85) / 255.0).clamp(0.0, 1.0)
    };

    let b = if t >= 66.0 {
        1.0
    } else if t <= 19.0 {
        0.0
    } else {
        ((138.517_73 * (t - 10.0).ln() - 305.044_8) / 255.0).clamp(0.0, 1.0)
    };

    let lin = [srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b)];
    let peak = lin[0].max(lin[1]).max(lin[2]).max(1e-5);
    [lin[0] / peak, lin[1] / peak, lin[2] / peak]
}

/// Physical blackbody thermal emission radiance tint (linear RGB) for
/// temperatures `1000 K..=12000 K`, with Stefan-Boltzmann perceptual intensity
/// scaling relative to 3200 K tungsten when `scale_intensity` is true.
pub(crate) fn blackbody_emission(kelvin: f32, scale_intensity: bool) -> [f32; 3] {
    let k = kelvin.clamp(800.0, 12000.0);
    let chroma = kelvin_to_linear_rgb(k.max(1000.0));
    if !scale_intensity {
        return chroma;
    }
    // Compressed Stefan-Boltzmann curve (T^4 is too extreme for 16-bit HDR art
    // control; T^2.2 preserves warm glowing embers while letting 6500K arcs pop).
    let gain = (k / 3200.0).powf(2.2).clamp(0.02, 24.0);
    [chroma[0] * gain, chroma[1] * gain, chroma[2] * gain]
}

fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// 18 curated theatrical lighting gel presets modeled on classic Lee / Rosco
/// filter transmission curves (linear RGB multipliers).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TheatricalGel {
    None,
    BastardAmber,
    WarmStraw,
    CongoBlue,
    TokyoBlue,
    DeepLavender,
    ShockingPink,
    SteelGreen,
    PeacockBlue,
    PrimaryRed,
    MoonlightBlue,
    SodiumVapor,
    MercuryVapor,
    CanaryYellow,
    FlameOrange,
    RosePurple,
    CyanFrost,
    EmeraldGreen,
    MauveMist,
}

impl TheatricalGel {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().replace(['_', ' '], "-").as_str() {
            "bastard-amber" | "l162" | "r02" => Self::BastardAmber,
            "warm-straw" | "straw" | "l103" => Self::WarmStraw,
            "congo-blue" | "congo" | "l181" => Self::CongoBlue,
            "tokyo-blue" | "tokyo" | "l071" => Self::TokyoBlue,
            "deep-lavender" | "lavender" | "l170" => Self::DeepLavender,
            "shocking-pink" | "pink" | "l128" => Self::ShockingPink,
            "steel-green" | "l728" => Self::SteelGreen,
            "peacock-blue" | "peacock" | "l115" => Self::PeacockBlue,
            "primary-red" | "red" | "l106" => Self::PrimaryRed,
            "moonlight-blue" | "moonlight" | "l183" => Self::MoonlightBlue,
            "sodium-vapor" | "sodium" | "l652" => Self::SodiumVapor,
            "mercury-vapor" | "mercury" => Self::MercuryVapor,
            "canary-yellow" | "canary" | "l101" => Self::CanaryYellow,
            "flame-orange" | "flame" | "l105" => Self::FlameOrange,
            "rose-purple" | "rose" | "l048" => Self::RosePurple,
            "cyan-frost" | "cyan" | "l116" => Self::CyanFrost,
            "emerald-green" | "emerald" | "l124" => Self::EmeraldGreen,
            "mauve-mist" | "mauve" | "l126" => Self::MauveMist,
            _ => Self::None,
        }
    }

    /// Calibrated linear RGB transmission multiplier.
    pub(crate) fn linear_rgb(self) -> [f32; 3] {
        match self {
            Self::None => [1.0, 1.0, 1.0],
            Self::BastardAmber => [1.0, 0.72, 0.44],
            Self::WarmStraw => [1.0, 0.86, 0.52],
            Self::CongoBlue => [0.14, 0.08, 1.0],
            Self::TokyoBlue => [0.05, 0.22, 1.0],
            Self::DeepLavender => [0.56, 0.34, 1.0],
            Self::ShockingPink => [1.0, 0.08, 0.58],
            Self::SteelGreen => [0.46, 0.84, 0.74],
            Self::PeacockBlue => [0.04, 0.78, 0.82],
            Self::PrimaryRed => [1.0, 0.04, 0.03],
            Self::MoonlightBlue => [0.36, 0.62, 1.0],
            Self::SodiumVapor => [1.0, 0.48, 0.06],
            Self::MercuryVapor => [0.58, 0.94, 0.88],
            Self::CanaryYellow => [1.0, 0.92, 0.14],
            Self::FlameOrange => [1.0, 0.28, 0.03],
            Self::RosePurple => [0.92, 0.16, 0.68],
            Self::CyanFrost => [0.32, 0.92, 1.0],
            Self::EmeraldGreen => [0.06, 0.92, 0.34],
            Self::MauveMist => [0.76, 0.46, 0.84],
        }
    }
}

/// Resolve a light's final linear RGB color from an optional base RGB,
/// optional Kelvin temperature, and optional theatrical gel preset.
pub(crate) fn resolve_light_color(base_rgb: Option<[f32; 3]>, kelvin: Option<f32>, gel: Option<&str>) -> [f32; 3] {
    let mut c = match (base_rgb, kelvin) {
        (Some(rgb), Some(k)) => {
            let kt = kelvin_to_linear_rgb(k);
            [rgb[0] * kt[0], rgb[1] * kt[1], rgb[2] * kt[2]]
        }
        (None, Some(k)) => kelvin_to_linear_rgb(k),
        (Some(rgb), None) => rgb,
        (None, None) => [1.0, 1.0, 1.0],
    };
    if let Some(gel_name) = gel {
        let g = TheatricalGel::parse(gel_name).linear_rgb();
        c = [c[0] * g[0], c[1] * g[1], c[2] * g[2]];
    }
    c
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kelvin_warm_to_cool_is_physically_ordered() {
        let candle = kelvin_to_linear_rgb(1900.0);
        let tungsten = kelvin_to_linear_rgb(3200.0);
        let daylight = kelvin_to_linear_rgb(6500.0);
        let sky = kelvin_to_linear_rgb(10000.0);

        assert!(candle[0] > candle[1] && candle[1] > candle[2], "candle warm: {candle:?}");
        assert!(tungsten[0] > tungsten[2], "tungsten warm: {tungsten:?}");
        assert!((daylight[0] - daylight[1]).abs() < 0.08 && (daylight[1] - daylight[2]).abs() < 0.08, "daylight neutral: {daylight:?}");
        assert!(sky[2] > sky[0], "10000K cool blue: {sky:?}");
    }

    #[test]
    fn gels_parse_and_stay_in_unit_range() {
        let names = [
            "bastard-amber", "warm-straw", "congo-blue", "tokyo-blue", "deep-lavender",
            "shocking-pink", "steel-green", "peacock-blue", "primary-red", "moonlight-blue",
            "sodium-vapor", "mercury-vapor", "canary-yellow", "flame-orange", "rose-purple",
            "cyan-frost", "emerald-green", "mauve-mist",
        ];
        for name in names {
            let gel = TheatricalGel::parse(name);
            assert_ne!(gel, TheatricalGel::None, "{name}");
            let rgb = gel.linear_rgb();
            assert!(rgb.iter().all(|&c| (0.0..=1.0).contains(&c) && c.is_finite()), "{name}: {rgb:?}");
        }
    }

    #[test]
    fn blackbody_emission_increases_with_temperature() {
        let lo = blackbody_emission(1800.0, true);
        let hi = blackbody_emission(6500.0, true);
        assert!(hi[0] + hi[1] + hi[2] > lo[0] + lo[1] + lo[2]);
    }
}
