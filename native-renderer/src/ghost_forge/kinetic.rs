//! Shared strip meshes. Each workgroup writes one strip to a reusable vertex buffer.
//! Kernels implement weave with one thread per row and a vec4 uniform array.
use super::gbuffer::{GpuMesh, VERTEX_BYTES};
use wgpu::util::DeviceExt;

/// Shared WGSL harmonic-loop snapping helpers prepended to kinetic kernels.
/// When `period <= 0.0` (live playback), `lf` and `lrate` return the input
/// unchanged so live look and timing are bit-identical. When `period > 0.0`
/// (Exact Mathematical Loop export), angular frequencies snap to non-zero
/// integer multiples of `2*pi / period` and unit-cycle rates snap to integer
/// cycles per `period`, guaranteeing exact closure at `t = period`.
pub(super) const LOOP_WGSL: &str = r#"
const LOOP_TAU: f32 = 6.28318530718;
fn lf(w: f32, period: f32) -> f32 {
    if (period <= 0.0 || w == 0.0) { return w; }
    let base = LOOP_TAU / period;
    let n = max(1.0, round(abs(w) / base));
    return select(-n, n, w >= 0.0) * base;
}
// Time folded into one loop. Every term is an exact harmonic of the
// period, so this changes nothing mathematically, but the GPU's sin and
// fract then see the same argument at t = L as at t = 0 (Metal's fast sin
// drifts ~1e-3 at large arguments, enough to open the seam).
fn lt(t: f32, period: f32) -> f32 {
    if (period <= 0.0) { return t; }
    // Fast-math division can land t / period a hair under a whole number:
    // fold the remainder back into [0, period).
    let r = t - period * floor(t / period);
    return select(select(r, r - period, r >= period), r + period, r < 0.0);
}
fn lrate(r: f32, period: f32) -> f32 {
    if (period <= 0.0 || r == 0.0) { return r; }
    let n = max(1.0, round(abs(r) * period));
    return select(-n, n, r >= 0.0) / period;
}
"#;

/// Smooth music for a Specter (`audioMotion` on its producer), filled by the
/// app from Music motion or an Audio Lab voice. Every signal is already
/// eased; while `active` it stands in for the raw bands, so nothing strobes.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct AudioMotion {
    pub active: bool,
    /// The app's music clock (wraps at 1000); the core integrates `rate` instead.
    pub flow: f32,
    /// Speed of the Specter's own motion against normal time (1 = as authored).
    pub rate: f32,
    /// 0..1 eased sustained energy.
    pub swell: f32,
    /// 0..1 soft-attack hit surge.
    pub pulse: f32,
    /// Hit count on a critically damped spring.
    pub morph: f32,
    /// 0..1 smooth contour (melody, or a hit-stepped glide).
    pub glide: f32,
    /// Loudness against its own recent average (about 1 as usual).
    pub level: f32,
    /// 0..1 voice presence.
    pub presence: f32,
    /// Up to four sounding notes: [pitch 0..1 (MIDI / 127), energy 0..1].
    pub notes: [[f32; 2]; 4],
}

impl AudioMotion {
    /// The producer's `audioMotion` object, or an inactive default.
    pub(crate) fn parse(v: &serde_json::Value) -> Self {
        let Some(m) = v.get("audioMotion").filter(|m| m.is_object()) else {
            return Self::default();
        };
        let num = |key: &str, lo: f32, hi: f32, fallback: f32| {
            m.get(key)
                .and_then(serde_json::Value::as_f64)
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .map_or(fallback, |x| x.clamp(lo, hi))
        };
        let mut notes = [[0.; 2]; 4];
        if let Some(list) = m.get("notes").and_then(serde_json::Value::as_array) {
            for (slot, note) in notes.iter_mut().zip(list) {
                let at = |i: usize| {
                    note.get(i)
                        .and_then(serde_json::Value::as_f64)
                        .map_or(0., |x| (x as f32).clamp(0., 1.))
                };
                *slot = [at(0), at(1)];
            }
        }
        Self {
            active: m.get("active").and_then(serde_json::Value::as_bool).unwrap_or(true),
            flow: num("flow", -1e6, 1e6, 0.),
            rate: num("rate", 0., 4., 1.),
            swell: num("swell", 0., 1., 0.),
            pulse: num("pulse", 0., 1., 0.),
            morph: num("morph", -1e7, 1e7, 0.),
            glide: num("glide", 0., 1., 0.),
            level: num("level", 0., 3., 1.),
            presence: num("presence", 0., 1., 1.),
            notes,
        }
    }

    /// The `[sustain, hit]` pair a Specter used to read from the raw bands.
    pub(crate) fn bands(&self) -> [f32; 2] {
        [self.swell, self.pulse]
    }
}

impl super::layer::Producer {
    /// This frame's audio for a Specter: its smooth music when it has some
    /// (the bands become swell and surge, and its own speed runs at the
    /// music's rate, so motion glides faster or slower and never jumps),
    /// else the raw `[sustain, hit]` bands as before.
    pub(crate) fn hear(&mut self, raw: [f32; 2]) {
        use super::layer::Producer as P;
        let pick = |m: &AudioMotion| if m.active { m.bands() } else { raw };
        let rate = |m: &AudioMotion| if m.active { m.rate } else { 1. };
        match self {
            P::Orrery(p) => {
                p.bands = pick(&p.motion);
                p.speed *= rate(&p.motion);
            }
            P::Flora(p) => {
                p.bands = pick(&p.motion);
                p.speed *= rate(&p.motion);
            }
            P::Tectonic(p) => {
                p.bands = pick(&p.motion);
                p.speed *= rate(&p.motion);
            }
            P::Loom(p) => {
                p.bands = pick(&p.motion);
                p.speed *= rate(&p.motion);
            }
            // The Mill never read audio; with smooth music its sustained
            // swell bears down on the foils and each surge charges the wire.
            P::Mill(p) if p.motion.active => {
                let m = p.motion;
                p.speed *= m.rate;
                p.pressure = (p.pressure + 0.45 * m.swell).min(1.);
                p.fracture = (p.fracture + 0.3 * m.pulse).min(1.);
                p.current *= 1. + 0.9 * m.pulse;
            }
            // Glass and liquid: each surge kicks the morph and splashes the
            // pool (a rising edge, as the Impulse knob does), the swell
            // thickens the pour, and the morph runs at the music's rate.
            P::Matter(m) if m.motion.active => {
                let s = m.motion;
                m.impulse = m.impulse.max(s.pulse);
                m.morph_speed *= s.rate;
                m.pour *= 0.7 + 0.6 * s.swell;
            }
            P::Blocks(p) => {
                p.bands = pick(&p.motion);
                p.speed *= rate(&p.motion);
            }
            P::Creative(c) => c.bands = pick(&c.motion),
            P::Planet(p) => {
                p.bands = pick(&p.motion);
                p.rate = rate(&p.motion);
            }
            P::Nodes(p) => {
                p.bands = pick(&p.motion_in);
                p.rate = rate(&p.motion_in);
            }
            P::ParticleSystem(p) => {
                p.bands = pick(&p.motion);
                p.speed *= rate(&p.motion);
            }
            P::SmokeVolume(p) => p.bands = pick(&p.motion),
            _ => {}
        }
    }
}

/// Follows `morph` by its forward steps only: a reset or wrap upstream (a
/// restarted engine, a reopened project) never throws the mechanism backwards.
#[derive(Default)]
pub(super) struct MorphSteps {
    last: Option<f32>,
    pub travel: f32,
}
impl MorphSteps {
    pub fn advance(&mut self, morph: f32) -> f32 {
        let step = morph - self.last.replace(morph).unwrap_or(morph);
        // A real glide moves a little each frame; anything else is a jump in the source.
        if (0.0..=2.0).contains(&step) {
            self.travel += step;
        }
        self.travel
    }
}
#[derive(Default)]
pub(super) struct AsymmetricMemory {
    last: Option<f32>,
    phase: f32,
    strain: f32,
    released: f32,
}
impl AsymmetricMemory {
    pub fn advance(
        &mut self,
        t: f32,
        speed: f32,
        pressure: f32,
        fracture: f32,
        memory: f32,
        regrowth: f32,
    ) -> [f32; 4] {
        self.advance_loop(t, speed, pressure, fracture, memory, regrowth, 0.0)
    }

    /// Same as `advance`, except when `loop_period > 0.0` the phase is evaluated
    /// directly from `t * speed` so there is zero frame-accumulation drift over
    /// an exact-loop export.
    pub fn advance_loop(
        &mut self,
        t: f32,
        speed: f32,
        pressure: f32,
        fracture: f32,
        memory: f32,
        regrowth: f32,
        loop_period: f32,
    ) -> [f32; 4] {
        let dt = t - self.last.unwrap_or(t);
        if self.last.is_none() || !(0.0..=0.5).contains(&dt) {
            self.phase = t * speed;
            self.strain = pressure;
            self.released = fracture;
        } else {
            self.phase = if loop_period > 0.0 {
                t * speed
            } else {
                self.phase + dt * speed
            };
            let tau = if pressure > self.strain {
                0.13
            } else {
                0.25 + 4.0 * memory
            };
            self.strain += (pressure - self.strain) * (1.0 - (-dt / tau).exp());
            let target = (fracture + 0.31 * (self.strain - pressure).max(0.0)).min(1.0);
            let recovery = if target > self.released {
                0.24
            } else {
                0.32 + 5.0 * memory * (1.0 - regrowth)
            };
            self.released += (target - self.released) * (1.0 - (-dt / recovery).exp());
        }
        self.last = Some(t);
        [self.phase, self.strain, self.released, regrowth]
    }
}
fn indices<const STRIPS: u32, const STEPS: u32, const LANES: u32>() -> Vec<u32> {
    let mut ix = Vec::with_capacity((STRIPS * STEPS * (LANES - 1) * 6) as usize);
    for strip in 0..STRIPS {
        for row in 0..STEPS {
            for column in 0..LANES - 1 {
                let a = (strip * (STEPS + 1) + row) * LANES + column;
                ix.extend([a, a + LANES, a + 1, a + 1, a + LANES, a + LANES + 1]);
            }
        }
    }
    ix
}
pub(super) struct KineticMesh<
    const STRIPS: u32,
    const STEPS: u32,
    const LANES: u32,
    const BLOCKS: usize,
> {
    pub mesh: GpuMesh,
    pipeline: wgpu::ComputePipeline,
    group: wgpu::BindGroup,
    controls: wgpu::Buffer,
    last: Option<[[f32; 4]; BLOCKS]>,
}
impl<const STRIPS: u32, const STEPS: u32, const LANES: u32, const BLOCKS: usize>
    KineticMesh<STRIPS, STEPS, LANES, BLOCKS>
{
    pub fn new(device: &wgpu::Device, shader_src: &str) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Kinetic ribbons"),
            source: wgpu::ShaderSource::Wgsl(shader_src.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Kinetic weave"),
            layout: None,
            module: &shader,
            entry_point: Some("weave"),
            compilation_options: Default::default(),
            cache: None,
        });
        let buffer = |size, usage| {
            device.create_buffer(&wgpu::BufferDescriptor {
                size,
                usage,
                label: Some("Kinetic"),
                mapped_at_creation: false,
            })
        };
        let vertices = buffer(
            u64::from(STRIPS * (STEPS + 1) * LANES) * VERTEX_BYTES,
            wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC,
        );
        let controls = buffer(
            (BLOCKS * 16) as u64,
            wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        );
        let indices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Kinetic topology"),
            contents: bytemuck::cast_slice(&indices::<STRIPS, STEPS, LANES>()),
            usage: wgpu::BufferUsages::INDEX,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Kinetic"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: controls.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: vertices.as_entire_binding(),
                },
            ],
        });
        Self {
            mesh: GpuMesh {
                vertices,
                indices,
                index_count: 0,
                generation: 0,
            },
            pipeline,
            group,
            controls,
            last: None,
        }
    }

    pub fn dispatch(
        &mut self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        count: u32,
        data: [[f32; 4]; BLOCKS],
    ) {
        assert!(count <= STRIPS);
        let index_count = count * STEPS * (LANES - 1) * 6;
        if self.mesh.index_count == index_count && self.last.as_ref() == Some(&data) {
            return;
        }
        if self.mesh.index_count != index_count {
            self.mesh.bump_topology();
        }
        self.mesh.index_count = index_count;
        self.last = Some(data);
        queue.write_buffer(&self.controls, 0, bytemuck::cast_slice(&data));
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Kinetic weave"),
            ..Default::default()
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.group, &[]);
        pass.dispatch_workgroups(count, 1, 1);
    }
}

#[test]
fn kinetic_indices() {
    const STRIPS: u32 = 3;
    const STEPS: u32 = 8;
    const LANES: u32 = 5;
    let ix = indices::<STRIPS, STEPS, LANES>();
    assert_eq!(ix.len() as u32, STRIPS * STEPS * (LANES - 1) * 6);
    assert_eq!(
        ix.iter().max().copied(),
        Some(STRIPS * (STEPS + 1) * LANES - 1)
    );
}

#[test]
fn audio_motion_parses_and_defaults_inactive() {
    let none = AudioMotion::parse(&serde_json::json!({ "kind": "loom" }));
    assert!(!none.active);
    let m = AudioMotion::parse(&serde_json::json!({ "audioMotion": {
        "active": true, "rate": 9.0, "swell": 0.4, "pulse": -2.0, "morph": 3.5,
        "notes": [[0.5, 0.9], [2.0, 0.1]]
    }}));
    assert!(m.active);
    assert_eq!(m.rate, 4.);
    assert_eq!(m.bands(), [0.4, 0.]);
    assert_eq!(m.notes[0], [0.5, 0.9]);
    assert_eq!(m.notes[1], [1., 0.1]);
    assert_eq!(m.notes[2], [0., 0.]);
    assert_eq!(m.presence, 1.);
}

#[test]
fn producers_hear_smooth_music_in_place_of_raw_bands() {
    use super::layer::{ForgeSceneDesc, Producer};
    let scene = |motion: serde_json::Value| {
        ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "producers": [
            { "kind": "loom", "speed": 1.0, "audioMotion": motion.clone() },
            { "kind": "orrery", "speed": 1.0, "audioMotion": motion.clone() },
            { "kind": "mill", "speed": 1.0, "pressure": 0.2, "current": 1.0, "audioMotion": motion },
        ]}}))
    };
    // Without audio motion: the raw bands, speed as set (the old behaviour).
    let mut plain = scene(serde_json::Value::Null);
    for p in &mut plain.producers {
        p.hear([0.9, 1.0]);
    }
    let Producer::Loom(l) = &plain.producers[0] else { panic!() };
    assert_eq!((l.bands, l.speed), ([0.9, 1.0], 1.0));
    let Producer::Mill(m) = &plain.producers[2] else { panic!() };
    assert_eq!((m.pressure, m.current), (0.2, 1.0));
    // With it: swell and surge replace the raw bands, rate scales speed.
    let mut smooth = scene(serde_json::json!({ "active": true, "rate": 0.5, "swell": 0.3, "pulse": 0.2 }));
    for p in &mut smooth.producers {
        p.hear([0.9, 1.0]);
    }
    let Producer::Loom(l) = &smooth.producers[0] else { panic!() };
    assert_eq!((l.bands, l.speed), ([0.3, 0.2], 0.5));
    let Producer::Orrery(o) = &smooth.producers[1] else { panic!() };
    assert_eq!((o.bands, o.speed), ([0.3, 0.2], 0.5));
    let Producer::Mill(m) = &smooth.producers[2] else { panic!() };
    assert!(m.pressure > 0.2 && m.current > 1.0 && m.speed == 0.5);
}

#[test]
fn matter_hears_surges_as_kicks_and_swell_as_pour() {
    use super::layer::{ForgeSceneDesc, Producer};
    let mut d = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "producers": [
        { "kind": "matter", "preset": "gyroid-glass", "pour": 1.0, "morphSpeed": 1.0,
          "audioMotion": { "active": true, "rate": 2.0, "swell": 1.0, "pulse": 0.7 } },
    ]}}));
    d.producers[0].hear([0.9, 1.0]);
    let Producer::Matter(m) = &d.producers[0] else { panic!() };
    assert_eq!((m.impulse, m.morph_speed), (0.7, 2.0));
    assert!((m.pour - 1.3).abs() < 1e-6);
}

#[test]
fn morph_steps_only_move_forward() {
    let mut m = MorphSteps::default();
    assert_eq!(m.advance(10.), 0.);
    assert_eq!(m.advance(10.5), 0.5);
    // The upstream count restarted: hold, then keep gliding from there.
    assert_eq!(m.advance(0.), 0.5);
    assert_eq!(m.advance(0.25), 0.75);
    // A big jump (a seek) is not a hit.
    assert_eq!(m.advance(40.), 0.75);
}

#[test]
fn kinetic_memory_release_and_seek() {
    let mut h = AsymmetricMemory::default();
    h.advance(0., 1., 1., 0.2, 1., 0.);
    let a = h.advance(0.1, 1., 0., 0.2, 1., 0.);
    assert!(a[1] > 0.95 && a[2] > 0.2);
    assert_eq!(h.advance(0., 1., 0., 0.2, 1., 0.), [0., 0., 0.2, 0.]);
}

#[test]
fn loop_closure_harmonic_frequencies_and_rates() {
    for period in [8.0f32, 12.0f32] {
        for w in [0.27f32, 0.51, 0.61, 1.27, 1.32, 1.42, 1.74, -0.51, -0.1308997] {
            let snapped = super::loop_freq(w, period);
            assert!((0.0f32.sin() - (snapped * period).sin()).abs() < 1e-4, "sin mismatch for w={w}, L={period}");
            assert!((0.0f32.cos() - (snapped * period).cos()).abs() < 1e-4, "cos mismatch for w={w}, L={period}");
        }
        for r in [0.048f32, 0.13, 0.26, 0.29, 0.32] {
            let snapped = super::loop_rate(r, period);
            let cycles = snapped * period;
            assert!((cycles - cycles.round()).abs() < 1e-5, "rate mismatch for r={r}, L={period}");
        }
        let mut h = AsymmetricMemory::default();
        let a = h.advance_loop(0.0, 1.2, 0.4, 0.0, 0.5, 0.3, period);
        let b = h.advance_loop(period, 1.2, 0.4, 0.0, 0.5, 0.3, period);
        assert!((b[0] - a[0] - period * 1.2).abs() < 1e-4);
    }
}
