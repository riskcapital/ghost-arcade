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
    OpticsSettings { bloom: 0.05, streak: 0.0, dispersion: 0.001, exposure, shutter: 0.0, vignette: 0.3, dither: 1.0, max_coc: 24.0, aa: false, taa: true, ssr: 0.0, reactive_glass: false, render_scale: 1.0 }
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

// ---- 1. Pigment: three million self-shadowed grains, a slow pour ----

fn pigment() -> Look {
    let n = 3_000_000usize;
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
        density: 0.045,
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

// ---- 2. Mercury murmuration: boids of mirror spheres ----

fn murmuration() -> Look {
    let n = 9_000usize;
    let mut rng = Rng(0x2545_f491_4f6c_dd1d);
    let mut init = FieldInit::default();
    // The flock's shape: a thin sheet twisting through an S, wide in its
    // middle. The birds hold to it loosely, align with their neighbours and
    // ride the flow, so it ripples and thins like a real murmuration.
    let curve = |u: f32| {
        let a = std::f32::consts::PI * (u - 0.5);
        [2.4 * a.sin(), 1.9 + 0.6 * (std::f32::consts::TAU * u).sin(), -0.8 * (2.0 * a).cos()]
    };
    for _ in 0..n {
        let u = rng.next();
        let v = rng.range(-1.0, 1.0);
        let c = curve(u);
        let d = curve((u + 0.01).min(1.0));
        let t = super::camera::normalize(super::camera::sub(d, c));
        let side = super::camera::normalize(super::camera::cross(t, [0.0, 1.0, 0.0]));
        let up = super::camera::cross(side, t);
        let twist = 1.6 * std::f32::consts::PI * u;
        let width = 0.15 + 0.6 * (std::f32::consts::PI * u).sin();
        let j = rng.ball();
        let across = [side[0] * twist.cos() + up[0] * twist.sin(), side[1] * twist.cos() + up[1] * twist.sin(), side[2] * twist.cos() + up[2] * twist.sin()];
        let p: Vec3 = std::array::from_fn(|k| c[k] + across[k] * v * width + j[k] * 0.02);
        init.pos.push([p[0], p[1], p[2], rng.range(0.01, 0.024)]);
        init.vel.push([t[0] * 0.5, t[1] * 0.5, t[2] * 0.5, 0.0]);
        init.home.push([p[0], p[1], p[2], rng.next()]);
        init.home_b.push([p[0], p[1], p[2], 0.0]);
    }
    let spec = FieldSpec {
        count: n as u32,
        neighbours: n as u32,
        cell: 0.1,
        splat: 0..0,
        spheres: 0..n as u32,
        volume_center: [0.0, 1.9, 0.0],
        volume_half: 2.8,
        volume_res: 64,
        density: 0.1,
        extinction: 2.0,
        occlusion: 1.0,
        curl: [0.4, 0.7, 0.12, 0.35],
        drift: [0.0, 0.0, 0.0, 0.6],
        boids: [1.2, 0.0, 0.5, 2.0],
        target: [1.0, 1.4, 0.0, 0.0],
        target2: [0.6, 0.0, 0.0, 0.0],
        phys: [0.0, -10.0, 0.0, 0.05],
        palette: [[0.9, 0.91, 0.93, 0.0], [0.0; 4], [0.0; 4], [0.0; 4]],
        look: [0.0, 0.0, 1.0, 1.0],
        sphere: [1.0, 0.03, 0.0, 1.0],
        sphere2: [1.5, 0.0, 0.0, 6.0],
        ..FieldSpec::default()
    };
    let mut o = optics(1.0);
    o.ssr = 1.0;
    o.max_coc = 30.0;
    Look {
        name: "mercury-murmuration",
        spec,
        init,
        camera: camera([1.2, 1.3, 4.2], [0.0, 1.9, 0.0], 35.0, 2.8),
        lights: vec![
            spot([-2.0, 6.5, 2.5], [0.0, 1.9, 0.0], [1.0, 0.9, 0.8], 1400.0, 0.5, true),
            spot([3.0, 2.2, -4.0], [0.0, 1.9, 0.0], [0.35, 0.55, 1.0], 1200.0, 0.5, false),
        ],
        fog: no_fog(),
        optics: o,
        ambient: Ambient { sky: [0.004, 0.0045, 0.006], ground: [0.001, 0.001, 0.001], strips: 1.2 },
        floor: Some(Material { albedo: [0.015, 0.015, 0.017], roughness: 0.08, metallic: 0.0, emissive: [0.0; 3], clearcoat: 1.0, fade: 12.0, finish: Finish::NONE }),
        preroll: 3.0,
        animate: still_animate,
        point_shadows: false,
        picture: None,
        extra: Vec::new(),
    }
}

// ---- 3. Glass cubes in a vortex, real shadows ----

fn glass_cubes() -> Look {
    let n = 5_000usize;
    let mut rng = Rng(0x0bad_cafe_1234_5678);
    let mut init = FieldInit::default();
    for _ in 0..n {
        let a = rng.range(0.0, std::f32::consts::TAU);
        let y = rng.range(0.2, 3.4);
        let r = 0.2 + 0.32 * y + rng.range(-0.12, 0.12);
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
        volume_res: 48,
        density: 0.0,
        extinction: 0.0,
        curl: [0.12, 0.9, 0.12, 0.3],
        drift: [0.0, 0.0, 0.0, 1.0],
        swirl: [0.0, 1.0, 0.0, 0.9],
        swirl_center: [0.0, 0.0, 0.0, -0.08],
        emit: [3.0, 5.0, 8.0, 0.3],
        emit_center: [0.0, 0.15, 0.0, 0.4],
        phys: [-0.32, 0.05, 0.0, 0.05],
        palette: [[0.8, 0.88, 0.9, 0.0], [0.15, 0.1, 0.08, 1.0], [1.0, 1.0, 1.0, 0.0], [0.55, 0.3, 0.15, 0.0]],
        look: [0.0, 0.0, 1.0, 1.0],
        mesh: [0.0, 0.02, 1.0, 1.1],
        mesh2: [1.0, 0.0, 0.0, 0.25],
        mesh_shape: Shape::Cube,
        ..FieldSpec::default()
    };
    let mut o = optics(1.0);
    o.ssr = 1.0;
    let wall = compose(&translation([0.0, 4.0, -5.2]), &scale([24.0, 10.0, 0.2]));
    let warm_strip = compose(&translation([-1.1, 2.4, -5.0]), &scale([0.55, 4.6, 0.1]));
    let cool_strip = compose(&translation([1.4, 2.4, -5.0]), &scale([0.35, 4.6, 0.1]));
    Look {
        name: "glass-vortex",
        spec,
        init,
        camera: camera([3.6, 1.2, 6.0], [0.0, 1.7, 0.0], 35.0, 5.6),
        lights: vec![
            spot([1.2, 7.5, 1.6], [0.0, 0.0, 0.0], [1.0, 0.95, 0.88], 2600.0, 0.38, true),
            spot([-4.0, 2.0, -2.0], [0.0, 1.5, 0.0], [1.0, 0.45, 0.2], 600.0, 0.45, false),
            spot([4.0, 2.5, -2.5], [0.0, 1.5, 0.0], [0.25, 0.55, 1.0], 600.0, 0.45, false),
        ],
        fog: no_fog(),
        optics: o,
        ambient: Ambient { sky: [0.012, 0.013, 0.015], ground: [0.004, 0.004, 0.004], strips: 0.6 },
        floor: Some(Material { albedo: [0.32, 0.32, 0.33], roughness: 0.35, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.3, fade: 0.0, finish: Finish::NONE }),
        preroll: 6.0,
        animate: still_animate,
        point_shadows: false,
        picture: None,
        extra: vec![
            (wall, Material { albedo: [0.0; 3], roughness: 0.9, metallic: 0.0, emissive: [0.45, 0.43, 0.41], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE }),
            (warm_strip, Material { albedo: [0.0; 3], roughness: 1.0, metallic: 0.0, emissive: [5.0, 3.6, 2.4], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE }),
            (cool_strip, Material { albedo: [0.0; 3], roughness: 1.0, metallic: 0.0, emissive: [1.6, 2.6, 5.0], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE }),
        ],
    }
}

// ---- 4. Atoms: nuclei, orbitals and the web between them ----

fn atoms_animate(spec: &mut FieldSpec, t: f32) {
    // A ring of six, breathing apart and together, turning slowly.
    let mut nuclei = Vec::new();
    for k in 0..6 {
        let a = k as f32 / 6.0 * std::f32::consts::TAU + t * 0.08;
        let r = 1.25 + 0.12 * (t * 0.5 + k as f32).sin();
        nuclei.push([a.cos() * r, 1.7 + 0.35 * (a * 2.0).sin(), a.sin() * r * 0.75, 0.16]);
    }
    spec.nuclei = nuclei;
}

fn atoms() -> Look {
    let n = 420_000usize;
    let balls = 6 * 220;
    let mut rng = Rng(0x1234_5678_9abc_def1);
    let mut init = FieldInit::default();
    for k in 0..n {
        let b = rng.ball();
        init.pos.push([b[0] * 2.0, 1.7 + b[1], b[2] * 2.0, if k < balls { rng.range(0.028, 0.04) } else { 0.002 }]);
        init.vel.push([0.0; 4]);
        init.home.push([0.0, 0.0, 0.0, rng.next()]);
        init.home_b.push([0.0, 0.0, 0.0, 0.0]);
    }
    let links_end = 60_000u32;
    let mut spec = FieldSpec {
        count: n as u32,
        neighbours: links_end,
        cell: 0.17,
        splat: balls as u32..n as u32,
        spheres: 0..balls as u32,
        links: balls as u32..links_end,
        volume_center: [0.0, 1.7, 0.0],
        volume_half: 2.4,
        volume_res: 112,
        density: 0.06,
        extinction: 4.0,
        occlusion: 1.0,
        curl: [0.05, 2.0, 0.2, 0.0],
        drift: [0.0, 0.0, 0.0, 0.5],
        atoms: [6.0, 0.0, 0.35, 1.6],
        atoms2: [3.0, 0.08, 1.4, 0.6],
        target: [2.0, 9.0, 0.0, 0.0],
        target2: [4.5, 0.0, 0.0, 0.0],
        phys: [0.0, -10.0, 0.0, 0.2],
        palette: [[0.55, 0.5, 0.5, 6.0], [0.45, 0.42, 0.45, 0.83], [1.0, 1.0, 1.0, 0.0], [0.0, 0.2, 0.45, 0.0]],
        look: [0.02, 14.0, 1.0, 0.3],
        look2: [0.3, 0.03, 1.0, 0.25],
        look3: [0.25, 0.4, 1.0, 0.45],
        sphere: [1.0, 0.12, 1.0, 0.0],
        sphere2: [1.5, 0.0, 1.2, 6.0],
        conn: [0.15, 2.0, 1.1, 4.0],
        ..FieldSpec::default()
    };
    atoms_animate(&mut spec, 0.0);
    let mut o = optics(1.0);
    o.bloom = 0.08;
    Look {
        name: "atoms",
        spec,
        init,
        camera: camera([0.3, 2.5, 5.6], [0.0, 1.7, 0.0], 35.0, 4.0),
        lights: vec![
            spot([-3.0, 6.0, 3.0], [0.0, 1.6, 0.0], [1.0, 0.9, 0.8], 900.0, 0.5, true),
            spot([3.0, 3.0, -3.0], [0.0, 1.7, 0.0], [0.4, 0.6, 1.0], 400.0, 0.5, false),
        ],
        fog: no_fog(),
        optics: o,
        ambient: Ambient { sky: [0.01, 0.01, 0.014], ground: [0.003, 0.003, 0.003], strips: 0.4 },
        floor: None,
        preroll: 3.0,
        animate: atoms_animate,
        point_shadows: false,
        picture: None,
        extra: Vec::new(),
    }
}

// ---- 5. Constellation: wire solids and the lines between them, shallow focus ----

fn gyroid(p: Vec3) -> f32 {
    let s = 2.6;
    let (x, y, z) = (p[0] * s, p[1] * s, p[2] * s);
    (x.sin() * y.cos() + y.sin() * z.cos() + z.sin() * x.cos()) / s
}

fn constellation() -> Look {
    let n = 36_000usize;
    let wires = 420usize;
    let links_end = 7_000usize;
    let mut rng = Rng(0x5151_7777_aaaa_3333);
    let center = [0.0, 1.6, 0.0];
    let sdf = |p: Vec3| {
        let q = [p[0] - center[0], p[1] - center[1], p[2] - center[2]];
        let ball = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]).sqrt() - 1.9;
        gyroid(q).abs().max(ball) - 0.02
    };
    let pts = sample_sdf(sdf, center, 2.0, 0.03, n, &mut rng);
    let mut init = FieldInit::default();
    for (k, p) in pts.iter().enumerate() {
        let size = if k < wires { rng.range(0.05, 0.15) } else if k < links_end { 0.005 } else { 0.0022 };
        init.pos.push([p[0], p[1], p[2], size]);
        init.vel.push([0.0; 4]);
        init.home.push([p[0], p[1], p[2], rng.next()]);
    }
    init.home_b = init.home.clone();
    let spec = FieldSpec {
        count: n as u32,
        neighbours: links_end as u32,
        cell: 0.42,
        splat: wires as u32..n as u32,
        wires: 0..wires as u32,
        links: 0..links_end as u32,
        volume_center: center,
        volume_half: 2.2,
        volume_res: 64,
        density: 0.0,
        extinction: 0.0,
        curl: [0.12, 0.7, 0.1, 0.0],
        drift: [0.0, 0.0, 0.0, 1.0],
        target: [1.0, 3.0, 0.0, 0.0],
        target2: [1.5, 0.0, 0.0, 0.0],
        phys: [0.0, -10.0, 0.0, 0.1],
        palette: [[0.62, 0.74, 1.0, 2.0], [0.08, 0.06, 0.02, 0.35], [1.0, 1.0, 1.0, 0.0], [0.0, 0.0, 0.0, 0.15]],
        look: [0.15, 3.0, 0.4, 0.0],
        look2: [0.5, 0.05, 1.0, 0.0],
        look3: [0.0, 0.0, 0.0, 0.0],
        wire: [1.4, 0.0, 3.5, 1.0],
        wire_shape: Shape::Icosahedron,
        conn: [0.42, 3.0, 1.1, 2.6],
        ..FieldSpec::default()
    };
    let mut o = optics(1.0);
    o.bloom = 0.1;
    o.max_coc = 32.0;
    Look {
        name: "constellation",
        spec,
        init,
        camera: camera([1.0, 1.9, 3.3], [0.0, 1.6, 0.0], 40.0, 2.0),
        lights: vec![spot([0.0, 6.0, 2.0], [0.0, 1.6, 0.0], [0.8, 0.85, 1.0], 200.0, 0.6, false)],
        fog: no_fog(),
        optics: o,
        ambient: Ambient { sky: [0.004, 0.005, 0.008], ground: [0.001, 0.001, 0.001], strips: 0.0 },
        floor: None,
        preroll: 2.0,
        animate: still_animate,
        point_shadows: false,
        picture: None,
        extra: Vec::new(),
    }
}

// ---- 6. Nebula: soft puffs lit from inside by their own stars ----

fn nebula() -> Look {
    let n = 1_400_000usize;
    let puffs = 3_000usize;
    let mut rng = Rng(0xfeed_beef_0bad_f00d);
    let mut init = FieldInit::default();
    for k in 0..n {
        // A tall rising column, twisting, thicker at its crown.
        let h = rng.next();
        let b = rng.ball();
        let r = 0.35 + 0.9 * h * h;
        let twist = h * 5.0;
        let x = b[0] * r;
        let z = b[2] * r;
        let p = [x * twist.cos() - z * twist.sin(), 0.2 + h * 3.4 + b[1] * 0.2, x * twist.sin() + z * twist.cos()];
        let size = if k < puffs { 1.0 } else { 0.0018 };
        init.pos.push([p[0], p[1], p[2], size]);
        init.vel.push([0.0; 4]);
        init.home.push([p[0], p[1], p[2], rng.next()]);
    }
    init.home_b = init.home.clone();
    let spec = FieldSpec {
        count: n as u32,
        splat: puffs as u32..n as u32,
        soft: 0..puffs as u32,
        volume_center: [0.0, 2.0, 0.0],
        volume_half: 2.4,
        volume_res: 112,
        density: 0.03,
        extinction: 6.0,
        occlusion: 1.0,
        curl: [0.55, 1.7, 0.08, 0.6],
        drift: [0.0, 0.4, 0.0, 1.6],
        swirl: [0.0, 1.0, 0.0, 0.25],
        target: [1.0, 0.8, 0.0, 0.0],
        target2: [0.6, 0.0, 0.0, 0.0],
        phys: [0.0, -10.0, 0.0, 0.1],
        palette: [[0.55, 0.32, 0.52, 2.0], [0.45, 0.3, 0.4, 0.28], [1.0, 1.0, 1.0, 0.0], [0.1, 0.25, 0.45, 0.6]],
        look: [0.012, 30.0, 0.5, 0.04],
        look2: [0.45, 0.04, 1.0, 0.35],
        look3: [0.5, 0.3, 3.0, 0.6],
        puff: [0.22, 0.4, 0.02, 2.2],
        puff2: [0.0, 1.0, 0.0, 0.0],
        ..FieldSpec::default()
    };
    let mut o = optics(1.0);
    o.bloom = 0.09;
    Look {
        name: "nebula",
        spec,
        init,
        camera: camera([0.3, 1.8, 4.9], [0.0, 2.05, 0.0], 32.0, 11.0),
        lights: vec![
            spot([-3.5, 6.5, 1.0], [0.0, 2.2, 0.0], [1.0, 0.7, 0.5], 60.0, 0.5, false),
            spot([3.0, 0.4, -2.5], [0.0, 2.0, 0.0], [0.3, 0.5, 1.0], 70.0, 0.55, false),
        ],
        fog: no_fog(),
        optics: o,
        ambient: Ambient { sky: [0.004, 0.004, 0.007], ground: [0.0; 3], strips: 0.0 },
        floor: None,
        preroll: 2.0,
        animate: still_animate,
        point_shadows: false,
        picture: None,
        extra: Vec::new(),
    }
}

// ---- 7. Born from a picture: a layer's frame, lifted into a form ----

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

fn born() -> Look {
    let n = 1_600_000usize;
    let (pw, ph) = (512u32, 512u32);
    let picture = layer_picture(pw, ph);
    let mut rng = Rng(0x7777_1111_dead_0042);
    // Uniform over the picture: a grain per sample, dark ones too.
    let uv: Vec<Vec3> = (0..n).map(|_| [rng.next(), rng.next(), 0.0]).collect();
    let center = [0.0, 1.6, 0.0];
    let plane = |p: &Vec3| [(p[0] - 0.5) * 2.6, (0.5 - p[1]) * 2.6, 0.0];
    let flat: Vec<Vec3> = uv.iter().map(plane).collect();
    let form = torus_knot_points(n, &mut rng, [0.0, 0.0, 0.0], 0.36);
    let perm = matched_assignment(&flat, &form, &[0, 1, 2]);
    let mut init = FieldInit::default();
    for (k, t) in uv.iter().enumerate() {
        let j = rng.ball();
        let f0 = form[perm[k]];
        let f = [f0[0] + j[0] * 0.035, f0[1] + j[1] * 0.035, f0[2] + j[2] * 0.035];
        let p = plane(t);
        let start = [center[0] + p[0] - 1.3, center[1] + p[1], center[2] + p[2]];
        init.pos.push([start[0], start[1], start[2], 0.002]);
        init.vel.push([0.0; 4]);
        init.home.push([t[0], t[1], 0.0, rng.next()]);
        init.home_b.push([center[0] + f[0] + 1.3, center[1] + f[1], center[2] + f[2], pack_color([1.0, 1.0, 1.0])]);
    }
    let spec = FieldSpec {
        count: n as u32,
        splat: 0..n as u32,
        volume_center: [0.0, 1.6, 0.0],
        volume_half: 2.6,
        volume_res: 128,
        density: 0.035,
        extinction: 5.0,
        occlusion: 1.0,
        curl: [0.25, 1.4, 0.12, 0.5],
        drift: [0.0, 0.0, 0.0, 0.7],
        target: [3.0, 6.0, 0.45, 6.0],
        target2: [3.0, 0.0, 0.0, 0.0],
        phys: [0.0, -10.0, 0.0, 0.1],
        palette: [[0.5, 0.5, 0.5, 0.0], [0.5, 0.5, 0.5, 1.0], [1.0, 1.0, 1.0, 1.0], [0.0, 0.33, 0.67, 0.0]],
        look: [0.0, 0.0, 1.3, 0.6],
        look2: [0.6, 0.05, 1.0, 0.6],
        look3: [0.3, 0.3, 1.0, 0.3],
        layer: [-1.3, 1.6, 0.0, 2.6],
        layer2: [2.6, 0.35, 0.0, 0.0],
        ..FieldSpec::default()
    };
    Look {
        name: "born-from-layer",
        spec,
        init,
        camera: camera([0.4, 1.9, 7.6], [0.0, 1.6, 0.0], 35.0, 5.6),
        lights: vec![
            spot([-2.5, 5.5, 3.5], [0.0, 1.6, 0.0], [1.0, 0.94, 0.86], 900.0, 0.55, true),
            spot([3.5, 3.0, -3.0], [0.5, 1.6, 0.0], [0.5, 0.6, 1.0], 350.0, 0.5, false),
        ],
        fog: no_fog(),
        optics: OpticsSettings { reactive_glass: true, ..optics(1.0) },
        ambient: Ambient { sky: [0.01, 0.01, 0.012], ground: [0.003, 0.003, 0.003], strips: 0.1 },
        floor: Some(Material { albedo: [0.04, 0.04, 0.042], roughness: 0.4, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 9.0, finish: Finish::NONE }),
        preroll: 3.0,
        animate: still_animate,
        point_shadows: true,
        picture: Some((pw, ph, picture)),
        extra: Vec::new(),
    }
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
    let looks: Vec<fn() -> Look> = vec![pigment, murmuration, glass_cubes, atoms, constellation, nebula, born];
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
