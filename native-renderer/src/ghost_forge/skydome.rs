//! Animated 360° Procedural 3D Skydomes (`skydome.rs`).
//!
//! Renders a hardware early-Z fullscreen pass at depth `1.0` (`LessEqual`,
//! `depth_write: false`) inside the G-buffer opaque pass (both `GhostForge` and
//! `matter.rs`), so every 3D mesh, hair strand, particle, and SDF sits naturally
//! in front of the dome while glass lenses physically refract it, fog/haze
//! blends into the horizon, and 3D Art Mediums stylize it seamlessly.
//!
//! All 8 modes snap their angular velocity to integer harmonics when
//! `frame.fog_range.w` (`loop_period`) > 0, guaranteeing exact Perfect Loops.

use super::gbuffer::{DEPTH_FORMAT, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT};
use super::{FRAME_PRELUDE, uniform_layout_entry};
use bytemuck::{Pod, Zeroable};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SkydomeParams {
    /// 0 = off, 1 = aurora, 2 = nebula, 3 = sunset-clouds, 4 = stained-glass,
    /// 5 = underwater-caustics, 6 = cyber-rain, 7 = holodeck, 8 = sumi-sky
    pub(crate) mode: u32,
    pub(crate) intensity: f32,
    pub(crate) speed: f32,
    pub(crate) rotation: f32,
    pub(crate) scale: f32,
    pub(crate) color_a: [f32; 3],
    pub(crate) color_b: [f32; 3],
    pub(crate) color_c: [f32; 3],
}

impl Default for SkydomeParams {
    fn default() -> Self {
        Self {
            mode: 0,
            intensity: 1.0,
            speed: 0.45,
            rotation: 0.0,
            scale: 1.0,
            color_a: [0.04, 0.28, 0.48],
            color_b: [0.18, 0.85, 0.68],
            color_c: [0.58, 0.22, 0.92],
        }
    }
}

impl SkydomeParams {
    pub(crate) fn active(&self) -> bool {
        self.mode > 0 && self.intensity > 0.001
    }

    pub(crate) fn parse(v: &serde_json::Value) -> Option<Self> {
        let obj = v
            .get("skydome")
            .or_else(|| v.get("environment").and_then(|e| e.get("skydome")))
            .filter(|x| x.is_object())?;
        let mode_str = obj.get("mode").and_then(serde_json::Value::as_str).unwrap_or("none");
        let mode = match mode_str {
            "aurora" => 1,
            "nebula" => 2,
            "sunset-clouds" | "sunset" | "clouds" => 3,
            "stained-glass" | "cathedral" => 4,
            "underwater-caustics" | "underwater" | "caustics" => 5,
            "cyber-rain" | "cyber" => 6,
            "holodeck" | "laser-grid" => 7,
            "sumi-sky" | "sumi" | "ink-sky" => 8,
            _ => 0,
        };
        if mode == 0 {
            return None;
        }
        let d = Self::default();
        let num = |k: &str, lo: f32, hi: f32, fb: f32| {
            obj.get(k)
                .and_then(serde_json::Value::as_f64)
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .unwrap_or(fb)
                .clamp(lo, hi)
        };
        let v3 = |k: &str, fb: [f32; 3]| match obj.get(k).and_then(serde_json::Value::as_array) {
            Some(a) if a.len() >= 3 => {
                std::array::from_fn(|i| a[i].as_f64().map(|x| (x as f32).clamp(0.0, 4.0)).unwrap_or(fb[i]))
            }
            _ => fb,
        };
        Some(Self {
            mode,
            intensity: num("intensity", 0.0, 3.0, d.intensity),
            speed: num("speed", -3.0, 3.0, d.speed),
            rotation: num("rotation", -360.0, 360.0, 0.0).to_radians(),
            scale: num("scale", 0.25, 4.0, d.scale),
            color_a: v3("colorA", d.color_a),
            color_b: v3("colorB", d.color_b),
            color_c: v3("colorC", d.color_c),
        })
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct DomeUniforms {
    p0: [f32; 4], // mode, intensity, speed, rotation
    p1: [f32; 4], // scale, 0, 0, 0
    col_a: [f32; 4],
    col_b: [f32; 4],
    col_c: [f32; 4],
}

const SKYDOME_WGSL: &str = r#"
struct DomeUniforms {
    p0: vec4f,    // mode, intensity, speed, rotation
    p1: vec4f,    // scale
    col_a: vec4f,
    col_b: vec4f,
    col_c: vec4f,
};

@group(1) @binding(0) var<uniform> dome: DomeUniforms;

struct DomeOut {
    @builtin(position) pos: vec4f,
    @location(0) ndc: vec2f,
};

struct GOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

@vertex
fn vs_dome(@builtin(vertex_index) vid: u32) -> DomeOut {
    let uv = vec2f(f32((vid << 1u) & 2u), f32(vid & 2u));
    let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    return DomeOut(vec4f(ndc, 1.0, 1.0), ndc);
}

fn d_hash3(p: vec3f) -> f32 {
    var q = fract(p * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

fn d_noise3(p: vec3f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let n000 = d_hash3(i + vec3f(0.0, 0.0, 0.0));
    let n100 = d_hash3(i + vec3f(1.0, 0.0, 0.0));
    let n010 = d_hash3(i + vec3f(0.0, 1.0, 0.0));
    let n110 = d_hash3(i + vec3f(1.0, 1.0, 0.0));
    let n001 = d_hash3(i + vec3f(0.0, 0.0, 1.0));
    let n101 = d_hash3(i + vec3f(1.0, 0.0, 1.0));
    let n011 = d_hash3(i + vec3f(0.0, 1.0, 1.0));
    let n111 = d_hash3(i + vec3f(1.0, 1.0, 1.0));
    let nx00 = mix(n000, n100, u.x);
    let nx10 = mix(n010, n110, u.x);
    let nx01 = mix(n001, n101, u.x);
    let nx11 = mix(n011, n111, u.x);
    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

fn d_fbm3(p_in: vec3f) -> f32 {
    var p = p_in;
    var sum = 0.0;
    var amp = 0.52;
    for (var i = 0; i < 4; i++) {
        sum += d_noise3(p) * amp;
        p = p * 2.07 + vec3f(13.1, -7.4, 5.9);
        amp *= 0.48;
    }
    return sum;
}

fn d_loop_phase(speed: f32) -> f32 {
    let t = frame.cam_params.w;
    let period = frame.fog_range.w;
    if (period > 0.001) {
        if (abs(speed) < 1e-4) { return 0.0; }
        let cyc = max(round(abs(speed) * period / 6.2831853), 1.0) * sign(speed);
        return (t / period) * cyc * 6.2831853;
    }
    return t * speed;
}

fn d_rot_y(v: vec3f, a: f32) -> vec3f {
    let c = cos(a);
    let s = sin(a);
    return vec3f(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

fn d_stars(rd: vec3f, ph: f32, density: f32) -> f32 {
    let cell = floor(rd * density);
    let h = d_hash3(cell);
    if (h < 0.985) { return 0.0; }
    let f = fract(rd * density) - 0.5;
    let dist = length(f);
    let tw = 0.55 + 0.45 * sin(ph * 3.0 + h * 180.0);
    return smoothstep(0.22, 0.02, dist) * tw * ((h - 0.985) / 0.015);
}

@fragment
fn fs_dome(in: DomeOut) -> GOut {
    let far_clip = frame.inv_view_proj * vec4f(in.ndc, 1.0, 1.0);
    let far_w = far_clip.xyz / max(abs(far_clip.w), 1e-5) * sign(far_clip.w);
    let rd_raw = normalize(far_w - frame.cam_pos.xyz);
    let rd = d_rot_y(rd_raw, dome.p0.w);

    let mode = u32(dome.p0.x + 0.5);
    let gain = dome.p0.y;
    let ph = d_loop_phase(dome.p0.z);
    let ph2 = d_loop_phase(dome.p0.z * 2.0);
    let sc = max(dome.p1.x, 0.25);
    let ca = dome.col_a.rgb;
    let cb = dome.col_b.rgb;
    let cc = dome.col_c.rgb;

    var col = vec3f(0.0);
    let y = rd.y;
    let az = atan2(rd.z, rd.x);

    if (mode == 1u) {
        // 1. Aurora Borealis Dome + Deep Arctic Starfield
        let night = mix(ca * 0.14, vec3f(0.006, 0.01, 0.025), smoothstep(-0.2, 0.6, y));
        let stars = d_stars(rd, ph, 120.0) * smoothstep(-0.05, 0.25, y);
        var ribbon = vec3f(0.0);
        let up = max(y, 0.06);
        for (var k = 0; k < 4; k++) {
            let fk = f32(k);
            let proj = rd.xz / (up + 0.18 + fk * 0.05) * (1.25 * sc);
            let sway = sin(proj.x * 1.4 + ph + fk * 1.6) * 0.65 + cos(proj.y * 1.1 - ph * 0.5 + fk) * 0.45;
            let band = exp(-abs(proj.y * 0.8 + sway) * 3.4);
            let shimmer = 0.55 + 0.45 * sin(proj.x * 9.0 + ph2 + fk * 2.1);
            let curtain = band * shimmer * smoothstep(0.0, 0.22, y) * smoothstep(0.92, 0.28, y);
            let c_k = mix(cb, cc, clamp(fk / 3.0 + 0.35 * sin(ph + proj.x), 0.0, 1.0));
            ribbon += c_k * curtain * (0.48 - fk * 0.06);
        }
        col = night + vec3f(0.85, 0.92, 1.0) * stars * 1.6 + ribbon * 1.85;
    } else if (mode == 2u) {
        // 2. Deep Space Volumetric Nebula & Starfield
        let p = d_rot_y(rd, ph * 0.25) * (2.4 * sc);
        let n1 = d_fbm3(p + vec3f(cos(ph) * 0.35, sin(ph) * 0.25, 0.0));
        let n2 = d_fbm3(p * 1.85 + vec3f(n1 * 1.7, -n1 * 1.3, sin(ph) * 0.35));
        let milky = exp(-abs(rd.y * 1.4 + rd.x * 0.45) * 3.2);
        let neb = mix(ca * 0.25, cb, smoothstep(0.34, 0.72, n1)) + cc * pow(smoothstep(0.42, 0.84, n2), 2.0) * 1.35;
        let st1 = d_stars(d_rot_y(rd, ph * 0.08), ph, 145.0);
        let st2 = d_stars(d_rot_y(rd, -ph * 0.05), ph2, 75.0);
        col = neb * (0.35 + 0.85 * milky) + vec3f(0.95, 0.96, 1.0) * (st1 * 1.8 + st2 * 0.9);
    } else if (mode == 3u) {
        // 3. Drifting Sunset & Eclipse Cloudscape
        let sun_dir = normalize(vec3f(cos(ph * 0.25) * 0.55, 0.22 + 0.08 * sin(ph * 0.5), -0.82));
        let sun_dot = max(dot(rd, sun_dir), 0.0);
        let zenith = mix(ca * 0.45, cc * 0.25, smoothstep(0.0, 0.85, max(y, 0.0)));
        let horizon = mix(cb * 1.25, zenith, smoothstep(-0.08, 0.42, y));
        let glow = cb * pow(sun_dot, 8.0) * 0.95 + vec3f(1.0, 0.95, 0.82) * pow(sun_dot, 180.0) * 3.5;
        let cloud_uv = rd.xz / (abs(y) + 0.22) * (0.9 * sc);
        let drift = vec3f(cloud_uv.x + cos(ph) * 0.45, cloud_uv.y + sin(ph) * 0.45, ph * 0.0 + 1.5);
        let cl = smoothstep(0.42, 0.78, d_fbm3(drift * 1.35)) * smoothstep(-0.02, 0.28, y);
        let cloud_col = mix(ca * 0.35, cb * 1.35 + vec3f(0.6, 0.35, 0.2) * pow(sun_dot, 3.0), 0.35 + 0.65 * pow(sun_dot, 2.0));
        col = mix(horizon + glow, cloud_col, cl * 0.78);
        if (y < 0.0) {
            col *= mix(0.22, 0.85, exp(y * 7.0));
        }
    } else if (mode == 4u) {
        // 4. Cathedral Stained-Glass Vault
        let lat = acos(clamp(y, -1.0, 1.0));
        let sectors = floor(12.0 * sc);
        let a_fold = abs(fract((az + ph * 0.25) / 6.2831853 * sectors) - 0.5) * 2.0;
        let r_fold = abs(fract(lat * 2.8 * sc - sin(ph) * 0.15) - 0.5) * 2.0;
        let lead = smoothstep(0.04, 0.09, min(a_fold, r_fold)) * smoothstep(0.03, 0.08, abs(a_fold - r_fold));
        let pane_h = d_hash3(vec3f(floor((az + ph * 0.25) / 6.2831853 * sectors), floor(lat * 2.8 * sc), 3.0));
        let pane_col = mix(mix(ca, cb, pane_h), cc, 0.5 + 0.5 * sin(ph + pane_h * 6.2831853));
        let rose = exp(-lat * 1.4) * (0.75 + 0.45 * sin(az * sectors + ph2));
        col = pane_col * lead * (0.45 + 1.25 * rose);
    } else if (mode == 5u) {
        // 5. Underwater Caustics Canopy & Snell's Window (ideal for Sea Anemone & Deep-Sea Creatures)
        let depth_grad = mix(ca * 0.16, ca * 0.95, smoothstep(-0.65, 0.55, y));
        let snell = smoothstep(0.28, 0.92, y);
        let surf_p = rd.xz / max(y + 0.38, 0.14) * (1.35 * sc);
        let c1 = d_fbm3(vec3f(surf_p * 1.6, cos(ph) * 0.65) + vec3f(sin(ph) * 0.5, cos(ph) * 0.5, 0.0));
        let c2 = d_fbm3(vec3f(surf_p * 2.5 + vec2f(c1 * 1.8), sin(ph) * 0.65));
        let caustic = pow(clamp(1.0 - abs(c2 * 2.0 - 1.0), 0.0, 1.0), 4.2);
        let rays = pow(0.5 + 0.5 * sin(az * 7.0 + sin(ph + az * 2.0) * 1.5), 3.0) * smoothstep(-0.15, 0.78, y) * smoothstep(0.98, 0.35, y);
        let bio_motes = d_stars(d_rot_y(rd, ph * 0.12), ph2, 62.0) * 0.85;
        col = depth_grad
            + cb * caustic * (0.35 + 1.45 * snell)
            + mix(cb, cc, 0.4) * rays * 0.42
            + mix(cb, cc, 0.65) * bio_motes;
    } else if (mode == 6u) {
        // 6. Neon Cyber-Rain Horizon
        let h_glow = exp(-abs(y + 0.04) * 7.5);
        let sky_b = mix(vec3f(0.012, 0.014, 0.032), ca * 0.38, smoothstep(-0.3, 0.5, y));
        let col_x = floor(az * 26.0 * sc);
        let streak_seed = d_hash3(vec3f(col_x, 1.0, 7.0));
        let rain_y = fract(y * 4.5 * sc + ph * (0.8 + streak_seed * 0.6) / 6.2831853 + streak_seed);
        let rain = smoothstep(0.86, 1.0, rain_y) * step(0.65, streak_seed) * smoothstep(-0.35, 0.4, y);
        let scan = 0.5 + 0.5 * sin(y * 90.0 * sc - ph2);
        col = sky_b + mix(cb, cc, 0.5 + 0.5 * sin(az * 2.0 + ph)) * (h_glow * 1.25 + rain * 0.95) * (0.8 + 0.2 * scan);
    } else if (mode == 7u) {
        // 7. Laser Grid / Holodeck Dome
        let lat = acos(clamp(y, -1.0, 1.0));
        let gx = abs(fract((az + ph * 0.25) / 6.2831853 * 24.0 * sc) - 0.5);
        let gy = abs(fract(lat / 3.14159265 * 16.0 * sc) - 0.5);
        let line = max(smoothstep(0.045, 0.008, gx), smoothstep(0.045, 0.008, gy));
        let pulse = pow(0.5 + 0.5 * sin(lat * 8.0 - ph2), 6.0);
        let bg = mix(ca * 0.08, vec3f(0.008, 0.01, 0.022), smoothstep(-0.3, 0.6, y));
        col = bg + mix(cb, cc, pulse) * line * (0.55 + 1.85 * pulse);
    } else {
        // 8. Sumi-e Ink Wash Sky & Glowing Moon Disc
        let moon_dir = normalize(vec3f(0.18, 0.34, -0.92));
        let moon_d = dot(rd, moon_dir);
        let moon = smoothstep(0.986, 0.991, moon_d);
        let halo = pow(max(moon_d, 0.0), 14.0) * 0.45;
        let wash = d_fbm3(rd * (3.2 * sc) + vec3f(cos(ph) * 0.3, sin(ph) * 0.2, 0.0));
        let ink = mix(ca * 0.95, cb * 0.14, smoothstep(0.32, 0.72, wash));
        col = mix(ink, cc * 1.45, clamp(moon + halo, 0.0, 1.0));
    }

    let safe = select(vec3f(0.0), max(col * gain, vec3f(0.0)), all(col == col));
    let prev_clip = frame.prev_view_proj * vec4f(far_w, 1.0);
    let prev_ndc = prev_clip.xy / max(abs(prev_clip.w), 1e-4);
    let vel = (in.ndc - prev_ndc) * vec2f(0.5, -0.5);
    return GOut(vec4f(safe, 1.0), vec4f(-rd_raw, 1.0), vel);
}
"#;

pub(crate) struct SkydomePass {
    pipeline: wgpu::RenderPipeline,
    uniforms: wgpu::Buffer,
    group: wgpu::BindGroup,
}

impl SkydomePass {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Skydome Layout"),
            entries: &[uniform_layout_entry(0, wgpu::ShaderStages::FRAGMENT)],
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Skydome Uniforms"),
            size: std::mem::size_of::<DomeUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Skydome Group"),
            layout: &layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: uniforms.as_entire_binding(),
            }],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Skydome Shader"),
            source: wgpu::ShaderSource::Wgsl(format!("{FRAME_PRELUDE}{SKYDOME_WGSL}").into()),
        });
        let pl_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Skydome Pipeline Layout"),
            bind_group_layouts: &[Some(lit_layout), Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Skydome Pipeline"),
            layout: Some(&pl_layout),
            vertex: wgpu::VertexState {
                module: &module,
                entry_point: Some("vs_dome"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: Default::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(false),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs_dome"),
                compilation_options: Default::default(),
                targets: &[
                    Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
                    Some(wgpu::ColorTargetState { format: NORMAL_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
                    Some(wgpu::ColorTargetState { format: VELOCITY_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
                ],
            }),
            multiview_mask: None,
            cache: None,
        });
        Self { pipeline, uniforms, group }
    }

    pub(crate) fn update(&self, queue: &wgpu::Queue, p: SkydomeParams) {
        let u = DomeUniforms {
            p0: [p.mode as f32, p.intensity, p.speed, p.rotation],
            p1: [p.scale, 0.0, 0.0, 0.0],
            col_a: [p.color_a[0], p.color_a[1], p.color_a[2], 0.0],
            col_b: [p.color_b[0], p.color_b[1], p.color_b[2], 0.0],
            col_c: [p.color_c[0], p.color_c[1], p.color_c[2], 0.0],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&u));
    }

    pub(crate) fn draw<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>, lit_group: &'a wgpu::BindGroup) {
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &self.group, &[]);
        pass.draw(0..3, 0..1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skydome_parses_all_8_modes() {
        for (name, expected) in [
            ("aurora", 1),
            ("nebula", 2),
            ("sunset-clouds", 3),
            ("stained-glass", 4),
            ("underwater-caustics", 5),
            ("cyber-rain", 6),
            ("holodeck", 7),
            ("sumi-sky", 8),
        ] {
            let p = SkydomeParams::parse(&serde_json::json!({ "skydome": { "mode": name, "intensity": 1.25 } })).unwrap();
            assert_eq!(p.mode, expected);
            assert!(p.active());
        }
        assert!(SkydomeParams::parse(&serde_json::json!({ "skydome": { "mode": "none" } })).is_none());
    }
}
