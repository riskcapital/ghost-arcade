//! A projected articulated figure. Evaluate the gait once per frame. The swarm
//! and the final optical matte use exactly the same tapered segments.
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub(crate) struct Figure {
    pub white: bool,
    pub height: f32,
    pub build: f32,
    pub shoulders: f32,
    pub hips: f32,
    pub gait: u32,
    pub pace: f32,
    pub x: f32,
    pub wake: f32,
}

#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
#[repr(C)]
pub(crate) struct Pose {
    // signed height (positive for paper), x offset, wake, segment count
    settings: [f32; 4],
    ends: [[f32; 4]; 48],
}

impl Figure {
    pub fn pose(self, time: f32) -> Pose {
        let mut pose = Pose::default();
        let mut count = 0;
        let mut add = |a: [f32; 2], b: [f32; 2], r: f32, s: f32| {
            pose.ends[2 * count] = [a[0], a[1], r, 0.];
            pose.ends[2 * count + 1] = [b[0], b[1], s, 0.];
            count += 1;
        };
        let run = self.gait == 2;
        let idle = self.gait == 0;
        let phase = time
            * self.pace
            * if idle {
                1.7
            } else if run {
                9.6
            } else {
                5.5
            };
        let breath = phase.sin();
        let bounce = if idle {
            0.007 * breath
        } else {
            phase.sin().powi(2) * if run { 0.053 } else { 0.021 }
        };
        let lean = if idle {
            0.012 * breath
        } else if run {
            0.073
        } else {
            0.021
        };
        let width = self.build;
        let hip = 0.047 * self.hips;
        let shoulder = 0.088 * self.shoulders;
        let y = 0.485 + bounce;
        let chest = [lean, y + 0.233];
        let neck = [lean * 1.13, y + 0.315];
        add(
            [0., y],
            [lean * 0.43, y + 0.106],
            0.074 * width * self.hips,
            0.063 * width,
        );
        add(
            [lean * 0.43, y + 0.106],
            chest,
            0.063 * width,
            0.094 * width,
        );
        add(chest, neck, 0.056 * width, 0.031);
        add(neck, [neck[0], y + 0.391], 0.031, 0.033);
        let head = neck[0] + if idle { 0.0 } else { 0.025 };
        add([head, y + 0.386], [head, y + 0.438], 0.048, 0.058);
        if !idle {
            add(
                [head + 0.035, y + 0.41],
                [head + 0.063, y + 0.392],
                0.021,
                0.009,
            );
        }
        for side in [-1.0, 1.0] {
            let swing = side * breath;
            let lift = if idle {
                0.0
            } else {
                (phase.cos() * side).max(0.0) * if run { 0.19 } else { 0.076 }
            };
            let stride = if idle {
                0.079 * side
            } else {
                swing * if run { 0.31 } else { 0.21 }
            };
            let ankle = [stride, 0.047 + lift];
            let root = [hip * side, y];
            // Two-link inverse kinematics, knees bend forward in profile.
            let dx = ankle[0] - root[0];
            let dy = ankle[1] - root[1];
            let len = dx.hypot(dy).max(0.001);
            let bend = if idle {
                0.0
            } else {
                (0.242_f32.powi(2) - len * len * 0.25).max(0.).sqrt()
            };
            let knee = [
                root[0] + dx * 0.5 - dy / len * bend,
                y + dy * 0.5 + dx / len * bend,
            ];
            add(root, knee, 0.056 * width, 0.032 * width);
            add(knee, ankle, 0.035 * width, 0.018 * width);
            add(
                ankle,
                [
                    stride + if idle { side * 0.031 } else { 0.072 },
                    0.021 + lift,
                ],
                0.022,
                0.017,
            );
            let arm = [lean + side * shoulder, y + 0.258];
            add(chest, arm, 0.073 * width, 0.041 * width);
            let elbow = [
                arm[0]
                    + if idle {
                        side * 0.044
                    } else {
                        -swing * 0.13 - 0.043
                    },
                arm[1] - 0.151,
            ];
            let hand = if idle {
                [elbow[0] + side * 0.021, elbow[1] - 0.174]
            } else {
                let angle = if run {
                    1.12 - swing * 0.94
                } else {
                    0.34 - swing * 0.46
                };
                [
                    elbow[0] + 0.175 * angle.sin(),
                    elbow[1] - 0.175 * angle.cos(),
                ]
            };
            add(arm, elbow, 0.037 * width, 0.025 * width);
            add(elbow, hand, 0.026 * width, 0.016 * width);
            add(
                hand,
                [hand[0] + (hand[0] - elbow[0]) * 0.23, hand[1] - 0.036],
                0.019,
                0.015,
            );
        }
        pose.settings = [
            if self.white {
                self.height
            } else {
                -self.height
            },
            self.x,
            self.wake,
            count as f32,
        ];
        pose
    }
}

#[test]
fn gait_is_finite_and_reproducible() {
    for gait in 0..3 {
        let f = Figure {
            gait,
            height: 0.8,
            pace: 1.,
            build: 1.,
            hips: 1.,
            shoulders: 1.,
            ..Default::default()
        };
        for i in 0..100 {
            let p = f.pose(i as f32 * 0.07);
            assert!(p.ends.iter().flatten().all(|x| x.is_finite()));
            assert_eq!(p.settings[3], if gait == 0 { 19. } else { 20. });
        }
        assert_ne!(f.pose(0.).ends, f.pose(0.3).ends);
        assert_eq!(f.pose(1.).ends, Figure { white: true, ..f }.pose(1.).ends);
    }
}

impl Default for Pose {
    fn default() -> Self {
        Self {
            settings: [0.; 4],
            ends: [[0.; 4]; 48],
        }
    }
}

#[cfg(test)]
pub(super) fn validate(source: String) {
    let module = naga::front::wgsl::parse_str(&source)
        .unwrap_or_else(|e| panic!("{}", e.emit_to_string(&source)));
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::all(),
    )
    .validate(&module)
    .unwrap();
}
