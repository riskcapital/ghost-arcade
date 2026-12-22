//! 3D Painterly Brush Splatting (`painterly_splats.rs`).
//!
//! Spawns up to `MAX_BRUSH_SPLATS = 250_000` oriented 3D brushstroke cards
//! anchored directly onto any 3D mesh surface (inheriting world position,
//! surface normal, tangent flow, and Kubelka-Munk lit color). Each card samples
//! a procedural 16-variant bristle alpha + impasto ridge normal pattern,
//! physically breaking the 3D silhouette in locked 3D space with zero 2D
//! screen-space swimming!

use super::gbuffer::{DEPTH_FORMAT, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT};
use super::{FRAME_PRELUDE, LIGHT_FNS, uniform_layout_entry};
use bytemuck::{Pod, Zeroable};

pub(crate) const MAX_BRUSH_SPLATS: u32 = 250_000;

/// One 3D brushstroke card anchored on a surface (64 bytes, GPU storage element).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, Pod, Zeroable)]
pub(crate) struct BrushSplat {
    /// World position xyz, brush length (m).
    pub(crate) pos_len: [f32; 4],
    /// Surface normal xyz, brush width (m).
    pub(crate) norm_width: [f32; 4],
    /// Brush stroke tangent xyz, procedural bristle variant (0..15).
    pub(crate) tan_variant: [f32; 4],
    /// Base linear pigment color rgb, impasto thickness (0..1).
    pub(crate) color_impasto: [f32; 4],
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct PainterlySplatSpec {
    /// Target brushstroke card count (tier-capped: 20k Low .. 250k Ultra).
    pub(crate) count: u32,
    /// Brushstroke length in metres (`0.01..=0.5`).
    pub(crate) length: f32,
    /// Brushstroke aspect width ratio (`0.15..=1.0`).
    pub(crate) width_ratio: f32,
    /// Impasto ridge normal relief (`0..=1.5`).
    pub(crate) impasto: f32,
    /// Color variation jitter per stroke (`0..=0.5`).
    pub(crate) color_jitter: f32,
    /// Medium style: `0` Oil bristle, `1` Gouache flat, `2` Charcoal dry-brush.
    pub(crate) brush_kind: u32,
}

impl Default for PainterlySplatSpec {
    fn default() -> Self {
        Self {
            count: 48_000,
            length: 0.09,
            width_ratio: 0.38,
            impasto: 0.85,
            color_jitter: 0.14,
            brush_kind: 0,
        }
    }
}

impl PainterlySplatSpec {
    pub(crate) fn parse(v: &serde_json::Value, tier: Option<&str>) -> Option<Self> {
        let obj = v.get("painterlySplats").or_else(|| v.get("brushSplats")).filter(|x| x.is_object())?;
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
        let cap = match tier {
            Some("low") => 20_000,
            Some("balanced") => 64_000,
            Some("ultra") => MAX_BRUSH_SPLATS,
            _ => 128_000,
        };
        let brush_kind = match obj.get("brush").and_then(serde_json::Value::as_str).unwrap_or("oil") {
            "gouache" | "flat" => 1,
            "charcoal" | "dry" => 2,
            _ => 0,
        };
        Some(Self {
            count: (num("count", 500.0, MAX_BRUSH_SPLATS as f32, d.count as f32).round() as u32).min(cap),
            length: num("length", 0.01, 0.5, d.length),
            width_ratio: num("widthRatio", 0.15, 1.0, d.width_ratio),
            impasto: num("impasto", 0.0, 1.5, d.impasto),
            color_jitter: num("colorJitter", 0.0, 0.5, d.color_jitter),
            brush_kind,
        })
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct BrushUniforms {
    model: [[f32; 4]; 4],
    prev_model: [[f32; 4]; 4],
    /// count, brush_kind, impasto, jitter
    params: [f32; 4],
}

const BRUSH_SHADER: &str = r#"
struct BrushSplat {
    pos_len: vec4f,
    norm_width: vec4f,
    tan_variant: vec4f,
    color_impasto: vec4f,
};

struct BrushUniforms {
    model: mat4x4f,
    prev_model: mat4x4f,
    params: vec4f, // count, brush_kind, impasto, jitter
};

@group(1) @binding(0) var<uniform> bu: BrushUniforms;
@group(1) @binding(1) var<storage, read> splats: array<BrushSplat>;

struct VsOut {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) tangent: vec3f,
    @location(3) uv: vec2f,
    @location(4) cur: vec4f,
    @location(5) prev: vec4f,
    @location(6) @interpolate(flat) color_impasto: vec4f,
    @location(7) @interpolate(flat) variant: f32,
};

@vertex
fn vs_brush(@builtin(vertex_index) v: u32, @builtin(instance_index) idx: u32) -> VsOut {
    let s = splats[idx];
    let corners = array<vec2f, 6>(
        vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
        vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0),
    );
    let c = corners[v];
    let n = normalize((bu.model * vec4f(s.norm_width.xyz, 0.0)).xyz);
    var t = normalize((bu.model * vec4f(s.tan_variant.xyz, 0.0)).xyz);
    t = normalize(t - n * dot(t, n));
    let b = normalize(cross(n, t));

    let center = (bu.model * vec4f(s.pos_len.xyz, 1.0)).xyz;
    let prev_center = (bu.prev_model * vec4f(s.pos_len.xyz, 1.0)).xyz;
    let half_l = s.pos_len.w * 0.5;
    let half_w = s.norm_width.w * 0.5;
    // Slight normal lift lets brushstroke cards physically break 3D silhouettes cleanly.
    let offset = t * (c.x * half_l) + b * (c.y * half_w) + n * (0.002 + 0.006 * s.color_impasto.w);
    let world = center + offset;
    let prev_world = prev_center + offset;

    var out: VsOut;
    out.clip = frame.view_proj * vec4f(world, 1.0);
    out.world = world;
    out.normal = n;
    out.tangent = t;
    out.uv = c * 0.5 + 0.5;
    out.cur = out.clip;
    out.prev = frame.prev_view_proj * vec4f(prev_world, 1.0);
    out.color_impasto = s.color_impasto;
    out.variant = s.tan_variant.w;
    return out;
}

struct GOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

@fragment
fn fs_brush(in: VsOut) -> GOut {
    // 16-variant procedural bristle alpha + impasto ridge profile.
    let u = in.uv.x;
    let v_coord = in.uv.y;
    let seed = in.variant * 13.37;
    let kind = u32(bu.params.y + 0.5);

    // Tapered stroke envelope (rounded head, frayed bristle tail).
    let edge_y = abs(v_coord * 2.0 - 1.0);
    let bristles = 0.5 + 0.5 * sin(v_coord * (24.0 + in.variant * 2.0) + seed + sin(u * 6.0 + seed) * 1.4);
    let fray = 1.0 - smoothstep(0.65, 1.0, u + (1.0 - bristles) * 0.25);
    let head = smoothstep(0.0, 0.14, u);
    let width_env = 1.0 - smoothstep(0.72 - 0.18 * (1.0 - bristles), 1.0, edge_y);
    var alpha = head * fray * width_env;
    if (kind == 2u) {
        // Charcoal dry-brush: porous paper-tooth breaks.
        let tooth = value_noise(vec3f(in.uv * vec2f(18.0, 42.0), seed));
        alpha *= smoothstep(0.32, 0.72, tooth);
    }
    if (alpha < 0.28) { discard; }

    // Impasto bristle ridge normal perturbation for raking light highlights.
    let imp = in.color_impasto.w * bu.params.z;
    let ridge_slope = cos(v_coord * (24.0 + in.variant * 2.0) + seed) * imp * 0.35;
    let b = normalize(cross(in.normal, in.tangent));
    let n = normalize(in.normal + b * ridge_slope);
    let view = normalize(frame.cam_pos.xyz - in.world);
    let albedo = in.color_impasto.rgb;
    let rough = select(select(0.38, 0.72, kind == 1u), 0.92, kind == 2u);

    var lit = vec3f(0.0);
    let count = light_count();
    for (var i = 0u; i < count; i++) {
        let l = normalize(lights[i].pos.xyz - in.world);
        let rad = spot_radiance(i, in.world, n, 4);
        let n_l = max(dot(n, l), 0.0);
        let h = normalize(l + view);
        let spec = pow(max(dot(n, h), 0.0), mix(48.0, 8.0, rough)) * 0.16 * imp;
        lit += rad * (albedo * (0.25 + 0.75 * n_l) / PI + vec3f(spec) * n_l);
    }
    lit += albedo * env_diffuse(n);
    // Kubelka-Munk rich shadow shift.
    let luma_v = dot(lit, vec3f(0.2126, 0.7152, 0.0722));
    lit = pigment_shadow_shift(lit, luma_v);

    var out: GOut;
    out.color = vec4f(lit, 1.0);
    out.norm_rough = vec4f(n, rough);
    let cur = in.cur.xy / in.cur.w;
    let prev = in.prev.xy / in.prev.w;
    out.velocity = (cur - prev) * vec2f(0.5, -0.5);
    return out;
}
"#;

/// GPU 3D Painterly Brush Splatting renderer.
pub(crate) struct PainterlySplatPass {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    uniform_buf: wgpu::Buffer,
}

impl PainterlySplatPass {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Painterly Splats"),
            entries: &[
                uniform_layout_entry(0, wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::VERTEX,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Storage { read_only: true },
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });
        let source = format!("{FRAME_PRELUDE}{LIGHT_FNS}{}{BRUSH_SHADER}", include_str!("mixbox.wgsl"));
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Painterly Splats"),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Painterly Splats"),
            bind_group_layouts: &[Some(lit_layout), Some(&layout)],
            immediate_size: 0,
        });
        let target = |format| Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Painterly Splats"),
            layout: Some(&pl),
            vertex: wgpu::VertexState {
                module: &module,
                entry_point: Some("vs_brush"),
                compilation_options: Default::default(),
                buffers: &[],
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
                entry_point: Some("fs_brush"),
                compilation_options: Default::default(),
                targets: &[target(HDR_FORMAT), target(NORMAL_FORMAT), target(VELOCITY_FORMAT)],
            }),
            multiview_mask: None,
            cache: None,
        });
        let uniform_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Painterly Splat Uniforms"),
            size: std::mem::size_of::<BrushUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self { pipeline, layout, uniform_buf }
    }

    /// Generate oriented 3D brush cards uniformly across a unit sphere / surface
    /// for quick standalone painterly sculpture rendering or mesh coating.
    pub(crate) fn build_surface_cards(
        device: &wgpu::Device,
        spec: PainterlySplatSpec,
        base_color: [f32; 3],
        radius: f32,
    ) -> (wgpu::Buffer, u32) {
        use wgpu::util::DeviceExt;
        let n = spec.count.clamp(1, MAX_BRUSH_SPLATS);
        let mut cards = Vec::with_capacity(n as usize);
        let golden = std::f32::consts::PI * (3.0 - 5.0f32.sqrt());
        for i in 0..n {
            let t = (i as f32 + 0.5) / n as f32;
            let y = 1.0 - 2.0 * t;
            let r = (1.0 - y * y).max(0.0).sqrt();
            let phi = i as f32 * golden;
            let nx = r * phi.cos();
            let nz = r * phi.sin();
            let nrm = [nx, y, nz];
            // Swirled azimuthal tangent along surface contours.
            let tx = -phi.sin();
            let tz = phi.cos();
            let h = ((i.wrapping_mul(747796405).wrapping_add(2891336453)) >> 8) as f32 / 16_777_216.0;
            let jitter = (h - 0.5) * 2.0 * spec.color_jitter;
            let col = [
                (base_color[0] * (1.0 + jitter)).clamp(0.02, 2.0),
                (base_color[1] * (1.0 - jitter * 0.5)).clamp(0.02, 2.0),
                (base_color[2] * (1.0 + jitter * 0.7)).clamp(0.02, 2.0),
            ];
            cards.push(BrushSplat {
                pos_len: [nx * radius, y * radius, nz * radius, spec.length * (0.8 + 0.4 * h)],
                norm_width: [nrm[0], nrm[1], nrm[2], spec.length * spec.width_ratio],
                tan_variant: [tx, 0.15 * (phi * 2.0).sin(), tz, (i % 16) as f32],
                color_impasto: [col[0], col[1], col[2], spec.impasto],
            });
        }
        let buf = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge Painterly Brush Cards"),
            contents: bytemuck::cast_slice(&cards),
            usage: wgpu::BufferUsages::STORAGE,
        });
        (buf, n)
    }

    pub(crate) fn prepare(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        splat_buf: &wgpu::Buffer,
        count: u32,
        model: [[f32; 4]; 4],
        prev_model: [[f32; 4]; 4],
        spec: PainterlySplatSpec,
    ) -> wgpu::BindGroup {
        let u = BrushUniforms {
            model,
            prev_model,
            params: [count as f32, spec.brush_kind as f32, spec.impasto, spec.color_jitter],
        };
        queue.write_buffer(&self.uniform_buf, 0, bytemuck::bytes_of(&u));
        crate::gpu_object_cache::bind_group(device, Some("Forge Painterly Splats"), &self.layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: self.uniform_buf.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: splat_buf.as_entire_binding() },
        ])
    }

    pub(crate) fn draw<'a>(
        &'a self,
        pass: &mut wgpu::RenderPass<'a>,
        lit_group: &'a wgpu::BindGroup,
        group: &'a wgpu::BindGroup,
        count: u32,
    ) {
        if count == 0 {
            return;
        }
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, group, &[]);
        pass.draw(0..6, 0..count.min(MAX_BRUSH_SPLATS));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn painterly_splats_shader_validates_with_naga() {
        let code = format!("{FRAME_PRELUDE}{LIGHT_FNS}{}{BRUSH_SHADER}", include_str!("mixbox.wgsl"));
        let module = naga::front::wgsl::parse_str(&code).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }

    #[test]
    fn painterly_splats_respects_quality_tier_caps() {
        let j = serde_json::json!({ "painterlySplats": { "count": 250000, "brush": "gouache" } });
        assert_eq!(PainterlySplatSpec::parse(&j, Some("low")).unwrap().count, 20_000);
        assert_eq!(PainterlySplatSpec::parse(&j, Some("balanced")).unwrap().count, 64_000);
        assert_eq!(PainterlySplatSpec::parse(&j, Some("ultra")).unwrap().count, 250_000);
    }
}
