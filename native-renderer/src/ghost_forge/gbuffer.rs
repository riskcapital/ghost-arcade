//! The shared frame every 3D producer draws into, and the two producers the
//! forge ships with: lit meshes (PBR under every spot light through its
//! shadow map, plus image-based light from the prefiltered environment) and
//! particles (soft camera-facing discs, emissive or lit dust that only shows
//! inside the beams).
//!
//! Targets:
//! - `hdr_color` Rgba16Float: linear HDR radiance, values over 1 kept;
//! - `depth` Depth32Float: shared by every producer, read by fog and optics;
//! - `norm_rough` Rgba16Float: world normal xyz, roughness w;
//! - `velocity` Rg16Float: uv motion this frame (current - previous).

use super::{FRAME_PRELUDE, LIGHT_FNS, uniform_layout_entry};

pub(crate) const HDR_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub(crate) const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
pub(crate) const NORMAL_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub(crate) const VELOCITY_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rg16Float;
pub(crate) const OBJECT_ID_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::R16Uint;
pub(crate) const ALBEDO_RAW_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

pub(crate) fn target_texture(
    device: &wgpu::Device,
    label: &str,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT
            | wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_SRC
            | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    (texture, view)
}

pub(crate) struct FrameTargets {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) hdr_color: (wgpu::Texture, wgpu::TextureView),
    pub(crate) depth: (wgpu::Texture, wgpu::TextureView),
    pub(crate) norm_rough: (wgpu::Texture, wgpu::TextureView),
    pub(crate) velocity: (wgpu::Texture, wgpu::TextureView),
    /// Lazily allocated object-ID target (`R16Uint`) for crisp stylized contours.
    pub(crate) object_id: Option<(wgpu::Texture, wgpu::TextureView)>,
    /// Lazily allocated unlit albedo + SSS mask target (`Rgba16Float`, Shader-to-RGB).
    pub(crate) albedo_raw: Option<(wgpu::Texture, wgpu::TextureView)>,
    /// The colour the HDR target clears to: the scene's empty background
    /// (`OpticsSettings::clear_color`), black unless a scene picks one.
    pub(crate) clear: [f32; 3],
}

impl FrameTargets {
    pub(crate) fn new(device: &wgpu::Device, width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            hdr_color: target_texture(device, "Forge HDR Color", width, height, HDR_FORMAT),
            depth: target_texture(device, "Forge Depth", width, height, DEPTH_FORMAT),
            norm_rough: target_texture(device, "Forge Normal Roughness", width, height, NORMAL_FORMAT),
            velocity: target_texture(device, "Forge Velocity", width, height, VELOCITY_FORMAT),
            object_id: None,
            albedo_raw: None,
            clear: [0.0; 3],
        }
    }

    /// Lazily allocate the optional `object_id` and `albedo_raw` G-buffer
    /// attachments (only when an Art Medium or SSSSS asks for them — zero cost otherwise).
    pub(crate) fn ensure_auxiliary(&mut self, device: &wgpu::Device) {
        if self.object_id.is_none() {
            self.object_id = Some(target_texture(device, "Forge Object ID", self.width, self.height, OBJECT_ID_FORMAT));
        }
        if self.albedo_raw.is_none() {
            self.albedo_raw = Some(target_texture(device, "Forge Albedo Raw", self.width, self.height, ALBEDO_RAW_FORMAT));
        }
    }

    /// Start the frame's geometry pass: clear everything (depth to far).
    pub(crate) fn begin_pass<'e>(&self, encoder: &'e mut wgpu::CommandEncoder, clear: bool) -> wgpu::RenderPass<'e> {
        self.begin_pass_timed(encoder, clear, "forge-gbuffer")
    }

    /// `begin_pass` with its own label in GPU pass timing.
    pub(crate) fn begin_pass_timed<'e>(&self, encoder: &'e mut wgpu::CommandEncoder, clear: bool, timing: &str) -> wgpu::RenderPass<'e> {
        self.begin_pass_with(encoder, clear, clear, timing)
    }

    /// The geometry pass after a depth prepass: colours cleared, depth kept.
    pub(crate) fn begin_pass_prepassed<'e>(&self, encoder: &'e mut wgpu::CommandEncoder) -> wgpu::RenderPass<'e> {
        self.begin_pass_with(encoder, true, false, "forge-gbuffer")
    }

    fn begin_pass_with<'e>(&self, encoder: &'e mut wgpu::CommandEncoder, clear: bool, clear_depth: bool, timing: &str) -> wgpu::RenderPass<'e> {
        let slot = crate::pass_timing::slot(timing);
        let op = |color: wgpu::Color| wgpu::Operations {
            load: if clear { wgpu::LoadOp::Clear(color) } else { wgpu::LoadOp::Load },
            store: wgpu::StoreOp::Store,
        };
        fn attachment(view: &wgpu::TextureView, ops: wgpu::Operations<wgpu::Color>) -> Option<wgpu::RenderPassColorAttachment<'_>> {
            Some(wgpu::RenderPassColorAttachment { view, resolve_target: None, ops, depth_slice: None })
        }
        encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge G-Buffer"),
            color_attachments: &[
                attachment(&self.hdr_color.1, op(wgpu::Color { r: self.clear[0] as f64, g: self.clear[1] as f64, b: self.clear[2] as f64, a: 1.0 })),
                attachment(&self.norm_rough.1, op(wgpu::Color { r: 0.0, g: 0.0, b: 0.0, a: 1.0 })),
                attachment(&self.velocity.1, op(wgpu::Color::TRANSPARENT)),
            ],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &self.depth.1,
                depth_ops: Some(wgpu::Operations {
                    load: if clear_depth { wgpu::LoadOp::Clear(1.0) } else { wgpu::LoadOp::Load },
                    store: wgpu::StoreOp::Store,
                }),
                stencil_ops: None,
            }),
            timestamp_writes: crate::pass_timing::render_writes(&slot),
            occlusion_query_set: None,
            multiview_mask: None,
        })
    }
}

/// 32 bytes, the core's model vertex (model3dNative.ts): position + packed
/// half2 uv, normal + packed rgba8 colour. A model the app loaded copies
/// straight into a Forge mesh; its uv and colour feed a model's own look.
#[repr(C)]
#[derive(Clone, Copy, Debug, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct Vertex {
    pub(crate) position: [f32; 3],
    pub(crate) uv: u32,
    pub(crate) normal: [f32; 3],
    pub(crate) color: u32,
}

impl Vertex {
    pub(crate) fn new(position: [f32; 3], normal: [f32; 3]) -> Self {
        Self { position, uv: 0, normal, color: 0 }
    }
}

pub(crate) const VERTEX_BYTES: u64 = 32;

const VERTEX_LAYOUT: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: VERTEX_BYTES,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &[
        wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 0, shader_location: 0 },
        wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 16, shader_location: 1 },
        wgpu::VertexAttribute { format: wgpu::VertexFormat::Uint32, offset: 12, shader_location: 2 },
        wgpu::VertexAttribute { format: wgpu::VertexFormat::Unorm8x4, offset: 28, shader_location: 3 },
    ],
};

pub(crate) struct GpuMesh {
    pub(crate) vertices: wgpu::Buffer,
    pub(crate) indices: wgpu::Buffer,
    pub(crate) index_count: u32,
    /// Monotonic topology generation: bumped on in-place same-size topology
    /// swaps or resets so temporal pose history never smears across unrelated
    /// vertices.
    pub(crate) generation: u64,
}

impl GpuMesh {
    pub(crate) fn bump_topology(&mut self) {
        self.generation = self.generation.wrapping_add(1);
    }

    pub(crate) fn memory_bytes(&self) -> u64 {
        self.vertices.size() + self.indices.size()
    }

    pub(crate) fn new(device: &wgpu::Device, vertices: &[Vertex], indices: &[u32]) -> Self {
        use wgpu::util::DeviceExt;
        Self {
            vertices: device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Forge Mesh Vertices"),
                contents: bytemuck::cast_slice(vertices),
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::STORAGE,
            }),
            indices: device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Forge Mesh Indices"),
                contents: bytemuck::cast_slice(indices),
                usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::STORAGE,
            }),
            index_count: indices.len() as u32,
            generation: 0,
        }
    }

    /// A mesh whose vertices are rewritten each frame (`queue.write_buffer`).
    pub(crate) fn new_writable(device: &wgpu::Device, vertices: &[Vertex], indices: &[u32]) -> Self {
        use wgpu::util::DeviceExt;
        Self {
            vertices: device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Forge Writable Mesh Vertices"),
                contents: bytemuck::cast_slice(vertices),
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            }),
            indices: device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Forge Writable Mesh Indices"),
                contents: bytemuck::cast_slice(indices),
                usage: wgpu::BufferUsages::INDEX,
            }),
            index_count: indices.len() as u32,
            generation: 0,
        }
    }

    /// Copy another producer's GPU geometry (`Vertex` layout, u32 indices)
    /// into a mesh, without a CPU round trip.
    pub(crate) fn copy_from(
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        vertices: &wgpu::Buffer,
        vertex_bytes: u64,
        indices: &wgpu::Buffer,
        index_count: u32,
    ) -> Self {
        let buffer = |label, size: u64, usage| device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(label),
            size: size.max(4),
            usage: usage | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let vertex_bytes = vertex_bytes / VERTEX_BYTES * VERTEX_BYTES;
        let index_bytes = index_count as u64 * 4;
        let mesh = Self {
            // STORAGE: deforming models read rest vertices; strand hair reads both vertices & indices.
            vertices: buffer("Forge Mesh Vertices (copied)", vertex_bytes, wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::STORAGE),
            indices: buffer("Forge Mesh Indices (copied)", index_bytes, wgpu::BufferUsages::INDEX | wgpu::BufferUsages::STORAGE),
            index_count,
            generation: 0,
        };
        if vertex_bytes > 0 && index_bytes > 0 {
            encoder.copy_buffer_to_buffer(vertices, 0, &mesh.vertices, 0, vertex_bytes);
            encoder.copy_buffer_to_buffer(indices, 0, &mesh.indices, 0, index_bytes);
        }
        mesh
    }
}

/// A surface: base colour, roughness, metalness, emission (linear, HDR).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Material {
    pub(crate) albedo: [f32; 3],
    pub(crate) roughness: f32,
    pub(crate) metallic: f32,
    pub(crate) emissive: [f32; 3],
    /// Clear-coat strength (lacquer over the base), 0..1.
    pub(crate) clearcoat: f32,
    /// Radius (m, from the stage centre) past which the surface fades to
    /// black: a floor with no edge or horizon. 0: no fade.
    pub(crate) fade: f32,
    /// Thin film, anisotropy, subsurface light and micro-detail (all off:
    /// `Finish::NONE`, the plain PBR surface).
    pub(crate) finish: Finish,
}

pub(crate) use super::finish::{Finish, MicroPattern};

/// A 3D model layer's own material (model3dNative.ts `MATERIALS`): the
/// mode and its settings, ported to the forge's lights. `material` carries
/// the colour, roughness, metalness and emission.
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub(crate) struct ModelLook {
    /// 0 source (its own colours and texture), 1 standard, 2 wireframe,
    /// 3 glass, 4 chrome, 5 hologram, 6 lava, 7 ice, 8 neon, 9 xray,
    /// 10 toon, 11 matcap, 12 fresnel, 13 dissolve, 14 glitch, 15 normal,
    /// 16 depth.
    pub(crate) mode: u32,
    /// Mode settings (see `fs_mesh`).
    pub(crate) p: [f32; 4],
    /// Rim / edge / glow colour (linear) and a fourth setting.
    pub(crate) rim: [f32; 4],
    /// A second colour (lava glow, dissolve edge).
    pub(crate) aux: [f32; 4],
}

/// One mesh drawn this frame, with last frame's transform for velocity.
pub(crate) struct MeshDraw<'a> {
    pub(crate) mesh: &'a GpuMesh,
    pub(crate) model: super::camera::Mat4,
    pub(crate) prev_model: super::camera::Mat4,
    pub(crate) material: Material,
    pub(crate) casts_shadow: bool,
    /// A model layer's own material, and its texture (the model's base
    /// colour map) when it has one.
    pub(crate) look: Option<ModelLook>,
    pub(crate) texture: Option<&'a wgpu::TextureView>,
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct DrawUniforms {
    model: [[f32; 4]; 4],
    prev_model: [[f32; 4]; 4],
    albedo_rough: [f32; 4],
    emissive_metal: [f32; 4],
    params: [f32; 4],
    look0: [f32; 4],
    look1: [f32; 4],
    look2: [f32; 4],
    look3: [f32; 4],
    finish0: [f32; 4],
    finish1: [f32; 4],
    finish2: [f32; 4],
    facade_rect: [f32; 4],
    facade_params: [f32; 4],
    cloth0: [f32; 4],
    cloth1: [f32; 4],
    cloth2: [f32; 4],
    exotic0: [f32; 4],
    exotic1: [f32; 4],
    exotic2: [f32; 4],
    exotic3: [f32; 4],
    exotic4: [f32; 4],
}

impl DrawUniforms {
    pub(crate) fn new(draw: &MeshDraw) -> Self {
        let mut m = draw.material;
        let [amount, roughness, glaze] = m.finish.coating;
        if amount > 0. {
            m.metallic += (m.finish.coat_metal - m.metallic) * amount;
            m.roughness += (roughness - m.roughness) * amount;
            m.clearcoat += (glaze - m.clearcoat) * amount;
            for (channel, tint) in m.albedo.iter_mut().zip(m.finish.tint) {
                *channel += (tint - *channel) * amount;
            }
        }
        Self {
            model: draw.model,
            prev_model: draw.prev_model,
            albedo_rough: [m.albedo[0], m.albedo[1], m.albedo[2], m.roughness],
            emissive_metal: [m.emissive[0], m.emissive[1], m.emissive[2], m.metallic],
            // The cloth model replaces the plain sheen lobe.
            params: [m.clearcoat, m.fade, if m.finish.cloth > 0.0 { 0.0 } else { m.finish.sheen }, m.finish.attenuation],
            // x: mode + 1 (0: no model look), y: has a texture.
            // z: a catcher (real object), lit by the effects' lights only.
            look0: match draw.look {
                Some(l) => [l.mode as f32 + 1.0, if draw.texture.is_some() { 1.0 } else { 0.0 }, if m.finish.catcher { 1.0 } else { 0.0 }, if m.finish.shadow_only { 1.0 } else { 0.0 }],
                None => [0.0, 0.0, if m.finish.catcher { 1.0 } else { 0.0 }, if m.finish.shadow_only { 1.0 } else { 0.0 }],
            },
            look1: draw.look.map_or([0.0; 4], |l| l.p),
            look2: draw.look.map_or([0.0; 4], |l| l.rim),
            look3: draw.look.map_or([0.0; 4], |l| l.aux),
            finish0: [m.finish.iridescence, m.finish.film_thickness_nm, m.finish.film_ior, m.finish.anisotropy],
            finish1: [m.finish.anisotropy_rotation, m.finish.sss, if m.finish.micro_strength > 0.0 { m.finish.micro as u32 as f32 } else { 0.0 }, m.finish.micro_scale],
            facade_rect: [0.; 4],
            facade_params: [0.; 4],
            finish2: [m.finish.sss_color[0], m.finish.sss_color[1], m.finish.sss_color[2], m.finish.micro_strength],
            cloth0: [m.finish.sheen_color[0], m.finish.sheen_color[1], m.finish.sheen_color[2], m.finish.sheen_roughness],
            cloth1: [m.finish.cloth, m.finish.translucency, m.finish.fuzz, m.finish.wrap],
            cloth2: [m.finish.translucency_color[0], m.finish.translucency_color[1], m.finish.translucency_color[2], m.finish.cloth_roughness],
            exotic0: [m.finish.glitter, m.finish.glitter_scale, m.finish.glitter_spread, m.finish.diffraction],
            exotic1: [m.finish.glitter_color[0], m.finish.glitter_color[1], m.finish.glitter_color[2], m.finish.grating_spacing_nm],
            exotic2: [m.finish.grating_angle, m.finish.hair, m.finish.hair_shift, m.finish.hair_roughness],
            exotic3: [m.finish.growth_mode as f32, m.finish.growth_amount, m.finish.growth_scale, m.finish.pom_scale],
            exotic4: [m.finish.growth_tint[0], m.finish.growth_tint[1], m.finish.growth_tint[2], 0.0],
        }
    }
}

pub(crate) const DRAW_STRUCT: &str = r#"
struct Draw {
    model: mat4x4f,
    prev_model: mat4x4f,
    albedo_rough: vec4f,
    emissive_metal: vec4f,
    params: vec4f,
    look0: vec4f,   // mode + 1 (0 none), has texture
    look1: vec4f,   // mode settings
    look2: vec4f,   // rim colour, setting
    look3: vec4f,   // second colour, setting
    finish0: vec4f, // iridescence, film thickness nm, film ior, anisotropy
    finish1: vec4f, // anisotropy rotation, sss, micro pattern, micro scale
    finish2: vec4f, // sss colour, micro strength
    facade_rect: vec4f,
    facade_params: vec4f,
    cloth0: vec4f,  // sheen colour (< 0: from the base), sheen spread
    cloth1: vec4f,  // cloth amount (0 off), translucency, fuzz, wrap
    cloth2: vec4f,  // translucency tint, specular roughness (0: the material's)
    exotic0: vec4f, // glitter, glitter_scale, glitter_spread, diffraction
    exotic1: vec4f, // glitter_color.rgb, grating_spacing_nm
    exotic2: vec4f, // grating_angle, hair, hair_shift, hair_roughness
    exotic3: vec4f, // growth_mode, growth_amount, growth_scale, pom_scale
    exotic4: vec4f, // growth_tint.rgb, _
};
"#;

const MESH_SHADER: &str = r#"
@group(1) @binding(0) var<uniform> draw: Draw;
@group(1) @binding(1) var base_tex: texture_2d<f32>;
@group(1) @binding(2) var base_smp: sampler;
@group(1) @binding(5) var facade_tex: texture_2d<f32>;
@group(1) @binding(6) var<storage,read> runoff_grid: array<u32>;

// The contact kernel records the most recent wet tick. Interpolate the
// decayed values, never the timestamps (zero means untouched).
fn wet_film(world: vec3f) -> f32 {
    if arrayLength(&runoff_grid)<=4u { return 0.; }
    let p=(world+vec3f(1.,0.,1.))*32.-0.5;
    if any(p<vec3f(-1.)) || any(p>=vec3f(64.,80.,64.)) { return 0.; }
    let f=fract(p);
    var w=0.;
    for(var i=0u;i<8u;i++) {
        let o=vec3u(i,i>>1u,i>>2u)&vec3u(1u);
        let c=clamp(vec3i(floor(p))+vec3i(o),vec3i(0),vec3i(63,79,63));
        let stamp=runoff_grid[4u+u32(c.x+64*(c.y+80*c.z))];
        if stamp!=0u {
            let k=select(1.-f,f,o>vec3u(0u));
            let age=f32(runoff_grid[0]-stamp)*bitcast<f32>(runoff_grid[2]);
            w+=k.x*k.y*k.z*(1.-smoothstep(0.,1.,age));
        }
    }
    return smoothstep(0.,0.68,w)*bitcast<f32>(runoff_grid[1]);
}

struct VsOut {
    // Invariant: the depth prepass and the shading pass agree to the bit.
    @invariant @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) cur: vec4f,
    @location(3) prev: vec4f,
    @location(4) uv: vec2f,
    @location(5) color: vec4f,
    @location(6) @interpolate(flat) reflected: vec3f,
};

// Mode 61 (sim.rs crowd): figures moving to the beat. Per vertex, colour r
// is the figure's seed (0: still), b > 0.5 marks a raised arm, g > 0.5 a
// phone arm (uv: its offset from the shoulder); alpha's low bit is the
// phone arm's side and its upper seven the floor the figure stands on
// (4 cm steps: a performer on the deck keeps their feet); look1 is
// (beat now, beat last frame, amplitude). Phone arms come up for a while
// and go down again, each person on their own slow schedule. Knees give on
// each beat (feet stay planted), heads nod, bodies sway on the half time,
// raised arms pump.
fn crowd_move(p_in: vec3f, color: vec4f, beat: f32, uv: u32) -> vec3f {
    let seed = color.r;
    if (seed <= 0.0) { return p_in; }
    var p = p_in;
    if (color.g > 0.5) {
        let ph = fract(frame.cam_params.w / (16.0 + seed * 22.0) + seed * 7.31);
        let raised = smoothstep(0.0, 0.08, ph) * (1.0 - smoothstep(0.42, 0.5, ph));
        let side = select(-1.0, 1.0, (u32(round(color.a * 255.0)) & 1u) == 1u);
        let off = unpack2x16float(uv);
        let a = -side * 3.0 * (1.0 - raised);
        let s = sin(a);
        let c = cos(a);
        let pivot = p.xy - off;
        p = vec3f(pivot + vec2f(off.x * c - off.y * s, off.x * s + off.y * c), p.z);
    }
    let floor = f32(u32(round(color.a * 255.0)) >> 1u) * 0.04;
    let w = clamp((p.y - floor) / 1.75, 0.0, 1.3);
    let amp = select(0.6 + seed * 0.7, 0.0, seed > 0.86) * draw.look1.z;
    let b = beat + (seed - 0.5) * 0.25;
    let dip = pow(0.5 + 0.5 * cos(6.2831853 * b), 2.0);
    var q = p;
    q.y -= amp * (0.06 * dip * smoothstep(0.12, 0.5, w) + 0.02 * dip * smoothstep(0.85, 0.95, w));
    q.x += amp * 0.03 * sin(3.14159265 * b + seed * 6.0) * w;
    if (color.b > 0.5) {
        q.y += amp * 0.1 * sin(6.2831853 * b) * smoothstep(0.7, 1.1, w);
    }
    return q;
}

@vertex
fn vs_mesh(@builtin(instance_index) copy_id: u32, @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: u32, @location(3) color: vec4f, @location(4) previous: vec3f) -> VsOut {
    var out: VsOut;
    out.uv = unpack2x16float(uv);
    out.color = color;
    let crowd = i32(draw.look0.x + 0.5) - 1 == 61;
    let local = select(position, crowd_move(position, color, draw.look1.x, uv), crowd);
    let local_prev = select(previous, crowd_move(previous, color, draw.look1.y, uv), crowd);
    let world = draw.model * vec4f(local, 1.0);
    out.world = world.xyz;
    out.normal = normalize((draw.model * vec4f(normal, 0.0)).xyz);
    // The same transform applies to both pose buffers. Shade in the original
    // room with the inverse-transformed eye so direct light and shadows stay registered.
    var pose = world;
    var old = draw.prev_model * vec4f(local_prev, 1.0);
    out.reflected = vec3f(1., 0., 0.);
    if (copy_id > 0u) {
        let m = frame.mirrors;
        let upper = m.z == 2. || copy_id % 2u == 0u;
        let order = (copy_id + 1u) / 2u;
        let odd = order % 2u == 1u;
        let sign_y = select(1., -1., odd);
        let plane = select(m.x, m.y, upper);
        let dy = select(-1., 1., upper) * (m.y-m.x);
        let offset = select(f32(order)*dy, 2.*plane+f32(order-1u)*dy, odd);
        pose.y = sign_y * pose.y + offset;
        old.y = sign_y * old.y + offset;
        out.reflected = vec3f(sign_y, offset, f32(order));
    }
    out.clip = frame.view_proj * pose;
    out.cur = out.clip;
    out.prev = frame.prev_view_proj * old;
    return out;
}

struct GOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

fn d_ggx(n_h: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = n_h * n_h * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}

fn v_smith(n_v: f32, n_l: f32, a: f32) -> f32 {
    let k = a * 0.5;
    return 0.25 / ((n_v * (1.0 - k) + k) * (n_l * (1.0 - k) + k));
}

fn fresnel(f0: vec3f, v_h: f32) -> vec3f {
    return f0 + (vec3f(1.0) - f0) * pow(1.0 - v_h, 5.0);
}

fn srgb_to_linear(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }

@fragment
fn fs_mesh(in: VsOut, @builtin(front_facing) front: bool) -> GOut {
    // Surface frame from screen derivatives (before any branch): the uv's
    // u direction where the mesh has uvs, else around the normal.
    let dp1 = dpdx(in.world);
    let dp2 = dpdy(in.world);
    let duv1 = dpdx(in.uv);
    let duv2 = dpdy(in.uv);
    // Shadow only (look0.w): in the shadow maps, never on screen.
    if (draw.look0.w > 0.5) { discard; }
    var n = normalize(in.normal);
    if (front == (in.reflected.x < 0.)) { n = -n; }
    // Bound the direct specular footprint on subpixel curves. Flat
    // surfaces keep their authored sharpness, including planar mirrors.
    let nx = dpdx(n);
    let ny = dpdy(n);
    let variance = min(0.0016, 0.012 * (dot(nx, nx) + dot(ny, ny)));
    var tangent = dp1 * duv2.y - dp2 * duv1.y;
    if (dot(tangent, tangent) < 1e-12) {
        tangent = cross(n, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.9));
    }
    tangent = normalize(tangent - n * dot(n, tangent));
    let turn = draw.finish1.x;
    tangent = normalize(tangent * cos(turn) + cross(n, tangent) * sin(turn));
    var bitangent = cross(n, tangent);
    let micro = i32(draw.finish1.z + 0.5);
    var micro_h = 0.0;
    // The cloth model (finish.rs CLOTH_WGSL); compiled out of the passes
    // for every other surface.
    let cloth_on = draw.cloth1.x > 0.0;
    var weave_far = 0.0;
    if (micro > 0 && micro < 8) {
        // Bend the normal by the pattern's gradient (finite differences).
        let s = max(draw.finish1.w, 0.1);
        let p = in.world * s;
        let e = 0.08;
        micro_h = micro_height(micro, p, tangent, bitangent);
        let g = vec3f(
            micro_height(micro, p + vec3f(e, 0.0, 0.0), tangent, bitangent),
            micro_height(micro, p + vec3f(0.0, e, 0.0), tangent, bitangent),
            micro_height(micro, p + vec3f(0.0, 0.0, e), tangent, bitangent)) - micro_h;
        let slope = g / e * draw.finish2.w * 0.06;
        n = normalize(n - (slope - n * dot(slope, n)));
        tangent = normalize(tangent - n * dot(n, tangent));
        bitangent = cross(n, tangent);
    }
    let room = frame.mirrors;
    if (room.z > 0. && ((room.z != 2. && in.world.y < room.x) || (room.z >= 2. && in.world.y > room.y))) { discard; }
    var eye = frame.cam_pos.xyz;
    eye.y = (eye.y - in.reflected.y) * in.reflected.x;
    let v = normalize(eye - in.world);
    var albedo = draw.albedo_rough.rgb;
    var rough = clamp(draw.albedo_rough.w, 0.03, 1.0);
    var metal = draw.emissive_metal.w;
    var cc = draw.params.x;
    var glow = vec3f(0.0);
    let mode = i32(draw.look0.x + 0.5) - 1;
    let uvWidth=fwidth(in.uv);
    let t = frame.cam_params.w;
    if (mode == 44) {
        let disc=in.uv.x>1.5;
        let rho=select(abs(in.uv.y), length(vec2f((in.uv.x-2.5)*2.,in.uv.y)),disc);
        if rho>1. || in.color.a<.14 { discard; }
        let chase=pow(.5+.5*cos(6.2831853*(in.uv.x-.83*t+in.color.r)),12.);
        let power=select(.84+chase*(1.6+draw.look1.y),2.8+draw.look1.z*2.5,disc);
        let core=1.-smoothstep(.18,1.1,rho);
        let rgb=(in.color.rgb+select(.075,.53*core*core,disc))*sqrt(in.color.a)*draw.look1.x*power*(.44+.56*core);
        return GOut(vec4f(rgb,1.),vec4f(n,1.),vec2f(0.));
    }
    if (mode == 43) {
        var water:vec3f;
        if draw.look2.w>.5 {
            water=sea_cosmos(-v,draw.look1.x,draw.look1.y,draw.look2.x,draw.look3.z);
        } else {
            let tint=sea_electric(.52+draw.look2.x);
            water=sea_water(-v,draw.look1.x,draw.look1.y)*(.6+.8*tint)*vec3f(.72,.92,1.46);
        }
        water*=draw.look1.z;
        if in.uv.x>.5 {
            // A real depth-writing bed. Keep caustics stationary at the roots
            // as plants stream past the lens in floating-origin coordinates.
            let q=in.world.xz-vec2f(0,draw.look1.x);
            let wave=sea_wave(q*1.85,draw.look1.y*.49);
            let lace=exp(-4.*abs(wave+.48*sea_wave(q*.71,draw.look1.y*.31)));
            var bed=vec3f(.001,.003,.009)+sea_electric(.52+draw.look2.x)*
                (.006+.058*lace)*(.4+.6*draw.look2.z);
            var mask=cluster_light_mask(in.cur,in.world);
            while mask!=0u {
                let i=countTrailingZeros(mask);
                mask&=mask-1u;
                bed+=spot_radiance(i,in.world,n,4)*(.004+.012*lace);
            }
            water=mix(bed,water,smoothstep(9.,32.,distance(frame.cam_pos.xyz,in.world)));
        }
        let motion=(in.cur.xy/in.cur.w-in.prev.xy/in.prev.w)*vec2f(.5,-.5);
        return GOut(vec4f(water,1.),vec4f(n,1.),motion);
    }
    if (mode == 42) { n=normalize(cross(dp1,dp2)); }
    if ((mode == 41 || mode == 42 || mode == 45 || mode == 46) && dot(n,v)<0.) { n=-n; }
    let fres_raw = 1.0 - clamp(abs(dot(n, v)), 0.0, 1.0);
    var toon = 0.0;
    // A 3D model layer's own material, on the forge's lights.
    if (mode >= 0) {
        let p = draw.look1;
        let rim = draw.look2.rgb;
        if (mode == 60) {
            // A live screen (sim.rs: an LED wall, a projection screen): its
            // slot's picture as emitted light, `p.x` its brightness, over a
            // black, satin face.
            // look2: the part of the picture it shows (x, y, w, h; y down).
            let uv = draw.look2.xy + clamp(vec2f(in.uv.x, 1.0 - in.uv.y), vec2f(0.0), vec2f(1.0)) * draw.look2.zw;
            glow = srgb_to_linear(textureSampleLevel(base_tex, base_smp, uv, 0.0).rgb) * p.x;
            albedo = vec3f(0.012);
            rough = 0.32;
            metal = 0.0;
        } else if (mode == 62) {
            // Creative light (creative_light.rs): a Lines or Light Painting
            // fixture lit by the layer's own 2D frame at the surface uv of
            // its line (y down), drawn only where that line is lit now, in
            // its colour. p: gain, lit threshold (< 0: always drawn), mip,
            // body (< 0: a surface round the light) or light. look3: style,
            // animation rate, style setting, how much of the wide glow's hue
            // it takes. Vertex colour: distance along the line (r, g), place
            // around or across it (b), a tag (a).
            // The far side of a tube is never seen: skip its shading.
            // (The built normal, not the face-flipped one: ribbons wind either way.)
            if (dot(normalize(in.normal), v) < -0.02) { discard; }
            if (i32(draw.look3.x + 0.5) == 14) {
                // A 2D line shown flat: the frame itself at this pixel,
                // fading out at the edge of its footprint.
                let fuv = vec2f(in.world.x / draw.look2.x + 0.5, 0.5 - (in.world.y - draw.look2.z) / draw.look2.y);
                let f = textureSampleLevel(base_tex, base_smp, clamp(fuv, vec2f(0.0), vec2f(1.0)), 0.0);
                if (max(f.r, max(f.g, f.b)) < p.y) { discard; }
                let edge = smoothstep(0.0, 0.2, min(in.color.b, 1.0 - in.color.b));
                glow = srgb_to_linear(f.rgb) * p.x * edge;
                albedo = vec3f(0.0);
                rough = 1.0;
                metal = 0.0;
                cc = 0.0;
            } else {
            let suv = clamp(in.uv, vec2f(0.0), vec2f(1.0));
            let s = textureSampleLevel(base_tex, base_smp, suv, p.z);
            let lit = max(s.a * 0.25, max(s.r, max(s.g, s.b)));
            if (lit < p.y) { discard; }
            let wide = srgb_to_linear(textureSampleLevel(base_tex, base_smp, suv, p.z + 2.5).rgb);
            let core = srgb_to_linear(s.rgb);
            let level = max(core.r, max(core.g, core.b));
            let hue = wide / max(1e-4, max(wide.r, max(wide.g, wide.b)));
            var col = mix(core, hue * level, draw.look3.w * step(1e-3, max(wide.r, max(wide.g, wide.b))));
            let white = vec3f(level);
            let nv = abs(dot(n, v));
            let style = i32(draw.look3.x + 0.5);
            let along = (in.color.r * 255.0 + in.color.g * 65280.0) / 65535.0 * 40.0;
            let around = in.color.b;
            let tag = in.color.a * 255.0;
            let tt = t * max(draw.look3.y, 0.05);
            var k = 1.0;
            if (p.w < 0.0) {
                // Metal or glass round the light: its colour toward the silhouette.
                k = pow(1.0 - nv, 2.0) * 1.6 + 0.08;
                if (style == 3) {
                    // Liquid chrome: slow bright bands running along it.
                    let ripple = pow(0.5 + 0.5 * sin(along * 9.0 - tt * 2.2 + 3.0 * sin(along * 2.3 + tt * 0.7)), 6.0);
                    k = k * (0.35 + 0.65 * ripple) + ripple * pow(nv, 3.0) * 2.4;
                }
            } else if (style == 1) {
                // Neon glass: a tinted glass tube with its gas glowing down
                // the middle (refracted wider than the gas itself), the gas
                // light caught again at the rim, and two specular streaks
                // from the room's softboxes along its length.
                let off = around - 0.25;
                let gas = exp(-off * off * 420.0);
                let refract = exp(-off * off * 60.0);
                let rim = pow(1.0 - nv, 3.0);
                let streak = exp(-pow((around - 0.16) * 70.0, 2.0)) + 0.6 * exp(-pow((around - 0.36) * 90.0, 2.0));
                col = mix(col, white, gas * 0.45);
                k = 0.16 + 0.4 * refract + 1.3 * gas + 0.9 * rim;
                glow = vec3f(1.0, 0.98, 0.95) * streak * 1.6 * level;
            } else if (style == 2) {
                // A white-hot core.
                col = mix(col, white, 0.55);
                k = 0.6 + 0.4 * nv;
            } else if (style == 4) {
                // Plasma: a thread twisting through the tube, charges running along it.
                let wob = 0.25 + 0.1 * sin(along * 11.0 - tt * 4.0) + 0.08 * (value_noise(vec3f(along * 6.0, tt * 2.2, tag)) - 0.5);
                let d = around - wob;
                let thread = exp(-d * d * 1400.0);
                let charge = pow(0.5 + 0.5 * cos(6.2831853 * (along / 0.45 - tt * 0.6)), 10.0);
                col = mix(col, white, thread * 0.6);
                k = 0.06 + 0.16 * pow(nv, 2.0) + 0.4 * pow(1.0 - nv, 3.0) + thread * (1.6 + 5.0 * charge) + charge * 1.2 * nv;
                glow = vec3f(0.9, 0.95, 1.0) * exp(-pow((around - 0.15) * 70.0, 2.0)) * 0.8 * level;
            } else if (style == 5) {
                // A fibre: pulses running down it, each strand its own pace.
                let ph = fract(along / 0.7 - tt * (0.45 + 0.3 * fract(tag * 0.618)) + tag * 0.37);
                let pulse = exp(-(1.0 - ph) * 14.0);
                col = mix(col, white, pulse * 0.5);
                k = (0.08 + 0.25 * pow(nv, 2.0)) + pulse * 3.6;
                glow = vec3f(1.0) * exp(-pow((around - 0.17) * 40.0, 2.0)) * 0.35 * level;
            } else if (style == 6) {
                // An LED pixel behind its lens, chasing.
                let chase = pow(0.5 + 0.5 * cos(6.2831853 * (along / 0.24 - tt * 0.8)), 3.0);
                col = mix(col, white, 0.25 * pow(nv, 4.0));
                k = (0.3 + 0.7 * pow(nv, 1.5)) * (0.5 + 0.6 * chase);
            } else if (style == 7) {
                // Molten light in a cracked basalt shell, the cracks flowing along it.
                let q = vec3f(along * 16.0 - tt * 0.5, around * 18.0, tag * 3.1);
                let f = fbm(q);
                let crack = 1.0 - smoothstep(0.0, 0.05, abs(f - 0.5));
                let glowing = smoothstep(0.55, 0.75, fbm(q * 0.5 + vec3f(0.0, tt * 0.2, 0.0)));
                let heat = mix(vec3f(1.0, 0.28, 0.04), hue, 0.35) * level;
                col = mix(heat, vec3f(1.0, 0.85, 0.5) * level, crack * 0.4);
                k = crack * 3.2 + glowing * 0.5 + 0.02;
                albedo = vec3f(0.035, 0.032, 0.03);
                rough = 0.82;
                metal = 0.0;
                cc = 0.0;
            } else if (style == 8) {
                // Arcs crackling round the line: thin bright filaments that
                // jump 22 times a second, with gaps.
                let step_t = floor(tt * 22.0);
                let ph = step_t * 7.13 + tag * 1.7;
                let aim1 = 0.25 + 0.17 * sin(along * 23.0 + ph) * sin(along * 9.3 - ph * 0.47);
                let aim2 = 0.25 + 0.17 * sin(along * 17.0 - ph * 1.3) * sin(along * 6.1 + ph * 0.61);
                let gap = fract(sin(dot(vec2f(floor(along * 6.0), step_t), vec2f(12.9898, 78.233))) * 43758.5453);
                let band = (exp(-pow((around - aim1) * 60.0, 2.0)) + 0.7 * exp(-pow((around - aim2) * 60.0, 2.0))) * step(0.3, gap);
                if (band < 0.04) { discard; }
                col = mix(col, white, 0.55);
                k = band * 3.5;
            } else if (style == 9) {
                // A hologram: a translucent sheet of scanlines (the gaps are
                // see-through), colour fringes at its edges, a bright band
                // sweeping along it, and a broken-signal flicker. The back
                // sheet (look3.z > 0.5) is fainter and finer.
                let back = draw.look3.z > 0.5;
                let lines = fract(in.world.y * select(260.0, 380.0, back) + tt * 0.6);
                if (lines > 0.55) { discard; }
                let edge = min(around, 1.0 - around);
                let fringe = exp(-pow(edge * 14.0, 2.0));
                let tint = select(vec3f(1.0, 0.25, 0.85), vec3f(0.2, 0.95, 1.0), around < 0.5);
                let sweep = pow(0.5 + 0.5 * cos(6.2831853 * (along / 0.7 - tt * 0.6)), 14.0);
                let flick = select(1.0, 0.35, fract(sin(floor(tt * 13.0) * 91.7) * 4375.85) > 0.88);
                col = mix(col, vec3f(0.35, 0.95, 1.0) * level, 0.3);
                col = mix(col, tint * level, fringe * 0.8);
                k = (0.55 + 1.6 * fringe + 2.2 * sweep) * flick * (1.0 - 0.6 * smoothstep(0.25, 0.55, lines));
            } else if (style == 10) {
                // A soft volume: brightest straight through it, nothing at its rim.
                // Its rim falls away into the halo behind it, no edge.
                k = pow(nv, max(draw.look3.z, 0.5));
                if (k < 0.06) { discard; }
                // Dust turning in the shaft (a wide, soft shaft only).
                if (draw.look3.z < 2.5) { k *= 0.75 + 0.5 * value_noise(in.world * 38.0 + vec3f(0.0, -tt * 0.4, tt * 0.2)); }
                // Tight beams (a laser) run white-hot down the middle; soft light keeps its colour.
                col = mix(col, white, pow(nv, 10.0) * 0.5 * smoothstep(1.5, 2.5, draw.look3.z));
            } else if (style == 11) {
                // Flame: flicker rising through it, a hot heart.
                let f = fbm(vec3f(along * 9.0, in.world.y * 16.0 - tt * 3.4, tt * 0.6 + tag));
                let flick = 0.12 + 3.2 * f * f * f;
                let heart = pow(nv, 4.0);
                col = mix(mix(vec3f(1.0, 0.32, 0.05) * level, col, 0.5), vec3f(1.0, 0.85, 0.55) * level, heart * 0.6);
                k = pow(nv, 1.2) * flick;
            } else if (style == 12) {
                // Aurora curtains rippling along a ribbon.
                let curtain = pow(0.5 + 0.5 * sin(along * 30.0 + 2.0 * sin(along * 4.0 + tt * 0.8) + tt * 1.3), 3.0);
                let across = sin(3.14159265 * around);
                col = mix(col, col.gbr, around * 0.35);
                k = (0.2 + 1.4 * curtain) * pow(across, 1.5) * (1.0 - 0.6 * around);
            } else if (style == 13) {
                // A soft-edged ribbon: brightest down its middle, no edge at all.
                k = pow(sin(3.14159265 * around), 1.6) * (0.6 + 0.4 * nv);
            } else if (style == 15) {
                // Liquid chrome: mirror metal reflecting a studio (a bright
                // sky over a dark floor, softbox strips), rippling as the
                // metal flows along the line. No glow of its own: the line's
                // light only tints the room a little and sets its level.
                let rv = reflect(-v, n);
                let flow = 0.18 * sin(along * 7.0 - tt * 1.4) + 0.08 * sin(along * 19.0 + tt * 0.9);
                let y = rv.y + flow;
                let sky = smoothstep(-0.08, 0.12, y);
                let strips = pow(max(0.0, sin(rv.x * 7.0 + flow * 6.0)), 18.0);
                let horizon = exp(-pow(y * 9.0, 2.0));
                let room = vec3f(0.015) + vec3f(0.55, 0.57, 0.6) * sky * (0.25 + 0.75 * strips) + vec3f(1.0) * horizon * 0.9;
                col = mix(room, room * hue, 0.25);
                k = smoothstep(0.05, 0.3, lit);
            } else {
                k = mix(1.0, nv, 0.55);
            }
            glow += col * p.x * k;
            }
        } else if (mode == 63) {
            // Creative halo and spill: the 2D frame's blurred light in the
            // air round every line (and across the wall behind), falling off
            // with distance (three mip levels, and a wide fourth with haze).
            // p: surface width, height, centre height, gain; look2: first
            // mip, step, haze.
            let suv = vec2f(in.world.x / p.x + 0.5, 0.5 - (in.world.y - p.z) / p.y);
            var spill = vec3f(0.0);
            for (var k = 0; k < 3; k++) {
                let level = draw.look2.x + f32(k) * draw.look2.y;
                spill += srgb_to_linear(textureSampleLevel(base_tex, base_smp, suv, level).rgb) * (0.6 / f32(k + 1));
            }
            spill += srgb_to_linear(textureSampleLevel(base_tex, base_smp, suv, draw.look2.x + 3.5 * draw.look2.y).rgb) * (0.1 + 0.5 * draw.look2.z);
            glow = spill * p.w;
        } else if (mode == 0) {
            // Its own colours, times its texture where the vertex has one.
            albedo = srgb_to_linear(in.color.rgb);
            if (draw.look0.y > 0.5 && in.color.a > 0.99) {
                let uv = clamp(vec2f(in.uv.x, 1.0 - in.uv.y), vec2f(0.0), vec2f(1.0));
                albedo *= srgb_to_linear(textureSampleLevel(base_tex, base_smp, uv, 0.0).rgb);
            }
        } else if (mode == 3) { // glass: a dark lacquered body, a bright rim
            albedo = albedo * 0.08;
            rough = 0.03;
            cc = 1.0;
            glow = vec3f(0.6, 0.75, 1.0) * pow(fres_raw, max(0.5, 5.0 - (p.x - 1.0) * 2.5)) * 1.5;
        } else if (mode == 4) { // chrome
            albedo = mix(albedo, vec3f(0.95), 0.7);
            metal = 1.0;
            rough = 0.03 + (1.0 - clamp(p.x, 0.0, 1.0)) * 0.3;
        } else if (mode == 5) { // hologram
            let scan = pow(0.5 + 0.5 * sin(in.world.y * p.y * 5.0 + t * p.x * 3.0), 4.0);
            glow = mix(vec3f(0.1, 0.6, 1.0), albedo, 0.3) * (0.06 + scan * 0.5) + rim * pow(fres_raw, 2.0) * 2.5;
            let band = step(1.0 - clamp(draw.look2.w, 0.0, 2.0) * 0.12, hash3(vec3f(floor(in.world.y * 60.0), floor(t * 18.0), 7.0)));
            glow = mix(glow, glow.bgr * 1.6, band * 0.8);
            albedo = vec3f(0.005);
            rough = 0.2;
        } else if (mode == 6) { // lava
            let flow = value_noise(in.world * 9.0 + vec3f(0.0, -t * p.x * 0.5, 0.0)) * 0.65 + value_noise(in.world * 23.0) * 0.35;
            let heat = smoothstep(0.42, 0.8, flow);
            let crack = clamp(p.y, 0.0, 3.0);
            albedo = vec3f(0.008, 0.006, 0.005);
            rough = 0.9;
            // Black crust, the glow colour in the cracks, white-hot cores.
            glow = draw.look3.rgb * pow(heat, 1.5) * 3.0 + vec3f(1.0, 0.8, 0.3) * pow(heat, 6.0) * (0.5 + crack);
        } else if (mode == 7) { // ice
            albedo = mix(albedo, vec3f(0.75, 0.9, 1.0), 0.6);
            rough = mix(0.05, 0.4, clamp(p.x, 0.0, 1.0));
            cc = 1.0;
            glow = vec3f(0.6, 0.8, 1.0) * pow(fres_raw, 3.0) * 0.8;
        } else if (mode == 8) { // neon
            glow = albedo * (1.5 + sin(t * 3.0) * 0.3) * 2.0;
            albedo = albedo * 0.1;
        } else if (mode == 9) { // xray
            glow = albedo * 0.1 + vec3f(0.4, 0.7, 1.0) * pow(fres_raw, 2.0) * 2.0;
            albedo = vec3f(0.0);
        } else if (mode == 10) { // toon
            toon = max(p.x, 2.0);
            rough = 0.8;
        } else if (mode == 12) { // fresnel
            albedo = albedo * 0.3;
            glow = rim * pow(fres_raw, max(p.x, 0.3)) * 3.0;
        } else if (mode == 13) { // dissolve
            let h = hash3(floor(in.world * 40.0));
            if (h < p.x) { discard; }
            if (h < p.x + max(p.y, 0.005)) { glow = draw.look3.rgb * 4.0; }
        } else if (mode == 14) { // glitch
            let band = step(0.92, hash3(vec3f(floor(in.world.y * 50.0), floor(t * 12.0), 1.0)));
            albedo = mix(albedo, albedo.brg, band);
            glow = albedo.brg * band;
        } else if (mode == 15) { // normals
            albedo = vec3f(0.0);
            glow = n * 0.5 + 0.5;
        } else if (mode == 16) { // depth
            albedo = vec3f(0.0);
            glow = vec3f(1.0 - clamp(length(frame.cam_pos.xyz - in.world) / 8.0, 0.0, 1.0));
        } else if (mode == 45) {
            // Vessel networks on closed living shells.
            let angle=in.uv.x*6.2831853;
            let u=in.uv.y;
            let ribs=12.*angle+1.4*sin(3.*u+angle+draw.look1.y);
            let forks=abs(fract(ribs*.15915494)-.5);
            let line=abs(forks-.21*smoothstep(.44,.93,u));
            let canal=1.-smoothstep(.003,.032+min(.15,12.*uvWidth.x),line);
            let plates=1.-smoothstep(.012,.06,abs(fract(16.*u)-.5));
            let circuitry=select(canal,plates+.46*canal,draw.look2.w>.5);
            glow=draw.emissive_metal.rgb*in.color.rgb*(.12+circuitry+.92*pow(fres_raw,3.));
            albedo*=.25;
        } else if (mode == 46) {
            let seam=1.-smoothstep(.016,.08,abs(fract(16.*in.uv.x)-.5));
            let runner=pow(.5+.5*cos(18.84956*in.uv.x-3.*draw.look1.y),8.);
            let rail=pow(.5+.5*cos(12.56637*in.uv.y),9.);
            glow=in.color.rgb*draw.look2.z*(.18+runner*1.45+draw.look3.z)*(.14+rail+seam);
            metal=.96;
            rough=.13;
            albedo=vec3f(.34,.48,.73);
        } else if (mode == 40) { // Map Blocks (blocks.rs)
            let blocks = map_blocks_surface(in.world, n, in.uv, in.color);
            albedo = blocks.albedo;
            glow = blocks.glow;
            rough = mix(rough, 1.0, blocks.matte);
            metal *= 1.0 - blocks.matte;
            cc *= 1.0 - blocks.matte;
        }
        // standard (1), wireframe (2), matcap (11): the colour, roughness
        // and metalness as they are.
        // A 3D model layer's Unlit lighting preset (look3.w): its own colour
        // and texture as light, flat, the way the classic model graph draws it.
        if (mode <= 16 && draw.look3.w > 0.5) {
            glow += albedo;
            albedo = vec3f(0.0);
            metal = 0.0;
            cc = 0.0;
        }
    }
    // Open sheets carry sqrt(linear dye) in the colour stream, tagged
    // separately from legacy glow. Dye remains lit even on a smooth finish.
    let panel = mode < 0 && abs(in.color.a - 127./255.) < .0001;
    if panel {
        albedo *= in.color.rgb*in.color.rgb;
        if dot(n,v)<0. { n = -n; }
    }
    if (micro >= 8) {
        let strength = draw.finish2.w;
        let scale = draw.finish1.w;
        let det = duv1.x*duv2.y-duv1.y*duv2.x;
        var uv = in.uv;
        var pixel = max(length(duv1),length(duv2));
        var warp = tangent * select(-1.,1.,det>=0.);
        var weft = cross(n,warp);
        if abs(det)<1e-14 {
            // A legacy mesh without texture coordinates.
            let axis = abs(n);
            uv = select(in.world.xy, in.world.zy, axis.x>axis.z);
            if axis.y>max(axis.x,axis.z) { uv=in.world.xz; }
            pixel = max(length(dp1),length(dp2));
        } else if dot(weft,dp2*duv1.x-dp1*duv2.x)*det < 0. { weft = -weft; }
        let cloth = textile(micro,uv*scale,pixel*scale);
        n = normalize(n-strength*(cloth.slope.x*warp+cloth.slope.y*weft));
        tangent = normalize(tangent-n*dot(n,tangent));
        bitangent = cross(n,tangent);
        albedo = mix(albedo,mix(albedo*cloth.shade,vec3f(.88,.83,.73),cloth.cotton),strength);
        rough = mix(rough,cloth.roughness,strength);
        metal *= 1.-strength;
        cc *= 1.-strength;
        // Double topstitch just inside the cut edges of hide and denim.
        if panel && (micro==10 || micro==11) {
            let edge = min(uv.y,1.-uv.y);
            let seam = abs(edge-.088)-.033;
            let width = max(uvWidth.y,.001);
            // Recessed needle holes and alternating raised, waxed thread.
            let stitchPhase = uv.x*93.+select(0.,2.1,seam>0.);
            let resolved = 1.-smoothstep(.009,.042,uvWidth.x);
            let yarn = mix(.72,smoothstep(-.89,-.26,cos(stitchPhase)),resolved);
            let ridge = (1.-smoothstep(.003,.012+width,abs(seam)))*min(1.,.021/width);
            let shade = exp(-54.*abs(seam))*(1.-smoothstep(.012,.05,width));
            albedo *= 1.-strength*shade*(.74-.36*yarn);
            albedo = mix(albedo,vec3f(.61,.28,.064)*(.78+.22*resolved*cos(stitchPhase)),strength*ridge*yarn);
        }
        if (cloth_on) {
            // Yarns under a pixel still read as cloth: the dye mottles at a
            // scale the eye resolves, the lost relief turns into roughness,
            // and the sheen and the grain's stretch hold on (cloth_look).
            weave_far = smoothstep(.16,.56,pixel*scale)*strength;
            let heather = yarnNoise(uv*scale*.085)+.5*yarnNoise(uv*scale*.23+7.1);
            albedo *= 1.+weave_far*.18*heather;
            rough = min(1.,rough+.08*weave_far);
        }
    } else if (micro > 0) {
        // Pits and streaks hold a little more roughness; frost much more.
        rough = clamp(rough * (1.0 + (micro_h - 0.5) * 0.4 * draw.finish2.w) + select(0.0, 0.35 * draw.finish2.w * micro_h, micro == 6), 0.03, 1.0);
    }
    let film_wet = wet_film(in.world);
    albedo *= 1.-0.42*film_wet*(1.-metal);
    rough = mix(rough,min(rough,0.055),film_wet);
    cc = mix(cc,1.,film_wet);
    let growth_mode = u32(draw.exotic3.x + 0.5);
    let growth_amt = clamp(draw.exotic3.y, 0.0, 1.0);
    if (growth_mode > 0u && growth_amt > 0.001) {
        let gm = apply_surface_growth(growth_mode, growth_amt, draw.exotic3.z, in.world, n, tangent, bitangent, albedo, rough, metal, cc, draw.exotic4.rgb);
        albedo = gm.albedo;
        rough = gm.rough;
        metal = gm.metal;
        cc = gm.cc;
        glow += gm.glow;
        n = gm.normal;
    }
    if (cloth_on) {
        metal = 0.0;
        cc = 0.0;
        if (draw.cloth2.w > 0.0) { rough = clamp(mix(draw.cloth2.w, rough, film_wet), 0.03, 1.0); }
    }
    let a = sqrt(rough * rough * rough * rough + variance);
    let coat_a = sqrt(0.0004 + variance);
    let sheen = draw.params.z * (1.0 - metal);
    let fibre = sqrt(max(albedo, vec3f(0.0)));
    var f0 = mix(vec3f(0.04), albedo, metal);
    let n_v = max(dot(n, v), 1e-4);
    let aniso = clamp(draw.finish0.w, -0.95, 0.95);
    let at = max(a * (1.0 + aniso), 0.002);
    let ab = max(a * (1.0 - aniso), 0.002);
    let irid = clamp(draw.finish0.x, 0.0, 1.0);
    let sss = clamp(draw.finish1.y, 0.0, 1.0);
    let sss_color = draw.finish2.rgb;
    var cl = ClothLook(vec3f(0.0), 0.6, 0.0, 0.0, 0.0, vec3f(0.0), 0.0, 0.0, vec3f(0.0), 0.0, aniso);
    if (cloth_on) { cl = cloth_look(albedo, n_v, weave_far, aniso); }

    // Every spot light active in this frustum cluster, through its shadow map,
    // gobo and short-range screen-space contact shadow.
    var color = vec3f(0.0);
    var keyVisibility=1.;
    var lmask = cluster_light_mask(in.cur, in.world);
    while (lmask != 0u) {
        let i = countTrailingZeros(lmask);
        lmask &= lmask - 1u;
        // A real object takes no rig light (bias < 0): only the effects' own.
        if (draw.look0.z > 0.5 && lights[i].params.w < 0.0) { continue; }
        let l_vec = lights[i].pos.xyz - in.world;
        let l_len2 = dot(l_vec, l_vec);
        if (l_len2 < 1e-10) { continue; }
        let l = l_vec * inverseSqrt(l_len2);
        let raw_n_l = dot(n, l);
        if (cloth_on) {
            color += cloth_light(i, in.world, n, v, l, raw_n_l, f0, albedo, a, tangent, bitangent, n_v, cl);
            continue;
        }
        // Light through a translucent surface: from behind, attenuated by
        // how much of it the shadow map says lies between.
        if (sss > 0.0) {
            color += sss_through(i, in.world, n, v, l, draw.params.w) * sss * sss_color * (1.0 - metal) * albedo;
        }
        // Subsurface wraps the diffuse past the terminator.
        let wrap = sss * 0.5;
        var n_l = max(raw_n_l, 0.0);
        let n_l_wrap = max((raw_n_l + wrap) / (1.0 + wrap), 0.0);
        if (n_l_wrap <= 0.0) { continue; }
        if (toon > 0.0) { n_l = max(floor(n_l * toon + 0.5) / toon, 0.0); }
        var radiance = spot_radiance(i, in.world, n, 12);
        if (i==0u && (mode==41 || mode==42) && lights[i].pos.w>=0.) {
            let direct=lights[i].pos.xyz-in.world;
            let normalised=length(radiance)*dot(direct,direct)/max(length(lights[i].color.xyz),.001);
            let cone=smoothstep(lights[i].dir.w,lights[i].color.w,dot(-l,lights[i].dir.xyz));
            keyVisibility=1.-draw.look3.x*max(0.,cone-normalised)*smoothstep(0.,.24,n_l);
        }
        if (dot(radiance, vec3f(1.0)) <= 0.0) { continue; }
        if (lights[i].pos.w >= 0.0 && raw_n_l > 0.02) {
            radiance *= contact_shadow(in.world, n, l);
        }
        let lv = l + v;
        let h = select(n, normalize(lv), dot(lv, lv) > 1e-8);
        let n_h = max(dot(n, h), 0.0);
        let v_h = max(dot(v, h), 0.0);
        var f = fresnel(f0, v_h);
        // Brewster-angle polarized Fresnel refinement on smooth dielectrics:
        // separates s-polarized and p-polarized reflectance so glossy porcelain,
        // lacquer, and obsidian keep richer body color without plastic washout.
        if (metal < 0.25 && rough < 0.45) {
            let n_ior = 1.52;
            let sin2_t = (1.0 - v_h * v_h) / (n_ior * n_ior);
            let cos_t = sqrt(max(1.0 - sin2_t, 0.0));
            let rs = (v_h - n_ior * cos_t) / max(v_h + n_ior * cos_t, 1e-4);
            let rp = (n_ior * v_h - cos_t) / max(n_ior * v_h + cos_t, 1e-4);
            let pol_f = clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
            let pol_w = (1.0 - smoothstep(0.0, 0.25, metal)) * (1.0 - smoothstep(0.18, 0.45, rough));
            f = mix(f, mix(vec3f(pol_f), f, 0.28), pol_w * 0.72);
        }
        if (irid > 0.0) { f = mix(f, min(f * thin_film(v_h, draw.finish0.y, max(draw.finish0.z, 1.0)) * 2.0, vec3f(1.0)), irid); }
        var dist = d_ggx(n_h, a);
        if (aniso != 0.0) { dist = d_ggx_aniso(n_h, dot(tangent, h), dot(bitangent, h), at, ab); }
        let spec = f * dist * v_smith(n_v, max(n_l, 1e-4), a) * step(0.0, raw_n_l);
        let diffuse = (vec3f(1.0) - f) * (1.0 - metal) * albedo / PI;
        var lit = diffuse * radiance * mix(n_l, n_l_wrap, sss) + spec * radiance * n_l;
        // Charlie microfibre distribution and Neubelt visibility. Fade
        // the diffuse base at grazing angles as the fibre lobe takes over.
        if (sheen > 0.0 && n_l > 0.0) {
            let inv_r = 1.0 / max(rough, 0.12);
            let cloth = (2.0 + inv_r) * pow(max(1.0 - n_h*n_h, 0.0), inv_r * 0.5) / (2.0 * PI);
            let vis = 0.25 / max(n_l + n_v - n_l * n_v, 0.001);
            lit = lit * (1.0 - sheen * 0.35 * (1.0 - n_v)) + fibre * sheen * cloth * vis * radiance * n_l;
        }
        // Clear coat: a second, sharp lobe over the base.
        if (cc > 0.0) {
            let fc = 0.04 + 0.96 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
            lit = lit * (1.0 - cc * fc) + vec3f(cc * fc * d_ggx(n_h, coat_a) * v_smith(n_v, n_l, coat_a)) * radiance * n_l;
        }
        // Stochastic 3D micro-flake glitter (crushed diamond, snow, car flake, opal).
        if (draw.exotic0.x > 0.001 && n_l > 0.0) {
            let glint = micro_flake_glint(in.world, n, v, l, draw.exotic0.y, draw.exotic0.z);
            lit += draw.exotic1.rgb * draw.exotic0.x * glint * radiance * n_l;
        }
        // Physical optical diffraction grating (holographic foil, bismuth, vinyl).
        if (draw.exotic0.w > 0.001 && n_l > 0.0) {
            let diff_spec = diffraction_grating(n, tangent, bitangent, v, l, draw.exotic1.w, draw.exotic2.x);
            lit += diff_spec * draw.exotic0.w * radiance;
        }
        // Marschner strand hair shading (R / TT / TRT lobes along strand tangent).
        if (draw.exotic2.y > 0.001) {
            let hair_lit = marschner_hair(tangent, v, l, albedo, draw.exotic2.w, draw.exotic2.z, draw.exotic1.rgb) * radiance;
            lit = mix(lit, hair_lit, clamp(draw.exotic2.y, 0.0, 1.0));
        }
        color += lit;
    }

    // Analytical LTC Area Lights (softboxes, strips, beauty dishes, neon tubes).
    if (draw.look0.z <= 0.5) {
        let area_rough = select(rough, clamp(max(rough, cl.spread), 0.08, 1.0), cloth_on);
        color += area_lights_radiance(in.world, n, v, albedo, f0, area_rough, metal);
    }

    // Image-based light: prefiltered radiance (split sum) and irradiance.
    // Anisotropic surfaces reflect along a normal bent across the grain.
    var reflect_n = n;
    if (aniso != 0.0) {
        let grain = select(tangent, bitangent, aniso >= 0.0);
        let across = cross(cross(grain, v), grain);
        reflect_n = normalize(mix(n, across, abs(aniso) * clamp(1.2 - rough * 0.5, 0.0, 1.0) * 0.75));
    }
    let r = reflect(-v, reflect_n);
    if (irid > 0.0) { f0 = mix(f0, min(f0 * thin_film(n_v, draw.finish0.y, max(draw.finish0.z, 1.0)) * 2.0 + thin_film(n_v, draw.finish0.y, max(draw.finish0.z, 1.0)) * 0.08, vec3f(1.0)), irid); }
    let occlusion = mix(0.35, 1.0, smoothstep(0.0, 0.6, in.world.y + 0.05));
    let emissive_bounce = frame.plume_width.yzw;
    let spec_env = env_brdf(f0, rough, n_v);
    let bounce_dir = 0.35 + 0.65 * clamp(0.5 - 0.5 * n.y, 0.0, 1.0);
    // Ambient occlusion (gtao.rs): the environment's light reaches a crease,
    // a contact or an underside less, from the direction least blocked.
    var ao = 1.0;
    var ambient_n = n;
    let gtao = gtao_at(in.prev);
    if (gtao.w >= 0.0) {
        ao = mix(1.0, gtao.w, frame.cinema.x);
        if (in.reflected.z <= 0.0 && dot(gtao.xyz, n) > 0.1) { ambient_n = normalize(mix(n, gtao.xyz, 0.6 * frame.cinema.x)); }
    }
    let ao_diffuse = gtao_multibounce(ao, albedo);
    let spec_ao = gtao_specular(n_v, ao, rough);
    // Bounce: what is on screen lights what it faces (gtao.rs / hrc.rs / nrc.rs);
    // HRC and NRC run independently of GTAO via `gi_at(in.prev)`.
    var ambient_light = (env_diffuse(ambient_n) + emissive_bounce * bounce_dir) * ao_diffuse;
    if (frame.cinema2.x > 0.0) {
        let gi = select(gi_at(in.prev), gtao_gi, gtao.w >= 0.0 && frame.cinema2.y > 0.5);
        ambient_light = env_diffuse(ambient_n) * ao_diffuse + emissive_bounce * bounce_dir * ao + gi * frame.cinema2.x;
    }
    // A real object (catcher) takes no studio environment and no global glow bounce: only the lights the effects bring.
    let env_on = select(1.0, 0.0, draw.look0.z > 0.5);
    color += (vec3f(1.0) - spec_env) * (1.0 - metal) * albedo * ambient_light * env_on * occlusion;
    // Glossy metal, lacquer, porcelain, and mirror floors reflect what is really
    // around them via roughness-aware cone-traced SSR, with smooth emissive fallback.
    var traced = vec4f(0.0);
    if (frame.taa.w > 0.0 && (rough < 0.46 || cc > 0.1)) {
        let ssr_rough = select(rough, min(rough, 0.06), cc > 0.35 && rough > 0.22);
        traced = ssr_trace(in.world, n, r, ssr_rough);
    }
    let base_gloss = 1.0 - smoothstep(0.22, 0.46, rough);
    let env_ref = reflection_fallback(r, rough, emissive_bounce) * spec_ao;
    let ssr_weight = traced.a * base_gloss * mix(0.72, 1.0, smoothstep(0.15, 0.55, metal));
    var reflection = mix(env_ref, traced.rgb, ssr_weight) * spec_env;
    if (cc > 0.0) {
        let fc = env_brdf(vec3f(0.04), 0.03, n_v);
        let coat_env = reflection_fallback(r, 0.03, emissive_bounce) * gtao_specular(n_v, ao, 0.03);
        reflection = reflection * (1.0 - cc * fc) + mix(coat_env, traced.rgb, traced.a) * cc * fc;
    }
    if (sheen > 0.0) {
        let grazing = pow(1.0 - clamp(n_v, 0.0, 1.0), 4.0);
        reflection += fibre * sheen * grazing * reflection_fallback(r, 0.65, emissive_bounce) * 0.6 * spec_ao;
    }
    if (cloth_on) {
        // The room's light under the fibres: the base keeps what the sheen
        // and fuzz leave; both broad lobes take the irradiance; the far
        // side's light comes through the weave.
        let lift = 1.0 - cl.cover;
        let keep = max(1.0 - cl.sheen_max * cl.e_v, 0.0) * lift;
        let room = ambient_light * env_on * occlusion;
        color -= (vec3f(1.0) - spec_env) * albedo * room * (1.0 - keep);
        reflection *= keep;
        color += (cl.sheen * cl.e_v * lift + cl.fuzz) * room;
        color += cl.through * env_diffuse(-n) * ao * 0.5 * env_on * occlusion;
    }
    if (mode == 41 || mode == 42) {
        let hue=.53+draw.look2.x+draw.look2.y*(in.color.g-.38)+.08*draw.look3.w;
        let charge=draw.look2.z*(1.+.72*draw.look3.z+.38*draw.look3.y);
        let pigment=sea_electric(hue);
        let arc=pow(max(0.,dot(r,normalize(vec3f(.84,.04,-.51)))),18.);
        var ocean=sea_reflector(r,in.world,draw.look1.y)*mix(vec3f(1.),vec3f(.47,.34,.83),draw.look2.w);
        ocean+=charge*(pigment*(.18+2.2*arc)+sea_electric(hue+.26)*.4)*pow(fres_raw,2.);
        ocean+=charge*.31*pigment*exp(-19.*abs(r.y+.22+.18*sin(r.x*5.+draw.look1.y)));
        let glass=mode==42 || in.color.r>.5;
        let cut=r.y+.21*r.x+.22*sin(r.z*4.+in.world.y*.32+draw.look1.y*.36);
        let streak=exp(-120.*abs(cut))+.28*exp(-56.*abs(cut-.069));
        ocean+=charge*(pigment+.09)*streak*2.8;
        let shine=mix(ocean,traced.rgb,.49*traced.a);
        if glass {
            let interior=sea_glass(v,n,in.world,in.uv,in.color.rgb,mode==42,draw.look1.y);
            var through=interior;
            if frame.taa.w>0. {
                let bent=refract(-v,n,.71);
                let hit=ssr_trace(in.world+bent*.38,-n,bent,0.04);
                through+=min(hit.rgb,vec3f(1.5))*.37*hit.a;
            }
            reflection=through+shine*(.24+.8*pow(fres_raw,3.));
            color*=.14;
        } else {
            reflection=mix(shine,reflection,.038)*spec_env;
        }
        reflection*=.24+.76*keyVisibility;
        reflection+=pigment*charge*(.007+.68*pow(fres_raw,5.));
    }
    color += reflection * occlusion * env_on;
    // Non-model draws (data room caps) tint their glow by the vertex colour
    // (0 = untinted); a model's vertex colour is its albedo, above.
    let tint = select(select(vec3f(1.),vec3f(0.),mode==45), in.color.rgb, mode < 0 && any(in.color != vec4f(0.0)));
    // Luminous polar strips use uv.y = -128. The impact parameter of
    // the viewing ray gives the optical path through a smaller hot sphere.
    let radiance = draw.emissive_metal.rgb * select(tint, tint*tint, panel);
    if (mode < 0 && abs(in.uv.y+128.) < .01 && in.uv.x > .09 && in.uv.x < .66) {
        let impact = max(0., 1.-n_v*n_v);
        let core = impact / (in.uv.x*in.uv.x);
        let depth = sqrt(max(0.,1.-core));
        let haze = exp(-4.7*impact);
        let hot = exp(-5.*core);
        let power = max(radiance.r,max(radiance.g,radiance.b));
        color = color*.36 + radiance*(.74*depth + .28*haze + .26*exp(-1.4*core))
              + vec3f(.44*power*hot) + glow;
    } else {
        color += radiance + glow;
    }
    if (mode == 41 || mode == 42) {
        let absorption=smoothstep(6.,37.,length(in.world-frame.cam_pos.xyz));
        let mist=mix(vec3f(.004,.046,.1),vec3f(.005,.001,.02),draw.look2.w);
        color=mix(color,mist,.79*absorption);
    }
    // A grazing mirror glint driven by a kick can overflow the half-float
    // bloom pyramid. Retain its hue with a soft shoulder above display white.
    if (mode == 41 || mode == 42 || mode == 45 || mode == 46) {
        let peak=max(max(color.r,color.g),color.b);
        let safePeak=min(peak,8.)+32.*(1.-exp(-max(0.,peak-8.)/32.));
        color*=safePeak/max(peak,1e-6);
    }
    // A fading floor fades out (over whatever is behind it: the backdrop
    // picture or black), past its radius nothing at all.
    var coverage = 1.0;
    if (draw.params.y > 0.0) {
        coverage = 1.0 - smoothstep(draw.params.y * 0.35, draw.params.y, length(in.world.xz));
        if (coverage < 0.003) { discard; }
    }

    var out: GOut;
    if (in.reflected.z > 0.) {
        color *= exp2(-.28 * in.reflected.z);
        n.y *= in.reflected.x;
    }
    out.color = vec4f(color, coverage);
    out.norm_rough = vec4f(n, rough);
    let cur = in.cur.xy / in.cur.w;
    let prev = in.prev.xy / in.prev.w;
    out.velocity = (cur - prev) * vec2f(0.5, -0.5);
    return out;
}
"#;

/// The cloth model in the mesh pass: one fabric's per-pixel terms from its
/// draw, and one spot light on it (finish.rs `CLOTH_WGSL` has the lobes).
const CLOTH_LIGHT_WGSL: &str = r#"
fn cloth_look(albedo: vec3f, n_v: f32, far: f32, aniso: f32) -> ClothLook {
    // Unresolved yarns keep a little more sheen and the warp's grain.
    let amount = draw.cloth1.x * (1.0 + 0.35 * far);
    // Fibres scatter the dye's hue far lighter than the body shows it.
    let dye = sqrt(max(albedo, vec3f(0.0)));
    let hue = dye / max(max(dye.r, max(dye.g, dye.b)), 1e-3);
    let fibre = mix(dye, hue, 0.5);
    let tint = select(draw.cloth0.rgb, 0.85 * hue, min(draw.cloth0.r, min(draw.cloth0.g, draw.cloth0.b)) < 0.0);
    let sheen = min(tint * amount, vec3f(1.0));
    let spread = clamp(draw.cloth0.w, 0.07, 1.0);
    let trans = clamp(draw.cloth1.y, 0.0, 1.0);
    let grazing = pow(1.0 - clamp(n_v, 0.0, 1.0), 3.0);
    let fuzz = clamp(draw.cloth1.z, 0.0, 1.0) * grazing;
    return ClothLook(sheen, spread, max(sheen.r, max(sheen.g, sheen.b)), cloth_sheen_e(n_v, spread), exp(cloth_sheen_ln_lambda(n_v, spread)),
        max(draw.cloth2.rgb, vec3f(0.0)) * albedo * trans, trans, clamp(draw.cloth1.w, 0.0, 1.0),
        fibre * fuzz, fuzz, clamp(aniso + 0.15 * far * (1.0 - abs(aniso)), -0.95, 0.95));
}

fn cloth_light(i: u32, world: vec3f, n: vec3f, v: vec3f, l: vec3f, raw_n_l: f32, f0: vec3f, albedo: vec3f, a: f32, t: vec3f, b: vec3f, n_v: f32, c: ClothLook) -> vec3f {
    let through = c.trans > 0.0 && raw_n_l < 0.0;
    if (raw_n_l <= -c.wrap && !through) { return vec3f(0.0); }
    // A light behind a translucent sheet is shadowed from its own side,
    // with one filtered tap: the weave spreads that light anyway.
    var radiance = spot_radiance(i, world, select(n, -n, through), select(12, 1, through));
    if (dot(radiance, vec3f(1.0)) <= 0.0) { return vec3f(0.0); }
    if (lights[i].pos.w >= 0.0 && raw_n_l > 0.02) {
        radiance *= contact_shadow(world, n, l);
    }
    let lv = l + v;
    let h = select(n, normalize(lv), dot(lv, lv) > 1e-8);
    let n_h = max(dot(n, h), 0.0);
    let f = fresnel(f0, max(dot(v, h), 0.0));
    var dist = d_ggx(n_h, a);
    if (c.aniso != 0.0) {
        dist = d_ggx_aniso(n_h, dot(t, h), dot(b, h), max(a * (1.0 + c.aniso), 0.002), max(a * (1.0 - c.aniso), 0.002));
    }
    let n_l = max(raw_n_l, 0.0);
    let spec = f * dist * v_smith(n_v, max(n_l, 1e-4), a) * step(0.0, raw_n_l);
    let diffuse = (vec3f(1.0) - f) * albedo / PI;
    // Ray-Wave Hybrid cloth fiber interference (phase-coherent grazing sheen across twisted plies).
    let th = dot(t, h);
    let bh = dot(b, h);
    let graze = pow(1.0 - clamp(n_v, 0.0, 1.0), 2.2) * (0.25 + 0.75 * n_l);
    let opd = (abs(th) * 1.45 + abs(bh) * 0.65 + (1.0 - n_h) * 2.1) * 4.2;
    let wave_rgb = 0.5 + 0.5 * cos(vec3f(opd * 1.0, opd * 1.18 + 1.05, opd * 1.42 + 2.1));
    let ray_wave = mix(vec3f(1.0), 0.72 + 0.56 * wave_rgb, clamp(abs(c.aniso) * 0.85 + 0.25, 0.0, 0.9))
        * c.sheen * graze * (0.14 + 0.18 * (1.0 - c.spread)) * step(0.0, raw_n_l);
    return radiance * (cloth_front(c, diffuse, spec, raw_n_l, n_v, n_h) + cloth_back(c, raw_n_l, dot(v, -l)) + ray_wave);
}
"#;

/// The mesh pass's own WGSL (with Map Blocks, SSR, clustered lighting and finishes).
fn mesh_shader_body() -> String {
    format!("{}{}{}{}{}{}{}{}{}{}{}{}{MESH_SHADER}", include_str!("textile.wgsl"), include_str!("pelagic.wgsl"), super::blocks::SURFACE_FNS, super::ssr::SSR_WGSL, super::lighting::LIGHTING_WGSL, super::gtao::GTAO_WGSL, super::ltc_lights::LTC_WGSL, super::finish::FINISH_WGSL, super::finish::CLOTH_WGSL, super::hair::HAIR_WGSL, super::material_layers::MATERIAL_LAYERS_WGSL, CLOTH_LIGHT_WGSL)
}

/// The switch that turns the cloth model on for a draw.
const CLOTH_SWITCH: &str = "let cloth_on = draw.cloth1.x > 0.0;";

/// A pass body with the cloth model compiled out: every surface but cloth.
fn without_cloth(body: &str) -> String {
    assert!(body.contains(CLOTH_SWITCH), "mesh shader changed: {CLOTH_SWITCH}");
    body.replace(CLOTH_SWITCH, "let cloth_on = false;")
}

/// The look a draw takes the lean mesh pipeline for: plain materials (no
/// model look) and the Map Blocks surface.
pub(crate) fn lean_look(look: Option<&ModelLook>) -> bool {
    look.is_none_or(|l| l.mode == super::blocks::LOOK_MODE)
}

/// Test switch: draw without the depth prepass (A/B benches).
#[cfg(test)]
pub(crate) static PREPASS_OFF: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// A draw the depth prepass takes: lean, opaque (no fading floor), drawn
/// on screen (not shadow only), so the shading pass never discards it.
pub(crate) fn prepassed(draw: &MeshDraw) -> bool {
    lean_look(draw.look.as_ref()) && draw.material.fade <= 0.0 && !draw.material.finish.shadow_only
}

/// A draw without the layered finishes (sheen, anisotropy, thin film,
/// subsurface, cloth): the bare mesh pipeline, which compiles them out.
pub(crate) fn bare_finish(material: &Material) -> bool {
    let f = &material.finish;
    f.sheen <= 0.0
        && f.anisotropy == 0.0
        && f.iridescence <= 0.0
        && f.sss <= 0.0
        && f.cloth <= 0.0
        && f.glitter <= 0.0
        && f.diffraction <= 0.0
        && f.hair <= 0.0
        && (f.growth_mode == 0 || f.growth_amount <= 0.0)
        && f.pom_scale <= 0.0
}

/// A draw in the cloth model (`CLOTH_WGSL`): the lean pass with it compiled in.
pub(crate) fn cloth_finish(material: &Material) -> bool {
    material.finish.cloth > 0.0
}

/// The lean body without the layered finishes (`bare_finish` draws).
fn bare_mesh_body(lean: &str) -> String {
    let swaps = [
        ("let sheen = draw.params.z * (1.0 - metal);", "let sheen = 0.0;"),
        ("let aniso = clamp(draw.finish0.w, -0.95, 0.95);", "let aniso = 0.0;"),
        ("let irid = clamp(draw.finish0.x, 0.0, 1.0);", "let irid = 0.0;"),
        ("let sss = clamp(draw.finish1.y, 0.0, 1.0);", "let sss = 0.0;"),
    ];
    let mut out = lean.to_string();
    for (from, to) in swaps {
        assert!(out.contains(from), "mesh shader changed: {from}");
        out = out.replace(from, to);
    }
    out
}

/// The mesh pass for plain materials and Map Blocks only: every other
/// model look's branch is compiled out (`mode == N` reads `false`), so the
/// shader the GPU runs for the common surfaces needs far fewer registers
/// than the whole look library and keeps more pixels in flight. Same
/// picture: those branches never run for these draws.
fn lean_mesh_body(full: &str) -> String {
    let keep = super::blocks::LOOK_MODE as i64;
    let bytes = full.as_bytes();
    let mut out = String::with_capacity(full.len());
    let mut i = 0;
    while i < bytes.len() {
        let ident_before = i > 0 && (bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_' || bytes[i - 1] == b'.');
        if !ident_before && full[i..].starts_with("mode") {
            let rest = &full[i + 4..];
            let trimmed = rest.trim_start();
            let ops = ["==", "<=", ">=", "<", ">"];
            if let Some(op) = ops.iter().find(|op| trimmed.starts_with(**op)) {
                let after = trimmed[op.len()..].trim_start();
                let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
                let next = after[digits.len()..].chars().next();
                if !digits.is_empty() && !next.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.') {
                    let n: i64 = digits.parse().unwrap();
                    let consumed = 4 + (rest.len() - after.len()) + digits.len();
                    // Over the values a lean draw can take (-1 or `keep`).
                    let holds = |m: i64| match *op { "==" => m == n, "<=" => m <= n, ">=" => m >= n, "<" => m < n, _ => m > n };
                    let text = match (holds(-1), holds(keep)) {
                        (true, true) => "true".to_string(),
                        (false, false) => "false".to_string(),
                        (true, false) => format!("(mode != {keep})"),
                        (false, true) => format!("(mode == {keep})"),
                    };
                    out.push_str(&text);
                    i += consumed;
                    continue;
                }
            }
        }
        let ch = full[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// The whole mesh pass as compiled, for validation tests.
#[cfg(test)]
pub(crate) fn mesh_shader_source() -> String {
    format!("{FRAME_PRELUDE}{LIGHT_FNS}{DRAW_STRUCT}{}", mesh_shader_body())
}

#[cfg(test)]
pub(crate) fn lean_mesh_shader_source() -> String {
    format!("{FRAME_PRELUDE}{LIGHT_FNS}{DRAW_STRUCT}{}", without_cloth(&lean_mesh_body(&mesh_shader_body())))
}

#[cfg(test)]
pub(crate) fn bare_mesh_shader_source() -> String {
    format!("{FRAME_PRELUDE}{LIGHT_FNS}{DRAW_STRUCT}{}", bare_mesh_body(&without_cloth(&lean_mesh_body(&mesh_shader_body()))))
}

#[cfg(test)]
pub(crate) fn cloth_mesh_shader_source() -> String {
    format!("{FRAME_PRELUDE}{LIGHT_FNS}{DRAW_STRUCT}{}", lean_mesh_body(&mesh_shader_body()))
}

const SHADOW_SHADER: &str = r#"
@group(0) @binding(0) var<uniform> light_view_proj: mat4x4f;
@group(1) @binding(0) var<uniform> draw: Draw;

@vertex
fn vs_shadow(@location(0) position: vec3f, @location(1) normal: vec3f) -> @builtin(position) vec4f {
    return light_view_proj * (draw.model * vec4f(position, 1.0));
}
"#;

const PARTICLE_SHADER: &str = r#"
@group(1) @binding(0) var<storage, read> particles: array<Particle>;

// pos_size: world position, radius (m). color: rgb, w > 0 = dust lit by the
// spots (rgb is its albedo), w <= 0 = emissive (rgb is radiance).
struct Particle { pos_size: vec4f, color: vec4f };

struct VsOut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) color: vec3f,
};

@vertex
fn vs_particle(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> VsOut {
    let p = particles[i];
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];
    let right = vec3f(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
    let up = vec3f(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
    // Never smaller than ~1.5 pixels: sub-pixel grains alias into sparkle.
    let dist = length(p.pos_size.xyz - frame.cam_pos.xyz);
    let pixel = dist * 2.0 / (frame.proj[1][1] * frame.cam_params.z);
    let radius = max(p.pos_size.w, pixel * 1.5);
    let fade = p.pos_size.w / radius;
    let world = p.pos_size.xyz + (right * corner.x + up * corner.y) * radius;
    var out: VsOut;
    out.clip = frame.view_proj * vec4f(world, 1.0);
    out.uv = corner;
    var color = p.color.rgb;
    if (p.color.w > 0.0) {
        // Forward-scattering dust: lit where the beams and shadows allow.
        let v = normalize(frame.cam_pos.xyz - p.pos_size.xyz);
        var lit = vec3f(0.0);
        for (var k = 0u; k < light_count(); k++) {
            let l = normalize(lights[k].pos.xyz - p.pos_size.xyz);
            let phase = henyey_greenstein(dot(-l, -v), 0.55);
            lit += spot_radiance(k, p.pos_size.xyz, l, 1) * phase;
        }
        color = p.color.rgb * lit * 1.6;
    }
    out.color = color * fade * fade;
    return out;
}

struct POut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

@fragment
fn fs_particle(in: VsOut) -> POut {
    let r2 = dot(in.uv, in.uv);
    if (r2 > 1.0) { discard; }
    let falloff = exp(-r2 * 3.5);
    var out: POut;
    out.color = vec4f(in.color * falloff, 0.0);
    out.norm_rough = vec4f(0.0);
    out.velocity = vec2f(0.0);
    return out;
}
"#;

/// Data sculpture marks: grain, shaded pearls or ribbon streaks
/// (`data_sculpture.rs` writes them; additive like the particles).
const SCULPT_MARK_SHADER: &str = r#"
@group(1) @binding(0) var<storage, read> marks: array<Mark>;

// pos_size: world position, radius (m). color: radiance. vel_style: world
// velocity (m/s), style (0 grain, 1 pearl, 2 ribbon; ribbon length in the
// fraction: style 2.xx = length 0.xx s scaled by 4).
struct Mark { pos_size: vec4f, color: vec4f, vel_style: vec4f };

struct VsOut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) color: vec3f,
    @location(2) @interpolate(flat) style: f32,
    @location(3) @interpolate(flat) value: vec2f,
};

@vertex
fn vs_sculpt(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> VsOut {
    let m = marks[i];
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];
    let right = vec3f(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
    let up = vec3f(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
    let p = m.pos_size.xyz;
    let dist = length(p - frame.cam_pos.xyz);
    let pixel = dist * 2.0 / (frame.proj[1][1] * frame.cam_params.z);
    let radius = max(m.pos_size.w, pixel * 1.2);
    let fade = m.pos_size.w / radius;
    let style = floor(m.vel_style.w);
    var world = p + (right * corner.x + up * corner.y) * radius;
    var uv = corner;
    if (style > 4.5) {
        // Tracking box / crosshair: a square billboard, exactly its size.
        world = p + (right * corner.x + up * corner.y) * m.pos_size.w;
    } else if (style > 3.5) {
        // A label: a wide billboard of digits, `radius` tall.
        let h = m.pos_size.w;
        world = p + right * corner.x * h * 2.6 + up * corner.y * h * 0.5;
        uv = vec2f(corner.x * 5.2, corner.y);
    } else if (style > 2.5) {
        // A filament: a hairline from the particle to its neighbour.
        let off = m.vel_style.xyz;
        let view_dir = normalize(frame.cam_pos.xyz - p);
        var side = cross(off, view_dir);
        if (length(side) < 1e-6) { side = right; }
        side = normalize(side) * pixel * 0.7;
        world = p + off * (corner.y * 0.5 + 0.5) + side * corner.x;
    } else if (style > 1.5) {
        // A ribbon along the motion: from where it was to where it goes.
        let len = fract(m.vel_style.w) * 4.0;
        let vel = m.vel_style.xyz;
        let span = vel * len;
        let view_dir = normalize(frame.cam_pos.xyz - p);
        var axis = span;
        if (length(axis) < radius * 0.5) { axis = right * radius * 0.5; }
        let side = normalize(cross(axis, view_dir)) * radius;
        world = p + axis * (corner.y * 0.5 - 0.5) + side * corner.x;
    }
    var out: VsOut;
    out.clip = frame.view_proj * vec4f(world, 1.0);
    out.uv = uv;
    out.color = m.color.rgb * select(fade * fade, 1.0, style > 2.5);
    out.style = style;
    out.value = m.vel_style.xy;
    return out;
}

// Seven-segment digits with rounded ends, for the value labels.
fn seg(p: vec2f, a: vec2f, b: vec2f) -> f32 {
    let pa = p - a;
    let ba = b - a;
    let h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
}

fn digit_dist(p: vec2f, d: i32) -> f32 {
    var m = 0;
    switch d {
        case 0: { m = 63; } case 1: { m = 6; } case 2: { m = 91; } case 3: { m = 79; } case 4: { m = 102; }
        case 5: { m = 109; } case 6: { m = 125; } case 7: { m = 7; } case 8: { m = 127; } case 9: { m = 111; }
        default: { m = 64; }
    }
    var r = 1e3;
    let tl = vec2f(0.0, 2.0); let tr = vec2f(1.0, 2.0); let ml = vec2f(0.0, 1.0); let mr = vec2f(1.0, 1.0); let bl = vec2f(0.0, 0.0); let br = vec2f(1.0, 0.0);
    if ((m & 1) != 0) { r = min(r, seg(p, tl, tr)); }
    if ((m & 2) != 0) { r = min(r, seg(p, tr, mr)); }
    if ((m & 4) != 0) { r = min(r, seg(p, mr, br)); }
    if ((m & 8) != 0) { r = min(r, seg(p, bl, br)); }
    if ((m & 16) != 0) { r = min(r, seg(p, ml, bl)); }
    if ((m & 32) != 0) { r = min(r, seg(p, tl, ml)); }
    if ((m & 64) != 0) { r = min(r, seg(p, ml, mr)); }
    return r;
}

// Distance to `v` written left-aligned from x = 0, digits 2 tall.
fn number_dist(p: vec2f, v: f32, dec: i32) -> f32 {
    var r = 1e3;
    var scale = 1.0;
    if (dec == 1) { scale = 10.0; }
    if (dec >= 2) { scale = 100.0; }
    var n = floor(abs(v) * scale + 0.5);
    var count = 1;
    var t = n;
    for (var k = 0; k < 8; k++) { if (t >= 10.0) { t = floor(t / 10.0); count += 1; } }
    count = max(count, dec + 1);
    var width = f32(count) * 1.55 + select(0.0, 0.55, dec > 0) + select(0.0, 1.55, v < 0.0);
    var x = width;
    for (var k = 0; k < 9; k++) {
        if (k >= count) { break; }
        if (k > 0 && k == dec) {
            x -= 0.55;
            r = min(r, length(p - vec2f(x + 0.2, 0.0)) - 0.06);
        }
        x -= 1.55;
        r = min(r, digit_dist(p - vec2f(x, 0.0), i32(n % 10.0)));
        n = floor(n / 10.0);
    }
    if (v < 0.0) {
        x -= 1.55;
        r = min(r, digit_dist(p - vec2f(x, 0.0), 10));
    }
    return r;
}

struct POut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

@fragment
fn fs_sculpt(in: VsOut) -> POut {
    var c = vec3f(0.0);
    let px = fwidth(in.uv.x) * 1.2;
    if (in.style > 5.5) {
        // Crosshair: a ring, four ticks and a centre gap.
        let r = length(in.uv);
        let ring = smoothstep(px * 1.5, 0.0, abs(r - 0.7));
        let cross_h = smoothstep(px * 1.2, 0.0, abs(in.uv.y)) * step(0.25, abs(in.uv.x)) * step(abs(in.uv.x), 0.98);
        let cross_v = smoothstep(px * 1.2, 0.0, abs(in.uv.x)) * step(0.25, abs(in.uv.y)) * step(abs(in.uv.y), 0.98);
        let a = max(ring, max(cross_h, cross_v));
        if (a < 0.01) { discard; }
        c = in.color * a;
    } else if (in.style > 4.5) {
        // Tracking box: corner brackets.
        let q = abs(in.uv);
        let edge = max(q.x, q.y);
        let onb = smoothstep(px * 1.5, 0.0, abs(edge - 0.92));
        let corner = step(0.55, min(q.x, q.y) + 0.0) + step(0.62, q.x) * step(0.62, q.y);
        let br = onb * step(0.6, max(q.x, q.y)) * step(0.5, min(q.x, q.y) * 1.0 + step(0.6, min(q.x, q.y)));
        let a = onb * clamp(step(0.62, q.x) * step(0.62, q.y) + step(0.9, max(q.x, q.y)) * step(0.62, min(q.x, q.y)), 0.0, 1.0);
        let dot_c = smoothstep(0.08, 0.04, length(in.uv));
        let alpha = max(a, dot_c) + 0.0 * (corner + br);
        if (alpha < 0.01) { discard; }
        c = in.color * alpha;
    } else if (in.style > 3.5) {
        // The label: digits 2 units tall across the billboard.
        let p = vec2f(in.uv.x + 5.2, in.uv.y + 1.0) * vec2f(1.0, 1.0) - vec2f(0.6, 0.0);
        let d = number_dist(p, in.value.x, i32(in.value.y + 0.5));
        let ink = smoothstep(0.2, 0.1, d);
        c = in.color * (ink + exp(-max(d - 0.15, 0.0) * 6.0) * 0.25);
        if (max(c.r, max(c.g, c.b)) < 1e-5) { discard; }
    } else if (in.style > 2.5) {
        c = in.color * exp(-in.uv.x * in.uv.x * 2.0);
    } else if (in.style > 1.5) {
        // Ribbon: soft across, brightest at the head, tapering to the tail.
        let across = exp(-in.uv.x * in.uv.x * 3.0);
        let along = (in.uv.y + 1.0) * 0.5;
        c = in.color * across * (0.25 + 0.75 * along * along) * smoothstep(1.0, 0.85, in.uv.y);
    } else if (in.style > 0.5) {
        // Pearl: a lit sphere with a key, a rim and a highlight.
        let r2 = dot(in.uv, in.uv);
        if (r2 > 1.0) { discard; }
        let n = vec3f(in.uv.x, in.uv.y, sqrt(1.0 - r2));
        let l = normalize(vec3f(-0.45, 0.6, 0.65));
        let diffuse = max(dot(n, l), 0.0);
        let spec = pow(max(dot(reflect(-l, n), vec3f(0.0, 0.0, 1.0)), 0.0), 28.0);
        let rim = pow(1.0 - n.z, 2.5);
        let edge = smoothstep(1.0, 0.86, sqrt(r2));
        c = (in.color * (0.18 + 0.85 * diffuse + 0.6 * rim) + vec3f(spec) * max(in.color.r, max(in.color.g, in.color.b)) * 1.5) * edge;
    } else {
        let r2 = dot(in.uv, in.uv);
        if (r2 > 1.0) { discard; }
        c = in.color * exp(-r2 * 3.5);
    }
    var out: POut;
    out.color = vec4f(c, 0.0);
    out.norm_rough = vec4f(0.0);
    out.velocity = vec2f(0.0);
    return out;
}
"#;

/// Particle record: world position + radius, colour + mode (see shader).
#[repr(C)]
#[derive(Clone, Copy, Debug, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct Particle {
    pub(crate) pos_size: [f32; 4],
    pub(crate) color: [f32; 4],
}

/// The bind group 0 every lit pass uses (see `LIGHT_FNS`): frame uniforms,
/// the shadow array and its comparison sampler, the lights, the
/// environment's radiance and irradiance and their sampler.
pub(crate) fn lit_frame_layout(device: &wgpu::Device) -> wgpu::BindGroupLayout {
    let visibility = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT | wgpu::ShaderStages::COMPUTE;
    let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility, ty, count: None };
    let float = |view_dimension| wgpu::BindingType::Texture {
        sample_type: wgpu::TextureSampleType::Float { filterable: true },
        view_dimension,
        multisampled: false,
    };
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("Forge Lit Frame Layout"),
        entries: &[
            uniform_layout_entry(0, visibility),
            entry(
                1,
                wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Depth,
                    view_dimension: wgpu::TextureViewDimension::D2Array,
                    multisampled: false,
                },
            ),
            entry(2, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison)),
            entry(
                3,
                wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Storage { read_only: true },
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
            ),
            entry(4, float(wgpu::TextureViewDimension::D2)),
            entry(5, float(wgpu::TextureViewDimension::D2)),
            entry(6, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
            // Live gobo pictures, one array for every spot (gobo.rs).
            entry(7, float(wgpu::TextureViewDimension::D2Array)),
            // Caustic maps, one layer per shadow layer (caustics.rs).
            entry(8, float(wgpu::TextureViewDimension::D2Array)),
            // Frustum-clustered light bitmasks (16x12x8 packed as 384 vec4u, lighting.rs).
            uniform_layout_entry(9, wgpu::ShaderStages::FRAGMENT),
            // Last frame's ambient occlusion and bent normals (gtao.rs).
            entry(10, float(wgpu::TextureViewDimension::D2)),
            // And the light it bounced (gtao.rs, High and above).
            entry(11, float(wgpu::TextureViewDimension::D2)),
            // Analytical LTC area lights uniform block (ltc_lights.rs).
            uniform_layout_entry(12, visibility),
            // IES photometric profile lookup atlas (ies_profiles.rs).
            entry(13, float(wgpu::TextureViewDimension::D2)),
            // LTC inverse-matrix & BRDF amplitude 2D-array LUT (ltc_lights.rs).
            entry(14, float(wgpu::TextureViewDimension::D2Array)),
        ],
    })
}

struct Pose {
    source: wgpu::Buffer,
    indices: wgpu::Buffer,
    count: u32,
    generation: u64,
    model: super::camera::Mat4,
    previous: wgpu::Buffer,
}

fn pose_matches_key(
    same_buffers: bool,
    pose_count: u32,
    pose_gen: u64,
    draw_count: u32,
    draw_gen: u64,
) -> bool {
    same_buffers && pose_count == draw_count && pose_gen == draw_gen
}

impl Pose {
    fn matches(&self, draw: &MeshDraw) -> bool {
        pose_matches_key(
            self.source == draw.mesh.vertices && self.indices == draw.mesh.indices,
            self.count,
            self.generation,
            draw.mesh.index_count,
            draw.mesh.generation,
        )
    }
}

pub(crate) struct GeometryPasses {
    pub(super) film: Option<wgpu::Buffer>,
    dry: wgpu::Buffer,
    poses: Vec<Pose>,
    mesh: wgpu::RenderPipeline,
    /// Plain materials and Map Blocks (`lean_mesh_body`).
    mesh_lean: wgpu::RenderPipeline,
    /// The lean pass without the layered finishes (`bare_mesh_body`).
    mesh_bare: wgpu::RenderPipeline,
    /// The same two after the depth prepass (`encode_prepass`), and the prepass.
    mesh_lean_eq: wgpu::RenderPipeline,
    mesh_bare_eq: wgpu::RenderPipeline,
    /// The lean pass with the cloth model, before and after the prepass.
    mesh_cloth: wgpu::RenderPipeline,
    mesh_cloth_eq: wgpu::RenderPipeline,
    prepass: wgpu::RenderPipeline,
    shadow: wgpu::RenderPipeline,
    particles: wgpu::RenderPipeline,
    sculpt_marks: wgpu::RenderPipeline,
    draw_layout: wgpu::BindGroupLayout,
    particle_layout: wgpu::BindGroupLayout,
    shadow_frame_layout: wgpu::BindGroupLayout,
    /// What a draw without a texture binds (unused unless it has one).
    white: wgpu::TextureView,
    pub(super) facade: Option<(wgpu::TextureView, [f32; 4], f32, f32)>,
    base_sampler: wgpu::Sampler,
    /// Reflection inputs when off (1x1 picture, 1x1 depth).
    ssr_none: (wgpu::TextureView, wgpu::TextureView),
    ssr: Option<(wgpu::TextureView, wgpu::TextureView)>,
    /// One uniform buffer per draw slot, reused frame to frame (a frame
    /// writes them before its one submit, like the frame uniforms).
    draw_uniforms: std::cell::RefCell<Vec<wgpu::Buffer>>,
}

impl GeometryPasses {
    pub(crate) fn new(device: &wgpu::Device, frame_layout: &wgpu::BindGroupLayout) -> Self {
        let draw_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Draw Layout"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 6, visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None },
                    count: None,
                },
                uniform_layout_entry(0, wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                // Reflections: last frame's picture and its depth pyramid.
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
            ],
        });
        let white = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge White"),
            size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let white = white.create_view(&Default::default());
        let base_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Base Colour"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let particle_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Particle Layout"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Storage { read_only: true },
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let shadow_frame_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Shadow Frame Layout"),
            entries: &[uniform_layout_entry(0, wgpu::ShaderStages::VERTEX)],
        });
        let module = |label: &str, body: &str| {
            // The shadow pass binds only the light's matrix at group 0.
            let prelude = if body.contains("vs_shadow") { String::new() } else { format!("{FRAME_PRELUDE}{LIGHT_FNS}") };
            device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(label),
                source: wgpu::ShaderSource::Wgsl(format!("{prelude}{DRAW_STRUCT}{body}").into()),
            })
        };
        let gbuffer_targets = |blend: Option<wgpu::BlendState>, all: bool| {
            let mask = if all { wgpu::ColorWrites::ALL } else { wgpu::ColorWrites::empty() };
            [
                Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend, write_mask: wgpu::ColorWrites::ALL }),
                Some(wgpu::ColorTargetState { format: NORMAL_FORMAT, blend: None, write_mask: mask }),
                Some(wgpu::ColorTargetState { format: VELOCITY_FORMAT, blend: None, write_mask: mask }),
            ]
        };
        let depth = |write: bool, compare| {
            Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(write),
                depth_compare: Some(compare),
                stencil: Default::default(),
                bias: Default::default(),
            })
        };

        let mesh_module = module("Forge Mesh", &mesh_shader_body());
        let mesh_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(frame_layout), Some(&draw_layout)],
            immediate_size: 0,
        });
        // Alpha over: every surface writes 1 but a fading floor's rim.
        let opaque = gbuffer_targets(Some(wgpu::BlendState::ALPHA_BLENDING), true);
        let mesh_pipeline = |label: &str, module: &wgpu::ShaderModule, compare: wgpu::CompareFunction, shade: bool| device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(label),
            layout: Some(&mesh_layout),
            vertex: wgpu::VertexState {
                module,
                entry_point: Some("vs_mesh"),
                compilation_options: Default::default(),
                buffers: &[Some(VERTEX_LAYOUT), Some(wgpu::VertexBufferLayout {
                    array_stride: VERTEX_BYTES,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &[wgpu::VertexAttribute {
                        format: wgpu::VertexFormat::Float32x3, offset: 0, shader_location: 4,
                    }],
                })],
            },
            primitive: wgpu::PrimitiveState { cull_mode: None, ..Default::default() },
            depth_stencil: depth(true, compare),
            multisample: Default::default(),
            fragment: shade.then(|| wgpu::FragmentState {
                module,
                entry_point: Some("fs_mesh"),
                compilation_options: Default::default(),
                targets: &opaque,
            }),
            multiview_mask: None,
            cache: None,
        });
        use wgpu::CompareFunction::{Less, LessEqual};
        let mesh = mesh_pipeline("Forge Mesh", &mesh_module, Less, true);
        let cloth_body = lean_mesh_body(&mesh_shader_body());
        let lean_body = without_cloth(&cloth_body);
        let lean_module = module("Forge Mesh Lean", &lean_body);
        let mesh_lean = mesh_pipeline("Forge Mesh Lean", &lean_module, Less, true);
        let bare_module = module("Forge Mesh Bare", &bare_mesh_body(&lean_body));
        let mesh_bare = mesh_pipeline("Forge Mesh Bare", &bare_module, Less, true);
        // After the depth prepass: only the nearest surface passes (equal depth).
        let mesh_lean_eq = mesh_pipeline("Forge Mesh Lean Prepassed", &lean_module, LessEqual, true);
        let mesh_bare_eq = mesh_pipeline("Forge Mesh Bare Prepassed", &bare_module, LessEqual, true);
        let cloth_module = module("Forge Mesh Cloth", &cloth_body);
        let mesh_cloth = mesh_pipeline("Forge Mesh Cloth", &cloth_module, Less, true);
        let mesh_cloth_eq = mesh_pipeline("Forge Mesh Cloth Prepassed", &cloth_module, LessEqual, true);
        let prepass = mesh_pipeline("Forge Depth Prepass", &bare_module, Less, false);

        let shadow_module = module("Forge Shadow", SHADOW_SHADER);
        let shadow_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&shadow_frame_layout), Some(&draw_layout)],
            immediate_size: 0,
        });
        let shadow = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Shadow"),
            layout: Some(&shadow_layout),
            vertex: wgpu::VertexState {
                module: &shadow_module,
                entry_point: Some("vs_shadow"),
                compilation_options: Default::default(),
                buffers: &[Some(VERTEX_LAYOUT)],
            },
            primitive: Default::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias: wgpu::DepthBiasState { constant: 2, slope_scale: 2.0, clamp: 0.0 },
            }),
            multisample: Default::default(),
            fragment: None,
            multiview_mask: None,
            cache: None,
        });

        let particle_module = module("Forge Particles", PARTICLE_SHADER);
        let particle_pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(frame_layout), Some(&particle_layout)],
            immediate_size: 0,
        });
        let additive = wgpu::BlendState {
            color: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::One,
                dst_factor: wgpu::BlendFactor::One,
                operation: wgpu::BlendOperation::Add,
            },
            alpha: wgpu::BlendComponent::OVER,
        };
        let particle_targets = gbuffer_targets(Some(additive), false);
        let particles = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Particles"),
            layout: Some(&particle_pipeline_layout),
            vertex: wgpu::VertexState {
                module: &particle_module,
                entry_point: Some("vs_particle"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleStrip, ..Default::default() },
            depth_stencil: depth(false, wgpu::CompareFunction::LessEqual),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &particle_module,
                entry_point: Some("fs_particle"),
                compilation_options: Default::default(),
                targets: &particle_targets,
            }),
            multiview_mask: None,
            cache: None,
        });
        let sculpt_module = module("Forge Sculpture Marks", SCULPT_MARK_SHADER);
        let sculpt_marks = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Sculpture Marks"),
            layout: Some(&particle_pipeline_layout),
            vertex: wgpu::VertexState {
                module: &sculpt_module,
                entry_point: Some("vs_sculpt"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleStrip, ..Default::default() },
            depth_stencil: depth(false, wgpu::CompareFunction::LessEqual),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &sculpt_module,
                entry_point: Some("fs_sculpt"),
                compilation_options: Default::default(),
                targets: &particle_targets,
            }),
            multiview_mask: None,
            cache: None,
        });
        let (_, ssr_none) = super::ssr::placeholder(device);
        let hiz_none = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("Forge HiZ Placeholder"),
                size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::R32Float,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        let dry = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Dry surface"), size: 16, usage: wgpu::BufferUsages::STORAGE, mapped_at_creation: false,
        });
        Self { film: None, dry, facade: None, poses: Vec::new(), mesh, mesh_lean, mesh_bare, mesh_lean_eq, mesh_bare_eq, mesh_cloth, mesh_cloth_eq, prepass, shadow, particles, sculpt_marks, draw_layout, particle_layout, shadow_frame_layout, white, base_sampler, ssr_none: (ssr_none, hiz_none), ssr: None, draw_uniforms: Default::default() }
    }

    /// What this frame's reflections read: last frame's picture and depth
    /// pyramid (none: the placeholders, and `frame.taa.w` stays 0).
    pub(crate) fn set_ssr_inputs(&mut self, inputs: Option<(wgpu::TextureView, wgpu::TextureView)>) {
        self.ssr = inputs;
    }

    /// Last frame's depth without its picture (contact shadows with
    /// reflections off).
    pub(crate) fn set_depth_only_input(&mut self, depth: wgpu::TextureView) {
        self.ssr = Some((self.ssr_none.0.clone(), depth));
    }

    pub(super) fn prepare_motion(&mut self, draws: &[MeshDraw], reset: bool) -> bool {
        self.poses.retain(|pose| !reset && draws.iter().any(|draw| pose.matches(draw)));
        !self.poses.is_empty()
    }

    pub(crate) fn pose_memory_bytes(&self) -> u64 {
        self.poses.iter().map(|p| p.previous.size()).sum()
    }

    // Record only after the last surface pass has consumed the old pose.
    // Buffer identity + topology generation survive reordering while rejecting
    // in-place same-size topology swaps. New or resized meshes start still.
    pub(super) fn snapshot(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, draws: &[MeshDraw]) {
        let mut budget = 64 * 1024 * 1024u64;
        let mut old = std::mem::take(&mut self.poses);
        for draw in draws {
            let source = &draw.mesh.vertices;
            let bytes = source.size();
            if !source.usage().contains(wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC)
                || bytes > budget || draw.mesh.index_count == 0 {
                continue;
            }
            budget -= bytes;
            let previous = match old.iter().position(|pose| pose.matches(draw)) {
                Some(i) => old.swap_remove(i).previous,
                None => device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("Forge previous pose"), size: bytes,
                    usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::VERTEX,
                    mapped_at_creation: false,
                }),
            };
            encoder.copy_buffer_to_buffer(source, 0, &previous, 0, bytes);
            self.poses.push(Pose { source: source.clone(), indices: draw.mesh.indices.clone(),
                count: draw.mesh.index_count, generation: draw.mesh.generation, model: draw.model, previous });
        }
    }

    /// Draw `slot`'s group: its uniforms written into the slot's buffer,
    /// the group itself made once per set of resources.
    pub(crate) fn draw_bind_group(&self, device: &wgpu::Device, queue: &wgpu::Queue, slot: usize, draw: &MeshDraw) -> wgpu::BindGroup {
        let mut uniforms = DrawUniforms::new(draw);
        if let Some((_, rect, amount, emission)) = &self.facade {
            uniforms.facade_rect = *rect;
            uniforms.facade_params = [*amount, *emission, 0.0, 0.0];
        }
        if let Some(pose) = self.poses.iter().find(|p| p.matches(draw)) {
            uniforms.prev_model = pose.model;
        }
        let buffer = {
            let mut pool = self.draw_uniforms.borrow_mut();
            while pool.len() <= slot {
                pool.push(device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("Forge Draw Uniforms"),
                    size: std::mem::size_of::<DrawUniforms>() as u64,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                }));
            }
            pool[slot].clone()
        };
        queue.write_buffer(&buffer, 0, bytemuck::bytes_of(&uniforms));
        let ssr = self.ssr.as_ref().unwrap_or(&self.ssr_none);
        crate::gpu_object_cache::bind_group(device, None, &self.draw_layout, &[
            wgpu::BindGroupEntry { binding: 6, resource: self.film.as_ref().unwrap_or(&self.dry).as_entire_binding() },
            wgpu::BindGroupEntry { binding: 0, resource: buffer.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(draw.texture.unwrap_or(&self.white)) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&self.base_sampler) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&ssr.0) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&ssr.1) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(self.facade.as_ref().map_or(&self.white, |f| &f.0)) },
        ])
    }

    /// The layout of a shadow pass's group 0 (other producers' shadows).
    pub(crate) fn shadow_frame_layout(&self) -> &wgpu::BindGroupLayout {
        &self.shadow_frame_layout
    }

    /// Group 0 of a shadow pass: the light's view-projection uniform.
    pub(crate) fn shadow_frame_group(&self, device: &wgpu::Device, light_view_proj: &wgpu::Buffer) -> wgpu::BindGroup {
        crate::gpu_object_cache::bind_group(device, None, &self.shadow_frame_layout, &[wgpu::BindGroupEntry { binding: 0, resource: light_view_proj.as_entire_binding() }])
    }

    pub(crate) fn particle_bind_group(&self, device: &wgpu::Device, particles: &wgpu::Buffer) -> wgpu::BindGroup {
        crate::gpu_object_cache::bind_group(device, None, &self.particle_layout, &[wgpu::BindGroupEntry { binding: 0, resource: particles.as_entire_binding() }])
    }

    /// Depth of every shadow-casting mesh from one light, into its layer.
    pub(crate) fn encode_shadows(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        shadow_view: &wgpu::TextureView,
        frame_group: &wgpu::BindGroup,
        draws: &[(&MeshDraw, wgpu::BindGroup)],
    ) {
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Light Shadow"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: shadow_view,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: crate::pass_timing::render_writes(&crate::pass_timing::slot("forge-shadow")),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.shadow);
        pass.set_bind_group(0, frame_group, &[]);
        for (draw, group) in draws.iter().filter(|(draw, _)| draw.casts_shadow) {
            pass.set_bind_group(1, group, &[]);
            pass.set_vertex_buffer(0, draw.mesh.vertices.slice(..));
            pass.set_index_buffer(draw.mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..draw.mesh.index_count, 0, 0..1);
        }
    }

    /// Opaque meshes, then particles over them (depth-tested, additive).
    pub(crate) fn encode_geometry(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        targets: &FrameTargets,
        frame_group: &wgpu::BindGroup,
        draws: &[(&MeshDraw, wgpu::BindGroup)],
        particles: Option<(&wgpu::BindGroup, u32)>,
        swarm: Option<(&wgpu::BindGroup, &wgpu::Buffer, bool)>,
    ) {
        let mut pass = targets.begin_pass(encoder, true);
        self.draw_meshes(&mut pass, frame_group, draws, 1, false);
        self.draw_particles(&mut pass, frame_group, particles, swarm);
    }

    /// The opaque meshes into an open G-buffer pass.
    /// The depth of every opaque plain or Map Blocks surface, before the
    /// shading pass: that pass then shades each pixel once, for its nearest
    /// surface, however many surfaces overlap there (the mesh pass blends,
    /// so the GPU cannot drop hidden pixels itself). True when it ran.
    pub(crate) fn encode_prepass(&self, encoder: &mut wgpu::CommandEncoder, depth: &wgpu::TextureView, frame_group: &wgpu::BindGroup, draws: &[(&MeshDraw, wgpu::BindGroup)], copies: u32) -> bool {
        #[cfg(test)]
        if PREPASS_OFF.load(std::sync::atomic::Ordering::Relaxed) { return false; }
        // Mirror copies are cut by the room (a discard): not with a prepass.
        if copies != 1 || !draws.iter().any(|(draw, _)| prepassed(draw)) {
            return false;
        }
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Depth Prepass"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: depth,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: crate::pass_timing::render_writes(&crate::pass_timing::slot("forge-prepass")),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.prepass);
        pass.set_bind_group(0, frame_group, &[]);
        for (draw, group) in draws.iter().filter(|(draw, _)| prepassed(draw)) {
            pass.set_bind_group(1, group, &[]);
            let previous = self.poses.iter().find(|p| p.matches(draw)).map_or(&draw.mesh.vertices, |p| &p.previous);
            pass.set_vertex_buffer(1, previous.slice(..));
            pass.set_vertex_buffer(0, draw.mesh.vertices.slice(..));
            pass.set_index_buffer(draw.mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..draw.mesh.index_count, 0, 0..1);
        }
        true
    }

    /// `prepassed`: `encode_prepass` drew the depth of the eligible draws.
    pub(crate) fn draw_meshes(&self, pass: &mut wgpu::RenderPass, frame_group: &wgpu::BindGroup, draws: &[(&MeshDraw, wgpu::BindGroup)], copies: u32, prepassed_depth: bool) {
        pass.set_bind_group(0, frame_group, &[]);
        let mut bound = None;
        for (draw, group) in draws {
            let eq = prepassed_depth && prepassed(draw);
            let want = match (lean_look(draw.look.as_ref()), bare_finish(&draw.material), cloth_finish(&draw.material), eq) {
                (false, _, _, _) => 0,
                (true, _, true, false) => 5,
                (true, _, true, true) => 6,
                (true, false, false, false) => 1,
                (true, true, false, false) => 2,
                (true, false, false, true) => 3,
                (true, true, false, true) => 4,
            };
            if bound != Some(want) {
                pass.set_pipeline([&self.mesh, &self.mesh_lean, &self.mesh_bare, &self.mesh_lean_eq, &self.mesh_bare_eq, &self.mesh_cloth, &self.mesh_cloth_eq][want]);
                bound = Some(want);
            }
            pass.set_bind_group(1, group, &[]);
            let previous = self.poses.iter().find(|p| p.matches(draw)).map_or(&draw.mesh.vertices, |p| &p.previous);
            pass.set_vertex_buffer(1, previous.slice(..));
            pass.set_vertex_buffer(0, draw.mesh.vertices.slice(..));
            pass.set_index_buffer(draw.mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..draw.mesh.index_count, 0, 0..copies);
        }
    }

    /// The additive particles (and the swarm's indirect list) into an open
    /// G-buffer pass, after everything that writes depth.
    pub(crate) fn draw_particles(
        &self,
        pass: &mut wgpu::RenderPass,
        frame_group: &wgpu::BindGroup,
        particles: Option<(&wgpu::BindGroup, u32)>,
        swarm: Option<(&wgpu::BindGroup, &wgpu::Buffer, bool)>,
    ) {
        pass.set_bind_group(0, frame_group, &[]);
        if let Some((group, count)) = particles {
            pass.set_pipeline(&self.particles);
            pass.set_bind_group(1, group, &[]);
            pass.draw(0..4, 0..count);
        }
        if let Some((group, args, sculpture)) = swarm {
            // The compacted list the swarm pass counted this frame.
            pass.set_pipeline(if sculpture { &self.sculpt_marks } else { &self.particles });
            pass.set_bind_group(1, group, &[]);
            pass.draw_indirect(args, 0);
        }
    }
}

#[test]
fn pose_generation_rejects_in_place_same_size_topology_swap() {
    assert!(pose_matches_key(true, 1200, 3, 1200, 3));
    assert!(!pose_matches_key(true, 1200, 3, 1200, 4), "same-size topology bump must drop stale pose");
    assert!(!pose_matches_key(true, 1200, 3, 1206, 3), "resized topology must drop stale pose");
    assert!(!pose_matches_key(false, 1200, 3, 1200, 3), "different buffer identity must drop stale pose");
}
