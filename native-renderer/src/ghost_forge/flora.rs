//! Obsidian Flora. Keep each layer's opening, pollen release and spin independent.
use super::{
    kinetic::{AsymmetricMemory, KineticMesh, LOOP_WGSL},
    swarm::Conduct,
};
const SHADER_BODY: &str = include_str!("flora.wgsl");
fn shader_source() -> String {
    format!("{LOOP_WGSL}\n{SHADER_BODY}")
}
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    pub petals: u32,
    pub pollen: u32,
    pub open: f32,
    pub breath: f32,
    pub speed: f32,
    pub spin: f32,
    pub width: f32,
    pub curl: f32,
    pub teeth: f32,
    pub cilia: f32,
    pub audio: f32,
    pub memory: f32,
    pub silver: f32,
    pub roughness: f32,
    pub glow: f32,
    pub conduct: Conduct,
    pub bands: [f32; 2],
    /// Smooth music from the app (`audioMotion`); stands in for `bands` while active.
    pub motion: super::kinetic::AudioMotion,
    /// The surface finish (layer::Finish): left out, the scene keeps its own.
    pub finish: super::layer::Finish,
}
#[derive(Default)]
struct Growth {
    history: AsymmetricMemory,
    last: Option<f32>,
    angle: f32,
}
impl Growth {
    fn advance(&mut self, t: f32, p: &Settings, loop_period: f32) -> [[f32; 4]; 4] {
        let dt = t - self.last.replace(t).unwrap_or(t);
        self.angle = if loop_period > 0.0 {
            (super::loop_time(t, loop_period) * super::loop_freq(p.spin, loop_period)).rem_euclid(std::f32::consts::TAU)
        } else if (0.0..=0.5).contains(&dt) {
            (self.angle + p.spin * dt).rem_euclid(std::f32::consts::TAU)
        } else {
            0.
        };
        let mut bend = [0f32; 2];
        let mut touch = 0f32;
        for [x, y, _, force] in p.conduct.forces {
            touch = touch.max(force);
            bend[0] += x * force;
            bend[1] += y * force;
        }
        // Smooth music: the melody's contour tips the calyx, gliding with each note.
        if p.motion.active {
            bend[0] += 0.7 * (p.motion.glide - 0.5);
        }
        let pressure =
            (p.open + p.audio * p.bands[0] + 0.46 * touch + p.conduct.shake).clamp(0., 1.);
        let hit = (p.audio * p.bands[1] + p.conduct.shake).clamp(0., 1.);
        let [phase, strain, release, _] = self
            .history
            .advance_loop(t, p.speed, pressure, hit, p.memory, 0.56, loop_period);
        let phase_period = if loop_period > 0.0 && p.speed > 0.0 {
            loop_period * p.speed
        } else {
            0.0
        };
        [
            [phase, strain, release, self.angle],
            [p.width, p.curl, p.teeth, p.cilia],
            [p.petals as f32, p.breath, bend[0].tanh(), bend[1].tanh()],
            [0., phase_period, 0., 0.],
        ]
    }
}
pub(super) struct Flower {
    pub blades: KineticMesh<55, 64, 25, 4>,
    pub filaments: KineticMesh<220, 24, 7, 4>,
    pub pollen: KineticMesh<96, 16, 17, 4>,
    growth: Growth,
}
impl Flower {
    pub fn new(d: &wgpu::Device) -> Self {
        let src = shader_source();
        Self {
            blades: KineticMesh::new(d, &src),
            filaments: KineticMesh::new(d, &src),
            pollen: KineticMesh::new(d, &src),
            growth: Growth::default(),
        }
    }
    pub fn update(
        &mut self,
        q: &wgpu::Queue,
        e: &mut wgpu::CommandEncoder,
        p: &Settings,
        t: f32,
        loop_period: f32,
    ) -> f32 {
        let mut data = self.growth.advance(t, p, loop_period);
        self.blades.dispatch(q, e, p.petals, data);
        data[3][0] = 1.;
        if p.cilia > 0. {
            self.filaments.dispatch(q, e, p.petals * 4, data)
        } else {
            self.filaments.mesh.index_count = 0;
        }
        data[3][0] = 2.;
        if p.pollen > 0 {
            self.pollen.dispatch(q, e, p.pollen, data)
        } else {
            self.pollen.mesh.index_count = 0;
        }
        data[0][1] + data[0][2] * 0.5
    }
}
#[test]
fn flora_shader() {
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
