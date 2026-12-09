//! Depth FX: visuals driven by a depth camera (Kinect v1, see depth_source.rs).
//!
//! One graph layer kind (`depth-fx`) with a look picker. Every frame the
//! builder asks depth_source for the device's packed data (depth in mm, body
//! mask, motion energy), which keeps the helper running while the layer is
//! visible, and draws one of:
//!
//! - `smoke`   Motion Smoke: a 2D stable fluid stirred where the body moves
//! - `ink`     Ink Flow: the same fluid as marbled ink, one ink per limb
//! - `plexus`  Plexus: the body as nodes and lines; motion flings stars out
//! - `crystal` Crystal Mesh: the depth as faceted triangles that shatter on motion
//! - `scan`    Room Scan: the whole room as scan lines from a moving camera
//! - `kaleido` Kaleido Bloom: the body's points folded into a mandala
//! - `burst`   Trigger Burst: shockwaves, shards and floor rings on a trigger
//! - `arcs`    Hand Arcs: lightning between the hands
//! - `echo`    Prism Echo: silhouette echoes from the mask history
//! - `contour` Contour Field: topo lines on the body, field lines round it
//! - `fog`     Lumen Fog: the body backlit in fog with light shafts
//! - `ember`   Ember Body: a point-cloud body shedding embers where it moves
//! - `voxels`  Voxel Body: the body as 3D cubes that pop out on motion
//! - `cloud`   Data Dust: a dense 3D point cloud with a light sweep
//! - `swarm`   Particle Swarm: particles hold the body's shape and spill off where it moves
//! - `water`   Ripple Pool: movement ripples a reflective water surface
//! - `garden`  Bloom Garden: flowers open wherever you move
//! - `fur`     Fur: strands grow out of the body and ruffle as you move
//! - `growth`  Overgrowth: vines grow over the body as stems with leaves, tendrils and blossoms
//! - `hex`     Hex Field: a faceted hex grid lit by depth and motion
//! - `rows`    Strata: the body as rows of dots, each row from an older frame; dust peels off where it moves
//!
//! Uniform layout (128 floats): 0-3 size/time/dt, 4-7 data rect, 8 mid,
//! 9 brightness, 10 level, 11 bass, 12-23 palette (core, mid, fringe),
//! 15 high, 24-31 p0-p7, 33 ink rotation, 34 mirror, 35 ink mode,
//! 36-39 camera, 40-41 sim size, 42 has depth, 43 background, 44-45 grid,
//! 46-48 aim, 49-51 extra colour, 52-61 tracked points, 62 frame,
//! 63 echo advance, 64-79 bursts, 80-87 q0-q7, 96 particle count.
//!
//! Each look has its own palettes and controls (keys prefixed by the look),
//! so switching looks keeps every setting. WGSL is compiled into the core.

use std::sync::{Arc, OnceLock};

use serde_json::Value;

use crate::audio_visuals::hdr_post::{buffer_binding, render_plan, sampler_binding, texture_binding};
use crate::audio_visuals::shaders::CoreShader;
use crate::compute_graph::{
    NativeComputeBufferBindingKind, NativeComputeGraphBindingKind, NativeComputeGraphBindingSpec,
    NativeComputeGraphBufferSpec, NativeComputeGraphPassPlan, NativeComputeGraphRenderBlend,
    NativeComputeGraphRenderTarget, NativeComputeGraphTextureDimension, NativeComputeGraphTextureSpec,
    NativeGraphTextureFormat,
};
use crate::*;

const COMMON: &str = include_str!("depth_fx_common.wgsl");
const SMOKE_SIM: &str = include_str!("depth_fx_smoke_sim.wgsl");
const SMOKE_DRAW: &str = include_str!("depth_fx_smoke_draw.wgsl");
const MESH: &str = include_str!("depth_fx_mesh.wgsl");
const PARTS_SIM: &str = include_str!("depth_fx_parts_sim.wgsl");
const PARTS_DRAW: &str = include_str!("depth_fx_parts_draw.wgsl");
const SCREEN: &str = include_str!("depth_fx_screen.wgsl");
const MORE_SIM: &str = include_str!("depth_fx_more_sim.wgsl");
const MORE_DRAW: &str = include_str!("depth_fx_more_draw.wgsl");
const LIGHT: &str = include_str!("depth_fx_light.wgsl");

pub(crate) const SHADER_SIM: &str = "depth-fx/smoke-sim-v1";
pub(crate) const SHADER_SMOKE: &str = "depth-fx/smoke-draw-v1";
pub(crate) const SHADER_MESH: &str = "depth-fx/mesh-v1";
pub(crate) const SHADER_PARTS_SIM: &str = "depth-fx/parts-sim-v1";
pub(crate) const SHADER_PARTS_DRAW: &str = "depth-fx/parts-draw-v1";
pub(crate) const SHADER_SCREEN: &str = "depth-fx/screen-v1";
pub(crate) const SHADER_MORE_SIM: &str = "depth-fx/more-sim-v1";
pub(crate) const SHADER_MORE_DRAW: &str = "depth-fx/more-draw-v1";
pub(crate) const SHADER_LIGHT: &str = "depth-fx/light-v1";
const ALL_SHADERS: [&str; 9] = [SHADER_SIM, SHADER_SMOKE, SHADER_MESH, SHADER_PARTS_SIM, SHADER_PARTS_DRAW, SHADER_SCREEN, SHADER_MORE_SIM, SHADER_MORE_DRAW, SHADER_LIGHT];

const EMBERS: u32 = 12_288;
const STARS: u32 = 512;
const ECHO_CELLS: u32 = 320 * 240;
const SWARM: u32 = 40_960;
const FLOWERS: u32 = 1_536;
const VINES: u32 = 384;
const VINE_POINTS: u64 = 48;
/// Strata: depth frames kept (320x240 each), for the row lag and the dust.
const ROWS_HIST: u32 = 16;

const SIM_W: u32 = 512;
const SIM_H: u32 = 384;
const JACOBI: usize = 30;

fn shader(id: &'static str) -> &'static CoreShader {
    static ALL: OnceLock<[CoreShader; 9]> = OnceLock::new();
    let build = |id: &'static str, part: &str| {
        let source = format!("{COMMON}\n{part}");
        let hash = crate::stable_hash64(&source);
        CoreShader { id, source: Arc::from(source), hash }
    };
    let all = ALL.get_or_init(|| [
        build(SHADER_SIM, SMOKE_SIM), build(SHADER_SMOKE, SMOKE_DRAW), build(SHADER_MESH, MESH),
        build(SHADER_PARTS_SIM, PARTS_SIM), build(SHADER_PARTS_DRAW, PARTS_DRAW), build(SHADER_SCREEN, SCREEN),
        build(SHADER_MORE_SIM, MORE_SIM), build(SHADER_MORE_DRAW, MORE_DRAW), build(SHADER_LIGHT, LIGHT),
    ]);
    all.iter().find(|s| s.id == id).expect("depth-fx shader")
}

#[cfg_attr(not(test), allow(dead_code))]
/// Whether `id` is one of the Depth FX shaders compiled into the core.
pub(crate) fn depth_fx_has_shader(id: &str) -> bool {
    ALL_SHADERS.contains(&id)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Look { Smoke, Ink, Plexus, Crystal, Scan, Kaleido, Burst, Arcs, Echo, Contour, Fog, Ember, Voxels, Cloud, Swarm, Water, Garden, Fur, Growth, Hex, Rows }

fn look(params: &Value) -> Look {
    match params.get("look").and_then(Value::as_str).unwrap_or("smoke") {
        "ink" => Look::Ink,
        "plexus" => Look::Plexus,
        "crystal" => Look::Crystal,
        "scan" => Look::Scan,
        "kaleido" => Look::Kaleido,
        "burst" => Look::Burst,
        "arcs" => Look::Arcs,
        "echo" => Look::Echo,
        "contour" => Look::Contour,
        "fog" => Look::Fog,
        "ember" => Look::Ember,
        "voxels" => Look::Voxels,
        "cloud" => Look::Cloud,
        "swarm" => Look::Swarm,
        "water" => Look::Water,
        "garden" => Look::Garden,
        "fur" => Look::Fur,
        "growth" => Look::Growth,
        "hex" => Look::Hex,
        "rows" => Look::Rows,
        _ => Look::Smoke,
    }
}

/// (core, mid, fringe, extra).
type Pal = [[f32; 3]; 4];
fn rgb(hex: u32) -> [f32; 3] {
    [((hex >> 16) & 255) as f32 / 255.0, ((hex >> 8) & 255) as f32 / 255.0, (hex & 255) as f32 / 255.0]
}

/// Each look's own colour presets: (core, mid, fringe, extra). The extra
/// colour is the fourth ink, the flung stars, and so on.
fn palette(look: Look, params: &Value) -> Pal {
    let (key, table): (&str, &[(&str, [u32; 4])]) = match look {
        Look::Smoke => ("smokePalette", &[
            ("ember", [0x2a0a04, 0xff6a1a, 0xffd59a, 0xff3a1a]),
            ("ghost", [0x0b1020, 0x9fb8d8, 0xffffff, 0x6f88c8]),
            ("toxic", [0x031a08, 0x3cff6e, 0xd8ff5a, 0x00d0a0]),
            ("velvet", [0x14021e, 0xc32aff, 0xff8ad8, 0x6a2aff]),
        ]),
        Look::Crystal => ("crystalPalette", &[
            ("ice", [0x061428, 0x3aa6ff, 0xe8f6ff, 0x7ad8ff]),
            ("amethyst", [0x12051f, 0x8a3dff, 0xffb8f2, 0xd05aff]),
            ("gold", [0x1a0f02, 0xffb02e, 0xfff1c2, 0xff7a1e]),
            ("obsidian", [0x050507, 0x50586a, 0x9ef0ff, 0x7a5aff]),
        ]),
        Look::Scan => ("scanPalette", &[
            ("cyan", [0x02101c, 0x18a8ff, 0xffffff, 0x18ffd8]),
            ("sodium", [0x140800, 0xff8a1e, 0xfff0c0, 0xff4a1e]),
            ("matrix", [0x001406, 0x1aff6a, 0xe2ffe8, 0x9aff1a]),
            ("rose", [0x16030c, 0xff3d8a, 0xffe0ee, 0xff8a3d]),
        ]),
        Look::Ink => ("inkPalette", &[
            ("marble", [0x07080c, 0x2a6dff, 0xff4a6a, 0xffc23a]),
            ("indigo", [0x04050e, 0x3a3aff, 0x9ad8ff, 0xe8e8ff]),
            ("sumi", [0x080808, 0x8a8a92, 0xf2f0ea, 0xc83a2a]),
            ("tropic", [0x020a0c, 0x00d0b0, 0xff5ac8, 0xfff05a]),
        ]),
        Look::Plexus => ("plexusPalette", &[
            ("neon", [0x04040c, 0x3a8aff, 0xbfe6ff, 0xff2ad0]),
            ("gold", [0x0a0702, 0xffb23a, 0xfff2d0, 0xff5a2a]),
            ("mint", [0x020a08, 0x2affb0, 0xd8fff0, 0x3ad0ff]),
            ("mono", [0x050505, 0x9a9aa2, 0xffffff, 0xff3a5a]),
        ]),
        Look::Kaleido => ("kaleidoPalette", &[
            ("lotus", [0x0a0410, 0xff4ab0, 0xffe0a0, 0x8a3aff]),
            ("aurora", [0x020a10, 0x1affb0, 0x8ad0ff, 0xb05aff]),
            ("saffron", [0x100600, 0xff8a1a, 0xffe85a, 0xff3a3a]),
            ("glacier", [0x020814, 0x4aa8ff, 0xf0faff, 0x2ad8d0]),
        ]),
        Look::Burst => ("burstPalette", &[
            ("plasma", [0x06020e, 0xff2a8a, 0xffe0f0, 0x6a3aff]),
            ("solar", [0x0c0400, 0xff7a1a, 0xfff0b0, 0xff2a1a]),
            ("ion", [0x000814, 0x1a9aff, 0xe0f6ff, 0x1affd0]),
            ("toxic", [0x020c02, 0x6aff2a, 0xf0ffd0, 0x1affa0]),
        ]),
        Look::Arcs => ("arcsPalette", &[
            ("tesla", [0x02040c, 0x5a8aff, 0xf0f6ff, 0x9a5aff]),
            ("plasma", [0x0a020c, 0xd03aff, 0xffe0ff, 0xff3a9a]),
            ("solar", [0x0a0400, 0xff9a2a, 0xfff6d8, 0xff4a1a]),
            ("venom", [0x020a04, 0x3aff7a, 0xe8fff0, 0xc0ff3a]),
        ]),
        Look::Echo => ("echoPalette", &[
            ("prism", [0x050510, 0x3a6aff, 0xff4ab0, 0xffd03a]),
            ("sunset", [0x0c0404, 0xff5a3a, 0xffc85a, 0xd03a8a]),
            ("ocean", [0x020810, 0x1a6aff, 0x3affe0, 0x9ad8ff]),
            ("mono", [0x050505, 0x6a6a72, 0xf0f0f4, 0xb0b0b8]),
        ]),
        Look::Contour => ("contourPalette", &[
            ("survey", [0x03070a, 0x2a9a8a, 0xe8fff4, 0xffb03a]),
            ("ember", [0x0a0402, 0xff6a2a, 0xfff0d0, 0xff2a5a]),
            ("ultra", [0x05030e, 0x7a4aff, 0xf0e8ff, 0x3ad8ff]),
            ("paper", [0x0c0c0e, 0x8a8a90, 0xffffff, 0xff4a3a]),
        ]),
        Look::Fog => ("fogPalette", &[
            ("lumen", [0x020408, 0x5a8acc, 0xf0f6ff, 0x9ab8ff]),
            ("amber", [0x080402, 0xd07a2a, 0xfff0d0, 0xff9a4a]),
            ("rose", [0x08020a, 0xc04a8a, 0xffe0f0, 0xff7ab0]),
            ("cold", [0x020808, 0x2aa8a8, 0xe0ffff, 0x5ad8ff]),
        ]),
        Look::Ember => ("emberPalette", &[
            ("fire", [0x1a0402, 0xff5a1a, 0xffe0a0, 0xff2a0a]),
            ("blue", [0x020614, 0x2a7aff, 0xd8f0ff, 0x5ad0ff]),
            ("gold", [0x140a02, 0xffa02a, 0xfff6c0, 0xffd04a]),
            ("ash", [0x080808, 0x8a8a90, 0xf2f2f2, 0xff6a3a]),
        ]),
        Look::Voxels => ("voxelsPalette", &[
            ("arcade", [0x05030c, 0x2a7aff, 0xff4ad0, 0x3affd0]),
            ("lego", [0x0a0a0a, 0xff3a2a, 0xffd23a, 0x2a8aff]),
            ("ice", [0x020814, 0x5ab8ff, 0xf0faff, 0x9ae0ff]),
            ("lava", [0x0c0200, 0xff5a1a, 0xffd06a, 0xff2a3a]),
        ]),
        Look::Cloud => ("cloudPalette", &[
            ("lidar", [0x020608, 0x1ad0ff, 0xf0ffff, 0x6affb0]),
            ("thermal", [0x060008, 0xff3a6a, 0xffe05a, 0x7a2aff]),
            ("mono", [0x040404, 0x8a8a92, 0xffffff, 0xc0c0c8]),
            ("aurora", [0x02060a, 0x2affa0, 0xb07aff, 0x3ab0ff]),
        ]),
        Look::Swarm => ("swarmPalette", &[
            ("firefly", [0x040602, 0xb0ff3a, 0xfff6c0, 0x3affa0]),
            ("star", [0x020410, 0x5a8aff, 0xffffff, 0xb05aff]),
            ("ember", [0x0a0200, 0xff5a1a, 0xffe0a0, 0xff2a5a]),
            ("pink", [0x0a0208, 0xff4ab0, 0xffe0f6, 0x8a5aff]),
        ]),
        Look::Water => ("waterPalette", &[
            ("lagoon", [0x02101a, 0x1a8ab0, 0xe0ffff, 0x2affd0]),
            ("night", [0x020410, 0x2a3a8a, 0xd8e0ff, 0x7a5aff]),
            ("gold", [0x0c0602, 0x8a5a1a, 0xfff0c0, 0xffb03a]),
            ("ink", [0x030305, 0x3a3a48, 0xf0f0f6, 0x9a9ab0]),
        ]),
        Look::Garden => ("gardenPalette", &[
            ("spring", [0x040a04, 0xff6ab0, 0xfff6fa, 0xffd03a]),
            ("lotus", [0x08040a, 0xd05aff, 0xffe8ff, 0xff8ad0]),
            ("poppy", [0x0a0402, 0xff3a1a, 0xffe0c0, 0xffa02a]),
            ("moon", [0x02040c, 0x7a9aff, 0xf6f8ff, 0xb0e0ff]),
        ]),
        Look::Fur => ("furPalette", &[
            ("fox", [0x0a0402, 0xd0601a, 0xfff0d8, 0xff8a3a]),
            ("yeti", [0x0a0c10, 0xb0c0d0, 0xffffff, 0xd8e8ff]),
            ("neon", [0x04020c, 0xff2ad0, 0x5affff, 0x8a3aff]),
            ("moss", [0x020802, 0x4a8a2a, 0xe0ffb0, 0x8ad03a]),
        ]),
        Look::Growth => ("growthPalette", &[
            ("ivy", [0x020602, 0x2a7a2a, 0xc8ff8a, 0xff6ab0]),
            ("coral", [0x0a0306, 0xff5a6a, 0xffe0d0, 0xffd03a]),
            ("glow", [0x020410, 0x1aa8ff, 0xd0ffff, 0xff5aff]),
            ("autumn", [0x0a0502, 0xb05a1a, 0xffd08a, 0xff3a2a]),
        ]),
        Look::Hex => ("hexPalette", &[
            ("hive", [0x0a0602, 0xffa21a, 0xfff2c0, 0xff5a1a]),
            ("cyber", [0x020410, 0x2a6aff, 0x3affff, 0xff3ad0]),
            ("mint", [0x020a08, 0x1affa0, 0xe8fff6, 0x3ad0ff]),
            ("mono", [0x050505, 0x7a7a82, 0xffffff, 0xff4a4a]),
        ]),
        Look::Rows => ("rowsPalette", &[
            ("violet", [0x06020e, 0x6a22e0, 0xffc8ff, 0xd04aff]),
            ("ice", [0x020810, 0x1a90c8, 0xeaffff, 0x5ae0ff]),
            ("ember", [0x0a0302, 0xd0501a, 0xfff0d0, 0xff7a2a]),
            ("mono", [0x050505, 0x707078, 0xffffff, 0xb0b0b8]),
        ]),
    };
    let name = params.get(key).and_then(Value::as_str).unwrap_or("");
    let hex = table.iter().find(|(id, _)| *id == name).map(|(_, p)| *p).unwrap_or(table[0].1);
    [rgb(hex[0]), rgb(hex[1]), rgb(hex[2]), rgb(hex[3])]
}

/// Per-layer state the builder keeps between frames.
#[derive(Clone, Debug, Default)]
pub(crate) struct DepthFxState {
    prev_time: f32,
    orbit: f32,
    key: String,
    /// Where the camera looks: the body's centre, eased so it never jumps.
    aim: Option<[f32; 3]>,
    frame: u32,
    /// Prism Echo: frames since the last history advance, and the last bass
    /// level (for beat edges).
    echo_wait: u32,
    /// Strata: frames since the history last advanced, and its newest slot.
    rows_wait: u32,
    rows_head: u32,
    last_bass: f32,
    last_beat_at: f32,
    /// Ink Flow: which ink each limb has (the beat rotates them).
    ink_rotation: u32,
    /// Trigger Burst: (start time, depth px x, y, strength), newest last.
    bursts: Vec<[f32; 4]>,
    fire_button: Option<bool>,
    motion_avg: f32,
    last_motion_burst: f32,
    /// Volumetric light: the hidden lamp fades in and out with the body.
    lamp: f32,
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

        let mut u = vec![0.0f32; 128];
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
        u[49..52].copy_from_slice(&pal[3]);
        u[8] = audio[2] * audio_amt;
        u[15] = audio[3] * audio_amt;
        state.frame = state.frame.wrapping_add(1);
        u[62] = (state.frame % 1_000_000) as f32;
        u[52..58].copy_from_slice(&[320.0, 240.0, 220.0, 200.0, 420.0, 200.0]);
        if let Some((px, motion, reach)) = self.depth_tracked_pixels(device) {
            u[52..58].copy_from_slice(&px);
            u[58] = 1.0;
            u[59] = motion;
            u[60] = reach[0];
            u[61] = reach[1];
        }
        let bass = audio[1] * audio_amt;
        let beat = bass > 0.55 && state.last_bass <= 0.55 && time - state.last_beat_at > 0.2;
        if beat { state.last_beat_at = time; }
        state.last_bass = bass;
        for i in 0..4 { u[64 + i * 4] = -1.0; }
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
        // 3D view: the 2D looks draw into a flat texture first, which is then
        // laid over the depth surface and seen from the orbiting camera.
        let view3d = !matches!(look, Look::Crystal | Look::Scan | Look::Voxels | Look::Cloud | Look::Rows)
            && native_graph_param_bool(params, "view3d", false);
        let flat_id = id("flat");
        // Volumetric light: everything draws into a lit texture first, then a
        // last pass adds the light shafts on the way to the frame.
        // "auto" (the default) is on for the looks it suits best.
        let vol = match params.get("volLight") {
            Some(Value::Bool(on)) => *on,
            Some(Value::String(mode)) if mode == "on" => true,
            Some(Value::String(mode)) if mode == "off" => false,
            _ => matches!(look, Look::Ember | Look::Garden),
        };
        let lit_id = id("lit");
        let lit_depth_id = id("lit-depth");
        let frame_target = || NativeComputeGraphRenderTarget::SourceFrame { source_id: source_id.clone(), slot, seq };
        let post_target = || if vol {
            NativeComputeGraphRenderTarget::GraphTexture { id: lit_id.clone() }
        } else {
            frame_target()
        };
        let target = || if view3d {
            NativeComputeGraphRenderTarget::GraphTexture { id: flat_id.clone() }
        } else {
            post_target()
        };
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
        let compute = |sh: &CoreShader, entry: &str, bindings: Vec<NativeComputeGraphBindingSpec>, threads: u32| {
            let layout = crate::native_graph_binding_layout_signature(&bindings);
            NativeComputeGraphPassPlan {
                name: format!("depth-fx-{entry}"),
                cache_key: format!("graph:{}:{}:{entry}:{layout}", sh.id, sh.hash),
                source: sh.source.clone(),
                entry: entry.to_string(),
                dispatch: [threads.div_ceil(64), 1, 1],
                indirect: None,
                bindings,
            }
        };
        let storage = |name: &str, bytes: u64| NativeComputeGraphBufferSpec {
            id: id(name),
            byte_length: bytes,
            kind: NativeComputeBufferBindingKind::StorageReadWrite,
            initial_bytes: Vec::new(),
            persistent: true,
            clear: reset,
            indirect: false,
        };
        let clear_plan = || render_plan(
            "depth-fx-clear".to_string(), shader(SHADER_MESH), "vs_full", "fs_clear", target(), true,
            NativeComputeGraphRenderBlend::Replace, 3, 1,
            vec![uniform_binding.clone(), depth_binding.clone()],
        );
        let screen = |entry: &str| render_plan(
            format!("depth-fx-{entry}"), shader(SHADER_SCREEN), "vs_full", entry, target(), true,
            NativeComputeGraphRenderBlend::Replace, 3, 1,
            vec![uniform_binding.clone(), depth_binding.clone()],
        );
        let draw = |vs: &str, fs: &str, verts: u32, instances: u32, bindings: Vec<NativeComputeGraphBindingSpec>| render_plan(
            format!("depth-fx-{vs}"), shader(SHADER_PARTS_DRAW), vs, fs, target(), false,
            NativeComputeGraphRenderBlend::Add, verts, instances, bindings,
        );
        let parts_rw = buffer_binding(2, &id("parts"), NativeComputeBufferBindingKind::StorageReadWrite);
        let parts_ro = buffer_binding(2, &id("parts"), NativeComputeBufferBindingKind::StorageRead);

        match look {
            Look::Smoke | Look::Ink => {
                if look == Look::Smoke {
                    u[24] = f(params, "smokeEmission", 0.0, 4.0, 1.2);
                    u[25] = f(params, "smokeRise", 0.0, 4.0, 1.0);
                    u[26] = f(params, "smokeSwirl", 0.0, 4.0, 1.2);
                    u[27] = f(params, "smokeFade", 0.05, 0.99, 0.55);
                    u[28] = f(params, "smokePush", 0.0, 4.0, 1.0);
                    u[29] = f(params, "smokeBodyGlow", 0.0, 3.0, 1.0);
                    u[30] = native_graph_param_bool(params, "smokeObstacle", true) as u32 as f32;
                } else {
                    u[24] = f(params, "inkAmount", 0.0, 4.0, 1.4);
                    u[25] = 0.0;
                    u[26] = f(params, "inkSwirl", 0.0, 4.0, 1.6);
                    u[27] = f(params, "inkLinger", 0.05, 0.99, 0.8);
                    u[28] = f(params, "inkPush", 0.0, 4.0, 1.4);
                    u[29] = f(params, "inkSheen", 0.0, 3.0, 1.0);
                    u[30] = 0.0;
                    u[35] = 1.0;
                    if beat && native_graph_param_bool(params, "inkBeatSwap", true) {
                        state.ink_rotation = (state.ink_rotation + 1) % 4;
                    }
                    u[33] = state.ink_rotation as f32;
                }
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
                        indirect: None,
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
                    "depth-fx-smoke".to_string(), shader(SHADER_SMOKE), "vs_full",
                    if look == Look::Ink { "fs_ink" } else { "fs_smoke" }, target(), true,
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
                renders.push(clear_plan());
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
            Look::Contour => {
                u[24] = f(params, "contourTopo", 2.0, 60.0, 16.0);
                u[25] = f(params, "contourLines", 8.0, 160.0, 56.0);
                u[26] = f(params, "contourBend", 0.0, 4.0, 1.4);
                u[27] = f(params, "contourFlow", -2.0, 2.0, 0.4);
                u[28] = f(params, "contourWidth", 0.3, 4.0, 1.0);
                u[29] = f(params, "contourFill", 0.0, 1.0, 0.2);
                renders.push(screen("fs_contour"));
            }
            Look::Fog => {
                u[24] = f(params, "fogDensity", 0.0, 3.0, 1.0);
                u[25] = f(params, "fogRays", 0.2, 1.5, 0.85);
                u[26] = f(params, "fogLightHeight", -0.5, 1.0, 0.35);
                u[27] = f(params, "fogRim", 0.0, 3.0, 1.2);
                u[28] = f(params, "fogDrift", 0.0, 2.0, 0.4);
                u[29] = f(params, "fogBodyDark", 0.0, 1.0, 0.85);
                renders.push(screen("fs_fog"));
            }
            Look::Kaleido => {
                u[24] = f(params, "kaleidoFolds", 2.0, 16.0, 8.0);
                u[25] = f(params, "kaleidoOpen", 0.0, 3.0, 1.2);
                u[26] = f(params, "kaleidoSpin", -2.0, 2.0, 0.2);
                u[27] = f(params, "kaleidoDot", 0.2, 1.6, 0.8);
                u[28] = f(params, "kaleidoZoom", 0.4, 3.0, 1.1);
                u[29] = f(params, "kaleidoSpacing", 2.0, 12.0, 5.0);
                renders.push(screen("fs_kaleido"));
            }
            Look::Arcs => {
                u[24] = f(params, "arcsBrightness", 0.0, 3.0, 1.2);
                u[25] = f(params, "arcsJagged", 0.0, 2.0, 1.0);
                u[26] = f(params, "arcsBranches", 0.0, 1.0, 0.6);
                u[27] = f(params, "arcsWidth", 0.3, 3.0, 1.0);
                u[28] = f(params, "arcsFlicker", 1.0, 30.0, 14.0);
                u[29] = f(params, "arcsBodyGlow", 0.0, 2.0, 0.6);
                renders.push(screen("fs_arcs"));
            }
            Look::Burst => {
                u[24] = f(params, "burstSpeed", 0.2, 3.0, 1.0);
                u[25] = f(params, "burstWidth", 0.2, 3.0, 1.0);
                u[26] = f(params, "burstShards", 0.0, 1.0, 0.7);
                u[27] = f(params, "burstFloor", 0.0, 2.0, 1.0);
                u[29] = f(params, "burstBodyGlow", 0.0, 2.0, 0.6);
                // Triggers: the Fire button (bind it to a Kinect zone, a pad
                // or a cue), the beat, or a sudden burst of motion (a punch).
                let at = |px: &[f32]| [time, px[0], px[1]];
                let fire = params.get("burstFire").and_then(Value::as_bool);
                let mut fired: Option<([f32; 3], f32)> = None;
                if let Some(v) = fire {
                    if state.fire_button.is_some_and(|last| last != v) { fired = Some((at(&u[52..54]), 1.0)); }
                    state.fire_button = Some(v);
                }
                if beat && native_graph_param_bool(params, "burstOnBeat", false) {
                    fired = Some((at(&u[52..54]), (bass * 1.2).clamp(0.5, 1.2)));
                }
                let sens = f(params, "burstOnMotion", 0.0, 2.0, 1.0);
                let motion = u[59];
                if sens > 0.0 && u[58] > 0.5 {
                    let jump = motion - state.motion_avg;
                    if jump > 0.22 / sens && time - state.last_motion_burst > 0.6 {
                        state.last_motion_burst = time;
                        // At the hand reaching farthest, where a punch lands.
                        let px = if u[61] > u[60] { &u[56..58] } else { &u[54..56] };
                        fired = Some((at(px), (jump * 3.0).clamp(0.6, 1.3)));
                    }
                }
                state.motion_avg += (motion - state.motion_avg) * (1.0 - (-dt * 3.0).exp());
                if let Some((p, strength)) = fired {
                    state.bursts.push([p[0], p[1], p[2], strength]);
                    if state.bursts.len() > 4 { state.bursts.remove(0); }
                }
                state.bursts.retain(|b| time - b[0] < 3.0);
                for (i, b) in state.bursts.iter().enumerate() {
                    u[64 + i * 4] = time - b[0];
                    u[65 + i * 4] = b[1];
                    u[66 + i * 4] = b[2];
                    u[67 + i * 4] = b[3];
                }
                renders.push(screen("fs_burst"));
                renders.push(render_plan(
                    "depth-fx-shards".to_string(), shader(SHADER_PARTS_DRAW), "vs_shards", "fs_flat", target(), false,
                    NativeComputeGraphRenderBlend::Add, 3, 4 * 96, vec![uniform_binding.clone()],
                ));
            }
            Look::Echo => {
                let count = f(params, "echoCount", 1.0, 8.0, 6.0).round();
                let spacing = f(params, "echoSpacing", 1.0, 8.0, 3.0).round();
                u[24] = count;
                u[25] = spacing;
                u[26] = f(params, "echoSpread", 0.0, 0.3, 0.05);
                u[27] = f(params, "echoDrift", -0.3, 0.3, 0.0);
                u[28] = native_graph_param_bool(params, "echoOutline", false) as u32 as f32;
                u[29] = f(params, "echoPrism", 0.0, 12.0, 4.0);
                // Advance the history every few frames, or on the beat.
                let every = f(params, "echoInterval", 1.0, 12.0, 3.0).round() as u32;
                let advance = if native_graph_param_bool(params, "echoOnBeat", false) {
                    beat
                } else {
                    state.echo_wait += 1;
                    state.echo_wait >= every
                };
                if advance { state.echo_wait = 0; }
                u[63] = advance as u32 as f32;
                buffers.push(storage("echo", ECHO_CELLS as u64 * 4));
                let echo_rw = buffer_binding(3, &id("echo"), NativeComputeBufferBindingKind::StorageReadWrite);
                passes.push(compute(shader(SHADER_PARTS_SIM), "cs_echo",
                    vec![uniform_binding.clone(), depth_binding.clone(), echo_rw], ECHO_CELLS));
                renders.push(render_plan(
                    "depth-fx-echo".to_string(), shader(SHADER_PARTS_DRAW), "vs_full", "fs_echo", target(), true,
                    NativeComputeGraphRenderBlend::Replace, 3, 1,
                    vec![uniform_binding.clone(), buffer_binding(3, &id("echo"), NativeComputeBufferBindingKind::StorageRead)],
                ));
            }
            Look::Ember => {
                u[24] = f(params, "emberPeel", 0.0, 3.0, 1.0);
                u[25] = f(params, "emberRise", 0.0, 3.0, 1.0);
                u[26] = f(params, "emberSize", 0.3, 3.0, 1.0);
                u[27] = f(params, "emberLife", 0.3, 4.0, 1.6);
                u[28] = f(params, "emberBody", 0.0, 2.0, 1.0);
                u[29] = f(params, "emberSwirl", 0.0, 3.0, 1.0);
                u[96] = EMBERS as f32;
                buffers.push(storage("parts", EMBERS as u64 * 32));
                if dt > 0.0 {
                    passes.push(compute(shader(SHADER_PARTS_SIM), "cs_embers",
                        vec![uniform_binding.clone(), depth_binding.clone(), parts_rw.clone()], EMBERS));
                }
                renders.push(clear_plan());
                renders.push(draw("vs_bodypts", "fs_dot", 6, 160 * 120, vec![uniform_binding.clone(), depth_binding.clone()]));
                renders.push(draw("vs_embers", "fs_dot", 6, EMBERS, vec![uniform_binding.clone(), parts_ro.clone()]));
            }
            Look::Voxels | Look::Cloud | Look::Rows => {
                // Natively 3D: their own camera, aimed at the body.
                let key = match look { Look::Voxels => "voxels", Look::Rows => "rows", _ => "cloud" };
                state.orbit += f(params, &format!("{key}Swing"), -2.0, 2.0, 0.25) * dt;
                u[36] = f(params, &format!("{key}Yaw"), -180.0, 180.0, 20.0) + 35.0 * state.orbit.sin();
                u[37] = f(params, &format!("{key}Pitch"), -60.0, 60.0, 10.0);
                u[38] = 2.4 / f(params, &format!("{key}Zoom"), 0.3, 4.0, 1.0);
                u[39] = 55.0;
                let want = self.depth_body_centroid(device).unwrap_or([0.0, 0.0, 2.0]);
                let aim = state.aim.get_or_insert(want);
                let k = 1.0 - (-dt * 2.5).exp();
                for i in 0..3 { aim[i] += (want[i] - aim[i]) * k; }
                u[46] = aim[2];
                u[47] = if u[34] > 0.5 { -aim[0] } else { aim[0] };
                u[48] = aim[1];
                renders.push(clear_plan());
                if look == Look::Voxels {
                    let across = f(params, "voxelsAcross", 24.0, 128.0, 64.0).round();
                    u[24] = across;
                    u[25] = f(params, "voxelsFill", 0.3, 1.2, 0.92);
                    u[26] = f(params, "voxelsPop", 0.0, 3.0, 1.0);
                    u[27] = f(params, "voxelsEdges", 0.0, 3.0, 1.0);
                    u[28] = native_graph_param_bool(params, "voxelsRoom", false) as u32 as f32;
                    let cells = across as u32 * (across as u32 * 3 / 4).max(1);
                    let mut plan = render_plan(
                        "depth-fx-voxels".to_string(), shader(SHADER_MESH), "vs_voxels", "fs_voxels", target(), false,
                        NativeComputeGraphRenderBlend::Replace, 36, cells,
                        vec![uniform_binding.clone(), depth_binding.clone()],
                    );
                    plan.depth_enabled = true;
                    plan.depth_write = true;
                    plan.cache_key = plan.cache_key.replace(":nodepth:", ":depth-write:");
                    renders.push(plan);
                } else if look == Look::Rows {
                    let row = f(params, "rowsSpacing", 2.0, 8.0, 4.0).round();
                    u[24] = row;
                    u[25] = f(params, "rowsSize", 0.3, 3.0, 1.0);
                    u[26] = f(params, "rowsLag", 0.0, (ROWS_HIST - 2) as f32, 8.0).round();
                    u[27] = f(params, "rowsRipple", 0.0, 3.0, 1.0);
                    u[28] = f(params, "rowsDust", 0.0, 3.0, 1.0);
                    u[29] = f(params, "rowsDrift", 0.0, 3.0, 1.0);
                    u[30] = f(params, "rowsGlow", 0.2, 3.0, 1.0);
                    u[31] = f(params, "rowsLight", -180.0, 180.0, -40.0);
                    // The history advances every `rowsEvery` frames (the
                    // depth camera runs at 30 fps).
                    let every = f(params, "rowsEvery", 1.0, 4.0, 2.0).round() as u32;
                    state.rows_wait += 1;
                    let advance = state.rows_wait >= every;
                    if advance {
                        state.rows_wait = 0;
                        state.rows_head = (state.rows_head + 1) % ROWS_HIST;
                    }
                    u[103] = state.rows_head as f32;
                    buffers.push(storage("rows-hist", ECHO_CELLS as u64 * ROWS_HIST as u64 * 4));
                    // Every frame (the newest slot follows the camera until
                    // the history advances), so the graph keeps one shape:
                    // a pass that came and went would rebuild it each frame.
                    passes.push(compute(shader(SHADER_PARTS_SIM), "cs_rows_hist",
                        vec![uniform_binding.clone(), depth_binding.clone(),
                            buffer_binding(3, &id("rows-hist"), NativeComputeBufferBindingKind::StorageReadWrite)], ECHO_CELLS));
                    let hist = buffer_binding(3, &id("rows-hist"), NativeComputeBufferBindingKind::StorageRead);
                    let rows = (480.0 / row) as u32;
                    renders.push(render_plan(
                        "depth-fx-rows".to_string(), shader(SHADER_PARTS_DRAW), "vs_rows", "fs_rows", target(), false,
                        NativeComputeGraphRenderBlend::Add, 6, rows * 320,
                        vec![uniform_binding.clone(), hist.clone()],
                    ));
                    renders.push(render_plan(
                        "depth-fx-rows-dust".to_string(), shader(SHADER_PARTS_DRAW), "vs_rows_dust", "fs_rows", target(), false,
                        NativeComputeGraphRenderBlend::Add, 6, 160 * 120 * (ROWS_HIST - 1),
                        vec![uniform_binding.clone(), hist],
                    ));
                } else {
                    let spacing = f(params, "cloudSpacing", 1.0, 8.0, 2.0).round();
                    u[24] = spacing;
                    u[25] = f(params, "cloudSize", 0.3, 4.0, 1.0);
                    u[26] = f(params, "cloudDisperse", 0.0, 3.0, 1.0);
                    u[27] = f(params, "cloudSweep", 0.0, 3.0, 1.0);
                    u[28] = f(params, "cloudRoom", 0.0, 1.0, 0.35);
                    u[29] = f(params, "cloudGlow", 0.2, 3.0, 1.0);
                    let gx = (640.0 / spacing) as u32;
                    let gy = (480.0 / spacing) as u32 + 1;
                    renders.push(render_plan(
                        "depth-fx-cloud".to_string(), shader(SHADER_MESH), "vs_cloud", "fs_cloud", target(), false,
                        NativeComputeGraphRenderBlend::Add, 6, gx * gy,
                        vec![uniform_binding.clone(), depth_binding.clone()],
                    ));
                }
            }
            Look::Water => {
                u[24] = f(params, "waterRipple", 0.0, 3.0, 1.0);
                u[25] = f(params, "waterSpeed", 0.1, 1.9, 1.0);
                u[26] = f(params, "waterLinger", 0.0, 1.0, 0.7);
                u[27] = f(params, "waterReflect", 0.0, 2.0, 1.0);
                u[28] = f(params, "waterCaustics", 0.0, 3.0, 1.0);
                u[29] = f(params, "waterBody", 0.0, 2.0, 1.0);
                let cells = ECHO_CELLS as u64;
                buffers.push(storage("water-a", cells * 16));
                buffers.push(storage("water-b", cells * 16));
                let w = |b: u32, n: &str| buffer_binding(b, &id(n), NativeComputeBufferBindingKind::StorageReadWrite);
                if dt > 0.0 {
                    for entry in ["cs_water_ab", "cs_water_ba"] {
                        passes.push(compute(shader(SHADER_MORE_SIM), entry,
                            vec![uniform_binding.clone(), depth_binding.clone(), w(3, "water-a"), w(4, "water-b")], ECHO_CELLS));
                    }
                }
                renders.push(render_plan(
                    "depth-fx-water".to_string(), shader(SHADER_MORE_DRAW), "vs_full", "fs_water", target(), true,
                    NativeComputeGraphRenderBlend::Replace, 3, 1,
                    vec![uniform_binding.clone(), depth_binding.clone(),
                        buffer_binding(3, &id("water-a"), NativeComputeBufferBindingKind::StorageRead)],
                ));
            }
            Look::Growth => {
                u[24] = f(params, "growthSpeed", 0.0, 4.0, 1.0);
                u[25] = f(params, "growthSprout", 0.0, 4.0, 1.0);
                u[26] = f(params, "growthLeaves", 0.0, 2.0, 1.0);
                u[27] = f(params, "growthBlossoms", 0.0, 3.3, 1.0);
                u[28] = f(params, "growthWither", 0.0, 4.0, 1.0);
                u[29] = f(params, "growthOutline", 0.0, 2.0, 0.6);
                u[30] = f(params, "growthThickness", 0.3, 3.0, 1.0);
                u[31] = f(params, "growthCurl", 0.0, 3.0, 1.0);
                u[81] = f(params, "growthWarp", 0.0, 3.0, 1.0);
                u[82] = f(params, "growthTrip", 0.0, 1.5, 0.8);
                u[96] = VINES as f32;
                buffers.push(storage("parts", VINES as u64 * 32));
                buffers.push(storage("vine-pts", VINES as u64 * VINE_POINTS * 16));
                let pts_rw = buffer_binding(7, &id("vine-pts"), NativeComputeBufferBindingKind::StorageReadWrite);
                let pts_ro = buffer_binding(7, &id("vine-pts"), NativeComputeBufferBindingKind::StorageRead);
                if dt > 0.0 {
                    passes.push(compute(shader(SHADER_MORE_SIM), "cs_vines",
                        vec![uniform_binding.clone(), depth_binding.clone(), parts_rw.clone(), pts_rw], VINES));
                }
                renders.push(render_plan(
                    "depth-fx-vine-ground".to_string(), shader(SHADER_MORE_DRAW), "vs_full", "fs_vine_ground", target(), true,
                    NativeComputeGraphRenderBlend::Replace, 3, 1,
                    vec![uniform_binding.clone(), depth_binding.clone()],
                ));
                let instances = VINES * VINE_POINTS as u32;
                for (vs, fs, n) in [("vs_stem", "fs_stem", instances), ("vs_tendril", "fs_tendril", instances),
                    ("vs_leaf", "fs_leaf", instances), ("vs_blossom", "fs_blossom", VINES)] {
                    renders.push(render_plan(
                        format!("depth-fx-{vs}"), shader(SHADER_MORE_DRAW), vs, fs, target(), false,
                        NativeComputeGraphRenderBlend::Alpha, 6, n,
                        vec![uniform_binding.clone(), parts_ro.clone(), pts_ro.clone()],
                    ));
                }
            }
            Look::Hex => {
                u[24] = f(params, "hexSize", 6.0, 80.0, 22.0);
                u[25] = f(params, "hexInset", 0.0, 1.0, 0.35);
                u[26] = f(params, "hexBands", 1.0, 12.0, 5.0).round();
                u[27] = f(params, "hexFlash", 0.0, 2.0, 1.0);
                u[28] = f(params, "hexGrid", 0.0, 2.0, 0.6);
                u[29] = f(params, "hexFacets", 0.0, 1.0, 0.8);
                renders.push(render_plan(
                    "depth-fx-hex".to_string(), shader(SHADER_MORE_DRAW), "vs_full", "fs_hex", target(), true,
                    NativeComputeGraphRenderBlend::Replace, 3, 1,
                    vec![uniform_binding.clone(), depth_binding.clone()],
                ));
            }
            Look::Fur => {
                let across = f(params, "furStrands", 60.0, 320.0, 220.0).round();
                u[24] = f(params, "furLength", 0.2, 4.0, 1.0);
                u[25] = f(params, "furRuffle", 0.0, 3.0, 1.0);
                u[26] = f(params, "furBreeze", 0.0, 3.0, 0.6);
                u[27] = across;
                u[28] = f(params, "furThickness", 0.3, 3.0, 1.0);
                u[29] = f(params, "furSheen", 0.0, 2.0, 1.0);
                let strands = across as u32 * (across as u32 * 3 / 4);
                renders.push(render_plan(
                    "depth-fx-fur-base".to_string(), shader(SHADER_MORE_DRAW), "vs_full", "fs_fur_base", target(), true,
                    NativeComputeGraphRenderBlend::Replace, 3, 1,
                    vec![uniform_binding.clone(), depth_binding.clone()],
                ));
                renders.push(render_plan(
                    "depth-fx-fur".to_string(), shader(SHADER_MORE_DRAW), "vs_fur", "fs_fur", target(), false,
                    NativeComputeGraphRenderBlend::Alpha, 6, strands * 4,
                    vec![uniform_binding.clone(), depth_binding.clone()],
                ));
            }
            Look::Swarm | Look::Garden => {
                let (count, entry) = if look == Look::Swarm { (SWARM, "cs_swarm") } else { (FLOWERS, "cs_garden") };
                if look == Look::Swarm {
                    u[24] = f(params, "swarmCling", 0.0, 4.0, 1.0);
                    u[25] = f(params, "swarmTurbulence", 0.0, 3.0, 1.0);
                    u[26] = f(params, "swarmScatter", 0.0, 3.0, 1.0);
                    u[27] = f(params, "swarmSize", 0.3, 3.0, 1.0);
                    u[28] = f(params, "swarmStreak", 0.0, 3.0, 1.0);
                    u[29] = f(params, "swarmCount", 0.1, 1.0, 1.0);
                    u[30] = f(params, "swarmSpill", 0.2, 6.0, 1.8);
                    u[31] = f(params, "swarmTrip", 0.0, 1.5, 0.8);
                } else {
                    u[24] = f(params, "gardenRate", 0.0, 4.0, 1.0);
                    u[25] = f(params, "gardenSize", 0.3, 3.0, 1.0);
                    u[26] = f(params, "gardenLife", 0.5, 8.0, 3.5);
                    u[27] = f(params, "gardenDrift", 0.0, 3.0, 1.0);
                    u[28] = f(params, "gardenVariety", 0.0, 1.0, 1.0);
                    u[29] = f(params, "gardenGlow", 0.0, 2.0, 0.6);
                    u[30] = f(params, "gardenWarp", 0.0, 3.0, 1.0);
                    u[31] = f(params, "gardenTrip", 0.0, 1.5, 0.8);
                }
                u[96] = count as f32;
                buffers.push(storage("parts", count as u64 * 32));
                if dt > 0.0 {
                    passes.push(compute(shader(SHADER_MORE_SIM), entry,
                        vec![uniform_binding.clone(), depth_binding.clone(), parts_rw.clone()], count));
                }
                renders.push(clear_plan());
                if look == Look::Garden {
                    // A faint body under the flowers.
                    renders.push(render_plan(
                        "depth-fx-garden-body".to_string(), shader(SHADER_PARTS_DRAW), "vs_bodypts", "fs_dot", target(), false,
                        NativeComputeGraphRenderBlend::Add, 6, 160 * 120,
                        vec![uniform_binding.clone(), depth_binding.clone()],
                    ));
                }
                let (vs, fs, blend) = if look == Look::Swarm {
                    ("vs_swarm", "fs_streak", NativeComputeGraphRenderBlend::Add)
                } else {
                    ("vs_flower", "fs_flower", NativeComputeGraphRenderBlend::Alpha)
                };
                renders.push(render_plan(
                    format!("depth-fx-{vs}"), shader(SHADER_MORE_DRAW), vs, fs, target(), false,
                    blend, 6, count, vec![uniform_binding.clone(), depth_binding.clone(), parts_ro.clone()],
                ));
            }
            Look::Plexus => {
                let across = f(params, "plexusNodes", 16.0, 72.0, 40.0).round();
                u[24] = across;
                u[25] = f(params, "plexusLink", 0.02, 0.25, 0.09);
                u[26] = f(params, "plexusFling", 0.0, 3.0, 1.0);
                u[28] = f(params, "plexusNodeSize", 0.3, 3.0, 1.0);
                u[29] = f(params, "plexusLines", 0.0, 3.0, 1.0);
                u[96] = STARS as f32;
                let cells = (across as u32) * ((across as u32) * 3 / 4).max(1);
                buffers.push(storage("parts", STARS as u64 * 32));
                if dt > 0.0 {
                    passes.push(compute(shader(SHADER_PARTS_SIM), "cs_plexus",
                        vec![uniform_binding.clone(), depth_binding.clone(), parts_rw.clone()], STARS));
                }
                renders.push(clear_plan());
                renders.push(draw("vs_node_links", "fs_line", 6, cells * 3, vec![uniform_binding.clone(), depth_binding.clone()]));
                renders.push(draw("vs_star_links", "fs_line", 6, STARS * STARS, vec![uniform_binding.clone(), parts_ro.clone()]));
                renders.push(draw("vs_nodes", "fs_dot", 6, cells, vec![uniform_binding.clone(), depth_binding.clone()]));
                renders.push(draw("vs_stars", "fs_dot", 6, STARS, vec![uniform_binding.clone(), parts_ro.clone()]));
            }
        }
        let mut textures = Vec::new();
        if view3d {
            state.orbit += f(params, "camSwing", -2.0, 2.0, 0.2) * dt;
            u[36] = f(params, "camYaw", -180.0, 180.0, 0.0) + 35.0 * state.orbit.sin();
            u[37] = f(params, "camPitch", -60.0, 60.0, 8.0);
            // At zoom 1 and angle 0 the eye sits at the Kinect with its field
            // of view (cropped like the flat picture), so the 3D view starts
            // as the flat look and swings from there.
            let crop = ((4.0 / 3.0) / (width as f32 / height as f32)).min(1.0);
            u[39] = (2.0 * (240.0f32 / 525.0 * crop).atan()).to_degrees();
            u[80] = f(params, "camRelief", 0.0, 1.5, 1.0);
            let want = self.depth_body_centroid(device).unwrap_or([0.0, 0.0, 2.0]);
            let aim = state.aim.get_or_insert(want);
            let k = 1.0 - (-dt * 2.5).exp();
            for i in 0..3 { aim[i] += (want[i] - aim[i]) * k; }
            // The flat picture is in display orientation; so is the aim.
            // Orbit round the body, from where the Kinect stands. In the flat
            // picture the body is off centre, so aim at the centre of the
            // picture at the body's distance until the camera turns.
            u[46] = aim[2];
            u[47] = 0.0;
            u[48] = 0.0;
            u[38] = aim[2] / f(params, "camZoom", 0.3, 4.0, 1.0);
            textures.push(NativeComputeGraphTextureSpec::new_2d(flat_id.clone(), width, height, NativeGraphTextureFormat::Rgba16Float));
            renders.push(render_plan(
                "depth-fx-3d-clear".to_string(), shader(SHADER_MESH), "vs_full", "fs_clear", post_target(), true,
                NativeComputeGraphRenderBlend::Replace, 3, 1,
                vec![uniform_binding.clone(), depth_binding.clone()],
            ));
            let mut relief = render_plan(
                "depth-fx-3d".to_string(), shader(SHADER_MESH), "vs_relief", "fs_relief", post_target(), false,
                NativeComputeGraphRenderBlend::Replace, 6, 160 * 120,
                vec![uniform_binding.clone(), depth_binding.clone(), texture_binding(2, &flat_id), sampler_binding(3)],
            );
            relief.depth_enabled = true;
            relief.depth_write = true;
            relief.cache_key = relief.cache_key.replace(":nodepth:", ":depth-write:");
            renders.push(relief);
        }
        if vol {
            let modes = ["behind", "overhead", "leftHand", "rightHand", "fixed"];
            let mode = params.get("volSource").and_then(Value::as_str).unwrap_or("behind");
            u[88] = f(params, "volAmount", 0.0, 3.0, 1.0);
            u[89] = f(params, "volX", 0.0, 1.0, 0.5);
            u[90] = f(params, "volY", -0.3, 1.0, 0.2);
            u[91] = f(params, "volReach", 0.1, 1.0, 0.7);
            u[92] = f(params, "volBacklight", 0.0, 3.0, 1.0);
            u[93] = modes.iter().position(|m| *m == mode).unwrap_or(0) as f32;
            // The body mask only lines up with the picture in the flat view.
            u[94] = (!view3d && !matches!(look, Look::Crystal | Look::Scan | Look::Voxels | Look::Cloud | Look::Rows)) as u32 as f32;
            u[95] = f(params, "volThreshold", 0.0, 1.0, 0.35);
            u[97] = f(params, "volHaze", 0.0, 1.0, 0.6);
            u[98] = f(params, "volTint", 0.0, 1.0, 0.5);
            // No Kinect or nobody there: fade the lamp so an empty frame
            // isn't one big glow.
            let want = if has_depth && u[58] > 0.5 { 1.0 } else { 0.0 };
            state.lamp += (want - state.lamp) * (1.0 - (-dt * 2.0).exp());
            u[102] = state.lamp;
            let colour = params.get("volColor").and_then(Value::as_array);
            for i in 0..3 {
                let fallback = [255.0, 236.0, 210.0][i];
                let v = colour.and_then(|c| c.get(i)).and_then(Value::as_f64).unwrap_or(fallback) as f32;
                u[99 + i] = (v / 255.0).clamp(0.0, 1.0);
            }
            textures.push(NativeComputeGraphTextureSpec::new_2d(lit_id.clone(), width, height, NativeGraphTextureFormat::Rgba16Float));
            textures.push(NativeComputeGraphTextureSpec::new_2d(lit_depth_id.clone(), width, height, NativeGraphTextureFormat::Depth32Float));
            // Depth-tested passes into the lit texture use its own depth buffer.
            for plan in renders.iter_mut() {
                let into_lit = matches!(&plan.target, NativeComputeGraphRenderTarget::GraphTexture { id } if *id == lit_id);
                if into_lit && plan.depth_enabled {
                    plan.depth_texture_id = Some(lit_depth_id.clone());
                }
            }
            renders.push(render_plan(
                "depth-fx-volumetric".to_string(), shader(SHADER_LIGHT), "vs_full", "fs_volumetric", frame_target(), true,
                NativeComputeGraphRenderBlend::Replace, 3, 1,
                vec![uniform_binding.clone(), depth_binding.clone(), texture_binding(2, &lit_id), sampler_binding(3)],
            ));
        }
        // Mesh p() slots are p0..p7 = u[24..32]; the scan/crystal use the
        // camera block u[36..40] and grid u[44..46].
        let bytes: Vec<u8> = bytemuck::cast_slice(&u).to_vec();
        buffers.insert(0, NativeComputeGraphBufferSpec {
            id: id("uniform"),
            byte_length: 512,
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
                textures,
                buffers,
                pass_plans: passes,
                render_plans: renders,
                readback_buffer_ids: Vec::new(), radiance: None,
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
        for id in ALL_SHADERS { validate(id); }
    }

    #[test]
    fn strata_entry_points_exist() {
        assert_eq!(look(&serde_json::json!({ "look": "rows" })), Look::Rows);
        let has = |id: &'static str, name: &str| {
            let module = naga::front::wgsl::parse_str(&shader(id).source).unwrap();
            module.entry_points.iter().any(|e| e.name == name)
        };
        assert!(has(SHADER_PARTS_SIM, "cs_rows_hist"));
        for name in ["vs_rows", "vs_rows_dust", "fs_rows"] { assert!(has(SHADER_PARTS_DRAW, name), "{name}"); }
    }

    #[test]
    fn looks_and_palettes_fall_back_to_the_first_preset() {
        assert_eq!(look(&serde_json::json!({ "look": "scan" })), Look::Scan);
        assert_eq!(look(&serde_json::json!({})), Look::Smoke);
        let p = palette(Look::Crystal, &serde_json::json!({ "crystalPalette": "nope" }));
        assert_eq!(p, palette(Look::Crystal, &serde_json::json!({ "crystalPalette": "ice" })));
    }
}
