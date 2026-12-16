//! Mercurial: a looping passage through black mercury dunes where merging
//! lava-lamp forms displace luminous anemones and a ribbon creature (plus
//! selectable Choir, Crown, Vessel, Pilgrim and Bloom species) carves a
//! lingering wake through the nested ecology flow field.
//!
//! Built directly on Phases 6–8:
//! - `world::WorldStreamer`: integer-seeded anemone clusters with stable SimIds
//!   and frustum/LOD culling independent of floating origin;
//! - `ecology::EcologyField`: near/mid/far velocity + stored impulse cascades
//!   with slow exponential recovery and bounded simulation steps;
//! - `flight_camera`: arc-length closed spline with terrain clearance, banking,
//!   roll, free flight, bookmark recall, and travel speed decoupled from life.

use serde_json::Value;
use super::camera::{Camera, IDENTITY, Mat4, Vec3, cross, normalize, sub};
use super::ecology::EcologyField;
use super::finish::{Finish, MicroPattern};
use super::flight_camera::{ArcLengthSpline, CameraBookmark, FlightConfig, FlightMode, evaluate_flight};
use super::gbuffer::{GpuMesh, Material, Vertex};
use super::world::{PooledInstance, TileCoord, WorldStreamer, hash_unit, mix64, sim_id};

const DUNE_GRID: usize = 44;
const DUNE_SPAN: f32 = 42.0;
const LAVA_COUNT: usize = 7;
const LAVA_RINGS: usize = 10;
const LAVA_SEGS: usize = 14;
const MAX_ANEMONES: usize = 96;
const STALKS_PER_ANEMONE: usize = 5;
const STALK_SEGS: usize = 4;
const CREATURE_MAX_VERTS: usize = 1024;
const CREATURE_MAX_INDICES: usize = 3600;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum Species {
    #[default]
    Ribbonfish,
    Choir,
    Crown,
    Vessel,
    Pilgrim,
    Bloom,
}

impl Species {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().as_str() {
            "choir" => Self::Choir,
            "crown" => Self::Crown,
            "vessel" => Self::Vessel,
            "pilgrim" => Self::Pilgrim,
            "bloom" => Self::Bloom,
            _ => Self::Ribbonfish,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    pub(crate) seed: u64,
    pub(crate) species: Species,
    pub(crate) travel_speed: f32,
    pub(crate) life_speed: f32,
    pub(crate) loop_period: f32,
    pub(crate) dune_height: f32,
    pub(crate) wake_strength: f32,
    pub(crate) recovery_seconds: f32,
    pub(crate) anemone_glow: f32,
    pub(crate) lava_glow: f32,
    pub(crate) flight_mode: FlightMode,
    pub(crate) clearance: f32,
    pub(crate) bank_strength: f32,
    pub(crate) roll: f32,
    pub(crate) recall_slot: usize,
    pub(crate) free_pos: Vec3,
    pub(crate) free_yaw: f32,
    pub(crate) free_pitch: f32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            seed: 407,
            species: Species::Ribbonfish,
            travel_speed: 2.2,
            life_speed: 1.0,
            loop_period: 24.0,
            dune_height: 1.0,
            wake_strength: 1.0,
            recovery_seconds: 3.2,
            anemone_glow: 1.0,
            lava_glow: 1.0,
            flight_mode: FlightMode::Spline,
            clearance: 1.35,
            bank_strength: 0.45,
            roll: 0.0,
            recall_slot: 0,
            free_pos: [0.0, 2.4, 5.0],
            free_yaw: 0.0,
            free_pitch: -0.14,
        }
    }
}

impl Settings {
    pub(crate) fn parse(v: &Value) -> Self {
        let f = |k: &str, lo: f32, hi: f32, d: f32| {
            v.get(k)
                .and_then(Value::as_f64)
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .map_or(d, |x| x.clamp(lo, hi))
        };
        let d = Self::default();
        let mode = match v.get("flightMode").and_then(Value::as_str) {
            Some("free") => FlightMode::Free,
            Some("recall") => FlightMode::Recall,
            _ => FlightMode::Spline,
        };
        Self {
            seed: v.get("seed").and_then(Value::as_u64).unwrap_or(d.seed),
            species: v.get("species").and_then(Value::as_str).map_or(d.species, Species::parse),
            travel_speed: f("travelSpeed", 0.0, 12.0, d.travel_speed),
            life_speed: f("lifeSpeed", 0.0, 4.0, d.life_speed),
            loop_period: f("loopPeriod", 0.0, 120.0, d.loop_period),
            dune_height: f("duneHeight", 0.2, 2.5, d.dune_height),
            wake_strength: f("wakeStrength", 0.0, 3.0, d.wake_strength),
            recovery_seconds: f("recoverySeconds", 0.5, 12.0, d.recovery_seconds),
            anemone_glow: f("anemoneGlow", 0.0, 3.0, d.anemone_glow),
            lava_glow: f("lavaGlow", 0.0, 3.0, d.lava_glow),
            flight_mode: mode,
            clearance: f("clearance", 0.4, 6.0, d.clearance),
            bank_strength: f("bankStrength", 0.0, 1.2, d.bank_strength),
            roll: f("cameraRoll", -360.0, 360.0, 0.0).to_radians(),
            recall_slot: v.get("recallSlot").and_then(Value::as_u64).unwrap_or(0).min(3) as usize,
            free_pos: [
                f("freeX", -40.0, 40.0, d.free_pos[0]),
                f("freeY", 0.5, 20.0, d.free_pos[1]),
                f("freeZ", -40.0, 40.0, d.free_pos[2]),
            ],
            free_yaw: f("freeYaw", -360.0, 360.0, 0.0).to_radians(),
            free_pitch: f("freePitch", -75.0, 75.0, -8.0).to_radians(),
        }
    }
}

/// Asymmetric black-mercury dune heightfield (world metres). Tall left ridge
/// and stepped right flanks carve an off-center winding valley passage.
pub(crate) fn dune_height(x: f32, z: f32, amplitude: f32) -> f32 {
    let ridge = (x * 0.17 + z * 0.11).sin() * 0.95 + (z * 0.21 - x * 0.09).cos() * 0.65;
    let wind_crest = ((x * 0.34 - z * 0.26).sin() * 0.5 + 0.5).powf(1.8) * 0.55;
    let micro_swell = (x * 0.62 + z * 0.53).sin() * 0.14;
    // Asymmetric valley floor: higher dune bank along the left flank for silhouette framing.
    let valley_x = x - (z * 0.11).sin() * 3.8;
    let flank = if valley_x < -2.0 {
        ((-valley_x - 2.0) * 0.18).min(2.6)
    } else if valley_x > 4.5 {
        ((valley_x - 4.5) * 0.11).min(1.6)
    } else {
        0.0
    };
    (ridge + wind_crest + micro_swell + flank - 0.35) * amplitude
}

fn dune_normal(x: f32, z: f32, amplitude: f32) -> Vec3 {
    let e = 0.22;
    let hx = dune_height(x + e, z, amplitude) - dune_height(x - e, z, amplitude);
    let hz = dune_height(x, z + e, amplitude) - dune_height(x, z - e, amplitude);
    normalize([-hx, 2.0 * e, -hz])
}

/// Closed asymmetric spline sweeping through the black mercury dune valley.
pub(crate) fn passage_spline() -> ArcLengthSpline {
    ArcLengthSpline::closed(vec![
        [1.2, 2.2, 8.0],
        [4.8, 2.5, 1.0],
        [3.4, 2.1, -9.0],
        [-3.2, 2.7, -15.5],
        [-9.2, 2.3, -9.0],
        [-6.4, 2.0, 2.5],
    ])
}

fn default_bookmarks() -> Vec<CameraBookmark> {
    vec![
        CameraBookmark { position: [2.6, 2.2, 7.2], target: [-1.4, 1.3, -2.5], roll: -0.04, focal_length_mm: 32.0 },
        CameraBookmark { position: [-6.8, 3.1, -3.5], target: [2.2, 1.4, -7.0], roll: 0.06, focal_length_mm: 40.0 },
        CameraBookmark { position: [5.2, 1.8, -6.5], target: [-2.8, 1.6, -12.0], roll: -0.08, focal_length_mm: 28.0 },
        CameraBookmark { position: [-1.8, 5.4, 3.5], target: [1.5, 0.8, -9.5], roll: 0.0, focal_length_mm: 24.0 },
    ]
}

fn pack_rgba(r: f32, g: f32, b: f32, a: f32) -> u32 {
    let b8 = |x: f32| (x.clamp(0.0, 1.0) * 255.0).round() as u32;
    b8(r) | (b8(g) << 8) | (b8(b) << 16) | (b8(a) << 24)
}

/// A merging molten lava-lamp droplet's instantaneous world center, radius, and
/// radial expansion rate (drives ecology displacement impulses).
#[derive(Clone, Copy, Debug)]
struct LavaForm {
    pos: Vec3,
    radius: f32,
    vel: Vec3,
}

fn evaluate_lava_forms(life_time: f32, loop_period: f32, dune_amp: f32) -> [LavaForm; LAVA_COUNT] {
    let base_phase = if loop_period > 0.0 {
        (life_time / loop_period).rem_euclid(1.0) * std::f32::consts::TAU
    } else {
        life_time * (std::f32::consts::TAU / 24.0)
    };
    // Asymmetric flanking pairs that rise, drift together, merge, and part.
    const ANCHORS: [(f32, f32, f32, f32, f32); LAVA_COUNT] = [
        (-3.6, -1.8, 0.92, 1.0, 0.0),
        (-2.5, -2.4, 0.78, 2.0, 1.1),
        (3.8, -5.2, 1.05, 1.0, 2.3),
        (2.9, -6.1, 0.74, 2.0, 3.4),
        (-5.8, -10.5, 0.96, 1.0, 4.1),
        (-4.7, -9.8, 0.72, 3.0, 5.0),
        (1.6, 2.4, 0.82, 2.0, 0.7),
    ];
    std::array::from_fn(|i| {
        let (ax, az, rad, harm, ph) = ANCHORS[i];
        let a = base_phase * harm + ph;
        let x = ax + a.cos() * 0.95;
        let z = az + (a * 0.5 + ph).sin() * 0.85;
        let ground = dune_height(x, z, dune_amp);
        let rise = 0.65 + (a.sin() * 0.5 + 0.5) * 2.15;
        let y = ground + rise;
        let vx = -a.sin() * 0.95 * harm * 0.26;
        let vy = a.cos() * 1.07 * harm * 0.26;
        let vz = (a * 0.5 + ph).cos() * 0.42 * harm * 0.26;
        LavaForm { pos: [x, y, z], radius: rad * (0.88 + 0.18 * (a * 2.0).sin()), vel: [vx, vy, vz] }
    })
}

/// GPU runtime for the Mercurial world slice: black mercury dunes, merging
/// lava-lamp forms, streamed luminous anemones, and the active creature.
pub(crate) struct MercurialRuntime {
    spline: ArcLengthSpline,
    streamer: WorldStreamer,
    ecology: EcologyField,
    dunes: GpuMesh,
    lava: GpuMesh,
    anemones: GpuMesh,
    creature: GpuMesh,
    dune_verts: Vec<Vertex>,
    lava_verts: Vec<Vertex>,
    anemone_verts: Vec<Vertex>,
    anemone_indices: Vec<u32>,
    creature_verts: Vec<Vertex>,
    creature_indices: Vec<u32>,
    travel_time: f32,
    life_time: f32,
    last_time: Option<f32>,
    last_creature_pos: Option<Vec3>,
    active_anemone_indices: u32,
    active_creature_indices: u32,
    pub(crate) last_camera: Camera,
}

impl MercurialRuntime {
    pub(crate) fn new(device: &wgpu::Device, seed: u64) -> Self {
        let dune_v_count = DUNE_GRID * DUNE_GRID;
        let mut dune_idx = Vec::with_capacity((DUNE_GRID - 1) * (DUNE_GRID - 1) * 6);
        for z in 0..DUNE_GRID - 1 {
            for x in 0..DUNE_GRID - 1 {
                let a = (z * DUNE_GRID + x) as u32;
                let b = a + 1;
                let c = a + DUNE_GRID as u32;
                let d = c + 1;
                dune_idx.extend_from_slice(&[a, c, b, b, c, d]);
            }
        }
        let dune_verts = vec![Vertex::new([0.0; 3], [0.0, 1.0, 0.0]); dune_v_count];

        // Lava forms: LAVA_COUNT uv-spheres with smooth-min proximity deformation.
        let per_lava_v = (LAVA_RINGS + 1) * (LAVA_SEGS + 1);
        let mut lava_idx = Vec::with_capacity(LAVA_COUNT * LAVA_RINGS * LAVA_SEGS * 6);
        for k in 0..LAVA_COUNT {
            let base = (k * per_lava_v) as u32;
            for r in 0..LAVA_RINGS {
                for s in 0..LAVA_SEGS {
                    let a = base + (r * (LAVA_SEGS + 1) + s) as u32;
                    let b = a + 1;
                    let c = a + (LAVA_SEGS + 1) as u32;
                    let d = c + 1;
                    lava_idx.extend_from_slice(&[a, c, b, b, c, d]);
                }
            }
        }
        let lava_verts = vec![Vertex::new([0.0; 3], [0.0, 1.0, 0.0]); LAVA_COUNT * per_lava_v];

        // Luminous anemones: pre-allocated ribbon stalks (2 verts per ring).
        let max_stalks = MAX_ANEMONES * STALKS_PER_ANEMONE;
        let verts_per_stalk = (STALK_SEGS + 1) * 2;
        let anemone_verts = vec![Vertex::new([0.0; 3], [0.0, 1.0, 0.0]); max_stalks * verts_per_stalk];
        let mut anemone_indices = Vec::with_capacity(max_stalks * STALK_SEGS * 6);
        for st in 0..max_stalks {
            let base = (st * verts_per_stalk) as u32;
            for seg in 0..STALK_SEGS {
                let a = base + (seg * 2) as u32;
                let b = a + 1;
                let c = a + 2;
                let d = a + 3;
                anemone_indices.extend_from_slice(&[a, b, c, b, d, c]);
            }
        }

        let creature_verts = vec![Vertex::new([0.0; 3], [0.0, 1.0, 0.0]); CREATURE_MAX_VERTS];
        let creature_indices = vec![0u32; CREATURE_MAX_INDICES];

        let dunes = GpuMesh::new_writable(device, &dune_verts, &dune_idx);
        let lava = GpuMesh::new_writable(device, &lava_verts, &lava_idx);
        let anemones = GpuMesh::new_writable(device, &anemone_verts, &anemone_indices);
        let mut creature = GpuMesh::new_writable(device, &creature_verts, &creature_indices);
        creature.indices = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Mercurial Creature Indices"),
            size: (CREATURE_MAX_INDICES * 4) as u64,
            usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        Self {
            spline: passage_spline(),
            streamer: WorldStreamer::new(seed, 14.0, 2),
            ecology: EcologyField::default(),
            dunes,
            lava,
            anemones,
            creature,
            dune_verts,
            lava_verts,
            anemone_verts,
            anemone_indices,
            creature_verts,
            creature_indices,
            travel_time: 0.0,
            life_time: 0.0,
            last_time: None,
            last_creature_pos: None,
            active_anemone_indices: 0,
            active_creature_indices: 0,
            last_camera: Camera::default(),
        }
    }

    /// Advance decoupled travel & life clocks, evaluate flight camera, step
    /// ecology impulses, stream anemone tiles, and upload meshes to the GPU.
    pub(crate) fn update(
        &mut self,
        queue: &wgpu::Queue,
        settings: &Settings,
        base_camera: Camera,
        time: f32,
        aspect: f32,
        export_loop_period: f32,
    ) -> Camera {
        let effective_loop_period = if export_loop_period > 0.0 {
            export_loop_period
        } else {
            settings.loop_period
        };
        let raw_dt = match self.last_time {
            Some(prev) if time >= prev && time - prev < 0.5 => time - prev,
            _ => {
                // Seek or first frame: align clocks cleanly to `time`.
                self.travel_time = time;
                self.life_time = time * settings.life_speed;
                self.ecology.clear();
                self.last_creature_pos = None;
                1.0 / 60.0
            }
        };
        self.last_time = Some(time);
        let life_dt = raw_dt * settings.life_speed;
        if export_loop_period > 0.0 {
            self.travel_time = time;
            self.life_time = time * settings.life_speed;
        } else {
            self.travel_time += raw_dt;
            self.life_time += life_dt;
        }
        self.ecology.recovery_seconds = settings.recovery_seconds;

        // 1. Evaluate Phase 8 flight camera (strictly driven by travel_time).
        let flight = FlightConfig {
            mode: settings.flight_mode,
            travel_speed: settings.travel_speed,
            loop_period: effective_loop_period,
            clearance: settings.clearance,
            look_ahead: 5.5,
            aim_offset: [0.95, -0.22, 0.0],
            bank_strength: settings.bank_strength,
            max_bank: 0.3,
            roll: settings.roll,
            free_pos: settings.free_pos,
            free_yaw: settings.free_yaw,
            free_pitch: settings.free_pitch,
            recall_slot: settings.recall_slot,
            bookmarks: default_bookmarks(),
        };
        let amp = settings.dune_height;
        let cam = evaluate_flight(base_camera, &self.spline, &flight, self.travel_time, |x, z| dune_height(x, z, amp));
        self.last_camera = cam;

        // 2. Step Phase 7 ecology field and inject merging lava-lamp + creature wakes.
        self.ecology.step(life_dt, [cam.position[0], cam.position[2]]);
        let forms = evaluate_lava_forms(self.life_time, settings.loop_period, amp);
        if settings.wake_strength > 0.0 {
            for f in &forms {
                self.ecology.inject_impulse(
                    f.pos,
                    [f.vel[0] * 1.4 * settings.wake_strength, f.vel[1] * settings.wake_strength, f.vel[2] * 1.4 * settings.wake_strength],
                    f.radius * 2.6,
                    0.55 * settings.wake_strength,
                );
            }
        }

        // 3. Build creature geometry & inject Ribbonfish/species wake into ecology.
        let (creature_pos, creature_vel) = self.build_creature(settings);
        if settings.wake_strength > 0.0 {
            let wake_v = [
                creature_vel[0] * 1.45 * settings.wake_strength,
                creature_vel[1] * 0.8 * settings.wake_strength,
                creature_vel[2] * 1.45 * settings.wake_strength,
            ];
            self.ecology.inject_impulse(creature_pos, wake_v, 3.0, 1.35 * settings.wake_strength);
        }
        self.last_creature_pos = Some(creature_pos);

        // 4. Rebuild black mercury dunes centered around camera world XZ (snapped to grid step).
        self.build_dunes(cam.position[0], cam.position[2], amp);
        self.build_lava(&forms);

        // 5. Stream anemone tiles (Phase 6) and deform every stalk by ecology field.
        let seed_world = settings.seed;
        let tile_size = self.streamer.tile_size;
        let world_cam = [f64::from(cam.position[0]), f64::from(cam.position[1]), f64::from(cam.position[2])];
        let rel_cam = self.streamer.origin.relative_world(world_cam, tile_size);
        let mut cull_cam = cam;
        let off = [rel_cam[0] - cam.position[0], 0.0, rel_cam[2] - cam.position[2]];
        cull_cam.position = [cam.position[0] + off[0], cam.position[1], cam.position[2] + off[2]];
        cull_cam.target = [cam.target[0] + off[0], cam.target[1], cam.target[2] + off[2]];
        let instances = self.streamer.update(world_cam, &cull_cam, aspect, (-2.0, 6.0), |coord: TileCoord, seed: u64, out: &mut Vec<PooledInstance>| {
            for slot in 0..8u32 {
                let h = mix64(seed ^ (u64::from(slot).wrapping_mul(0x9e37_79b9)));
                let lx = hash_unit(h) * tile_size;
                let lz = hash_unit(mix64(h)) * tile_size;
                let wx = coord.x as f32 * tile_size + lx;
                let wz = coord.z as f32 * tile_size + lz;
                // Keep immediate center floor clearer so dunes & flanking colonies frame asymmetrically.
                let id = sim_id(seed_world, coord, slot);
                let scale = 0.65 + hash_unit(mix64(h ^ 3)) * 0.75;
                let hue = hash_unit(mix64(h ^ 11));
                let height = dune_height(wx, wz, amp);
                out.push(PooledInstance {
                    pos_scale: [lx, height, lz, scale],
                    params: [hue, hash_unit(mix64(h ^ 19)) * std::f32::consts::TAU, 0.0, 0.0],
                    meta: [id.0 as u32, (id.0 >> 32) as u32, 0, slot % 2],
                });
            }
        });
        // Convert pooled camera-relative coords back to world frame (matches dunes/camera).
        let origin_x = self.streamer.origin.tile.x as f32 * tile_size;
        let origin_z = self.streamer.origin.tile.z as f32 * tile_size;
        self.build_anemones(&instances, origin_x, origin_z, amp, effective_loop_period);

        // Upload updated vertex/index buffers.
        queue.write_buffer(&self.dunes.vertices, 0, bytemuck::cast_slice(&self.dune_verts));
        queue.write_buffer(&self.lava.vertices, 0, bytemuck::cast_slice(&self.lava_verts));
        if self.active_anemone_indices > 0 {
            let vcount = (self.active_anemone_indices as usize / (STALK_SEGS * 6)) * ((STALK_SEGS + 1) * 2);
            queue.write_buffer(&self.anemones.vertices, 0, bytemuck::cast_slice(&self.anemone_verts[..vcount]));
        }
        self.anemones.index_count = self.active_anemone_indices;
        if self.active_creature_indices > 0 {
            queue.write_buffer(&self.creature.vertices, 0, bytemuck::cast_slice(&self.creature_verts));
            queue.write_buffer(&self.creature.indices, 0, bytemuck::cast_slice(&self.creature_indices[..self.active_creature_indices as usize]));
        }
        if self.creature.index_count != self.active_creature_indices {
            self.creature.bump_topology();
        }
        self.creature.index_count = self.active_creature_indices;
        cam
    }

    fn build_dunes(&mut self, cam_x: f32, cam_z: f32, amp: f32) {
        let step = DUNE_SPAN / (DUNE_GRID - 1) as f32;
        let ox = (cam_x / step).floor() * step - DUNE_SPAN * 0.5;
        let oz = (cam_z / step).floor() * step - DUNE_SPAN * 0.5;
        for iz in 0..DUNE_GRID {
            let z = oz + iz as f32 * step;
            for ix in 0..DUNE_GRID {
                let x = ox + ix as f32 * step;
                let y = dune_height(x, z, amp);
                let n = dune_normal(x, z, amp);
                self.dune_verts[iz * DUNE_GRID + ix] = Vertex::new([x, y, z], n);
            }
        }
    }

    fn build_lava(&mut self, forms: &[LavaForm; LAVA_COUNT]) {
        let per_v = (LAVA_RINGS + 1) * (LAVA_SEGS + 1);
        for (k, form) in forms.iter().enumerate() {
            let base = k * per_v;
            for r in 0..=LAVA_RINGS {
                let phi = std::f32::consts::PI * (r as f32 / LAVA_RINGS as f32);
                let sp = phi.sin();
                let cp = phi.cos();
                for s in 0..=LAVA_SEGS {
                    let theta = std::f32::consts::TAU * (s as f32 / LAVA_SEGS as f32);
                    let dir = [sp * theta.cos(), cp, sp * theta.sin()];
                    // Organic lava-lamp stretch along Y + smooth-min attraction bulge toward neighboring forms!
                    let mut rad = form.radius * (1.0 + 0.16 * (phi * 2.0).cos() * (self.life_time * 0.7 + k as f32).sin());
                    let mut p = [
                        form.pos[0] + dir[0] * rad,
                        form.pos[1] + dir[1] * rad * 1.24,
                        form.pos[2] + dir[2] * rad,
                    ];
                    for (j, other) in forms.iter().enumerate() {
                        if j == k { continue; }
                        let to_other = sub(other.pos, p);
                        let dist = (to_other[0].powi(2) + to_other[1].powi(2) + to_other[2].powi(2)).sqrt();
                        let reach = (form.radius + other.radius) * 1.55;
                        if dist < reach && dist > 1e-4 {
                            let pull = ((reach - dist) / reach).powi(2) * 0.58;
                            let inv = pull / dist;
                            p[0] += to_other[0] * inv;
                            p[1] += to_other[1] * inv;
                            p[2] += to_other[2] * inv;
                            rad += pull * 0.3;
                        }
                    }
                    let _ = rad;
                    let n = normalize([dir[0], dir[1] / 1.24, dir[2]]);
                    self.lava_verts[base + r * (LAVA_SEGS + 1) + s] = Vertex::new(p, n);
                }
            }
        }
    }

    fn build_anemones(&mut self, instances: &[PooledInstance], origin_x: f32, origin_z: f32, amp: f32, loop_period: f32) {
        let verts_per_stalk = (STALK_SEGS + 1) * 2;
        let mut stalk_idx = 0usize;
        for inst in instances.iter().take(MAX_ANEMONES) {
            let rx = origin_x + inst.pos_scale[0];
            let rz = origin_z + inst.pos_scale[2];
            let ry = dune_height(rx, rz, amp);
            let scale = inst.pos_scale[3];
            let hue = inst.params[0];
            let spin = inst.params[1];
            let (flow, energy) = self.ecology.sample([rx, ry + 0.5, rz], loop_period);
            let normal = dune_normal(rx, rz, amp);

            // Bioluminescent palette: cool cyan-teal to warm coral-amber, boosted when displaced.
            let excited = (energy * 0.65).clamp(0.0, 1.0);
            let tip_r = (0.15 + 0.85 * hue + 0.35 * excited).min(1.0);
            let tip_g = (0.72 - 0.32 * hue + 0.25 * excited).min(1.0);
            let tip_b = (0.95 - 0.55 * hue + 0.15 * excited).min(1.0);

            for st in 0..STALKS_PER_ANEMONE {
                let angle = spin + (st as f32 / STALKS_PER_ANEMONE as f32) * std::f32::consts::TAU;
                let lean = 0.28 + 0.18 * (st as f32 % 2.0);
                let dir_x = angle.cos() * lean;
                let dir_z = angle.sin() * lean;
                let stalk_h = (0.85 + 0.45 * ((st as f32 * 1.7).sin() * 0.5 + 0.5)) * scale;
                let side = [-angle.sin(), 0.0, angle.cos()];
                let base_v = stalk_idx * verts_per_stalk;
                for seg in 0..=STALK_SEGS {
                    let t = seg as f32 / STALK_SEGS as f32;
                    let bend = t * t;
                    let sway = (self.life_time * 1.8 + spin + st as f32 * 0.7).sin() * 0.08 * bend;
                    let px = rx + (normal[0] * 0.3 + dir_x) * t * stalk_h + (flow[0] * 0.55 + sway) * bend;
                    let py = ry + (0.92 * stalk_h * t) + flow[1] * 0.25 * bend;
                    let pz = rz + (normal[2] * 0.3 + dir_z) * t * stalk_h + (flow[2] * 0.55) * bend;
                    let half_w = (0.055 * (1.0 - t * 0.78) + 0.012) * scale;
                    let c = pack_rgba(
                        0.06 + tip_r * t * t,
                        0.08 + tip_g * t * t,
                        0.12 + tip_b * t * t,
                        1.0,
                    );
                    let v0 = Vertex { position: [px - side[0] * half_w, py, pz - side[2] * half_w], uv: 0, normal: [0.0, 1.0, 0.0], color: c };
                    let v1 = Vertex { position: [px + side[0] * half_w, py, pz + side[2] * half_w], uv: 0, normal: [0.0, 1.0, 0.0], color: c };
                    self.anemone_verts[base_v + seg * 2] = v0;
                    self.anemone_verts[base_v + seg * 2 + 1] = v1;
                }
                stalk_idx += 1;
            }
        }
        self.active_anemone_indices = (stalk_idx * STALK_SEGS * 6) as u32;
    }

    fn build_creature(&mut self, settings: &Settings) -> (Vec3, Vec3) {
        let phase = if settings.loop_period > 0.0 {
            (self.life_time / settings.loop_period).rem_euclid(1.0) * std::f32::consts::TAU
        } else {
            self.life_time * (std::f32::consts::TAU / 24.0)
        };
        let amp = settings.dune_height;
        let mut vi = 0usize;
        let mut ii = 0usize;

        // Helper to evaluate off-center sweeping Ribbonfish path through the valley.
        let ribbon_point = |a: f32| -> Vec3 {
            let x = 2.6 * a.cos() + 1.4 * (2.0 * a).sin() - 0.8;
            let z = -5.5 + 8.5 * a.sin();
            let ground = dune_height(x, z, amp);
            let y = ground + 1.15 + 0.45 * (a * 3.0).sin();
            [x, y, z]
        };

        let (head_pos, head_vel) = match settings.species {
            Species::Ribbonfish => {
                let segs = 20usize;
                let lanes = 3usize;
                let head = ribbon_point(phase);
                let ahead = ribbon_point(phase + 0.04);
                let vel = sub(ahead, head);
                let vel_scaled = [vel[0] * 6.0, vel[1] * 6.0, vel[2] * 6.0];

                for s in 0..=segs {
                    let frac = s as f32 / segs as f32;
                    let a = phase - frac * 0.85;
                    let p = ribbon_point(a);
                    let pn = ribbon_point(a + 0.03);
                    let fwd = normalize(sub(pn, p));
                    let right = normalize(cross(fwd, [0.0, 1.0, 0.0]));
                    let up = normalize(cross(right, fwd));
                    let undulate = (self.life_time * 5.2 - frac * 9.0).sin() * (0.12 + 0.35 * frac);
                    let width = (1.0 - frac).powf(0.65) * 0.42 * (0.35 + 0.65 * (frac * std::f32::consts::PI).sin());
                    let fin_h = 0.22 * (1.0 - frac * 0.6);
                    for l in 0..lanes {
                        let u = l as f32 / (lanes - 1) as f32 - 0.5; // -0.5, 0, +0.5
                        let crest = if l == 1 { fin_h } else { 0.0 };
                        let pos = [
                            p[0] + right[0] * (u * 2.0 * width + undulate) + up[0] * crest,
                            p[1] + right[1] * (u * 2.0 * width + undulate) + up[1] * crest,
                            p[2] + right[2] * (u * 2.0 * width + undulate) + up[2] * crest,
                        ];
                        let glow = 1.0 - frac * 0.55;
                        let col = pack_rgba(0.95 * glow, 0.72 * glow + 0.2, 0.48 + 0.5 * frac, 1.0);
                        self.creature_verts[vi] = Vertex { position: pos, uv: 0, normal: up, color: col };
                        vi += 1;
                    }
                    if s < segs {
                        let row0 = (s * lanes) as u32;
                        let row1 = ((s + 1) * lanes) as u32;
                        for l in 0..(lanes - 1) as u32 {
                            self.creature_indices[ii..ii + 6].copy_from_slice(&[
                                row0 + l, row1 + l, row0 + l + 1,
                                row0 + l + 1, row1 + l, row1 + l + 1,
                            ]);
                            ii += 6;
                        }
                    }
                }
                (head, vel_scaled)
            }
            species => {
                // Distinct geometric ensembles for Choir, Crown, Vessel, Pilgrim, Bloom.
                let count = match species {
                    Species::Choir => 5,
                    Species::Crown => 8,
                    Species::Vessel => 4,
                    Species::Pilgrim => 1,
                    Species::Bloom => 6,
                    Species::Ribbonfish => 1,
                };
                let anchor = ribbon_point(phase * 0.5);
                let ahead = ribbon_point(phase * 0.5 + 0.04);
                let vel = sub(ahead, anchor);
                for k in 0..count {
                    let kf = k as f32;
                    let ang = phase + kf * std::f32::consts::TAU / count as f32;
                    let (cx, cy, cz, h, w) = match species {
                        Species::Choir => (anchor[0] + (kf - 2.0) * 1.1, anchor[1] + 0.8 + (phase * 2.0 + kf).sin() * 0.45, anchor[2] - 1.5, 2.2, 0.14),
                        Species::Crown => (anchor[0] + ang.cos() * 2.2, anchor[1] + 1.8, anchor[2] + ang.sin() * 2.2, 0.65, 0.24),
                        Species::Vessel => (anchor[0] + (kf - 1.5) * 0.85, anchor[1] + 0.35, anchor[2] + (kf - 1.5) * 0.55, 0.85, 0.48),
                        Species::Pilgrim => (-4.2 + phase.sin() * 1.6, dune_height(-4.2, -6.0 + phase.cos() * 4.0, amp) + 0.2, -6.0 + phase.cos() * 4.0, 3.4, 0.34),
                        Species::Bloom | Species::Ribbonfish => (anchor[0] + ang.cos() * (0.9 + 0.35 * (phase * 2.0).sin()), anchor[1] + 0.9, anchor[2] + ang.sin() * (0.9 + 0.35 * (phase * 2.0).sin()), 1.4, 0.26),
                    };
                    let segs = 8usize;
                    let base = vi as u32;
                    for s in 0..=segs {
                        let t = s as f32 / segs as f32;
                        let sw = (phase * 3.0 + kf + t * 3.0).sin() * 0.22 * t;
                        let hw = w * (1.0 - t * 0.72);
                        let c = pack_rgba(0.85, 0.55 + 0.4 * t, 0.95 - 0.35 * t, 1.0);
                        self.creature_verts[vi] = Vertex { position: [cx - hw + sw, cy + h * t, cz], uv: 0, normal: [0.0, 0.4, 0.9], color: c };
                        self.creature_verts[vi + 1] = Vertex { position: [cx + hw + sw, cy + h * t, cz], uv: 0, normal: [0.0, 0.4, 0.9], color: c };
                        vi += 2;
                        if s < segs {
                            let r0 = base + (s * 2) as u32;
                            self.creature_indices[ii..ii + 6].copy_from_slice(&[r0, r0 + 1, r0 + 2, r0 + 1, r0 + 3, r0 + 2]);
                            ii += 6;
                        }
                    }
                }
                (anchor, [vel[0] * 4.0, vel[1] * 4.0, vel[2] * 4.0])
            }
        };
        self.active_creature_indices = ii as u32;
        (head_pos, head_vel)
    }

    /// Borrow all rendered Mercurial meshes with their materials for the Forge G-buffer.
    pub(crate) fn draws(&self, settings: &Settings) -> Vec<(&GpuMesh, Mat4, Material, bool)> {
        let dunes_mat = Material {
            albedo: [0.045, 0.052, 0.068],
            roughness: 0.08,
            metallic: 0.95,
            emissive: [0.0; 3],
            clearcoat: 0.55,
            fade: 0.0,
            finish: Finish {
                coat_metal: 1.0,
                iridescence: 0.14,
                film_thickness_nm: 290.0,
                film_ior: 1.75,
                micro: MicroPattern::Liquid,
                micro_scale: 8.0,
                micro_strength: 0.28,
                ..Finish::NONE
            },
        };
        let lg = settings.lava_glow;
        let lava_mat = Material {
            albedo: [0.85, 0.28, 0.14],
            roughness: 0.18,
            metallic: 0.35,
            emissive: [1.65 * lg, 0.42 * lg, 0.14 * lg],
            clearcoat: 0.85,
            fade: 0.0,
            finish: Finish {
                sss: 0.85,
                attenuation: 8.0,
                sss_color: [1.0, 0.42, 0.16],
                ..Finish::NONE
            },
        };
        let ag = settings.anemone_glow;
        let anemone_mat = Material {
            albedo: [0.22, 0.78, 0.92],
            roughness: 0.32,
            metallic: 0.05,
            emissive: [0.55 * ag, 1.35 * ag, 1.55 * ag],
            clearcoat: 0.25,
            fade: 0.0,
            finish: Finish {
                sss: 0.65,
                attenuation: 12.0,
                sss_color: [0.3, 0.9, 1.0],
                ..Finish::NONE
            },
        };
        let creature_mat = Material {
            albedo: [0.95, 0.82, 0.68],
            roughness: 0.12,
            metallic: 0.55,
            emissive: [1.45 * ag, 0.92 * ag, 0.62 * ag],
            clearcoat: 0.7,
            fade: 0.0,
            finish: Finish {
                iridescence: 0.75,
                film_thickness_nm: 480.0,
                film_ior: 1.48,
                sss: 0.5,
                attenuation: 10.0,
                sss_color: [1.0, 0.7, 0.4],
                ..Finish::NONE
            },
        };
        let mut out = vec![
            (&self.dunes, IDENTITY, dunes_mat, true),
            (&self.lava, IDENTITY, lava_mat, true),
        ];
        if self.anemones.index_count > 0 {
            out.push((&self.anemones, IDENTITY, anemone_mat, false));
        }
        if self.creature.index_count > 0 {
            out.push((&self.creature, IDENTITY, creature_mat, true));
        }
        out
    }

    pub(crate) fn memory_bytes(&self) -> u64 {
        self.dunes.memory_bytes()
            + self.lava.memory_bytes()
            + self.anemones.memory_bytes()
            + self.creature.memory_bytes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mercurial_lava_forms_and_passage_loop_seamlessly() {
        let a = evaluate_lava_forms(0.0, 24.0, 1.0);
        let b = evaluate_lava_forms(24.0, 24.0, 1.0);
        for i in 0..LAVA_COUNT {
            for k in 0..3 {
                assert!((a[i].pos[k] - b[i].pos[k]).abs() < 1e-4, "lava form {i} must loop seamlessly");
            }
        }
        // Verify off-center framing: lava forms flank left/right rather than clustering at x=0.
        let mean_abs_x: f32 = a.iter().map(|f| f.pos[0].abs()).sum::<f32>() / LAVA_COUNT as f32;
        assert!(mean_abs_x > 2.0, "lava forms should flank off-center, mean |x|={mean_abs_x}");
    }

    #[test]
    fn mercurial_settings_parse_all_six_species_and_flight_modes() {
        for (name, expected) in [
            ("ribbonfish", Species::Ribbonfish),
            ("choir", Species::Choir),
            ("crown", Species::Crown),
            ("vessel", Species::Vessel),
            ("pilgrim", Species::Pilgrim),
            ("bloom", Species::Bloom),
        ] {
            let s = Settings::parse(&serde_json::json!({ "species": name, "flightMode": "free", "travelSpeed": 0, "lifeSpeed": 1.5 }));
            assert_eq!(s.species, expected);
            assert_eq!(s.flight_mode, FlightMode::Free);
            assert_eq!(s.travel_speed, 0.0);
            assert_eq!(s.life_speed, 1.5);
        }
    }
}
