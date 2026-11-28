//! Depth FX: visuals driven by a depth camera (Kinect v1, see depth_source.rs).
//!
//! One graph layer kind (`depth-fx`) with a look picker. Every frame the
//! builder asks depth_source for the device's packed data (depth in mm, body
//! mask, motion energy), which keeps the helper running while the layer is
//! visible, and draws one of:
//!
//! - `smoke`   Motion Smoke: a 2D stable fluid stirred where the body moves
//! - `crystal` Crystal Mesh: the depth as faceted triangles that shatter on motion
//! - `scan`    Room Scan: the whole room as scan lines from a moving camera
//!
//! Each look has its own palettes and controls (keys prefixed by the look),
//! so switching looks keeps every setting. WGSL is compiled into the core.

use std::sync::{Arc, OnceLock};

use serde_json::Value;

use crate::audio_visuals::hdr_post::{buffer_binding, render_plan};
use crate::audio_visuals::shaders::CoreShader;
use crate::compute_graph::{
    NativeComputeBufferBindingKind, NativeComputeGraphBindingKind, NativeComputeGraphBindingSpec,
    NativeComputeGraphBufferSpec, NativeComputeGraphPassPlan, NativeComputeGraphRenderBlend,
    NativeComputeGraphRenderTarget, NativeComputeGraphTextureDimension,
};
use crate::*;

const COMMON: &str = include_str!("depth_fx_common.wgsl");
const SMOKE_SIM: &str = include_str!("depth_fx_smoke_sim.wgsl");
const SMOKE_DRAW: &str = include_str!("depth_fx_smoke_draw.wgsl");
const MESH: &str = include_str!("depth_fx_mesh.wgsl");

pub(crate) const SHADER_SIM: &str = "depth-fx/smoke-sim-v1";
pub(crate) const SHADER_SMOKE: &str = "depth-fx/smoke-draw-v1";
pub(crate) const SHADER_MESH: &str = "depth-fx/mesh-v1";

const SIM_W: u32 = 512;
const SIM_H: u32 = 384;
const JACOBI: usize = 30;

fn shader(id: &'static str) -> &'static CoreShader {
    static ALL: OnceLock<[CoreShader; 3]> = OnceLock::new();
    let build = |id: &'static str, part: &str| {
        let source = format!("{COMMON}\n{part}");
        let hash = crate::stable_hash64(&source);
        CoreShader { id, source: Arc::from(source), hash }
    };
    let all = ALL.get_or_init(|| [build(SHADER_SIM, SMOKE_SIM), build(SHADER_SMOKE, SMOKE_DRAW), build(SHADER_MESH, MESH)]);
    all.iter().find(|s| s.id == id).expect("depth-fx shader")
}

#[cfg_attr(not(test), allow(dead_code))]
/// Whether `id` is one of the Depth FX shaders compiled into the core.
pub(crate) fn depth_fx_has_shader(id: &str) -> bool {
    [SHADER_SIM, SHADER_SMOKE, SHADER_MESH].contains(&id)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Look { Smoke, Crystal, Scan }

fn look(params: &Value) -> Look {
    match params.get("look").and_then(Value::as_str).unwrap_or("smoke") {
        "crystal" => Look::Crystal,
        "scan" => Look::Scan,
        _ => Look::Smoke,
    }
}

type Pal = [[f32; 3]; 3];
fn rgb(hex: u32) -> [f32; 3] {
    [((hex >> 16) & 255) as f32 / 255.0, ((hex >> 8) & 255) as f32 / 255.0, (hex & 255) as f32 / 255.0]
}

/// Each look's own colour presets: (core, mid, fringe).
fn palette(look: Look, params: &Value) -> Pal {
    let (key, table): (&str, &[(&str, [u32; 3])]) = match look {
        Look::Smoke => ("smokePalette", &[
            ("ember", [0x2a0a04, 0xff6a1a, 0xffd59a]),
            ("ghost", [0x0b1020, 0x9fb8d8, 0xffffff]),
            ("toxic", [0x031a08, 0x3cff6e, 0xd8ff5a]),
            ("velvet", [0x14021e, 0xc32aff, 0xff8ad8]),
        ]),
        Look::Crystal => ("crystalPalette", &[
            ("ice", [0x061428, 0x3aa6ff, 0xe8f6ff]),
            ("amethyst", [0x12051f, 0x8a3dff, 0xffb8f2]),
            ("gold", [0x1a0f02, 0xffb02e, 0xfff1c2]),
            ("obsidian", [0x050507, 0x50586a, 0x9ef0ff]),
        ]),
        Look::Scan => ("scanPalette", &[
            ("cyan", [0x02101c, 0x18a8ff, 0xffffff]),
            ("sodium", [0x140800, 0xff8a1e, 0xfff0c0]),
            ("matrix", [0x001406, 0x1aff6a, 0xe2ffe8]),
            ("rose", [0x16030c, 0xff3d8a, 0xffe0ee]),
        ]),
    };
    let name = params.get(key).and_then(Value::as_str).unwrap_or("");
    let hex = table.iter().find(|(id, _)| *id == name).map(|(_, p)| *p).unwrap_or(table[0].1);
    [rgb(hex[0]), rgb(hex[1]), rgb(hex[2])]
}

/// Per-layer state the builder keeps between frames.
#[derive(Clone, Debug, Default)]
pub(crate) struct DepthFxState {
    prev_time: f32,
    orbit: f32,
    key: String,
    /// Where the camera looks: the body's centre, eased so it never jumps.
    aim: Option<[f32; 3]>,
}

fn f(params: &Value, key: &str, min: f32, max: f32, fallback: f32) -> f32 {
    native_graph_param_f32(params, key, min, max, fallback)
}

impl App {
    pub(crate) fn build_native_depth_fx_graph_job(
        &mut self,
        graph_layer: &NativeGraphLayer,
    ) -> Result<(NativeGraphLayerState, NativeGraphFrameJob), String> {
        let params = &graph_layer.params;
        let look = look(params);
        let device = native_graph_param_u32(params, "device", 0, 7, 0) as usize;
        let (data_id, rect, has_depth) = self.depth_data_for_graph(device);
        self.depth_configure(
            device,
            f(params, "nearM", 0.0, 8.0, 0.4) * 1000.0,
            f(params, "farM", 0.3, 10.0, 3.0) * 1000.0,
            params.get("learnBackground").and_then(Value::as_bool),
            params.get("clearBackground").and_then(Value::as_bool),
        );
        let data_slot = match self.source_frame_slots.get(&data_id).copied() {
            Some(slot) => slot,
            None => self.assign_source_frame_slot(&data_id)?,
        };

        let time = self.native_graph_time_seconds();
        let mut state = self.depth_fx_states.get(&graph_layer.source_id).cloned().unwrap_or_default();
        let mut dt = if self.render_clock_mode == "manual" {
            self.native_graph_step_delta_this_render
        } else if state.prev_time <= 0.0 {
            1.0 / self.target_fps.max(1) as f32
        } else {
            time - state.prev_time
        };
        dt = dt.clamp(0.0, 0.05);
        state.prev_time = time;
        let key = format!("{look:?}");
        let reset = state.key != key;
        state.key = key;

        let audio = self.audio0;
        let audio_amt = f(params, "audioResponse", 0.0, 2.0, 0.7);
        let level = (audio[0].max(audio[1]) * audio_amt).clamp(0.0, 2.0);
        let pal = palette(look, params);
        let (width, height) = (self.pending_width.max(1), self.pending_height.max(1));

        let mut u = vec![0.0f32; 64];
        u[0] = width as f32;
        u[1] = height as f32;
        u[2] = time;
        u[3] = dt;
        u[4..8].copy_from_slice(&rect);
        u[9] = f(params, "brightness", 0.0, 4.0, 1.0);
        u[10] = level;
        u[11] = audio[1] * audio_amt;
        u[12..15].copy_from_slice(&pal[0]);
        u[16..19].copy_from_slice(&pal[1]);
        u[20..23].copy_from_slice(&pal[2]);
        u[34] = native_graph_param_bool(params, "mirror", true) as u32 as f32;
        u[40] = SIM_W as f32;
        u[41] = SIM_H as f32;
        u[42] = has_depth as u32 as f32;
        u[43] = f(params, "bgOpacity", 0.0, 1.0, 1.0);

        let prefix = format!("depth-fx:{}", native_graph_buffer_safe_id(&graph_layer.source_id));
        let id = |name: &str| format!("{prefix}:{name}");
        let source_id = graph_layer.source_id.clone();
        let slot = self.assign_source_frame_slot(&source_id)?;
        let seq = self.native_frame_index();
        let target = || NativeComputeGraphRenderTarget::SourceFrame { source_id: source_id.clone(), slot, seq };
        let depth_binding = NativeComputeGraphBindingSpec {
            binding: 1,
            resource_id: data_id.clone(),
            kind: NativeComputeGraphBindingKind::SourceFrameTexture(NativeComputeGraphTextureDimension::D2),
            source_slot: Some(data_slot),
        };
        let uniform_binding = buffer_binding(0, &id("uniform"), NativeComputeBufferBindingKind::Uniform);

        let mut buffers = Vec::new();
        let mut passes = Vec::new();
        let mut renders = Vec::new();

        match look {
            Look::Smoke => {
                u[24] = f(params, "smokeEmission", 0.0, 4.0, 1.2);
                u[25] = f(params, "smokeRise", 0.0, 4.0, 1.0);
                u[26] = f(params, "smokeSwirl", 0.0, 4.0, 1.2);
                u[27] = f(params, "smokeFade", 0.05, 0.99, 0.55);
                u[28] = f(params, "smokePush", 0.0, 4.0, 1.0);
                u[29] = f(params, "smokeBodyGlow", 0.0, 3.0, 1.0);
                u[30] = native_graph_param_bool(params, "smokeObstacle", true) as u32 as f32;
                let cells = (SIM_W * SIM_H) as u64;
                let field = |name: &str, bytes: u64| NativeComputeGraphBufferSpec {
                    id: id(name),
                    byte_length: cells * bytes,
                    kind: NativeComputeBufferBindingKind::StorageReadWrite,
                    initial_bytes: Vec::new(),
                    persistent: true,
                    clear: reset,
                    indirect: false,
                };
                for (name, bytes) in [("vel-a", 8), ("vel-b", 8), ("dye-a", 16), ("dye-b", 16), ("prs-a", 4), ("prs-b", 4), ("aux", 4)] {
                    buffers.push(field(name, bytes));
                }
                let rw = |b: u32, name: &str| buffer_binding(b, &id(name), NativeComputeBufferBindingKind::StorageReadWrite);
                let sim_bindings = || vec![
                    uniform_binding.clone(), depth_binding.clone(),
                    rw(2, "vel-a"), rw(3, "vel-b"), rw(4, "dye-a"), rw(5, "dye-b"), rw(6, "prs-a"), rw(7, "prs-b"), rw(8, "aux"),
                ];
                let sim = shader(SHADER_SIM);
                let pass = |entry: &str, name: String| {
                    let bindings = sim_bindings();
                    let layout = crate::native_graph_binding_layout_signature(&bindings);
                    NativeComputeGraphPassPlan {
                        name,
                        cache_key: format!("graph:{}:{}:{entry}:{layout}", sim.id, sim.hash),
                        source: sim.source.clone(),
                        entry: entry.to_string(),
                        dispatch: [(SIM_W * SIM_H).div_ceil(64), 1, 1],
                        bindings,
                    }
                };
                if dt > 0.0 {
                    for entry in ["cs_inject", "cs_advect_vel", "cs_curl", "cs_vorticity", "cs_divergence"] {
                        passes.push(pass(entry, format!("depth-fx-{entry}")));
                    }
                    for i in 0..JACOBI {
                        let entry = if i % 2 == 0 { "cs_jacobi_ab" } else { "cs_jacobi_ba" };
                        passes.push(pass(entry, format!("depth-fx-jacobi-{i}")));
                    }
                    for entry in ["cs_project", "cs_advect_dye", "cs_commit"] {
                        passes.push(pass(entry, format!("depth-fx-{entry}")));
                    }
                }
                renders.push(render_plan(
                    "depth-fx-smoke".to_string(), shader(SHADER_SMOKE), "vs_full", "fs_smoke", target(), true,
                    NativeComputeGraphRenderBlend::Replace, 3, 1,
                    vec![uniform_binding.clone(), depth_binding.clone(),
                        buffer_binding(5, &id("dye-b"), NativeComputeBufferBindingKind::StorageRead)],
                ));
            }
            Look::Crystal | Look::Scan => {
                let (orbit_speed, yaw, pitch, distance, fov) = if look == Look::Crystal {
                    (f(params, "crystalOrbit", -2.0, 2.0, 0.25), f(params, "crystalYaw", -180.0, 180.0, 0.0),
                        f(params, "crystalPitch", -60.0, 60.0, 6.0), 2.2 / f(params, "crystalZoom", 0.3, 4.0, 1.0), 52.0)
                } else {
                    (f(params, "scanFly", -2.0, 2.0, 0.15), f(params, "scanYaw", -180.0, 180.0, 28.0),
                        f(params, "scanPitch", -60.0, 60.0, 14.0), f(params, "scanDistance", 0.5, 8.0, 2.6), 60.0)
                };
                state.orbit += orbit_speed * dt;
                // A slow swing (not a full spin) keeps the body facing the room.
                u[36] = yaw + 35.0 * state.orbit.sin();
                u[37] = pitch;
                u[38] = distance;
                u[39] = fov;
                let want = self.depth_body_centroid(device).unwrap_or([0.0, 0.0, 2.0]);
                let aim = state.aim.get_or_insert(want);
                let k = 1.0 - (-dt * 2.5).exp();
                for i in 0..3 { aim[i] += (want[i] - aim[i]) * k; }
                u[46] = aim[2];
                u[47] = aim[0];
                u[48] = aim[1];
                renders.push(render_plan(
                    "depth-fx-clear".to_string(), shader(SHADER_MESH), "vs_full", "fs_clear", target(), true,
                    NativeComputeGraphRenderBlend::Replace, 3, 1,
                    vec![uniform_binding.clone(), depth_binding.clone()],
                ));
                if look == Look::Crystal {
                    let across = f(params, "crystalFacets", 16.0, 160.0, 72.0).round();
                    let down = (across * 0.75).round();
                    u[24] = across;
                    u[25] = f(params, "crystalShatter", 0.0, 2.0, 1.0);
                    u[26] = f(params, "crystalDrift", 0.0, 3.0, 1.0);
                    u[27] = f(params, "crystalEdges", 0.0, 3.0, 1.0);
                    u[30] = f(params, "crystalFill", 0.0, 2.0, 1.0);
                    u[31] = f(params, "crystalJitter", 0.0, 1.0, 0.7);
                    u[44] = across;
                    u[45] = down;
                    renders.push(render_plan(
                        "depth-fx-crystal".to_string(), shader(SHADER_MESH), "vs_crystal", "fs_crystal", target(), false,
                        NativeComputeGraphRenderBlend::Add, 3, (across * down * 2.0) as u32,
                        vec![uniform_binding.clone(), depth_binding.clone()],
                    ));
                } else {
                    let rows = f(params, "scanRows", 20.0, 240.0, 110.0).round();
                    let cols = 200.0;
                    u[24] = rows;
                    u[25] = f(params, "scanWidth", 0.5, 6.0, 1.4);
                    u[29] = f(params, "scanRipple", 0.0, 3.0, 1.0);
                    u[30] = f(params, "scanBodyGlow", 0.0, 3.0, 1.4);
                    u[44] = rows;
                    u[45] = cols;
                    renders.push(render_plan(
                        "depth-fx-scan".to_string(), shader(SHADER_MESH), "vs_scan", "fs_scan", target(), false,
                        NativeComputeGraphRenderBlend::Add, 6, (rows * cols) as u32,
                        vec![uniform_binding.clone(), depth_binding.clone()],
                    ));
                }
            }
        }
        // Mesh p() slots are p0..p7 = u[24..32]; the scan/crystal use the
        // camera block u[36..40] and grid u[44..46].
        let mut bytes: Vec<u8> = bytemuck::cast_slice(&u).to_vec();
        bytes.resize(256, 0);
        buffers.insert(0, NativeComputeGraphBufferSpec {
            id: id("uniform"),
            byte_length: 256,
            kind: NativeComputeBufferBindingKind::Uniform,
            initial_bytes: bytes,
            persistent: true,
            clear: false,
            indirect: false,
        });

        self.depth_fx_states.insert(graph_layer.source_id.clone(), state);
        self.source_frames.insert(source_id.clone(), SourceFrame::full(seq));
        for layer in self.scene_layers.values_mut() {
            if layer.source_id.as_deref() == Some(source_id.as_str()) {
                layer.frame_slot = Some(slot);
            }
        }
        Ok((
            NativeGraphLayerState::None,
            NativeGraphFrameJob {
                textures: Vec::new(),
                buffers,
                pass_plans: passes,
                render_plans: renders,
                readback_buffer_ids: Vec::new(),
            },
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn validate(id: &'static str) {
        let source = &shader(id).source;
        let module = naga::front::wgsl::parse_str(source).unwrap_or_else(|e| panic!("{id}: {}", e.emit_to_string(source)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all())
            .validate(&module)
            .unwrap_or_else(|e| panic!("{id}: {e:?}"));
    }

    #[test]
    fn every_depth_fx_shader_parses_and_validates() {
        validate(SHADER_SIM);
        validate(SHADER_SMOKE);
        validate(SHADER_MESH);
    }

    #[test]
    fn looks_and_palettes_fall_back_to_the_first_preset() {
        assert_eq!(look(&serde_json::json!({ "look": "scan" })), Look::Scan);
        assert_eq!(look(&serde_json::json!({})), Look::Smoke);
        let p = palette(Look::Crystal, &serde_json::json!({ "crystalPalette": "nope" }));
        assert_eq!(p, palette(Look::Crystal, &serde_json::json!({ "crystalPalette": "ice" })));
    }
}
