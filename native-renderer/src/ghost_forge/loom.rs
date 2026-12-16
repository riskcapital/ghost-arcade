//! Cathedral Loom. Each string retains its last strike and its point of excitation.
use super::kinetic::{AsymmetricMemory, KineticMesh, LOOP_WGSL};
use super::swarm::Conduct;

const SHADER_BODY: &str = include_str!("loom.wgsl");
fn shader_source() -> String {
    format!("{LOOP_WGSL}\n{SHADER_BODY}")
}
const STRINGS: usize = 230;
const BLOCKS: usize = STRINGS + 4;

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    pub speed: f32,
    pub tension: f32,
    pub memory: f32,
    pub audio: f32,
    pub amplitude: f32,
    pub mode: f32,
    pub gauge: f32,
    pub swing: f32,
    pub strum: f32,
    pub glow: f32,
    pub color: [f32; 3],
    pub conduct: Conduct,
    pub bands: [f32; 2],
    /// Smooth music from the app (`audioMotion`); stands in for `bands` while active.
    pub motion: super::kinetic::AudioMotion,
    /// The surface finish (layer::Finish): left out, the scene keeps its own.
    pub finish: super::layer::Finish,
}

struct Strikes {
    previous: [Option<f32>; 5],
    notes: [[f32; 4]; STRINGS],
}
impl Default for Strikes {
    fn default() -> Self {
        Self {
            previous: [None; 5],
            notes: [[0.; 4]; STRINGS],
        }
    }
}
impl Strikes {
    // Store strike times on the unscaled transport clock. After the
    // tail dies the upload becomes constant again, even at zero speed.
    fn write_ages(&self, now: f32, out: &mut [[f32; 4]]) {
        for (dst, &[start, height, strength, direction]) in out.iter_mut().zip(&self.notes) {
            let age = (now - start).max(0.);
            *dst = if strength > 0. && age < 4. {
                [age, height, strength, direction]
            } else {
                [0.; 4]
            };
        }
    }
    /// Pluck string `k` (0 = far left) on the transport clock.
    fn pluck(&mut self, k: usize, height: f32, strength: f32, t: f32) {
        if let Some(note) = self.notes.get_mut(k) {
            *note = [t, height.clamp(0.04, 0.96), strength, 1.];
        }
    }
    fn stroke(&mut self, finger: usize, x: f32, height: f32, strength: f32, t: f32) {
        let prior = self.previous[finger].replace(x);
        let a = prior.unwrap_or(x);
        if prior.is_some() && (x - a).abs() < 0.0001 {
            return;
        }
        for (k, note) in self.notes.iter_mut().enumerate() {
            let sx = (k / 46) as f32 * 0.7 - 1.4 + ((k % 46) as f32 / 45. - 0.5) * 0.614;
            if sx >= a.min(x) - 0.012 && sx <= a.max(x) + 0.012 {
                *note = [
                    t,
                    height.clamp(0.04, 0.96),
                    strength,
                    if x >= a { 1. } else { -1. },
                ];
            }
        }
    }
}

pub(super) struct Loom {
    pub strings: KineticMesh<230, 96, 9, BLOCKS>,
    pub brass: KineticMesh<24, 96, 32, BLOCKS>,
    history: AsymmetricMemory,
    strikes: Strikes,
    last: Option<f32>,
    /// Notes sounding last frame (MIDI numbers), so each new one plucks once.
    sounding: Vec<u8>,
}

/// The string a MIDI note plucks: C2 (36) at the far left bay to C7 (96) at the far right.
fn string_for_note(midi: u8) -> usize {
    let x = ((f32::from(midi) - 36.) / 60.).clamp(0., 1.);
    (x * (STRINGS - 1) as f32).round() as usize
}

/// Notes in `notes` loud enough to sound, as MIDI numbers.
fn sounding_notes(notes: &[[f32; 2]; 4]) -> Vec<u8> {
    let mut out: Vec<u8> = notes
        .iter()
        .filter(|[_, energy]| *energy > 0.15)
        .map(|[pitch, _]| (pitch * 127.).round().clamp(0., 127.) as u8)
        .collect();
    out.sort_unstable();
    out.dedup();
    out
}
impl Loom {
    pub fn new(device: &wgpu::Device) -> Self {
        let src = shader_source();
        Self {
            strings: KineticMesh::new(device, &src),
            brass: KineticMesh::new(device, &src),
            history: Default::default(),
            strikes: Default::default(),
            last: None,
            sounding: Vec::new(),
        }
    }
    pub fn update(
        &mut self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        p: &Settings,
        t: f32,
        loop_period: f32,
    ) -> ([f32; 3], [f32; 3]) {
        if self
            .last
            .is_some_and(|last| !(0.0..=0.5).contains(&(t - last)))
        {
            self.strikes = Strikes::default();
        }
        self.last = Some(t);
        let pressure = (p.tension + p.audio * p.bands[0] + p.conduct.shake).clamp(0., 1.);
        let motion = self.history.advance_loop(
            t,
            p.speed,
            pressure,
            (p.audio * p.bands[1]).clamp(0., 1.),
            p.memory,
            0.35,
            loop_period,
        );
        let phase = motion[0];
        let phase_period = if loop_period > 0.0 && p.speed > 0.0 {
            loop_period * p.speed
        } else {
            0.0
        };
        for (i, [x, y, _, force]) in p.conduct.forces.iter().copied().enumerate() {
            if force > 0. {
                self.strikes.stroke(i, x, y, force, t)
            } else {
                self.strikes.previous[i] = None
            }
        }
        // Smooth music with notes: every note that starts plucks its own
        // string, so a chord rings several strings at once.
        if p.motion.active {
            let now = sounding_notes(&p.motion.notes);
            for &[pitch, energy] in &p.motion.notes {
                let midi = (pitch * 127.).round().clamp(0., 127.) as u8;
                if energy > 0.15 && now.contains(&midi) && !self.sounding.contains(&midi) {
                    self.strikes.pluck(string_for_note(midi), 0.5, energy.max(0.4), t);
                }
            }
            self.sounding = now;
        } else {
            self.sounding.clear();
        }
        if self.strikes.previous[4].is_none() {
            self.strikes.previous[4] = Some(p.strum * 1.75);
        }
        self.strikes.stroke(4, p.strum * 1.75, 0.43, 1., t);
        let swing_w = super::loop_freq(1.27, phase_period);
        let a = p.swing * (phase * swing_w).sin();
        let lamp = [a.sin() * 1.67, 2.52 - a.cos() * 1.67, 0.48];
        let mut data = [[0.; 4]; BLOCKS];
        data[0] = motion;
        data[1] = [p.amplitude, p.mode, p.gauge, 0.];
        data[2] = [p.color[0], p.color[1], p.color[2], p.glow];
        data[3] = [lamp[0], lamp[1], lamp[2], phase_period];
        self.strikes.write_ages(t, &mut data[4..]);
        self.strings.dispatch(queue, encoder, 230, data);
        // Only the lamp pose and gimbal phase affect the brass.
        data[4..].fill([0.; 4]);
        data[0] = [phase, 0., 0., 0.];
        data[1][3] = 1.;
        self.brass.dispatch(queue, encoder, 24, data);
        let trail = p.swing * (phase * swing_w - 0.38).sin();
        let aim = [0.86 * trail.sin(), 0.88 + 0.23 * trail.sin().powi(2), -0.36];
        (lamp, aim)
    }
}

#[test]
fn loom_weave_and_strum() {
    let src = shader_source();
    let module = naga::front::wgsl::parse_str(&src)
        .unwrap_or_else(|e| panic!("{}", e.emit_to_string(&src)));
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::empty(),
    )
    .validate(&module)
    .unwrap();
    let mut s = Strikes::default();
    s.stroke(0, -1.75, 0.5, 1., 1.);
    s.stroke(0, 1.75, 0.5, 1., 2.);
    assert!(s.notes.iter().all(|n| n[0] == 2.));
    s.stroke(0, 1.75, 0.5, 1., 3.);
    assert!(s.notes.iter().all(|n| n[0] == 2.));
}

#[test]
fn loom_notes_pluck_their_own_strings() {
    assert_eq!(string_for_note(36), 0);
    assert_eq!(string_for_note(96), STRINGS - 1);
    assert_eq!(string_for_note(20), 0);
    assert!(string_for_note(60) > string_for_note(48));
    let chord = [[60. / 127., 0.8], [64. / 127., 0.7], [67. / 127., 0.6], [0., 0.]];
    assert_eq!(sounding_notes(&chord), vec![60, 64, 67]);
    let mut s = Strikes::default();
    for midi in sounding_notes(&chord) {
        s.pluck(string_for_note(midi), 0.5, 0.8, 3.);
    }
    assert_eq!(s.notes.iter().filter(|n| n[0] == 3.).count(), 3);
}

#[test]
fn loom_strum_ages_while_motion_is_stopped() {
    let mut strikes = Strikes::default();
    strikes.stroke(0, 0., 0.5, 1., 12.);
    let mut out = [[0.; 4]; STRINGS];
    strikes.write_ages(12.125, &mut out);
    assert!(out.iter().any(|n| n[0] == 0.125 && n[2] > 0.));
    strikes.write_ages(16., &mut out);
    assert!(out.iter().all(|n| *n == [0.; 4]));
}
