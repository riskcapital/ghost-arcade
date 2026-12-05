//! W3-1 gate: a compute pass writes indirect arguments, an indirect dispatch
//! fills a 128x128x64 R16Float volume, and an indirect draw plus an indexed
//! indirect draw put 500,000 instances each on screen, sampling that volume.
//! Built from the graph's own pieces (texture pool, buffer specs, pipeline
//! builders, dispatch/draw encoders) with zero validation errors.

use serde_json::json;

use crate::compute_graph::{
    NativeComputeBindingLayoutSpec, NativeComputeGraphBindingKind, NativeComputeGraphRenderBlend,
    NativeComputeGraphRenderTarget, encode_graph_dispatch, encode_graph_draw,
    parse_compute_graph_buffer, parse_compute_graph_texture,
};
use crate::ghost_forge::{half_to_f32, read_texture, test_gpu};
use crate::graph_textures::{GraphTexturePool, resolve_texture_binding};

const INSTANCES: u32 = 500_000;
const VOLUME: [u32; 3] = [128, 128, 64];
const TARGET: u32 = 512;

const SHADER: &str = r#"
@group(0) @binding(0) var<storage, read_write> args: array<u32>;

@compute @workgroup_size(1)
fn write_args() {
    // dispatch: 8x8x8 workgroups over 128x128x64
    args[0] = 16u; args[1] = 16u; args[2] = 8u;
    // draw (offset 16): 3 vertices, 500k instances
    args[4] = 3u; args[5] = 500000u; args[6] = 0u; args[7] = 0u;
    // indexed draw (offset 32): 3 indices, 500k instances
    args[8] = 3u; args[9] = 500000u; args[10] = 0u; args[11] = 0u; args[12] = 0u;
}
"#;

const FILL: &str = r#"
@group(0) @binding(0) var volume: texture_storage_3d<r16float, write>;

@compute @workgroup_size(8, 8, 8)
fn fill(@builtin(global_invocation_id) id: vec3u) {
    let p = vec3f(id) / vec3f(128.0, 128.0, 64.0);
    textureStore(volume, id, vec4f(0.25 + 0.5 * p.x * p.y + 0.25 * p.z, 0.0, 0.0, 1.0));
}
"#;

const DRAW: &str = r#"
@group(0) @binding(0) var volume: texture_3d<f32>;

struct Out { @builtin(position) pos: vec4f, @location(0) value: f32 };

@vertex
fn vs_main(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
    // 1000 x 500 grid of small triangles over the whole target
    let cell = vec2f(f32(i % 1000u), f32(i / 1000u)) / vec2f(1000.0, 500.0);
    let corner = array(vec2f(0.0, 0.0), vec2f(0.004, 0.0), vec2f(0.0, 0.006));
    var out: Out;
    out.pos = vec4f((cell + corner[v]) * 2.0 - 1.0, 0.0, 1.0);
    let texel = vec3i(vec3f(cell.x * 127.0, cell.y * 127.0, 32.0));
    out.value = textureLoad(volume, texel, 0).r;
    return out;
}

@fragment
fn fs_main(in: Out) -> @location(0) vec4f {
    return vec4f(in.value * 0.01, 0.0, 0.0, 1.0);
}
"#;

fn plan(name: &str, shader: &str, layout_sig: &str) -> crate::compute_graph::NativeComputeGraphRenderPlan {
    let core = crate::audio_visuals::shaders::CoreShader { id: "gate", source: shader.into(), hash: 1 };
    let mut plan = crate::audio_visuals::hdr_post::render_plan(
        name.to_string(),
        &core,
        "vs_main",
        "fs_main",
        NativeComputeGraphRenderTarget::GraphTexture { id: "target".into() },
        false,
        NativeComputeGraphRenderBlend::Add,
        3,
        INSTANCES,
        Vec::new(),
    );
    plan.cache_key = format!("{name}:{layout_sig}");
    plan
}

#[test]
fn indirect_volume_fill_and_half_million_instance_indirect_draws() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let device = &gpu.device;
    let r16_storage = gpu
        .adapter
        .get_texture_format_features(wgpu::TextureFormat::R16Float)
        .allowed_usages
        .contains(wgpu::TextureUsages::STORAGE_BINDING);
    assert!(r16_storage, "this adapter cannot write R16Float storage textures");
    let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);

    // Graph resources, parsed the way a graph declares them.
    let mut pool = GraphTexturePool::default();
    let volume_spec = parse_compute_graph_texture(&json!({
        "id": "density", "width": VOLUME[0], "height": VOLUME[1], "depth": VOLUME[2], "format": "r16float"
    }))
    .unwrap();
    pool.upsert(device, &volume_spec).unwrap();
    let target_spec = parse_compute_graph_texture(&json!({ "id": "target", "size": TARGET, "format": "rgba16float" })).unwrap();
    pool.upsert(device, &target_spec).unwrap();
    let args_spec = parse_compute_graph_buffer(&json!({ "id": "args", "kind": "indirect", "size": 64 })).unwrap();
    assert!(args_spec.indirect);
    let args = crate::compute_runner::create_graph_buffer(device, &args_spec);
    let index_spec = parse_compute_graph_buffer(&json!({ "id": "tri", "kind": "storage-read", "initial_u32": [0, 1, 2] })).unwrap();
    let indices = crate::compute_runner::create_graph_buffer(device, &index_spec);

    let storage_kind = resolve_texture_binding(
        crate::compute_graph::compute_graph_binding_kind_from_value(&json!({ "kind": "graph-storage" })).unwrap(),
        &volume_spec,
    )
    .unwrap();
    assert_eq!(storage_kind.signature(), "graph-storage-r16float-3d");
    let volume_kind = resolve_texture_binding(
        NativeComputeGraphBindingKind::GraphVolumeTexture { filterable: false },
        &volume_spec,
    )
    .unwrap();

    let args_pipeline = crate::build_compute_pipeline(
        device,
        "gate-args",
        SHADER,
        "write_args",
        &[NativeComputeBindingLayoutSpec {
            binding: 0,
            kind: NativeComputeGraphBindingKind::Buffer(args_spec.kind),
        }],
    )
    .unwrap();
    let fill_pipeline = crate::build_compute_pipeline(
        device,
        "gate-fill",
        FILL,
        "fill",
        &[NativeComputeBindingLayoutSpec { binding: 0, kind: storage_kind }],
    )
    .unwrap();
    let draw_specs = [NativeComputeBindingLayoutSpec { binding: 0, kind: volume_kind }];
    let draw_pipeline = crate::build_graph_render_pipeline(
        device,
        &plan("gate-draw", DRAW, volume_kind.signature()),
        &draw_specs,
        wgpu::TextureFormat::Rgba16Float,
    )
    .unwrap();

    let volume = pool.get("density").unwrap();
    let args_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &args_pipeline.bind_group_layout,
        entries: &[wgpu::BindGroupEntry { binding: 0, resource: args.buffer.as_entire_binding() }],
    });
    let fill_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &fill_pipeline.bind_group_layout,
        entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&volume.view) }],
    });
    let draw_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &draw_pipeline.bind_group_layout,
        entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&volume.view) }],
    });

    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&args_pipeline.pipeline);
        pass.set_bind_group(0, &args_group, &[]);
        encode_graph_dispatch(&mut pass, [1, 1, 1], None);
    }
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&fill_pipeline.pipeline);
        pass.set_bind_group(0, &fill_group, &[]);
        encode_graph_dispatch(&mut pass, [1, 1, 1], Some((&args.buffer, 0)));
    }
    {
        let target = pool.get("target").unwrap();
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("gate draw"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &target.target_view,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
                depth_slice: None,
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&draw_pipeline.pipeline);
        pass.set_bind_group(0, &draw_group, &[]);
        encode_graph_draw(&mut pass, 3, INSTANCES, None, Some((&args.buffer, 16)));
        encode_graph_draw(&mut pass, 3, INSTANCES, Some((&indices.buffer, 3)), Some((&args.buffer, 32)));
    }
    gpu.queue.submit([encoder.finish()]);

    // The volume holds the fill everywhere (indirect dispatch covered it).
    let texels = read_texture(&gpu, pool.texture("density").unwrap(), 2);
    assert_eq!(texels.len(), (VOLUME[0] * VOLUME[1] * VOLUME[2] * 2) as usize);
    let value = |x: u32, y: u32, z: u32| {
        let i = (((z * VOLUME[1] + y) * VOLUME[0] + x) * 2) as usize;
        half_to_f32(u16::from_le_bytes([texels[i], texels[i + 1]]))
    };
    for (x, y, z) in [(0, 0, 0), (127, 127, 63), (64, 32, 16), (5, 120, 40)] {
        let p = [x as f32 / 128.0, y as f32 / 128.0, z as f32 / 64.0];
        let expected = 0.25 + 0.5 * p[0] * p[1] + 0.25 * p[2];
        assert!((value(x, y, z) - expected).abs() < 2e-3, "volume at {x},{y},{z}: {} vs {expected}", value(x, y, z));
    }

    // Both draws landed: two triangles per cell add up over the grid.
    let pixels = read_texture(&gpu, pool.texture("target").unwrap(), 8);
    let lit = pixels
        .chunks(8)
        .filter(|texel| half_to_f32(u16::from_le_bytes([texel[0], texel[1]])) > 0.0)
        .count();
    let covered = lit as f32 / (TARGET * TARGET) as f32;
    assert!(covered > 0.5, "only {:.1}% of the target was drawn", covered * 100.0);
    let peak = pixels
        .chunks(8)
        .map(|texel| half_to_f32(u16::from_le_bytes([texel[0], texel[1]])))
        .fold(0.0f32, f32::max);
    // More than one instance per pixel at some spots, from both draws.
    assert!(peak > 0.005, "peak {peak}");

    // The shared data texture takes a dataset row and reads it back.
    let row: Vec<[f32; 4]> = (0..300).map(|i| [i as f32, -1.5, 1e6, 0.25]).collect();
    pool.write_data_row(device, &gpu.queue, 7, &row).unwrap();
    let data = read_texture(&gpu, pool.texture(crate::graph_textures::DATA_TEXTURE_ID).unwrap(), 16);
    let texel = |x: usize, y: usize| -> [f32; 4] {
        let i = (y * crate::graph_textures::DATA_TEXTURE_WIDTH as usize + x) * 16;
        bytemuck::pod_read_unaligned(&data[i..i + 16])
    };
    assert_eq!(texel(299, 7), [299.0, -1.5, 1e6, 0.25]);
    assert_eq!(texel(300, 7), [0.0; 4]);
    assert!(pool.write_data_row(device, &gpu.queue, 256, &row).is_err());

    let _ = device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}
