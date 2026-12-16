//! Chrono Orrery. Mechanical travel is independent of the surface and lens.
use super::{
    kinetic::{AsymmetricMemory, KineticMesh, LOOP_WGSL, MorphSteps},
    swarm::Conduct,
};
const SHADER_BODY: &str = include_str!("orrery.wgsl");
fn shader_source() -> String {
    format!("{LOOP_WGSL}\n{SHADER_BODY}")
}
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    pub body: [f32; 3],
    pub accent: [f32; 3],
    pub metal: f32,
    pub rough: f32,
    pub glaze: f32,
    pub roundness: f32,
    pub rings: u32,
    pub width: f32,
    pub teeth: f32,
    pub marks: f32,
    pub flow: f32,
    pub tilt: f32,
    pub speed: f32,
    pub drive: u32,
    pub audio: f32,
    pub memory: f32,
    pub glow: f32,
    pub conduct: Conduct,
    pub bands: [f32; 2],
    /// Smooth music from the app (`audioMotion`); stands in for `bands` while active.
    pub motion: super::kinetic::AudioMotion,
}
#[derive(Default)]
struct Clock {
    last: Option<f32>,
    travel: f32,
    fraction: f32,
    held: bool,
}
impl Clock {
    fn advance(&mut self, t: f32, speed: f32, drive: u32, hit: f32) -> f32 {
        let dt = t - self.last.replace(t).unwrap_or(t);
        if !(0.0..=0.5).contains(&dt) {
            *self = Self {
                last: Some(t),
                ..Default::default()
            };
        }
        let rising = hit > 0.42 && !self.held;
        if rising {
            self.held = true;
        } else if hit < 0.18 {
            self.held = false;
        }
        let elapsed = if (0.0..=0.5).contains(&dt) {
            dt * speed
        } else {
            0.
        };
        if drive == 0 {
            self.travel += elapsed;
            self.fraction = 0.;
        } else {
            self.fraction += if drive == 1 { elapsed * 2. } else { 0. };
            if rising || self.fraction >= 1. {
                self.travel += 0.5;
                self.fraction = if rising { 0. } else { self.fraction - 1. };
            }
        }
        self.travel
    }
}
pub(super) struct Orrery {
    pub body: KineticMesh<48, 96, 25, 5>,
    pub detail: KineticMesh<75, 96, 25, 5>,
    clock: Clock,
    history: AsymmetricMemory,
    /// Escapement on smooth music: each hit glides the rings half a turn step.
    steps: MorphSteps,
    /// Where the escapement takes over from the clock, so switching never jumps.
    steps_from: Option<f32>,
}
impl Orrery {
    pub fn new(d: &wgpu::Device) -> Self {
        let src = shader_source();
        Self {
            body: KineticMesh::new(d, &src),
            detail: KineticMesh::new(d, &src),
            clock: Clock::default(),
            history: Default::default(),
            steps: MorphSteps::default(),
            steps_from: None,
        }
    }
    pub fn update(
        &mut self,
        q: &wgpu::Queue,
        e: &mut wgpu::CommandEncoder,
        p: &Settings,
        t: f32,
        loop_period: f32,
    ) -> [f32; 3] {
        let mut hand = [0f32; 2];
        let mut hit = p.audio * p.bands[1] + p.conduct.shake;
        for [x, y, _, force] in p.conduct.forces {
            hand[0] += x * force;
            hand[1] += y * force;
            hit = hit.max(force.abs());
        }
        let travel = if p.motion.active && p.drive == 2 {
            // Hit drive on smooth music: the morph spring is the escapement,
            // a critically damped glide per hit instead of a half-step snap.
            let from = *self.steps_from.get_or_insert(self.clock.travel - 0.5 * self.steps.travel);
            from + 0.5 * self.steps.advance(p.motion.morph)
        } else if loop_period > 0.0 && p.drive == 0 {
            self.steps_from = None;
            self.clock.travel = t * p.speed;
            self.clock.last = Some(t);
            self.clock.travel
        } else {
            self.steps_from = None;
            self.clock.advance(t, p.speed, p.drive, hit)
        };
        let [_, strain, release, _] = self.history.advance_loop(
            t,
            p.speed,
            (p.audio * p.bands[0]).clamp(0., 1.),
            hit.clamp(0., 1.),
            p.memory,
            0.54,
            loop_period,
        );
        let phase_period = if loop_period > 0.0 && p.speed > 0.0 && p.drive == 0 {
            loop_period * p.speed
        } else {
            0.0
        };
        let tilt = p.tilt + 0.24 * strain;
        let mut data = [
            [travel, strain, release, p.rings as f32],
            [p.width, p.teeth, p.marks, p.flow],
            [p.roundness, tilt, hand[0].tanh(), hand[1].tanh()],
            [0., phase_period, 0., 0.],
            [0.; 4],
        ];
        // Outer gimbal and arm share a frame with the shadow-casting practical.
        let a = travel * super::loop_freq(0.61, phase_period);
        let b = tilt * (0.48 + 0.44 * (travel * super::loop_freq(0.51, phase_period)).sin()) + 0.38 * data[2][3];
        let c = super::loop_freq(0.27, phase_period) * travel + 0.5 * data[2][2];
        let x = a.cos();
        let y = a.sin() * b.cos();
        let dir = [
            x * c.cos() - y * c.sin(),
            x * c.sin() + y * c.cos(),
            a.sin() * b.sin(),
        ];
        data[4] = [dir[0], dir[1], dir[2], 0.];
        self.body.dispatch(q, e, 8 * p.rings.div_ceil(2), data);
        data[3][0] = 1.;
        self.detail.dispatch(q, e, 8 * (p.rings / 2 + 3) + 3, data);
        [dir[0] * 1.46, 0.94 + dir[1] * 1.46, dir[2] * 1.46]
    }
}
#[test]
fn orrery_escapement() {
    let mut c = Clock::default();
    assert_eq!(c.advance(0., 1., 1, 0.), 0.);
    assert_eq!(c.advance(0.5, 1., 1, 0.), 0.5);
    assert_eq!(c.advance(0.6, 1., 2, 0.8), 1.);
    assert_eq!(c.advance(0.8, 1., 2, 0.9), 1.);
    c.advance(0.9, 1., 2, 0.);
    assert_eq!(c.advance(1., 1., 2, 0.6), 1.5);
    assert_eq!(c.advance(0., 1., 2, 0.), 0.);
}
#[test]
fn orrery_shader() {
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
