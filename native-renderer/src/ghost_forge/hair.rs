//! Marschner / Chiang Strand Hair, Feathers & Organic Fiber Shading (`hair.rs`).
//!
//! Follows the exact zero-cost specialization pattern of `CLOTH_WGSL`:
//! evaluates physically-based **R** (primary specular shifted by cuticle tilt),
//! **TT** (backlit transmission halo), and **TRT** (colored secondary internal
//! glint shifted opposite the cuticle tilt) lobes along tangent strand vectors,
//! plus a dual-scattering ambient approximation.

/// Pure Marschner/Chiang strand shading lobes in WGSL.
pub(crate) const HAIR_WGSL: &str = r#"
// Gaussian longitudinal scattering function M(beta, theta).
fn hair_gauss(beta: f32, theta: f32) -> f32 {
    let b = max(beta, 0.035);
    return exp(-0.5 * (theta * theta) / (b * b)) / (sqrt(2.0 * PI) * b);
}

// Schlick dielectric Fresnel for keratin (IOR ~ 1.55 -> F0 = 0.0465).
fn hair_fresnel(cos_t: f32) -> f32 {
    let x = clamp(1.0 - abs(cos_t), 0.0, 1.0);
    let x2 = x * x;
    return 0.0465 + 0.9535 * x2 * x2 * x;
}

/// Evaluate Marschner R + TT + TRT lobes for a hair/fiber strand.
/// - `t`: unit tangent along the strand (root -> tip)
/// - `v`: unit view vector toward eye
/// - `l`: unit light vector toward lamp
/// - `albedo`: linear fiber absorption color (hair pigment)
/// - `rough`: longitudinal roughness (0.08 silk .. 0.65 coarse wool/fur)
/// - `shift`: cuticle scale tilt in radians (default ~0.07 rad / 4 deg)
/// - `tint`: secondary TRT / TT artistic sheen tint
fn marschner_hair(t: vec3f, v: vec3f, l: vec3f, albedo: vec3f, rough: f32, shift: f32, tint: vec3f) -> vec3f {
    let sin_to = clamp(dot(t, v), -0.999, 0.999);
    let sin_ti = clamp(dot(t, l), -0.999, 0.999);
    let theta_o = asin(sin_to);
    let theta_i = asin(sin_ti);
    let theta_h = 0.5 * (theta_o + theta_i);
    let theta_d = 0.5 * (theta_o - theta_i);
    let cos_d = max(cos(theta_d), 0.05);

    // Azimuthal vectors perpendicular to strand tangent.
    let vp = v - t * sin_to;
    let lp = l - t * sin_ti;
    let vp_len = length(vp);
    let lp_len = length(lp);
    let cos_phi = select(1.0, clamp(dot(vp, lp) / max(vp_len * lp_len, 1e-5), -1.0, 1.0), vp_len > 1e-4 && lp_len > 1e-4);

    let beta_r = clamp(rough * 0.55, 0.045, 0.65);
    let beta_tt = beta_r * 0.5;
    let beta_trt = beta_r * 2.0;

    // Cuticle tilt shifts R toward tip, TRT toward root.
    let alpha_r = -2.0 * shift;
    let alpha_tt = shift * 0.5;
    let alpha_trt = 4.0 * shift;

    // Optical absorption through keratin cross-section.
    let sigma = -log(max(albedo, vec3f(0.015)));
    let abs_tt = exp(-sigma * (0.8 / max(cos_d, 0.25)));
    let abs_trt = exp(-sigma * (1.65 / max(cos_d, 0.25)));

    let f_r = hair_fresnel(cos_d * sqrt(max(0.5 + 0.5 * cos_phi, 0.0)));

    // R lobe: crisp colorless primary specular band.
    let m_r = hair_gauss(beta_r, theta_h - alpha_r);
    let n_r = 0.25 * sqrt(max(0.5 + 0.5 * cos_phi, 0.0));
    let lobe_r = vec3f(f_r * m_r * n_r);

    // TT lobe: luminous backlit transmission halo when light is opposite camera.
    let m_tt = hair_gauss(beta_tt, theta_h - alpha_tt);
    let back_focus = exp(-max(1.0 + cos_phi, 0.0) * 3.5);
    let lobe_tt = (1.0 - f_r) * (1.0 - f_r) * abs_tt * tint * m_tt * back_focus * 0.85;

    // TRT lobe: rich colored secondary glint shifted off primary highlight.
    let m_trt = hair_gauss(beta_trt, theta_h - alpha_trt);
    let n_trt = 0.18 + 0.32 * pow(max(0.5 + 0.5 * cos_phi, 0.0), 2.0);
    let lobe_trt = (1.0 - f_r) * (1.0 - f_r) * f_r * abs_trt * tint * m_trt * n_trt * 2.2;

    // Dual-scattering diffuse wrap floor for dense hair volumes.
    let scatter = albedo * (0.14 + 0.22 * max(cos_phi * 0.5 + 0.5, 0.0)) / PI;

    return min((lobe_r + lobe_tt + lobe_trt) / max(cos_d * cos_d, 0.12) * 0.35 + scatter, vec3f(12.0));
}
"#;

#[cfg(test)]
mod tests {
    use super::HAIR_WGSL;

    #[test]
    fn marschner_hair_wgsl_validates_with_naga() {
        let code = format!(
            "const PI: f32 = 3.14159265;\n{HAIR_WGSL}\n@compute @workgroup_size(1) fn test_entry() {{ let _c = marschner_hair(vec3f(0.0,1.0,0.0), vec3f(0.0,0.0,1.0), normalize(vec3f(0.5,0.5,0.7)), vec3f(0.4,0.2,0.1), 0.25, 0.07, vec3f(1.0)); }}"
        );
        let module = naga::front::wgsl::parse_str(&code).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }
}
