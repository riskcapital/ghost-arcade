//! Particle field: Apparition's GPU particle producer, from a few thousand
//! hero objects to four million grains, simulated and drawn on the GPU in
//! the shared G-buffer.
//!
//! One frame:
//! 1. The volume. Every particle is binned into a coarse grid (count,
//!    velocity, emitted light); `light_volume` turns it into transmittance
//!    toward the two key lights, sky occlusion, the glow sparks throw and a
//!    density gradient. Dense clouds shadow and light themselves through it.
//! 2. The neighbour grid: a spatial hash sorted by counting (count, scan,
//!    scatter). Flocking, SPH-lite pressure and cohesion, connectors and the
//!    spheres' traced reflections all read it.
//! 3. The step: composable forces (divergence-free flow, swirl, nuclei,
//!    targets with sorted morph assignment, neighbours, the volume's
//!    pressure and heading, gravity, an audio shock), life and respawn.
//! 4. Draw lists: spheres, meshes and wire shapes in view, compacted into
//!    indirect arguments; connectors appended as segments.
//! 5. Shadows into the engine's spot maps (points, sphere discs, meshes).
//! 6. Surfaces in the G-buffer (exact depth, normal, motion): ray-traced
//!    sphere impostors, instanced meshes, wire shapes, connector lines.
//! 7. The compute point rasterizer (nearest depth, then a depth-windowed
//!    weighted accumulate in fixed point; 32-bit atomics only) and its
//!    resolve; then soft particles over it.
//!
//! Every mode works on a range of particle indices, so one field can be a
//! cloud of points, a few hundred glossy nuclei and the lines between them.

use super::camera::Vec3;
use super::gbuffer::{DEPTH_FORMAT, GpuMesh, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT, Vertex};
use super::kinetic::{AudioMotion, LOOP_WGSL};
use super::{FRAME_PRELUDE, LIGHT_FNS};
use std::ops::Range;
use wgpu::util::DeviceExt;

pub(crate) const MAX_PARTICLES: u32 = 4_194_304;
/// Nuclei a field takes: two tracked hands' 21 landmarks and palms fit.
pub(crate) const MAX_NUCLEI: usize = 48;
const ARGS_U32: usize = 24;
const ACCUM_STRIDE: u64 = 8;
/// Largest volume edge: its bins must fit one default storage binding.
pub(crate) const MAX_VOLUME_RES: u32 = 160;

const COMMON: &str = include_str!("particle_field_common.wgsl");
/// Lays the half-resolution soft particles over the frame (premultiplied).
const SOFT_COMPOSITE: &str = r#"
@group(0) @binding(0) var half_tex: texture_2d<f32>;
@group(0) @binding(1) var half_smp: sampler;
struct FullOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex
fn vs_full(@builtin(vertex_index) v: u32) -> FullOut {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: FullOut;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    out.uv = vec2f(p.x, 1.0 - p.y);
    return out;
}
@fragment
fn fs_over(in: FullOut) -> @location(0) vec4f {
    return textureSampleLevel(half_tex, half_smp, in.uv, 0.0);
}
"#;
const LIT: &str = include_str!("particle_field_lit.wgsl");
const SAMPLE: &str = include_str!("particle_field_sample.wgsl");
const INSTANCE: &str = include_str!("particle_field_instance.wgsl");

/// The shape a mesh or wire particle takes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Shape {
    Cube,
    Octahedron,
    Icosahedron,
    Tetrahedron,
}

impl Shape {
    fn edges(self) -> u32 {
        match self {
            Shape::Cube | Shape::Octahedron => 12,
            Shape::Icosahedron => 30,
            Shape::Tetrahedron => 6,
        }
    }
    fn id(self) -> f32 {
        match self {
            Shape::Cube => 0.0,
            Shape::Octahedron => 1.0,
            Shape::Icosahedron => 2.0,
            Shape::Tetrahedron => 3.0,
        }
    }
}

/// Everything that sets a field's look and motion: what a node graph
/// drives. Each `[f32; 4]` is one node's worth of parameters, documented in
/// order; ranges pick which particles each render mode draws.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct FieldSpec {
    pub(crate) count: u32,
    /// The first `neighbours` particles join the neighbour grid (flocking,
    /// pressure, connectors, traced sphere reflections).
    pub(crate) neighbours: u32,
    /// Neighbour grid cell size, metres (the interaction radius).
    pub(crate) cell: f32,
    pub(crate) splat: Range<u32>,
    pub(crate) spheres: Range<u32>,
    pub(crate) meshes: Range<u32>,
    pub(crate) wires: Range<u32>,
    pub(crate) soft: Range<u32>,
    pub(crate) links: Range<u32>,
    /// The volume: centre, half extent (a cube), resolution.
    pub(crate) volume_center: Vec3,
    pub(crate) volume_half: f32,
    pub(crate) volume_res: u32,
    /// Density one particle adds to its voxel, extinction per metre at
    /// density 1, sky occlusion strength.
    pub(crate) density: f32,
    pub(crate) extinction: f32,
    pub(crate) occlusion: f32,
    /// Flow: amplitude m/s, spatial frequency, evolution rate, second octave.
    pub(crate) curl: [f32; 4],
    /// Noise domain travel xyz, how strongly particles follow the flow.
    pub(crate) drift: [f32; 4],
    /// Swirl axis xyz (unit), strength; centre xyz, radial pull.
    pub(crate) swirl: [f32; 4],
    pub(crate) swirl_center: [f32; 4],
    /// Nuclei: count, pull, orbit rate, first shell radius (x nucleus radius).
    pub(crate) atoms: [f32; 4],
    /// Shells, shell thickness, nucleus ball radius share, cloud share.
    pub(crate) atoms2: [f32; 4],
    /// Flocking: align, cohesion, separation, max speed.
    pub(crate) boids: [f32; 4],
    /// SPH-lite: rest neighbours, pressure, viscosity, volume pressure.
    pub(crate) sph: [f32; 4],
    /// Gravity, floor y, bounce, damping.
    pub(crate) phys: [f32; 4],
    /// Target: mode (0 free, 1 morph A->B, 2 atoms, 3 picture, 4 skeleton),
    /// seek, morph (skeleton: thickness), spread (skeleton: 0 a body, 1 two
    /// hands, 2 a curtain on a polyline of `atoms.x` nuclei, 3 a disc).
    pub(crate) target: [f32; 4],
    /// Travelling wave: family (zero disables), amplitude, frequency, phase speed.
    pub(crate) deformation: [f32; 4],
    /// Seek damping, turn (skeleton: the first group's presence), breath,
    /// unused (skeleton: the second group's presence).
    pub(crate) target2: [f32; 4],
    /// Emitter: mode (0 immortal, 1 at target, 2 ball, 3 ring), life min, life max, radius.
    pub(crate) emit: [f32; 4],
    /// Emitter centre xyz, launch speed.
    pub(crate) emit_center: [f32; 4],
    /// Cosine palette a, b, c, d (rgb); w: driver (0 seed, 1 speed, 2 height,
    /// 3 density, 4 age, 5 radius), driver scale, picture share, hue offset.
    pub(crate) palette: [[f32; 4]; 4],
    /// Spark share, spark gain, albedo gain, sky gain.
    pub(crate) look: [f32; 4],
    /// Point opacity, depth window m, point size boost, surface response.
    pub(crate) look2: [f32; 4],
    /// Phase anisotropy g, rim, glow gain, unused.
    pub(crate) look3: [f32; 4],
    /// Spheres: metal, roughness, coat, mode (0 lit, 1 mirror, 2 glass).
    pub(crate) sphere: [f32; 4],
    /// IOR, absorption, emissive, traced steps (0 = no tracing).
    pub(crate) sphere2: [f32; 4],
    /// Meshes: metal, roughness, glass (0/1), spin rate.
    pub(crate) mesh: [f32; 4],
    /// Size multiplier, stretch along velocity, emissive, glass tint.
    pub(crate) mesh2: [f32; 4],
    pub(crate) mesh_shape: Shape,
    /// Wires: width px, (shape), gain, size multiplier.
    pub(crate) wire: [f32; 4],
    pub(crate) wire_shape: Shape,
    /// Connectors: radius m, links per particle, width px, gain.
    pub(crate) conn: [f32; 4],
    /// Soft: size m, depth fade m, opacity, noise frequency.
    pub(crate) puff: [f32; 4],
    /// Soft emission, glow response, unused, unused.
    pub(crate) puff2: [f32; 4],
    /// Picture plane: centre xyz, width; height, relief, (on), hold. Two
    /// hands (target mode 4) read layer.xyz as the right palm's velocity
    /// (atoms2.xyz the left's), layer2.z as how much of it a newborn
    /// particle takes and layer2.w as how hard the palms push.
    pub(crate) layer: [f32; 4],
    pub(crate) layer2: [f32; 4],
    /// Spheres beyond this distance (m) reflect only the room; 0 = trace all.
    pub(crate) trace_distance: f32,
    /// Share of light glass meshes let through their shadows (0..1).
    pub(crate) glass_shadow: f32,
    /// Emissive cores: the first `cores` nuclei light the cloud from inside
    /// (intensity, colour, size m).
    pub(crate) cores: u32,
    pub(crate) core_intensity: f32,
    pub(crate) core_color: Vec3,
    pub(crate) core_size: f32,
    /// Exact loops: share of the period spent easing back to the start state.
    pub(crate) loop_blend: f32,
    /// Sparks take the palette's brightness as well as its hue (0 = hue only):
    /// a palette driven by age then fades them out over their life.
    pub(crate) spark_tint: f32,
    /// Up to `MAX_NUCLEI` nuclei (xyz, radius), moved by the caller each
    /// frame: atoms' centres, or a tracked skeleton's joints (target mode 4).
    pub(crate) nuclei: Vec<[f32; 4]>,
    /// Time scale.
    pub(crate) speed: f32,
    /// Smooth music (kinetic.rs): swell thickens the flow and glow, each
    /// surge sends a shock out from `shock_origin`, glide walks the hue.
    pub(crate) motion: AudioMotion,
    pub(crate) shock_origin: Vec3,
    /// A stop palette instead of the cosine one: four colour stops (display
    /// rgb) and, in their w, the mode (0 cosine, 1 solid, 2..4 two to four
    /// stops, 5 rainbow, 6 random hue, 7 one stop per group), palette travel
    /// a second, the random hue's saturation and value. Then saturation,
    /// brightness, hue travel a second and the share of colour over grey;
    /// then the group count.
    pub(crate) ramp: [[f32; 4]; 6],
    /// Spin targets (target mode 5): each particle's start place turned about
    /// the swirl axis, inner and outer rate rad/s (the outer at `spin.z`
    /// metres), plus a shimmer of `spin.w` metres about it.
    pub(crate) spin: [f32; 4],
    /// Orbiting wells: count (0 = none), orbit rate rad/s, core radius m,
    /// vortex; then pull, chaos, velocity clamp, music drive. The first
    /// `wells.x` spheres sit on the wells as their cores.
    pub(crate) wells: [f32; 4],
    pub(crate) wells2: [f32; 4],
    /// Glow chase: strength, speed rad/s, pulses a turn, about (0 the swirl
    /// axis, 1 each well).
    pub(crate) chase: [f32; 4],
    /// Connector colours: near (rgb premultiplied, share of the reach that is
    /// near), far (rgb premultiplied, on).
    pub(crate) link_a: [f32; 4],
    pub(crate) link_b: [f32; 4],
    /// How much of the music the field hears (0 deaf) and how hard a hit
    /// kicks it out.
    pub(crate) music_gain: f32,
    pub(crate) shock_gain: f32,
    /// Emitters (emit mode 5, `ink`..`ink4`): the age fade colour (linear)
    /// and share; a wind force and the music's shimmer; the puff's size at
    /// death (x its spawn size), the life fade (0/1), a vortex reach (m, 0 =
    /// the swirl's own falloff) and the puff edge falloff; the emitter
    /// count, spawn jitter, the share a hit respawns and the flow's second
    /// octave frequency. All zero: off.
    pub(crate) ink: [[f32; 4]; 4],
    /// Draw the soft particles at half resolution and composite them over
    /// (a quarter of the fill for a dense cloud of puffs).
    pub(crate) soft_half: bool,
    /// A flythrough: the grains and puffs drawn as `tunnel[0]` slabs one
    /// behind another, `tunnel[1]` m apart down -z from the picture plane's
    /// centre, sliding toward it at `tunnel[2]` m/s and wrapping (the
    /// nearest slab past the lens comes back at the far end); grains trail
    /// `tunnel[3]` m into the tunnel. `tunnel2`: stroke steps per grain (1 =
    /// a point), mirror the picture (0/1), music boost of the travel, unused.
    /// Zero slabs: off.
    pub(crate) tunnel: [f32; 4],
    pub(crate) tunnel2: [f32; 4],
}

impl FieldSpec {
    /// Copies of each grain drawn: slabs times stroke steps (1 without a tunnel).
    pub(crate) fn tunnel_copies(&self) -> u32 {
        if self.tunnel[0] < 0.5 {
            return 1;
        }
        (self.tunnel[0].round() as u32).clamp(1, 8) * (self.tunnel2[0].round() as u32).clamp(1, 8)
    }

    /// Copies of each puff drawn: one a slab.
    pub(crate) fn tunnel_slabs(&self) -> u32 {
        if self.tunnel[0] < 0.5 { 1 } else { (self.tunnel[0].round() as u32).clamp(1, 8) }
    }
}

impl Default for FieldSpec {
    fn default() -> Self {
        Self {
            count: 262_144,
            neighbours: 0,
            cell: 0.1,
            splat: 0..262_144,
            spheres: 0..0,
            meshes: 0..0,
            wires: 0..0,
            soft: 0..0,
            links: 0..0,
            volume_center: [0.0, 1.5, 0.0],
            volume_half: 2.0,
            volume_res: 96,
            density: 0.01,
            extinction: 6.0,
            occlusion: 1.0,
            curl: [0.6, 0.8, 0.15, 0.35],
            drift: [0.0, 0.0, 0.0, 2.0],
            swirl: [0.0, 1.0, 0.0, 0.0],
            swirl_center: [0.0; 4],
            atoms: [0.0; 4],
            atoms2: [0.0; 4],
            boids: [0.0; 4],
            sph: [0.0; 4],
            phys: [0.0, -10.0, 0.0, 0.1],
            target: [0.0; 4],
            deformation: [0.0; 4],
            target2: [1.0, 0.0, 0.0, 0.0],
            emit: [0.0; 4],
            emit_center: [0.0; 4],
            palette: [[0.5, 0.5, 0.5, 0.0], [0.5, 0.5, 0.5, 1.0], [1.0, 1.0, 1.0, 0.0], [0.0, 0.33, 0.67, 0.0]],
            look: [0.0, 0.0, 1.0, 1.0],
            look2: [1.0, 0.15, 1.0, 0.6],
            look3: [0.3, 0.0, 1.0, 0.0],
            sphere: [0.0, 0.3, 0.0, 0.0],
            sphere2: [1.5, 1.0, 0.0, 0.0],
            mesh: [0.0, 0.3, 0.0, 1.0],
            mesh2: [1.0, 0.0, 0.0, 0.0],
            mesh_shape: Shape::Cube,
            wire: [1.5, 0.0, 1.0, 1.0],
            wire_shape: Shape::Icosahedron,
            conn: [0.2, 3.0, 1.2, 1.0],
            puff: [0.3, 0.3, 0.2, 2.0],
            puff2: [0.0, 1.0, 0.0, 0.0],
            layer: [0.0, 1.5, 0.0, 3.2],
            layer2: [1.8, 0.4, 0.0, 0.0],
            trace_distance: 0.0,
            glass_shadow: 0.55,
            cores: 0,
            core_intensity: 0.0,
            core_color: [1.0, 0.8, 0.6],
            core_size: 0.1,
            loop_blend: 0.25,
            spark_tint: 0.0,
            nuclei: Vec::new(),
            speed: 1.0,
            motion: AudioMotion::default(),
            shock_origin: [0.0, 1.5, 0.0],
            ramp: [[0.0; 4]; 6],
            spin: [0.0; 4],
            wells: [0.0; 4],
            wells2: [0.0; 4],
            chase: [0.0; 4],
            link_a: [0.0; 4],
            link_b: [0.0; 4],
            music_gain: 1.0,
            shock_gain: 1.0,
            ink: [[0.0; 4]; 4],
            soft_half: false,
            tunnel: [0.0; 4],
            tunnel2: [1.0, 0.0, 0.0, 0.0],
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct FieldUniforms {
    n: [u32; 4],
    r_splat: [u32; 4],
    r_mesh: [u32; 4],
    r_soft: [u32; 4],
    v: [[f32; 4]; 58],
    nuclei: [[f32; 4]; MAX_NUCLEI],
}

/// Starting state, from the CPU: positions (xyz, size), velocities, and the
/// two target sets (home: xyz + morph order; home_b: xyz + packed colour).
#[derive(Default)]
pub(crate) struct FieldInit {
    pub(crate) pos: Vec<[f32; 4]>,
    pub(crate) vel: Vec<[f32; 4]>,
    pub(crate) home: Vec<[f32; 4]>,
    pub(crate) home_b: Vec<[f32; 4]>,
}

/// sRGB-ish colour packed as the shaders read it (rgba8, gamma 2).
pub(crate) fn pack_color(c: [f32; 3]) -> f32 {
    let q = |x: f32| (x.max(0.0).sqrt().min(1.0) * 255.0 + 0.5) as u32;
    f32::from_bits(q(c[0]) | (q(c[1]) << 8) | (q(c[2]) << 16) | (255 << 24))
}

#[derive(Clone, Copy)]
enum Kind {
    Uniform,
    Ro,
    Rw,
    Tex2d,
    Tex2dRaw,
    Tex3d,
    Depth,
    Sampler,
    Store3d,
}

fn layout(device: &wgpu::Device, label: &str, visibility: wgpu::ShaderStages, entries: &[(u32, Kind)]) -> wgpu::BindGroupLayout {
    let entries: Vec<_> = entries
        .iter()
        .map(|&(binding, kind)| wgpu::BindGroupLayoutEntry {
            binding,
            visibility,
            ty: match kind {
                Kind::Uniform => wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None },
                Kind::Ro => wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None },
                Kind::Rw => wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None },
                Kind::Tex2d => wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                Kind::Tex2dRaw => wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: false },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                Kind::Tex3d => wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D3,
                    multisampled: false,
                },
                Kind::Depth => wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Depth,
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                Kind::Sampler => wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                Kind::Store3d => wgpu::BindingType::StorageTexture {
                    access: wgpu::StorageTextureAccess::WriteOnly,
                    format: wgpu::TextureFormat::Rgba16Float,
                    view_dimension: wgpu::TextureViewDimension::D3,
                },
            },
            count: None,
        })
        .collect();
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(label), entries: &entries })
}

fn group(device: &wgpu::Device, label: &str, layout: &wgpu::BindGroupLayout, entries: &[(u32, wgpu::BindingResource)]) -> wgpu::BindGroup {
    let entries: Vec<_> = entries.iter().map(|(binding, resource)| wgpu::BindGroupEntry { binding: *binding, resource: resource.clone() }).collect();
    // The same resources give back last frame's group (no per-frame churn).
    crate::gpu_object_cache::bind_group(device, Some(label), layout, &entries)
}

fn whole(buffer: &wgpu::Buffer) -> wgpu::BindingResource<'_> {
    buffer.as_entire_binding()
}

fn dispatch_1d(pass: &mut wgpu::ComputePass, count: u32) {
    if count == 0 {
        return;
    }
    let groups = count.div_ceil(256);
    let x = groups.min(65_535);
    pass.dispatch_workgroups(x, groups.div_ceil(x), 1);
}

const MESH_VERTEX_LAYOUT: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: super::gbuffer::VERTEX_BYTES,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &[
        wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 0, shader_location: 0 },
        wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 16, shader_location: 1 },
    ],
};

/// The pipelines, shared by every field the forge draws.
pub(crate) struct FieldPass {
    sim_layout: wgpu::BindGroupLayout,
    grid_layout: wgpu::BindGroupLayout,
    vol_layout: wgpu::BindGroupLayout,
    light_layout: wgpu::BindGroupLayout,
    cull_layout: wgpu::BindGroupLayout,
    splat_layout: wgpu::BindGroupLayout,
    resolve_layout: wgpu::BindGroupLayout,
    draw_layout: wgpu::BindGroupLayout,
    shade_layout: wgpu::BindGroupLayout,
    soft_layout: wgpu::BindGroupLayout,
    shadow_layout: wgpu::BindGroupLayout,
    compute: std::collections::HashMap<&'static str, wgpu::ComputePipeline>,
    sphere_depth: wgpu::RenderPipeline,
    sphere: wgpu::RenderPipeline,
    mesh: wgpu::RenderPipeline,
    wire: wgpu::RenderPipeline,
    link: wgpu::RenderPipeline,
    resolve_opaque: wgpu::RenderPipeline,
    resolve_thin: wgpu::RenderPipeline,
    soft: wgpu::RenderPipeline,
    /// The same puffs into a half-resolution target (no depth attachment:
    /// the shader's soft depth fade hides what is behind the scene), and
    /// the pass that lays that target over the frame.
    soft_half: wgpu::RenderPipeline,
    soft_composite: wgpu::RenderPipeline,
    composite_layout: wgpu::BindGroupLayout,
    shadow_points: wgpu::RenderPipeline,
    shadow_discs: wgpu::RenderPipeline,
    shadow_mesh: wgpu::RenderPipeline,
    sampler: wgpu::Sampler,
    dummy_2d: wgpu::TextureView,
}

fn lit_prefix() -> String {
    format!("{FRAME_PRELUDE}{LIGHT_FNS}{LOOP_WGSL}{COMMON}")
}

/// Every module the field builds, for a validation test.
pub(crate) fn shader_sources() -> Vec<(&'static str, String)> {
    let lit = lit_prefix();
    vec![
        ("volume", format!("{lit}{}", include_str!("particle_field_volume.wgsl"))),
        ("light", format!("{lit}{LIT}{}", include_str!("particle_field_light.wgsl"))),
        ("grid", format!("{lit}{}", include_str!("particle_field_grid.wgsl"))),
        ("sim", format!("{lit}{}", include_str!("particle_field_sim.wgsl"))),
        ("cull", format!("{lit}{}", include_str!("particle_field_cull.wgsl"))),
        ("splat", format!("{lit}{LIT}{SAMPLE}{}", include_str!("particle_field_splat.wgsl"))),
        ("resolve", format!("{lit}{}", include_str!("particle_field_resolve.wgsl"))),
        ("draw", format!("{lit}{LIT}{SAMPLE}{}{INSTANCE}{}", super::ssr::SSR_WGSL, include_str!("particle_field_draw.wgsl"))),
        ("soft", format!("{lit}{LIT}{SAMPLE}{}", include_str!("particle_field_soft.wgsl"))),
        ("shadow", format!("{LOOP_WGSL}{COMMON}{INSTANCE}{}", include_str!("particle_field_shadow.wgsl"))),
    ]
}

impl FieldPass {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout, shadow_frame_layout: &wgpu::BindGroupLayout, dummy_2d: wgpu::TextureView) -> Self {
        use Kind::*;
        let cs = wgpu::ShaderStages::COMPUTE;
        let vf = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT;
        let sim_layout = layout(device, "Field Sim", cs, &[(0, Uniform), (1, Rw), (2, Rw), (3, Ro), (4, Rw), (5, Ro), (6, Ro), (7, Tex3d), (8, Tex3d), (9, Sampler), (10, Tex2d), (11, Ro)]);
        let grid_layout = layout(device, "Field Grid", cs, &[(0, Uniform), (1, Ro), (2, Rw), (3, Rw), (4, Rw)]);
        let vol_layout = layout(device, "Field Volume", cs, &[(0, Uniform), (1, Ro), (2, Ro), (3, Ro), (4, Rw), (5, Store3d)]);
        let light_layout = layout(device, "Field Light", cs, &[(0, Uniform), (1, Ro), (2, Tex3d), (3, Sampler), (4, Store3d), (5, Store3d), (6, Store3d), (7, Store3d)]);
        let cull_layout = layout(device, "Field Cull", cs, &[(0, Uniform), (1, Ro), (2, Rw), (3, Rw), (4, Ro), (5, Ro), (6, Rw)]);
        let splat_layout = layout(
            device,
            "Field Splat",
            cs,
            &[(0, Uniform), (1, Ro), (2, Ro), (3, Ro), (4, Rw), (5, Rw), (6, Depth), (7, Tex3d), (8, Tex3d), (9, Tex3d), (10, Sampler), (11, Tex3d), (12, Rw)],
        );
        let resolve_layout = layout(device, "Field Resolve", vf, &[(0, Uniform), (1, Ro), (2, Ro), (3, Ro)]);
        // Binding 4 is SSR's depth pyramid: R32Float, not filterable.
        let draw_layout = layout(
            device,
            "Field Draw",
            vf,
            &[
                (0, Uniform),
                (1, Ro),
                (2, Sampler),
                (3, Tex2d),
                (4, Tex2dRaw),
                (5, Ro),
                (6, Ro),
                (7, Ro),
                (8, Ro),
                (9, Ro),
                (10, Tex3d),
                (11, Tex3d),
                (12, Tex3d),
                (13, Ro),
                (14, Sampler),
            ],
        );
        // The same, plus the scene depth: for the sphere shading pass,
        // which reads the depth its prepass wrote (read-only attachment).
        let shade_layout = layout(
            device,
            "Field Sphere Shade",
            vf,
            &[
                (0, Uniform),
                (1, Ro),
                (2, Sampler),
                (3, Tex2d),
                (4, Tex2dRaw),
                (5, Ro),
                (6, Ro),
                (7, Ro),
                (8, Ro),
                (9, Ro),
                (10, Tex3d),
                (11, Tex3d),
                (12, Tex3d),
                (13, Ro),
                (14, Sampler),
                (15, Depth),
            ],
        );
        let soft_layout = layout(device, "Field Soft", vf, &[(0, Uniform), (1, Ro), (2, Ro), (3, Ro), (4, Tex3d), (5, Tex3d), (6, Tex3d), (7, Sampler), (8, Depth)]);
        let shadow_layout = layout(device, "Field Shadow", vf, &[(0, Uniform), (1, Ro), (2, Ro)]);

        let sources: std::collections::HashMap<_, _> = shader_sources().into_iter().collect();
        let module = |name: &str| {
            device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(name),
                source: wgpu::ShaderSource::Wgsl(sources[name].clone().into()),
            })
        };
        let pipeline_layout = |group: &wgpu::BindGroupLayout, first: &wgpu::BindGroupLayout| {
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: None,
                bind_group_layouts: &[Some(first), Some(group)],
                immediate_size: 0,
            })
        };
        let mut compute = std::collections::HashMap::new();
        let families: [(&str, &wgpu::BindGroupLayout, &[&'static str]); 6] = [
            ("volume", &vol_layout, &["splat_volume", "resolve_volume"]),
            ("light", &light_layout, &["light_volume"]),
            ("grid", &grid_layout, &["grid_count", "scan_blocks", "scan_top", "scan_add", "grid_scatter"]),
            ("sim", &sim_layout, &["simulate"]),
            ("cull", &cull_layout, &["reset_args", "cull", "connect"]),
            ("splat", &splat_layout, &["splat_depth", "splat_color"]),
        ];
        for (name, group_layout, entries) in families {
            let m = module(name);
            let pl = pipeline_layout(group_layout, lit_layout);
            for &entry in entries {
                compute.insert(
                    entry,
                    device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                        label: Some(entry),
                        layout: Some(&pl),
                        module: &m,
                        entry_point: Some(entry),
                        compilation_options: Default::default(),
                        cache: None,
                    }),
                );
            }
        }

        let gbuffer_targets = |hdr_blend: Option<wgpu::BlendState>, masks: wgpu::ColorWrites| {
            [
                Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: hdr_blend, write_mask: wgpu::ColorWrites::ALL }),
                Some(wgpu::ColorTargetState { format: NORMAL_FORMAT, blend: None, write_mask: masks }),
                Some(wgpu::ColorTargetState { format: VELOCITY_FORMAT, blend: None, write_mask: masks }),
            ]
        };
        let depth = |write: bool, compare: wgpu::CompareFunction| wgpu::DepthStencilState {
            format: DEPTH_FORMAT,
            depth_write_enabled: Some(write),
            depth_compare: Some(compare),
            stencil: Default::default(),
            bias: Default::default(),
        };
        let draw_module = module("draw");
        let draw_pl = pipeline_layout(&draw_layout, lit_layout);
        let render = |label: &str,
                      m: &wgpu::ShaderModule,
                      pl: &wgpu::PipelineLayout,
                      vs: &str,
                      fs: &str,
                      topology: wgpu::PrimitiveTopology,
                      buffers: &[Option<wgpu::VertexBufferLayout>],
                      targets: &[Option<wgpu::ColorTargetState>],
                      depth_state: wgpu::DepthStencilState| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(pl),
                vertex: wgpu::VertexState { module: m, entry_point: Some(vs), compilation_options: Default::default(), buffers },
                primitive: wgpu::PrimitiveState { topology, ..Default::default() },
                depth_stencil: Some(depth_state),
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState { module: m, entry_point: Some(fs), compilation_options: Default::default(), targets }),
                multiview_mask: None,
                cache: None,
            })
        };
        let opaque = gbuffer_targets(None, wgpu::ColorWrites::ALL);
        let strip = wgpu::PrimitiveTopology::TriangleStrip;
        let list = wgpu::PrimitiveTopology::TriangleList;
        let less = wgpu::CompareFunction::Less;
        let sphere_depth = render(
            "Field Sphere Depth",
            &draw_module,
            &draw_pl,
            "vs_sphere",
            "fs_sphere_depth",
            strip,
            &[],
            &[
                Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: None, write_mask: wgpu::ColorWrites::empty() }),
                Some(wgpu::ColorTargetState { format: NORMAL_FORMAT, blend: None, write_mask: wgpu::ColorWrites::empty() }),
                Some(wgpu::ColorTargetState { format: VELOCITY_FORMAT, blend: None, write_mask: wgpu::ColorWrites::empty() }),
            ],
            depth(true, less),
        );
        let shade_pl = pipeline_layout(&shade_layout, lit_layout);
        let sphere = render("Field Spheres", &draw_module, &shade_pl, "vs_sphere", "fs_sphere", strip, &[], &opaque, depth(false, wgpu::CompareFunction::LessEqual));
        let mesh = render("Field Meshes", &draw_module, &draw_pl, "vs_mesh", "fs_mesh", list, &[Some(MESH_VERTEX_LAYOUT)], &opaque, depth(true, less));
        let wire = render("Field Wires", &draw_module, &draw_pl, "vs_wire", "fs_line", list, &[], &opaque, depth(true, less));
        let link = render("Field Links", &draw_module, &draw_pl, "vs_link", "fs_line", list, &[], &opaque, depth(true, less));

        let resolve_module = module("resolve");
        let resolve_pl = pipeline_layout(&resolve_layout, lit_layout);
        let over = Some(wgpu::BlendState {
            color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::SrcAlpha, dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha, operation: wgpu::BlendOperation::Add },
            alpha: wgpu::BlendComponent::OVER,
        });
        let resolve_opaque = render(
            "Field Resolve Opaque",
            &resolve_module,
            &resolve_pl,
            "vs_full",
            "fs_opaque",
            list,
            &[],
            &gbuffer_targets(over, wgpu::ColorWrites::ALL),
            depth(true, wgpu::CompareFunction::LessEqual),
        );
        let resolve_thin = render(
            "Field Resolve Thin",
            &resolve_module,
            &resolve_pl,
            "vs_full",
            "fs_thin",
            list,
            &[],
            &gbuffer_targets(over, wgpu::ColorWrites::empty()),
            depth(false, wgpu::CompareFunction::LessEqual),
        );
        let soft_module = module("soft");
        let soft_pl = pipeline_layout(&soft_layout, lit_layout);
        let premultiplied = Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING);
        let soft = render(
            "Field Soft",
            &soft_module,
            &soft_pl,
            "vs_soft",
            "fs_soft",
            strip,
            &[],
            &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: premultiplied, write_mask: wgpu::ColorWrites::ALL })],
            depth(false, wgpu::CompareFunction::LessEqual),
        );
        let soft_half = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Field Soft Half"),
            layout: Some(&soft_pl),
            vertex: wgpu::VertexState { module: &soft_module, entry_point: Some("vs_soft"), compilation_options: Default::default(), buffers: &[] },
            primitive: wgpu::PrimitiveState { topology: strip, ..Default::default() },
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &soft_module,
                entry_point: Some("fs_soft"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: premultiplied, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let composite_layout = layout(device, "Field Soft Composite", wgpu::ShaderStages::FRAGMENT, &[(0, Tex2d), (1, Sampler)]);
        let composite_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Field Soft Composite"),
            source: wgpu::ShaderSource::Wgsl(SOFT_COMPOSITE.into()),
        });
        let composite_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&composite_layout)], immediate_size: 0 });
        let soft_composite = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Field Soft Composite"),
            layout: Some(&composite_pl),
            vertex: wgpu::VertexState { module: &composite_module, entry_point: Some("vs_full"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &composite_module,
                entry_point: Some("fs_over"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: premultiplied, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });

        let shadow_module = module("shadow");
        let shadow_pl = pipeline_layout(&shadow_layout, shadow_frame_layout);
        let shadow = |label: &str, vs: &str, fs: Option<&str>, topology: wgpu::PrimitiveTopology, buffers: &[Option<wgpu::VertexBufferLayout>]| {
            // Points take no rasterizer bias: their shader pushes them back.
            let bias = if topology == wgpu::PrimitiveTopology::PointList { Default::default() } else { wgpu::DepthBiasState { constant: 2, slope_scale: 2.0, clamp: 0.0 } };
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&shadow_pl),
                vertex: wgpu::VertexState { module: &shadow_module, entry_point: Some(vs), compilation_options: Default::default(), buffers },
                primitive: wgpu::PrimitiveState { topology, ..Default::default() },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: DEPTH_FORMAT,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::Less),
                    stencil: Default::default(),
                    bias,
                }),
                multisample: Default::default(),
                fragment: fs.map(|fs| wgpu::FragmentState { module: &shadow_module, entry_point: Some(fs), compilation_options: Default::default(), targets: &[] }),
                multiview_mask: None,
                cache: None,
            })
        };
        let shadow_points = shadow("Field Shadow Points", "vs_point_shadow", None, wgpu::PrimitiveTopology::PointList, &[]);
        let shadow_discs = shadow("Field Shadow Discs", "vs_disc_shadow", Some("fs_disc_shadow"), strip, &[]);
        let shadow_mesh = shadow("Field Shadow Meshes", "vs_mesh_shadow", Some("fs_mesh_shadow"), list, &[Some(MESH_VERTEX_LAYOUT)]);

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Field Linear"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });
        Self {
            sim_layout,
            grid_layout,
            vol_layout,
            light_layout,
            cull_layout,
            splat_layout,
            resolve_layout,
            draw_layout,
            shade_layout,
            soft_layout,
            shadow_layout,
            compute,
            sphere_depth,
            sphere,
            mesh,
            wire,
            link,
            resolve_opaque,
            resolve_thin,
            soft,
            soft_half,
            soft_composite,
            composite_layout,
            shadow_points,
            shadow_discs,
            shadow_mesh,
            sampler,
            dummy_2d,
        }
    }

    /// This frame's bind groups that depend on the forge's targets (scene
    /// depth, last frame's picture and depth pyramid for reflections).
    pub(crate) fn prepare<'f>(
        &self,
        device: &wgpu::Device,
        field: &'f ParticleField,
        depth: &wgpu::TextureView,
        ssr: Option<&(wgpu::TextureView, wgpu::TextureView)>,
        width: u32,
        height: u32,
    ) -> PreparedField<'f> {
        // Point splats only: a field of spheres, meshes, wires or soft
        // particles needs no per-pixel buffers.
        let screen = if field.spec.splat.is_empty() { None } else { field.screen_buffers(width, height) };
        let b = whole;
        let (ssr_color, ssr_depth) = ssr.map_or((&self.dummy_2d, &self.dummy_2d), |(c, d)| (c, d));
        let draw = group(
            device,
            "Field Draw",
            &self.draw_layout,
            &[
                (0, b(&field.uniforms)),
                (1, b(&field.pos)),
                (2, wgpu::BindingResource::Sampler(&self.sampler)),
                (3, wgpu::BindingResource::TextureView(ssr_color)),
                (4, wgpu::BindingResource::TextureView(ssr_depth)),
                (5, b(&field.vel)),
                (6, b(&field.home_b)),
                (7, b(&field.lists)),
                (8, b(&field.table)),
                (9, b(&field.sorted)),
                (10, wgpu::BindingResource::TextureView(&field.shade.1)),
                (11, wgpu::BindingResource::TextureView(&field.glow.1)),
                (12, wgpu::BindingResource::TextureView(&field.grad.1)),
                (13, b(&field.segments)),
                (14, wgpu::BindingResource::Sampler(&self.sampler)),
            ],
        );
        let shade = group(
            device,
            "Field Sphere Shade",
            &self.shade_layout,
            &[
                (0, b(&field.uniforms)),
                (1, b(&field.pos)),
                (2, wgpu::BindingResource::Sampler(&self.sampler)),
                (3, wgpu::BindingResource::TextureView(ssr_color)),
                (4, wgpu::BindingResource::TextureView(ssr_depth)),
                (5, b(&field.vel)),
                (6, b(&field.home_b)),
                (7, b(&field.lists)),
                (8, b(&field.table)),
                (9, b(&field.sorted)),
                (10, wgpu::BindingResource::TextureView(&field.shade.1)),
                (11, wgpu::BindingResource::TextureView(&field.glow.1)),
                (12, wgpu::BindingResource::TextureView(&field.grad.1)),
                (13, b(&field.segments)),
                (14, wgpu::BindingResource::Sampler(&self.sampler)),
                (15, wgpu::BindingResource::TextureView(depth)),
            ],
        );
        let splat_resolve = screen.as_ref().map(|screen| {
            let splat = group(
                device,
                "Field Splat",
                &self.splat_layout,
                &[
                    (0, b(&field.uniforms)),
                    (1, b(&field.pos)),
                    (2, b(&field.vel)),
                    (3, b(&field.home_b)),
                    (4, b(&screen.depth)),
                    (5, b(&screen.sums)),
                    (6, wgpu::BindingResource::TextureView(depth)),
                    (7, wgpu::BindingResource::TextureView(&field.shade.1)),
                    (8, wgpu::BindingResource::TextureView(&field.glow.1)),
                    (9, wgpu::BindingResource::TextureView(&field.grad.1)),
                    (10, wgpu::BindingResource::Sampler(&self.sampler)),
                    (11, wgpu::BindingResource::TextureView(&field.lit.1)),
                    (12, b(&screen.motion)),
                ],
            );
            let resolve = group(
                device,
                "Field Resolve",
                &self.resolve_layout,
                &[(0, b(&field.uniforms)), (1, b(&screen.depth)), (2, b(&screen.sums)), (3, b(&screen.motion))],
            );
            (splat, resolve)
        });
        let soft = group(
            device,
            "Field Soft",
            &self.soft_layout,
            &[
                (0, b(&field.uniforms)),
                (1, b(&field.pos)),
                (2, b(&field.vel)),
                (3, b(&field.home_b)),
                (4, wgpu::BindingResource::TextureView(&field.shade.1)),
                (5, wgpu::BindingResource::TextureView(&field.glow.1)),
                (6, wgpu::BindingResource::TextureView(&field.grad.1)),
                (7, wgpu::BindingResource::Sampler(&self.sampler)),
                (8, wgpu::BindingResource::TextureView(depth)),
            ],
        );
        let shadow = group(device, "Field Shadow", &self.shadow_layout, &[(0, b(&field.uniforms)), (1, b(&field.pos)), (2, b(&field.vel))]);
        PreparedField { field, draw, shade, splat_resolve, soft, shadow, screen }
    }

    /// Volume, neighbour grid, step, draw lists. Before the shadow maps.
    pub(crate) fn encode_simulate(&self, encoder: &mut wgpu::CommandEncoder, lit: &wgpu::BindGroup, frame: &PreparedField) {
        let f = frame.field;
        let s = &f.spec;
        encoder.clear_buffer(&f.accum, 0, None);
        if s.neighbours > 0 {
            encoder.clear_buffer(&f.table, 0, Some(u64::from(f.table_size) * 4));
        }
        fn begin<'e>(encoder: &'e mut wgpu::CommandEncoder, lit: &wgpu::BindGroup, label: &'static str) -> wgpu::ComputePass<'e> {
            let slot = crate::pass_timing::slot(label);
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some(label), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
            pass.set_bind_group(0, lit, &[]);
            pass
        }
        let run = |pass: &mut wgpu::ComputePass, entry: &str| pass.set_pipeline(&self.compute[entry]);
        {
            // Volume.
            let mut pass = begin(encoder, lit, "field-volume");
            pass.set_bind_group(1, &f.vol_group, &[]);
            run(&mut pass, "splat_volume");
            dispatch_1d(&mut pass, s.count.div_ceil(2));
            run(&mut pass, "resolve_volume");
            let g = s.volume_res.div_ceil(4);
            pass.dispatch_workgroups(g, g, g);
            pass.set_bind_group(1, &f.light_group, &[]);
            run(&mut pass, "light_volume");
            pass.dispatch_workgroups(g, g, g);
        }
        if s.neighbours > 0 {
            let mut pass = begin(encoder, lit, "field-grid");
            pass.set_bind_group(1, &f.grid_group, &[]);
            run(&mut pass, "grid_count");
            dispatch_1d(&mut pass, s.neighbours);
            run(&mut pass, "scan_blocks");
            pass.dispatch_workgroups(f.table_size / 1024, 1, 1);
            run(&mut pass, "scan_top");
            pass.dispatch_workgroups(1, 1, 1);
            run(&mut pass, "scan_add");
            dispatch_1d(&mut pass, f.table_size);
            run(&mut pass, "grid_scatter");
            dispatch_1d(&mut pass, s.neighbours);
        }
        {
            let mut pass = begin(encoder, lit, "field-step");
            pass.set_bind_group(1, &f.sim_group, &[]);
            run(&mut pass, "simulate");
            dispatch_1d(&mut pass, s.count);
        }
        let mut pass = begin(encoder, lit, "field-lists");
        pass.set_bind_group(1, &f.cull_group, &[]);
        run(&mut pass, "reset_args");
        pass.dispatch_workgroups(1, 1, 1);
        if !s.spheres.is_empty() || !s.meshes.is_empty() || !s.wires.is_empty() {
            run(&mut pass, "cull");
            dispatch_1d(&mut pass, s.count);
        }
        if !s.links.is_empty() && s.neighbours > 0 {
            run(&mut pass, "connect");
            dispatch_1d(&mut pass, s.links.len() as u32);
        }
    }

    /// The field into one spot's shadow map (after the meshes drew theirs).
    pub(crate) fn encode_shadow(&self, encoder: &mut wgpu::CommandEncoder, target: &wgpu::TextureView, light: &wgpu::BindGroup, frame: &PreparedField) {
        let s = &frame.field.spec;
        if !frame.field.casts_shadow {
            return;
        }
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Field Shadow"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: target,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: crate::pass_timing::render_writes(&crate::pass_timing::slot("field-shadow")),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_bind_group(0, light, &[]);
        pass.set_bind_group(1, &frame.shadow, &[]);
        if !s.splat.is_empty() && frame.field.point_shadows {
            pass.set_pipeline(&self.shadow_points);
            pass.draw(0..(s.splat.len() as u32).div_ceil(4), 0..1);
        }
        if !s.spheres.is_empty() {
            pass.set_pipeline(&self.shadow_discs);
            pass.draw(0..4, s.spheres.clone());
        }
        if !s.meshes.is_empty() {
            pass.set_pipeline(&self.shadow_mesh);
            pass.set_vertex_buffer(0, frame.field.mesh.vertices.slice(..));
            pass.set_index_buffer(frame.field.mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..frame.field.mesh.index_count, 0, s.meshes.clone());
        }
    }

    /// Spheres, meshes, wires and connectors, in the G-buffer pass.
    pub(crate) fn draw_surfaces(&self, pass: &mut wgpu::RenderPass, lit: &wgpu::BindGroup, frame: &PreparedField) {
        let f = frame.field;
        let s = &f.spec;
        pass.set_bind_group(0, lit, &[]);
        pass.set_bind_group(1, &frame.draw, &[]);
        if !s.spheres.is_empty() {
            pass.set_pipeline(&self.sphere_depth);
            pass.draw_indirect(&f.args, 0);
        }
        if !s.meshes.is_empty() {
            pass.set_pipeline(&self.mesh);
            pass.set_vertex_buffer(0, f.mesh.vertices.slice(..));
            pass.set_index_buffer(f.mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed_indirect(&f.args, 16);
        }
        if !s.wires.is_empty() {
            pass.set_pipeline(&self.wire);
            pass.draw_indirect(&f.args, 48);
        }
        if !s.links.is_empty() && s.neighbours > 0 {
            pass.set_pipeline(&self.link);
            pass.draw_indirect(&f.args, 64);
        }
    }

    /// The point rasterizer and its resolve, then soft particles. After
    /// the G-buffer pass, so points are hidden by what is in front.
    pub(crate) fn encode_points(&self, encoder: &mut wgpu::CommandEncoder, lit: &wgpu::BindGroup, frame: &PreparedField, targets: &super::gbuffer::FrameTargets) {
        let f = frame.field;
        let s = &f.spec;
        if !s.spheres.is_empty() {
            let attach = |view| {
                Some(wgpu::RenderPassColorAttachment {
                    view,
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
                    depth_slice: None,
                })
            };
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Field Sphere Shade"),
                color_attachments: &[attach(&targets.hdr_color.1), attach(&targets.norm_rough.1), attach(&targets.velocity.1)],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &targets.depth.1, depth_ops: None, stencil_ops: None }),
                timestamp_writes: crate::pass_timing::render_writes(&crate::pass_timing::slot("field-spheres")),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(0, lit, &[]);
            pass.set_bind_group(1, &frame.shade, &[]);
            pass.set_pipeline(&self.sphere);
            pass.draw_indirect(&f.args, 0);
        }
        if let (Some(screen), Some((splat, resolve))) = (&frame.screen, &frame.splat_resolve) {
            encoder.clear_buffer(&screen.depth, 0, None);
            encoder.clear_buffer(&screen.sums, 0, None);
            encoder.clear_buffer(&screen.motion, 0, None);
            {
                let slot = crate::pass_timing::slot("field-splat-depth");
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                    label: Some("Field Splat"),
                    timestamp_writes: crate::pass_timing::compute_writes(&slot),
                });
                pass.set_bind_group(0, lit, &[]);
                pass.set_bind_group(1, splat, &[]);
                pass.set_pipeline(&self.compute["splat_depth"]);
                dispatch_1d(&mut pass, s.splat.len() as u32 * s.tunnel_copies());
            }
            {
                let slot = crate::pass_timing::slot("field-splat-color");
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                    label: Some("Field Splat Colour"),
                    timestamp_writes: crate::pass_timing::compute_writes(&slot),
                });
                pass.set_bind_group(0, lit, &[]);
                pass.set_bind_group(1, splat, &[]);
                pass.set_pipeline(&self.compute["splat_color"]);
                dispatch_1d(&mut pass, s.splat.len() as u32 * s.tunnel_copies());
            }
            let mut pass = targets.begin_pass_timed(encoder, false, "field-resolve");
            pass.set_bind_group(0, lit, &[]);
            pass.set_bind_group(1, resolve, &[]);
            pass.set_pipeline(&self.resolve_opaque);
            pass.draw(0..3, 0..1);
            pass.set_pipeline(&self.resolve_thin);
            pass.draw(0..3, 0..1);
        }
        if !s.soft.is_empty() && s.soft_half {
            let half = f.half_target(targets.width, targets.height);
            {
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("Field Soft Half"),
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &half.1,
                        resolve_target: None,
                        ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
                        depth_slice: None,
                    })],
                    depth_stencil_attachment: None,
                    timestamp_writes: crate::pass_timing::render_writes(&crate::pass_timing::slot("field-soft")),
                    occlusion_query_set: None,
                    multiview_mask: None,
                });
                pass.set_bind_group(0, lit, &[]);
                pass.set_bind_group(1, &frame.soft, &[]);
                pass.set_pipeline(&self.soft_half);
                pass.draw(0..4, s.soft.start..s.soft.start + s.soft.len() as u32 * s.tunnel_slabs());
            }
            let group = crate::gpu_object_cache::bind_group(&f.device, Some("Field Soft Composite"), &self.composite_layout, &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&half.1) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            ]);
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Field Soft Composite"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &targets.hdr_color.1,
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
                    depth_slice: None,
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(0, &group, &[]);
            pass.set_pipeline(&self.soft_composite);
            pass.draw(0..3, 0..1);
        } else if !s.soft.is_empty() {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Field Soft"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &targets.hdr_color.1,
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
                    depth_slice: None,
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &targets.depth.1, depth_ops: None, stencil_ops: None }),
                timestamp_writes: crate::pass_timing::render_writes(&crate::pass_timing::slot("field-soft")),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(0, lit, &[]);
            pass.set_bind_group(1, &frame.soft, &[]);
            pass.set_pipeline(&self.soft);
            pass.draw(0..4, s.soft.start..s.soft.start + s.soft.len() as u32 * s.tunnel_slabs());
        }
    }
}

/// One field's groups for a frame.
pub(crate) struct PreparedField<'f> {
    field: &'f ParticleField,
    draw: wgpu::BindGroup,
    shade: wgpu::BindGroup,
    /// The point rasterizer's groups; `None` without point splats, or when
    /// the frame is too large for the device's storage binding limit.
    splat_resolve: Option<(wgpu::BindGroup, wgpu::BindGroup)>,
    soft: wgpu::BindGroup,
    shadow: wgpu::BindGroup,
    screen: Option<std::sync::Arc<ScreenBuffers>>,
}

/// The point rasterizer's per-pixel buffers: nearest depth (4 B), colour and
/// weight sums (16 B) and the front grain's motion (4 B). Split so that no
/// one binding passes the default 128 MiB limit at 3840x2160.
pub(crate) struct ScreenBuffers {
    depth: wgpu::Buffer,
    sums: wgpu::Buffer,
    motion: wgpu::Buffer,
}

/// Bytes a pixel in `ScreenBuffers::sums`.
const SUMS_BYTES_PER_PIXEL: u64 = 16;

/// A field: its particles, neighbour grid, volume and draw lists.
pub(crate) struct ParticleField {
    pub(crate) spec: FieldSpec,
    pub(crate) time: f32,
    frame: u32,
    pub(crate) loop_period: f32,
    /// Cast into the spot shadow maps (spheres, meshes, and points if
    /// `point_shadows`).
    pub(crate) casts_shadow: bool,
    pub(crate) point_shadows: bool,
    uniforms: wgpu::Buffer,
    pos: wgpu::Buffer,
    vel: wgpu::Buffer,
    home: wgpu::Buffer,
    home_b: wgpu::Buffer,
    slot: wgpu::Buffer,
    table: wgpu::Buffer,
    table_size: u32,
    sorted: wgpu::Buffer,
    accum: wgpu::Buffer,
    lists: wgpu::Buffer,
    args: wgpu::Buffer,
    segments: wgpu::Buffer,
    density: (wgpu::Texture, wgpu::TextureView),
    shade: (wgpu::Texture, wgpu::TextureView),
    glow: (wgpu::Texture, wgpu::TextureView),
    grad: (wgpu::Texture, wgpu::TextureView),
    lit: (wgpu::Texture, wgpu::TextureView),
    mesh: GpuMesh,
    vol_group: wgpu::BindGroup,
    light_group: wgpu::BindGroup,
    grid_group: wgpu::BindGroup,
    sim_group: wgpu::BindGroup,
    cull_group: wgpu::BindGroup,
    sim_layer: Option<wgpu::TextureView>,
    device: wgpu::Device,
    screen: std::sync::Mutex<Option<(u32, u32, Option<std::sync::Arc<ScreenBuffers>>)>>,
    /// The half-resolution soft target (`soft_half`), at the frame size it was made for.
    half: std::sync::Mutex<Option<(u32, u32, std::sync::Arc<(wgpu::Texture, wgpu::TextureView)>)>>,
    last_pulse: f32,
    /// Flythrough: how far into the current slab the tunnel has slid (m),
    /// and where it was when the loop started.
    travel: f32,
    travel_at_loop: f32,
    /// The state at the loop's start (position, velocity per particle).
    start: wgpu::Buffer,
    loop_start: f32,
    loop_on: bool,
    layer_rect: [f32; 4],
}

fn volume_texture(device: &wgpu::Device, label: &str, res: u32) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width: res, height: res, depth_or_array_layers: res },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D3,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    (texture, view)
}

/// A unit mesh for instanced particles (flat-shaded, ±0.5).
pub(crate) fn shape_mesh(shape: Shape) -> (Vec<Vertex>, Vec<u32>) {
    let mut vertices = Vec::new();
    let mut indices = Vec::new();
    let mut tri = |a: [f32; 3], b: [f32; 3], c: [f32; 3]| {
        let n = super::camera::normalize(super::camera::cross(super::camera::sub(b, a), super::camera::sub(c, a)));
        let base = vertices.len() as u32;
        for p in [a, b, c] {
            vertices.push(Vertex::new(p, n));
        }
        indices.extend_from_slice(&[base, base + 1, base + 2]);
    };
    match shape {
        Shape::Cube => {
            let faces: [([f32; 3], [f32; 3], [f32; 3]); 6] = [
                ([1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]),
                ([-1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, 1.0, 0.0]),
                ([0.0, 1.0, 0.0], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]),
                ([0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]),
                ([0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
                ([0.0, 0.0, -1.0], [0.0, 1.0, 0.0], [1.0, 0.0, 0.0]),
            ];
            for (n, u, v) in faces {
                let corner = |su: f32, sv: f32| std::array::from_fn(|k| (n[k] + u[k] * su + v[k] * sv) * 0.5);
                tri(corner(-1.0, -1.0), corner(1.0, -1.0), corner(1.0, 1.0));
                tri(corner(-1.0, -1.0), corner(1.0, 1.0), corner(-1.0, 1.0));
            }
        }
        _ => {
            // Octahedron (also stands in for the other solids as a mesh).
            let v = [[0.5, 0.0, 0.0], [-0.5, 0.0, 0.0], [0.0, 0.5, 0.0], [0.0, -0.5, 0.0], [0.0, 0.0, 0.5], [0.0, 0.0, -0.5]];
            for &(x, y, z) in &[(0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5)] {
                tri(v[x], v[y], v[z]);
            }
        }
    }
    (vertices, indices)
}

impl ParticleField {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue, pass: &FieldPass, spec: FieldSpec, init: FieldInit) -> Self {
        let n = spec.count.min(MAX_PARTICLES).max(1);
        let storage = |label: &str, size: u64, extra: wgpu::BufferUsages| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(label),
                size: size.max(16),
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST | extra,
                mapped_at_creation: false,
            })
        };
        let fill = |label: &str, data: &[[f32; 4]]| {
            let buffer = storage(label, u64::from(n) * 16, wgpu::BufferUsages::empty());
            if !data.is_empty() {
                queue.write_buffer(&buffer, 0, bytemuck::cast_slice(&data[..data.len().min(n as usize)]));
            }
            buffer
        };
        let pos = {
            let buffer = storage("Field Positions", u64::from(n) * 16, wgpu::BufferUsages::COPY_SRC);
            if !init.pos.is_empty() {
                queue.write_buffer(&buffer, 0, bytemuck::cast_slice(&init.pos[..init.pos.len().min(n as usize)]));
            }
            buffer
        };
        let start = storage("Field Loop Start", u64::from(n) * 32, wgpu::BufferUsages::empty());
        let vel = {
            let buffer = storage("Field Velocities", u64::from(n) * 16, wgpu::BufferUsages::COPY_SRC);
            if !init.vel.is_empty() {
                queue.write_buffer(&buffer, 0, bytemuck::cast_slice(&init.vel[..init.vel.len().min(n as usize)]));
            }
            buffer
        };
        let home = fill("Field Home", &init.home);
        let home_b = fill("Field Home B", &init.home_b);
        let neighbours = spec.neighbours.min(n);
        let table_size = neighbours.next_power_of_two().clamp(1024, 1 << 20);
        let slot = storage("Field Grid Slots", u64::from(neighbours.max(1)) * 8, wgpu::BufferUsages::empty());
        let table = storage("Field Grid Table", (u64::from(table_size) * 2 + u64::from(table_size / 1024)) * 4, wgpu::BufferUsages::empty());
        let sorted = storage("Field Grid Sorted", u64::from(neighbours.max(1)) * 4, wgpu::BufferUsages::empty());
        // 160³ volume bins are 125 MiB, inside the 128 MiB storage binding
        // limit; 192³ would be 216 MiB.
        let res = spec.volume_res.clamp(16, MAX_VOLUME_RES);
        let accum = storage("Field Volume Bins", u64::from(res).pow(3) * ACCUM_STRIDE * 4, wgpu::BufferUsages::empty());
        let list_len = spec.spheres.len() + spec.meshes.len() + spec.wires.len();
        let lists = storage("Field Draw Lists", list_len as u64 * 4, wgpu::BufferUsages::empty());
        let segment_cap = if spec.links.is_empty() { 1 } else { (spec.links.len() as u64 * spec.conn[1].max(1.0) as u64).min(2_000_000) };
        let segments = storage("Field Connectors", segment_cap * 16, wgpu::BufferUsages::empty());
        let mesh_data = shape_mesh(spec.mesh_shape);
        let mesh = GpuMesh::new(device, &mesh_data.0, &mesh_data.1);
        let mut args = [0u32; ARGS_U32];
        args[0] = 4;
        args[4] = mesh.index_count;
        args[12] = spec.wire_shape.edges() * 6;
        args[16] = 6;
        let args = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Field Draw Args"),
            contents: bytemuck::cast_slice(&args),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::INDIRECT | wgpu::BufferUsages::COPY_DST,
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Field Uniforms"),
            size: std::mem::size_of::<FieldUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let density = volume_texture(device, "Field Density", res);
        let shade = volume_texture(device, "Field Shade", res);
        let glow = volume_texture(device, "Field Glow", res);
        let grad = volume_texture(device, "Field Gradient", res);
        let lit = volume_texture(device, "Field Radiance", res);
        let b = whole;
        let tv = wgpu::BindingResource::TextureView;
        let vol_group = group(
            device,
            "Field Volume",
            &pass.vol_layout,
            &[(0, b(&uniforms)), (1, b(&pos)), (2, b(&vel)), (3, b(&home_b)), (4, b(&accum)), (5, tv(&density.1))],
        );
        let light_group = group(
            device,
            "Field Light",
            &pass.light_layout,
            &[
                (0, b(&uniforms)),
                (1, b(&accum)),
                (2, tv(&density.1)),
                (3, wgpu::BindingResource::Sampler(&pass.sampler)),
                (4, tv(&shade.1)),
                (5, tv(&glow.1)),
                (6, tv(&grad.1)),
                (7, tv(&lit.1)),
            ],
        );
        let grid_group = group(device, "Field Grid", &pass.grid_layout, &[(0, b(&uniforms)), (1, b(&pos)), (2, b(&slot)), (3, b(&table)), (4, b(&sorted))]);
        let cull_group = group(
            device,
            "Field Cull",
            &pass.cull_layout,
            &[(0, b(&uniforms)), (1, b(&pos)), (2, b(&lists)), (3, b(&args)), (4, b(&table)), (5, b(&sorted)), (6, b(&segments))],
        );
        let mut spec = spec;
        spec.count = n;
        spec.neighbours = neighbours;
        spec.volume_res = res;
        let sim_group = Self::make_sim_group(device, pass, &uniforms, [&pos, &vel, &home, &home_b, &table, &sorted, &start], &density.1, &grad.1, &pass.dummy_2d);
        Self {
            spec,
            time: 0.0,
            frame: 0,
            loop_period: 0.0,
            casts_shadow: true,
            point_shadows: true,
            uniforms,
            pos,
            vel,
            home,
            home_b,
            slot,
            table,
            table_size,
            sorted,
            accum,
            lists,
            args,
            segments,
            density,
            shade,
            glow,
            grad,
            lit,
            mesh,
            vol_group,
            light_group,
            grid_group,
            sim_group,
            cull_group,
            sim_layer: None,
            device: device.clone(),
            screen: std::sync::Mutex::new(None),
            half: std::sync::Mutex::new(None),
            last_pulse: 0.0,
            travel: 0.0,
            travel_at_loop: 0.0,
            start,
            loop_start: 0.0,
            loop_on: false,
            layer_rect: [0.0, 0.0, 1.0, 1.0],
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn make_sim_group(
        device: &wgpu::Device,
        pass: &FieldPass,
        uniforms: &wgpu::Buffer,
        buffers: [&wgpu::Buffer; 7],
        density: &wgpu::TextureView,
        grad: &wgpu::TextureView,
        layer: &wgpu::TextureView,
    ) -> wgpu::BindGroup {
        let b = whole;
        group(
            device,
            "Field Sim",
            &pass.sim_layout,
            &[
                (0, b(uniforms)),
                (1, b(buffers[0])),
                (2, b(buffers[1])),
                (3, b(buffers[2])),
                (4, b(buffers[3])),
                (5, b(buffers[4])),
                (6, b(buffers[5])),
                (7, wgpu::BindingResource::TextureView(density)),
                (8, wgpu::BindingResource::TextureView(grad)),
                (9, wgpu::BindingResource::Sampler(&pass.sampler)),
                (10, wgpu::BindingResource::TextureView(layer)),
                (11, b(buffers[6])),
            ],
        )
    }

    /// A layer's picture for the field to be born from and coloured by
    /// (target mode 3): `Backdrop::set_layer_frame`'s view, or any texture.
    pub(crate) fn set_layer(&mut self, device: &wgpu::Device, pass: &FieldPass, view: Option<&wgpu::TextureView>) {
        self.spec.layer2[2] = if view.is_some() { 1.0 } else { 0.0 };
        // The same picture every frame keeps its binding.
        if view.is_some() && self.sim_layer.as_ref() == view {
            return;
        }
        self.sim_layer = view.cloned();
        let layer = self.sim_layer.as_ref().unwrap_or(&pass.dummy_2d);
        self.sim_group = Self::make_sim_group(
            device,
            pass,
            &self.uniforms,
            [&self.pos, &self.vel, &self.home, &self.home_b, &self.table, &self.sorted, &self.start],
            &self.density.1,
            &self.grad.1,
            layer,
        );
        self.spec.layer2[2] = if view.is_some() { 1.0 } else { 0.0 };
    }

    /// `set_layer` with the picture's uv rect in its frame (a layer's
    /// source rect). Rebuilds the binding only when given a picture.
    pub(crate) fn set_layer_rect(&mut self, device: &wgpu::Device, pass: &FieldPass, view: Option<&wgpu::TextureView>, rect: [f32; 4]) {
        self.layer_rect = rect;
        if view.is_some() || self.sim_layer.is_some() {
            self.set_layer(device, pass, view);
        }
    }

    fn half_target(&self, width: u32, height: u32) -> std::sync::Arc<(wgpu::Texture, wgpu::TextureView)> {
        let mut guard = self.half.lock().unwrap();
        if let Some((w, h, t)) = guard.as_ref() {
            if *w == width && *h == height {
                return t.clone();
            }
        }
        let texture = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Field Soft Half"),
            size: wgpu::Extent3d { width: width.div_ceil(2).max(1), height: height.div_ceil(2).max(1), depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: HDR_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = texture.create_view(&Default::default());
        let t = std::sync::Arc::new((texture, view));
        *guard = Some((width, height, t.clone()));
        t
    }

    fn screen_buffers(&self, width: u32, height: u32) -> Option<std::sync::Arc<ScreenBuffers>> {
        let mut guard = self.screen.lock().unwrap();
        if let Some((w, h, buffers)) = guard.as_ref() {
            if *w == width && *h == height {
                return buffers.clone();
            }
        }
        let pixels = u64::from(width) * u64::from(height);
        let limits = self.device.limits();
        let max_binding = u64::from(limits.max_storage_buffer_binding_size).min(limits.max_buffer_size);
        if pixels * SUMS_BYTES_PER_PIXEL > max_binding {
            // Larger than this device can bind: draw no point splats rather
            // than fail validation (and lose the device) every frame.
            eprintln!("[GhostRenderCore] particle field: {width}x{height} is past the storage binding limit; point splats skipped");
            *guard = Some((width, height, None));
            return None;
        }
        let make = |label: &str, size: u64| {
            self.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(label),
                size,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        };
        let buffers = Some(std::sync::Arc::new(ScreenBuffers {
            depth: make("Field Splat Depth", pixels * 4),
            sums: make("Field Splat Sums", pixels * SUMS_BYTES_PER_PIXEL),
            motion: make("Field Splat Motion", pixels * 4),
        }));
        *guard = Some((width, height, buffers.clone()));
        buffers
    }

    /// Start an exact loop of `period` seconds here: the current state is
    /// kept, and the last `loop_blend` of every period eases back onto it,
    /// landing exactly as the period closes (flow and orbits already close
    /// through `lf`). `period` 0 turns it off.
    pub(crate) fn mark_loop_start(&mut self, encoder: &mut wgpu::CommandEncoder, period: f32) {
        self.loop_period = period.max(0.0);
        self.loop_on = period > 0.0;
        self.loop_start = self.time;
        self.travel_at_loop = self.travel;
        if self.loop_on {
            // Positions in the first half, velocities in the second.
            let n = u64::from(self.spec.count);
            encoder.copy_buffer_to_buffer(&self.pos, 0, &self.start, 0, n * 16);
            encoder.copy_buffer_to_buffer(&self.vel, 0, &self.start, n * 16, n * 16);
        }
    }

    /// GPU memory this field holds.
    pub(crate) fn memory_bytes(&self) -> u64 {
        let screen = self.screen.lock().unwrap().as_ref().map_or(0, |(w, h, b)| if b.is_some() { u64::from(*w) * u64::from(*h) * 24 } else { 0 });
        self.pos.size() * 4 + self.slot.size() + self.table.size() + self.sorted.size() + self.accum.size() + self.lists.size() + self.segments.size()
            + u64::from(self.spec.volume_res).pow(3) * 8 * 5
            + screen
    }

    /// Advance the clock and upload this frame's parameters.
    pub(crate) fn update(&mut self, queue: &wgpu::Queue, dt: f32) {
        let s = &self.spec;
        let m = s.motion;
        let rate = if m.active { 1.0 + (m.rate - 1.0) * s.music_gain.min(1.0) } else { 1.0 };
        let dt = (dt * s.speed * rate).clamp(0.0, 1.0 / 20.0);
        self.time += dt;
        self.frame = self.frame.wrapping_add(1);
        let g = s.music_gain;
        let (swell, pulse, glide) = if m.active { (m.swell * g, (m.pulse * g).min(1.0), m.glide * g) } else { (0.0, 0.0, 0.0) };
        // A surge (rising edge) kicks outward once; it eases off on its own.
        let kick = (pulse - self.last_pulse).max(0.0);
        self.last_pulse = pulse;
        // The flythrough slides on the field's own clock (the music's rate
        // included); in an exact loop at a whole number of slabs a period.
        let gap = s.tunnel[1].max(0.01);
        let tunnel_speed = s.tunnel[2] * (1.0 + s.tunnel2[2] * swell);
        if self.loop_on && self.loop_period > 0.0 {
            let rate = super::loop_rate(s.tunnel[2] / gap, self.loop_period);
            self.travel = (self.travel_at_loop + rate * gap * (self.time - self.loop_start)).rem_euclid(gap);
        } else {
            self.travel = (self.travel + tunnel_speed * dt).rem_euclid(gap);
        }
        let tunnel_v = if self.loop_on && self.loop_period > 0.0 { super::loop_rate(s.tunnel[2] / gap, self.loop_period) * gap } else { tunnel_speed };
        // A mirrored picture reads its frame right to left.
        let rect = if s.tunnel2[1] > 0.5 { [self.layer_rect[0] + self.layer_rect[2], self.layer_rect[1], -self.layer_rect[2], self.layer_rect[3]] } else { self.layer_rect };
        let voxel = s.volume_half * 2.0 / s.volume_res as f32;
        let corner = [s.volume_center[0] - s.volume_half, s.volume_center[1] - s.volume_half, s.volume_center[2] - s.volume_half];
        let mut curl = s.curl;
        curl[0] *= 1.0 + 0.6 * swell;
        let mut look = s.look;
        look[1] *= 1.0 + 0.8 * swell;
        let mut nuclei = [[0.0f32; 4]; MAX_NUCLEI];
        for (slot, n) in nuclei.iter_mut().zip(&s.nuclei) {
            *slot = *n;
        }
        let range = |r: &Range<u32>| [r.start.min(s.count), r.end.min(s.count)];
        let [a, b] = range(&s.splat);
        let [c, d] = range(&s.spheres);
        let [e, f] = range(&s.meshes);
        let [g, h] = range(&s.wires);
        let [i, j] = range(&s.soft);
        let [k, l] = range(&s.links);
        let mut wire = s.wire;
        wire[1] = s.wire_shape.id();
        let uniforms = FieldUniforms {
            n: [s.count, s.neighbours, self.frame, self.table_size],
            r_splat: [a, b, c, d],
            r_mesh: [e, f, g, h],
            r_soft: [i, j, k, l],
            v: [
                [self.time, dt, self.loop_period, s.cell],
                [corner[0], corner[1], corner[2], voxel],
                [s.volume_res as f32, s.density, s.extinction, s.occlusion],
                curl,
                s.drift,
                s.swirl,
                s.swirl_center,
                s.atoms,
                s.atoms2,
                s.boids,
                s.sph,
                s.phys,
                s.target,
                s.target2,
                s.emit,
                s.emit_center,
                s.palette[0],
                s.palette[1],
                s.palette[2],
                s.palette[3],
                look,
                s.look2,
                s.look3,
                s.sphere,
                s.sphere2,
                s.mesh,
                s.mesh2,
                wire,
                s.conn,
                s.puff,
                // z: how many scene pixels a soft pixel spans (its depth lookup).
                [s.puff2[0], s.puff2[1], if s.soft_half { 2.0 } else { 1.0 }, s.puff2[3]],
                [s.shock_origin[0], s.shock_origin[1], s.shock_origin[2], kick * 40.0 * s.shock_gain],
                [swell, pulse, glide, if m.active { m.level } else { 1.0 }],
                s.layer,
                s.layer2,
                [s.trace_distance, s.glass_shadow, s.core_intensity, s.cores as f32],
                [s.core_color[0], s.core_color[1], s.core_color[2], s.core_size],
                [self.loop_start, s.loop_blend, if self.loop_on { 1.0 } else { 0.0 }, s.spark_tint],
                rect,
                s.deformation,
                s.ramp[0],
                s.ramp[1],
                s.ramp[2],
                s.ramp[3],
                s.ramp[4],
                s.ramp[5],
                s.spin,
                s.wells,
                s.wells2,
                s.chase,
                s.link_a,
                s.link_b,
                s.ink[0],
                s.ink[1],
                s.ink[2],
                // A hit (the surge's rising edge) respawns this share once.
                [s.ink[3][0], s.ink[3][1], s.ink[3][2] * (kick * 3.0).min(1.0), s.ink[3][3]],
                [if s.tunnel[0] < 0.5 { 0.0 } else { s.tunnel_slabs() as f32 }, gap, self.travel, s.tunnel[3]],
                [(s.tunnel2[0].round()).clamp(1.0, 8.0), tunnel_v, 0.0, 0.0],
            ],
            nuclei,
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&uniforms));
        queue.write_buffer(&self.args, 48, bytemuck::bytes_of(&(s.wire_shape.edges() * 6)));
    }
}

// ---- CPU point sets: what fields are born on and morph between ----

/// A small deterministic generator (xorshift).
pub(crate) struct Rng(pub(crate) u64);

impl Rng {
    pub(crate) fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 40) as f32 / (1u64 << 24) as f32
    }
    pub(crate) fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.next()
    }
    pub(crate) fn ball(&mut self) -> Vec3 {
        loop {
            let p = [self.range(-1.0, 1.0), self.range(-1.0, 1.0), self.range(-1.0, 1.0)];
            if p[0] * p[0] + p[1] * p[1] + p[2] * p[2] <= 1.0 {
                return p;
            }
        }
    }
}

/// `n` points on a mesh's surface, area-weighted.
pub(crate) fn sample_mesh(vertices: &[Vertex], indices: &[u32], n: usize, rng: &mut Rng) -> Vec<Vec3> {
    let tri = |t: usize| [0, 1, 2].map(|k| vertices[indices[t * 3 + k] as usize].position);
    let count = indices.len() / 3;
    let mut cumulative = Vec::with_capacity(count);
    let mut total = 0.0f32;
    for t in 0..count {
        let [a, b, c] = tri(t);
        let cr = super::camera::cross(super::camera::sub(b, a), super::camera::sub(c, a));
        total += 0.5 * (cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2]).sqrt();
        cumulative.push(total);
    }
    (0..n)
        .map(|_| {
            let pick = rng.next() * total;
            let t = cumulative.partition_point(|&c| c < pick).min(count - 1);
            let [a, b, c] = tri(t);
            let (mut u, mut v) = (rng.next(), rng.next());
            if u + v > 1.0 {
                u = 1.0 - u;
                v = 1.0 - v;
            }
            std::array::from_fn(|k| a[k] + (b[k] - a[k]) * u + (c[k] - a[k]) * v)
        })
        .collect()
}

/// `n` points where `sdf` is within `shell` of zero (a surface) or below
/// zero (`shell` < 0: the solid), inside a box of half size `half`.
pub(crate) fn sample_sdf(sdf: impl Fn(Vec3) -> f32, center: Vec3, half: f32, shell: f32, n: usize, rng: &mut Rng) -> Vec<Vec3> {
    let mut out = Vec::with_capacity(n);
    let mut tries = 0usize;
    while out.len() < n && tries < n * 400 {
        tries += 1;
        let p = [center[0] + rng.range(-half, half), center[1] + rng.range(-half, half), center[2] + rng.range(-half, half)];
        let d = sdf(p);
        if (shell >= 0.0 && d.abs() <= shell) || (shell < 0.0 && d <= 0.0) {
            out.push(p);
        }
    }
    while out.len() < n {
        let k = out.len() % out.len().max(1);
        out.push(out.get(k).copied().unwrap_or(center));
    }
    out
}

/// Match `src` to `dst` (same length) so that neighbours stay neighbours:
/// split both at their medians along the same axis, recursively, cycling
/// axes. Each matched cell holds the same share of both sets, so a morph
/// moves every region to its counterpart without paths crossing in bulk.
/// Returns `perm` with `src[i] -> dst[perm[i]]`.
pub(crate) fn matched_assignment(src: &[Vec3], dst: &[Vec3], axes: &[usize]) -> Vec<usize> {
    assert_eq!(src.len(), dst.len());
    let mut a: Vec<usize> = (0..src.len()).collect();
    let mut b: Vec<usize> = (0..dst.len()).collect();
    let mut perm = vec![0usize; src.len()];
    fn split(a: &mut [usize], b: &mut [usize], src: &[Vec3], dst: &[Vec3], axes: &[usize], depth: usize, perm: &mut [usize]) {
        if a.len() <= 1 {
            if let (Some(&i), Some(&j)) = (a.first(), b.first()) {
                perm[i] = j;
            }
            return;
        }
        if a.len() <= 4 {
            let axis = axes[depth % axes.len()];
            a.sort_by(|&x, &y| src[x][axis].total_cmp(&src[y][axis]));
            b.sort_by(|&x, &y| dst[x][axis].total_cmp(&dst[y][axis]));
            for (&i, &j) in a.iter().zip(b.iter()) {
                perm[i] = j;
            }
            return;
        }
        let axis = axes[depth % axes.len()];
        let mid = a.len() / 2;
        a.select_nth_unstable_by(mid, |&x, &y| src[x][axis].total_cmp(&src[y][axis]));
        b.select_nth_unstable_by(mid, |&x, &y| dst[x][axis].total_cmp(&dst[y][axis]));
        let (a0, a1) = a.split_at_mut(mid);
        let (b0, b1) = b.split_at_mut(mid);
        split(a0, b0, src, dst, axes, depth + 1, perm);
        split(a1, b1, src, dst, axes, depth + 1, perm);
    }
    split(&mut a, &mut b, src, dst, axes, 0, &mut perm);
    perm
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn particle_field_wgsl_validates() {
        for (name, source) in shader_sources() {
            let module = naga::front::wgsl::parse_str(&source).unwrap_or_else(|e| panic!("{name}: {}", e.emit_to_string(&source)));
            naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all())
                .validate(&module)
                .unwrap_or_else(|e| panic!("{name}: {e:?}"));
        }
    }

    /// Every mode at once, on a device with the render core's own limits
    /// (8 storage buffers a stage): no validation errors, and the field
    /// changes the picture.
    #[test]
    fn particle_field_renders_every_mode_within_core_limits() {
        use super::super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, SpotLight, camera::Camera, read_texture, test_gpu_core_limits};
        let Some(gpu) = test_gpu_core_limits() else { return };
        let (w, h) = (320u32, 180u32);
        let mut forge = GhostForge::new(&gpu.device, &gpu.queue, w, h);
        let n = 20_000u32;
        let mut rng = Rng(3);
        let mut init = FieldInit::default();
        for k in 0..n {
            let b = rng.ball();
            init.pos.push([b[0], 1.5 + b[1], b[2], if k < 4000 { 0.03 } else { 0.004 }]);
            init.vel.push([0.0; 4]);
            init.home.push([b[0], 1.5 + b[1], b[2], rng.next()]);
            init.home_b.push([b[0] * 0.5, 1.5 + b[1] * 0.5, b[2] * 0.5, pack_color([0.8, 0.5, 0.3])]);
        }
        let spec = FieldSpec {
            count: n,
            neighbours: 8000,
            cell: 0.15,
            splat: 8000..n,
            spheres: 0..1000,
            meshes: 1000..2000,
            wires: 2000..3000,
            soft: 3000..3500,
            links: 3500..8000,
            volume_res: 32,
            boids: [1.0, 0.2, 1.0, 3.0],
            sph: [6.0, 1.0, 0.2, 0.5],
            target: [1.0, 1.0, 0.5, 0.5],
            look: [0.05, 4.0, 1.0, 1.0],
            sphere2: [1.5, 1.0, 0.0, 4.0],
            emit: [2.0, 1.0, 3.0, 0.5],
            emit_center: [0.0, 1.5, 0.0, 0.5],
            motion: AudioMotion { active: true, rate: 1.0, swell: 0.5, pulse: 1.0, ..Default::default() },
            ..FieldSpec::default()
        };
        let mut field = ParticleField::new(&gpu.device, &gpu.queue, forge.field_pass(), spec, init);
        let output = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: super::super::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        let cam = Camera { position: [0.0, 1.6, 5.0], target: [0.0, 1.5, 0.0], ..Camera::default() };
        let light = SpotLight {
            position: [-2.0, 5.0, 2.0],
            target: [0.0, 1.5, 0.0],
            color: [1.0; 3],
            intensity: 600.0,
            outer_angle: 0.6,
            inner_angle: 0.3,
            gobo: 0.0,
            gobo_scale: 1.0,
            softness: 1.0,
            casts_shadow: true,
        };
        let mut mean = [0.0f64; 2];
        for (pass, with_field) in [false, true].into_iter().enumerate() {
            for _ in 0..4 {
                field.update(&gpu.queue, 1.0 / 60.0);
                let scene = ForgeScene {
                    camera: cam,
                    prev_camera: cam,
                    lights: vec![light],
                    fog: FogSettings { density: 0.0, height_falloff: 0.2, anisotropy: 0.3, noise: 0.0, albedo: [1.0; 3], ambient: 0.0, ground: 0.0, far: 30.0 },
                    optics: OpticsSettings { taa: true, ssr: 1.0, ..OpticsSettings::default() },
                    ambient: Ambient { sky: [0.02; 3], ground: [0.01; 3], strips: 0.2 },
                    meshes: Vec::new(),
                    particles: None,
                    swarm: None,
                    particle_systems: Vec::new(),
                    splats: Vec::new(),
                    fields: if with_field { vec![&field] } else { Vec::new() },
                    time: 1.0,
                };
                let mut encoder = gpu.device.create_command_encoder(&Default::default());
                forge.render(&gpu.device, &gpu.queue, &mut encoder, &scene, &view);
                gpu.queue.submit([encoder.finish()]);
            }
            let pixels = read_texture(&gpu, &output, 4);
            mean[pass] = pixels.iter().map(|&v| f64::from(v)).sum::<f64>() / pixels.len() as f64;
        }
        let errors = gpu.errors.lock().unwrap();
        assert!(errors.is_empty(), "GPU errors: {:?}", errors.first());
        assert!(mean[1] > mean[0] + 1.0, "the field drew nothing: {mean:?}");
    }

    /// Emitters (Ink Cloud): discrete emitters with their own dye, puffs
    /// that grow and fade over life, drawn at half resolution and laid over
    /// the frame, on the core's limits without a validation error; a hit
    /// respawns a share at the emitters.
    #[test]
    fn particle_field_emitters_draw_soft_at_half_resolution() {
        use super::super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, SpotLight, camera::Camera, read_texture, test_gpu_core_limits};
        let Some(gpu) = test_gpu_core_limits() else { return };
        let (w, h) = (321u32, 181u32);
        let mut forge = GhostForge::new(&gpu.device, &gpu.queue, w, h);
        let desc = super::super::particle_field_scene::FieldDesc::parse(&serde_json::json!({
            "count": 6000, "start": { "shape": "emitters", "size": 0.4, "center": [0, 1.0, 0], "n": 3 },
            "emit": [5, 1, 2, 0.4], "emitCenter": [0, 1.0, 0, 0.02], "phys": [-0.3, -50, 0, 0], "drift": [0, 0, 0, 0.6],
            "dye": { "colors": [[1, 0, 0], [0, 1, 0], [0, 0, 1]], "emitters": 3 },
            "modes": { "grains": false, "puffs": 1 }, "puff": [0.02, 0.08, 0.8, 6], "puff2": [1, 1, 0, 0],
            "palette": { "a": [0, 0, 0, 0], "b": [0, 0, 0, 1], "c": [0, 0, 0, 1], "d": [0, 0, 0, 0] },
            "ink": [0.1, 0.1, 0.1, 0.5], "ink2": [0.05, 0, 0, 0.2], "ink3": [4, 1, 0.5, 2.5], "ink4": [3, 0.05, 0.5, 3],
            "swirl": [0, 1, 0, 0.5], "softHalf": true, "volumeRes": 32,
        }));
        assert!(desc.spec.soft_half);
        assert_eq!(desc.spec.soft, 0..6000);
        assert!(desc.spec.splat.is_empty());
        let init = desc.init();
        // Particle k is born on emitter k % 3, in that emitter's dye.
        assert_eq!(init.home_b[4][3].to_bits(), pack_color([0.0, 1.0, 0.0]).to_bits());
        let mut field = ParticleField::new(&gpu.device, &gpu.queue, forge.field_pass(), desc.spec.clone(), init);
        let output = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: super::super::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        let cam = Camera { position: [0.0, 1.4, 3.0], target: [0.0, 1.3, 0.0], ..Camera::default() };
        let light = SpotLight {
            position: [-2.0, 5.0, 2.0], target: [0.0, 1.3, 0.0], color: [1.0; 3], intensity: 600.0,
            outer_angle: 0.6, inner_angle: 0.3, gobo: 0.0, gobo_scale: 1.0, softness: 1.0, casts_shadow: true,
        };
        let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut mean = [0.0f64; 2];
        for (pass, with_field) in [false, true].into_iter().enumerate() {
            for f in 0..30 {
                // A hit on the last frames.
                field.spec.motion = AudioMotion { active: true, rate: 1.0, pulse: if f > 26 { 1.0 } else { 0.0 }, ..Default::default() };
                field.update(&gpu.queue, 1.0 / 60.0);
                let scene = ForgeScene {
                    camera: cam,
                    prev_camera: cam,
                    lights: vec![light],
                    fog: FogSettings { density: 0.0, height_falloff: 0.2, anisotropy: 0.3, noise: 0.0, albedo: [1.0; 3], ambient: 0.0, ground: 0.0, far: 30.0 },
                    optics: OpticsSettings { taa: true, ..OpticsSettings::default() },
                    ambient: Ambient { sky: [0.02; 3], ground: [0.01; 3], strips: 0.2 },
                    meshes: Vec::new(),
                    particles: None,
                    swarm: None,
                    particle_systems: Vec::new(),
                    splats: Vec::new(),
                    fields: if with_field { vec![&field] } else { Vec::new() },
                    time: 1.0,
                };
                let mut encoder = gpu.device.create_command_encoder(&Default::default());
                forge.render(&gpu.device, &gpu.queue, &mut encoder, &scene, &view);
                gpu.queue.submit([encoder.finish()]);
            }
            let pixels = read_texture(&gpu, &output, 4);
            mean[pass] = pixels.iter().map(|&v| f64::from(v)).sum::<f64>() / pixels.len() as f64;
        }
        let scoped = pollster::block_on(scope.pop());
        assert!(scoped.is_none(), "validation error: {scoped:?}");
        let errors = gpu.errors.lock().unwrap();
        assert!(errors.is_empty(), "GPU errors: {:?}", errors.first());
        assert!(mean[1] > mean[0] + 0.5, "the ink drew nothing: {mean:?}");
    }

    /// A 3840x2160 frame on the render core's own limits (128 MiB storage
    /// bindings): point splats render without a validation error, a field
    /// with no splats holds no per-pixel buffers, and an oversized volume is
    /// capped inside one binding.
    #[test]
    fn particle_field_renders_at_4k_within_core_limits() {
        use super::super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, camera::Camera, read_texture, test_gpu_core_limits};
        let Some(gpu) = test_gpu_core_limits() else { return };
        let (w, h) = (3840u32, 2160u32);
        let mut forge = GhostForge::new(&gpu.device, &gpu.queue, w, h);
        let n = 20_000u32;
        let make_init = || {
            let mut rng = Rng(5);
            let mut init = FieldInit::default();
            for _ in 0..n {
                let b = rng.ball();
                init.pos.push([b[0], 1.5 + b[1], b[2], 0.01]);
                init.home_b.push([b[0], 1.5 + b[1], b[2], pack_color([0.9, 0.6, 0.3])]);
            }
            init
        };
        let splats = FieldSpec { count: n, splat: 2000..n, spheres: 0..2000, volume_res: 192, look: [0.05, 4.0, 1.0, 1.0], ..FieldSpec::default() };
        let spheres_only = FieldSpec { count: n, splat: 0..0, spheres: 0..n, volume_res: 32, ..FieldSpec::default() };
        let mut field = ParticleField::new(&gpu.device, &gpu.queue, forge.field_pass(), splats, make_init());
        let mut plain = ParticleField::new(&gpu.device, &gpu.queue, forge.field_pass(), spheres_only, make_init());
        assert_eq!(field.spec.volume_res, MAX_VOLUME_RES);
        let output = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: super::super::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        let cam = Camera { position: [0.0, 1.6, 5.0], target: [0.0, 1.5, 0.0], ..Camera::default() };
        for _ in 0..2 {
            field.update(&gpu.queue, 1.0 / 60.0);
            plain.update(&gpu.queue, 1.0 / 60.0);
            let scene = ForgeScene {
                camera: cam,
                prev_camera: cam,
                lights: Vec::new(),
                fog: FogSettings { density: 0.0, height_falloff: 0.2, anisotropy: 0.3, noise: 0.0, albedo: [1.0; 3], ambient: 0.0, ground: 0.0, far: 30.0 },
                optics: OpticsSettings { taa: true, ..OpticsSettings::default() },
                ambient: Ambient { sky: [0.05; 3], ground: [0.02; 3], strips: 0.2 },
                meshes: Vec::new(),
                particles: None,
                swarm: None,
                particle_systems: Vec::new(),
                splats: Vec::new(),
                fields: vec![&field, &plain],
                time: 1.0,
            };
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            forge.render(&gpu.device, &gpu.queue, &mut encoder, &scene, &view);
            gpu.queue.submit([encoder.finish()]);
        }
        let pixels = read_texture(&gpu, &output, 4);
        let errors = gpu.errors.lock().unwrap();
        assert!(errors.is_empty(), "GPU errors at 4K: {:?}", errors.first());
        assert!(pixels.iter().any(|&v| v > 0), "nothing drawn at 4K");
        assert!(field.screen.lock().unwrap().as_ref().is_some_and(|(_, _, b)| b.is_some()), "splats got no screen buffers");
        assert!(plain.screen.lock().unwrap().is_none(), "a field without splats allocated screen buffers");
    }

    /// A live connector reach far past the grid cell (reach 1 m over a
    /// 2 cm cell, 50 cells each way unclamped) finishes promptly and cleanly.
    #[test]
    fn particle_field_connectors_bound_their_search() {
        use super::super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, camera::Camera, test_gpu_core_limits};
        let Some(gpu) = test_gpu_core_limits() else { return };
        let (w, h) = (160u32, 90u32);
        let mut forge = GhostForge::new(&gpu.device, &gpu.queue, w, h);
        let n = 20_000u32;
        let mut rng = Rng(7);
        let mut init = FieldInit::default();
        for _ in 0..n {
            let b = rng.ball();
            init.pos.push([b[0] * 0.5, 1.5 + b[1] * 0.5, b[2] * 0.5, 0.004]);
        }
        let spec = FieldSpec { count: n, neighbours: n, cell: 0.02, links: 0..n, splat: 0..0, volume_res: 32, conn: [1.0, 3.0, 1.0, 1.0], ..FieldSpec::default() };
        let mut field = ParticleField::new(&gpu.device, &gpu.queue, forge.field_pass(), spec, init);
        let output = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: super::super::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        let cam = Camera { position: [0.0, 1.6, 3.0], target: [0.0, 1.5, 0.0], ..Camera::default() };
        let started = std::time::Instant::now();
        for _ in 0..3 {
            field.update(&gpu.queue, 1.0 / 60.0);
            let scene = ForgeScene {
                camera: cam,
                prev_camera: cam,
                lights: Vec::new(),
                fog: FogSettings { density: 0.0, height_falloff: 0.2, anisotropy: 0.3, noise: 0.0, albedo: [1.0; 3], ambient: 0.0, ground: 0.0, far: 30.0 },
                optics: OpticsSettings::default(),
                ambient: Ambient { sky: [0.02; 3], ground: [0.01; 3], strips: 0.2 },
                meshes: Vec::new(),
                particles: None,
                swarm: None,
                particle_systems: Vec::new(),
                splats: Vec::new(),
                fields: vec![&field],
                time: 1.0,
            };
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            forge.render(&gpu.device, &gpu.queue, &mut encoder, &scene, &view);
            gpu.queue.submit([encoder.finish()]);
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let errors = gpu.errors.lock().unwrap();
        assert!(errors.is_empty(), "GPU errors: {:?}", errors.first());
        assert!(started.elapsed() < std::time::Duration::from_secs(10), "connector search took {:?}", started.elapsed());
    }

    fn read_positions(gpu: &super::super::TestGpu, field: &ParticleField) -> Vec<[f32; 4]> {
        let size = field.pos.size();
        let staging = gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        encoder.copy_buffer_to_buffer(&field.pos, 0, &staging, 0, size);
        gpu.queue.submit([encoder.finish()]);
        staging.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let out = bytemuck::cast_slice(&staging.slice(..).get_mapped_range().unwrap()).to_vec();
        out
    }

    /// A flythrough's slide snaps to a whole number of slabs a loop: a
    /// period after the loop starts the tunnel stands where it started (the
    /// slabs are copies of one another), though it flew on in between.
    #[test]
    fn a_flythrough_closes_its_flight_in_a_loop() {
        let Some(gpu) = super::super::test_gpu_core_limits() else { return };
        let forge = super::super::GhostForge::new(&gpu.device, &gpu.queue, 64, 64);
        let mut init = FieldInit::default();
        init.pos.push([0.0, 0.0, 0.0, 0.004]);
        let spec = FieldSpec { count: 1, splat: 0..1, volume_res: 16, tunnel: [4.0, 2.0, 0.83, 0.1], tunnel2: [3.0, 0.0, 0.0, 0.0], ..FieldSpec::default() };
        assert_eq!(spec.tunnel_copies(), 12);
        let mut field = ParticleField::new(&gpu.device, &gpu.queue, forge.field_pass(), spec, init);
        for _ in 0..37 {
            field.update(&gpu.queue, 1.0 / 60.0);
        }
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        field.mark_loop_start(&mut encoder, 4.0);
        let start = field.travel;
        let mut moved = 0.0f32;
        for _ in 0..240 {
            field.update(&gpu.queue, 1.0 / 60.0);
            moved = moved.max((field.travel - start).abs());
        }
        assert!(moved > 0.5, "the tunnel never flew: {moved}");
        let gap = (field.travel - start).abs();
        assert!(gap.min(2.0 - gap) < 1e-3, "the flight did not close: {} vs {start}", field.travel);
        // Off: no copies, no slide.
        assert_eq!(FieldSpec::default().tunnel_copies(), 1);
    }

    /// After `mark_loop_start`, a period later every particle is exactly
    /// where it started, though the flow moved it in between.
    #[test]
    fn particle_field_loops_exactly() {
        use super::super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, camera::Camera, test_gpu_core_limits};
        let Some(gpu) = test_gpu_core_limits() else { return };
        let (w, h) = (160u32, 90u32);
        let mut forge = GhostForge::new(&gpu.device, &gpu.queue, w, h);
        let n = 4096u32;
        let mut rng = Rng(11);
        let mut init = FieldInit::default();
        for _ in 0..n {
            let b = rng.ball();
            init.pos.push([b[0], 1.5 + b[1], b[2], 0.004]);
        }
        let spec = FieldSpec { count: n, splat: 0..n, volume_res: 32, curl: [0.8, 1.2, 0.3, 0.3], drift: [0.0, 0.0, 0.0, 2.0], ..FieldSpec::default() };
        let mut field = ParticleField::new(&gpu.device, &gpu.queue, forge.field_pass(), spec, init);
        let output = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: super::super::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        let cam = Camera { position: [0.0, 1.6, 5.0], target: [0.0, 1.5, 0.0], ..Camera::default() };
        let mut step = |field: &mut ParticleField, forge: &mut GhostForge| {
            field.update(&gpu.queue, 1.0 / 60.0);
            let scene = ForgeScene {
                camera: cam,
                prev_camera: cam,
                lights: Vec::new(),
                fog: FogSettings { density: 0.0, height_falloff: 0.2, anisotropy: 0.3, noise: 0.0, albedo: [1.0; 3], ambient: 0.0, ground: 0.0, far: 30.0 },
                optics: OpticsSettings::default(),
                ambient: Ambient { sky: [0.02; 3], ground: [0.01; 3], strips: 0.2 },
                meshes: Vec::new(),
                particles: None,
                swarm: None,
                particle_systems: Vec::new(),
                splats: Vec::new(),
                fields: vec![&*field],
                time: 1.0,
            };
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            forge.render(&gpu.device, &gpu.queue, &mut encoder, &scene, &view);
            gpu.queue.submit([encoder.finish()]);
        };
        for _ in 0..10 {
            step(&mut field, &mut forge);
        }
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        field.mark_loop_start(&mut encoder, 1.0);
        gpu.queue.submit([encoder.finish()]);
        let start = read_positions(&gpu, &field);
        for _ in 0..30 {
            step(&mut field, &mut forge);
        }
        let middle = read_positions(&gpu, &field);
        for _ in 0..30 {
            step(&mut field, &mut forge);
        }
        let end = read_positions(&gpu, &field);
        let moved = start.iter().zip(&middle).map(|(a, b)| (a[0] - b[0]).abs() + (a[1] - b[1]).abs() + (a[2] - b[2]).abs()).fold(0.0f32, f32::max);
        let back = start.iter().zip(&end).map(|(a, b)| (a[0] - b[0]).abs() + (a[1] - b[1]).abs() + (a[2] - b[2]).abs()).fold(0.0f32, f32::max);
        assert!(moved > 0.05, "the flow should move particles mid-loop ({moved})");
        assert!(back < 1e-5, "a period later every particle is back where it started ({back})");
        assert!(gpu.errors.lock().unwrap().is_empty());
    }

    #[test]
    fn a_curtain_spreads_evenly_over_the_segments_around_a_break() {
        use super::super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, camera::Camera, test_gpu_core_limits};
        let Some(gpu) = test_gpu_core_limits() else { return };
        let (w, h) = (64u32, 36u32);
        let mut forge = GhostForge::new(&gpu.device, &gpu.queue, w, h);
        let n = 8192u32;
        let mut init = FieldInit::default();
        let mut rng = Rng(3);
        for _ in 0..n {
            let b = rng.ball();
            init.pos.push([2.5 + b[0], 1.0 + b[1], b[2], 0.004]);
        }
        // A filament (height 0) along x = 0..5, broken at point 2: whole
        // segments 0-1, 3-4 and 4-5.
        let nuclei: Vec<[f32; 4]> = (0..6).map(|k| [k as f32, 1.0, 0.0, if k == 2 { -1.0 } else { 0.0 }]).collect();
        let spec = FieldSpec {
            count: n, splat: 0..n, volume_res: 16,
            curl: [0.0; 4], drift: [0.0; 4], phys: [0.0, -100.0, 0.0, 0.0],
            target: [4.0, 40.0, 1.0, 2.0], target2: [12.0, 1.0, 0.0, 0.0], atoms: [6.0, 0.0, 0.0, 0.01],
            nuclei,
            ..FieldSpec::default()
        };
        let mut field = ParticleField::new(&gpu.device, &gpu.queue, forge.field_pass(), spec, init);
        let output = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: super::super::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        let cam = Camera { position: [2.5, 1.0, 6.0], target: [2.5, 1.0, 0.0], ..Camera::default() };
        for _ in 0..180 {
            field.update(&gpu.queue, 1.0 / 60.0);
            let scene = ForgeScene {
                camera: cam,
                prev_camera: cam,
                lights: Vec::new(),
                fog: FogSettings { density: 0.0, height_falloff: 0.2, anisotropy: 0.3, noise: 0.0, albedo: [1.0; 3], ambient: 0.0, ground: 0.0, far: 30.0 },
                optics: OpticsSettings::default(),
                ambient: Ambient { sky: [0.02; 3], ground: [0.01; 3], strips: 0.2 },
                meshes: Vec::new(),
                particles: None,
                swarm: None,
                particle_systems: Vec::new(),
                splats: Vec::new(),
                fields: vec![&field],
                time: 1.0,
            };
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            forge.render(&gpu.device, &gpu.queue, &mut encoder, &scene, &view);
            gpu.queue.submit([encoder.finish()]);
        }
        let pos = read_positions(&gpu, &field);
        let mut counts = [0u32; 5];
        for p in &pos {
            if (p[1] - 1.0).abs() < 0.1 && (0.0..5.0).contains(&p[0]) { counts[p[0] as usize] += 1; }
        }
        // (A few may still be on their way across.)
        assert!(counts[1] + counts[2] < n / 200, "nothing settles on the broken segments: {counts:?}");
        let whole = [counts[0], counts[3], counts[4]];
        let (lo, hi) = (*whole.iter().min().unwrap() as f32, *whole.iter().max().unwrap() as f32);
        assert!(lo > n as f32 * 0.25, "every whole segment holds its share: {counts:?}");
        assert!(hi / lo < 1.25, "no segment after the break holds double: {counts:?}");
        assert!(gpu.errors.lock().unwrap().is_empty());
    }

    #[test]
    fn matched_assignment_is_a_permutation_and_keeps_order() {
        let mut rng = Rng(7);
        let src: Vec<Vec3> = (0..1000).map(|_| [rng.next(), rng.next(), 0.0]).collect();
        let dst: Vec<Vec3> = (0..1000).map(|_| [rng.next() * 4.0, rng.next() * 4.0, 1.0]).collect();
        let perm = matched_assignment(&src, &dst, &[0, 1]);
        let mut seen = vec![false; 1000];
        for &j in &perm {
            assert!(!seen[j]);
            seen[j] = true;
        }
        // Left half of the source lands in the left half of the target.
        let left = (0..1000).filter(|&i| src[i][0] < 0.4).filter(|&i| dst[perm[i]][0] < 2.0).count();
        let total = (0..1000).filter(|&i| src[i][0] < 0.4).count();
        assert!(left as f32 > total as f32 * 0.9, "{left}/{total}");
    }
}
