use super::rpc::{judge, test_render};
use super::validate::{check, lint, MeshKind};
use super::*;
use serde_json::json;

// The sample bundles the app ships (src/lib/apparition/samples/).
const HALO_MESH: &str = include_str!("../../../../src/lib/apparition/samples/halo-choir/mesh.wgsl");
const BRICK_MESH: &str = include_str!("../../../../src/lib/apparition/samples/brick-tide/mesh.wgsl");
const BRICK_FIELD: &str = include_str!("../../../../src/lib/apparition/samples/brick-tide/field.wgsl");

const TINY: &str = "fn weave(strip: u32, t: f32) -> Strand {\n    let a = f32(strip) * 0.5;\n    return Strand(vec3f(cos(a) * 0.5, t * 1.5, sin(a) * 0.5), 0.004, vec3f(1.0, 0.5, 0.1), 0.0);\n}\n";

fn producer(mesh: &str, field: &str, meshes: Value) -> Spec {
    Spec::parse(&json!({ "kind": "apparition", "id": "test", "mesh": mesh, "field": field, "meshes": meshes, "params": [1.6, 0.85, 4, 0.7, [1, 0.4, 0.05], 1, 140, 160] }))
}

#[test]
fn the_sample_bundles_validate() {
    check(HALO_MESH, "", MeshKind::Strip, 96).unwrap_or_else(|d| panic!("{d:?}"));
    check(HALO_MESH, "", MeshKind::Blocks, 1).unwrap_or_else(|d| panic!("{d:?}"));
    check(BRICK_MESH, BRICK_FIELD, MeshKind::Blocks, 1).unwrap_or_else(|d| panic!("{d:?}"));
    check(TINY, "", MeshKind::Strip, 2).unwrap_or_else(|d| panic!("{d:?}"));
}

#[test]
fn lint_refuses_bindings_entry_points_and_unbounded_loops() {
    let has = |src: &str, needle: &str| {
        let d = lint("mesh.wgsl", src);
        assert!(d.iter().any(|d| d.message.contains(needle)), "{src}: {d:?}");
        d
    };
    has("@group(0) @binding(2) var<storage, read> x: array<f32>;", "@group");
    has("@compute @workgroup_size(1) fn main() {}", "@compute");
    let d = has("fn f() -> f32 {\n  var i = 0;\n  while (i < 4) { i++; }\n  return 0.0;\n}", "while");
    assert_eq!((d[0].line, d[0].column), (3, 3));
    has("fn f() { loop { break; } }", "loop");
    has("fn f(n: u32) { for (var i = 0u; i < n; i++) {} }", "number written in the code");
    has("fn f() { for (var i = 0; i < 100000; i++) {} }", "limit is 256");
    has("fn f() { for (var i = 0; i < 64; i++) { for (var j = 0; j < 64; j++) { for (var k = 0; k <= 7; k++) {} } } }", "nested loops run 32768");
    has("fn apparition_strip() {}", "belong to the engine");
    // Comments do not count, and ordinary bounded loops pass.
    assert!(lint("mesh.wgsl", "// while loop @binding\n/* loop */ fn f() { for (var i = 0; i < 16; i++) {} }").is_empty());
}

#[test]
fn errors_point_at_the_bundles_own_lines() {
    let broken = "fn weave(strip: u32, t: f32) -> Strand {\n    let p = vec3f(0.0, t, 0.0);\n    return Strand(p, 0.01, vec3f(1.0), oops);\n}\n";
    let d = check(broken, "", MeshKind::Strip, 32).unwrap_err();
    assert_eq!(d[0].file, "mesh.wgsl");
    assert_eq!(d[0].line, 3, "{d:?}");
    assert!(d[0].column > 30);
    let field = "fn apparitionField(v: vec3f, core: vec4f) -> f32 {\n  return length(v) - true;\n}\n";
    let d = check(TINY, field, MeshKind::Strip, 32).unwrap_err();
    // Type errors point at the function that holds them.
    assert!(d[0].file == "field.wgsl" && (1..=2).contains(&d[0].line), "{d:?}");
    let d = check("fn other() {}", "", MeshKind::Strip, 32).unwrap_err();
    assert!(d[0].message.contains("fn weave(strip: u32, u: f32) -> Strand"));
    let wrong = "fn weave(strip: u32) -> Strand { return Strand(vec3f(0.0), 0.0, vec3f(0.0), 0.0); }";
    let d = check(wrong, "", MeshKind::Strip, 32).unwrap_err();
    assert!(d[0].message.contains("does not fit the engine"), "{d:?}");
    let clash = format!("{TINY}fn hash11(x: f32) -> f32 {{ return x; }}");
    assert!(check(&clash, "", MeshKind::Strip, 32).is_err());
}

#[test]
fn the_producer_holds_its_size_inside_the_caps() {
    let spec = producer(TINY, "", json!([
        { "kind": "strip", "strips": 100000, "steps": 999, "lanes": 99, "count": 50000 },
        { "kind": "blocks", "strips": 99999 },
        { "kind": "strip" }
    ]));
    assert_eq!(spec.meshes.len(), 3);
    let many = producer(TINY, "", json!((0..12).map(|_| json!({ "kind": "blocks", "strips": 10 })).collect::<Vec<_>>()));
    assert_eq!(many.meshes.len(), MAX_MESHES);
    for m in &spec.meshes {
        assert!(MeshSpec::vertices(m.kind, m.capacity, m.steps, m.lanes) <= MAX_VERTICES);
        assert!(m.count <= m.capacity);
    }
    assert_eq!((spec.meshes[0].steps, spec.meshes[0].lanes), (MAX_STEPS, MAX_LANES));
    assert_eq!(spec.params[4], [1., 0.4, 0.05, 0.]);
    assert_eq!(spec.params[1][0], 0.85);
    // A NaN or out-of-range control cannot reach the kernel.
    let odd = Spec::parse(&json!({ "params": [null, "x", [1e30]] }));
    assert_eq!(odd.params[0], [0.; 4]);
    assert_eq!(odd.params[2][0], 1e6);
}

fn gpu() -> Option<super::super::TestGpu> {
    let gpu = super::super::test_gpu();
    if gpu.is_none() {
        eprintln!("no GPU adapter: skipped");
    }
    gpu
}

#[test]
fn a_bad_save_keeps_the_last_good_kernels_drawing() {
    let Some(gpu) = gpu() else { return };
    let (device, queue) = (&gpu.device, &gpu.queue);
    let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
    let shape = json!([{ "kind": "strip", "strips": 24, "steps": 32, "lanes": 6 }]);
    let good = producer(TINY, "", shape.clone());
    let mut runtime = Runtime::default();
    let frame = |runtime: &mut Runtime, spec: &Spec, t: f32| {
        let mut encoder = device.create_command_encoder(&Default::default());
        runtime.update(device, queue, &mut encoder, spec, t, [0.; 4]);
        queue.submit([encoder.finish()]);
    };
    frame(&mut runtime, &good, 0.);
    assert!(runtime.live() && runtime.error.is_none());
    let drawn = runtime.draws().next().unwrap().0.index_count;
    assert_eq!(drawn, 24 * 32 * 5 * 6);
    // A syntax error: reported once, the old kernel stays.
    let broken = producer("fn weave(strip: u32, t: f32) -> Strand { return 1; }", "", shape.clone());
    frame(&mut runtime, &broken, 0.1);
    let error = runtime.error.take().expect("reported");
    assert!(error.contains("mesh.wgsl:1:"), "{error}");
    assert_eq!(runtime.draws().next().unwrap().0.index_count, drawn);
    frame(&mut runtime, &broken, 0.2);
    assert!(runtime.error.is_none(), "reported once");
    // An unbounded loop never reaches the GPU either.
    let runaway = producer(&TINY.replace("let a =", "var n = 0u; while (n < 1u) { n = 0u; }\n    let a ="), "", shape.clone());
    frame(&mut runtime, &runaway, 0.3);
    assert!(runtime.error.take().unwrap().contains("while"));
    // The fixed file swaps in.
    let fixed = producer(&TINY.replace("0.004", "0.006"), "", shape);
    frame(&mut runtime, &fixed, 0.4);
    assert!(runtime.error.is_none());
    let _ = device.poll(wgpu::PollType::wait_indefinitely());
    if let Some(error) = pollster::block_on(scope.pop()) {
        panic!("validation errors: {error}");
    }
}

#[test]
fn the_test_render_reads_back_real_geometry() {
    let Some(gpu) = gpu() else { return };
    let spec = producer(HALO_MESH, "", json!([
        { "kind": "strip", "strips": 180, "steps": 96, "lanes": 9, "count": 140 },
        { "kind": "blocks", "strips": 320, "count": 160 }
    ]));
    let sources = check_spec(&spec).unwrap();
    let reports = test_render(&gpu.device, &gpu.queue, &spec, &sources).unwrap();
    assert!(judge(&reports, &[]).is_empty(), "{reports:?}");
    let ribbons = &reports[0];
    assert_eq!(ribbons.vertices, 140 * 97 * 9);
    assert!(ribbons.finite && ribbons.max[1] > 0.8 && ribbons.min[1] < 0.8, "{ribbons:?}");
    // A kernel that writes nothing visible fails the test.
    let flat = producer("fn weave(strip: u32, t: f32) -> Strand { return Strand(vec3f(0.0), 0.0, vec3f(0.0), 0.0); }", "", json!([{ "kind": "strip", "strips": 8, "steps": 16 }]));
    let reports = test_render(&gpu.device, &gpu.queue, &flat, &check_spec(&flat).unwrap()).unwrap();
    assert!(judge(&reports, &[])[0].message.contains("nothing visible"));
    let bricks = producer(BRICK_MESH, BRICK_FIELD, json!([{ "kind": "blocks", "strips": 2400, "count": 704 }]));
    let mut bricks = bricks;
    bricks.params[0] = [32., 0., 0., 0.];
    bricks.params[1] = [22., 0., 0., 0.];
    let reports = test_render(&gpu.device, &gpu.queue, &bricks, &check_spec(&bricks).unwrap()).unwrap();
    assert!(judge(&reports, &[]).is_empty(), "{reports:?}");
    assert!(reports[0].max[0] - reports[0].min[0] > 3.0);
}

#[test]
fn a_forge_layer_draws_an_apparition_producer() {
    use super::super::layer::{ForgeLayer, ForgeSceneDesc};
    let Some(gpu) = gpu() else { return };
    if crate::ghost_forge::skip_full_frames_on_software(&gpu) {
        return;
    }
    let device = &gpu.device;
    let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
    let (width, height) = (256u32, 144u32);
    let format = wgpu::TextureFormat::Rgba16Float;
    let mut layer = ForgeLayer::new(device, &gpu.queue, width, height, format);
    let output = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Apparition Test Slot"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let view = output.create_view(&Default::default());
    let desc = ForgeSceneDesc::from_params(&json!({ "forge": {
        "camera": { "position": [0, 1, 3.2], "target": [0, 0.8, 0] },
        "producers": [
            { "kind": "matter", "preset": "gyroid-glass", "millGrid": 96, "millCore": 1 },
            { "kind": "apparition", "id": "halo", "mesh": HALO_MESH, "params": [1.6, 0.85, 4, 0.7, [1, 0.4, 0.05], 1],
              "meshes": [{ "kind": "strip", "strips": 64, "steps": 48, "lanes": 6 }, { "kind": "blocks", "strips": 40 }] }
        ]
    }}));
    for frame in 0..4 {
        let mut encoder = device.create_command_encoder(&Default::default());
        layer.render(device, &gpu.queue, &mut encoder, &desc, frame as f32 / 60.0, &view, None, None);
        gpu.queue.submit([encoder.finish()]);
    }
    assert!(layer.splat_error.is_none(), "{:?}", layer.splat_error);
    let _ = device.poll(wgpu::PollType::wait_indefinitely());
    if let Some(error) = pollster::block_on(scope.pop()) {
        panic!("validation errors: {error}");
    }
}

/// Graphs compiled by Apparition Studio (src/lib/apparition/compiler.test.ts
/// writes them): the generated WGSL must stay valid for this prelude.
#[test]
fn studio_graphs_compile_to_valid_kernels() {
    macro_rules! fixture {
        ($id:literal) => {
            ($id, include_str!(concat!("fixtures/", $id, ".manifest.json")), include_str!(concat!("fixtures/", $id, ".mesh.wgsl")), include_str!(concat!("fixtures/", $id, ".field.wgsl")))
        };
    }
    let fixtures = [
        fixture!("felt-current"), fixture!("wool-oracle"), fixture!("pleat-fault"), fixture!("sugar-press"), fixture!("selvedge"), fixture!("empty-dojo"),
        fixture!("marigold-radio"), fixture!("velvet-leviathan"), fixture!("hemline-city"), fixture!("shrine-of-air"),
        fixture!("lichen-negative"), fixture!("spectral-bore"), fixture!("ovum-drift"),
        fixture!("photon-duct"), fixture!("white-rot"), fixture!("synapse-lace"),
        fixture!("ink-voltage"), fixture!("fault-jewel"), fixture!("fall-in"),
        fixture!("rift-survey"),
        fixture!("sun-eater"), fixture!("glasswing"), fixture!("red-crossing"), fixture!("soft-signal"),
        fixture!("material-legacy"), fixture!("verdant-echo"), fixture!("phase-estate"), fixture!("tidal-score"), fixture!("split-equinox"),
        fixture!("bias-loop"), fixture!("relay-vault"), fixture!("coal-bloom"),
        fixture!("black-iris"), fixture!("vitreous"), fixture!("nerve-garden"),
        fixture!("anchored-halo"), fixture!("parting-wall"), fixture!("hanging-garden"), fixture!("pelagic-observatory"),
        fixture!("strange-attractor"), fixture!("alchemical-sanctuary"), fixture!("silver-spillway"),
        fixture!("wild-archetype-0"), fixture!("wild-archetype-1"), fixture!("wild-archetype-2"), fixture!("wild-archetype-3"),
        fixture!("wild-archetype-4"), fixture!("wild-archetype-5"), fixture!("wild-archetype-6"),
        fixture!("kitchen-sink-1"), fixture!("kitchen-sink-2"), fixture!("kitchen-sink-3"), fixture!("kitchen-sink-4"), fixture!("kitchen-sink-5"),
        fixture!("specter-kit-1"), fixture!("specter-kit-2"), fixture!("specter-kit-3"), fixture!("specter-kit-4"), fixture!("specter-kit-5"),
        fixture!("sound-kit-1"), fixture!("picture-kit-1"), fixture!("swarm-kit-1"), fixture!("media-kit-1"), fixture!("cloth-kit-1"),
        fixture!("wild-mix-0"), fixture!("wild-mix-1"), fixture!("wild-mix-2"), fixture!("wild-mix-3"),
        fixture!("wild-mix-4"), fixture!("wild-mix-5"), fixture!("wild-mix-6"), fixture!("wild-mix-7"),
        fixture!("glow-chase-spiral"), fixture!("glow-chase-lanes"), fixture!("glow-chase-star"), fixture!("glow-chase-scatter"), fixture!("nocturne-borough"),
    ];
    for (id, manifest, mesh, field) in fixtures {
        let manifest: Value = serde_json::from_str(manifest).unwrap();
        for m in manifest["meshes"].as_array().unwrap() {
            let kind = MeshKind::parse(m["kind"].as_str().unwrap());
            let steps = m["steps"].as_u64().unwrap_or(1) as u32;
            check(mesh, field, kind, steps).unwrap_or_else(|d| panic!("{id}: {d:?}"));
        }
        for pass in manifest["stage"]["post"]["passes"].as_array().into_iter().flatten() {
            if let Some(code) = pass["code"].as_str() {
                assert!(super::post::check_custom(code).is_empty(), "{id}: {:?}", super::post::check_custom(code));
            }
        }
    }
}

/// The new mesh kinds (SDF surfaces, simulations, a dancer scatter) run frame after frame on a real GPU.
#[test]
fn sdf_surfaces_simulations_and_scatters_run_on_the_gpu() {
    let Some(gpu) = gpu() else { return };
    let (device, queue) = (&gpu.device, &gpu.queue);
    for id in ["picture-kit-1", "swarm-kit-1"] {
        let manifest: Value = serde_json::from_str(&std::fs::read_to_string(format!("src/ghost_forge/apparition/fixtures/{id}.manifest.json")).unwrap()).unwrap();
        let mesh = std::fs::read_to_string(format!("src/ghost_forge/apparition/fixtures/{id}.mesh.wgsl")).unwrap();
        let field = std::fs::read_to_string(format!("src/ghost_forge/apparition/fixtures/{id}.field.wgsl")).unwrap();
        let meshes: Vec<Value> = manifest["meshes"].as_array().unwrap().iter().map(|m| {
            let mut v = m.clone();
            v["strips"] = m["maxStrips"].clone();
            v
        }).collect();
        let spec = producer(&mesh, &field, json!(meshes));
        assert!(check_spec(&spec).is_ok(), "{id}: {:?}", check_spec(&spec).err());
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut runtime = Runtime::default();
        for f in 0..6 {
            let mut encoder = device.create_command_encoder(&Default::default());
            runtime.update(device, queue, &mut encoder, &spec, f as f32 / 60.0, [0.; 4]);
            queue.submit([encoder.finish()]);
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        assert!(runtime.error.is_none(), "{id}: {:?}", runtime.error);
        assert!(runtime.live(), "{id}");
        assert!(pollster::block_on(scope.pop()).is_none(), "{id}: validation errors");
    }
}

/// City drafts (Random Borough rolls, the template, the largest city) pass the
/// same validation and GPU test render Studio's New layer and Save run: a city
/// running to the horizon declares its span, so it is not judged as a 4 m
/// sculpture. Written by src/lib/apparition/studio/layerReady.test.ts.
#[test]
fn city_drafts_pass_the_layer_test_render() {
    let Some(gpu) = gpu() else { return };
    let drafts: Vec<serde_json::Value> = serde_json::from_str(include_str!("fixtures/layer-ready.json")).unwrap();
    assert!(drafts.len() >= 27);
    for d in drafts {
        let name = d["name"].as_str().unwrap().to_string();
        let spec = Spec::parse(&d["producer"]);
        let sources = check_spec(&spec).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        let reports = test_render(&gpu.device, &gpu.queue, &spec, &sources).unwrap_or_else(|e| panic!("{name}: {e}"));
        let spans: Vec<f32> = spec.meshes.iter().map(|m| m.span).collect();
        if !name.starts_with("series-") {
            assert!(spans.iter().all(|s| *s > DEFAULT_SPAN), "{name}: {spans:?}");
        }
        let diagnostics = judge(&reports, &spans);
        assert!(diagnostics.is_empty(), "{name}: {diagnostics:?}");
        // Without its declared span the city would be rejected: the check still bites.
        assert!(!judge(&reports, &[]).is_empty() || reports.iter().all(|r| (0..3).all(|k| r.max[k] - r.min[k] <= DEFAULT_SPAN)), "{name}");
    }
}
