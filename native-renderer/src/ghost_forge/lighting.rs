//! Clustered light culling, projected-influence shadow priority with
//! hysteresis, emissive bounce estimation, and screen-space contact shadows.
//!
//! Cluster grid: 16 x 12 x 8 = 1,536 frustum clusters (6 KiB uniform array of
//! 384 vec4u). Each cluster stores a bitmask of the up to `MAX_LIGHTS` (16)
//! spot lights whose conservative bounding volume intersects that cluster's
//! view-space frustum cell. Works identically in landscape, portrait, and
//! rolled cameras, and supports `GA_FORGE_UNCLUSTERED=1` for matched A/B
//! comparisons against the full fragment light loop.

use super::camera::{Camera, Mat4, Vec3, inverse, normalize, sub, transform_point};
use super::{GpuLight, MAX_LIGHTS, MAX_SHADOWED, SpotLight};

pub(crate) const CLUSTER_X: usize = 16;
pub(crate) const CLUSTER_Y: usize = 12;
pub(crate) const CLUSTER_Z: usize = 8;
pub(crate) const CLUSTER_COUNT: usize = CLUSTER_X * CLUSTER_Y * CLUSTER_Z;
pub(crate) const CLUSTER_VEC4S: usize = CLUSTER_COUNT / 4;

/// Shadow layer hysteresis multiplier: an already-shadowed light keeps its
/// layer unless a challenger beats its projected influence by > 18%.
const SHADOW_HYSTERESIS: f32 = 1.18;

/// Tracks stable shadow-layer assignments across frames so shadow maps do not
/// flicker or shuffle slots when two lights cross in visual importance.
#[derive(Clone, Debug, Default)]
pub(crate) struct ShadowPriority {
    /// For each shadow layer `0..MAX_SHADOWED`, the light index assigned last frame.
    assigned: [Option<usize>; MAX_SHADOWED],
}

impl ShadowPriority {
    /// Reset shadow assignments (e.g. on a hard cut or scene swap).
    pub(crate) fn reset(&mut self) {
        self.assigned = [None; MAX_SHADOWED];
    }

    /// Assign up to `MAX_SHADOWED` shadow layers to `lights` by projected
    /// visual influence in `camera`, preserving existing layer indices for
    /// lights that stay in the top set. Returns `Some(layer)` per light index.
    pub(crate) fn assign(&mut self, lights: &[SpotLight], camera: &Camera, aspect: f32) -> [Option<usize>; MAX_LIGHTS] {
        let count = lights.len().min(MAX_LIGHTS);
        let mut out = [None; MAX_LIGHTS];
        let mut candidates: Vec<(usize, f32)> = Vec::with_capacity(count);
        let vp = camera.view_projection(aspect);
        let planes = frustum_planes(&vp);
        for (i, spot) in lights.iter().take(count).enumerate() {
            if !spot.casts_shadow {
                continue;
            }
            let mut score = projected_influence(spot, camera, &planes);
            if self.assigned.contains(&Some(i)) {
                score *= SHADOW_HYSTERESIS;
            }
            candidates.push((i, score));
        }
        // Deterministic tie-break by light index so equal scores never thrash.
        candidates.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        candidates.truncate(MAX_SHADOWED);

        let winners: Vec<usize> = candidates.iter().map(|(i, _)| *i).collect();
        let mut next = [None; MAX_SHADOWED];
        // First pass: keep winners on their existing shadow layer index.
        for (layer, prev) in self.assigned.iter().enumerate() {
            if let Some(idx) = *prev
                && winners.contains(&idx)
            {
                next[layer] = Some(idx);
                out[idx] = Some(layer);
            }
        }
        // Second pass: assign newly promoted winners into free layers.
        for idx in winners {
            if out[idx].is_some() {
                continue;
            }
            if let Some(layer) = next.iter().position(Option::is_none) {
                next[layer] = Some(idx);
                out[idx] = Some(layer);
            }
        }
        self.assigned = next;
        out
    }
}

/// Pack `lights` for the GPU using pre-assigned shadow layers.
pub(crate) fn pack_lights_with_layers(lights: &[SpotLight], layers: &[Option<usize>; MAX_LIGHTS]) -> Vec<GpuLight> {
    lights
        .iter()
        .take(MAX_LIGHTS)
        .enumerate()
        .map(|(i, spot)| {
            let shadow = layers[i].map_or(-1.0, |l| l as f32);
            let dir = normalize(sub(spot.target, spot.position));
            GpuLight {
                view_proj: spot.view_projection(),
                pos: [spot.position[0], spot.position[1], spot.position[2], shadow],
                dir: [dir[0], dir[1], dir[2], spot.outer_angle.cos()],
                color: [
                    spot.color[0] * spot.intensity,
                    spot.color[1] * spot.intensity,
                    spot.color[2] * spot.intensity,
                    spot.inner_angle.cos(),
                ],
                params: [spot.gobo, spot.softness.abs(), spot.gobo_scale, if spot.softness < 0.0 { -0.0006 } else { 0.0006 }],
                gobo: [-1.0, 0.0, 0.0, 0.0],
                shaping: [0.0, 0.0, 1.0, 0.0],
                barn_doors: [0.0; 4],
            }
        })
        .collect()
}

/// Pack `lights` for the GPU using prioritized, hysteresis-stabilized shadow
/// layer assignment.
pub(crate) fn pack_lights_prioritized(
    lights: &[SpotLight],
    camera: &Camera,
    aspect: f32,
    priority: &mut ShadowPriority,
) -> (Vec<GpuLight>, [Option<usize>; MAX_LIGHTS]) {
    let layers = priority.assign(lights, camera, aspect);
    (pack_lights_with_layers(lights, &layers), layers)
}

/// Spotlight effective range (m) where irradiance drops below 0.005.
pub(crate) fn spot_range(spot: &SpotLight) -> f32 {
    let peak = spot.color[0].max(spot.color[1]).max(spot.color[2]).max(0.0) * spot.intensity.max(0.0);
    if peak <= 1e-6 {
        return 0.0;
    }
    (peak / 0.005).sqrt().clamp(1.5, 60.0)
}

/// Conservative bounding sphere `(center, radius)` of a spotlight cone in world space.
pub(crate) fn spot_bounding_sphere(spot: &SpotLight) -> (Vec3, f32) {
    let range = spot_range(spot);
    if range <= 0.0 {
        return (spot.position, 0.0);
    }
    let dir = normalize(sub(spot.target, spot.position));
    let alpha = spot.outer_angle.clamp(0.01, 1.52);
    let (dist, radius) = if alpha > std::f32::consts::FRAC_PI_4 {
        (range * alpha.cos(), range * alpha.sin())
    } else {
        let r = range / (2.0 * alpha.cos());
        (r, r)
    };
    let center = [
        spot.position[0] + dir[0] * dist,
        spot.position[1] + dir[1] * dist,
        spot.position[2] + dir[2] * dist,
    ];
    (center, radius + 0.15)
}

fn projected_influence(spot: &SpotLight, camera: &Camera, planes: &[[f32; 4]; 6]) -> f32 {
    let luma = (0.2126 * spot.color[0] + 0.7152 * spot.color[1] + 0.0722 * spot.color[2]).max(0.0) * spot.intensity.max(0.0);
    if luma <= 1e-6 {
        return 0.0;
    }
    let (center, radius) = spot_bounding_sphere(spot);
    let in_frustum = planes.iter().all(|p| p[0] * center[0] + p[1] * center[1] + p[2] * center[2] + p[3] >= -radius);
    let vis = if in_frustum { 1.0 } else { 0.15 };
    // Projected solid angle of the lit cone toward the camera + target proximity.
    let to_target = sub(spot.target, camera.target);
    let d2 = to_target[0] * to_target[0] + to_target[1] * to_target[1] + to_target[2] * to_target[2];
    let cone_factor = (1.0 - spot.outer_angle.clamp(0.05, 1.5).cos()).max(0.05);
    vis * luma * cone_factor / (1.0 + d2 * 0.25)
}

/// Extract 6 normalized clip-space frustum planes (left, right, bottom, top, near, far)
/// for WebGPU/wgpu NDC z in `[0, 1]`.
fn frustum_planes(vp: &Mat4) -> [[f32; 4]; 6] {
    let row = |r: usize| [vp[0][r], vp[1][r], vp[2][r], vp[3][r]];
    let (r0, r1, r2, r3) = (row(0), row(1), row(2), row(3));
    let add = |a: [f32; 4], b: [f32; 4]| [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]];
    let sub4 = |a: [f32; 4], b: [f32; 4]| [a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3]];
    let norm = |p: [f32; 4]| {
        let len = (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt().max(1e-8);
        [p[0] / len, p[1] / len, p[2] / len, p[3] / len]
    };
    [
        norm(add(r3, r0)),  // left:   w + x >= 0
        norm(sub4(r3, r0)), // right:  w - x >= 0
        norm(add(r3, r1)),  // bottom: w + y >= 0
        norm(sub4(r3, r1)), // top:    w - y >= 0
        norm(r2),           // near:   z >= 0
        norm(sub4(r3, r2)), // far:    w - z >= 0
    ]
}

fn unclustered_override() -> bool {
    static OVERRIDE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *OVERRIDE.get_or_init(|| std::env::var("GA_FORGE_UNCLUSTERED").is_ok_and(|v| v == "1"))
}

/// Build the 16 x 12 x 8 frustum cluster bitmask array (packed as 384 `vec4u`
/// for the GPU uniform buffer). Each bit `i` indicates spotlight `i` can
/// affect fragments inside that cluster.
pub(crate) fn build_clusters(lights: &[SpotLight], camera: &Camera, aspect: f32) -> [[u32; 4]; CLUSTER_VEC4S] {
    let count = lights.len().min(MAX_LIGHTS);
    let mut masks = [0u32; CLUSTER_COUNT];
    if count == 0 {
        return pack_cluster_vec4s(&masks);
    }
    if unclustered_override() {
        let all = if count >= 32 { u32::MAX } else { (1u32 << count) - 1 };
        masks.fill(all);
        return pack_cluster_vec4s(&masks);
    }

    let view = camera.view();
    let proj = camera.projection(aspect);
    let inv_proj = inverse(&proj);
    let near = camera.near.max(0.05);
    let far = camera.far.max(near + 1.0);
    let ratio = far / near;

    // Precompute view-space bounding spheres and apex/direction for every light.
    let mut view_lights: Vec<(u32, Vec3, f32, Vec3, Vec3)> = Vec::with_capacity(count);
    for (i, spot) in lights.iter().take(count).enumerate() {
        let (world_center, radius) = spot_bounding_sphere(spot);
        if radius <= 0.0 {
            continue;
        }
        let vc = transform_point(&view, world_center);
        let va = transform_point(&view, spot.position);
        let vt = transform_point(&view, spot.target);
        let vdir = normalize(sub([vt[0], vt[1], vt[2]], [va[0], va[1], va[2]]));
        view_lights.push((1u32 << i, [vc[0], vc[1], vc[2]], radius, [va[0], va[1], va[2]], vdir));
    }

    // Unproject a tile corner on the z = 1 plane in view space (view_z = -1)
    // using inv_proj at NDC z = 0.5, then scale by slice depth.
    let ray_xy = |ndc_x: f32, ndc_y: f32| -> [f32; 2] {
        let p = transform_point(&inv_proj, [ndc_x, ndc_y, 0.5]);
        let w = p[3].abs().max(1e-8);
        let vx = p[0] / w;
        let vy = p[1] / w;
        let vz = (-p[2] / w).max(1e-5);
        [vx / vz, vy / vz]
    };

    // Precompute view-space ray slopes at every tile boundary (17 x 13).
    let mut rx = [0.0f32; CLUSTER_X + 1];
    let mut ry = [0.0f32; CLUSTER_Y + 1];
    for x in 0..=CLUSTER_X {
        let ndc_x = (x as f32 / CLUSTER_X as f32) * 2.0 - 1.0;
        rx[x] = ray_xy(ndc_x, 0.0)[0];
    }
    for y in 0..=CLUSTER_Y {
        // Screen y = 0 is top (ndc_y = +1), y = CLUSTER_Y is bottom (ndc_y = -1).
        let ndc_y = 1.0 - (y as f32 / CLUSTER_Y as f32) * 2.0;
        ry[y] = ray_xy(0.0, ndc_y)[1];
    }

    // Small guard band in NDC slope (~2% of a tile) covers TAA subpixel jitter.
    let pad_x = (rx[CLUSTER_X] - rx[0]).abs() / CLUSTER_X as f32 * 0.05;
    let pad_y = (ry[0] - ry[CLUSTER_Y]).abs() / CLUSTER_Y as f32 * 0.05;

    for tz in 0..CLUSTER_Z {
        let z0 = near * ratio.powf(tz as f32 / CLUSTER_Z as f32);
        let z1 = near * ratio.powf((tz + 1) as f32 / CLUSTER_Z as f32);
        let min_z = -z1;
        let max_z = -z0;
        for ty in 0..CLUSTER_Y {
            let y_top = ry[ty] + pad_y;
            let y_bot = ry[ty + 1] - pad_y;
            let min_y = (y_bot * z0).min(y_bot * z1);
            let max_y = (y_top * z0).max(y_top * z1);
            for tx in 0..CLUSTER_X {
                let x_l = rx[tx] - pad_x;
                let x_r = rx[tx + 1] + pad_x;
                let min_x = (x_l * z0).min(x_l * z1);
                let max_x = (x_r * z0).max(x_r * z1);
                let mut mask = 0u32;
                for &(bit, c, r, apex, dir) in &view_lights {
                    if !sphere_aabb(c, r, [min_x, min_y, min_z], [max_x, max_y, max_z]) {
                        continue;
                    }
                    // Reject if the entire cluster AABB lies behind the spotlight apex plane.
                    let furthest = [
                        if dir[0] >= 0.0 { max_x } else { min_x },
                        if dir[1] >= 0.0 { max_y } else { min_y },
                        if dir[2] >= 0.0 { max_z } else { min_z },
                    ];
                    let fwd = (furthest[0] - apex[0]) * dir[0]
                        + (furthest[1] - apex[1]) * dir[1]
                        + (furthest[2] - apex[2]) * dir[2];
                    if fwd < -0.15 {
                        continue;
                    }
                    mask |= bit;
                }
                masks[(tz * CLUSTER_Y + ty) * CLUSTER_X + tx] = mask;
            }
        }
    }
    pack_cluster_vec4s(&masks)
}

fn sphere_aabb(c: Vec3, r: f32, lo: Vec3, hi: Vec3) -> bool {
    let mut d2 = 0.0f32;
    for k in 0..3 {
        let clamped = c[k].clamp(lo[k], hi[k]);
        let diff = c[k] - clamped;
        d2 += diff * diff;
    }
    d2 <= r * r
}

fn pack_cluster_vec4s(masks: &[u32; CLUSTER_COUNT]) -> [[u32; 4]; CLUSTER_VEC4S] {
    let mut out = [[0u32; 4]; CLUSTER_VEC4S];
    for (i, chunk) in masks.chunks_exact(4).enumerate() {
        out[i] = [chunk[0], chunk[1], chunk[2], chunk[3]];
    }
    out
}

/// Estimate soft global emissive bounce radiance from this frame's emissive
/// mesh draws (packed into `frame.plume_width.yzw` for matte/dielectric fill
/// and offscreen reflection tinting).
pub(crate) fn emissive_bounce(draws: &[super::gbuffer::MeshDraw]) -> [f32; 3] {
    let mut sum = [0.0f32; 3];
    for draw in draws {
        let e = draw.material.emissive;
        let peak = e[0].max(e[1]).max(e[2]);
        if peak <= 1e-4 {
            continue;
        }
        // Soft saturation so one neon mesh does not wash out the whole stage.
        let scale = 0.06 / (1.0 + peak * 0.15);
        for k in 0..3 {
            sum[k] += e[k].max(0.0) * scale;
        }
    }
    [sum[0].min(0.45), sum[1].min(0.45), sum[2].min(0.45)]
}

/// WGSL helpers for clustered light lookup, screen-space contact shadows, and
/// offscreen reflection fallback (compiled into `gbuffer.rs` mesh shader).
pub(crate) const LIGHTING_WGSL: &str = r#"
@group(0) @binding(9) var<uniform> light_clusters: array<vec4u, 384>;

fn cluster_light_mask(clip: vec4f, world: vec3f) -> u32 {
    let n_lights = light_count();
    if (n_lights == 0u) { return 0u; }
    let ndc = clip.xy / max(clip.w, 1e-5);
    let tx = clamp(i32(floor((ndc.x * 0.5 + 0.5) * 16.0)), 0, 15);
    let ty = clamp(i32(floor((0.5 - ndc.y * 0.5) * 12.0)), 0, 11);
    let near = max(frame.cam_pos.w, 0.05);
    let far = max(frame.cam_params.x, near + 1.0);
    let vz = max(-(frame.view * vec4f(world, 1.0)).z, near);
    let slice_f = log(vz / near) / max(log(far / near), 1e-4) * 8.0;
    let tz = clamp(i32(floor(slice_f)), 0, 7);
    let idx = u32((tz * 12 + ty) * 16 + tx);
    let pack = light_clusters[idx >> 2u];
    let lane = idx & 3u;
    var mask = pack.x;
    if (lane == 1u) { mask = pack.y; }
    else if (lane == 2u) { mask = pack.z; }
    else if (lane == 3u) { mask = pack.w; }
    let valid = select((1u << n_lights) - 1u, 0xffffffffu, n_lights >= 32u);
    return mask & valid;
}

// Short-range screen-space contact shadow along light vector `l` using last
// frame's depth. Grounds thin ribs, strands, petals and stacked blocks where
// 1024^2 shadow-map bias leaves small gaps.
// `frame.cinema.y` > 0: six steps over a reach that grows with distance (a
// close-up detail and a facade metres away both stay grounded), with or
// without reflections. Otherwise the original four short steps, only while
// reflections are on.
fn contact_shadow(world: vec3f, n: vec3f, l: vec3f) -> f32 {
    let wide = frame.cinema.y > 0.0;
    if (!wide && frame.taa.w <= 0.0) { return 1.0; }
    let jitter = hash3(floor(world * 517.0) + vec3f(frame.misc.z * 0.381));
    let origin = world + n * 0.006;
    var occ = 0.0;
    if (!wide) {
        for (var s = 1; s <= 4; s++) {
            let dist = (f32(s) - 0.5 + 0.5 * jitter) * 0.035;
            let sample_p = origin + l * dist;
            let sc = ssr_prev_screen(sample_p);
            if (sc.z <= 0.0 || sc.z >= 1.0 || any(sc.xy < vec2f(0.0)) || any(sc.xy > vec2f(1.0))) { break; }
            let scene_z = ssr_scene_depth(sc.xy, 0);
            let gap = linear_depth(sc.z) - linear_depth(scene_z);
            if (gap > 0.004 && gap < 0.075) {
                occ = max(occ, 1.0 - smoothstep(0.045, 0.075, gap));
            }
        }
        return 1.0 - occ * 0.65;
    }
    let distance = max(-(frame.view * vec4f(world, 1.0)).z, 0.05);
    let reach = clamp(distance * 0.006, 0.03, 0.12);
    // Thickness a caster is assumed to have, and the depth error a surface
    // may show against last frame's copy of itself (relief finer than it,
    // tiles a centimetre proud of their neighbours, casts nothing here).
    let thick = max(0.05, reach * 0.6);
    let bias = 0.008 + distance * 0.0012;
    for (var s = 1; s <= 6; s++) {
        let dist = (f32(s) - 0.5 + 0.5 * jitter) / 6.0 * reach;
        let sample_p = origin + l * dist;
        let sc = ssr_prev_screen(sample_p);
        if (sc.z <= 0.0 || sc.z >= 1.0 || any(sc.xy < vec2f(0.0)) || any(sc.xy > vec2f(1.0))) { break; }
        let scene_z = ssr_scene_depth(sc.xy, 0);
        let gap = linear_depth(sc.z) - linear_depth(scene_z);
        if (gap > bias && gap < thick) {
            // Nearer the receiver counts fully; at the end of the reach it fades.
            let along = 1.0 - smoothstep(0.6, 1.0, f32(s) / 6.0);
            occ = max(occ, (1.0 - smoothstep(thick * 0.6, thick, gap)) * mix(0.6, 1.0, along));
        }
    }
    return 1.0 - occ * 0.65;
}

// Offscreen reflection fallback: blends studio environment with emissive stage
// bounce and horizon ground warmth so mirror surfaces do not drop to black at
// frame edges in landscape or portrait.
fn reflection_fallback(r: vec3f, rough: f32, emissive_bounce: vec3f) -> vec3f {
    let base = env_specular(r, rough);
    let horizon = exp(-abs(r.y) * 3.5);
    let ground_lift = smoothstep(0.1, -0.5, r.y) * frame.ambient_ground.rgb * 1.6;
    let bounce_lift = emissive_bounce * (0.28 + 0.45 * horizon) * (0.5 + 0.5 * rough);
    return base + ground_lift + bounce_lift;
}
"#;

#[cfg(test)]
mod tests {
    use super::*;

    fn spot(pos: Vec3, target: Vec3, intensity: f32, outer: f32, casts_shadow: bool) -> SpotLight {
        SpotLight {
            position: pos,
            target,
            color: [1.0, 1.0, 1.0],
            intensity,
            outer_angle: outer,
            inner_angle: outer * 0.7,
            gobo: 0.0,
            gobo_scale: 1.0,
            softness: 1.5,
            casts_shadow,
        }
    }

    fn cluster_mask_at(clusters: &[[u32; 4]; CLUSTER_VEC4S], camera: &Camera, aspect: f32, world: Vec3) -> u32 {
        let vp = camera.view_projection(aspect);
        let clip = transform_point(&vp, world);
        let ndc_x = clip[0] / clip[3];
        let ndc_y = clip[1] / clip[3];
        let tx = (((ndc_x * 0.5 + 0.5) * CLUSTER_X as f32).floor() as i32).clamp(0, CLUSTER_X as i32 - 1) as usize;
        let ty = (((0.5 - ndc_y * 0.5) * CLUSTER_Y as f32).floor() as i32).clamp(0, CLUSTER_Y as i32 - 1) as usize;
        let v = transform_point(&camera.view(), world);
        let near = camera.near.max(0.05);
        let far = camera.far.max(near + 1.0);
        let vz = (-v[2]).max(near);
        let tz = (((vz / near).ln() / (far / near).ln() * CLUSTER_Z as f32).floor() as i32).clamp(0, CLUSTER_Z as i32 - 1) as usize;
        let idx = (tz * CLUSTER_Y + ty) * CLUSTER_X + tx;
        clusters[idx >> 2][idx & 3]
    }

    #[test]
    fn shadow_priority_picks_brightest_in_frustum_and_stabilizes_with_hysteresis() {
        let cam = Camera::default();
        let mut prio = ShadowPriority::default();
        // 6 lights: light 5 is the brightest key right on target, light 4 is behind camera.
        let mut lights = vec![
            spot([-3.0, 3.0, 2.0], [0.0, 1.0, 0.0], 80.0, 0.5, true),
            spot([3.0, 3.0, 2.0], [0.0, 1.0, 0.0], 100.0, 0.5, true),
            spot([0.0, 4.0, 2.0], [0.0, 1.0, 0.0], 120.0, 0.5, true),
            spot([-2.0, 2.5, 1.0], [0.0, 1.0, 0.0], 140.0, 0.5, true),
            spot([0.0, 2.0, 18.0], [0.0, 2.0, 25.0], 200.0, 0.3, true), // behind camera
            spot([0.5, 3.0, 2.5], [0.0, 1.0, 0.0], 300.0, 0.5, true),   // brightest key
        ];
        let first = prio.assign(&lights, &cam, 16.0 / 9.0);
        // Lights 5, 3, 2, 1 win the 4 shadow layers (light 0 & behind-camera light 4 excluded).
        assert!(first[5].is_some());
        assert!(first[3].is_some());
        assert!(first[2].is_some());
        assert!(first[1].is_some());
        assert!(first[0].is_none());
        let slot_5 = first[5].unwrap();
        let slot_1 = first[1].unwrap();

        // Raise light 0 slightly above light 1 (110 vs 100): within 18% hysteresis, light 1 keeps its slot!
        lights[0].intensity = 110.0;
        let second = prio.assign(&lights, &cam, 16.0 / 9.0);
        assert_eq!(second[1], Some(slot_1), "hysteresis keeps shadow slot stable on small score crossings");
        assert_eq!(second[5], Some(slot_5), "existing winner keeps exact same shadow layer index");

        // Raise light 0 decisively (250 >> 100 * 1.18): light 0 claims slot_1 while light 5 keeps slot_5.
        lights[0].intensity = 250.0;
        let third = prio.assign(&lights, &cam, 16.0 / 9.0);
        assert_eq!(third[0], Some(slot_1));
        assert_eq!(third[5], Some(slot_5));
        assert!(third[1].is_none());
    }

    #[test]
    fn clustered_lights_cover_tile_edges_and_portrait_without_false_culling() {
        for aspect in [16.0 / 9.0, 9.0 / 16.0] {
            let cam = Camera { position: [0.0, 1.2, 6.0], target: [0.0, 1.0, 0.0], roll: 0.2, ..Camera::default() };
            // Place a narrow spot on the left edge, a spot on the right edge, and a distant off-side spot.
            let lights = vec![
                spot([-1.8, 2.2, 0.5], [-1.8, 0.6, 0.0], 180.0, 0.32, true),
                spot([1.8, 2.2, 0.5], [1.8, 0.6, 0.0], 180.0, 0.32, true),
                spot([25.0, 5.0, -30.0], [25.0, 0.0, -30.0], 10.0, 0.2, false),
            ];
            let clusters = build_clusters(&lights, &cam, aspect);
            // Sample points around the left & right lit pools including exact tile boundaries.
            let left_mask = cluster_mask_at(&clusters, &cam, aspect, [-1.8, 1.0, 0.0]);
            let right_mask = cluster_mask_at(&clusters, &cam, aspect, [1.8, 1.0, 0.0]);
            assert_ne!(left_mask & 1, 0, "left light must illuminate left cluster (aspect={aspect})");
            assert_ne!(right_mask & 2, 0, "right light must illuminate right cluster (aspect={aspect})");
            // Far off-side weak lamp (bit 2) must be culled from center/front clusters.
            let center_mask = cluster_mask_at(&clusters, &cam, aspect, [0.0, 1.0, 0.0]);
            assert_eq!(center_mask & 4, 0, "distant weak off-frustum lamp should be culled at center");
        }
    }
}
