//! Fracture Engine. A single envelope drives the cut faces, spines and buried lamp.
use super::{
    kinetic::{AsymmetricMemory, KineticMesh, LOOP_WGSL, MorphSteps},
    swarm::Conduct,
};
const SHADER_BODY: &str = include_str!("tectonic.wgsl");
fn shader_source() -> String {
    format!("{LOOP_WGSL}\n{SHADER_BODY}")
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    pub shell: u32,
    pub tiles: u32,
    pub columns: u32,
    pub rows: u32,
    pub banks: u32,
    pub cut: f32,
    pub silhouette: f32,
    pub gap: f32,
    pub bevel: f32,
    pub width: f32,
    pub height: f32,
    pub depth: f32,
    pub spin: f32,
    pub yaw: f32,
    pub speed: f32,
    pub pressure: f32,
    pub cleavage: f32,
    pub cycle: f32,
    pub memory: f32,
    pub audio: f32,
    pub spread: f32,
    pub torque: f32,
    pub spines: f32,
    pub glow: f32,
    pub conduct: Conduct,
    pub bands: [f32; 2],
    /// Smooth music from the app (`audioMotion`); stands in for `bands` while active.
    pub motion: super::kinetic::AudioMotion,
    /// The surface finish (layer::Finish): left out, the scene keeps its own.
    pub finish: super::layer::Finish,
}
#[derive(Default)]
struct Fault {
    history: AsymmetricMemory,
    last: Option<f32>,
    opening: f32,
    velocity: f32,
}
impl Fault {
    fn step(
        &mut self,
        t: f32,
        speed: f32,
        drive: f32,
        threshold: f32,
        cycle: f32,
        memory: f32,
        loop_period: f32,
    ) -> [f32; 4] {
        let dt = t - self.last.replace(t).unwrap_or(t);
        let [phase, strain, tail, _] = self
            .history
            .advance_loop(t, speed, drive, drive, memory, 0.68, loop_period);
        let phase_period = if loop_period > 0.0 && speed > 0.0 {
            loop_period * speed
        } else {
            0.0
        };
        let cycle_w = super::loop_freq(1.42, phase_period);
        let stress = drive.max(cycle * (0.5 + 0.5 * (phase * cycle_w).sin()).powi(3));
        let goal = ((stress - threshold) / 0.14).clamp(0., 1.);
        // Integrate in short steps so a dropped frame cannot launch the slabs.
        if !(0.0..=0.5).contains(&dt) {
            self.opening = goal;
            self.velocity = 0.;
        }
        let count = (dt.clamp(0., 0.5) * 180.).ceil() as i32;
        for _ in 0..count {
            let h = dt / count as f32;
            let w = if goal > self.opening {
                26.
            } else {
                14. / (1. + memory * 3.)
            };
            self.velocity += h * (w * w * (goal - self.opening) - 1.23 * w * self.velocity);
            self.opening += self.velocity * h;
            if self.opening < 0. {
                self.opening = 0.;
                self.velocity = 0.;
            }
        }
        [phase, self.opening.min(1.15), stress.max(strain), tail]
    }
}
#[derive(Default)]
pub(super) struct Engine {
    slabs: Option<KineticMesh<600, 9, 16, 6>>,
    needles: Option<KineticMesh<960, 9, 7, 6>>,
    fault: Fault,
    turn: f32,
    yaw: f32,
    /// Smooth music: each hit glides the slabs a few degrees round their orbit.
    steps: MorphSteps,
}

/// Orbit per hit on smooth music (radians): small enough to read as drift.
const DRIFT_PER_HIT: f32 = 0.12;
impl Engine {
    pub fn update(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        p: &Settings,
        t: f32,
        loop_period: f32,
    ) -> (
        &super::gbuffer::GpuMesh,
        &super::gbuffer::GpuMesh,
        f32,
        f32,
        f32,
    ) {
        let previous = self.yaw;
        let dt = t - self.fault.last.unwrap_or(t);
        if loop_period > 0.0 {
            let spin_w = super::loop_freq(p.spin, loop_period);
            self.turn = (super::loop_time(t, loop_period) * spin_w).rem_euclid(std::f32::consts::TAU);
        } else if !(0.0..=0.5).contains(&dt) {
            self.turn = 0.;
        } else {
            self.turn = (self.turn + dt * p.spin).rem_euclid(std::f32::consts::TAU);
        }
        // The morph spring eases each step, so the drift glides and never snaps.
        // Off, the drift so far stays put: turning Music motion off never snaps the slabs back.
        if p.motion.active {
            self.steps.advance(p.motion.morph);
        }
        let drift = DRIFT_PER_HIT * self.steps.travel;
        self.yaw = self.turn + p.yaw + drift;
        let count = if p.shell == 0 {
            p.columns * p.rows * p.banks
        } else {
            6 * p.tiles * p.tiles
        };
        // Bound pin cost independently of slab count.
        let pins = (960 / count).min(16);
        let touch = p.conduct.forces.iter().fold(0f32, |a, b| a.max(b[3]));
        let drive = (p.pressure + p.audio * p.bands[0] + touch + p.conduct.shake).clamp(0., 1.);
        let motion = self
            .fault
            .step(t, p.speed, drive, p.cleavage, p.cycle, p.memory, loop_period);
        let phase_period = if loop_period > 0.0 && p.speed > 0.0 {
            loop_period * p.speed
        } else {
            0.0
        };
        let mut data = [
            motion,
            [p.spread, p.torque, p.spines, (p.bands[1] * p.audio).min(1.)],
            [0., p.columns as f32, p.rows as f32, p.banks as f32],
            [p.cut, p.silhouette, p.gap, p.bevel],
            [p.width, p.height, p.depth, pins as f32],
            [p.shell as f32, p.tiles as f32, phase_period, 0.],
        ];
        let src = if self.slabs.is_none() || self.needles.is_none() {
            Some(shader_source())
        } else {
            None
        };
        let slabs = self
            .slabs
            .get_or_insert_with(|| KineticMesh::new(device, src.as_deref().unwrap()));
        slabs.dispatch(queue, encoder, count, data);
        data[2][0] = 1.;
        let needles = self
            .needles
            .get_or_insert_with(|| KineticMesh::new(device, src.as_deref().unwrap()));
        if motion[1] * p.spread * p.spines > 0. {
            needles.dispatch(queue, encoder, count * pins, data);
        } else {
            needles.mesh.index_count = 0;
        }
        (&slabs.mesh, &needles.mesh, motion[1], self.yaw, previous)
    }
}
#[test]
fn tectonic_lock() {
    let mut f = Fault::default();
    for i in 0..60 {
        assert_eq!(f.step(i as f32 / 60., 1., 0.4, 0.5, 0., 0.4, 0.)[1], 0.);
    }
    for i in 60..72 {
        f.step(i as f32 / 60., 1., 1., 0.5, 0., 0.4, 0.);
    }
    assert!(f.opening > 0.95);
    for i in 72..180 {
        f.step(i as f32 / 60., 1., 0., 0.5, 0., 0.4, 0.);
    }
    assert_eq!(f.opening, 0.);
}
#[test]
fn tectonic_shader() {
    let src = shader_source();
    let module = naga::front::wgsl::parse_str(&src)
        .unwrap_or_else(|e| panic!("{}", e.emit_to_string(&src)));
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::empty(),
    )
    .validate(&module)
    .unwrap();
}
