//! GPU Instanced Shell Fur, Moss & Organic Silhouette Extrusion (`shell_fur.rs`).
//!
//! Renders 8–32 extruded shell instances (`draw_indexed` with
//! `instance_count = shells`) along mesh normals with gravity droop, curl, and
//! audio-reactive wind sway. Each shell clips smoothly by procedural strand
//! density & height taper and shades with Marschner/Kajiya-Kay + root-to-tip
//! ambient occlusion darkening — breaking 3D silhouettes cleanly with zero CPU
//! geometry expansion.

use super::gbuffer::{DEPTH_FORMAT, GpuMesh, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT, VERTEX_BYTES};
use super::{FRAME_PRELUDE, LIGHT_FNS, uniform_layout_entry};
use bytemuck::{Pod, Zeroable};

pub(crate) const MAX_FUR_SHELLS: u32 = 32;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct ShellFurSpec {
    /// Number of extruded shells (`8` Low/iPad, `16` High, `32` Ultra).
    pub(crate) shells: u32,
    pub(crate) groom: Option<super::strand_fur::Groom>,
    /// Strand length in metres (`0.005..=0.45`).
    pub(crate) length: f32,
    /// Strand spatial density (cells per metre / UV unit).
    pub(crate) density: f32,
    /// Strand thickness at root (`0.15..=1.0`).
    pub(crate) thickness: f32,
    /// Root-to-tip taper sharpness (`0.2..=3.0`).
    pub(crate) taper: f32,
    /// Downward gravity comb / droop (`0.0..=1.0`).
    pub(crate) gravity: f32,
    /// Curliness amplitude (`0.0..=1.0`).
    pub(crate) curl: f32,
    /// Audio/time wind sway amplitude (`0.0..=1.0`).
    pub(crate) wind: f32,
    /// Root linear RGB color.
    pub(crate) root_color: [f32; 3],
    /// Tip linear RGB color.
    pub(crate) tip_color: [f32; 3],
    /// Strand longitudinal roughness (`0.08..=0.8`).
    pub(crate) roughness: f32,
    /// Root ambient occlusion darkening (`0.0..=1.0`).
    pub(crate) root_ao: f32,
}

impl Default for ShellFurSpec {
    fn default() -> Self {
        Self {
            shells: 16,
            groom: None,
            length: 0.08,
            density: 120.0,
            thickness: 0.65,
            taper: 1.35,
            gravity: 0.35,
            curl: 0.25,
            wind: 0.25,
            root_color: [0.06, 0.04, 0.03],
            tip_color: [0.42, 0.32, 0.24],
            roughness: 0.35,
            root_ao: 0.78,
        }
    }
}

impl ShellFurSpec {
    pub(crate) fn parse(v: &serde_json::Value, tier: Option<&str>) -> Option<Self> {
        let obj = v.get("fur").or_else(|| v.get("shellFur")).filter(|x| x.is_object())?;
        if obj.get("enabled").and_then(serde_json::Value::as_bool) == Some(false) {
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
            Some(a) if a.len() >= 3 => std::array::from_fn(|i| a[i].as_f64().map(|x| (x as f32).clamp(0.0, 4.0)).unwrap_or(fb[i])),
            _ => fb,
        };
        let tier_cap = match tier {
            Some("low") => 8,
            Some("balanced") => 16,
            Some("ultra") => MAX_FUR_SHELLS,
            _ => 24,
        };
        let shells = (num("shells", 4.0, MAX_FUR_SHELLS as f32, d.shells as f32).round() as u32).min(tier_cap);
        let groom = (obj.get("mode").and_then(|v| v.as_str()) == Some("strands")).then(|| super::strand_fur::Groom {
            plume: obj.get("plume").and_then(|v| v.as_bool()).unwrap_or(false),
            children: ((num("density", 12., 600., d.density) / 14.).round() as u32).clamp(1, tier_cap / 2),
            clump: num("clump", 0., 1., 0.6),
            stiffness: num("stiffness", 0., 1., 0.45),
            frequency: num("windFreq", 0., 8., 2.),
            shift: num("shift", -0.3, 0.3, 0.05),
            glow_wave: num("glowWave", 0., 4., 0.),
            glow_speed: num("glowSpeed", -6., 6., 1.8),
            glow_freq: num("glowFreq", 0.5, 10., 2.4),
            glow_color: v3("glowColor", [0.18, 0.92, 1.0]),
        });
        Some(Self {
            groom,
            shells,
            length: num("length", 0.005, if groom.is_some() { 1.2 } else { 0.45 }, d.length),
            density: num("density", 12.0, 600.0, d.density),
            thickness: num("thickness", 0.15, 1.0, d.thickness),
            taper: num("taper", 0.2, 3.0, d.taper),
            gravity: num("gravity", 0.0, 1.0, d.gravity),
            curl: num("curl", 0.0, 1.0, d.curl),
            wind: num("wind", 0.0, 1.0, d.wind),
            root_color: v3("rootColor", d.root_color),
            tip_color: v3("tipColor", d.tip_color),
            roughness: num("roughness", 0.08, 0.85, d.roughness),
            root_ao: num("rootAo", 0.0, 1.0, d.root_ao),
        })
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct FurUniforms {
    model: [[f32; 4]; 4],
    prev_model: [[f32; 4]; 4],
    /// shells, length, density, thickness
    p0: [f32; 4],
    /// taper, gravity, curl, wind
    p1: [f32; 4],
    /// root_color.rgb, roughness
    root: [f32; 4],
    /// tip_color.rgb, root_ao
    tip: [f32; 4],
}

const FUR_SHADER: &str = r#"
struct Fur {
    model: mat4x4f,
    prev_model: mat4x4f,
    p0: vec4f,   // shells, length, density, thickness
    p1: vec4f,   // taper, gravity, curl, wind
    root: vec4f, // root_color.rgb, roughness
    tip: vec4f,  // tip_color.rgb, root_ao
};

@group(1) @binding(0) var<uniform> fur: Fur;

struct VsOut {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) cur: vec4f,
    @location(3) prev: vec4f,
    @location(4) local_pos: vec3f,
    @location(5) @interpolate(flat) h: f32,
};

fn wind_offset(world: vec3f, h: f32) -> vec3f {
    let t = frame.cam_params.w;
    let period = frame.fog_range.w;
    var ph = t * 2.2;
    if (period > 0.0) {
        let cycles = max(round(2.2 * period / 6.2831853), 1.0);
        ph = 6.2831853 * fract(t / period) * cycles;
    }
    let bend = h * h;
    let gust = vec3f(
        sin(ph + world.x * 3.1 + world.z * 1.9),
        0.25 * cos(ph + world.y * 2.7),
        cos(ph + world.z * 2.9 - world.x * 1.7),
    );
    let grav = vec3f(0.0, -fur.p1.y, 0.0);
    return (grav + gust * fur.p1.w) * fur.p0.y * bend * 0.65;
}

@vertex
fn vs_fur(
    @builtin(instance_index) shell_idx: u32,
    @location(0) position: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: u32,
    @location(3) _color: vec4f,
) -> VsOut {
    let shells = max(fur.p0.x, 1.0);
    let h = (f32(shell_idx) + 0.5) / shells;
    let base_world = (fur.model * vec4f(position, 1.0)).xyz;
    let n = normalize((fur.model * vec4f(normal, 0.0)).xyz);
    let offset = n * (h * fur.p0.y) + wind_offset(base_world, h);
    let world = base_world + offset;
    let prev_world = (fur.prev_model * vec4f(position, 1.0)).xyz + offset;

    var out: VsOut;
    out.clip = frame.view_proj * vec4f(world, 1.0);
    out.world = world;
    out.normal = n;
    out.cur = out.clip;
    out.prev = frame.prev_view_proj * vec4f(prev_world, 1.0);
    out.local_pos = position;
    out.h = h;
    let _unused_uv = uv;
    return out;
}

struct GOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

@fragment
fn fs_fur(in: VsOut) -> GOut {
    let h = in.h;
    let density = fur.p0.z;
    // Spiral curl displacement in object space along strand height.
    let curl_ang = h * 9.0 * fur.p1.z;
    let curl_shift = vec3f(cos(curl_ang), 0.35 * sin(curl_ang * 1.3), sin(curl_ang)) * (0.35 * fur.p1.z * h / max(density, 1.0));
    let p = (in.local_pos + curl_shift) * density;
    let cell = floor(p);
    let f = fract(p) - 0.5;
    let jitter = vec3f(hash3(cell), hash3(cell + 19.3), hash3(cell + 47.1)) - 0.5;
    let strand_len = 0.55 + 0.45 * hash3(cell + 91.7);
    let dist_center = length(f - jitter * 0.45);
    let radius = fur.p0.w * 0.48 * pow(max(1.0 - h / strand_len, 0.0), fur.p1.x);

    // Base shell (lowest height) remains solid skin; upper shells clip to tapered strands.
    if (h > 0.08 && (h > strand_len || dist_center > radius)) {
        discard;
    }

    let n = normalize(in.normal);
    let v = normalize(frame.cam_pos.xyz - in.world);
    // Strand tangent points out along normal bent slightly by gravity.
    let tangent = normalize(n + vec3f(0.0, -fur.p1.y * h * 0.6, 0.0));
    let albedo = mix(fur.root.rgb, fur.tip.rgb, smoothstep(0.0, 1.0, h));
    let ao = mix(1.0 - fur.tip.w, 1.0, pow(h, 0.65));
    let rough = clamp(fur.root.w, 0.08, 0.9);

    var lit = vec3f(0.0);
    let count = light_count();
    for (var i = 0u; i < count; i++) {
        let l_vec = lights[i].pos.xyz - in.world;
        let l_len2 = dot(l_vec, l_vec);
        if (l_len2 < 1e-10) { continue; }
        let l = l_vec * inverseSqrt(l_len2);
        let rad = spot_radiance(i, in.world, n, 4);
        if (dot(rad, vec3f(1.0)) <= 0.0) { continue; }
        let lobe = marschner_hair(tangent, v, l, albedo, rough, 0.07, vec3f(1.0, 0.95, 0.9));
        lit += rad * lobe * ao;
    }
    lit += albedo * env_diffuse(n) * ao;
    // Soft rim fuzz backlight along grazing silhouettes.
    let rim = pow(1.0 - clamp(abs(dot(n, v)), 0.0, 1.0), 3.0) * h;
    lit += fur.tip.rgb * env_specular(reflect(-v, n), max(rough, 0.45)) * rim * 0.45;

    var out: GOut;
    out.color = vec4f(lit, 1.0);
    out.norm_rough = vec4f(n, rough);
    let cur = in.cur.xy / in.cur.w;
    let prev = in.prev.xy / in.prev.w;
    out.velocity = (cur - prev) * vec2f(0.5, -0.5);
    return out;
}
"#;

const FUR_VERTEX_LAYOUT: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: VERTEX_BYTES,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &[
        wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 0, shader_location: 0 },
        wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 16, shader_location: 1 },
        wgpu::VertexAttribute { format: wgpu::VertexFormat::Uint32, offset: 12, shader_location: 2 },
        wgpu::VertexAttribute { format: wgpu::VertexFormat::Unorm8x4, offset: 28, shader_location: 3 },
    ],
};

/// Lazily created GPU Shell-Fur renderer.
pub(crate) struct ShellFurPass {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    uniforms: Vec<wgpu::Buffer>,
}

impl ShellFurPass {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Shell Fur"),
            entries: &[uniform_layout_entry(0, wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT)],
        });
        let source = format!("{FRAME_PRELUDE}{LIGHT_FNS}{}{FUR_SHADER}", super::hair::HAIR_WGSL);
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Shell Fur"),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Shell Fur"),
            bind_group_layouts: &[Some(lit_layout), Some(&layout)],
            immediate_size: 0,
        });
        let target = |format| Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Shell Fur"),
            layout: Some(&pl),
            vertex: wgpu::VertexState {
                module: &module,
                entry_point: Some("vs_fur"),
                compilation_options: Default::default(),
                buffers: &[Some(FUR_VERTEX_LAYOUT)],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs_fur"),
                compilation_options: Default::default(),
                targets: &[target(HDR_FORMAT), target(NORMAL_FORMAT), target(VELOCITY_FORMAT)],
            }),
            multiview_mask: None,
            cache: None,
        });
        Self { pipeline, layout, uniforms: Vec::new() }
    }

    /// Prepare uniform + bind group for draw slot `slot`.
    pub(crate) fn prepare(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        slot: usize,
        model: [[f32; 4]; 4],
        prev_model: [[f32; 4]; 4],
        spec: ShellFurSpec,
    ) -> wgpu::BindGroup {
        while self.uniforms.len() <= slot {
            self.uniforms.push(device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Forge Shell Fur Uniforms"),
                size: std::mem::size_of::<FurUniforms>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }));
        }
        let u = FurUniforms {
            model,
            prev_model,
            p0: [spec.shells.clamp(4, MAX_FUR_SHELLS) as f32, spec.length, spec.density, spec.thickness],
            p1: [spec.taper, spec.gravity, spec.curl, spec.wind],
            root: [spec.root_color[0], spec.root_color[1], spec.root_color[2], spec.roughness],
            tip: [spec.tip_color[0], spec.tip_color[1], spec.tip_color[2], spec.root_ao],
        };
        queue.write_buffer(&self.uniforms[slot], 0, bytemuck::bytes_of(&u));
        crate::gpu_object_cache::bind_group(device, Some("Forge Shell Fur"), &self.layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: self.uniforms[slot].as_entire_binding() },
        ])
    }

    pub(crate) fn draw<'a>(
        &'a self,
        pass: &mut wgpu::RenderPass<'a>,
        lit_group: &'a wgpu::BindGroup,
        mesh: &'a GpuMesh,
        fur_group: &'a wgpu::BindGroup,
        shells: u32,
    ) {
        if mesh.index_count == 0 || shells == 0 {
            return;
        }
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, fur_group, &[]);
        pass.set_vertex_buffer(0, mesh.vertices.slice(..));
        pass.set_index_buffer(mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
        pass.draw_indexed(0..mesh.index_count, 0, 0..shells.clamp(1, MAX_FUR_SHELLS));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_fur_shader_validates_with_naga() {
        let code = format!("{FRAME_PRELUDE}{LIGHT_FNS}{}{FUR_SHADER}", super::super::hair::HAIR_WGSL);
        let module = naga::front::wgsl::parse_str(&code).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }

    #[test]
    fn shell_fur_respects_quality_tier_caps() {
        let j = serde_json::json!({ "fur": { "shells": 32, "length": 0.12 } });
        assert_eq!(ShellFurSpec::parse(&j, Some("low")).unwrap().shells, 8);
        assert_eq!(ShellFurSpec::parse(&j, Some("balanced")).unwrap().shells, 16);
        assert_eq!(ShellFurSpec::parse(&j, Some("ultra")).unwrap().shells, 32);
    }
}
