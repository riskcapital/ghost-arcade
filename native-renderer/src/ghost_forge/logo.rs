//! A flat layer (an SVG, image or text) as a solid the liquid pours over:
//! its picture's alpha, cropped to what is drawn, becomes a 2D signed
//! distance (jump flood on a 512² grid), extruded into a bevelled slab
//! held up over the floor and written into a volume's mesh source.
//!
//! 1. bounds: the frame's drawn pixels (alpha > 0.5), as a box;
//! 2. seed: grid cells on the outline keep where the edge crosses them
//!    (the alpha's half level, to a fraction of a cell);
//! 3. jump flood, steps 256..1: each cell the nearest outline point;
//! 4. fill: every voxel's distance to the slab (rounded by the bevel),
//!    blended from the four nearest cells;
//! 5. map: where the picture lies on the slab, for its colours.

use wgpu::util::DeviceExt;

/// Grid cells on each side of the cropped picture.
pub(crate) const LOGO_GRID: u32 = 512;

/// Where and how thick the slab stands (metres, radians).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct LogoDesc {
    /// The picture's longest side.
    pub(crate) size: f32,
    pub(crate) depth: f32,
    pub(crate) bevel: f32,
    /// Its centre's height above the floor.
    pub(crate) height: f32,
    pub(crate) turn: f32,
    /// Its centre's place across (x) and in depth (z).
    pub(crate) x: f32,
    pub(crate) z: f32,
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct LogoUniforms {
    /// size, half depth, bevel, band
    a: [f32; 4],
    /// lift, turn, jump step, _
    b: [f32; 4],
    /// the frame's source rect (uv x, y, w, h)
    rect: [f32; 4],
    /// centre x, z, _, _
    c: [f32; 4],
}

const SHADER: &str = r#"
struct Logo { a: vec4f, b: vec4f, rect: vec4f, c: vec4f };
@group(0) @binding(0) var<uniform> vol: Volume;
@group(0) @binding(1) var<uniform> lp: Logo;
@group(0) @binding(2) var frame: texture_2d<f32>;
@group(0) @binding(3) var<storage, read> src: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> dst: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> field: array<f32>;
@group(0) @binding(6) var<storage, read_write> bounds: array<atomic<u32>, 4>;
@group(0) @binding(7) var<storage, read_write> pmap: array<vec4f, 3>;

const G: u32 = 512u;

fn frame_size() -> vec2f { return vec2f(textureDimensions(frame)) * lp.rect.zw; }
fn frame_px(uv: vec2f) -> vec2i { return vec2i((lp.rect.xy + uv * lp.rect.zw) * vec2f(textureDimensions(frame))); }

// The drawn box in frame pixels (lo, hi), or none, with a margin: the
// grid always has outside all round, so the outline has edges to measure
// from where the picture touches its box.
fn drawn_lo() -> vec2f { return vec2f(f32(atomicLoad(&bounds[0])), f32(atomicLoad(&bounds[1]))); }
fn drawn_hi() -> vec2f { return vec2f(f32(atomicLoad(&bounds[2])), f32(atomicLoad(&bounds[3]))) + 1.0; }
fn box_margin() -> f32 { let s = drawn_hi() - drawn_lo(); return max(s.x, s.y) * 0.03 + 2.0; }
fn box_lo() -> vec2f { return drawn_lo() - box_margin(); }
fn box_hi() -> vec2f { return drawn_hi() + box_margin(); }

// Half the slab's width and height (m): the box's shape, longest side `size`.
fn half_extent() -> vec2f {
    let s = max(box_hi() - box_lo(), vec2f(1.0));
    return 0.5 * lp.a.x * s / max(s.x, s.y);
}

// One grid cell in metres along x and y.
fn cell_m() -> vec2f { return 2.0 * half_extent() / f32(G); }

fn drawn(c: vec2i) -> bool {
    if (any(c < vec2i(0)) || any(c >= vec2i(i32(G)))) { return false; }
    let at = box_lo() + (vec2f(c) + 0.5) / f32(G) * (box_hi() - box_lo());
    let px = vec2i(at + floor(lp.rect.xy * vec2f(textureDimensions(frame))));
    if (any(px < vec2i(0)) || any(px >= vec2i(textureDimensions(frame)))) { return false; }
    return textureLoad(frame, px, 0).a > 0.5;
}

// The picture's alpha at grid point `c` (cells, continuous), bilinear
// over frame pixels; 0 off the grid.
fn alpha_at(c: vec2f) -> f32 {
    if (any(c < vec2f(0.0)) || any(c >= vec2f(f32(G)))) { return 0.0; }
    let at = box_lo() + (c + 0.5) / f32(G) * (box_hi() - box_lo()) + floor(lp.rect.xy * vec2f(textureDimensions(frame))) - 0.5;
    let base = vec2i(floor(at));
    let f = at - floor(at);
    let hi = vec2i(textureDimensions(frame)) - 1;
    let a00 = textureLoad(frame, clamp(base, vec2i(0), hi), 0).a;
    let a10 = textureLoad(frame, clamp(base + vec2i(1, 0), vec2i(0), hi), 0).a;
    let a01 = textureLoad(frame, clamp(base + vec2i(0, 1), vec2i(0), hi), 0).a;
    let a11 = textureLoad(frame, clamp(base + vec2i(1, 1), vec2i(0), hi), 0).a;
    return mix(mix(a00, a10, f.x), mix(a01, a11, f.x), f.y);
}

@compute @workgroup_size(1)
fn bounds_clear() {
    atomicStore(&bounds[0], 0xffffffffu);
    atomicStore(&bounds[1], 0xffffffffu);
    atomicStore(&bounds[2], 0u);
    atomicStore(&bounds[3], 0u);
}

@compute @workgroup_size(16, 16)
fn bounds_find(@builtin(global_invocation_id) id: vec3u) {
    let size = vec2u(frame_size());
    if (any(id.xy >= size)) { return; }
    let base = vec2u(lp.rect.xy * vec2f(textureDimensions(frame)));
    if (textureLoad(frame, vec2i(base + id.xy), 0).a <= 0.5) { return; }
    atomicMin(&bounds[0], id.x);
    atomicMin(&bounds[1], id.y);
    atomicMax(&bounds[2], id.x);
    atomicMax(&bounds[3], id.y);
}

@compute @workgroup_size(8, 8)
fn seed(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= vec2u(G))) { return; }
    let p = vec2i(id.xy);
    let me = atomicLoad(&bounds[2]) >= atomicLoad(&bounds[0]) && drawn(p);
    var edge = false;
    for (var k = 0; k < 4; k++) {
        let o = array<vec2i, 4>(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1))[k];
        if (drawn(p + o) != me) { edge = true; }
    }
    // Where the edge crosses this cell: from its centre along the alpha's
    // slope to the half level, at most most of a cell away.
    let c = vec2f(p);
    let a = alpha_at(c);
    let slope = vec2f(alpha_at(c + vec2f(1.0, 0.0)) - alpha_at(c - vec2f(1.0, 0.0)), alpha_at(c + vec2f(0.0, 1.0)) - alpha_at(c - vec2f(0.0, 1.0))) * 0.5;
    var at = c;
    let s2 = dot(slope, slope);
    if (s2 > 1e-4) {
        var o = slope * (0.5 - a) / s2;
        let lo = length(o);
        if (lo > 0.75) { o *= 0.75 / lo; }
        at += o;
    }
    dst[id.y * G + id.x] = vec4f(select(vec2f(-1e4), at, edge), select(0.0, 1.0, me), 0.0);
}

@compute @workgroup_size(8, 8)
fn jump(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= vec2u(G))) { return; }
    let p = vec2i(id.xy);
    let step = i32(lp.b.z);
    let m = cell_m();
    var best = src[id.y * G + id.x];
    var best_d = select(1e9, length((best.xy - vec2f(p)) * m), best.x > -1e3);
    for (var k = 0; k < 9; k++) {
        let q = p + vec2i(k % 3 - 1, k / 3 - 1) * step;
        if (any(q < vec2i(0)) || any(q >= vec2i(i32(G)))) { continue; }
        let s = src[u32(q.y) * G + u32(q.x)];
        if (s.x < -1e3) { continue; }
        let d = length((s.xy - vec2f(p)) * m);
        if (d < best_d) { best_d = d; best = vec4f(s.xy, best.z, 0.0); }
    }
    dst[id.y * G + id.x] = best;
}

@compute @workgroup_size(1)
fn map() {
    let dims = vec2f(textureDimensions(frame));
    let origin = floor(lp.rect.xy * dims);
    if (atomicLoad(&bounds[2]) < atomicLoad(&bounds[0])) {
        pmap[0] = vec4f(0.0);
        pmap[1] = vec4f(0.0);
        pmap[2] = vec4f(0.0);
        return;
    }
    pmap[0] = vec4f((origin + box_lo()) / dims, (origin + box_hi()) / dims);
    pmap[1] = vec4f(half_extent(), lp.a.y, lp.b.x);
    pmap[2] = vec4f(lp.b.y, 1.0, lp.c.x, lp.c.y);
}

@compute @workgroup_size(64)
fn fill(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let dims = vol.dims.xyz;
    let i = gid.x + gid.y * groups.x * 64u;
    if (i >= dims.x * dims.y * dims.z) { return; }
    let band = lp.a.w;
    if (atomicLoad(&bounds[2]) < atomicLoad(&bounds[0])) { field[i] = band; return; }
    let c = vec3u(i % dims.x, (i / dims.x) % dims.y, i / (dims.x * dims.y));
    let world = vol.bmin.xyz + (vec3f(c) + 0.5) * vol.bmin.w;
    let half = half_extent();
    // Centred at `lift` above the floor, facing the camera, turned about
    // its upright.
    var local = world - vec3f(lp.c.x, lp.b.x, lp.c.y);
    let ct = cos(lp.b.y);
    let st = sin(lp.b.y);
    local = vec3f(ct * local.x - st * local.z, local.y, st * local.x + ct * local.z);
    let g = vec2f((local.x / (2.0 * half.x) + 0.5), (0.5 - local.y / (2.0 * half.y))) * f32(G);
    let m = cell_m();
    // The signed distance from the four cells round `g` (each to its own
    // nearest edge point, signed by its own side), blended: no stairs
    // where the sign changes from cell to cell.
    let off_grid = any(g < vec2f(0.0)) || any(g >= vec2f(f32(G)));
    let g0 = g - 0.5;
    let f = clamp(g0 - floor(g0), vec2f(0.0), vec2f(1.0));
    var d2 = 0.0;
    var found = 0.0;
    for (var k = 0; k < 4; k++) {
        let o = vec2i(k & 1, k >> 1);
        let cell = clamp(vec2i(floor(g0)) + o, vec2i(0), vec2i(i32(G) - 1));
        let s = src[u32(cell.y) * G + u32(cell.x)];
        let wk = select(1.0 - f.x, f.x, o.x == 1) * select(1.0 - f.y, f.y, o.y == 1);
        var dk = band;
        if (s.x > -1e3) {
            dk = length((s.xy + 0.5 - g) * m);
            // Off the grid is outside, whatever the edge cell it clamps to.
            if (s.z > 0.5 && !off_grid) { dk = -dk; }
            found += wk;
        }
        d2 += dk * wk;
    }
    if (found <= 0.0) { d2 = band; }
    let bevel = lp.a.z;
    let w = vec2f(d2 + bevel, abs(local.z) - (lp.a.y - bevel));
    let d = min(max(w.x, w.y), 0.0) + length(max(w, vec2f(0.0))) - bevel;
    // Clamped outside only: deep in the slab the field still slopes to
    // the surface, so matter that got in is pushed out, never stranded.
    field[i] = min(d, band);
}
"#;

pub(crate) struct LogoPasses {
    layout: wgpu::BindGroupLayout,
    bounds_clear: wgpu::ComputePipeline,
    bounds_find: wgpu::ComputePipeline,
    seed: wgpu::ComputePipeline,
    jump: wgpu::ComputePipeline,
    fill: wgpu::ComputePipeline,
    map: wgpu::ComputePipeline,
    grids: [wgpu::Buffer; 2],
    bounds: wgpu::Buffer,
}

impl LogoPasses {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let storage = |binding, read_only| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Logo"),
            entries: &[
                super::uniform_layout_entry(0, wgpu::ShaderStages::COMPUTE),
                super::uniform_layout_entry(1, wgpu::ShaderStages::COMPUTE),
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                storage(3, true),
                storage(4, false),
                storage(5, false),
                storage(6, false),
                storage(7, false),
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Logo"),
            source: wgpu::ShaderSource::Wgsl(format!("{}{SHADER}", super::sdf_volume::VOLUME_STRUCT).into()),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let compute = |entry: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let grid = |label| device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(label),
            size: (LOGO_GRID * LOGO_GRID * 16) as u64,
            usage: wgpu::BufferUsages::STORAGE,
            mapped_at_creation: false,
        });
        Self {
            bounds_clear: compute("bounds_clear"),
            bounds_find: compute("bounds_find"),
            seed: compute("seed"),
            jump: compute("jump"),
            fill: compute("fill"),
            map: compute("map"),
            grids: [grid("Forge Logo Grid A"), grid("Forge Logo Grid B")],
            bounds: device.create_buffer(&wgpu::BufferDescriptor { label: Some("Forge Logo Bounds"), size: 16, usage: wgpu::BufferUsages::STORAGE, mapped_at_creation: false }),
            layout,
        }
    }

    /// The slab's distance into `field` (a volume's mesh source, f32 per
    /// voxel) over the volume `volume_uniforms` describes (`dims` voxels).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        volume_uniforms: &wgpu::Buffer,
        field: &wgpu::Buffer,
        picture_map: &wgpu::Buffer,
        dims: [u32; 3],
        band: f32,
        frame: &wgpu::TextureView,
        frame_px: (u32, u32),
        rect: [f32; 4],
        logo: &LogoDesc,
    ) {
        let group = |step: f32, from: usize| {
            let uniforms = LogoUniforms {
                a: [logo.size, logo.depth * 0.5, logo.bevel.min(logo.depth * 0.45), band],
                b: [logo.height, logo.turn, step, 0.0],
                rect,
                c: [logo.x, logo.z, 0.0, 0.0],
            };
            let buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Forge Logo Uniforms"),
                contents: bytemuck::bytes_of(&uniforms),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: volume_uniforms.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: buffer.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(frame) },
                    wgpu::BindGroupEntry { binding: 3, resource: self.grids[from].as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 4, resource: self.grids[1 - from].as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 5, resource: field.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 6, resource: self.bounds.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 7, resource: picture_map.as_entire_binding() },
                ],
            })
        };
        let g = LOGO_GRID.div_ceil(8);
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Logo"), timestamp_writes: None });
        // Seed writes grid A (it reads B, unused).
        let first = group(0.0, 1);
        pass.set_bind_group(0, &first, &[]);
        pass.set_pipeline(&self.bounds_clear);
        pass.dispatch_workgroups(1, 1, 1);
        pass.set_pipeline(&self.bounds_find);
        let (w, h) = ((frame_px.0 as f32 * rect[2]) as u32, (frame_px.1 as f32 * rect[3]) as u32);
        pass.dispatch_workgroups(w.div_ceil(16).max(1), h.div_ceil(16).max(1), 1);
        pass.set_pipeline(&self.seed);
        pass.dispatch_workgroups(g, g, 1);
        // A -> B, B -> A, ... from step 256 down to 1: 9 passes, ends in B.
        let mut from = 0;
        let mut step = LOGO_GRID / 2;
        pass.set_pipeline(&self.jump);
        while step >= 1 {
            let group = group(step as f32, from);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(g, g, 1);
            from = 1 - from;
            step /= 2;
        }
        let last = group(0.0, from);
        pass.set_bind_group(0, &last, &[]);
        pass.set_pipeline(&self.fill);
        let voxels = dims[0] * dims[1] * dims[2];
        let groups = voxels.div_ceil(64);
        pass.dispatch_workgroups(groups.min(65_535), groups.div_ceil(65_535), 1);
        pass.set_pipeline(&self.map);
        pass.dispatch_workgroups(1, 1, 1);
    }
}
