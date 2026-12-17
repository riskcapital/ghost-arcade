//! Pelagic world. Persistent meshes share the deferred stage and its optics.
use super::camera::{Camera, IDENTITY, Mat4, Vec3};
use super::finish::{Finish, MicroPattern};
use super::flight_camera::{
    ArcLengthSpline, CameraBookmark, FlightConfig, FlightMode, evaluate_flight,
};
use super::gbuffer::{GpuMesh, Material, ModelLook};
use super::kinetic::{AudioMotion, KineticMesh, LOOP_WGSL};
use serde_json::Value;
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
    pub(crate) stage_camera: bool,
    pub(crate) seed: u64,
    pub(crate) species: Species,
    pub(crate) travel_speed: f32,
    pub(crate) life_speed: f32,
    pub(crate) loop_period: f32,
    pub(super) hue: f32,
    pub(super) spectrum: f32,
    pub(super) electric: f32,
    pub(super) turbulence: f32,
    pub(super) noise_scale: f32,
    pub(super) shadow: f32,
    pub(super) audio_drive: f32,
    pub(super) bass_force: f32,
    pub(super) impact: f32,
    pub(super) spark: f32,
    pub(super) release: f32,
    pub(super) nodes: f32,
    pub(super) reach: f32,
    pub(super) line_width: f32,
    space: bool,
    pub(super) bands: [f32; 4],
    pub(super) motion: AudioMotion,
    crystals: f32,
    water: f32,
    fusion: f32,
    /// Mercury body shape: width, length and depth scales, how far the tail
    /// trails back into space, and how readily it pinches off and rejoins.
    mercury_width: f32,
    mercury_length: f32,
    mercury_depth: f32,
    mercury_trail: f32,
    mercury_breakup: f32,
    glass: f32,
    mirrors: f32,
    medusae: f32,
    pub(super) scale_variety: f32,
    head_variety: f32,
    stream: f32,
    plants: u32,
    plant_height: f32,
    plant_glow: f32,
    rays: f32,
    filament: f32,
    thickness: f32,
    pub(crate) scale: f32,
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
            stage_camera: false,
            seed: 407,
            species: Species::Ribbonfish,
            travel_speed: 2.2,
            life_speed: 1.0,
            loop_period: 0.0,
            hue: 0.0,
            spectrum: 0.78,
            electric: 1.24,
            turbulence: 0.68,
            noise_scale: 1.0,
            shadow: 0.82,
            audio_drive: 1.55,
            bass_force: 1.0,
            impact: 1.0,
            spark: 1.0,
            release: 0.65,
            nodes: 640.0,
            reach: 1.7,
            line_width: 1.0,
            space: false,
            bands: [0.; 4],
            motion: AudioMotion::default(),
            crystals: 40.,
            water: 1.,
            fusion: 0.8,
            mercury_width: 1.0,
            mercury_length: 1.0,
            mercury_depth: 1.0,
            mercury_trail: 0.7,
            mercury_breakup: 0.35,
            glass: 0.23,
            mirrors: 64.0,
            medusae: 24.0,
            scale_variety: 0.65,
            head_variety: 1.,
            stream: 1.,
            plants: 0,
            plant_height: 1.,
            plant_glow: 1.,
            rays: 96.0,
            filament: 1.0,
            thickness: 1.0,
            scale: 1.0,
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
            stage_camera: v
                .get("stageCamera")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            seed: v.get("seed").and_then(Value::as_u64).unwrap_or(d.seed),
            species: v
                .get("species")
                .and_then(Value::as_str)
                .map_or(d.species, Species::parse),
            travel_speed: f("travelSpeed", 0.0, 12.0, d.travel_speed),
            life_speed: f("lifeSpeed", 0.0, 4.0, d.life_speed),
            loop_period: f("loopPeriod", 0.0, 120.0, d.loop_period),
            hue: f("hue", 0.0, 1.0, d.hue),
            spectrum: f("spectrum", 0.0, 1.0, d.spectrum),
            electric: f("electric", 0.0, 3.0, d.electric),
            turbulence: f("turbulence", 0.0, 2.0, d.turbulence),
            noise_scale: f("noiseScale", 0.1, 3.0, d.noise_scale),
            shadow: f("shadow", 0.0, 1.0, d.shadow),
            audio_drive: f("audioDrive", 0.0, 3.0, d.audio_drive),
            bass_force: f("bassForce", 0.0, 2.0, d.bass_force),
            impact: f("impact", 0.0, 2.0, d.impact),
            spark: f("spark", 0.0, 2.0, d.spark),
            release: f("release", 0.08, 3.0, d.release),
            nodes: f("nodes", 0.0, 1536.0, d.nodes),
            reach: f("reach", 0.2, 4.0, d.reach),
            line_width: f("lineWidth", 0.1, 4.0, d.line_width),
            space: v.get("space").and_then(Value::as_bool).unwrap_or(false),
            bands: [0.; 4],
            motion: AudioMotion::parse(v),
            crystals: f("crystals", 0., 96., d.crystals),
            water: f(
                "water",
                0.,
                2.,
                if v.get("stageCamera") == Some(&Value::Bool(true)) {
                    0.
                } else {
                    1.
                },
            ),
            fusion: f("fusion", 0., 1., d.fusion),
            mercury_width: f("mercuryWidth", 0.3, 3., d.mercury_width),
            mercury_length: f("mercuryLength", 0.3, 4., d.mercury_length),
            mercury_depth: f("mercuryDepth", 0.3, 3., d.mercury_depth),
            mercury_trail: f("mercuryTrail", 0., 2., d.mercury_trail),
            mercury_breakup: f("mercuryBreakup", 0., 1., d.mercury_breakup),
            glass: f("glassShare", 0., 1., d.glass),
            mirrors: f("mirrors", 0.0, 128.0, d.mirrors),
            medusae: f("medusae", 0.0, 48.0, d.medusae),
            scale_variety: f("scaleVariety", 0., 1., d.scale_variety),
            head_variety: f("headVariety", 0., 1., d.head_variety),
            stream: f("tendrilFlow", 0., 2., d.stream),
            plants: f("plants", 0., 64., 0.) as u32,
            plant_height: f("plantHeight", 0.1, 3., d.plant_height),
            plant_glow: f("plantGlow", 0., 3., d.plant_glow),
            rays: f("rays", 0.0, 256.0, d.rays),
            filament: f("filament", 0.0, 3.0, d.filament),
            thickness: f("thickness", 0.0, 4.0, d.thickness),
            scale: f("scale", 0.2, 2.5, d.scale),
            wake_strength: f("wakeStrength", 0.0, 3.0, d.wake_strength),
            recovery_seconds: f("recoverySeconds", 0.5, 12.0, d.recovery_seconds),
            anemone_glow: f("anemoneGlow", 0.0, 3.0, d.anemone_glow),
            lava_glow: f("lavaGlow", 0.0, 3.0, d.lava_glow),
            flight_mode: mode,
            clearance: f("clearance", 0.4, 6.0, d.clearance),
            bank_strength: f("bankStrength", 0.0, 1.2, d.bank_strength),
            roll: f("cameraRoll", -360.0, 360.0, 0.0).to_radians(),
            recall_slot: v
                .get("recallSlot")
                .and_then(Value::as_u64)
                .unwrap_or(0)
                .min(3) as usize,
            free_pos: [
                f("freeX", -40.0, 40.0, d.free_pos[0]),
                f("freeY", -20.0, 20.0, d.free_pos[1]),
                f("freeZ", -40.0, 40.0, d.free_pos[2]),
            ],
            free_yaw: f("freeYaw", -360.0, 360.0, 0.0).to_radians(),
            free_pitch: f("freePitch", -75.0, 75.0, -8.0).to_radians(),
        }
    }
}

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
        CameraBookmark {
            position: [2.6, 2.2, 7.2],
            target: [-1.4, 1.3, -2.5],
            roll: -0.04,
            focal_length_mm: 32.0,
        },
        CameraBookmark {
            position: [-6.8, 3.1, -3.5],
            target: [2.2, 1.4, -7.0],
            roll: 0.06,
            focal_length_mm: 40.0,
        },
        CameraBookmark {
            position: [5.2, 1.8, -6.5],
            target: [-2.8, 1.6, -12.0],
            roll: -0.08,
            focal_length_mm: 28.0,
        },
        CameraBookmark {
            position: [-1.8, 5.4, 3.5],
            target: [1.5, 0.8, -9.5],
            roll: 0.0,
            focal_length_mm: 24.0,
        },
    ]
}
// Positions use the local remainder. The sector number only enters integer hashes.
fn stream_coordinates(distance: f64) -> (f32, f32) {
    (
        distance.rem_euclid(44.) as f32,
        distance.div_euclid(44.).rem_euclid(16777216.) as f32,
    )
}
const COMMON: &str = include_str!("mercurial_common.wgsl");
const SOURCE: &str = include_str!("mercurial.wgsl");
const SILK: &str = include_str!("mercurial_silk.wgsl");
// 24 roots per body and 8 blades per plant colony. Both use the same strand pipeline.
const MAX_STRANDS: u32 = 48 * 24 + 64 * 8;
const BLOCKS: usize = 8;
const CONTROL_BYTES: u64 = (BLOCKS * 16) as u64;
/// Bass pressure, kick, midrange and high-frequency energy have different tails.
#[derive(Default)]
struct Response {
    bands: [f32; 4],
}
impl Response {
    fn step(&mut self, s: &Settings, dt: f32) {
        let m = s.motion;
        let raw = if m.active {
            [
                m.swell,
                m.pulse,
                m.glide * m.presence * (m.swell + m.pulse).min(1.),
                m.swell * 0.38 + m.pulse * 0.62,
            ]
        } else {
            s.bands
        };
        let attack = [0.055, 0.016, 0.13, 0.032];
        let decay = [1., 0.45, 1.6, 0.32];
        for i in 0..4 {
            let gain = [s.bass_force, s.impact, 1., s.spark][i] * s.audio_drive;
            let x = (raw[i].clamp(0., 1.) * gain).min(2.);
            let tau = if x > self.bands[i] {
                attack[i]
            } else {
                s.release * decay[i]
            };
            if !(0.0..0.5).contains(&dt) || gain == 0. {
                self.bands[i] = x;
            } else {
                self.bands[i] += (x - self.bands[i]) * (1. - (-dt / tau).exp());
            }
        }
    }
}
pub(crate) struct MercurialRuntime {
    response: Response,
    spline: ArcLengthSpline,
    last: Option<f32>,
    clock: f32,
    distance: f64,
    scroll: f32,
    spread: f32,
    pub(crate) advance: f32,
    jewels: KineticMesh<96, 32, 9, BLOCKS>,
    dome: KineticMesh<2, 32, 49, BLOCKS>,
    silver: KineticMesh<256, 32, 49, BLOCKS>,
    heads: KineticMesh<48, 32, 49, BLOCKS>,
    silk: KineticMesh<MAX_STRANDS, 64, 7, BLOCKS>,
    shoal: KineticMesh<257, 32, 9, BLOCKS>,
    flock: wgpu::ComputePipeline,
    group: wgpu::BindGroup,
    controls: wgpu::Buffer,
    seed: u64,
    previous: u32,
}
impl MercurialRuntime {
    pub(crate) fn new(device: &wgpu::Device, _seed: u64) -> Self {
        let src = format!("{LOOP_WGSL}\n{COMMON}\n{SOURCE}");
        let shoal = KineticMesh::new(device, &src);
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Pelagic flock"),
            source: wgpu::ShaderSource::Wgsl(src.as_str().into()),
        });
        let flock = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Ray schooling"),
            layout: None,
            module: &module,
            entry_point: Some("flock"),
            compilation_options: Default::default(),
            cache: None,
        });
        let controls = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("School dynamics"),
            size: CONTROL_BYTES,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("School dynamics"),
            layout: &flock.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: controls.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: shoal.mesh.vertices.as_entire_binding(),
                },
            ],
        });
        Self {
            spline: passage_spline(),
            response: Response::default(),
            last: None,
            clock: 0.,
            distance: 0.,
            scroll: 0.,
            spread: 0.,
            advance: 0.,
            jewels: KineticMesh::new(device, &src),
            dome: KineticMesh::new(device, &src),
            silver: KineticMesh::new(device, &src),
            heads: KineticMesh::new(device, &src),
            silk: KineticMesh::new(device, &format!("{LOOP_WGSL}\n{COMMON}\n{SILK}")),
            shoal,
            flock,
            controls,
            group,
            seed: _seed,
            previous: 0,
        }
    }
    pub(crate) fn update(
        &mut self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        settings: &Settings,
        base_camera: Camera,
        time: f32,
        _aspect: f32,
        export_loop_period: f32,
    ) -> Camera {
        let effective_loop_period = if export_loop_period > 0. {
            export_loop_period
        } else {
            settings.loop_period
        };
        let dt = time - self.last.unwrap_or(f32::NEG_INFINITY);
        self.response.step(settings, dt);
        let [bass, kick, mid, high] = self.response.bands;
        let rate = if settings.motion.active {
            1. + (settings.motion.rate - 1.) * settings.audio_drive.min(1.)
        } else {
            1.
        };
        let speed =
            settings.life_speed * (rate + 0.48 * bass + 0.82 * kick + 0.24 * mid).clamp(0., 4.);
        self.clock = if (0.0..0.5).contains(&dt) && export_loop_period <= 0. {
            self.clock + dt * speed
        } else {
            time * settings.life_speed
        };
        let running = settings.flight_mode == FlightMode::Spline && effective_loop_period <= 0.;
        self.advance = if running && (0.0..0.5).contains(&dt) {
            dt * settings.travel_speed * (1. + 0.32 * bass + 0.48 * kick)
        } else {
            0.
        };
        if running {
            self.distance = if (0.0..0.5).contains(&dt) {
                self.distance + f64::from(self.advance)
            } else {
                f64::from(time) * f64::from(settings.travel_speed)
            };
        }
        let (offset, cell) = if running {
            stream_coordinates(self.distance)
        } else {
            (0., 0.)
        };
        self.scroll = if running { self.distance as f32 } else { 0. };
        self.last = Some(time);
        self.spread = settings.scale_variety;
        let strands = 24 * settings.medusae as u32;
        let data = |kind: f32| {
            [
                [
                    self.clock,
                    effective_loop_period * settings.life_speed,
                    kind,
                    (settings.seed % 65536) as f32,
                ],
                [
                    settings.scale,
                    settings.wake_strength,
                    settings.recovery_seconds,
                    settings.species as u8 as f32,
                ],
                [settings.filament, settings.thickness, offset, cell],
                [
                    settings.fusion,
                    settings.glass,
                    settings.turbulence,
                    settings.noise_scale,
                ],
                [bass, kick, mid, high],
                [
                    settings.hue,
                    settings.spectrum,
                    settings.electric,
                    if settings.space { 1. } else { 0. },
                ],
                [
                    settings.scale_variety,
                    settings.head_variety,
                    settings.stream,
                    strands as f32,
                ],
                [
                    settings.plant_height,
                    settings.plant_glow,
                    settings.anemone_glow,
                    settings.plants as f32,
                ],
            ]
        };
        // The mercury pass reads its body shape where the other passes read garden and variety.
        let mut silver = data(0.);
        silver[7][0] = settings.mercury_width;
        silver[7][1] = settings.mercury_length;
        silver[7][2] = settings.mercury_depth;
        silver[6][1] = settings.mercury_trail;
        silver[6][2] = settings.mercury_breakup;
        self.silver
            .dispatch(queue, encoder, 2 * settings.mirrors as u32, silver);
        self.heads
            .dispatch(queue, encoder, settings.medusae as u32, data(1.));
        self.silk
            .dispatch(queue, encoder, strands + settings.plants * 8, data(2.));
        self.jewels
            .dispatch(queue, encoder, settings.crystals as u32, data(4.));
        let mut dome = [[0.; 4]; BLOCKS];
        dome[0][2] = 5.;
        let shells = if settings.plants > 0 {
            2
        } else {
            u32::from(settings.water > 0.)
        };
        self.dome.dispatch(queue, encoder, shells, dome);
        let count = settings.rays as u32;
        let mut fish = data(3.);
        let reset =
            export_loop_period > 0. || self.seed != settings.seed || !(0.0..0.5).contains(&dt);
        fish[3] = [
            if reset { 0. } else { (dt * speed).min(0.065) },
            if reset { 1. } else { 0. },
            self.previous as f32,
            count as f32,
        ];
        if count > 0 && (reset || count != self.previous || fish[3][0] > 0.) {
            queue.write_buffer(&self.controls, 0, bytemuck::cast_slice(&fish));
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("Ray schooling"),
                ..Default::default()
            });
            pass.set_pipeline(&self.flock);
            pass.set_bind_group(0, &self.group, &[]);
            pass.dispatch_workgroups(count.div_ceil(32), 1, 1);
        }
        self.previous = count;
        self.seed = settings.seed;
        self.shoal.dispatch(queue, encoder, count, fish);
        if running && !settings.stage_camera {
            // Floating origin. Objects pass the lens while lighting and depth precision stay local.
            let phase = (self.distance * 0.138) as f32;
            let mut camera = base_camera;
            camera.position = [0.36 * phase.sin(), 2. + 0.21 * (phase * 1.31).sin(), 8.];
            camera.target = [
                0.48 * (phase + 0.8).sin(),
                2. + 0.18 * (phase * 1.31 + 0.9).sin(),
                0.,
            ];
            camera.roll = settings.roll + settings.bank_strength * 0.068 * phase.sin();
            return camera;
        }
        let flight = FlightConfig {
            mode: settings.flight_mode,
            travel_speed: if effective_loop_period > 0. {
                settings.travel_speed
            } else {
                1.
            },
            loop_period: effective_loop_period,
            clearance: settings.clearance,
            look_ahead: 5.5,
            aim_offset: [-1.8, -0.22, 0.0],
            bank_strength: settings.bank_strength,
            max_bank: 0.3,
            roll: settings.roll,
            free_pos: settings.free_pos,
            free_yaw: settings.free_yaw,
            free_pitch: settings.free_pitch,
            recall_slot: settings.recall_slot,
            bookmarks: default_bookmarks(),
        };

        evaluate_flight(
            base_camera,
            &self.spline,
            &flight,
            if effective_loop_period > 0. {
                time
            } else {
                self.distance as f32
            },
            |_, _| -20.,
        )
    }
    pub(super) fn bands(&self) -> [f32; 4] {
        self.response.bands
    }
    pub(super) fn illuminate(&self, s: &Settings, lights: &mut [super::SpotLight]) {
        if s.stage_camera {
            return;
        }
        let [bass, kick, mid, high] = self.response.bands;
        for (i, l) in lights.iter_mut().take(3).enumerate() {
            let phase = self.clock * 0.48 + i as f32 * 2.1;
            l.position[0] += phase.sin() * (2. + bass * 1.4);
            l.target[2] += (phase + mid).cos() * 3.;
            l.intensity *= 1. + [bass * 1.4, kick * 2.1, high * 1.8][i];
            l.casts_shadow &= s.shadow > 0.;
        }
    }
    pub(crate) fn splat_travel(&self) -> [f32; 3] {
        [
            self.distance.rem_euclid(32.) as f32,
            self.advance,
            self.spread,
        ]
    }
    pub(crate) fn wake(&self, s: &Settings, export: f32) -> [f32; 2] {
        let period = if export > 0. { export } else { s.loop_period } * s.life_speed;
        let w = if period > 0. {
            let base = std::f32::consts::TAU / period;
            (0.39 / base).round().max(1.) * base
        } else {
            0.39
        };
        [
            self.clock * w,
            if s.rays >= 1. { s.wake_strength } else { 0. },
        ]
    }
    pub(crate) fn draws(
        &self,
        s: &Settings,
    ) -> Vec<(&GpuMesh, Mat4, Material, bool, Option<ModelLook>)> {
        let mirror = Material {
            albedo: [0.86, 0.92, 1.],
            roughness: 0.065,
            metallic: 1.,
            emissive: [
                0.003 * s.lava_glow,
                0.006 * s.lava_glow,
                0.012 * s.lava_glow,
            ],
            clearcoat: 0.42,
            fade: 0.,
            finish: Finish {
                coat_metal: 1.,
                micro: MicroPattern::Liquid,
                micro_strength: 0.06,
                micro_scale: 4.,
                ..Finish::NONE
            },
        };
        let [bass, kick, mid, high] = self.response.bands;
        let charge = s.electric * (1. + 0.45 * bass + 0.88 * high);
        let pearl = Material {
            albedo: [0.026, 0.043, 0.088],
            roughness: 0.24,
            metallic: 0.21,
            emissive: [s.anemone_glow * 3.2 * charge; 3],
            clearcoat: 0.72,
            fade: 0.,
            finish: Finish {
                sss: 0.73,
                sss_color: [0.2, 0.82, 1.],
                attenuation: 6.,
                iridescence: 0.86,
                film_thickness_nm: 385.,
                film_ior: 1.46,
                ..Finish::NONE
            },
        };
        let silk = Material {
            albedo: [0.055, 0.11, 0.14],
            emissive: [6. * charge; 3],
            ..pearl
        };
        let look = |mode| {
            Some(ModelLook {
                mode,
                p: [self.scroll, self.clock, s.water, s.lava_glow],
                rim: [s.hue, s.spectrum, s.electric, if s.space { 1. } else { 0. }],
                aux: [s.shadow, bass, kick, mid + high * 0.34],
            })
        };
        let glass = Material {
            albedo: [0.06, 0.09, 0.14],
            roughness: 0.09,
            metallic: 0.34,
            clearcoat: 0.34,
            emissive: [0.; 3],
            finish: Finish::NONE,
            fade: 0.,
        };
        [
            (&self.silver.mesh, IDENTITY, mirror, true, look(41)),
            (&self.heads.mesh, IDENTITY, pearl, true, look(45)),
            (&self.silk.mesh, IDENTITY, silk, s.shadow > 0., None),
            (&self.shoal.mesh, IDENTITY, pearl, false, None),
            (
                &self.jewels.mesh,
                IDENTITY,
                glass,
                true,
                look(if s.space { 46 } else { 42 }),
            ),
            (&self.dome.mesh, IDENTITY, glass, false, look(43)),
        ]
        .into_iter()
        .filter(|d| d.0.index_count > 0)
        .collect()
    }
    pub(crate) fn memory_bytes(&self) -> u64 {
        [
            &self.silver.mesh,
            &self.heads.mesh,
            &self.silk.mesh,
            &self.shoal.mesh,
            &self.jewels.mesh,
            &self.dome.mesh,
        ]
        .iter()
        .map(|m| m.vertices.size() + m.indices.size() + CONTROL_BYTES)
        .sum::<u64>()
            + CONTROL_BYTES
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn audio_is_bounded_releases_and_respects_silence() {
        let mut s = Settings::parse(&serde_json::json!({"audioDrive":1.0,"release":0.65}));
        s.bands = [1.; 4];
        let mut r = Response::default();
        r.step(&s, 0.016);
        let onset = r.bands;
        assert!(onset[1] > onset[0] && onset[0] > onset[2]);
        s.bands = [0.; 4];
        r.step(&s, 0.1);
        assert!(r.bands[1] < onset[1] && r.bands[0] > 0.);
        s.bands = [1.; 4];
        s.motion.active = true;
        s.motion.glide = 1.;
        s.motion.presence = 1.;
        r.step(&s, 1.);
        assert_eq!(r.bands, [0.; 4]);
        s.audio_drive = 3.;
        s.motion.pulse = 1.;
        r.step(&s, 1.);
        assert_eq!(r.bands[1], 2.);
        assert_eq!(r.bands[0], 0.);
        s.audio_drive = 0.;
        r.step(&s, 0.016);
        assert_eq!(r.bands, [0.; 4]);
    }
    #[test]
    fn distance_carries_the_sector_only_when_the_local_window_wraps() {
        // Start is the slot's offset in the 44 metre GPU ring.
        let sample = |travel, start: f32| {
            let (offset, sector) = stream_coordinates(travel);
            let wrap = f32::from(u8::from(offset > start));
            (start - offset + 44. * wrap - 4., sector + wrap)
        };
        let a = sample(43.99, 11.);
        let b = sample(44.01, 11.);
        assert_eq!(a.1, b.1);
        assert!((a.0 - b.0 - 0.02).abs() < 0.0001);
        let next = sample(88.01, 11.);
        assert_eq!(next.1, b.1 + 1.);
        assert!((next.0 - b.0).abs() < 0.0001);
        assert_eq!(sample(11.01, 11.).1, 1.);
        assert!(sample(11.01, 11.).0 > 39.);
    }

    #[test]
    fn guard_strand_budget_and_allow_plant_only_passes() {
        let defaults = Settings::parse(&serde_json::json!({}));
        assert_eq!(defaults.plants, 0);
        let full = Settings::parse(&serde_json::json!({
            "medusae": 999, "plants": 999, "scaleVariety": 3, "headVariety": -1,
            "plantHeight": 20, "tendrilFlow": 5
        }));
        assert_eq!(24 * full.medusae as u32 + 8 * full.plants, MAX_STRANDS);
        assert_eq!((full.scale_variety, full.head_variety), (1., 0.));
        assert_eq!((full.plant_height, full.stream), (3., 2.));
        let bed = Settings::parse(&serde_json::json!({"medusae":0,"plants":32,"scaleVariety":0}));
        assert_eq!((bed.medusae, bed.plants, bed.scale_variety), (0., 32, 0.));
    }
    #[test]
    fn validate_pelagic_kernel() {
        for kernel in [SOURCE, SILK] {
            let src = format!("{LOOP_WGSL}\n{COMMON}\n{kernel}");
            let m = naga::front::wgsl::parse_str(&src)
                .unwrap_or_else(|e| panic!("{}", e.emit_to_string(&src)));
            naga::valid::Validator::new(
                naga::valid::ValidationFlags::all(),
                // Crystal face coordinates use the shared mesh half2 UV packing.
                naga::valid::Capabilities::SHADER_FLOAT16_IN_FLOAT32,
            )
            .validate(&m)
            .unwrap();
        }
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
            let s = Settings::parse(
                &serde_json::json!({ "species": name, "flightMode": "free", "travelSpeed": 0, "lifeSpeed": 1.5 }),
            );
            assert_eq!(s.species, expected);
            assert_eq!(s.flight_mode, FlightMode::Free);
            assert_eq!(s.travel_speed, 0.0);
            assert_eq!(s.life_speed, 1.5);
        }
    }
}

#[test]
#[ignore = "offscreen art direction review, set MERCURIAL_SCENE to a serialized Forge scene"]
fn mercurial_review() {
    use super::layer::{ForgeLayer, ForgeSceneDesc};
    let gpu = super::test_gpu().expect("review requires a rendering adapter");
    let params: Value =
        serde_json::from_slice(&std::fs::read(std::env::var("MERCURIAL_SCENE").unwrap()).unwrap())
            .unwrap();
    let mut desc = ForgeSceneDesc::from_params(&params);
    let motion = std::env::var_os("MERCURIAL_MOTION_REVIEW").is_some();
    let (width, height) = if motion { (640, 360) } else { (1280, 720) };
    let format = super::optics::OUTPUT_FORMAT;
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, format);
    let out = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Mercurial still"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = out.create_view(&Default::default());
    // At the default 2.2 m/s, frame 1200 crosses the floating-origin boundary.
    let frames: Vec<u32> = if motion {
        (0..45).collect()
    } else {
        vec![0, 1, 720, 1199, 1200, 1201, 1620]
    };
    for frame in frames {
        if motion {
            // Isolated control signals for visual QA, bypassing the audio input.
            for producer in &mut desc.producers {
                if let super::layer::Producer::Mercurial(s) = producer {
                    s.motion = AudioMotion::default();
                    s.bands = [
                        f32::from((6..15).contains(&frame) || (27..34).contains(&frame)),
                        f32::from(frame == 4 || frame == 23),
                        f32::from((12..24).contains(&frame)) * 0.65,
                        f32::from((21..27).contains(&frame)),
                    ];
                }
            }
        }
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        layer.render(
            &gpu.device,
            &gpu.queue,
            &mut encoder,
            &desc,
            frame as f32 / if motion { 15. } else { 60. },
            &view,
            None,
            None,
        );
        gpu.queue.submit([encoder.finish()]);
        let pixels = super::read_texture(&gpu, &out, 4);
        let errors = gpu.errors.lock().unwrap();
        assert!(errors.is_empty(), "{:?}", errors.first());
        let lit = pixels
            .chunks_exact(4)
            .filter(|px| px[..3].iter().any(|&v| v > 8))
            .count();
        assert!(lit > pixels.len() / 8, "lost most of the frame at {frame}");
        image::save_buffer(
            std::env::temp_dir().join(format!("mercurial-f{frame}.png")),
            &pixels,
            width,
            height,
            image::ColorType::Rgba8,
        )
        .unwrap();
    }
}
