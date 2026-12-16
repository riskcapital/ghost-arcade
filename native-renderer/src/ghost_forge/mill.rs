use super::kinetic::{AsymmetricMemory, KineticMesh, LOOP_WGSL};
const SHADER_BODY: &str = concat!(include_str!("mill_core.wgsl"), include_str!("mill.wgsl"));
const STRIPS: u32 = 320;
const STEPS: u32 = 96;
const LANES: u32 = 9;
fn shader_source() -> String {
    format!("{LOOP_WGSL}\n{SHADER_BODY}")
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Settings {
    pub speed: f32,
    pub pressure: f32,
    pub fracture: f32,
    pub memory: f32,
    pub cohesion: f32,
    pub regrowth: f32,
    pub foil: f32,
    pub wire: f32,
    pub thickness: f32,
    pub sweep: f32,
    pub beads: f32,
    pub radius: f32,
    pub current: f32,
    pub accent: [f32; 3],
    /// The glass core's size about its hub: strands root on its scaled skin.
    pub core_scale: f32,
    /// How far the strands flow out from the core (1 = as designed).
    pub length: f32,
    pub finish: super::layer::Finish,
    /// Smooth music from the app (`audioMotion`); stands in for `bands` while active.
    pub motion: super::kinetic::AudioMotion,
}

pub(super) struct Mill {
    pub grid: KineticMesh<STRIPS, STEPS, LANES, 6>,
    history: AsymmetricMemory,
}
impl Mill {
    pub fn new(device: &wgpu::Device) -> Self {
        let src = shader_source();
        Self {
            grid: KineticMesh::new(device, &src),
            history: AsymmetricMemory::default(),
        }
    }
    pub fn update(
        &mut self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        p: &Settings,
        t: f32,
        core: [f32; 4],
        loop_period: f32,
        core_loop_period: f32,
    ) {
        let strips = 36 + (220.0 * p.wire).round() as u32;
        let count = strips + p.beads.round() as u32;
        let phase_period = if loop_period > 0.0 && p.speed > 0.0 {
            loop_period * p.speed
        } else {
            0.0
        };

        let rows = count * (STEPS + 1);
        let data = [
            self.history.advance_loop(
                t,
                p.speed,
                p.pressure,
                p.fracture,
                p.memory,
                p.regrowth,
                loop_period,
            ),
            [p.cohesion, p.foil, p.thickness, p.sweep],
            [p.accent[0], p.accent[1], p.accent[2], rows as f32],
            core,
            [strips as f32, p.radius, p.core_scale, p.length],
            [phase_period, core_loop_period, 0.0, 0.0],
        ];
        self.grid.dispatch(queue, encoder, count, data);
    }
}
#[test]
fn mill_shader() {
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
