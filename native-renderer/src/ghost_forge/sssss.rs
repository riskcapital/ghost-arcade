//! Screen-Space Separable Subsurface Scattering (SSSSS) (`sssss.rs`).
//!
//! 2-pass bilateral horizontal + vertical Burley/Gaussian diffusion kernel over
//! `hdr_color` using `depth` and `norm_rough`. Depth/normal awareness guarantees
//! light diffuses warmly through wax, carved jade, marble, resin, and coral
//! without ever bleeding across separate object silhouettes.
//!
//! Lazily allocated only when a scene enables SSSSS (`optics.sssss > 0`).

use super::gbuffer::{HDR_FORMAT, target_texture};
use super::{PostBindings, PostKit};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SssssParams {
    /// Diffusion strength (`0.0` off .. `1.0`).
    pub(crate) strength: f32,
    /// Screen-space scatter radius in world-scaled pixels (`0.5..=24.0`).
    pub(crate) radius: f32,
    /// Chromatic RGB diffusion profile (e.g. wax `[1.0, 0.42, 0.2]`, jade `[0.35, 1.0, 0.48]`).
    pub(crate) falloff: [f32; 3],
}

impl Default for SssssParams {
    fn default() -> Self {
        Self {
            strength: 0.0,
            radius: 8.0,
            falloff: [1.0, 0.42, 0.22],
        }
    }
}

impl SssssParams {
    pub(crate) fn parse(o: &serde_json::Value) -> Self {
        let d = Self::default();
        let num = |v: &serde_json::Value, k: &str, lo: f32, hi: f32, fb: f32| {
            v.get(k)
                .and_then(serde_json::Value::as_f64)
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .unwrap_or(fb)
                .clamp(lo, hi)
        };
        if let Some(obj) = o.get("sssss").filter(|v| v.is_object()) {
            let falloff = match obj.get("falloff").or_else(|| obj.get("color")).and_then(serde_json::Value::as_array) {
                Some(a) if a.len() >= 3 => std::array::from_fn(|i| a[i].as_f64().map(|x| (x as f32).clamp(0.05, 1.5)).unwrap_or(d.falloff[i])),
                _ => d.falloff,
            };
            return Self {
                strength: num(obj, "strength", 0.0, 1.0, 0.65),
                radius: num(obj, "radius", 0.5, 24.0, d.radius),
                falloff,
            };
        }
        Self {
            strength: num(o, "sssss", 0.0, 1.0, 0.0),
            radius: num(o, "sssssRadius", 0.5, 24.0, d.radius),
            falloff: d.falloff,
        }
    }

    pub(crate) fn active(&self) -> bool {
        self.strength > 0.001
    }
}

const SSSSS_SHADER: &str = r#"
// Screen-Space Separable Subsurface Scattering (Jimenez/Burley 11-tap bilateral kernel).
// tex_a: HDR input, tex_b: norm_rough, depth_tex: scene depth.
// params[0]: dir.xy, radius_px, strength
// params[1]: falloff.rgb, _
const SSSSS_OFFSETS: array<f32, 6> = array<f32, 6>(0.0, 0.12, 0.28, 0.48, 0.72, 1.0);
const SSSSS_WEIGHTS: array<f32, 6> = array<f32, 6>(0.24, 0.19, 0.15, 0.11, 0.075, 0.045);

@fragment
fn fs_sssss(in: FullOut) -> @location(0) vec4f {
    let p = vec2i(in.pos.xy);
    let size = vec2i(textureDimensions(tex_a));
    let center = textureLoad(tex_a, clamp(p, vec2i(0), size - 1), 0);
    let strength = clamp(params[0].w, 0.0, 1.0);
    if (strength <= 0.001) { return center; }

    let z_raw = textureLoad(depth_tex, clamp(p, vec2i(0), size - 1), 0);
    if (z_raw >= 0.9999) { return center; }

    let z_c = linear_depth(z_raw);
    let nr_c = textureLoad(tex_b, clamp(p, vec2i(0), size - 1), 0);
    let n_c = normalize(nr_c.xyz + vec3f(0.0, 0.0, 1e-5));
    // Perspective-correct pixel radius shrinking with distance from camera.
    let radius_px = clamp(params[0].z / max(z_c * 0.45, 0.35), 1.0, 24.0);
    let step_uv = (params[0].xy * radius_px) / vec2f(size);
    let falloff = max(params[1].rgb, vec3f(0.05));

    var sum = center.rgb * SSSSS_WEIGHTS[0];
    var w_sum = vec3f(SSSSS_WEIGHTS[0]);

    for (var i = 1; i < 6; i++) {
        let frac = SSSSS_OFFSETS[i];
        let base_w = SSSSS_WEIGHTS[i];
        // Chromatic Burley profile: red penetrates deeper than green & blue.
        let profile = exp(-frac * frac * 3.2 / falloff) * base_w;

        for (var side = -1; side <= 1; side += 2) {
            let suv = clamp(in.uv + step_uv * (frac * f32(side)), vec2f(0.001), vec2f(0.999));
            let sp = clamp(vec2i(suv * vec2f(size)), vec2i(0), size - 1);
            let sz = linear_depth(textureLoad(depth_tex, sp, 0));
            let sn = normalize(textureLoad(tex_b, sp, 0).xyz + vec3f(0.0, 0.0, 1e-5));
            // Bilateral depth + normal gate prevents cross-silhouette bleeding.
            let dz = abs(sz - z_c) / max(z_c * 0.06, 0.04);
            let dn = max(dot(n_c, sn), 0.0);
            let edge = exp(-dz * dz) * pow(dn, 2.0);
            let w = profile * edge;
            let tap = textureSampleLevel(tex_a, lin, suv, 0.0).rgb;
            sum += tap * w;
            w_sum += w;
        }
    }

    let diffused = sum / max(w_sum, vec3f(1e-4));
    // Preserve high-frequency specular sheen on very smooth surfaces while scattering diffuse body.
    let rough_gate = smoothstep(0.08, 0.38, nr_c.w);
    return vec4f(mix(center.rgb, diffused, strength * (0.35 + 0.65 * rough_gate)), center.a);
}
"#;

pub(crate) struct SssssPass {
    pipeline: wgpu::RenderPipeline,
    temp: (wgpu::Texture, wgpu::TextureView),
    out: (wgpu::Texture, wgpu::TextureView),
}

impl SssssPass {
    pub(crate) fn new(device: &wgpu::Device, kit: &PostKit, width: u32, height: u32) -> Self {
        let module = kit.module(device, "Forge SSSSS", SSSSS_SHADER);
        let pipeline = kit.pipeline(device, &module, "fs_sssss", HDR_FORMAT);
        Self {
            pipeline,
            temp: target_texture(device, "Forge SSSSS Horiz", width.max(1), height.max(1), HDR_FORMAT),
            out: target_texture(device, "Forge SSSSS Out", width.max(1), height.max(1), HDR_FORMAT),
        }
    }

    pub(crate) fn ensure_size(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        let s = self.temp.0.size();
        if s.width == width.max(1) && s.height == height.max(1) {
            return;
        }
        self.temp = target_texture(device, "Forge SSSSS Horiz", width.max(1), height.max(1), HDR_FORMAT);
        self.out = target_texture(device, "Forge SSSSS Out", width.max(1), height.max(1), HDR_FORMAT);
    }

    /// Run 2-pass separable SSS (`hdr_in` -> horizontal -> vertical -> copy back into `hdr_target`).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode(
        &mut self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        kit: &PostKit,
        frame: &wgpu::Buffer,
        hdr_tex: &wgpu::Texture,
        hdr_view: &wgpu::TextureView,
        norm_rough: &wgpu::TextureView,
        depth: &wgpu::TextureView,
        params: SssssParams,
    ) {
        if !params.active() {
            return;
        }
        let size = hdr_tex.size();
        self.ensure_size(device, size.width, size.height);
        let p_h = [[1.0, 0.0, params.radius, params.strength], [params.falloff[0], params.falloff[1], params.falloff[2], 0.0]];
        let p_v = [[0.0, 1.0, params.radius, params.strength], [params.falloff[0], params.falloff[1], params.falloff[2], 0.0]];

        kit.run(device, encoder, &self.pipeline, frame, PostBindings {
            a: Some(hdr_view),
            b: Some(norm_rough),
            c: None,
            depth,
            volume: None,
            params: p_h,
            timing: Some("forge-sssss-h"),
            d: None,
            e: None,
            f: None,
        }, &self.temp.1);

        kit.run(device, encoder, &self.pipeline, frame, PostBindings {
            a: Some(&self.temp.1),
            b: Some(norm_rough),
            c: None,
            depth,
            volume: None,
            params: p_v,
            timing: Some("forge-sssss-v"),
            d: None,
            e: None,
            f: None,
        }, &self.out.1);

        encoder.copy_texture_to_texture(self.out.0.as_image_copy(), hdr_tex.as_image_copy(), size);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sssss_shader_validates_with_naga() {
        let code = format!("{}{}{SSSSS_SHADER}", super::super::FRAME_PRELUDE, super::super::POST_PRELUDE);
        let module = naga::front::wgsl::parse_str(&code).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }

    #[test]
    fn sssss_params_parse_object_and_scalar() {
        let a = SssssParams::parse(&serde_json::json!({ "sssss": 0.5 }));
        assert!(a.active() && (a.strength - 0.5).abs() < 1e-4);
        let b = SssssParams::parse(&serde_json::json!({ "sssss": { "strength": 0.8, "radius": 12.0, "falloff": [0.3, 1.0, 0.5] } }));
        assert!((b.radius - 12.0).abs() < 1e-4 && (b.falloff[1] - 1.0).abs() < 1e-4);
    }
}
