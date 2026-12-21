//! The particle field as a forge layer producer (`kind: "particleField"`).
//!
//! The description is `FieldSpec` key for key (camelCase), plus what can't
//! change without rebuilding the field: how many particles each render mode
//! takes, the point set they start on (and morph to), and how they are dyed.
//! Apparition Studio's particle nodes write it; `FieldLayer` keeps one live
//! field per producer, rebuilt only when that structure changes.

use super::camera::{Vec3, cross, normalize, sub};
use super::particle_field::{FieldInit, FieldSpec, ParticleField, Rng, Shape, matched_assignment, pack_color, sample_mesh, sample_sdf};
use serde_json::Value;

fn num(v: &Value, key: &str, lo: f32, hi: f32, fallback: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(fallback, |x| x.clamp(lo, hi))
}

fn vec4(v: &Value, key: &str, fallback: [f32; 4]) -> [f32; 4] {
    // A partial vector keeps the default where an entry is missing or null.
    let mut out = fallback;
    if let Some(a) = v.get(key).and_then(Value::as_array) {
        for (k, x) in a.iter().take(4).enumerate() {
            if let Some(x) = x.as_f64().map(|x| x as f32).filter(|x| x.is_finite()) {
                out[k] = x.clamp(-1e5, 1e5);
            }
        }
    }
    out
}

fn vec3(v: &Value, key: &str, fallback: Vec3) -> Vec3 {
    let a = vec4(v, key, [fallback[0], fallback[1], fallback[2], 0.0]);
    [a[0], a[1], a[2]]
}

fn shape(v: Option<&str>, fallback: Shape) -> Shape {
    match v {
        Some("cube") => Shape::Cube,
        Some("octahedron") => Shape::Octahedron,
        Some("icosahedron") => Shape::Icosahedron,
        Some("tetrahedron") => Shape::Tetrahedron,
        _ => fallback,
    }
}

/// A point set: what particles start on, or morph to.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct PointSet {
    /// ball, shell, ring, knot, knotSkin, sheet, funnel, cloud, gyroid, column, text, picture.
    pub(crate) kind: String,
    pub(crate) size: f32,
    pub(crate) center: Vec3,
    pub(crate) jitter: f32,
    pub(crate) text: String,
    /// A count the set is built from (galaxy arms, lattice sites a side,
    /// wells) and a second shape setting (galaxy tilt).
    pub(crate) n: f32,
    pub(crate) m: f32,
}

impl PointSet {
    fn parse(v: &Value) -> Option<Self> {
        let kind = v.get("shape").and_then(Value::as_str)?.to_string();
        Some(Self {
            kind,
            size: num(v, "size", 0.05, 20.0, 1.0),
            center: vec3(v, "center", [0.0, 1.6, 0.0]),
            jitter: num(v, "jitter", 0.0, 2.0, 0.0),
            text: v.get("text").and_then(Value::as_str).unwrap_or("").chars().take(24).collect(),
            n: num(v, "n", 1.0, 128.0, 4.0),
            m: num(v, "m", -4.0, 4.0, 0.0),
        })
    }

    /// `n` points (and for a picture, their uv in xy).
    pub(crate) fn points(&self, n: usize, rng: &mut Rng) -> Vec<Vec3> {
        let s = self.size;
        let c = self.center;
        let at = |p: Vec3| [c[0] + p[0] * s, c[1] + p[1] * s, c[2] + p[2] * s];
        let mut pts: Vec<Vec3> = match self.kind.as_str() {
            "induction" | "corona" | "reconnection" | "fanVault" | "selvage" | "throat" => (0..n)
                .map(|_| at(super::particle_forms::sample(&self.kind, rng.next(), rng.next(), rng.next())))
                .collect(),
            "shell" => (0..n).map(|_| { let b = rng.ball(); let l = (b[0] * b[0] + b[1] * b[1] + b[2] * b[2]).sqrt().max(1e-4); at([b[0] / l, b[1] / l, b[2] / l]) }).collect(),
            "ring" => (0..n).map(|_| { let a = rng.range(0.0, std::f32::consts::TAU); let b = rng.ball(); at([a.cos() + b[0] * 0.08, b[1] * 0.08, a.sin() + b[2] * 0.08]) }).collect(),
            "knot" => {
                let (v, i) = torus_knot(3.0, 2.0, 0.55, 400, 48);
                sample_mesh(&v, &i, n, rng).into_iter().map(|p| at([p[0] / 3.0, p[1] / 3.0, p[2] / 3.0])).collect()
            }
            "knotSkin" => {
                let (v, i) = torus_knot(2.0, 3.0, 0.42, 300, 24);
                sample_mesh(&v, &i, n, rng).into_iter().map(|p| at([p[0] / 3.0, p[1] / 3.0, p[2] / 3.0])).collect()
            }
            "sheet" => sheet(n, rng).into_iter().map(at).collect(),
            "funnel" => (0..n).map(|_| {
                let a = rng.range(0.0, std::f32::consts::TAU);
                let y = rng.range(-0.5, 0.5);
                let r = 0.2 + 0.45 * (y + 0.5) + rng.range(-0.05, 0.05);
                at([a.cos() * r, y, a.sin() * r])
            }).collect(),
            "cloud" => {
                let blobs = [([-0.27, -0.17, 0.07], 0.48), ([0.3, 0.23, -0.07], 0.44), ([0.07, -0.4, -0.2], 0.37), ([-0.1, 0.4, 0.17], 0.3), ([0.57, -0.23, 0.13], 0.28)];
                let sdf = |p: Vec3| {
                    let mut d = f32::MAX;
                    for (b, r) in blobs {
                        let q = [p[0] - b[0], p[1] - b[1], p[2] - b[2]];
                        d = d.min((q[0] * q[0] + q[1] * q[1] + q[2] * q[2]).sqrt() - r);
                    }
                    d + 0.08 * ((p[0] * 7.5).sin() * (p[1] * 6.4).cos() + (p[2] * 9.1 + p[0] * 3.0).sin()) * 0.5
                };
                sample_sdf(sdf, [0.0; 3], 1.0, -1.0, n, rng).into_iter().map(at).collect()
            }
            "gyroid" => {
                let sdf = |p: Vec3| {
                    let k = 4.2;
                    let g = ((p[0] * k).sin() * (p[1] * k).cos() + (p[1] * k).sin() * (p[2] * k).cos() + (p[2] * k).sin() * (p[0] * k).cos()) / k;
                    g.abs().max((p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt() - 1.0) - 0.012
                };
                sample_sdf(sdf, [0.0; 3], 1.0, 0.02, n, rng).into_iter().map(at).collect()
            }
            "column" => (0..n).map(|_| {
                let h = rng.next();
                let b = rng.ball();
                let r = 0.2 + 0.5 * h * h;
                let tw = h * 5.0;
                let (x, z) = (b[0] * r, b[2] * r);
                at([x * tw.cos() - z * tw.sin(), h * 2.0 - 1.0 + b[1] * 0.1, x * tw.sin() + z * tw.cos()])
            }).collect(),
            "text" => text_points(&self.text, n, rng).into_iter().map(at).collect(),
            // Spiral arms (particle k on arm k % arms), thinner at the rim.
            "galaxy" => {
                let arms = (self.n.round() as usize).max(1);
                (0..n).map(|k| {
                    let radius = rng.next().sqrt() * 0.95;
                    let theta = (k % arms) as f32 / arms as f32 * std::f32::consts::TAU + radius * 3.0 + (rng.next() - 0.5) * 0.4;
                    let (x, z) = (theta.cos() * radius, theta.sin() * radius);
                    let y = (rng.next() - 0.5) * 0.04 * (1.0 - radius) + self.m * x * 0.1;
                    at([x, y, z])
                }).collect()
            }
            // A cubic lattice `n` sites a side, `size` across; particle k on site k.
            "lattice" => {
                let side = (self.n.round() as usize).max(2);
                (0..n).map(|k| {
                    let (ix, iy, iz) = (k % side, (k / side) % side, (k / (side * side)) % side);
                    let f = |i: usize| i as f32 / side as f32 - 0.5;
                    at([f(ix), f(iy), f(iz)])
                }).collect()
            }
            // A cloud round `n` wells on a ring (particle k round well k % n).
            "wells" => {
                let wells = (self.n.round() as usize).clamp(1, 8);
                (0..n).map(|k| {
                    let phase = (k % wells) as f32 / wells as f32 * std::f32::consts::TAU;
                    let shell = rng.next().powf(0.55) * 0.9 + 0.08;
                    let theta = rng.next() * std::f32::consts::TAU;
                    let phi = (rng.next() * 2.0 - 1.0).acos();
                    let lift = rng.next() - 0.5;
                    at([phase.cos() * 0.45 + phi.sin() * theta.cos() * shell, lift * 0.75 + phi.cos() * shell * 0.35, phase.sin() * 0.45 + phi.sin() * theta.sin() * shell])
                }).collect()
            }
            // `n` emitters on a ring `size` across (particle k at emitter k % n):
            // where an emitter field (emit mode 5) is born, with `jitter` about each.
            "emitters" => {
                let count = (self.n.round() as usize).clamp(1, 8);
                (0..n).map(|k| {
                    let a = if count > 1 { (k % count) as f32 / count as f32 * std::f32::consts::TAU } else { 0.0 };
                    at([a.cos(), 0.0, a.sin()])
                }).collect()
            }
            // Uv over the picture; the field lays it out on its plane.
            "picture" => (0..n).map(|_| [rng.next(), rng.next(), 0.0]).collect(),
            _ => (0..n).map(|_| at(rng.ball())).collect(),
        };
        if self.jitter > 0.0 && self.kind != "picture" {
            for p in &mut pts {
                let j = rng.ball();
                for k in 0..3 {
                    p[k] += j[k] * self.jitter;
                }
            }
        }
        pts
    }
}

/// A long sheet whose cross-direction half turns over along its length,
/// folding over itself (a murmuration rolling), about 2 units long.
fn sheet(n: usize, rng: &mut Rng) -> Vec<Vec3> {
    let curve = |u: f32| {
        let a = std::f32::consts::PI * (u - 0.5);
        [a.sin(), 0.26 * (std::f32::consts::TAU * u * 0.8).sin(), -0.48 * (1.6 * a).cos()]
    };
    (0..n)
        .map(|_| {
            let u = rng.next();
            let v = rng.range(-1.0, 1.0);
            let c = curve(u);
            let d = curve((u + 0.005).min(1.0));
            let t = normalize(sub(d, c));
            let side = normalize(cross(t, [0.0, 1.0, 0.0]));
            let up = cross(side, t);
            // The fold: a full turn over the length, tightest in the middle.
            let twist = std::f32::consts::PI * (1.35 * u + 0.35 * (std::f32::consts::PI * u).sin());
            let width = 0.12 + 0.3 * (std::f32::consts::PI * u).sin().powf(0.6);
            let across: Vec3 = std::array::from_fn(|k| side[k] * twist.cos() + up[k] * twist.sin());
            let normal: Vec3 = std::array::from_fn(|k| up[k] * twist.cos() - side[k] * twist.sin());
            let thick = (1.0 - v.abs()).sqrt() * 0.035 * rng.range(-1.0, 1.0);
            std::array::from_fn(|k| c[k] + across[k] * v * width + normal[k] * thick)
        })
        .collect()
}

/// Points in the 5x7 glyphs of `text`, centred, one unit wide.
fn text_points(text: &str, n: usize, rng: &mut Rng) -> Vec<Vec3> {
    let chars: Vec<char> = if text.trim().is_empty() { "GHOST".chars().collect() } else { text.chars().collect() };
    let mut cells = Vec::new();
    for (ci, ch) in chars.iter().enumerate() {
        let g = super::glyph(*ch);
        for (row, bits) in g.iter().enumerate() {
            for col in 0..5 {
                if bits & (0x10 >> col) != 0 {
                    cells.push((ci * 6 + col, row));
                }
            }
        }
    }
    if cells.is_empty() {
        return (0..n).map(|_| rng.ball()).collect();
    }
    let width = (chars.len() * 6) as f32;
    (0..n)
        .map(|_| {
            let (x, y) = cells[(rng.next() * cells.len() as f32) as usize % cells.len()];
            let px = (x as f32 + rng.next()) / width - 0.5;
            let py = (3.5 - (y as f32 + rng.next())) / width;
            [px * 2.0, py * 2.0, rng.range(-0.04, 0.04)]
        })
        .collect()
}

pub(crate) fn torus_knot(p: f32, q: f32, tube: f32, segments: usize, sides: usize) -> (Vec<super::gbuffer::Vertex>, Vec<u32>) {
    let curve = |t: f32| {
        let r = 2.0 + (q * t).cos();
        [r * (p * t).cos(), r * (p * t).sin(), -(q * t).sin()]
    };
    let tau = std::f32::consts::TAU;
    let tangent_at = |t: f32| normalize(sub(curve(t + 1e-3), curve(t - 1e-3)));
    let mut normal = normalize(cross(tangent_at(0.0), [0.0, 0.0, 1.0]));
    let mut vertices = Vec::with_capacity((segments + 1) * (sides + 1));
    for i in 0..=segments {
        let t = i as f32 / segments as f32 * tau;
        let tangent = tangent_at(t);
        normal = normalize(cross(cross(tangent, normal), tangent));
        let binormal = cross(tangent, normal);
        let c = curve(t);
        for j in 0..=sides {
            let (s, co) = (j as f32 / sides as f32 * tau).sin_cos();
            let nn = [normal[0] * co + binormal[0] * s, normal[1] * co + binormal[1] * s, normal[2] * co + binormal[2] * s];
            vertices.push(super::gbuffer::Vertex::new([c[0] + nn[0] * tube, c[1] + nn[1] * tube, c[2] + nn[2] * tube], nn));
        }
    }
    let row = (sides + 1) as u32;
    let mut indices = Vec::with_capacity(segments * sides * 6);
    for i in 0..segments as u32 {
        for j in 0..sides as u32 {
            let a = i * row + j;
            let b = a + row;
            indices.extend_from_slice(&[a, b, a + 1, a + 1, b, b + 1]);
        }
    }
    (vertices, indices)
}

/// Dye laid on the starting points before the flow takes it: up to three
/// colours in bands by height (marbling), or one colour.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Dye {
    pub(crate) colors: Vec<Vec3>,
    /// Bands per unit height (0: the first colour everywhere).
    pub(crate) bands: f32,
    /// Share of each band given to the first, second (rest: third) colour.
    pub(crate) shares: [f32; 2],
    /// One colour per emitter (emit mode 5): particle k takes colour k % this.
    pub(crate) emitters: u32,
}

/// How many particles each render mode takes, and their sizes.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Modes {
    pub(crate) spheres: u32,
    pub(crate) meshes: u32,
    pub(crate) wires: u32,
    pub(crate) puffs: u32,
    pub(crate) links: u32,
    pub(crate) grains: bool,
    pub(crate) sphere_size: [f32; 2],
    pub(crate) mesh_size: [f32; 2],
    pub(crate) wire_size: [f32; 2],
    pub(crate) link_size: f32,
    pub(crate) grain_size: f32,
}

/// The whole producer.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct FieldDesc {
    pub(crate) spec: FieldSpec,
    pub(crate) start: PointSet,
    pub(crate) morph: Option<PointSet>,
    pub(crate) dye: Option<Dye>,
    pub(crate) modes: Modes,
    pub(crate) seed: u32,
    /// `layer-frame:<id>` (or `input`, the layer's own source): the picture
    /// the field is born from and coloured by.
    pub(crate) picture: Option<String>,
    /// Flocking agents: the first this many join the neighbour grid.
    pub(crate) agents: u32,
    /// A dancer body the particles live on (target mode 4, topology 4;
    /// particle_field_skin.rs), by id.
    pub(crate) skin: Option<String>,
}

impl FieldDesc {
    pub(crate) fn parse(v: &Value) -> Self {
        let d = FieldSpec::default();
        let count = num(v, "count", 1.0, super::particle_field::MAX_PARTICLES as f32, 200_000.0) as u32;
        let m = v.get("modes").cloned().unwrap_or(Value::Null);
        let pair = |key: &str, fallback: [f32; 2]| { let a = vec4(&m, key, [fallback[0], fallback[1], 0.0, 0.0]); [a[0].max(0.0005), a[1].max(a[0]).max(0.0005)] };
        let share = |key: &str| (num(&m, key, 0.0, 1.0, 0.0) * count as f32).round() as u32;
        let modes = Modes {
            spheres: share("spheres"),
            meshes: share("meshes"),
            wires: share("wires"),
            puffs: share("puffs"),
            links: share("links"),
            grains: m.get("grains").and_then(Value::as_bool).unwrap_or(true),
            sphere_size: pair("sphereSize", [0.01, 0.02]),
            mesh_size: pair("meshSize", [0.05, 0.12]),
            wire_size: pair("wireSize", [0.05, 0.14]),
            link_size: num(&m, "linkSize", 0.0005, 0.2, 0.004),
            grain_size: num(&m, "grainSize", 0.0005, 0.05, 0.0018),
        };
        let mut spec = FieldSpec {
            count,
            cell: num(v, "cell", 0.02, 2.0, d.cell),
            volume_center: vec3(v, "volumeCenter", d.volume_center),
            volume_half: num(v, "volumeHalf", 0.2, 20.0, d.volume_half),
            volume_res: num(v, "volumeRes", 16.0, 160.0, d.volume_res as f32) as u32,
            density: num(v, "density", 0.0, 10.0, d.density),
            extinction: num(v, "extinction", 0.0, 100.0, d.extinction),
            occlusion: num(v, "occlusion", 0.0, 10.0, d.occlusion),
            curl: vec4(v, "curl", d.curl),
            drift: vec4(v, "drift", d.drift),
            swirl: vec4(v, "swirl", d.swirl),
            swirl_center: vec4(v, "swirlCenter", d.swirl_center),
            atoms: vec4(v, "atoms", d.atoms),
            atoms2: vec4(v, "atoms2", d.atoms2),
            boids: vec4(v, "boids", d.boids),
            sph: vec4(v, "sph", d.sph),
            phys: vec4(v, "phys", d.phys),
            target: vec4(v, "target", d.target),
            deformation: vec4(v, "deformation", d.deformation),
            target2: vec4(v, "target2", d.target2),
            emit: vec4(v, "emit", d.emit),
            emit_center: vec4(v, "emitCenter", d.emit_center),
            palette: {
                let p = v.get("palette").cloned().unwrap_or(Value::Null);
                std::array::from_fn(|k| vec4(&p, ["a", "b", "c", "d"][k], d.palette[k]))
            },
            look: vec4(v, "look", d.look),
            look2: vec4(v, "look2", d.look2),
            look3: vec4(v, "look3", d.look3),
            sphere: vec4(v, "sphere", d.sphere),
            sphere2: vec4(v, "sphere2", d.sphere2),
            mesh: vec4(v, "mesh", d.mesh),
            mesh2: vec4(v, "mesh2", d.mesh2),
            mesh_shape: shape(v.get("meshShape").and_then(Value::as_str), d.mesh_shape),
            wire: vec4(v, "wire", d.wire),
            wire_shape: shape(v.get("wireShape").and_then(Value::as_str), d.wire_shape),
            conn: vec4(v, "conn", d.conn),
            puff: vec4(v, "puff", d.puff),
            puff2: vec4(v, "puff2", d.puff2),
            layer: vec4(v, "layer", d.layer),
            layer2: vec4(v, "layer2", d.layer2),
            trace_distance: num(v, "traceDistance", 0.0, 100.0, d.trace_distance),
            glass_shadow: num(v, "glassShadow", 0.0, 1.0, d.glass_shadow),
            cores: num(v, "cores", 0.0, 4.0, 0.0) as u32,
            core_intensity: num(v, "coreIntensity", 0.0, 100.0, d.core_intensity),
            core_color: vec3(v, "coreColor", d.core_color),
            core_size: num(v, "coreSize", 0.01, 2.0, d.core_size),
            loop_blend: num(v, "loopBlend", 0.02, 0.9, d.loop_blend),
            spark_tint: num(v, "sparkTint", 0.0, 1.0, d.spark_tint),
            nuclei: v.get("nuclei").and_then(Value::as_array).map_or(Vec::new(), |a| {
                a.iter().take(super::particle_field::MAX_NUCLEI).map(|n| {
                    let arr = n.as_array().cloned().unwrap_or_default();
                    std::array::from_fn(|k| arr.get(k).and_then(Value::as_f64).map_or([0.0, 1.6, 0.0, 0.2][k], |x| x as f32))
                }).collect()
            }),
            speed: num(v, "speed", 0.0, 4.0, 1.0),
            motion: super::AudioMotion::parse(v),
            shock_origin: vec3(v, "shockOrigin", d.shock_origin),
            ramp: {
                let r = v.get("ramp").cloned().unwrap_or(Value::Null);
                std::array::from_fn(|k| vec4(&r, ["a", "b", "c", "d", "adjust", "groups"][k], d.ramp[k]))
            },
            spin: vec4(v, "spin", d.spin),
            wells: vec4(v, "wells", d.wells),
            wells2: vec4(v, "wells2", d.wells2),
            chase: vec4(v, "chase", d.chase),
            link_a: vec4(v, "linkNear", d.link_a),
            link_b: vec4(v, "linkFar", d.link_b),
            music_gain: num(v, "musicGain", 0.0, 4.0, d.music_gain),
            shock_gain: num(v, "shockGain", 0.0, 8.0, d.shock_gain),
            ink: std::array::from_fn(|k| vec4(v, ["ink", "ink2", "ink3", "ink4"][k], d.ink[k])),
            soft_half: v.get("softHalf").and_then(Value::as_bool).unwrap_or(false),
            tunnel: {
                let t = vec4(v, "tunnel", d.tunnel);
                [t[0].round().clamp(0.0, 8.0), t[1].clamp(0.05, 64.0), t[2].clamp(-20.0, 20.0), t[3].clamp(0.0, 4.0)]
            },
            tunnel2: {
                let t = vec4(v, "tunnel2", d.tunnel2);
                [t[0].round().clamp(1.0, 8.0), t[1], t[2].clamp(0.0, 8.0), t[3]]
            },
            ..d
        };
        // Ranges: spheres, meshes, wires and puffs in that order from the
        // start; connectors over the first `links`; grains after the rest.
        let mut at = 0u32;
        let mut take = |k: u32| { let r = at.min(count)..(at + k).min(count); at += k; r };
        spec.spheres = take(modes.spheres);
        spec.meshes = take(modes.meshes);
        spec.wires = take(modes.wires);
        spec.soft = take(modes.puffs);
        spec.links = 0..modes.links.min(count);
        if !spec.links.is_empty() {
            // The connector search walks at most two grid cells each way
            // (`connect`), so a cell under half the reach would miss links;
            // grow it to cover the reach this description starts with.
            spec.cell = spec.cell.max(spec.conn[0] * 0.5).min(2.0);
        }
        spec.splat = if modes.grains { spec.soft.end..count } else { 0..0 };
        let agents = num(v, "agents", 0.0, count as f32, 0.0) as u32;
        let traced = spec.sphere2[3] > 0.0 && !spec.spheres.is_empty();
        spec.neighbours = agents.max(spec.links.end).max(if traced { spec.spheres.end } else { 0 });
        let start = v.get("start").and_then(PointSet::parse).unwrap_or(PointSet { kind: "ball".into(), size: 1.0, center: [0.0, 1.6, 0.0], jitter: 0.0, text: String::new(), n: 4.0, m: 0.0 });
        let morph = v.get("morph").and_then(PointSet::parse);
        let dye = v.get("dye").filter(|d| d.is_object()).map(|d| Dye {
            colors: d.get("colors").and_then(Value::as_array).map_or(Vec::new(), |a| {
                a.iter().take(8).filter_map(|c| c.as_array().map(|c| std::array::from_fn(|k| c.get(k).and_then(Value::as_f64).unwrap_or(1.0) as f32))).collect()
            }),
            bands: num(d, "bands", 0.0, 40.0, 0.0),
            shares: { let s = vec4(d, "shares", [0.06, 0.4, 0.0, 0.0]); [s[0], s[1]] },
            emitters: num(d, "emitters", 0.0, 8.0, 0.0) as u32,
        });
        // A layer's frame, or `input`: the layer's own picked source (a Specter's media).
        let picture = v.get("pictureSource").and_then(Value::as_str).filter(|s| s.starts_with("layer-frame:") || *s == "input").map(str::to_string);
        let skin = v.get("skin").and_then(Value::as_str).filter(|id| super::particle_field_skin::body(id).is_some()).map(str::to_string);
        Self { spec, start, morph, dye, modes, seed: num(v, "seed", 0.0, 1e9, 1.0) as u32, picture, agents, skin }
    }

    /// What can't change without rebuilding the field.
    ///
    /// Live values must stay out of it, or a moving hand rebuilds the whole
    /// field (and its buffers) every frame: the picture plane (`layer`,
    /// `layer2.x`) is only laid out at the start for a picture field (target
    /// mode 3; elsewhere `layer` carries a palm's velocity), and a field drawn
    /// to tracked joints (mode 4) respawns onto them, never onto its start,
    /// so where it started can follow the hands.
    pub(crate) fn structure(&self) -> String {
        let s = &self.spec;
        let picture = (2.5..3.5).contains(&s.target[0]);
        let tracked = (3.5..4.5).contains(&s.target[0]);
        let plane = if picture { format!("{:?}|{:?}", s.layer, s.layer2[0]) } else { String::new() };
        let start = if tracked {
            let p = &self.start;
            format!("{}|{:?}|{:?}|{}", p.kind, p.size, p.jitter, p.text)
        } else {
            format!("{:?}", self.start)
        };
        format!(
            "{}|{:?}|{}|{:?}|{:?}|{:?}|{}|{:?}|{:?}|{}|{}|{}|{}|{}|{:?}",
            s.count, self.modes, s.neighbours, s.volume_res, s.mesh_shape, s.wire_shape, start, self.morph, self.dye, self.seed,
            s.target[0], s.conn[1], plane, s.cell, self.skin,
        )
    }

    /// The starting state: positions, the two target sets and the dye.
    pub(crate) fn init(&self) -> FieldInit {
        let s = &self.spec;
        let n = s.count as usize;
        let mut rng = Rng(0x9e37_79b9_7f4a_7c15 ^ (u64::from(self.seed) << 17 | 1));
        let start = self.start.points(n, &mut rng);
        let picture = (2.5..3.5).contains(&s.target[0]);
        let morph: Option<Vec<Vec3>> = self.morph.as_ref().map(|m| {
            let target = m.points(n, &mut rng);
            let src: Vec<Vec3> = if picture { start.iter().map(|t| [(t[0] - 0.5) * s.layer[3], (0.5 - t[1]) * s.layer2[0], 0.0]).collect() } else { start.clone() };
            let perm = matched_assignment(&src, &target, &[0, 1, 2]);
            perm.iter().map(|&j| target[j]).collect()
        });
        let size_of = |i: u32, rng: &mut Rng| {
            let m = &self.modes;
            let r = |range: [f32; 2], rng: &mut Rng| rng.range(range[0], range[1]);
            if s.spheres.contains(&i) { r(m.sphere_size, rng) }
            else if s.meshes.contains(&i) { r(m.mesh_size, rng) }
            else if s.wires.contains(&i) { r(m.wire_size, rng) }
            else if s.soft.contains(&i) { 1.0 }
            else if s.links.contains(&i) { m.link_size }
            else { m.grain_size }
        };
        let colors = self.dye.as_ref().map(|d| d.colors.clone()).unwrap_or_default();
        let mut init = FieldInit::default();
        init.pos.reserve(n);
        for (k, p) in start.iter().enumerate() {
            let size = size_of(k as u32, &mut rng);
            let order = rng.next();
            let place = if picture {
                [s.layer[0] + (p[0] - 0.5) * s.layer[3], s.layer[1] + (0.5 - p[1]) * s.layer2[0], s.layer[2]]
            } else {
                *p
            };
            init.pos.push([place[0], place[1], place[2], size]);
            // With a lifetime, ages start spread over it: a steady stream, not one wave.
            let age = if s.emit[0] > 0.5 { rng.next() * s.emit[2] } else { 0.0 };
            init.vel.push([0.0, 0.0, 0.0, age]);
            init.home.push([p[0], p[1], p[2], order]);
            let goal = morph.as_ref().map_or(*p, |m| m[k]);
            let color = match (&self.dye, colors.len()) {
                (Some(d), c) if d.emitters > 0 && c > 0 => colors[k % (d.emitters as usize).min(c)],
                (Some(d), 3) if d.bands > 0.0 => {
                    let band = ((p[1] - self.start.center[1]) * d.bands + (p[0] * 3.0).sin() * 0.8 + (p[2] * 2.3).cos() * 0.6).rem_euclid(1.0);
                    if band < d.shares[0] { colors[0] } else if band < d.shares[0] + d.shares[1] { colors[1] } else { colors[2] }
                }
                (_, c) if c > 0 => colors[0],
                _ => [1.0, 1.0, 1.0],
            };
            init.home_b.push([goal[0], goal[1], goal[2], pack_color(color)]);
        }
        // A dancer body: each particle's rest place on the skin and its bones
        // (home: xyz + packed bones; home_b: the first two weights, colour kept).
        if let Some(body) = self.skin.as_deref().and_then(super::particle_field_skin::body) {
            let mut srng = Rng(0x5eed_b0d1_u64 ^ u64::from(self.seed));
            for k in 0..init.home.len() {
                let s = body.sample(&mut srng, 0.03);
                init.home[k] = [s.pos[0], s.pos[1], s.pos[2], s.bones];
                let colour = init.home_b[k][3];
                init.home_b[k] = [s.weights[0], s.weights[1], 0.0, colour];
            }
        }
        init
    }
}

/// The live fields of one forge layer.
#[derive(Default)]
pub(crate) struct FieldLayer {
    fields: Vec<(String, ParticleField, Option<f32>)>,
    pub(crate) last_time: Option<f32>,
}

impl FieldLayer {
    /// Keep one field per description (rebuilt on a change of structure),
    /// upload this frame's settings and advance them to `time`. A loop
    /// period starts an exact loop from the current state; a jump back in
    /// time (a seek, a restart) rebuilds from the start.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn update(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        pass: &super::particle_field::FieldPass,
        descs: &[&FieldDesc],
        time: f32,
        loop_period: f32,
        picture: Option<(&wgpu::TextureView, [f32; 4])>,
    ) {
        let rewind = self.last_time.is_some_and(|t| time < t - 1e-3);
        let dt = self.last_time.map_or(1.0 / 60.0, |t| (time - t).clamp(0.0, 0.1));
        self.last_time = Some(time);
        self.fields.truncate(descs.len());
        for (i, desc) in descs.iter().enumerate() {
            let key = desc.structure();
            let stale = rewind || self.fields.get(i).is_none_or(|(k, _, _)| *k != key);
            if stale {
                let field = ParticleField::new(device, queue, pass, desc.spec.clone(), desc.init());
                let entry = (key, field, None);
                if i < self.fields.len() { self.fields[i] = entry; } else { self.fields.push(entry); }
            }
            let (_, field, looped) = &mut self.fields[i];
            let keep_time = field.time;
            let ranges = (field.spec.splat.clone(), field.spec.spheres.clone(), field.spec.meshes.clone(), field.spec.wires.clone(), field.spec.soft.clone(), field.spec.links.clone(), field.spec.neighbours, field.spec.count, field.spec.volume_res);
            field.spec = desc.spec.clone();
            (field.spec.splat, field.spec.spheres, field.spec.meshes, field.spec.wires, field.spec.soft, field.spec.links, field.spec.neighbours, field.spec.count, field.spec.volume_res) = ranges;
            field.time = keep_time;
            if (2.5..3.5).contains(&desc.spec.target[0]) {
                field.set_layer_rect(device, pass, picture.map(|(view, _)| view), picture.map_or([0.0, 0.0, 1.0, 1.0], |(_, r)| r));
            }
            if loop_period > 0.0 && *looped != Some(loop_period) {
                field.mark_loop_start(encoder, loop_period);
                *looped = Some(loop_period);
            } else if loop_period <= 0.0 && looped.is_some() {
                field.mark_loop_start(encoder, 0.0);
                *looped = None;
            }
            field.update(queue, dt);
        }
    }

    pub(crate) fn fields(&self) -> impl Iterator<Item = &ParticleField> {
        self.fields.iter().map(|(_, f, _)| f)
    }

    pub(crate) fn memory_bytes(&self) -> u64 {
        self.fields.iter().map(|(_, f, _)| f.memory_bytes()).sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_description_maps_onto_the_spec_and_ranges() {
        let v = serde_json::json!({
            "kind": "particleField", "count": 1000, "curl": [0.4, null, 0.2],
            "modes": { "spheres": 0.1, "links": 0.3, "grains": true },
            "sphere2": [1.5, 0, 0, 6], "start": { "shape": "knot", "size": 1.2 },
            "dye": { "colors": [[1, 0, 0], [0, 0, 1], [1, 1, 1]], "bands": 6 },
        });
        let d = FieldDesc::parse(&v);
        assert_eq!(d.spec.count, 1000);
        assert_eq!(d.spec.curl[0], 0.4);
        assert_eq!(d.spec.curl[1], FieldSpec::default().curl[1]);
        assert_eq!(d.spec.spheres, 0..100);
        assert_eq!(d.spec.links, 0..300);
        assert_eq!(d.spec.splat, 100..1000);
        assert_eq!(d.spec.neighbours, 300);
        let init = d.init();
        assert_eq!(init.pos.len(), 1000);
        assert!(init.pos[0][3] >= 0.01 && init.pos[999][3] < 0.01);
    }

    #[test]
    fn a_skeleton_keeps_every_tracked_joint_and_is_no_picture() {
        // Two hands: two palms and 21 landmarks each (apparitionFx.ts `handJoints`).
        let joints: Vec<Value> = (0..44).map(|k| serde_json::json!([k as f32 * 0.01, 1.6, 0.0, 0.03])).collect();
        let v = serde_json::json!({ "count": 2000, "target": [4, 8, 1, 1], "target2": [3, 1, 0, 0.5], "nuclei": joints });
        let d = FieldDesc::parse(&v);
        assert_eq!(d.spec.nuclei.len(), 44);
        assert!((d.spec.nuclei[43][0] - 0.43).abs() < 1e-5);
        assert_eq!(d.spec.target[0], 4.0);
        // Not laid out flat on a picture plane: starts in its ball.
        let init = d.init();
        assert!(init.pos.iter().filter(|p| p[2].abs() > 1e-3).count() > 1900);
        let too_many: Vec<Value> = (0..60).map(|_| serde_json::json!([0, 0, 0, 0.1])).collect();
        assert_eq!(FieldDesc::parse(&serde_json::json!({ "nuclei": too_many })).spec.nuclei.len(), super::super::particle_field::MAX_NUCLEI);
    }

    #[test]
    fn connector_reach_grows_the_grid_cell() {
        let wide = serde_json::json!({ "kind": "particleField", "count": 1000, "cell": 0.02, "conn": [1.0, 2, 1, 1], "modes": { "links": 0.5 } });
        assert_eq!(FieldDesc::parse(&wide).spec.cell, 0.5);
        let no_links = serde_json::json!({ "kind": "particleField", "count": 1000, "cell": 0.02, "conn": [1.0, 2, 1, 1] });
        assert_eq!(FieldDesc::parse(&no_links).spec.cell, 0.02);
        let close = serde_json::json!({ "kind": "particleField", "count": 1000, "cell": 0.12, "conn": [0.12, 2, 1, 1], "modes": { "links": 0.5 } });
        assert_eq!(FieldDesc::parse(&close).spec.cell, 0.12);
    }

    #[test]
    fn the_stop_palette_spin_and_wells_reach_the_spec() {
        let v = serde_json::json!({
            "count": 4000, "spin": [1.2, 0.3, 1, 0.02], "wells": [5, 0.5, 0.1, 0.4], "wells2": [0.2, 0.2, 6, 1.6],
            "chase": [1, 1.5, 3, 1], "linkNear": [0.1, 0.2, 0.3, 0.25], "linkFar": [0.3, 0.2, 0.1, 1],
            "ramp": { "a": [1, 0, 0, 4], "d": [0, 0, 1, 1], "adjust": [1.2, 1.1, 0.02, 1], "groups": [5] },
            "musicGain": 0, "shockGain": 2, "start": { "shape": "galaxy", "n": 3, "m": 0.1 },
        });
        let d = FieldDesc::parse(&v);
        assert_eq!(d.spec.spin, [1.2, 0.3, 1.0, 0.02]);
        assert_eq!(d.spec.wells[0], 5.0);
        assert_eq!(d.spec.ramp[0], [1.0, 0.0, 0.0, 4.0]);
        assert_eq!(d.spec.ramp[5][0], 5.0);
        assert_eq!(d.spec.ramp[1], FieldSpec::default().ramp[1]);
        assert_eq!((d.spec.music_gain, d.spec.shock_gain), (0.0, 2.0));
        assert_eq!(d.start.n, 3.0);
        // Galaxy arms: particle k on arm k % arms; a lattice site per particle.
        let arms = d.start.points(9, &mut Rng(3));
        assert!(arms.iter().all(|p| p[0].hypot(p[2]) < 0.96));
        let grid = PointSet { kind: "lattice".into(), size: 2.0, center: [0.0; 3], jitter: 0.0, text: String::new(), n: 4.0, m: 0.0 }.points(64, &mut Rng(1));
        assert_eq!(grid[0], [-1.0, -1.0, -1.0]);
        assert_eq!(grid[63], [0.5, 0.5, 0.5]);
        // Old descriptions keep the cosine palette and hear the music.
        let plain = FieldDesc::parse(&serde_json::json!({ "count": 10 }));
        assert_eq!(plain.spec.ramp[0][3], 0.0);
        assert_eq!(plain.spec.music_gain, 1.0);
    }

    #[test]
    fn every_point_set_fills_its_count() {
        for kind in ["ball", "shell", "ring", "knot", "knotSkin", "sheet", "funnel", "cloud", "gyroid", "column", "text", "picture", "induction", "corona", "reconnection", "fanVault", "selvage", "throat", "galaxy", "lattice", "wells"] {
            let set = PointSet { kind: kind.into(), size: 1.0, center: [0.0; 3], jitter: 0.01, text: "AB".into(), n: 4.0, m: 0.1 };
            let pts = set.points(500, &mut Rng(5));
            assert_eq!(pts.len(), 500, "{kind}");
            assert!(pts.iter().all(|p| p.iter().all(|x| x.is_finite())), "{kind}");
        }
    }

    #[test]
    fn moving_hands_do_not_change_a_tracked_fields_structure() {
        // Ink smoke: the right palm's velocity rides in `layer`.
        let smoke = |vx: f32| FieldDesc::parse(&serde_json::json!({
            "count": 4096, "target": [4, 0, 0.9, 1], "layer": [vx, 0.3, -0.1, 0], "layer2": [0, 0, 0.7, 2.6],
            "start": { "shape": "ball", "size": 0.2, "center": [0, -1.4, 0] },
        }));
        assert_eq!(smoke(0.0).structure(), smoke(1.7).structure());
        assert_eq!(smoke(1.7).spec.layer[0], 1.7, "still reaches the shader as a setting");
        // Singularity: the disc starts where the palms are.
        let disc = |x: f32| FieldDesc::parse(&serde_json::json!({
            "count": 4096, "target": [4, 26, 1, 3], "start": { "shape": "ball", "size": 0.2, "center": [x, 1.2, 0.3] },
        }));
        assert_eq!(disc(-0.4).structure(), disc(0.9).structure());
        // What a tracked field does start as still counts.
        let sized = FieldDesc::parse(&serde_json::json!({ "count": 4096, "target": [4, 26, 1, 3], "start": { "shape": "ball", "size": 0.5, "center": [0, 1.2, 0.3] } }));
        assert_ne!(disc(0.0).structure(), sized.structure());
    }

    #[test]
    fn a_picture_field_still_rebuilds_for_a_new_plane_and_others_for_a_new_start() {
        let picture = |w: f32| FieldDesc::parse(&serde_json::json!({ "count": 4096, "target": [3, 0, 0, 0], "layer": [0, 1.6, 0, w], "layer2": [1.0, 0, 0, 0] }));
        assert_ne!(picture(1.6).structure(), picture(2.0).structure());
        let morph = |x: f32| FieldDesc::parse(&serde_json::json!({ "count": 4096, "target": [1, 0, 0, 0], "start": { "shape": "ball", "size": 1, "center": [x, 1.6, 0] } }));
        assert_ne!(morph(0.0).structure(), morph(0.5).structure());
    }
}

/// Proof that the HandFX looks keep one field while the hands move: reads
/// the frames `apparitionFx.test.ts` writes to `GA_FX_FRAMES` (each a look
/// and its producers) and counts the distinct structures per producer.
#[cfg(test)]
#[test]
#[ignore = "reads frames written by apparitionFx.test.ts; run with GA_FX_FRAMES set"]
fn handfx_frames_keep_one_structure() {
    let Ok(path) = std::env::var("GA_FX_FRAMES") else { return };
    let frames: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut seen: std::collections::BTreeMap<String, std::collections::BTreeSet<String>> = Default::default();
    let mut counts: std::collections::BTreeMap<String, usize> = Default::default();
    for f in &frames {
        let look = f["look"].as_str().unwrap_or("?");
        *counts.entry(look.to_string()).or_default() += 1;
        for (i, p) in f["producers"].as_array().into_iter().flatten().enumerate() {
            if p["kind"] != "particleField" { continue; }
            seen.entry(format!("{look}#{i}")).or_default().insert(FieldDesc::parse(p).structure());
        }
    }
    for (k, v) in &seen {
        let look = k.split('#').next().unwrap();
        println!("{k}: {} frames, {} distinct structure(s)", counts[look], v.len());
    }
    assert!(!seen.is_empty());
    for (k, v) in &seen { assert_eq!(v.len(), 1, "{k} rebuilt while the hands moved"); }
}

/// Apparition Studio's particle templates, rendered through the forge
/// layer exactly as the app plays them: the scenes the Studio compiles
/// (`GA_PARTICLE_SCENES`, written by `particles.test.ts`), each settled,
/// timed against the same scene without its field, and saved as a PNG to
/// `GA_PARTICLE_STILLS` (default `target/particle-templates`).
/// `GA_FIELD_PICTURE` is the picture a "layer picture" field is born from.
#[cfg(test)]
#[test]
#[ignore = "renders the Studio particle templates on the GPU; run explicitly"]
fn particle_template_stills() {
    use super::layer::{ForgeLayer, ForgeSceneDesc};
    let Some(gpu) = super::test_gpu() else { return };
    let (device, queue) = (&gpu.device, &gpu.queue);
    let Ok(dir) = std::env::var("GA_PARTICLE_SCENES") else {
        eprintln!("[templates] set GA_PARTICLE_SCENES");
        return;
    };
    let out = std::env::var("GA_PARTICLE_STILLS").map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/particle-templates"));
    std::fs::create_dir_all(&out).unwrap();
    let (w, h) = (1920u32, 1080u32);
    let format = wgpu::TextureFormat::Rgba8Unorm;
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: None,
        size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    let picture = std::env::var("GA_FIELD_PICTURE").ok().and_then(|p| image::open(p).ok()).map(|img| {
        use wgpu::util::DeviceExt;
        let rgba = img.to_rgba8();
        let tex = device.create_texture_with_data(queue, &wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d { width: rgba.width(), height: rgba.height(), depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8UnormSrgb,
            usage: wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        }, wgpu::util::TextureDataOrder::LayerMajor, &rgba);
        tex.create_view(&Default::default())
    });
    let only = std::env::var("GA_PARTICLE_ONLY").ok();
    let mut files: Vec<_> = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    files.sort();
    let mut lines = Vec::new();
    for file in files {
        let name = file.file_stem().unwrap().to_string_lossy().to_string();
        if only.as_deref().is_some_and(|o| !o.split(',').any(|x| name.contains(x))) {
            continue;
        }
        let value: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        let desc = ForgeSceneDesc::from_params(&value);
        let mut bare = value.clone();
        if let Some(p) = bare.pointer_mut("/forge/producers").and_then(Value::as_array_mut) {
            p.retain(|x| x["kind"] != "particleField");
        }
        let bare = ForgeSceneDesc::from_params(&bare);
        let mut layer = ForgeLayer::new(device, queue, w, h, format);
        layer.field_frame = picture.as_ref().map(|v| (v.clone(), [0.0, 0.0, 1.0, 1.0]));
        let mut t = 0.0f32;
        let mut frame = |layer: &mut ForgeLayer, desc: &ForgeSceneDesc, t: f32| {
            let mut encoder = device.create_command_encoder(&Default::default());
            layer.render(device, queue, &mut encoder, desc, t, &view, None, None);
            queue.submit([encoder.finish()])
        };
        for k in 0..240 {
            t += 1.0 / 60.0;
            frame(&mut layer, &desc, t);
            if k % 8 == 0 {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
            }
        }
        let mut time = |layer: &mut ForgeLayer, desc: &ForgeSceneDesc, t: &mut f32| {
            let mut best = f64::MAX;
            for _ in 0..3 {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                let start = std::time::Instant::now();
                let mut flight = std::collections::VecDeque::new();
                for _ in 0..20 {
                    *t += 1.0 / 60.0;
                    flight.push_back(frame(layer, desc, *t));
                    if flight.len() > 2 {
                        let i = flight.pop_front().unwrap();
                        let _ = device.poll(wgpu::PollType::Wait { submission_index: Some(i), timeout: None });
                    }
                }
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                best = best.min(start.elapsed().as_secs_f64() * 1000.0 / 20.0);
            }
            best
        };
        let with = time(&mut layer, &desc, &mut t);
        let mut empty = ForgeLayer::new(device, queue, w, h, format);
        let mut te = 0.0;
        let without = time(&mut empty, &bare, &mut te);
        for _ in 0..30 {
            t += 1.0 / 60.0;
            frame(&mut layer, &desc, t);
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let pixels = super::read_texture(&gpu, &texture, 4);
        image::save_buffer(out.join(format!("{name}.png")), &pixels, w, h, image::ColorType::Rgba8).unwrap();
        let count = desc.producers.iter().find_map(|p| match p { super::layer::Producer::Field(d) => Some(d.spec.count), _ => None }).unwrap_or(0);
        let line = format!("{name:<34} {count:>9} particles  frame {with:>6.2} ms  field {:>6.2} ms  (empty scene {without:>5.2} ms)", with - without);
        eprintln!("[templates] {line}");
        lines.push(line);
        drop(layer);
        drop(empty);
    }
    std::fs::write(out.join("report.txt"), lines.join("\n") + "\n").unwrap();
    let errors = gpu.errors.lock().unwrap();
    assert!(errors.is_empty(), "GPU errors: {:?}", errors.first());
}
