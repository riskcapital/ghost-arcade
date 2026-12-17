//! Look-development stills for the particle field: real Metal frames of the
//! hero looks, each settled mid-motion after a pre-roll, written as PNGs
//! (and a contact sheet) to `GA_FIELD_STILLS_DIR` (default
//! `target/field-stills`), with each look's particle count and frame time.
//! `GA_FIELD_LOOKS=pigment,atoms` renders a subset.
//!
//! `cargo test --release --offline particle_field_stills -- --ignored --nocapture`

use super::camera::{Camera, Mat4, Vec3, mul, scale, translation};
use super::gbuffer::{Finish, GpuMesh, Material, MeshDraw};
use super::particle_field::{FieldInit, FieldSpec, ParticleField, Rng, Shape, matched_assignment, pack_color, sample_mesh, sample_sdf, shape_mesh};
use super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, SpotLight, read_texture, test_gpu};

const W: u32 = 1920;
const H: u32 = 1080;

struct Look {
    name: &'static str,
    spec: FieldSpec,
    init: FieldInit,
    camera: Camera,
    lights: Vec<SpotLight>,
    fog: FogSettings,
    optics: OpticsSettings,
    ambient: Ambient,
    floor: Option<Material>,
    /// Seconds simulated before the still (at 60 fps).
    preroll: f32,
    /// Moves nuclei and the like with the clock.
    animate: fn(&mut FieldSpec, f32),
    point_shadows: bool,
    /// A picture for the field to be born from.
    picture: Option<(u32, u32, Vec<u8>)>,
    /// Other blocks in the room (a lit backdrop): model, material.
    extra: Vec<(Mat4, Material)>,
}

fn spot(position: Vec3, target: Vec3, color: Vec3, intensity: f32, outer: f32, shadow: bool) -> SpotLight {
    SpotLight {
        position,
        target,
        color,
        intensity,
        outer_angle: outer,
        inner_angle: outer * 0.55,
        gobo: 0.0,
        gobo_scale: 1.0,
        softness: 1.6,
        casts_shadow: shadow,
    }
}

fn no_fog() -> FogSettings {
    FogSettings { density: 0.0, height_falloff: 0.2, anisotropy: 0.4, noise: 0.0, albedo: [0.9, 0.9, 0.95], ambient: 0.0, ground: 0.0, far: 40.0 }
}

fn haze(density: f32) -> FogSettings {
    FogSettings { density, height_falloff: 0.15, anisotropy: 0.55, noise: 0.6, albedo: [0.9, 0.92, 0.98], ambient: 0.02, ground: 0.0, far: 40.0 }
}

fn optics(exposure: f32) -> OpticsSettings {
    OpticsSettings { bloom: 0.05, streak: 0.0, dispersion: 0.001, exposure, shutter: 0.0, vignette: 0.3, dither: 1.0, max_coc: 24.0, aa: false, taa: true, ssr: 0.0, reactive_glass: false, render_scale: 1.0, cutout: false, ..OpticsSettings::default() }
}

fn camera(position: Vec3, target: Vec3, focal: f32, f_stop: f32) -> Camera {
    let d = ((position[0] - target[0]).powi(2) + (position[1] - target[1]).powi(2) + (position[2] - target[2]).powi(2)).sqrt();
    Camera { position, target, focal_length_mm: focal, f_stop, focus_distance: d, ..Camera::default() }
}

fn still_animate(_: &mut FieldSpec, _: f32) {}

fn torus_knot_points(n: usize, rng: &mut Rng, center: Vec3, size: f32) -> Vec<Vec3> {
    let (v, i) = super::stills::torus_knot(3.0, 2.0, 0.55, 400, 48);
    sample_mesh(&v, &i, n, rng)
        .into_iter()
        .map(|p| [center[0] + p[0] * size, center[1] + p[1] * size, center[2] + p[2] * size])
        .collect()
}

// ---- 1. Pigment: two million self-shadowed grains, a slow pour ----

fn pigment() -> Look {
    let n = 2_000_000usize;
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    let center = [0.0, 1.55, 0.0];
    let knot = torus_knot_points(n, &mut rng, center, 0.34);
    let mut init = FieldInit::default();
    // Dye laid in bands before the flow takes it (marbling): bone white,
    // ink, and a thin vein of vermilion, by height with a little wobble.
    let bone = [0.86, 0.82, 0.74];
    let ink = [0.035, 0.05, 0.13];
    let vermilion = [0.95, 0.26, 0.06];
    for p in &knot {
        let j = rng.ball();
        let q = [p[0] + j[0] * 0.07, p[1] + j[1] * 0.07, p[2] + j[2] * 0.07];
        let band = ((q[1] - center[1]) * 7.0 + (q[0] * 3.0).sin() * 0.8 + (q[2] * 2.3).cos() * 0.6).rem_euclid(6.0);
        let dye = if band < 0.35 { vermilion } else if band < 2.4 { ink } else { bone };
        init.pos.push([q[0], q[1], q[2], 0.0016]);
        init.home.push([q[0], q[1], q[2], rng.next()]);
        init.home_b.push([q[0], q[1], q[2], pack_color(dye)]);
    }
    init.vel = vec![[0.0; 4]; n];
    let spec = FieldSpec {
        count: n as u32,
        splat: 0..n as u32,
        volume_center: center,
        volume_half: 1.9,
        volume_res: 128,
        density: 0.068,
        extinction: 7.0,
        occlusion: 1.2,
        curl: [0.55, 0.85, 0.1, 0.4],
        drift: [0.3, 0.1, 0.0, 2.0],
        target: [1.0, 0.35, 0.0, 0.0],
        target2: [0.3, 0.0, 0.0, 0.0],
        phys: [0.0, -10.0, 0.0, 0.05],
        palette: [[0.5, 0.5, 0.5, 0.0], [0.0; 4], [0.0, 0.0, 0.0, 1.0], [0.0; 4]],
        look: [0.0, 0.0, 1.0, 0.1],
        look2: [0.55, 0.045, 1.0, 0.85],
        look3: [0.35, 0.5, 1.0, 0.25],
        ..FieldSpec::default()
    };
    Look {
        name: "pigment",
        spec,
        init,
        camera: camera([3.4, 2.1, 4.6], [0.0, 1.55, 0.0], 35.0, 5.6),
        lights: vec![
            spot([-3.6, 5.0, 2.2], [0.0, 1.5, 0.0], [1.0, 0.88, 0.74], 1000.0, 0.42, true),
            spot([2.8, 3.0, -4.4], [0.0, 1.6, 0.0], [0.35, 0.55, 1.0], 700.0, 0.4, false),
        ],
        fog: no_fog(),
        optics: optics(1.0),
        ambient: Ambient { sky: [0.008, 0.009, 0.012], ground: [0.003, 0.003, 0.003], strips: 0.1 },
        floor: Some(Material { albedo: [0.05, 0.05, 0.052], roughness: 0.5, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 9.0, finish: Finish::NONE }),
        preroll: 4.0,
        animate: still_animate,
        point_shadows: true,
        picture: None,
        extra: Vec::new(),
    }
}

// ---- 2. Mercury murmuration: a vast flock sheet folding over itself ----

fn murmuration() -> Look {
    let n = 160_000usize;
    let mut rng = Rng(0x2545_f491_4f6c_dd1d);
    let mut init = FieldInit::default();
    // A long sheet whose cross-direction turns half over along its length,
    // so it folds over itself like a murmuration rolling; thick enough to
    // read as a body of birds, thin at its edges.
    let curve = |u: f32| {
        let a = std::f32::consts::PI * (u - 0.5);
        [4.2 * a.sin(), 2.6 + 1.1 * (std::f32::consts::TAU * u * 0.8).sin(), -2.0 * (1.6 * a).cos()]
    };
    for _ in 0..n {
        let u = rng.next();
        let v = rng.range(-1.0, 1.0);
        let c = curve(u);
        let d = curve((u + 0.005).min(1.0));
        let t = super::camera::normalize(super::camera::sub(d, c));
        let side = super::camera::normalize(super::camera::cross(t, [0.0, 1.0, 0.0]));
        let up = super::camera::cross(side, t);
        let twist = std::f32::consts::PI * (1.1 * u + 0.15 * (u * 9.0).sin());
        let width = 0.5 + 1.1 * (std::f32::consts::PI * u).sin().powf(0.6);
        let across: Vec3 = std::array::from_fn(|k| side[k] * twist.cos() + up[k] * twist.sin());
        let normal: Vec3 = std::array::from_fn(|k| up[k] * twist.cos() - side[k] * twist.sin());
        let thick = (1.0 - v.abs()).sqrt() * 0.16 * rng.range(-1.0, 1.0);
        let p: Vec3 = std::array::from_fn(|k| c[k] + across[k] * v * width + normal[k] * thick);
        init.pos.push([p[0], p[1], p[2], rng.range(0.007, 0.016)]);
        init.vel.push([t[0] * 0.7, t[1] * 0.7, t[2] * 0.7, 0.0]);
        init.home.push([p[0], p[1], p[2], rng.next()]);
        init.home_b.push([p[0], p[1], p[2], 0.0]);
    }
    let spec = FieldSpec {
        count: n as u32,
        neighbours: n as u32,
        cell: 0.06,
        splat: 0..0,
        spheres: 0..n as u32,
        volume_center: [0.0, 2.6, -0.6],
        volume_half: 4.8,
        volume_res: 64,
        density: 0.03,
        extinction: 1.5,
        occlusion: 1.0,
        curl: [0.35, 0.55, 0.1, 0.35],
        drift: [0.0, 0.0, 0.0, 0.5],
        boids: [1.0, 0.0, 0.6, 2.0],
        target: [1.0, 1.0, 0.0, 0.0],
        target2: [0.5, 0.0, 0.0, 0.0],
        phys: [0.0, -10.0, 0.0, 0.05],
        palette: [[0.86, 0.87, 0.9, 0.0], [0.0; 4], [0.0; 4], [0.0; 4]],
        look: [0.0, 0.0, 1.0, 0.6],
        sphere: [1.0, 0.025, 0.0, 1.0],
        sphere2: [1.5, 0.0, 0.0, 6.0],
        trace_distance: 5.0,
        ..FieldSpec::default()
    };
    let mut o = optics(1.05);
    o.ssr = 1.0;
    o.max_coc = 26.0;
    o.bloom = 0.07;
    Look {
        name: "mercury-murmuration",
        spec,
        init,
        // Low and close under the near end of the sheet, looking up and
        // along it as it rolls away into the dark.
        camera: camera([4.2, 1.5, 6.3], [-0.2, 2.6, -0.8], 30.0, 5.6),
        lights: vec![
            spot([-1.5, 8.0, 3.5], [0.5, 2.6, -0.8], [1.0, 0.92, 0.82], 2600.0, 0.55, true),
            spot([-2.0, 3.5, -7.0], [0.5, 2.6, -0.6], [0.45, 0.62, 1.0], 2200.0, 0.5, false),
        ],
        fog: no_fog(),
        optics: o,
        ambient: Ambient { sky: [0.0015, 0.0017, 0.0022], ground: [0.0005; 3], strips: 0.45 },
        floor: None,
        preroll: 3.0,
        animate: still_animate,
        point_shadows: false,
        picture: None,
        extra: Vec::new(),
    }
}

// ---- 3. Glass cubes in a vortex on black, partial shadows ----

fn glass_cubes() -> Look {
    let n = 3_200usize;
    let mut rng = Rng(0x0bad_cafe_1234_5678);
    let mut init = FieldInit::default();
    for _ in 0..n {
        let a = rng.range(0.0, std::f32::consts::TAU);
        let y = rng.range(0.2, 3.2);
        let r = 0.15 + 0.3 * y + rng.range(-0.1, 0.1);
        init.pos.push([a.cos() * r, y, a.sin() * r, rng.range(0.05, 0.13)]);
        init.vel.push([0.0, 0.0, 0.0, rng.range(0.0, 6.0)]);
        init.home.push([0.0, 0.0, 0.0, rng.next()]);
        init.home_b.push([0.0, 0.0, 0.0, 0.0]);
    }
    let spec = FieldSpec {
        count: n as u32,
        splat: 0..0,
        meshes: 0..n as u32,
        volume_center: [0.0, 1.7, 0.0],
        volume_half: 2.2,
        volume_res: 32,
        density: 0.0,
        extinction: 0.0,
        curl: [0.12, 0.9, 0.12, 0.3],
        drift: [0.0, 0.0, 0.0, 1.0],
        swirl: [0.0, 1.0, 0.0, 0.9],
        swirl_center: [0.0, 0.0, 0.0, -0.08],
        emit: [3.0, 5.0, 8.0, 0.25],
        emit_center: [0.0, 0.15, 0.0, 0.4],
        phys: [-0.32, 0.05, 0.0, 0.05],
        palette: [[0.86, 0.92, 0.95, 0.0], [0.0; 4], [0.0; 4], [0.0; 4]],
        look: [0.0, 0.0, 1.0, 0.3],
        mesh: [0.0, 0.02, 1.0, 1.1],
        mesh2: [1.0, 0.0, 0.0, 0.2],
        mesh_shape: Shape::Cube,
        glass_shadow: 0.6,
        ..FieldSpec::default()
    };
    let mut o = optics(1.0);
    o.ssr = 1.0;
    o.bloom = 0.08;
    o.streak = 0.05;
    Look {
        name: "glass-vortex",
        spec,
        init,
        camera: camera([3.8, 1.1, 6.4], [0.0, 1.55, 0.0], 35.0, 4.0),
        lights: vec![
            // One hard spot straight down, and a cold rim from behind.
            spot([0.3, 7.5, 0.4], [0.0, 0.0, 0.0], [1.0, 0.95, 0.88], 3400.0, 0.3, true),
            spot([-2.5, 2.8, -5.0], [0.0, 1.6, 0.0], [0.4, 0.6, 1.0], 2400.0, 0.4, false),
            spot([5.0, 1.8, 1.0], [0.0, 1.6, 0.0], [1.0, 0.7, 0.45], 900.0, 0.35, false),
        ],
        fog: no_fog(),
        optics: o,
        ambient: Ambient { sky: [0.002, 0.0022, 0.0026], ground: [0.0005; 3], strips: 2.2 },
        floor: Some(Material { albedo: [0.012, 0.012, 0.013], roughness: 0.07, metallic: 0.0, emissive: [0.0; 3], clearcoat: 1.0, fade: 6.0, finish: Finish::NONE }),
        preroll: 6.0,
        animate: still_animate,
        point_shadows: false,
        picture: None,
        extra: Vec::new(),
    }
}

// ---- 4. Atoms: a hero atom at the lens, two receding ----

fn atoms_animate(spec: &mut FieldSpec, t: f32) {
    let bob = |k: f32| 0.05 * (t * 0.4 + k).sin();
    spec.nuclei = vec![
        [0.55, 1.75 + bob(0.0), 1.6, 0.17],
        [-1.3, 2.05 + bob(1.3), -1.6, 0.17],
        [2.0, 1.45 + bob(2.6), -5.2, 0.17],
    ];
}

fn atoms() -> Look {
    let n = 260_000usize;
    let balls = 3 * 260;
    let mut rng = Rng(0x1234_5678_9abc_def1);
    let mut init = FieldInit::default();
    for k in 0..n {
        let b = rng.ball();
        init.pos.push([b[0] * 2.0, 1.7 + b[1], b[2] * 2.0, if k < balls { rng.range(0.024, 0.034) } else { 0.0016 }]);
        init.vel.push([0.0; 4]);
        init.home.push([0.0, 0.0, 0.0, rng.next()]);
        init.home_b.push([0.0, 0.0, 0.0, 0.0]);
    }
    let links_end = 40_000u32;
    let mut spec = FieldSpec {
        count: n as u32,
        neighbours: links_end,
        cell: 0.15,
        splat: balls as u32..n as u32,
        spheres: 0..balls as u32,
        links: balls as u32..links_end,
        volume_center: [0.3, 1.8, -1.6],
        volume_half: 4.6,
        volume_res: 96,
        density: 0.06,
        extinction: 4.0,
        occlusion: 1.0,
        curl: [0.04, 2.0, 0.2, 0.0],
        drift: [0.0, 0.0, 0.0, 0.5],
        atoms: [3.0, 0.0, 0.35, 1.6],
        atoms2: [3.0, 0.05, 1.4, 0.35],
        target: [2.0, 9.0, 0.0, 0.0],
        target2: [4.5, 0.0, 0.0, 0.0],
        phys: [0.0, -10.0, 0.0, 0.2],
        // Restrained: warm bone to amber, the far atom a cold steel.
        palette: [[0.74, 0.6, 0.46, 6.0], [0.16, 0.14, 0.16, 1.0], [1.0, 1.0, 1.0, 0.0], [0.0, 0.1, 0.25, 0.0]],
        look: [0.01, 10.0, 0.9, 0.25],
        look2: [0.35, 0.03, 1.0, 0.25],
        look3: [0.25, 0.4, 1.0, 0.35],
        sphere: [1.0, 0.16, 1.0, 0.0],
        sphere2: [1.5, 0.0, 0.25, 6.0],
        conn: [0.14, 2.0, 1.0, 2.4],
        ..FieldSpec::default()
    };
    atoms_animate(&mut spec, 0.0);
    let mut o = optics(1.0);
    o.bloom = 0.07;
    o.max_coc = 40.0;
    let mut cam = camera([1.2, 2.05, 4.4], [0.3, 1.75, 0.0], 50.0, 1.8);
    cam.focus_distance = 2.95;
    Look {
        name: "atoms",
        spec,
        init,
        camera: cam,
        lights: vec![
            spot([-2.5, 6.0, 4.0], [0.4, 1.7, 0.6], [1.0, 0.88, 0.74], 1100.0, 0.5, true),
            spot([2.5, 3.0, -7.0], [0.0, 1.8, -2.0], [0.4, 0.55, 1.0], 900.0, 0.5, false),
        ],
        fog: no_fog(),
        optics: o,
        ambient: Ambient { sky: [0.002, 0.002, 0.003], ground: [0.0005; 3], strips: 0.4 },
        floor: None,
        preroll: 3.0,
        animate: atoms_animate,
        point_shadows: false,
        picture: None,
        extra: Vec::new(),
    }
}

// ---- 5. Constellation: a turning knot-shaped lattice, shallow focus ----

fn constellation() -> Look {
    let nodes = 9_000usize;
    let n = 40_000usize;
    let wires = 260usize;
    let mut rng = Rng(0x5151_7777_aaaa_3333);
    let center = [0.0, 1.8, 0.0];
    // A network sculpture: nodes over a torus knot's skin, connected to
    // their nearest neighbours, with fine dust between.
    let skin = {
        let (v, i) = super::stills::torus_knot(2.0, 3.0, 0.42, 300, 24);
        sample_mesh(&v, &i, n, &mut rng)
    };
    let mut init = FieldInit::default();
    for (k, p0) in skin.iter().enumerate() {
        let s = 0.62;
        let p = [center[0] + p0[0] * s, center[1] + p0[1] * s, center[2] + p0[2] * s];
        let size = if k < wires { rng.range(0.03, 0.07) } else if k < nodes { 0.0045 } else { 0.0018 };
        init.pos.push([p[0], p[1], p[2], size]);
        init.vel.push([0.0; 4]);
        init.home.push([p[0], p[1], p[2], rng.next()]);
    }
    init.home_b = init.home.clone();
    let spec = FieldSpec {
        count: n as u32,
        neighbours: nodes as u32,
        cell: 0.13,
        splat: wires as u32..n as u32,
        wires: 0..wires as u32,
        links: 0..nodes as u32,
        volume_center: center,
        volume_half: 2.4,
        volume_res: 32,
        density: 0.0,
        extinction: 0.0,
        curl: [0.04, 0.9, 0.1, 0.0],
        drift: [0.0, 0.0, 0.0, 1.0],
        swirl_center: [center[0], center[1], center[2], 0.0],
        target: [1.0, 6.0, 0.0, 0.0],
        target2: [2.5, 0.08, 0.0, 0.0],
        phys: [0.0, -10.0, 0.0, 0.1],
        palette: [[0.7, 0.8, 1.0, 0.0], [0.0; 4], [0.0; 4], [0.0; 4]],
        look: [0.004, 6.0, 0.6, 0.0],
        look2: [0.6, 0.05, 1.0, 0.0],
        look3: [0.0, 0.0, 0.0, 0.3],
        wire: [1.3, 0.0, 2.6, 1.0],
        wire_shape: Shape::Octahedron,
        conn: [0.12, 2.0, 1.1, 3.2],
        ..FieldSpec::default()
    };
    let mut o = optics(1.0);
    o.bloom = 0.09;
    o.max_coc = 36.0;
    let mut cam = camera([2.7, 2.7, 5.0], [0.0, 1.8, 0.0], 40.0, 2.0);
    cam.focus_distance = 4.6;
    Look {
        name: "constellation",
        spec,
        init,
        camera: cam,
        lights: vec![spot([0.0, 6.0, 2.0], [0.0, 1.8, 0.0], [0.8, 0.85, 1.0], 120.0, 0.6, false)],
        // Black haze: the far side of the sculpture falls away into it.
        fog: FogSettings { density: 0.09, height_falloff: 0.0, anisotropy: 0.0, noise: 0.0, albedo: [0.0; 3], ambient: 0.0, ground: -10.0, far: 30.0 },
        optics: o,
        ambient: Ambient { sky: [0.001; 3], ground: [0.0; 3], strips: 0.0 },
        floor: None,
        preroll: 2.0,
        animate: still_animate,
        point_shadows: false,
        picture: None,
        extra: Vec::new(),
    }
}

// ---- 6. Inner light: a dense cloud lit from inside by its own cores ----

fn inner_light_animate(spec: &mut FieldSpec, t: f32) {
    spec.nuclei = vec![
        [-0.35 + 0.08 * (t * 0.3).sin(), 1.75, 0.1, 1.0],
        [0.45, 2.35 + 0.06 * (t * 0.4).cos(), -0.15, 0.7],
        [0.1, 1.35, -0.35, 0.5],
    ];
}

fn inner_light() -> Look {
    let n = 1_800_000usize;
    let mut rng = Rng(0xfeed_beef_0bad_f00d);
    let center = [0.0, 1.9, 0.0];
    // A billowing body: a few overlapping blobs with a ragged, noisy skin.
    let blobs = [([-0.4, 1.65, 0.1], 0.72), ([0.45, 2.25, -0.1], 0.66), ([0.1, 1.3, -0.3], 0.55), ([-0.15, 2.5, 0.25], 0.45), ([0.85, 1.55, 0.2], 0.42)];
    let sdf = |p: Vec3| {
        let mut d = f32::MAX;
        for (c, r) in blobs {
            let q = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
            d = d.min((q[0] * q[0] + q[1] * q[1] + q[2] * q[2]).sqrt() - r);
        }
        d + 0.12 * ((p[0] * 5.0).sin() * (p[1] * 4.3).cos() + (p[2] * 6.1 + p[0] * 2.0).sin()) * 0.5
    };
    let pts = sample_sdf(sdf, center, 1.5, -1.0, n, &mut rng);
    let mut init = FieldInit::default();
    for p in &pts {
        init.pos.push([p[0], p[1], p[2], 0.0016]);
        init.vel.push([0.0; 4]);
        init.home.push([p[0], p[1], p[2], rng.next()]);
    }
    init.home_b = init.home.clone();
    let mut spec = FieldSpec {
        count: n as u32,
        splat: 0..n as u32,
        volume_center: center,
        volume_half: 1.7,
        volume_res: 112,
        density: 0.012,
        extinction: 14.0,
        occlusion: 1.0,
        curl: [0.45, 1.6, 0.08, 0.6],
        drift: [0.0, 0.2, 0.0, 1.5],
        target: [1.0, 0.6, 0.0, 0.0],
        target2: [0.7, 0.0, 0.1, 0.0],
        phys: [0.0, -10.0, 0.0, 0.1],
        // Pale ash grains: all their colour is the light they carry.
        palette: [[0.78, 0.76, 0.74, 0.0], [0.0; 4], [0.0; 4], [0.0; 4]],
        look: [0.0, 0.0, 0.85, 0.0],
        look2: [0.5, 0.035, 1.0, 0.55],
        look3: [0.15, 0.25, 0.0, 0.3],
        cores: 3,
        core_intensity: 5.0,
        core_color: [1.0, 0.62, 0.3],
        core_size: 0.12,
        ..FieldSpec::default()
    };
    inner_light_animate(&mut spec, 0.0);
    let mut o = optics(1.0);
    o.bloom = 0.1;
    Look {
        name: "inner-light",
        spec,
        init,
        camera: camera([0.6, 1.7, 4.6], [0.1, 1.9, 0.0], 40.0, 5.6),
        lights: vec![
            // Only a cold rim from behind; the rest is the cores.
            spot([1.5, 3.5, -5.0], [0.0, 1.9, 0.0], [0.35, 0.5, 1.0], 50.0, 0.45, false),
        ],
        fog: no_fog(),
        optics: o,
        ambient: Ambient { sky: [0.0008; 3], ground: [0.0; 3], strips: 0.0 },
        floor: None,
        preroll: 2.5,
        animate: inner_light_animate,
        point_shadows: false,
        picture: None,
        extra: Vec::new(),
    }
}

// ---- 7. Born from a picture: a photograph, lifted into a form ----

/// The picture: `GA_FIELD_PICTURE` (any PNG/JPEG, e.g. a frame grabbed
/// from a video), else a generated stand-in.
fn load_picture() -> (u32, u32, Vec<u8>) {
    if let Some(img) = std::env::var("GA_FIELD_PICTURE").ok().and_then(|p| image::open(p).ok()) {
        let rgba = img.to_rgba8();
        return (rgba.width(), rgba.height(), rgba.into_raw());
    }
    (512, 512, layer_picture(512, 512))
}

fn born() -> Look {
    let n = 1_600_000usize;
    let (pw, ph, picture) = load_picture();
    let mut rng = Rng(0x7777_1111_dead_0042);
    let uv: Vec<Vec3> = (0..n).map(|_| [rng.next(), rng.next(), 0.0]).collect();
    let center = [0.0, 1.6, 0.0];
    let side = 2.4;
    let plane = |p: &Vec3| [(p[0] - 0.5) * side, (0.5 - p[1]) * side, 0.0];
    let flat: Vec<Vec3> = uv.iter().map(plane).collect();
    // The form: a globe the picture wraps into.
    let form: Vec<Vec3> = (0..n).map(|_| { let b = rng.ball(); let l = (b[0] * b[0] + b[1] * b[1] + b[2] * b[2]).sqrt().max(1e-4); let r = 0.95 * (0.97 + 0.03 * rng.next()); [b[0] / l * r, b[1] / l * r, b[2] / l * r] }).collect();
    let perm = matched_assignment(&flat, &form, &[0, 1, 2]);
    let mut init = FieldInit::default();
    for (k, t) in uv.iter().enumerate() {
        let j = rng.ball();
        let f0 = form[perm[k]];
        let f = [f0[0] + j[0] * 0.04, f0[1] + j[1] * 0.04, f0[2] + j[2] * 0.04];
        let p = plane(t);
        init.pos.push([center[0] + p[0] - 1.45, center[1] + p[1], center[2] + p[2], 0.0018]);
        init.vel.push([0.0; 4]);
        init.home.push([t[0], t[1], 0.0, rng.next()]);
        init.home_b.push([center[0] + f[0] + 1.55, center[1] + f[1], center[2] + f[2] - 0.3, pack_color([1.0, 1.0, 1.0])]);
    }
    let spec = FieldSpec {
        count: n as u32,
        splat: 0..n as u32,
        volume_center: [0.0, 1.6, 0.0],
        volume_half: 2.7,
        volume_res: 112,
        density: 0.05,
        extinction: 6.0,
        occlusion: 1.2,
        curl: [0.18, 1.4, 0.12, 0.5],
        drift: [0.0, 0.0, 0.0, 0.7],
        target: [3.0, 7.0, 0.46, 8.0],
        target2: [3.2, 0.0, 0.0, 0.0],
        phys: [0.0, -10.0, 0.0, 0.1],
        // Colour only from the picture.
        palette: [[0.0; 4], [0.0; 4], [0.0, 0.0, 0.0, 1.0], [0.0; 4]],
        look: [0.0, 0.0, 1.25, 0.1],
        look2: [0.6, 0.04, 1.0, 0.7],
        look3: [0.3, 0.4, 1.0, 0.15],
        layer: [-1.45, 1.6, 0.0, side],
        layer2: [side, 0.22, 0.0, 0.0],
        ..FieldSpec::default()
    };
    Look {
        name: "born-from-layer",
        spec,
        init,
        camera: camera([0.4, 2.0, 6.6], [0.05, 1.6, 0.0], 35.0, 5.6),
        lights: vec![
            spot([-3.0, 5.5, 3.5], [0.0, 1.6, 0.0], [1.0, 0.95, 0.88], 1300.0, 0.6, true),
            spot([4.5, 4.0, 3.5], [1.5, 1.6, -0.3], [1.0, 0.96, 0.9], 1100.0, 0.45, false),
            spot([3.0, 3.0, -4.0], [1.0, 1.6, 0.0], [0.6, 0.7, 1.0], 600.0, 0.5, false),
        ],
        fog: no_fog(),
        optics: OpticsSettings { reactive_glass: true, ..optics(1.0) },
        ambient: Ambient { sky: [0.004, 0.004, 0.005], ground: [0.001; 3], strips: 0.05 },
        floor: None,
        preroll: 3.0,
        animate: still_animate,
        point_shadows: true,
        picture: Some((pw, ph, picture)),
        extra: Vec::new(),
    }
}

/// A stand-in for a live layer: domain-warped colour bands, as a
/// generative video layer would show.
fn layer_picture(w: u32, h: u32) -> Vec<u8> {
    let mut out = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let u = x as f32 / w as f32 * 2.0 - 1.0;
            let v = y as f32 / h as f32 * 2.0 - 1.0;
            let wx = u + 0.35 * (v * 3.1 + (u * 2.3).sin()).sin();
            let wy = v + 0.35 * (u * 2.7 - (v * 1.9).cos()).cos();
            let r = (wx * wx + wy * wy).sqrt();
            let band = (r * 9.0 - (wy.atan2(wx)) * 2.0).sin() * 0.5 + 0.5;
            let hue = 0.6 + 0.35 * (wx * 1.3).sin() + 0.2 * band;
            let c = [
                0.5 + 0.5 * (std::f32::consts::TAU * (hue + 0.0)).cos(),
                0.5 + 0.5 * (std::f32::consts::TAU * (hue + 0.33)).cos(),
                0.5 + 0.5 * (std::f32::consts::TAU * (hue + 0.67)).cos(),
            ];
            let lum = band.powf(2.2) * (1.0 - 0.35 * r).max(0.08);
            let o = ((y * w + x) * 4) as usize;
            for k in 0..3 {
                out[o + k] = ((c[k] * lum).clamp(0.0, 1.0).powf(1.0 / 2.2) * 255.0) as u8;
            }
            out[o + 3] = 255;
        }
    }
    out
}

fn compose(a: &Mat4, b: &Mat4) -> Mat4 {
    mul(a, b)
}

#[test]
#[ignore = "renders look-dev stills on the GPU; run explicitly"]
fn particle_field_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("[field stills] no GPU adapter, skipped");
        return;
    };
    let device = &gpu.device;
    let queue = &gpu.queue;
    let dir = std::env::var("GA_FIELD_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/field-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    let only: Option<Vec<String>> = std::env::var("GA_FIELD_LOOKS").ok().map(|s| s.split(',').map(str::to_string).collect());
    let mut forge = GhostForge::new(device, queue, W, H);
    let output = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Field Still Output"),
        size: wgpu::Extent3d { width: W, height: H, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let output_view = output.create_view(&Default::default());
    let (cube_v, cube_i) = shape_mesh(Shape::Cube);
    let cube = GpuMesh::new(device, &cube_v, &cube_i);
    let looks: Vec<fn() -> Look> = vec![pigment, murmuration, glass_cubes, atoms, constellation, inner_light, born];
    let mut report = Vec::new();
    for make in looks {
        let look = make();
        if let Some(only) = &only {
            if !only.iter().any(|o| o == look.name) {
                continue;
            }
        }
        let started = std::time::Instant::now();
        let mut field = ParticleField::new(device, queue, forge.field_pass(), look.spec.clone(), look.init);
        field.point_shadows = look.point_shadows;
        let _picture_tex;
        if let Some((pw, ph, pixels)) = &look.picture {
            use wgpu::util::DeviceExt;
            let tex = device.create_texture_with_data(
                queue,
                &wgpu::TextureDescriptor {
                    label: Some("Field Still Picture"),
                    size: wgpu::Extent3d { width: *pw, height: *ph, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba8UnormSrgb,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                },
                wgpu::util::TextureDataOrder::LayerMajor,
                pixels,
            );
            let view = tex.create_view(&Default::default());
            field.set_layer(device, forge.field_pass(), Some(&view));
            _picture_tex = Some(tex);
        }
        forge.environment = super::ibl::Environment::studio(device, queue, &look.ambient);
        forge.reset_history();
        let floor_model = compose(&translation([0.0, -0.05, 0.0]), &scale([40.0, 0.1, 40.0]));
        let meshes = || -> Vec<MeshDraw> {
            look.floor
                .iter()
                .map(|material| (floor_model, *material))
                .chain(look.extra.iter().copied())
                .map(|(model, material)| MeshDraw { mesh: &cube, model, prev_model: model, material, casts_shadow: false, look: None, texture: None })
                .collect()
        };
        let dt = 1.0 / 60.0;
        let frames = (look.preroll / dt) as usize;
        let spec_time = std::cell::Cell::new(0.0f32);
        let mut render = |field: &mut ParticleField, with_field: bool, forge: &mut GhostForge, step: bool| {
            if step {
                spec_time.set(spec_time.get() + dt);
                (look.animate)(&mut field.spec, spec_time.get());
                field.update(queue, dt);
            }
            let scene = ForgeScene {
                camera: look.camera,
                prev_camera: look.camera,
                lights: look.lights.clone(),
                fog: look.fog,
                optics: look.optics,
                ambient: look.ambient,
                meshes: meshes(),
                particles: None,
                swarm: None,
                particle_systems: Vec::new(),
                splats: Vec::new(),
                fields: if with_field { vec![&*field] } else { Vec::new() },
                time: 3.0 + spec_time.get(),
            };
            let mut encoder = device.create_command_encoder(&Default::default());
            forge.render(device, queue, &mut encoder, &scene, &output_view);
            queue.submit([encoder.finish()])
        };
        for k in 0..frames {
            render(&mut field, true, &mut forge, true);
            if k == 0 {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                let errors = gpu.errors.lock().unwrap();
                assert!(errors.is_empty(), "GPU errors: {:?}", errors.first());
            }
            if k % 8 == 0 {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
            }
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        // Time: the best of three blocks of 20 pipelined frames, with the
        // field and without (the same frame's other passes).
        let mut time_block = |field: &mut ParticleField, with_field: bool, forge: &mut GhostForge| {
            let mut best = f64::MAX;
            for _ in 0..3 {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                let start = std::time::Instant::now();
                let mut in_flight = std::collections::VecDeque::new();
                for _ in 0..20 {
                    in_flight.push_back(render(field, with_field, forge, with_field));
                    if in_flight.len() > 2 {
                        let index = in_flight.pop_front().unwrap();
                        let _ = device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
                    }
                }
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                best = best.min(start.elapsed().as_secs_f64() * 1000.0 / 20.0);
            }
            best
        };
        let with_ms = time_block(&mut field, true, &mut forge);
        if std::env::var("GA_CORE_PASS_TIMING").is_ok_and(|v| v == "1") {
            // Per pass, from GPU timestamps: 12 frames, each waited on.
            crate::pass_timing::init(device, queue);
            for _ in 0..14 {
                crate::pass_timing::begin_frame(true);
                spec_time.set(spec_time.get() + dt);
                (look.animate)(&mut field.spec, spec_time.get());
                field.update(queue, dt);
                let scene = ForgeScene {
                    camera: look.camera,
                    prev_camera: look.camera,
                    lights: look.lights.clone(),
                    fog: look.fog,
                    optics: look.optics,
                    ambient: look.ambient,
                    meshes: meshes(),
                    particles: None,
                    swarm: None,
                    particle_systems: Vec::new(),
                    splats: Vec::new(),
                    fields: vec![&field],
                    time: 3.0 + spec_time.get(),
                };
                let mut encoder = device.create_command_encoder(&Default::default());
                forge.render(device, queue, &mut encoder, &scene, &output_view);
                crate::pass_timing::resolve(&mut encoder);
                queue.submit([encoder.finish()]);
                crate::pass_timing::after_submit();
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
            }
            crate::pass_timing::begin_frame(true);
            if let Some(r) = crate::pass_timing::report() {
                let mut passes: Vec<_> = r.passes.iter().map(|(k, (ms, n))| (k.clone(), ms / (*n).max(1) as f64)).collect();
                passes.sort_by(|a, b| b.1.total_cmp(&a.1));
                for (k, ms) in passes {
                    eprintln!("[field stills]   {:<24} {ms:>6.2} ms", k);
                }
            }
            crate::pass_timing::shutdown();
        }
        let without_ms = time_block(&mut field, false, &mut forge);
        // Settle the picture again (temporal AA) after the timing runs.
        forge.reset_history();
        for _ in 0..24 {
            render(&mut field, true, &mut forge, true);
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let pixels = read_texture(&gpu, &output, 4);
        let path = dir.join(format!("{}.png", look.name));
        image::save_buffer(&path, &pixels, W, H, image::ColorType::Rgba8).unwrap();
        let mean = pixels.chunks(4).map(|p| p[0] as f64 + p[1] as f64 + p[2] as f64).sum::<f64>() / (W * H * 3) as f64;
        let line = format!(
            "{:<20} {:>9} particles  frame {:>6.2} ms  field {:>6.2} ms  (rest {:>5.2} ms)  mean {:>5.1}  memory {:>5} MB  built in {:.1}s",
            look.name,
            field.spec.count,
            with_ms,
            with_ms - without_ms,
            without_ms,
            mean,
            field.memory_bytes() / 1_000_000,
            started.elapsed().as_secs_f32()
        );
        eprintln!("[field stills] {line}");
        eprintln!("[field stills] wrote {}", path.display());
        report.push((look.name, line, pixels));
    }
    // A contact sheet: every still at a quarter, three across.
    if report.len() > 1 {
        let (tw, th) = (W / 3, H / 3);
        let cols = 3u32;
        let rows = (report.len() as u32).div_ceil(cols);
        let mut sheet = image::RgbaImage::new(tw * cols, th * rows);
        for (k, (_, _, pixels)) in report.iter().enumerate() {
            let img = image::RgbaImage::from_raw(W, H, pixels.clone()).unwrap();
            let small = image::imageops::resize(&img, tw, th, image::imageops::FilterType::Triangle);
            image::imageops::overlay(&mut sheet, &small, i64::from((k as u32 % cols) * tw), i64::from((k as u32 / cols) * th));
        }
        sheet.save(dir.join("contact-sheet.png")).unwrap();
    }
    std::fs::write(dir.join("report.txt"), report.iter().map(|r| r.1.clone() + "\n").collect::<String>()).unwrap();
    let _ = device.poll(wgpu::PollType::wait_indefinitely());
    let errors = gpu.errors.lock().unwrap();
    assert!(errors.is_empty(), "GPU errors: {:?}", *errors);
}
