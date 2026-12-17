//! Imported custom effects (.dmfx.json) as graph effect passes.
//!
//! The app rewrites a custom effect's WebGL shader into Vulkan-style GLSL 450
//! bound like the effect pass (texture at 0, sampler at 1, uniform block at
//! 2; see `customEffectNative.ts`) and sends it with
//! `language: "custom-effect-glsl"`. Graph passes need one WGSL module with
//! both stages, so the fragment shader is converted to WGSL here and the
//! effect pass's full-screen vertex entry is added to it.
//!
//! A shader that does not convert is replaced by a pass that draws the layer
//! unchanged, so a broken effect never holds the layer; the reason goes to
//! `last_shader_error`.

pub(crate) const CUSTOM_EFFECT_LANGUAGE: &str = "custom-effect-glsl";
pub(crate) const CUSTOM_EFFECT_FRAGMENT_ENTRY: &str = "fs_custom";

const VERTEX_WGSL: &str = r#"
struct GhostCustomVsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

@vertex
fn vs_full(@builtin(vertex_index) vertex_index: u32) -> GhostCustomVsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let pos = positions[vertex_index];
  var out: GhostCustomVsOut;
  out.position = vec4<f32>(pos, 0.0, 1.0);
  out.uv = vec2<f32>(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);
  return out;
}
"#;

/// Draws the layer unchanged. Uses all three bindings so it fits the pass's bind group.
const PASSTHROUGH_WGSL: &str = r#"
struct GhostCustomFx {
  res_time: vec4<f32>,
  effect: vec4<f32>,
  reserved: array<vec4<f32>, 4>,
  source_rect: vec4<f32>,
  slots: array<vec4<f32>, 16>,
}

@group(0) @binding(0) var ghost_src: texture_2d<f32>;
@group(0) @binding(1) var ghost_smp: sampler;
@group(0) @binding(2) var<uniform> ghost_fx: GhostCustomFx;

@fragment
fn fs_custom(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let half_texel = vec2<f32>(0.5) / vec2<f32>(textureDimensions(ghost_src));
  let rect = ghost_fx.source_rect;
  let mapped = clamp(rect.xy + clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * rect.zw, rect.xy + half_texel, rect.xy + rect.zw - half_texel);
  return textureSampleLevel(ghost_src, ghost_smp, mapped, 0.0);
}
"#;

/// Converts the app's GLSL to a WGSL module with `vs_full` and `fs_custom`.
pub(crate) fn custom_effect_glsl_to_wgsl(glsl: &str) -> Result<String, String> {
    let mut frontend = naga::front::glsl::Frontend::default();
    let options = naga::front::glsl::Options::from(naga::ShaderStage::Fragment);
    let mut module = frontend
        .parse(&options, glsl)
        .map_err(|errors| errors.emit_to_string(glsl).trim().to_string())?;
    if module.entry_points.len() != 1 {
        return Err(format!("expected one fragment entry, found {}", module.entry_points.len()));
    }
    module.entry_points[0].name = CUSTOM_EFFECT_FRAGMENT_ENTRY.to_string();
    let info = naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::default(),
    )
    .validate(&module)
    .map_err(|error| error.emit_to_string(glsl).trim().to_string())?;
    let wgsl = naga::back::wgsl::write_string(&module, &info, naga::back::wgsl::WriterFlags::empty())
        .map_err(|error| error.to_string())?;
    Ok(format!("{wgsl}\n{VERTEX_WGSL}"))
}

/// The module registered when a custom effect does not convert.
pub(crate) fn custom_effect_passthrough_wgsl() -> String {
    format!("{PASSTHROUGH_WGSL}\n{VERTEX_WGSL}")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What `translateCustomEffectShader` makes of the app's Template (kept in
    /// step by `customEffectNative.test.ts`, which writes the same text).
    const TEMPLATE_GLSL: &str = include_str!("custom_effect_template.glsl");

    #[test]
    fn template_converts_to_a_module_with_both_entries() {
        let wgsl = custom_effect_glsl_to_wgsl(TEMPLATE_GLSL).expect("template converts");
        let module = naga::front::wgsl::parse_str(&wgsl).expect("converted WGSL parses");
        let names: Vec<_> = module.entry_points.iter().map(|e| e.name.as_str()).collect();
        assert!(names.contains(&"vs_full"), "{names:?}");
        assert!(names.contains(&"fs_custom"), "{names:?}");
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
            .validate(&module)
            .expect("converted WGSL validates");
        assert!(wgsl.contains("@group(0) @binding(2)"), "uniform block keeps its binding");
    }

    #[test]
    fn broken_shader_reports_the_reason() {
        let broken = TEMPLATE_GLSL.replace("ghost_user_main();", "ghost_user_main(;");
        let err = custom_effect_glsl_to_wgsl(&broken).unwrap_err();
        assert!(!err.is_empty());
    }

    #[test]
    fn passthrough_validates() {
        let module = naga::front::wgsl::parse_str(&custom_effect_passthrough_wgsl()).expect("parses");
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
            .validate(&module)
            .expect("validates");
    }
}
