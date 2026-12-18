//! The cinema lighting a Forge layer turns on by the app's quality tier
//! (`qualityTier`): ambient occlusion (gtao.rs), wide contact shadows
//! (lighting.rs), contact-hardening soft shadows and screen-space bounce
//! light. Low (and performance) keeps none of it, so it never gets slower;
//! Balanced takes the lighter work; High and above all of it. A scene may
//! still say: `optics.ambientOcclusion` (0..1 or a switch),
//! `optics.contactShadows`, `optics.softShadows`, `optics.bounceLight`
//! (0..1 or a switch).

use serde_json::Value;

use super::gtao::GtaoQuality;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct CinemaLighting {
    /// Ambient occlusion strength (0 off) and its work per pixel.
    pub(crate) ambient_occlusion: f32,
    pub(crate) ao_quality: GtaoQuality,
    /// Contact shadows with or without reflections.
    pub(crate) contact_shadows: bool,
    /// Contact-hardening shadow filtering (blocker search, then a filter as
    /// wide as the gap between the caster and the receiver).
    pub(crate) soft_shadows: bool,
    /// Bounce light from what is on screen (0 off), traced with the
    /// occlusion (needs it on).
    pub(crate) bounce: f32,
    /// A low floor mist in the haze, density per metre (`fog.mist`; any
    /// tier: 0, the default, costs nothing).
    pub(crate) mist: f32,
    /// The scene left `renderScale` to the output size (resolution.rs).
    pub(crate) auto_scale: bool,
    /// An offline render (export): native scale, the Ultra lighting.
    pub(crate) offline: bool,
    /// Settings → Render resolution: Full (`fullResolution`): native size
    /// live, no automatic scale and no resolution governor.
    pub(crate) full_resolution: bool,
}

impl Default for CinemaLighting {
    /// Off: what a scene got before (and what Low gets).
    fn default() -> Self {
        Self { ambient_occlusion: 0.0, ao_quality: GtaoQuality::Balanced, contact_shadows: false, soft_shadows: false, bounce: 0.0, mist: 0.0, auto_scale: false, offline: false, full_resolution: false }
    }
}

/// How much of the bounce a scene asking for it (or High) gets.
const BOUNCE: f32 = 0.6;

fn amount(o: &Value, key: &str, on: bool) -> f32 {
    match o.get(key) {
        Some(Value::Bool(yes)) => if *yes { 1.0 } else { 0.0 },
        Some(v) => v.as_f64().map_or(if on { 1.0 } else { 0.0 }, |x| (x as f32).clamp(0.0, 1.0)),
        None => if on { 1.0 } else { 0.0 },
    }
}

impl CinemaLighting {
    /// By `tier` (no tier: Balanced), then the scene's own `optics` keys.
    pub(crate) fn parse(tier: Option<&str>, o: &Value) -> Self {
        Self::parse_render(tier, o, false)
    }

    /// `offline`: an export renders with the Offline cinema settings
    /// (`ultra` lighting, native scale) whatever the live tier.
    pub(crate) fn parse_render(tier: Option<&str>, o: &Value, offline: bool) -> Self {
        let tier = if offline { Some("ultra") } else { tier.map(str::trim) };
        let (on, high, ultra) = match tier {
            Some("low" | "performance") => (false, false, false),
            Some("high") => (true, true, false),
            Some("ultra" | "insane") => (true, true, true),
            _ => (true, false, false),
        };
        let ambient_occlusion = amount(o, "ambientOcclusion", on);
        Self {
            ambient_occlusion,
            ao_quality: if ultra { GtaoQuality::Ultra } else if high { GtaoQuality::High } else { GtaoQuality::Balanced },
            contact_shadows: o.get("contactShadows").and_then(Value::as_bool).unwrap_or(on),
            soft_shadows: o.get("softShadows").and_then(Value::as_bool).unwrap_or(high),
            // 1 is all the light the screen bounces; 0.6 by default keeps the
            // recesses of a white wall (Map Blocks grout) from washing out.
            bounce: if ambient_occlusion > 0.0 { amount(o, "bounceLight", high) * BOUNCE } else { 0.0 },
            mist: 0.0,
            auto_scale: o.get("renderScale").is_none(),
            offline,
            full_resolution: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn tiers_turn_on_more_and_low_turns_on_nothing() {
        let none = json!({});
        // Nothing on (a scene that names no render scale leaves it to the output).
        let off = CinemaLighting { auto_scale: true, ..CinemaLighting::default() };
        assert_eq!(CinemaLighting::parse(Some("low"), &none), off);
        assert_eq!(CinemaLighting::parse(Some("performance"), &none), off);
        let balanced = CinemaLighting::parse(Some("balanced"), &none);
        assert!(balanced.ambient_occlusion > 0.0 && balanced.contact_shadows && !balanced.soft_shadows && balanced.bounce == 0.0);
        assert_eq!(CinemaLighting::parse(None, &none), balanced);
        let high = CinemaLighting::parse(Some("high"), &none);
        assert!(high.soft_shadows && high.bounce > 0.0 && high.ao_quality == GtaoQuality::High);
        assert_eq!(CinemaLighting::parse(Some("ultra"), &none).ao_quality, GtaoQuality::Ultra);
        // An export renders Ultra, whatever the live tier, at native scale.
        let export = CinemaLighting::parse_render(Some("low"), &none, true);
        assert!(export.offline && export.ao_quality == GtaoQuality::Ultra && export.bounce > 0.0);
        // Bounce rides on the occlusion pass: off with it.
        let no_ao = CinemaLighting::parse(Some("high"), &json!({ "ambientOcclusion": false }));
        assert_eq!(no_ao.bounce, 0.0);
        let asked = CinemaLighting::parse(Some("low"), &json!({ "softShadows": true, "contactShadows": true }));
        assert!(asked.soft_shadows && asked.contact_shadows && asked.ambient_occlusion == 0.0);
    }
}
