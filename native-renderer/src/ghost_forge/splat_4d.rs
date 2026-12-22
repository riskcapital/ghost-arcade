//! Relightable, deformable Gaussian splats in the shared Forge frame.
//!
//! A cloud of anisotropic Gaussians (mean, rotation, scale, opacity and
//! spherical harmonics to band 2) draws into the same G-buffer as meshes
//! and particles, in four GPU stages a frame:
//!
//! 1. **deform** (compute): each Gaussian's mean, rotation and scale move
//!    through a divergence-free curl field and a beat *impulse*: the cloud
//!    breaks into noise-warped shards that fly out, tumble, and spring back
//!    elastically (a damped oscillator tuned to settle within one bar), with
//!    a few loose grains trailing as dust. A per-Gaussian drift integrates
//!    an external velocity grid (the MLS-MPM field later; empty now).
//! 2. **shadows**: each Gaussian's core, as a surfel disc in its own plane,
//!    into every shadowed light's map, so the cloud shadows the stage and
//!    itself.
//! 3. **relight + project** (compute): the DC band becomes an albedo, the
//!    view-dependent bands 1-2 stay as a residual sheen, and the albedo is
//!    lit again by every Forge spot (through its shadow map and gobo), the
//!    environment's irradiance and a GGX lobe, about a normal taken from the
//!    Gaussian's shortest covariance axis. Then the 3D covariance projects
//!    to a screen ellipse (opacity-aware extent) and a 16-bit log-depth key.
//! 4. **sort + draw**: a counting sort (histogram, one-workgroup scan,
//!    scatter) orders the visible splats back to front. Their opaque cores
//!    write `depth` (a few sigma behind the surface), `norm_rough` and
//!    `velocity`, so particles, fog and the optics see them as surfaces;
//!    then the splats blend into `hdr_color` (premultiplied "over") tested
//!    against that depth, so hidden layers cost nothing.
//!
//! Assets: a 3D Gaussian splatting PLY (`scale_*` log, `rot_*` wxyz,
//! `opacity` logit, `f_dc_*`, `f_rest_*`), or a plain coloured point cloud
//! (a LiDAR or photogrammetry scan), whose points become oriented surfels
//! from their neighbours' covariance.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};

use super::camera::{inverse, transform_point, Camera, Mat4};
use super::gbuffer::{DEPTH_FORMAT, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT};
use super::{uniform_layout_entry, GpuLight, FRAME_PRELUDE, LIGHT_FNS};

/// Most Gaussians one cloud takes.
pub(crate) const SPLAT_MAX: usize = 4_000_000;
const SORT_BUCKETS: u64 = 65_536;
const SH_C0: f32 = 0.282_094_8;

/// One Gaussian as the GPU reads it (160 bytes): object-space mean and
/// linear opacity, rotation quaternion (x, y, z, w), linear scale (and a
/// per-Gaussian seed), SH coefficients 0..8 as rgb triples (27 floats).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct GpuGaussian {
    pub(crate) home: [f32; 4],
    pub(crate) rot: [f32; 4],
    pub(crate) scale: [f32; 4],
    pub(crate) sh: [[f32; 4]; 7],
}

impl GpuGaussian {
    fn set_sh(&mut self, coefficient: usize, channel: usize, value: f32) {
        let k = coefficient * 3 + channel;
        self.sh[k / 4][k % 4] = value;
    }

    fn sh(&self, coefficient: usize, channel: usize) -> f32 {
        let k = coefficient * 3 + channel;
        self.sh[k / 4][k % 4]
    }
}

const LIVE_BYTES: u64 = 64;
const PROJECTED_BYTES: u64 = 96;

/// A loaded cloud, normalised like the cloud instruments' scans: centred on
/// its median, 96% of it within 0.5 (so a producer's `scale` is its size).
#[derive(Clone, Debug, Default)]
pub(crate) struct GaussianCloud {
    pub(crate) gaussians: Vec<GpuGaussian>,
    /// Points in the file (diagnostics).
    pub(crate) source_count: u64,
    /// Whether it came with its own covariances and SH (a splat file).
    pub(crate) native: bool,
}

fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

fn hash_seed(i: usize) -> f32 {
    let mut x = (i as u32).wrapping_mul(0x9E37_79B9) ^ 0x85EB_CA6B;
    x ^= x >> 16;
    x = x.wrapping_mul(0x7FEB_352D);
    x ^= x >> 15;
    (x >> 8) as f32 / (1u32 << 24) as f32
}

impl GaussianCloud {
    /// Two braided thermoclines of anisotropic spores. Built once, animated by the splat pass.
    pub(crate) fn thermocline() -> Self {
        const N: usize = 16384;
        let gaussians = (0..N).map(|i| {
            let phase = hash_seed(i) * std::f32::consts::TAU;
            let strand = if i % 2 == 0 { 1.0 } else { -1.0 };
            let width = hash_seed(i + N) - 0.5;
            let x = 7.6 * (phase * 2.0 + strand).sin() + width * 0.8;
            let y = 2.0 + 2.45 * (phase * 3.0 + strand * 1.7).cos() + width * 0.49 + hash_seed(i+N*3)*0.21;
            let z = phase * (32. / std::f32::consts::TAU) - 20.0;
            let mut g = GpuGaussian {
                home: [x, y, z, 0.26],
                rot: [0.,0.,0.,1.],
                scale: [0.008, 0.009, 0.014 + 0.01 * width, hash_seed(i + N * 2)],
                ..Default::default()
            };
            let tint = if strand > 0.0 { [0.08, 0.68, 0.95] } else { [0.41, 0.23, 0.77] };
            for (c, value) in tint.into_iter().enumerate() {
                g.set_sh(0, c, (value - 0.5) / SH_C0);
            }
            g
        }).collect();
        Self { gaussians, source_count: N as u64, native: true }
    }

    /// Read a splat or point-cloud PLY, at most `max` Gaussians evenly over
    /// the file.
    pub(crate) fn read_ply(path: &Path, max: usize) -> Result<Self, String> {
        Self::read_ply_with_progress(path, max, &LoadProgress::new())
    }

    fn read_ply_with_progress(path: &Path, max: usize, progress: &LoadProgress) -> Result<Self, String> {
        let file = std::fs::File::open(path).map_err(|err| format!("{}: {err}", path.display()))?;
        if let Ok(meta) = file.metadata() {
            progress.total.store(meta.len(), std::sync::atomic::Ordering::Relaxed);
        }
        Self::from_reader_with(Counted { inner: file, progress }, max, Some(progress))
    }

    /// A `.ply` or `.splat` file, by extension.
    pub(crate) fn read(path: &Path, max: usize) -> Result<Self, String> {
        Self::read_with_progress(path, max, &LoadProgress::new())
    }

    /// `read`, reporting how far it has got.
    pub(crate) fn read_with_progress(path: &Path, max: usize, progress: &LoadProgress) -> Result<Self, String> {
        let splat = path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("splat"));
        if splat {
            let bytes = std::fs::read(path).map_err(|err| format!("{}: {err}", path.display()))?;
            Self::from_splat_bytes(&bytes, max)
        } else {
            Self::read_ply_with_progress(path, max, progress)
        }
    }

    /// The compact `.splat` layout: 32 bytes a Gaussian — position f32×3,
    /// linear scale f32×3, RGBA u8 (A = opacity), rotation u8×4 (w x y z,
    /// stored as q·128+128). Long files keep an even subset.
    pub(crate) fn from_splat_bytes(bytes: &[u8], max: usize) -> Result<Self, String> {
        const STRIDE: usize = 32;
        let total = bytes.len() / STRIDE;
        if total == 0 {
            return Err(".splat file had no Gaussians".to_string());
        }
        let keep = total.min(max.clamp(1, SPLAT_MAX));
        let f = |b: &[u8], at: usize| f32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]);
        let mut gaussians = Vec::with_capacity(keep);
        for k in 0..keep {
            let i = (k as u64 * total as u64 / keep as u64) as usize;
            let r = &bytes[i * STRIDE..(i + 1) * STRIDE];
            let p = [f(r, 0), f(r, 4), f(r, 8)];
            let s = [f(r, 12), f(r, 16), f(r, 20)];
            if !p.iter().chain(&s).all(|v| v.is_finite()) {
                continue;
            }
            let q = [r[29], r[30], r[31], r[28]].map(|v| (v as f32 - 128.0) / 128.0);
            let len = q.iter().map(|v| v * v).sum::<f32>().sqrt();
            if len <= 1e-6 {
                continue;
            }
            let mut g = GpuGaussian {
                home: [p[0], p[1], p[2], r[27] as f32 / 255.0],
                rot: q.map(|v| v / len),
                scale: [s[0].abs(), s[1].abs(), s[2].abs(), hash_seed(i)],
                ..Default::default()
            };
            for c in 0..3 {
                g.set_sh(0, c, (r[24 + c] as f32 / 255.0 - 0.5) / SH_C0);
            }
            gaussians.push(g);
        }
        if gaussians.is_empty() {
            return Err(".splat file had no usable Gaussians".to_string());
        }
        let mut cloud = Self { gaussians, source_count: total as u64, native: true };
        cloud.normalise();
        Ok(cloud)
    }

    pub(crate) fn from_reader(reader: impl std::io::Read, max: usize) -> Result<Self, String> {
        Self::from_reader_with(reader, max, None)
    }

    fn from_reader_with(reader: impl std::io::Read, max: usize, progress: Option<&LoadProgress>) -> Result<Self, String> {
        use crate::audio_visuals::ply_reader::read_vertex_table;
        let mut names: Vec<String> = [
            "x", "y", "z", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3", "opacity", "f_dc_0", "f_dc_1",
            "f_dc_2", "red", "green", "blue",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        // Up to band 3 in the file (45 rest values); bands 1-2 are kept.
        names.extend((0..45).map(|k| format!("f_rest_{k}")));
        let refs: Vec<&str> = names.iter().map(String::as_str).collect();
        let table = read_vertex_table(reader, &refs, max.clamp(1, SPLAT_MAX))?;
        let has = |k: usize| table.column[k].is_some();
        let native = (3..=10).all(has);
        let rest = (17..17 + 45).filter(|&k| has(k)).count();
        let per_channel = rest / 3;
        let mut positions = Vec::with_capacity(table.rows);
        let mut gaussians = Vec::with_capacity(table.rows);
        for (i, row) in table.values.chunks(table.columns.max(1)).enumerate() {
            let at = |k: usize| table.column[k].map_or(f32::NAN, |c| row[c]);
            let p = [at(0), at(1), at(2)];
            if !p.iter().all(|v| v.is_finite()) {
                continue;
            }
            let mut g = GpuGaussian { home: [p[0], p[1], p[2], 1.0], ..Default::default() };
            if native {
                let q = [at(7), at(8), at(9), at(6)];
                let len = q.iter().map(|v| v * v).sum::<f32>().sqrt();
                if !(len.is_finite() && len > 1e-8) {
                    continue;
                }
                g.rot = q.map(|v| v / len);
                let s = [at(3).exp(), at(4).exp(), at(5).exp()];
                if !s.iter().all(|v| v.is_finite()) {
                    continue;
                }
                g.scale = [s[0], s[1], s[2], hash_seed(i)];
                g.home[3] = sigmoid(at(10));
            } else {
                g.rot = [0.0, 0.0, 0.0, 1.0];
                g.scale[3] = hash_seed(i);
            }
            if has(11) {
                for c in 0..3 {
                    g.set_sh(0, c, at(11 + c));
                }
                for k in 0..per_channel.min(8) {
                    for c in 0..3 {
                        let v = at(17 + c * per_channel + k);
                        g.set_sh(k + 1, c, if v.is_finite() { v } else { 0.0 });
                    }
                }
            } else {
                let unit = if [14, 15, 16].iter().any(|&k| has(k) && at(k) > 1.0) { 1.0 / 255.0 } else { 1.0 };
                for c in 0..3 {
                    let v = if has(14 + c) { at(14 + c) * unit } else { 0.8 };
                    g.set_sh(0, c, (v - 0.5) / SH_C0);
                }
            }
            positions.push(p);
            gaussians.push(g);
        }
        if gaussians.is_empty() {
            return Err("PLY had no usable Gaussians".to_string());
        }
        let mut cloud = Self { gaussians, source_count: table.source_count, native };
        if !native {
            cloud.estimate_surfels(&positions, progress);
        }
        cloud.normalise();
        Ok(cloud)
    }

    /// Centre on the median, 96% within 0.5: positions and scales together.
    fn normalise(&mut self) {
        let points: Vec<[f32; 3]> = self.gaussians.iter().map(|g| [g.home[0], g.home[1], g.home[2]]).collect();
        let (center, scale) = crate::audio_visuals::ply_reader::normalisation(&points);
        for g in &mut self.gaussians {
            for (k, c) in center.iter().enumerate() {
                g.home[k] = (g.home[k] - c) * scale;
                g.scale[k] *= scale;
            }
        }
    }

    /// Points to surfels: each point's neighbours (a hash grid) give a
    /// covariance; its two long axes span the disc, the shortest is the
    /// normal. Sized to the local spacing so the surface closes.
    fn estimate_surfels(&mut self, points: &[[f32; 3]], progress: Option<&LoadProgress>) {
        let n = points.len();
        if let Some(p) = progress {
            p.surfels(0, n);
        }
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        for p in points {
            for k in 0..3 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
            }
        }
        // A cell holding ~8 points of an even surface sampling.
        let extent: f32 = (0..3).map(|k| (hi[k] - lo[k]).max(1e-6)).fold(0.0, f32::max);
        let area_guess = (0..3).map(|k| (hi[k] - lo[k]).max(extent * 0.05)).collect::<Vec<_>>();
        let area = 2.0 * (area_guess[0] * area_guess[1] + area_guess[1] * area_guess[2] + area_guess[0] * area_guess[2]);
        let spacing = (area / n as f32).sqrt();
        let cell = (spacing * 2.8).max(extent * 1e-5);
        let key = |p: &[f32; 3]| -> (i32, i32, i32) {
            (((p[0] - lo[0]) / cell) as i32, ((p[1] - lo[1]) / cell) as i32, ((p[2] - lo[2]) / cell) as i32)
        };
        let mut grid: HashMap<(i32, i32, i32), Vec<u32>> = HashMap::with_capacity(n / 4);
        for (i, p) in points.iter().enumerate() {
            grid.entry(key(p)).or_default().push(i as u32);
        }
        let mut near: Vec<(f32, u32)> = Vec::with_capacity(64);
        for (i, p) in points.iter().enumerate() {
            if let Some(progress) = progress
                && i % 16_384 == 0
            {
                progress.surfels(i, n);
            }
            near.clear();
            let (cx, cy, cz) = key(p);
            for dz in -1..=1 {
                for dy in -1..=1 {
                    for dx in -1..=1 {
                        if let Some(list) = grid.get(&(cx + dx, cy + dy, cz + dz)) {
                            for &j in list {
                                let q = points[j as usize];
                                let d2 = (q[0] - p[0]).powi(2) + (q[1] - p[1]).powi(2) + (q[2] - p[2]).powi(2);
                                near.push((d2, j));
                            }
                        }
                    }
                }
            }
            let k = near.len().min(16);
            if k > 1 {
                near.select_nth_unstable_by(k - 1, |a, b| a.0.total_cmp(&b.0));
            }
            let neighbours = &near[..k];
            let local = if k >= 7 {
                let mut d: Vec<f32> = neighbours.iter().map(|v| v.0).collect();
                d.select_nth_unstable_by(6, f32::total_cmp);
                d[6].sqrt()
            } else {
                spacing
            };
            let mut mean = [0.0f32; 3];
            for (_, j) in neighbours {
                for (a, m) in mean.iter_mut().enumerate() {
                    *m += points[*j as usize][a];
                }
            }
            let inv = 1.0 / k.max(1) as f32;
            mean.iter_mut().for_each(|m| *m *= inv);
            let mut cov = [[0.0f32; 3]; 3];
            for (_, j) in neighbours {
                let q = points[*j as usize];
                let d = [q[0] - mean[0], q[1] - mean[1], q[2] - mean[2]];
                for (a, row) in cov.iter_mut().enumerate() {
                    for (b, value) in row.iter_mut().enumerate() {
                        *value += d[a] * d[b] * inv;
                    }
                }
            }
            let (values, vectors) = symmetric_eigen(cov);
            // Sort axes long to short.
            let mut order = [0usize, 1, 2];
            order.sort_by(|&a, &b| values[b].total_cmp(&values[a]));
            let axes = order.map(|a| [vectors[0][a], vectors[1][a], vectors[2][a]]);
            let mut m = [axes[0], axes[1], cross3(axes[0], axes[1])];
            if k < 4 {
                m = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
            }
            let ratio = (values[order[0]].max(1e-12) / values[order[1]].max(1e-12)).sqrt().clamp(1.0, 1.8);
            // Wide enough that neighbours overlap into a closed surface: thinner
            // discs left pinholes the back of the scan (lit from behind) showed through.
            let tangent = local.clamp(spacing * 0.4, spacing * 3.0) * 0.55;
            let g = &mut self.gaussians[i];
            g.scale[0] = tangent * ratio.sqrt();
            g.scale[1] = tangent / ratio.sqrt();
            g.scale[2] = tangent * 0.12;
            g.rot = quat_from_columns(m);
            g.home[3] = 0.97;
        }
    }

    /// A procedural cloud for tests: a shell of surfels on a sphere.
    #[cfg(test)]
    pub(crate) fn test_sphere(count: usize) -> Self {
        let mut points = Vec::with_capacity(count);
        let golden = std::f32::consts::PI * (3.0 - 5f32.sqrt());
        for i in 0..count {
            let y = 1.0 - 2.0 * (i as f32 + 0.5) / count as f32;
            let r = (1.0 - y * y).sqrt();
            let a = golden * i as f32;
            points.push([r * a.cos() * 0.5, y * 0.5, r * a.sin() * 0.5]);
        }
        let mut cloud = Self {
            gaussians: points
                .iter()
                .enumerate()
                .map(|(i, p)| {
                    let mut g = GpuGaussian { home: [p[0], p[1], p[2], 1.0], rot: [0.0, 0.0, 0.0, 1.0], ..Default::default() };
                    g.scale[3] = hash_seed(i);
                    for c in 0..3 {
                        g.set_sh(0, c, (0.75 - 0.5) / SH_C0);
                    }
                    g
                })
                .collect(),
            source_count: count as u64,
            native: false,
        };
        cloud.estimate_surfels(&points, None);
        cloud
    }

    /// Each Gaussian split into `k` smaller ones across its own plane (a
    /// denser cloud of the same surface: the 500k gate from a 170k scan).
    #[cfg(test)]
    pub(crate) fn densify(&self, k: usize) -> Self {
        let mut out = Vec::with_capacity(self.gaussians.len() * k);
        for (i, g) in self.gaussians.iter().enumerate() {
            let q = g.rot;
            let col = |c: usize| -> [f32; 3] {
                let (x, y, z, w) = (q[0], q[1], q[2], q[3]);
                match c {
                    0 => [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y)],
                    _ => [2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x)],
                }
            };
            let (a, b) = (col(0), col(1));
            for j in 0..k {
                let angle = (j as f32 + hash_seed(i)) * std::f32::consts::TAU / k as f32;
                let (u, v) = (angle.cos() * g.scale[0] * 0.6, angle.sin() * g.scale[1] * 0.6);
                let mut d = *g;
                for c in 0..3 {
                    d.home[c] += a[c] * u + b[c] * v;
                }
                let shrink = 1.0 / (k as f32).sqrt() * 1.3;
                d.scale[0] *= shrink;
                d.scale[1] *= shrink;
                d.scale[3] = hash_seed(i * k + j + 7);
                out.push(d);
            }
        }
        Self { gaussians: out, source_count: self.source_count, native: self.native }
    }

    /// The colour a viewer sees head-on, sRGB-ish 0..1 (tests).
    #[cfg(test)]
    pub(crate) fn dc_color(&self, i: usize) -> [f32; 3] {
        std::array::from_fn(|c| 0.5 + SH_C0 * self.gaussians[i].sh(0, c))
    }
}

fn cross3(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// Eigenvalues and eigenvectors (columns) of a symmetric 3x3 (Jacobi).
fn symmetric_eigen(mut a: [[f32; 3]; 3]) -> ([f32; 3], [[f32; 3]; 3]) {
    let mut v = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    for _ in 0..12 {
        let off = a[0][1].abs() + a[0][2].abs() + a[1][2].abs();
        if off < 1e-20 {
            break;
        }
        for (p, q) in [(0, 1), (0, 2), (1, 2)] {
            if a[p][q].abs() < 1e-30 {
                continue;
            }
            let theta = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
            let t = theta.signum() / (theta.abs() + (theta * theta + 1.0).sqrt());
            let t = if theta == 0.0 { 1.0 } else { t };
            let c = 1.0 / (t * t + 1.0).sqrt();
            let s = t * c;
            for row in &mut a {
                let (akp, akq) = (row[p], row[q]);
                row[p] = c * akp - s * akq;
                row[q] = s * akp + c * akq;
            }
            #[allow(clippy::needless_range_loop)] // rows p and q are rotated together
            for k in 0..3 {
                let (apk, aqk) = (a[p][k], a[q][k]);
                a[p][k] = c * apk - s * aqk;
                a[q][k] = s * apk + c * aqk;
            }
            for row in &mut v {
                let (vkp, vkq) = (row[p], row[q]);
                row[p] = c * vkp - s * vkq;
                row[q] = s * vkp + c * vkq;
            }
        }
    }
    ([a[0][0], a[1][1], a[2][2]], v)
}

/// Quaternion (x, y, z, w) of the rotation whose columns are `m`.
fn quat_from_columns(m: [[f32; 3]; 3]) -> [f32; 4] {
    // r[row][col] = m[col][row]
    let r = |row: usize, col: usize| m[col][row];
    let trace = r(0, 0) + r(1, 1) + r(2, 2);
    let q = if trace > 0.0 {
        let s = (trace + 1.0).sqrt() * 2.0;
        [(r(2, 1) - r(1, 2)) / s, (r(0, 2) - r(2, 0)) / s, (r(1, 0) - r(0, 1)) / s, 0.25 * s]
    } else if r(0, 0) > r(1, 1) && r(0, 0) > r(2, 2) {
        let s = (1.0 + r(0, 0) - r(1, 1) - r(2, 2)).max(1e-12).sqrt() * 2.0;
        [0.25 * s, (r(0, 1) + r(1, 0)) / s, (r(0, 2) + r(2, 0)) / s, (r(2, 1) - r(1, 2)) / s]
    } else if r(1, 1) > r(2, 2) {
        let s = (1.0 + r(1, 1) - r(0, 0) - r(2, 2)).max(1e-12).sqrt() * 2.0;
        [(r(0, 1) + r(1, 0)) / s, 0.25 * s, (r(1, 2) + r(2, 1)) / s, (r(0, 2) - r(2, 0)) / s]
    } else {
        let s = (1.0 + r(2, 2) - r(0, 0) - r(1, 1)).max(1e-12).sqrt() * 2.0;
        [(r(0, 2) + r(2, 0)) / s, (r(1, 2) + r(2, 1)) / s, 0.25 * s, (r(1, 0) - r(0, 1)) / s]
    };
    let len = q.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-12);
    q.map(|v| v / len)
}

/// How far a read has got, for the app's progress (`forge_splat_loads`):
/// the file's bytes read, then (a plain point cloud) the surfels shaped.
#[derive(Debug, Default)]
pub(crate) struct LoadProgress {
    bytes: std::sync::atomic::AtomicU64,
    total: std::sync::atomic::AtomicU64,
    /// Surfels shaped, per mille; `u32::MAX` until that stage starts.
    surfels: std::sync::atomic::AtomicU32,
}

/// What a read in progress is doing.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum LoadStage {
    Read,
    Surfels,
}

impl LoadProgress {
    fn new() -> Self {
        let p = Self::default();
        p.surfels.store(u32::MAX, std::sync::atomic::Ordering::Relaxed);
        p
    }

    /// The stage, and how far through the whole read (0..1): the file is
    /// the first 70% for a point cloud (its surfels the rest), all of it for
    /// a splat file.
    pub(crate) fn get(&self) -> (LoadStage, f32) {
        use std::sync::atomic::Ordering::Relaxed;
        let total = self.total.load(Relaxed).max(1) as f32;
        let read = (self.bytes.load(Relaxed) as f32 / total).clamp(0.0, 1.0);
        match self.surfels.load(Relaxed) {
            u32::MAX => (LoadStage::Read, read * 0.7),
            done => (LoadStage::Surfels, 0.7 + 0.3 * (done as f32 / 1000.0).clamp(0.0, 1.0)),
        }
    }

    fn surfels(&self, done: usize, of: usize) {
        self.surfels.store((done * 1000 / of.max(1)) as u32, std::sync::atomic::Ordering::Relaxed);
    }
}

/// A reader that counts its bytes into a `LoadProgress`.
struct Counted<'a, R> {
    inner: R,
    progress: &'a LoadProgress,
}

impl<R: std::io::Read> std::io::Read for Counted<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.progress.bytes.fetch_add(n as u64, std::sync::atomic::Ordering::Relaxed);
        Ok(n)
    }
}

/// A splat file read on a worker thread; the render thread only looks.
///
/// Reads are shared: the app preloads a Splat layer's file before it hands
/// the layer to Apparition (`forge_splat_preload`), and the Forge layer that
/// then asks for the same file gets the same read, finished or not. A
/// finished cloud is kept a while after the last ask, so switching Relight
/// off and on, or back to a file just used, does not read it again.
#[derive(Debug)]
pub(crate) struct SplatLoad {
    pub(crate) path: String,
    /// Most Gaussians it reads (`maxSplats`).
    pub(crate) max: usize,
    state: Mutex<Option<Result<Arc<GaussianCloud>, String>>>,
    /// When it started (a failed read is tried again a little later).
    pub(crate) started: std::time::Instant,
    progress: LoadProgress,
}

/// Every read, and when it was last asked for.
static LOADS: Mutex<Vec<(Arc<SplatLoad>, std::time::Instant)>> = Mutex::new(Vec::new());
/// How long a finished cloud nobody draws is kept.
const LOAD_KEEP: std::time::Duration = std::time::Duration::from_secs(120);
/// At most this many finished clouds nobody draws are kept (each is ~160 bytes a Gaussian).
const LOAD_KEEP_IDLE: usize = 2;

impl SplatLoad {
    /// The read of `path` (at most `max` Gaussians): one already under way
    /// or kept that serves it, or a new one.
    pub(crate) fn start(path: String, max: usize) -> Arc<Self> {
        let Ok(mut loads) = LOADS.lock() else { return Self::spawn(path, max) };
        let now = std::time::Instant::now();
        // Forget failures (they are tried again) and idle clouds past their time.
        loads.retain(|(load, asked)| {
            !matches!(load.ready(), Err(_)) && (Arc::strong_count(load) > 1 || asked.elapsed() < LOAD_KEEP)
        });
        let mut idle: Vec<usize> = (0..loads.len()).filter(|&i| Arc::strong_count(&loads[i].0) == 1).collect();
        if idle.len() > LOAD_KEEP_IDLE {
            idle.sort_by_key(|&i| loads[i].1);
            let drop: std::collections::HashSet<usize> = idle[..idle.len() - LOAD_KEEP_IDLE].iter().copied().collect();
            let mut k = 0;
            loads.retain(|_| {
                k += 1;
                !drop.contains(&(k - 1))
            });
        }
        if let Some(entry) = loads.iter_mut().find(|(load, _)| load.path == path && load.serves(max)) {
            entry.1 = now;
            return Arc::clone(&entry.0);
        }
        let load = Self::spawn(path, max);
        loads.push((Arc::clone(&load), now));
        load
    }

    /// Whether this read can stand in for one of `max` Gaussians: it reads
    /// at least as many, or it holds the whole file. A finished read of far
    /// more than asked (a lower Point Density) is not used.
    pub(crate) fn serves(&self, max: usize) -> bool {
        match self.ready() {
            Ok(Some(cloud)) => {
                let complete = cloud.gaussians.len() as u64 >= cloud.source_count;
                (complete || self.max >= max) && cloud.gaussians.len() <= max.saturating_mul(2).max(1000)
            }
            Ok(None) => self.max >= max,
            Err(_) => false,
        }
    }

    fn spawn(path: String, max: usize) -> Arc<Self> {
        let load = Arc::new(Self { path: path.clone(), max, state: Mutex::new(None), started: std::time::Instant::now(), progress: LoadProgress::new() });
        let worker = Arc::clone(&load);
        let spawned = std::thread::Builder::new().name("forge-splat-ply".to_string()).spawn(move || {
            // App paths arrive as ghost-asset:// or file:// URIs.
            let file = crate::media_decode::local_media_path_from_uri(&path).unwrap_or_else(|| path.clone().into());
            let result = GaussianCloud::read_with_progress(&file, max, &worker.progress).map(Arc::new);
            if let Ok(mut state) = worker.state.lock() {
                *state = Some(result);
            }
        });
        if let Err(err) = spawned
            && let Ok(mut state) = load.state.lock()
        {
            *state = Some(Err(err.to_string()));
        }
        load
    }

    /// `Ok(None)` while reading.
    pub(crate) fn ready(&self) -> Result<Option<Arc<GaussianCloud>>, String> {
        match &*self.state.lock().map_err(|_| "splat load lock poisoned".to_string())? {
            None => Ok(None),
            Some(Ok(cloud)) => Ok(Some(Arc::clone(cloud))),
            Some(Err(err)) => Err(err.clone()),
        }
    }

    /// Where the read is, for the status: `{ path, state, stage, progress, points, reason }`.
    pub(crate) fn status(&self) -> serde_json::Value {
        match self.ready() {
            Ok(Some(cloud)) => serde_json::json!({ "path": self.path, "state": "ready", "points": cloud.gaussians.len() }),
            Ok(None) => {
                let (stage, progress) = self.progress.get();
                let stage = match stage {
                    LoadStage::Read => "read",
                    LoadStage::Surfels => "surfels",
                };
                serde_json::json!({ "path": self.path, "state": "loading", "stage": stage, "progress": progress })
            }
            Err(reason) => serde_json::json!({ "path": self.path, "state": "failed", "reason": reason }),
        }
    }
}

/// How a cloud is lit and moved this frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SplatLook {
    /// 0 = the capture's own (baked) light, 1 = lit only by the Forge.
    pub(crate) relight: f32,
    pub(crate) roughness: f32,
    pub(crate) specular: f32,
    /// Gain on the baked colour (linear) where `relight` < 1.
    pub(crate) baked_gain: f32,
    /// Light through thin parts and edges (marble, skin, leaves).
    pub(crate) subsurface: f32,
    /// Ambient curl drift, in cloud units (the cloud spans ~1).
    pub(crate) curl: f32,
    /// Curl field frequency, cycles per cloud unit.
    pub(crate) curl_scale: f32,
    /// Shard size, cloud units.
    pub(crate) shard: f32,
    /// Seconds for a shatter to spring back (one bar).
    pub(crate) bar: f32,
    /// Shard tumble, radians at full impulse.
    pub(crate) spin: f32,
    /// Opacity a splat's core needs to write depth.
    pub(crate) core_alpha: f32,
    /// Gain on the external velocity grid (MPM), 0 = off.
    pub(crate) flow: f32,
    /// How each point is drawn (the layer's point style).
    pub(crate) style: SplatStyle,
}

/// A Splat layer's point style, as the point graph has it (splatNative.ts
/// `RENDER_MODES`), drawn in 3D: Points are crisp round dots, Gaussian the
/// capture's own soft splats as one surface, Spheres shaded balls lit by every
/// light (per pixel, through the shadows), Billboards flat squares, Cubes
/// little shaded cubes. All but Gaussian are sized like the point graph's
/// sprites (Point Size in pixels, smaller with distance when attenuated).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SplatStyle {
    /// 0 points, 1 gaussian, 2 spheres, 3 billboards, 4 cubes.
    pub(crate) kind: u32,
    /// The point graph's sprite width in pixels (Point Size x 3).
    pub(crate) point_px: f32,
    pub(crate) attenuate: bool,
    /// Point graph units per metre of the scene (splatForge.ts `SPLAT_FORGE_STAGE_SCALE`).
    pub(crate) graph_scale: f32,
}

impl Default for SplatStyle {
    fn default() -> Self {
        Self { kind: 1, point_px: 9.0, attenuate: true, graph_scale: 1.0 }
    }
}

impl SplatStyle {
    pub(crate) fn parse(v: &serde_json::Value) -> Self {
        let d = Self::default();
        let num = |k: &str, lo: f32, hi: f32, def: f32| v.get(k).and_then(serde_json::Value::as_f64).map_or(def, |x| (x as f32).clamp(lo, hi));
        let kind = match v.get("style").and_then(serde_json::Value::as_str) {
            Some("points") | Some("wireframe") => 0,
            Some("spheres") => 2,
            Some("billboards") => 3,
            Some("cubes") => 4,
            _ => 1,
        };
        Self {
            kind,
            point_px: num("pointPx", 0.3, 400.0, d.point_px),
            attenuate: v.get("attenuate").and_then(serde_json::Value::as_bool).unwrap_or(d.attenuate),
            graph_scale: num("graphScale", 1e-4, 1e4, d.graph_scale),
        }
    }
}

impl Default for SplatLook {
    fn default() -> Self {
        Self {
            relight: 1.0,
            roughness: 0.45,
            specular: 0.5,
            baked_gain: 1.0,
            subsurface: 0.25,
            curl: 0.004,
            curl_scale: 2.5,
            shard: 0.07,
            bar: 2.0,
            spin: 2.4,
            core_alpha: 0.5,
            flow: 0.0,
            style: SplatStyle::default(),
        }
    }
}

/// The latest beat kick: seconds since it and its strength (0..1+).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Kick {
    pub(crate) age: f32,
    pub(crate) amount: f32,
    /// Where the shatter starts, cloud units.
    pub(crate) origin: [f32; 3],
}

/// The Touch Stage's shatter brush: the region under the Pencil breaks into
/// shards and holds there while it touches; let go and it springs back on the
/// next beat (or after two bars without one).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Brush {
    /// Cloud units.
    pub(crate) origin: [f32; 3],
    pub(crate) radius: f32,
    /// How far shattered now, and a frame ago (motion vectors).
    pub(crate) x: f32,
    pub(crate) prev: f32,
    /// Shattered and let go: seconds waited for the beat.
    waiting: Option<f32>,
    /// Springing back: seconds since, and from how far.
    returning: Option<(f32, f32)>,
}

impl Brush {
    /// One frame: `touch` is (cloud-space origin, radius, strength) while the
    /// Pencil is down; `beat` is whether the producer kicked this frame.
    pub(crate) fn step(&mut self, touch: Option<([f32; 3], f32, f32)>, beat: bool, bar: f32, dt: f32) {
        self.prev = self.x;
        let dt = dt.max(0.0);
        if let Some((origin, radius, amount)) = touch {
            self.origin = origin;
            self.radius = radius;
            self.x += (amount - self.x) * (dt * 10.0).min(1.0);
            self.waiting = None;
            self.returning = None;
            return;
        }
        if let Some((age, from)) = self.returning.as_mut() {
            *age += dt;
            let (age, from) = (*age, *from);
            if age > bar * 2.5 {
                self.x = 0.0;
                self.returning = None;
            } else {
                self.x = from * release(age, bar);
            }
            return;
        }
        if self.x.abs() < 1e-4 {
            self.x = 0.0;
            self.waiting = None;
            return;
        }
        let waited = self.waiting.get_or_insert(0.0);
        *waited += dt;
        if beat || *waited > bar * 2.0 {
            self.waiting = None;
            self.returning = Some((0.0, self.x));
        }
    }
}

/// The spring home: 1 at release, through a soft overshoot to rest within
/// `bar` seconds (the same spring as the shatter itself).
pub(crate) fn release(age: f32, bar: f32) -> f32 {
    let wd = std::f32::consts::TAU / (0.62 * bar.max(0.1));
    let zeta = 0.42f32;
    let decay = zeta * wd / (1.0 - zeta * zeta).sqrt();
    (-decay * age).exp() * (wd * age).cos()
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct SplatUniforms {
    model: Mat4,
    prev_model: Mat4,
    inv_model: Mat4,
    time: [f32; 4],   // time, dt, kick age, kick amount
    motion: [f32; 4], // curl, curl scale, shard, bar
    look: [f32; 4],   // relight, roughness, specular, baked gain
    origin: [f32; 4], // kick origin xyz, count
    extra: [f32; 4],  // subsurface, core alpha, flow gain, spin
    flow_lo: [f32; 4],
    flow_hi: [f32; 4], // xyz, resolution
    sort: [f32; 4],    // log2 near, 1 / log2 range, shadow caster stride, core stride
    brush: [f32; 4],   // shatter brush origin xyz (cloud units), radius
    brush_x: [f32; 4], // shattered now, a frame ago
    fx: [f32; 4],      // effect kind, x now, x a frame ago, shape
    fx2: [f32; 4],     // point graph motion on, point size scale, glow gain, surfels (a point cloud)
    pstyle: [f32; 4],  // point style, sprite px (scaled to this render), attenuated, graph units per metre
    fit: Mat4,
    unfit: Mat4,
}

/// One cloud's GPU buffers.
pub(crate) struct SplatCloud {
    /// Surfels shaped from a plain point cloud (not a splat file's own Gaussians).
    pub(crate) surfels: bool,
    /// Local forward travel, last step and scale variety for the built-in pelagic stream.
    pub(crate) passage:Option<[f32;3]>,
    pub(crate) count: u32,
    /// Cloud-space radius holding 99% of it (depth range, light culling).
    pub(crate) radius: f32,
    /// Cloud space to the app point graph's framing (`splat_frame.rs`):
    /// splat producers with `fit: "box"` draw through it.
    pub(crate) box_fit: Mat4,
    gaussians: wgpu::Buffer,
    live: wgpu::Buffer,
    drift: wgpu::Buffer,
    projected: wgpu::Buffer,
    keys: wgpu::Buffer,
    histogram: wgpu::Buffer,
    offsets: wgpu::Buffer,
    sorted: wgpu::Buffer,
    pub(crate) args: wgpu::Buffer,
    uniforms: wgpu::Buffer,
    /// The point graph's uniform block (its live values), for its motion.
    classic: wgpu::Buffer,
    /// The external velocity grid (vec4 per cell); one empty cell until a
    /// simulation registers one.
    flow: wgpu::Buffer,
    flow_bounds: ([f32; 3], [f32; 3], u32),
}

impl SplatCloud {
    /// GPU bytes this cloud holds (its buffers).
    pub(crate) fn memory_bytes(&self) -> u64 {
        [&self.gaussians, &self.live, &self.drift, &self.projected, &self.keys, &self.histogram,
            &self.offsets, &self.sorted, &self.args, &self.uniforms, &self.flow]
            .iter()
            .map(|buffer| buffer.size())
            .sum()
    }

    pub(crate) fn new(device: &wgpu::Device, cloud: &GaussianCloud) -> Self {
        use wgpu::util::DeviceExt;
        let count = cloud.gaussians.len().min(SPLAT_MAX) as u32;
        let storage = wgpu::BufferUsages::STORAGE;
        let buffer = |label: &str, size: u64, usage: wgpu::BufferUsages| {
            device.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size: size.max(16), usage, mapped_at_creation: false })
        };
        let n = count.max(1) as u64;
        let fallback = [GpuGaussian::default()];
        let contents: &[GpuGaussian] = if cloud.gaussians.is_empty() { &fallback } else { &cloud.gaussians[..count as usize] };
        let mut reach: Vec<f32> = contents.iter().map(|g| (g.home[0].powi(2) + g.home[1].powi(2) + g.home[2].powi(2)).sqrt()).collect();
        let at = (reach.len() * 99 / 100).min(reach.len() - 1);
        let radius = reach.select_nth_unstable_by(at, f32::total_cmp).1.max(1e-3);
        let homes: Vec<[f32; 3]> = cloud.gaussians.iter().take(count as usize).map(|g| [g.home[0], g.home[1], g.home[2]]).collect();
        let box_fit = super::splat_frame::box_fit(&homes);
        Self {
            count,
            radius,
            box_fit,
            surfels: !cloud.native,
            passage:None,
            gaussians: device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Forge Splat Gaussians"),
                contents: bytemuck::cast_slice(contents),
                usage: storage,
            }),
            live: buffer("Forge Splat Live", n * LIVE_BYTES, storage),
            drift: buffer("Forge Splat Drift", n * 16, storage | wgpu::BufferUsages::COPY_DST),
            // COPY_SRC: tests read the centres back (au_stills: Auto Map alignment).
            projected: buffer("Forge Splat Projected", n * PROJECTED_BYTES, storage | wgpu::BufferUsages::COPY_SRC),
            keys: buffer("Forge Splat Keys", n * 4, storage),
            histogram: buffer("Forge Splat Histogram", SORT_BUCKETS * 4, storage | wgpu::BufferUsages::COPY_DST),
            offsets: buffer("Forge Splat Offsets", SORT_BUCKETS * 4, storage),
            sorted: buffer("Forge Splat Sorted", n * 4, storage),
            args: buffer("Forge Splat Draw Args", 32, storage | wgpu::BufferUsages::INDIRECT | wgpu::BufferUsages::COPY_SRC),
            uniforms: buffer("Forge Splat Uniforms", std::mem::size_of::<SplatUniforms>() as u64, wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST),
            classic: buffer("Forge Splat Point Graph Uniforms", (SPLAT_CLASSIC_FLOATS * 4) as u64, wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST),
            flow: buffer("Forge Splat Flow", 16, storage | wgpu::BufferUsages::COPY_DST),
            flow_bounds: ([0.0; 3], [1.0; 3], 1),
        }
    }

    /// Each Gaussian's projected centre this frame (NDC xyz, opacity), by index.
    #[cfg(test)]
    pub(crate) fn read_centers(&self, device: &wgpu::Device, queue: &wgpu::Queue) -> Vec<[f32; 4]> {
        let size = self.count.max(1) as u64 * PROJECTED_BYTES;
        let read = device.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.copy_buffer_to_buffer(&self.projected, 0, &read, 0, size);
        queue.submit([encoder.finish()]);
        read.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let bytes = read.slice(..).get_mapped_range().unwrap().to_vec();
        bytes.chunks(PROJECTED_BYTES as usize).map(|c| std::array::from_fn(|k| f32::from_le_bytes(c[k * 4..k * 4 + 4].try_into().unwrap()))).collect()
    }

    /// The MLS-MPM hook: a `res`³ grid of velocities (xyz, cloud units per
    /// second; w unused) over `lo..hi` in cloud space, followed with
    /// `SplatLook::flow`. Gaussians drift along it and spring home.
    pub(crate) fn set_flow(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, lo: [f32; 3], hi: [f32; 3], res: u32, velocities: &[[f32; 4]]) {
        let res = res.max(1);
        let cells = (res as usize).pow(3);
        if velocities.len() < cells {
            return;
        }
        let bytes = (cells * 16) as u64;
        if self.flow.size() != bytes {
            self.flow = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Forge Splat Flow"),
                size: bytes,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
        }
        queue.write_buffer(&self.flow, 0, bytemuck::cast_slice(&velocities[..cells]));
        self.flow_bounds = (lo, hi, res);
    }
}

/// One cloud drawn this frame.
pub(crate) struct SplatDraw<'a> {
    pub(crate) cloud: &'a SplatCloud,
    /// The effect: kind, x now, x a frame ago, shape (splat_fx.rs).
    pub(crate) fx: [f32; 4],
    /// The point graph's uniform block this frame (its motion), if sent.
    pub(crate) classic: Option<&'a [f32]>,
    /// Point Size as a Gaussian scale (1 = as captured).
    pub(crate) point_scale: f32,
    /// This render's pixels per output pixel (supersampling).
    pub(crate) px_scale: f32,
    pub(crate) model: Mat4,
    pub(crate) prev_model: Mat4,
    pub(crate) look: SplatLook,
    pub(crate) kick: Kick,
    pub(crate) brush: Brush,
    pub(crate) time: f32,
    pub(crate) dt: f32,
}

/// A draw's bind groups, between `prepare` and the stages.
pub(crate) struct PreparedSplat<'a> {
    draw: &'a SplatDraw<'a>,
    deform: wgpu::BindGroup,
    shade: wgpu::BindGroup,
    scan: wgpu::BindGroup,
    scatter: wgpu::BindGroup,
    raster: wgpu::BindGroup,
    shadow: wgpu::BindGroup,
    /// Shadow layers whose light can reach the cloud.
    shadow_layers: u32,
    shadow_instances: u32,
    /// Cores drawn: every `core stride`-th Gaussian by index.
    core_instances: u32,
}

/// The point graph's per-point motion (generated from splatNative.ts).
const SPLAT_CLASSIC_WGSL: &str = include_str!("splat_classic.wgsl");
/// Its uniform block (`SplatParams`, 63 vec4s).
pub(crate) const SPLAT_CLASSIC_FLOATS: usize = 63 * 4;

const COMMON_WGSL: &str = r#"
struct Splat {
    model: mat4x4f,
    prev_model: mat4x4f,
    inv_model: mat4x4f,
    time: vec4f,    // time, dt, kick age, kick amount
    motion: vec4f,  // curl, curl scale, shard, bar
    look: vec4f,    // relight, roughness, specular, baked gain
    origin: vec4f,  // kick origin, count
    extra: vec4f,   // subsurface, core alpha, flow gain, spin
    flow_lo: vec4f,
    flow_hi: vec4f, // xyz, resolution
    sort: vec4f,    // log2 near, 1 / log2 range, shadow caster stride, core stride
    brush: vec4f,   // shatter brush origin (cloud units), radius
    brush_x: vec4f, // shattered now, a frame ago
    fx: vec4f,      // effect kind (splat_fx.rs), x now, x a frame ago, shape
    fx2: vec4f,     // point graph motion on, point size scale, glow gain, surfels (a point cloud)
    pstyle: vec4f,  // point style (0 points, 1 gaussian, 2 spheres, 3 billboards, 4 cubes), sprite px, attenuated, graph units per metre
    fit: mat4x4f,   // cloud space -> the point graph's framing (splat_frame.rs)
    unfit: mat4x4f,
};

struct Gaussian { home: vec4f, rot: vec4f, scale: vec4f, sh: array<vec4f, 7> };
struct Live { pos: vec4f, rot: vec4f, scale: vec4f, prev: vec4f };
// center ndc xyz + opacity; ellipse axes (px, y up); conic + _; rgb + _;
// normal + roughness; previous ndc xy + _.
struct Projected { center: vec4f, axes: vec4f, conic: vec4f, color: vec4f, normal: vec4f, prev: vec4f };

fn quat_rotate(q: vec4f, v: vec3f) -> vec3f {
    let t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
}

fn quat_mul(a: vec4f, b: vec4f) -> vec4f {
    return vec4f(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}

fn quat_matrix(q: vec4f) -> mat3x3f {
    let x = q.x; let y = q.y; let z = q.z; let w = q.w;
    return mat3x3f(
        vec3f(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y)),
        vec3f(2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x)),
        vec3f(2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y)));
}

fn upper3(m: mat4x4f) -> mat3x3f { return mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz); }
"#;

const DEFORM_WGSL: &str = r#"
@group(1) @binding(0) var<uniform> splat: Splat;
@group(1) @binding(1) var<storage, read> gaussians: array<Gaussian>;
@group(1) @binding(2) var<storage, read_write> live: array<Live>;
@group(1) @binding(3) var<storage, read_write> drift: array<vec4f>;
@group(1) @binding(4) var<storage, read> flow: array<vec4f>;

fn hash_u(x_in: u32) -> u32 {
    var x = x_in;
    x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u;
    return x;
}
fn rand(seed: u32) -> f32 { return f32(hash_u(seed) >> 8u) / 16777216.0; }
fn rand_unit(seed: u32) -> vec3f {
    let z = rand(seed) * 2.0 - 1.0;
    let a = rand(seed ^ 0x9e3779b9u) * 6.2831853;
    let r = sqrt(max(1.0 - z * z, 0.0));
    return vec3f(r * cos(a), r * sin(a), z);
}

// A divergence-free field: the analytic curl of a sum of plane waves.
fn curl_field(p: vec3f, t: f32) -> vec3f {
    var v = vec3f(0.0);
    var amp = 1.0;
    var q = p;
    for (var o = 0; o < 3; o++) {
        let a = vec3f(0.81, 0.33, -0.48) * 1.0;
        let b = vec3f(-0.27, 0.92, 0.29);
        let c = vec3f(0.44, -0.21, 0.87);
        // psi = (sin(a.q + t), sin(b.q + 1.3t), sin(c.q + 0.7t)) rotated per octave
        let ga = a * cos(dot(a, q) + t);
        let gb = b * cos(dot(b, q) + 1.3 * t + 1.7);
        let gc = c * cos(dot(c, q) + 0.7 * t + 4.1);
        // curl(psi) = (d psi_z/dy - d psi_y/dz, d psi_x/dz - d psi_z/dx, d psi_y/dx - d psi_x/dy)
        v += amp * vec3f(gc.y - gb.z, ga.z - gc.x, gb.x - ga.y);
        q = vec3f(q.y * 1.93 + 0.7, q.z * 2.07 - 1.3, q.x * 1.97 + 2.1);
        amp *= 0.55;
    }
    return v;
}

// Shatter impulse response: an underdamped spring, peak 1 shortly after the
// kick, a soft inward overshoot, settled within `bar` seconds.
fn spring(age: f32, bar: f32) -> f32 {
    if (age <= 0.0 || age > bar * 2.5) { return 0.0; }
    let wd = 6.2831853 / (0.62 * bar);
    let zeta = 0.42;
    let decay = zeta * wd / sqrt(1.0 - zeta * zeta);
    let peak_t = atan(wd / decay) / wd;
    let peak = exp(-decay * peak_t) * sin(wd * peak_t);
    return exp(-decay * age) * sin(wd * age) / peak;
}

struct Pose { pos: vec3f, rot: vec4f, scale: vec3f, alpha: f32, glow: f32 };

// Shards flying from `origin`, `x` of the way out (the spring's value).
fn shatter(pin: Pose, g: Gaussian, i: u32, time: f32, x: f32, origin: vec3f) -> Pose {
    var p = pin.pos;
    let size = splat.motion.z;
    let freq = splat.motion.y;
    // Noise-warped cells: shards with irregular, organic edges.
    let warp = vec3f(sin(dot(p, vec3f(13.1, 7.7, 9.3)) * 1.7), sin(dot(p, vec3f(8.3, 11.9, 6.1)) * 1.9), sin(dot(p, vec3f(10.7, 5.3, 12.7)) * 1.3));
    let cell = floor((p + warp * size * 0.35) / size);
    let seed = hash_u(bitcast<u32>(i32(cell.x) * 73856093 ^ i32(cell.y) * 19349663 ^ i32(cell.z) * 83492791));
    let center = (cell + 0.5) * size;
    let away = center - origin;
    let dir = normalize(normalize(away + vec3f(1e-4)) + rand_unit(seed) * 0.55);
    // Shards near the kick fly furthest.
    let near = 1.0 / (1.0 + 2.5 * length(away));
    var dist = (0.025 + 0.1 * rand(seed ^ 7u)) * (0.5 + near);
    var axis = rand_unit(seed ^ 13u);
    var angle = splat.extra.w * (rand(seed ^ 29u) * 2.0 - 1.0);
    var pivot = center;
    // Loose grains: a few Gaussians break off on their own as dust.
    let own = u32(g.scale.w * 16777216.0);
    if (rand(own ^ 0x51u) < 0.08) {
        dist *= 2.5 + 2.5 * rand(own);
        axis = rand_unit(own ^ 3u);
        angle *= 2.0;
        pivot = p;
    }
    let half = 0.5 * angle * x;
    let spin = vec4f(axis * sin(half), cos(half));
    p = pivot + quat_rotate(spin, p - pivot) + dir * dist * x;
    // Trajectories bend through the curl field while in flight.
    p += curl_field(p * freq * 1.6 + 3.0, time * 0.8) * (0.06 * abs(x));
    return Pose(p, quat_mul(spin, pin.rot), pin.scale * (1.0 - 0.25 * clamp(abs(x), 0.0, 1.0)), pin.alpha, pin.glow);
}


fn smooth01(e0: f32, e1: f32, x: f32) -> f32 { return smoothstep(e0, e1, x); }
fn rotate_y(p: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }

// The cloud's effect at `x` (0 rest .. 1 full; more overshoots). Cloud
// space: the scan sits about the origin, ~1 across. Each look is
// art-directed: soft fronts, per-grain variety, curl in flight, and an
// emissive edge (`glow`) where something is happening.
fn fx_pose(pin: Pose, g: Gaussian, i: u32, time: f32, x: f32) -> Pose {
    var o = pin;
    let kind = u32(splat.fx.x + 0.5);
    let home = pin.pos;
    let own = u32(g.scale.w * 16777216.0) ^ (i * 2654435761u);
    let r0 = rand(own);
    let r1 = rand(own ^ 0x68bc21u);
    let dirc = normalize(home + vec3f(1e-4, 2e-4, -1e-4));
    if (kind == 1u) { // shatter, driven
        o = shatter(o, g, i, time, x, splat.origin.xyz);
    } else if (kind == 2u) { // dissolve to dust: a ragged front climbs the form
        let front = clamp(0.5 + home.y * 0.9 + 0.22 * curl_field(home * 3.1, 1.7).x, 0.0, 1.0);
        let k = clamp((x * 1.35 - front * 1.0) / 0.35, 0.0, 1.0);
        let k2 = k * k;
        let lift = vec3f(0.0, 0.55, 0.0) + curl_field(home * 4.0 + 11.0, time * 0.7) * 0.32 + rand_unit(own ^ 5u) * 0.08;
        o.pos = home + lift * k2 * (0.6 + 0.8 * r0);
        o.scale = pin.scale * mix(1.0, 0.22 + 0.3 * r1, k);
        o.alpha = pin.alpha * (1.0 - smoothstep(0.55, 1.0, k));
        o.glow = pin.glow + 4.0 * k * (1.0 - k) * (0.4 + r0);
    } else if (kind == 3u) { // explode and re-form: everything out, spinning, back
        let dir = normalize(dirc + rand_unit(own ^ 9u) * 0.45);
        // Out along the form (not at the lens): a burst you can read.
        let dist = x * (0.16 + 0.42 * r0) * (0.55 + length(home));
        let ax = rand_unit(own ^ 17u);
        let half = 0.5 * x * (1.5 + 3.0 * r1);
        let spin = vec4f(ax * sin(half), cos(half));
        o.pos = home + dir * dist + curl_field(home * 2.0 + 3.0, time * 0.6) * 0.12 * x;
        o.rot = quat_mul(spin, pin.rot);
        o.scale = pin.scale * (1.0 - 0.35 * clamp(x, 0.0, 1.0));
        o.glow = pin.glow + 0.6 * x * r1;
    } else if (kind == 4u) { // slice / scan reveal: a glowing plane hides what is past it
        let ax = u32(splat.fx.w + 0.5);
        var d = home.y;
        if (ax == 1u) { d = home.x; } else if (ax == 2u) { d = home.z; }
        let plane = mix(0.62, -0.62, clamp(x, 0.0, 1.0));
        let past = d - plane;
        let band = exp(-abs(past) / 0.012);
        o.glow = pin.glow + 5.0 * band;
        let gone = smoothstep(0.0, 0.05, past);
        o.alpha = pin.alpha * (1.0 - gone);
        o.pos = home + rand_unit(own ^ 23u) * 0.04 * gone + vec3f(0.0, 0.06, 0.0) * gone * r0;
        o.scale = pin.scale * (1.0 + 0.6 * band);
    } else if (kind == 5u) { // melt / drip: heavy at the top, pooling at the base
        let floor_y = -0.5;
        let height = clamp((home.y - floor_y) / 1.0, 0.0, 1.2);
        let n = 0.5 + 0.5 * curl_field(home * 5.0, 0.4).x;
        var drop = x * (0.15 + 0.85 * height) * (0.55 + 0.45 * n);
        let drip = select(1.0, 1.0 + 1.6 * r1, r0 < 0.12);
        drop *= drip;
        var p = home - vec3f(0.0, drop, 0.0);
        if (p.y < floor_y) {
            let over = floor_y - p.y;
            let out_dir = normalize(vec3f(home.x, 0.0, home.z) + vec3f(1e-4, 0.0, 0.0));
            p = vec3f(p.x, floor_y + 0.004 * r1, p.z) + out_dir * over * 0.8;
        }
        o.pos = p;
        // Drips stretch along their fall.
        o.scale = pin.scale * vec3f(1.0 - 0.25 * x, 1.0 + 1.8 * x * (drip - 1.0 + 0.3), 1.0 - 0.25 * x);
        o.glow = pin.glow + 0.25 * x * (drip - 1.0);
    } else if (kind == 6u) { // vortex: a twister, faster near the core
        let r = length(home.xz);
        // A spiral: the twist grows up the form and toward the axis, and turns slowly.
        let a = x * (1.1 + 2.2 * (home.y + 0.5)) / (0.45 + r * 1.6) + time * x * 0.55;
        var p = rotate_y(home, a);
        let flare = 1.0 + 0.22 * x * smoothstep(-0.3, 0.5, home.y);
        p = vec3f(p.x * flare, p.y + x * 0.05 * sin(a + r0 * 6.28), p.z * flare);
        o.pos = p + curl_field(home * 3.0, time) * 0.03 * x;
        o.rot = quat_mul(vec4f(0.0, sin(a * 0.5), 0.0, cos(a * 0.5)), pin.rot);
        o.glow = pin.glow + 0.35 * x * smooth01(0.35, 0.0, r);
    } else if (kind == 7u) { // pulse scatter: a breath outward along the form
        let wave = 0.5 + 0.5 * sin(length(home) * 18.0 - time * 6.0);
        o.pos = home + dirc * x * (0.02 + 0.06 * r0) * (0.5 + 0.9 * wave) + rand_unit(own ^ 31u) * 0.012 * x;
        o.scale = pin.scale * (1.0 + 0.25 * x * wave);
        o.glow = pin.glow + 1.2 * x * wave * r1;
    } else if (kind == 8u) { // magnetize to a shape
        let shape = u32(splat.fx.w + 0.5);
        var target_p = dirc * 0.46;
        if (shape == 1u) { // torus
            let th = atan2(home.z, home.x);
            let ring = vec3f(cos(th), 0.0, sin(th)) * 0.36;
            let tube = normalize(home - ring + vec3f(0.0, 1e-4, 0.0));
            target_p = ring + tube * 0.12;
        } else if (shape == 2u) { // cube
            let m = max(abs(dirc.x), max(abs(dirc.y), abs(dirc.z)));
            target_p = dirc / m * 0.36;
        } else if (shape == 3u) { // ring
            let th = atan2(home.z, home.x);
            target_p = vec3f(cos(th), (r0 - 0.5) * 0.04, sin(th)) * vec3f(0.48, 1.0, 0.48);
        }
        let k = smoothstep(0.0, 1.0, clamp(x, 0.0, 1.0) * (0.8 + 0.4 * r1));
        o.pos = mix(home, target_p, k) + curl_field(home * 6.0, time * 0.8) * 0.015 * k;
        o.scale = pin.scale * mix(1.0, 0.7, k);
        o.glow = pin.glow + 0.8 * k * (1.0 - k) * 4.0 * r0;
    }
    return o;
}

fn pose(g: Gaussian, i: u32, time: f32, age: f32, brush_x: f32, home: vec3f, fx_x: f32) -> Pose {
    var out = Pose(home, g.rot, g.scale.xyz * splat.fx2.y, 1.0, 0.0);
    let curl = splat.motion.x;
    let freq = splat.motion.y;
    // Ambient breathing.
    if (curl > 0.0) {
        out.pos += curl_field(out.pos * freq, time * 0.35) * curl;
    }
    // The cloud's effect (splat_fx.rs drives `fx_x`).
    if (abs(fx_x) > 1e-5) {
        out = fx_pose(out, g, i, time, fx_x);
    }
    let x = spring(age, splat.motion.w) * splat.time.w;
    if (abs(x) > 1e-5) {
        out = shatter(out, g, i, time, x, splat.origin.xyz);
    }
    // The brush breaks only what it touches: full inside the radius, a
    // ragged falloff past it.
    if (abs(brush_x) > 1e-5) {
        let r = splat.brush.w;
        let edge = 0.15 * r * sin(dot(g.home.xyz, vec3f(21.3, 17.1, 19.7)));
        let reach = 1.0 - smoothstep(0.55 * r, r, length(g.home.xyz - splat.brush.xyz) + edge);
        if (reach > 0.0) {
            out = shatter(out, g, i, time, brush_x * reach, splat.brush.xyz);
        }
    }
    return out;
}

fn sample_flow(p: vec3f) -> vec3f {
    let res = u32(splat.flow_hi.w);
    if (res <= 1u) { return flow[0].xyz; }
    let uvw = clamp((p - splat.flow_lo.xyz) / max(splat.flow_hi.xyz - splat.flow_lo.xyz, vec3f(1e-6)), vec3f(0.0), vec3f(0.9999));
    let c = vec3u(uvw * f32(res));
    return flow[(c.z * res + c.y) * res + c.x].xyz;
}

@compute @workgroup_size(256)
fn deform(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= u32(splat.origin.w)) { return; }
    let g = gaussians[i];
    let dt = splat.time.y;
    // The point graph's own motion (animations, displacement, wind, audio,
    // bounce, slice: splat_classic.wgsl) on the same live values, in its framing.
    var home = g.home.xyz;
    var alive = 1.0;
    if (splat.fx2.x > 0.5) {
        let pb = (splat.fit * vec4f(home, 1.0)).xyz;
        let w = splat_world(i, sp.screen.z, vec4f(pb, 1.0));
        home = (splat.unfit * vec4f(w.pos, 1.0)).xyz;
        alive = 1.0 - w.kill;
    }
    var now = pose(g, i, splat.time.x, splat.time.z, splat.brush_x.x, home, splat.fx.y);
    var before = pose(g, i, splat.time.x - dt, splat.time.z - dt, splat.brush_x.y, home, splat.fx.z);
    var opacity = g.home.w * alive * now.alpha;
    if splat.brush_x.z >= 0. {
        // Only the built-in spore stream has a passage. Restore a common
        // ellipsoid at zero and vary along a stable per-spore seed.
        let spread=splat.flow_lo.w;
        now.scale=mix(vec3f(.008,.009,.014),now.scale*(.37+1.26*g.scale.w),spread);
        let phase = fract((g.home.z + 20. + splat.brush_x.z) / 32.);
        let offset = phase * 32. - 20. - g.home.z;
        now.pos.z += offset;
        before.pos.z += offset - splat.brush_x.w;
        opacity *= smoothstep(0., .13, phase) * (1.-smoothstep(.9, 1., phase));
    }
    var d = drift[i];
    let prev_d = d.xyz;
    if (splat.extra.z > 0.0) {
        // Carried by the field, pulled home by a soft spring.
        d = vec4f(d.xyz + (sample_flow(now.pos + d.xyz) * splat.extra.z - d.xyz * 1.5) * dt, 0.0);
        drift[i] = d;
    }
    live[i] = Live(vec4f(now.pos + d.xyz, opacity), now.rot, vec4f(now.scale, g.scale.w), vec4f(before.pos + prev_d, now.glow));
}
"#;

const SHADE_WGSL: &str = r#"
@group(1) @binding(0) var<uniform> splat: Splat;
@group(1) @binding(1) var<storage, read> gaussians: array<Gaussian>;
@group(1) @binding(2) var<storage, read> live: array<Live>;
@group(1) @binding(3) var<storage, read_write> projected: array<Projected>;
@group(1) @binding(4) var<storage, read_write> keys: array<u32>;
@group(1) @binding(5) var<storage, read_write> histogram: array<atomic<u32>>;

const INVALID: u32 = 0xffffffffu;

// Bands 1-2 of the capture: the view-dependent part (sheen, gloss). The
// coefficients unpack with constant swizzles (no dynamic indexing: that
// spills the record to memory).
fn sh_view(s: array<vec4f, 7>, d: vec3f) -> vec3f {
    let x = d.x; let y = d.y; let z = d.z;
    let c1 = vec3f(s[0].w, s[1].x, s[1].y);
    let c2 = vec3f(s[1].z, s[1].w, s[2].x);
    let c3 = vec3f(s[2].y, s[2].z, s[2].w);
    let c4 = s[3].xyz;
    let c5 = vec3f(s[3].w, s[4].x, s[4].y);
    let c6 = vec3f(s[4].z, s[4].w, s[5].x);
    let c7 = vec3f(s[5].y, s[5].z, s[5].w);
    let c8 = s[6].xyz;
    var r = -0.4886025 * y * c1 + 0.4886025 * z * c2 - 0.4886025 * x * c3;
    r += 1.0925484 * x * y * c4 - 1.0925484 * y * z * c5
        + 0.3153916 * (2.0 * z * z - x * x - y * y) * c6
        - 1.0925484 * x * z * c7 + 0.5462742 * (x * x - y * y) * c8;
    return r;
}

// `spot_radiance` with 4 shadow taps turned by a per-Gaussian angle: the
// overlapping splats average the taps into a soft penumbra for a third of
// the 12-tap cost.
fn splat_spot(i: u32, world: vec3f, to_l: vec3f, spin: f32) -> vec3f {
    let li = lights[i];
    let to_light = li.pos.xyz - world;
    let d2 = max(dot(to_light, to_light), 1e-4);
    let l = to_light * inverseSqrt(d2);
    let cone = smoothstep(li.dir.w, li.color.w, dot(-l, li.dir.xyz));
    if (cone <= 0.0) { return vec3f(0.0); }
    let lp = li.view_proj * vec4f(world + to_l * 0.02, 1.0);
    let ndc = lp.xyz / lp.w;
    let uv = ndc.xy * vec2f(0.5, -0.5) + 0.5;
    var visibility = 1.0;
    if (li.pos.w >= 0.0) {
        let layer = i32(li.pos.w);
        let texel = frame.misc.y * li.params.y * 1.6;
        let reference = ndc.z - abs(li.params.w);
        let c = cos(spin); let s = sin(spin);
        let r = mat2x2f(c, s, -s, c);
        visibility = 0.0;
        for (var k = 0; k < 4; k++) {
            let o = r * PCF_TAPS[k * 3 + 1];
            visibility += textureSampleCompareLevel(shadow_map, shadow_sampler, uv + o * texel, layer, reference);
        }
        visibility *= 0.25 * step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
    }
    return li.color.rgb * cone * visibility * gobo(li, ndc.xy) / d2;
}

fn to_linear(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }

fn d_ggx(n_h: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = n_h * n_h * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}

@compute @workgroup_size(256)
fn shade(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= u32(splat.origin.w)) { return; }
    keys[i] = INVALID;
    // No core unless this frame says so (cores are drawn by index, below).
    projected[i].prev.w = 0.0;
    let l = live[i];
    let opacity = l.pos.w;
    if (opacity < 1.0 / 255.0) { return; }
    let world = (splat.model * vec4f(l.pos.xyz, 1.0)).xyz;
    let t = frame.view * vec4f(world, 1.0);
    let tz = -t.z;
    if (tz < max(frame.cam_pos.w, 0.02)) { return; }
    let clip = frame.view_proj * vec4f(world, 1.0);
    let ndc = clip.xyz / clip.w;
    if (any(abs(ndc.xy) > vec2f(1.3)) || ndc.z > 1.0) { return; }

    // World covariance: (M R S)(M R S)^T.
    let rot = quat_matrix(l.rot);
    let m3 = upper3(splat.model);
    let ax = m3 * rot[0] * l.scale.x;
    let ay = m3 * rot[1] * l.scale.y;
    let az = m3 * rot[2] * l.scale.z;
    let w3 = upper3(frame.view);
    // 3DGUT 7-Sigma-Point Unscented Transform projection (pixels, y up):
    // projects center + ±3 principal axes through the exact nonlinear perspective
    // projection so wide-angle lenses and off-axis cameras stay distortion-free.
    let half = vec2f(frame.cam_params.y, frame.cam_params.z) * 0.5;
    let va = w3 * ax; let vb = w3 * ay; let vc = w3 * az;
    let c0_clip = frame.proj * vec4f(t.xyz, 1.0);
    let p_c = (c0_clip.xy / max(c0_clip.w, 1e-5)) * half;
    let ut_s = 1.7320508; // sqrt(n = 3) for 3D Unscented Transform
    let ut_w = 1.0 / 6.0;
    var ut_mean = vec2f(0.0);
    var sp = array<vec2f, 6>();
    let axes_v = array<vec3f, 3>(va, vb, vc);
    for (var ai = 0; ai < 3; ai++) {
        let off = axes_v[ai] * ut_s;
        let tp = vec3f(t.xy + off.xy, min(t.z + off.z, -0.02));
        let tm = vec3f(t.xy - off.xy, min(t.z - off.z, -0.02));
        let cp = frame.proj * vec4f(tp, 1.0);
        let cm = frame.proj * vec4f(tm, 1.0);
        let pp = (cp.xy / max(cp.w, 1e-5)) * half;
        let pm = (cm.xy / max(cm.w, 1e-5)) * half;
        sp[ai * 2] = pp;
        sp[ai * 2 + 1] = pm;
        ut_mean += (pp + pm) * ut_w;
    }
    var a = 0.3;
    var b = 0.0;
    var c = 0.3;
    for (var si = 0; si < 6; si++) {
        let d = sp[si] - ut_mean;
        a += ut_w * d.x * d.x;
        b += ut_w * d.x * d.y;
        c += ut_w * d.y * d.y;
    }
    let _p_ref = p_c;
    let det = a * c - b * b;
    if (det <= 1e-12) { return; }
    let mid = 0.5 * (a + c);
    let disc = sqrt(max(mid * mid - det, 0.0));
    let l1 = mid + disc;
    let l2 = max(mid - disc, 0.05);
    var v1 = vec2f(1.0, 0.0);
    if (abs(b) > 1e-9) { v1 = normalize(vec2f(b, l1 - a)); } else if (c > a) { v1 = vec2f(0.0, 1.0); }
    let v2 = vec2f(-v1.y, v1.x);
    // Extent where the Gaussian falls to 1/96 (the rest is invisible
    // under the blend and costs a third of the fill); a point cloud's
    // surfels overlap their neighbours, so theirs stop at 1/48.
    let k = sqrt(2.0 * log(max(opacity * select(96.0, 48.0, splat.fx2.w > 0.5), 1.0001)));
    let r1 = min(k * sqrt(l1), 1024.0);
    let r2 = min(k * sqrt(l2), 1024.0);

    // The normal: the shortest axis, facing the viewer.
    let sx = l.scale.x; let sy = l.scale.y; let sz = l.scale.z;
    var short = az; var smin = sz; var smid = max(sx, sy);
    if (sx <= sy && sx <= sz) { short = ax; smin = sx; smid = min(sy, sz); }
    else if (sy <= sx && sy <= sz) { short = ay; smin = sy; smid = min(sx, sz); }
    var n = normalize(short);
    let v = normalize(frame.cam_pos.xyz - world);
    if (dot(n, v) < 0.0) { n = -n; }
    let flat_ = clamp(1.0 - smin / max(smid, 1e-9), 0.0, 1.0);

    // The capture's colour from this view (SH in object space).
    let sh = gaussians[i].sh;
    let d_obj = normalize((splat.inv_model * vec4f(-v, 0.0)).xyz);
    let dc = SH_C0_ * sh[0].xyz + 0.5;
    let view_part = sh_view(sh, d_obj);
    let baked = to_linear(dc + view_part);
    let albedo = clamp(to_linear(dc), vec3f(0.0), vec3f(1.0));
    let sheen = baked - to_linear(dc);

    // Relit: every spot through its shadows, the environment, a GGX lobe
    // and light through the thin parts.
    let rough = clamp(splat.look.y, 0.04, 1.0);
    let alpha_r = rough * rough;
    let n_v = max(dot(n, v), 1e-3);
    let style = u32(splat.pstyle.x + 0.5);
    var lit = vec3f(0.0);
    // Spheres and cubes are lit per pixel in the raster (their own shape's
    // normals): here only each light's reach for them (below). Points and
    // billboards take the surface's light, as the Gaussians do.
    let per_pixel = style == 2u || style == 4u;
    for (var li = 0u; li < select(light_count(), 0u, per_pixel); li++) {
        let to_l = normalize(lights[li].pos.xyz - world);
        let raw = dot(n, to_l);
        // Rounder Gaussians take light from more directions.
        let wrap = mix(0.6, 0.0, flat_);
        let n_l = clamp((raw + wrap) / (1.0 + wrap), 0.0, 1.0);
        let back = pow(clamp(dot(v, -to_l), 0.0, 1.0), 3.0) * splat.extra.x * (1.0 - 0.5 * flat_);
        if (n_l <= 0.0 && back <= 0.0) { continue; }
        // Shadow lookups step toward the light: a surfel's own disc never
        // shadows it, whichever way it faces the camera.
        let radiance = splat_spot(li, world, to_l, l.scale.w * 6.2831853);
        let h = normalize(to_l + v);
        let n_h = max(dot(n, h), 0.0);
        let f = 0.04 + 0.96 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
        let spec = f * d_ggx(n_h, alpha_r) * 0.25 / (n_v * (1.0 - alpha_r * 0.5) + alpha_r * 0.5) * splat.look.z;
        lit += radiance * (albedo / PI * n_l * (1.0 - f) + vec3f(spec * max(raw, 0.0)) + albedo * back * 0.35);
    }
    let r_dir = reflect(-v, n);
    lit += albedo * env_diffuse(n) + env_specular(r_dir, rough) * env_brdf(vec3f(0.04), rough, n_v) * splat.look.z;
    lit += max(sheen, vec3f(0.0)) * 0.15 * dot(lit, vec3f(0.33));
    var color = mix(baked * splat.look.w, lit, splat.look.x);
    // An effect's edge (dust embers, the scan line): emissive, HDR.
    var glow = vec3f(0.0);
    if (l.prev.w > 1e-4) {
        let tint = select(vec3f(1.0, 0.52, 0.22), vec3f(0.35, 0.82, 1.0), u32(splat.fx.x + 0.5) == 4u);
        glow = tint * l.prev.w * splat.fx2.z;
        color += glow;
    }

    let prev_world = splat.prev_model * vec4f(l.prev.xyz, 1.0);
    let prev_clip = frame.prev_view_proj * prev_world;
    var out: Projected;
    out.center = vec4f(ndc, opacity);
    out.axes = vec4f(v1 * r1, v2 * r2);
    out.conic = vec4f(c / det, -b / det, a / det, 0.0);
    out.color = vec4f(max(color, vec3f(0.0)), 0.0);
    out.normal = vec4f(n, rough);
    // The core's depth sits a little behind the Gaussian (its own depth
    // and a margin for the surface's thickness), so the blended pass after
    // it keeps every splat of the front surface and early-Z drops the rest.
    let margin = 3.5 * max(max(length(ax), length(ay)), length(az)) + 0.002 * tz;
    let back_clip = frame.proj * vec4f(t.xy, t.z - margin, 1.0);
    // Where alpha falls below the core threshold, relative to the extent.
    let core_k = sqrt(2.0 * log(max(opacity / max(splat.extra.y, 1e-3), 1.0001)));
    out.prev = vec4f(prev_clip.xy / prev_clip.w, back_clip.z / back_clip.w, select(core_k / k, 0.0, opacity < splat.extra.y));
    if (style != 1u) {
        // A sprite the point graph's size: Point Size pixels, smaller with
        // distance when attenuated (its 6-unit reference, in its units).
        var px = splat.pstyle.y * 0.5;
        if (splat.pstyle.z > 0.5) { px *= clamp(6.0 / max(0.1, tz * splat.pstyle.w), 0.1, 20.0); }
        // Points are crisp dots with a little air between them.
        if (style == 0u) { px *= 0.7; }
        px = clamp(px, 0.5, 450.0);
        out.axes = vec4f(px, 0.0, 0.0, px);
        // Each light's reach here (cone, shadow, gobo), 0..255, three to a
        // float (exact as integers): the raster lights the shape with it.
        var packed = vec2f(0.0);
        for (var li = 0u; li < select(0u, min(light_count(), 6u), per_pixel); li++) {
            let to = lights[li].pos.xyz - world;
            let full = dot(lights[li].color.rgb, vec3f(1.0)) / max(dot(to, to), 1e-4);
            let reach = dot(splat_spot(li, world, normalize(to), l.scale.w * 6.2831853), vec3f(1.0)) / max(full, 1e-12);
            let byte = round(clamp(reach, 0.0, 1.0) * 255.0) * pow(256.0, f32(li % 3u));
            if (li < 3u) { packed.x += byte; } else { packed.y += byte; }
        }
        out.conic = vec4f(albedo, packed.y);
        if (per_pixel) {
            out.color = vec4f(max(baked * splat.look.w, vec3f(0.0)), packed.x);
            out.normal = vec4f(glow, rough);
        }
        // Solid: the core is the whole shape, pushed back by its radius.
        let r_world = px * tz / max(frame.proj[0][0] * frame.cam_params.y * 0.5, 1e-3);
        let sprite_back = frame.proj * vec4f(t.xy, t.z - (1.2 * r_world + 0.002 * tz), 1.0);
        out.prev = vec4f(out.prev.xy, sprite_back.z / sprite_back.w, select(1.0, 0.0, opacity < splat.extra.y));
    }
    projected[i] = out;

    // Far first: log depth over the cloud's own range, 16 bits.
    let u = clamp((log2(tz) - splat.sort.x) * splat.sort.y, 0.0, 1.0);
    let key = u32((1.0 - u) * 65535.0);
    keys[i] = key;
    atomicAdd(&histogram[key], 1u);
}
"#;

const SCAN_WGSL: &str = r#"
@group(1) @binding(0) var<uniform> splat: Splat;
@group(1) @binding(1) var<storage, read> histogram: array<u32>;
@group(1) @binding(2) var<storage, read_write> offsets: array<u32>;
@group(1) @binding(3) var<storage, read_write> args: array<u32>;

var<workgroup> sums: array<u32, 256>;

// One workgroup: 256 threads, 256 buckets each; exclusive offsets.
@compute @workgroup_size(256)
fn scan(@builtin(local_invocation_index) t: u32) {
    let base = t * 256u;
    var total = 0u;
    for (var k = 0u; k < 256u; k++) { total += histogram[base + k]; }
    sums[t] = total;
    workgroupBarrier();
    // Hillis-Steele inclusive scan of the 256 totals.
    for (var step = 1u; step < 256u; step = step << 1u) {
        var add = 0u;
        if (t >= step) { add = sums[t - step]; }
        workgroupBarrier();
        sums[t] += add;
        workgroupBarrier();
    }
    var running = sums[t] - total;
    for (var k = 0u; k < 256u; k++) {
        offsets[base + k] = running;
        running += histogram[base + k];
    }
    if (t == 255u) {
        args[0] = 4u;
        args[1] = sums[255];
        args[2] = 0u;
        args[3] = 0u;
        // The cores of a dense cloud: every `core stride`-th splat.
        let stride = max(u32(splat.sort.w), 1u);
        args[4] = 4u;
        args[5] = (sums[255] + stride - 1u) / stride;
        args[6] = 0u;
        args[7] = 0u;
    }
}
"#;

const SCATTER_WGSL: &str = r#"
@group(1) @binding(0) var<uniform> splat: Splat;
@group(1) @binding(1) var<storage, read> keys: array<u32>;
@group(1) @binding(2) var<storage, read_write> offsets: array<atomic<u32>>;
@group(1) @binding(3) var<storage, read_write> sorted: array<u32>;

@compute @workgroup_size(256)
fn scatter(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= u32(splat.origin.w)) { return; }
    let key = keys[i];
    if (key == 0xffffffffu) { return; }
    sorted[atomicAdd(&offsets[key], 1u)] = i;
}
"#;

const RASTER_WGSL: &str = r#"
@group(1) @binding(0) var<uniform> splat: Splat;
@group(1) @binding(1) var<storage, read> projected: array<Projected>;
@group(1) @binding(2) var<storage, read> sorted: array<u32>;

struct VsOut {
    @builtin(position) clip: vec4f,
    @location(0) offset: vec2f,
    @location(1) @interpolate(flat) conic: vec3f,
    @location(2) @interpolate(flat) color: vec4f,
    @location(3) @interpolate(flat) normal: vec4f,
    @location(4) @interpolate(flat) velocity: vec2f,
    // The quad's own coordinates, -1..1 (the core's ellipse is inside them).
    @location(5) corner: vec2f,
    // A point style's: its centre (NDC) and the lights' reach (packed).
    @location(6) @interpolate(flat) center: vec3f,
    @location(7) @interpolate(flat) reach: vec2f,
};

fn splat_vertex(v: u32, instance: u32, core: bool) -> VsOut {
    // Cores are opaque depth: their order does not matter, so a dense cloud
    // draws a fixed subset of them by index (every `core stride`-th
    // Gaussian). A subset of the sorted list changed from frame to frame
    // with the drift and the sort's ties, and the holes between cores
    // shimmered.
    var s: Projected;
    if (core) { s = projected[min(instance * u32(splat.sort.w), u32(splat.origin.w) - 1u)]; }
    else { s = projected[sorted[instance]]; }
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];
    var offset = corner.x * s.axes.xy + corner.y * s.axes.zw;
    var z = s.center.z;
    if (core) {
        // The quad around the ellipse where alpha passes the core threshold
        // (fs_core keeps the ellipse), pushed back. The inscribed square it
        // was left gaps between neighbours, and the back of the cloud shone
        // through them.
        offset *= min(s.prev.w * sqrt(splat.sort.w), 1.0);
        z = s.prev.z;
    }
    let size = vec2f(frame.cam_params.y, frame.cam_params.z);
    var out: VsOut;
    out.clip = vec4f(s.center.xy + offset * 2.0 / size, z, 1.0);
    if (core && s.prev.w <= 0.0) { out.clip = vec4f(2.0, 2.0, 2.0, 1.0); }
    out.offset = offset;
    out.corner = corner;
    out.center = s.center.xyz;
    out.reach = vec2f(s.color.w, s.conic.w);
    out.conic = s.conic.xyz;
    out.color = vec4f(s.color.rgb, s.center.w);
    out.normal = s.normal;
    out.velocity = (s.center.xy - s.prev.xy) * vec2f(0.5, -0.5);
    return out;
}

@vertex
fn vs_splat(@builtin(vertex_index) v: u32, @builtin(instance_index) instance: u32) -> VsOut {
    return splat_vertex(v, instance, false);
}

@vertex
fn vs_core(@builtin(vertex_index) v: u32, @builtin(instance_index) instance: u32) -> VsOut {
    return splat_vertex(v, instance, true);
}

fn gaussian_alpha(in: VsOut) -> f32 {
    let d = in.offset;
    let power = -0.5 * (in.conic.x * d.x * d.x + in.conic.z * d.y * d.y) - in.conic.y * d.x * d.y;
    if (power > 0.0) { return 0.0; }
    return min(0.99, in.color.w * exp(power));
}

// A point style's shape at quad coordinates `c`: coverage (antialiased),
// then its view-space normal.
fn sprite(c: vec2f, style: u32) -> vec4f {
    if (style == 3u) {
        let d = max(abs(c.x), abs(c.y));
        let aa = max(fwidth(d), 1e-3);
        return vec4f(1.0 - smoothstep(0.9 - aa, 0.9, d), 0.0, 0.0, 1.0);
    }
    if (style == 4u) {
        // An iso cube: a hexagon of three faces, the top one up.
        let a = abs(c);
        let d = max(a.x / 0.866, a.y + 0.577 * a.x);
        let aa = max(fwidth(d), 1e-3);
        var n = vec3f(0.0, 0.76, 0.65);
        if (c.y < 0.577 * a.x) { n = select(vec3f(0.66, -0.38, 0.65), vec3f(-0.66, -0.38, 0.65), c.x < 0.0); }
        return vec4f(1.0 - smoothstep(1.0 - aa, 1.0, d), normalize(n));
    }
    let r = length(c);
    let aa = max(fwidth(r), 1e-3);
    let cover = 1.0 - smoothstep(1.0 - aa, 1.0, r);
    if (style == 2u) { return vec4f(cover, c, sqrt(max(1.0 - r * r, 0.0))); }
    // Points: crisp, with the faintest dome.
    return vec4f(cover, normalize(vec3f(c * 0.35, 1.0)));
}

fn reach_of(packed: vec2f, li: u32) -> f32 {
    let word = select(packed.y, packed.x, li < 3u);
    return floor(word / pow(256.0, f32(li % 3u))) % 256.0 / 255.0;
}

// A point style's colour at this pixel: the capture's colour with the point
// graph's own simple shading, and relit by every light at the shape's normal.
fn sprite_color(in: VsOut, n_view: vec3f, style: u32) -> vec3f {
    var flat_shade = 1.0;
    if (style == 2u || style == 4u) { flat_shade = 0.3 + 0.7 * max(dot(n_view, normalize(vec3f(0.5, 0.5, 1.0))), 0.0); }
    let baked = in.color.rgb * flat_shade;
    if (splat.look.x <= 0.0) { return baked + in.normal.xyz; }
    let p = frame.inv_view_proj * vec4f(in.center, 1.0);
    let world = p.xyz / p.w;
    let w3 = mat3x3f(frame.view[0].xyz, frame.view[1].xyz, frame.view[2].xyz);
    let n = normalize(transpose(w3) * n_view);
    let v = normalize(frame.cam_pos.xyz - world);
    let albedo = in.conic;
    let rough = clamp(splat.look.y, 0.04, 1.0);
    let alpha_r = rough * rough;
    let n_v = max(dot(n, v), 1e-3);
    var lit = vec3f(0.0);
    for (var li = 0u; li < min(light_count(), 6u); li++) {
        let reach = reach_of(in.reach, li);
        if (reach <= 0.0) { continue; }
        let to = lights[li].pos.xyz - world;
        let l = normalize(to);
        let n_l = max(dot(n, l), 0.0);
        if (n_l <= 0.0) { continue; }
        let radiance = lights[li].color.rgb * reach / max(dot(to, to), 1e-4);
        let h = normalize(l + v);
        let f = 0.04 + 0.96 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
        let spec = f * d_ggx(max(dot(n, h), 0.0), alpha_r) * 0.25 / (n_v * (1.0 - alpha_r * 0.5) + alpha_r * 0.5) * splat.look.z;
        lit += radiance * n_l * (albedo / PI * (1.0 - f) + vec3f(spec));
    }
    lit += albedo * env_diffuse(n) + env_specular(reflect(-v, n), rough) * env_brdf(vec3f(0.04), rough, n_v) * splat.look.z;
    return mix(baked, lit, splat.look.x) + in.normal.xyz;
}

fn d_ggx(n_h: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = n_h * n_h * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}

@fragment
fn fs_splat(in: VsOut) -> @location(0) vec4f {
    let style = u32(splat.pstyle.x + 0.5);
    if (style != 1u) {
        let shape = sprite(in.corner, style);
        let a = shape.x * min(in.color.w * 1.03, 1.0);
        // Points and billboards carry the surface's light (shade); spheres
        // and cubes are lit here at their own normals.
        var color = in.color.rgb;
        if (style == 2u || style == 4u) { color = sprite_color(in, shape.yzw, style); }
        // A soft rim on dots and a fine edge on cards, so each reads as its own.
        if (style == 0u) { color *= mix(0.72, 1.0, 1.0 - pow(min(dot(in.corner, in.corner), 1.0), 3.0)); }
        if (style == 3u) { color *= mix(0.8, 1.0, 1.0 - smoothstep(0.72, 0.9, max(abs(in.corner.x), abs(in.corner.y)))); }
        return vec4f(color * a, a) * step(1.0 / 255.0, a);
    }
    // No discard: a zero premultiplied fragment blends to nothing, and the
    // pipeline keeps its early depth test against the cores.
    let a = gaussian_alpha(in);
    return vec4f(in.color.rgb * a, a) * step(1.0 / 255.0, a);
}

struct CoreOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

@fragment
fn fs_core(in: VsOut) -> CoreOut {
    // The core is the ellipse inside its quad (the Gaussian's own shape), not
    // the square: corners past a thin strand or an edge cut dark notches
    // into what is behind it.
    let style = u32(splat.pstyle.x + 0.5);
    var out: CoreOut;
    out.color = vec4f(0.0);
    if (style != 1u) {
        let shape = sprite(in.corner, style);
        if (shape.x < 0.5) { discard; }
        let w3 = mat3x3f(frame.view[0].xyz, frame.view[1].xyz, frame.view[2].xyz);
        out.norm_rough = vec4f(normalize(transpose(w3) * shape.yzw), in.normal.w);
        if (style == 0u || style == 3u) { out.norm_rough = in.normal; }
        out.velocity = in.velocity;
        return out;
    }
    if (dot(in.corner, in.corner) > 1.0) { discard; }
    out.norm_rough = in.normal;
    out.velocity = in.velocity;
    return out;
}
"#;

const SHADOW_WGSL: &str = r#"
@group(0) @binding(0) var<uniform> light_view_proj: mat4x4f;
@group(1) @binding(0) var<uniform> splat: Splat;
@group(1) @binding(1) var<storage, read> live: array<Live>;

struct ShadowOut { @builtin(position) clip: vec4f, @location(0) uv: vec2f };

// Each Gaussian as a 2-sigma disc in its own plane (the two long axes):
// neighbouring discs overlap, so no light leaks between them.
@vertex
fn vs_splat_shadow(@builtin(vertex_index) v: u32, @builtin(instance_index) instance: u32) -> ShadowOut {
    let stride = u32(splat.sort.z);
    let i = min(instance * stride, u32(splat.origin.w) - 1u);
    let l = live[i];
    var out: ShadowOut;
    if (l.pos.w < 0.35) {
        out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
        out.uv = vec2f(0.0);
        return out;
    }
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];
    let rot = quat_matrix(l.rot);
    let s = l.scale.xyz;
    var a = rot[0] * s.x; var b = rot[1] * s.y;
    if (s.x <= s.y && s.x <= s.z) { a = rot[1] * s.y; b = rot[2] * s.z; }
    else if (s.y <= s.x && s.y <= s.z) { a = rot[0] * s.x; b = rot[2] * s.z; }
    // A point cloud's surfels are drawn wider than they cast (splat_4d
    // `estimate_surfels`): its casting discs stay the size they were.
    let grow = select(2.0, 1.7, splat.fx2.w > 0.5);
    let p = l.pos.xyz + (corner.x * a + corner.y * b) * (grow * sqrt(f32(stride)));
    out.clip = light_view_proj * (splat.model * vec4f(p, 1.0));
    out.uv = corner;
    return out;
}

@fragment
fn fs_splat_shadow(in: ShadowOut) {
    if (dot(in.uv, in.uv) > 1.0) { discard; }
}
"#;

#[derive(Clone, Copy)]
enum Slot {
    Uniform,
    Read,
    Write,
}

fn group_layout(device: &wgpu::Device, label: &str, visibility: wgpu::ShaderStages, slots: &[Slot]) -> wgpu::BindGroupLayout {
    let entries: Vec<wgpu::BindGroupLayoutEntry> = slots
        .iter()
        .enumerate()
        .map(|(binding, slot)| match slot {
            Slot::Uniform => uniform_layout_entry(binding as u32, visibility),
            Slot::Read | Slot::Write => wgpu::BindGroupLayoutEntry {
                binding: binding as u32,
                visibility,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Storage { read_only: matches!(slot, Slot::Read) },
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            },
        })
        .collect();
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(label), entries: &entries })
}

fn bind(device: &wgpu::Device, layout: &wgpu::BindGroupLayout, buffers: &[&wgpu::Buffer]) -> wgpu::BindGroup {
    let entries: Vec<wgpu::BindGroupEntry> =
        buffers.iter().enumerate().map(|(k, b)| wgpu::BindGroupEntry { binding: k as u32, resource: b.as_entire_binding() }).collect();
    device.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout, entries: &entries })
}

/// Dispatch size for `n` threads of 256 (2D past the 65535 limit).
fn groups(n: u32) -> (u32, u32) {
    let g = n.div_ceil(256).max(1);
    if g <= 65_535 { (g, 1) } else { (65_535, g.div_ceil(65_535)) }
}

/// The splat pipelines, shared by every cloud a forge draws.
pub(crate) struct SplatPass {
    deform_layout: wgpu::BindGroupLayout,
    shade_layout: wgpu::BindGroupLayout,
    scan_layout: wgpu::BindGroupLayout,
    scatter_layout: wgpu::BindGroupLayout,
    raster_layout: wgpu::BindGroupLayout,
    shadow_layout: wgpu::BindGroupLayout,
    deform: wgpu::ComputePipeline,
    shade: wgpu::ComputePipeline,
    scan: wgpu::ComputePipeline,
    scatter: wgpu::ComputePipeline,
    color: wgpu::RenderPipeline,
    core: wgpu::RenderPipeline,
    shadow: wgpu::RenderPipeline,
}

impl SplatPass {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout, shadow_frame_layout: &wgpu::BindGroupLayout) -> Self {
        use Slot::*;
        let compute = wgpu::ShaderStages::COMPUTE;
        let deform_layout = group_layout(device, "Forge Splat Deform", compute, &[Uniform, Read, Write, Write, Read, Uniform]);
        let shade_layout = group_layout(device, "Forge Splat Shade", compute, &[Uniform, Read, Read, Write, Write, Write]);
        let scan_layout = group_layout(device, "Forge Splat Scan", compute, &[Uniform, Read, Write, Write]);
        let scatter_layout = group_layout(device, "Forge Splat Scatter", compute, &[Uniform, Read, Write, Write]);
        let draw_vis = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT;
        let raster_layout = group_layout(device, "Forge Splat Raster", draw_vis, &[Uniform, Read, Read]);
        let shadow_layout = group_layout(device, "Forge Splat Shadow", wgpu::ShaderStages::VERTEX, &[Uniform, Read]);

        let lit_prelude = format!("{FRAME_PRELUDE}{LIGHT_FNS}const SH_C0_: f32 = 0.2820948;\n{COMMON_WGSL}");
        let module = |label: &str, prelude: &str, body: &str| {
            device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(label),
                source: wgpu::ShaderSource::Wgsl(format!("{prelude}{body}").into()),
            })
        };
        let compute_pipeline = |label: &str, body: &str, entry: &str, group1: &wgpu::BindGroupLayout| {
            let shader = module(label, &lit_prelude, body);
            let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some(label),
                bind_group_layouts: &[Some(lit_layout), Some(group1)],
                immediate_size: 0,
            });
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(label),
                layout: Some(&layout),
                module: &shader,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let deform = compute_pipeline("Forge Splat Deform", &format!("{SPLAT_CLASSIC_WGSL}{DEFORM_WGSL}"), "deform", &deform_layout);
        let shade = compute_pipeline("Forge Splat Shade", SHADE_WGSL, "shade", &shade_layout);
        let scan = compute_pipeline("Forge Splat Scan", SCAN_WGSL, "scan", &scan_layout);
        let scatter = compute_pipeline("Forge Splat Scatter", SCATTER_WGSL, "scatter", &scatter_layout);

        let raster_module = module("Forge Splat Raster", &lit_prelude, RASTER_WGSL);
        let raster_pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Splat Raster"),
            bind_group_layouts: &[Some(lit_layout), Some(&raster_layout)],
            immediate_size: 0,
        });
        let over = wgpu::BlendState {
            color: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::One,
                dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                operation: wgpu::BlendOperation::Add,
            },
            alpha: wgpu::BlendComponent::OVER,
        };
        let targets = |color_blend: Option<wgpu::BlendState>, color: bool| {
            let mask = |on: bool| if on { wgpu::ColorWrites::ALL } else { wgpu::ColorWrites::empty() };
            [
                Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: color_blend, write_mask: mask(color) }),
                Some(wgpu::ColorTargetState { format: NORMAL_FORMAT, blend: None, write_mask: mask(!color) }),
                Some(wgpu::ColorTargetState { format: VELOCITY_FORMAT, blend: None, write_mask: mask(!color) }),
            ]
        };
        let raster = |label: &str, vertex: &str, fragment: &str, blend: Option<wgpu::BlendState>, color: bool, depth_write: bool| {
            let targets = targets(blend, color);
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&raster_pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &raster_module,
                    entry_point: Some(vertex),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleStrip, ..Default::default() },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: DEPTH_FORMAT,
                    depth_write_enabled: Some(depth_write),
                    depth_compare: Some(if depth_write { wgpu::CompareFunction::Less } else { wgpu::CompareFunction::LessEqual }),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &raster_module,
                    entry_point: Some(fragment),
                    compilation_options: Default::default(),
                    targets: &targets,
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        let color = raster("Forge Splat Color", "vs_splat", "fs_splat", Some(over), true, false);
        let core = raster("Forge Splat Core", "vs_core", "fs_core", None, false, true);

        let shadow_module = module("Forge Splat Shadow", COMMON_WGSL, SHADOW_WGSL);
        let shadow_pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Splat Shadow"),
            bind_group_layouts: &[Some(shadow_frame_layout), Some(&shadow_layout)],
            immediate_size: 0,
        });
        let shadow = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Splat Shadow"),
            layout: Some(&shadow_pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shadow_module,
                entry_point: Some("vs_splat_shadow"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleStrip, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias: wgpu::DepthBiasState { constant: 2, slope_scale: 2.0, clamp: 0.0 },
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shadow_module,
                entry_point: Some("fs_splat_shadow"),
                compilation_options: Default::default(),
                targets: &[],
            }),
            multiview_mask: None,
            cache: None,
        });
        Self {
            deform_layout,
            shade_layout,
            scan_layout,
            scatter_layout,
            raster_layout,
            shadow_layout,
            deform,
            shade,
            scan,
            scatter,
            color,
            core,
            shadow,
        }
    }

    /// Upload a draw's uniforms and build its bind groups.
    pub(crate) fn prepare<'a>(&self, device: &wgpu::Device, queue: &wgpu::Queue, draw: &'a SplatDraw<'a>, camera: &Camera, lights: &[GpuLight]) -> PreparedSplat<'a> {
        let cloud = draw.cloud;
        let (lo, hi, res) = cloud.flow_bounds;
        let look = draw.look;
        // The cloud's world bounds, grown by how far a shatter throws it.
        let center = transform_point(&draw.model, [0.0; 3]);
        let center = [center[0], center[1], center[2]];
        let scale = (0..3)
            .map(|c| (draw.model[c][0].powi(2) + draw.model[c][1].powi(2) + draw.model[c][2].powi(2)).sqrt())
            .fold(0.0f32, f32::max);
        let reach = (cloud.radius * 1.1 + look.curl * 2.0 + draw.kick.amount.max(0.0) * 1.6 * (1.0 - (draw.kick.age / look.bar.max(0.1)).clamp(0.0, 1.0))
            // An effect throws the cloud out; the point graph's motion (explode, swarm) further.
            + draw.fx[1].abs().max(draw.fx[2].abs()) * 1.4)
            * scale * if draw.classic.is_some() { 2.5 } else { 1.0 };
        let forward = super::camera::normalize(super::camera::sub(camera.target, camera.position));
        let depth = super::camera::dot(super::camera::sub(center, camera.position), forward);
        let near = (depth - reach).max(camera.near.max(0.02));
        let far = (depth + reach).max(near * 1.01);
        let mut shadow_layers = 0u32;
        for light in lights.iter().filter(|l| l.pos[3] >= 0.0) {
            let to = super::camera::sub(center, [light.pos[0], light.pos[1], light.pos[2]]);
            let dist = super::camera::dot(to, to).sqrt().max(1e-4);
            let cos_to = super::camera::dot(to, [light.dir[0], light.dir[1], light.dir[2]]) / dist;
            let spread = (reach / dist).clamp(0.0, 1.0).asin();
            if cos_to.clamp(-1.0, 1.0).acos() <= light.dir[3].clamp(-1.0, 1.0).acos() + spread {
                shadow_layers |= 1 << (light.pos[3] as u32);
            }
        }
        // Dense clouds cast from ~150k Gaussians a light, discs grown to match.
        let stride = cloud.count.div_ceil(150_000).max(1);
        // Their depth cores likewise: half of them, a little larger.
        let core_stride = if cloud.count > 400_000 { 2u32 } else { 1 };
        let uniforms = SplatUniforms {
            model: draw.model,
            prev_model: draw.prev_model,
            inv_model: inverse(&draw.model),
            time: [draw.time, draw.dt.max(1e-4), draw.kick.age, draw.kick.amount],
            motion: [look.curl, look.curl_scale, look.shard.max(0.005), look.bar.max(0.1)],
            look: [look.relight, look.roughness, look.specular, look.baked_gain],
            origin: [draw.kick.origin[0], draw.kick.origin[1], draw.kick.origin[2], cloud.count as f32],
            extra: [look.subsurface, look.core_alpha, look.flow, look.spin],
            flow_lo: [lo[0], lo[1], lo[2], cloud.passage.map_or(0., |p| p[2])],
            flow_hi: [hi[0], hi[1], hi[2], res as f32],
            sort: [near.log2(), 1.0 / (far / near).log2().max(1e-4), stride as f32, core_stride as f32],
            brush: [draw.brush.origin[0], draw.brush.origin[1], draw.brush.origin[2], draw.brush.radius.max(1e-3)],
            brush_x: [draw.brush.x, draw.brush.prev, cloud.passage.map_or(-1., |p| p[0]), cloud.passage.map_or(0., |p| p[1])],
            fx: draw.fx,
            fx2: [if draw.classic.is_some() { 1.0 } else { 0.0 }, draw.point_scale.max(0.01), 3.0, if cloud.surfels { 1.0 } else { 0.0 }],
            pstyle: [look.style.kind as f32, look.style.point_px * draw.px_scale, if look.style.attenuate { 1.0 } else { 0.0 }, look.style.graph_scale],
            fit: cloud.box_fit,
            unfit: inverse(&cloud.box_fit),
        };
        if let Some(classic) = draw.classic.filter(|c| c.len() >= SPLAT_CLASSIC_FLOATS) {
            queue.write_buffer(&cloud.classic, 0, bytemuck::cast_slice(&classic[..SPLAT_CLASSIC_FLOATS]));
        }
        queue.write_buffer(&cloud.uniforms, 0, bytemuck::bytes_of(&uniforms));
        let c = cloud;
        PreparedSplat {
            draw,
            deform: bind(device, &self.deform_layout, &[&c.uniforms, &c.gaussians, &c.live, &c.drift, &c.flow, &c.classic]),
            shade: bind(device, &self.shade_layout, &[&c.uniforms, &c.gaussians, &c.live, &c.projected, &c.keys, &c.histogram]),
            scan: bind(device, &self.scan_layout, &[&c.uniforms, &c.histogram, &c.offsets, &c.args]),
            scatter: bind(device, &self.scatter_layout, &[&c.uniforms, &c.keys, &c.offsets, &c.sorted]),
            raster: bind(device, &self.raster_layout, &[&c.uniforms, &c.projected, &c.sorted]),
            shadow: bind(device, &self.shadow_layout, &[&c.uniforms, &c.live]),
            shadow_layers,
            shadow_instances: c.count.div_ceil(stride),
            core_instances: c.count.div_ceil(core_stride),
        }
    }

    /// Stage 1: move every Gaussian (before the shadow maps see them).
    pub(crate) fn encode_deform(&self, encoder: &mut wgpu::CommandEncoder, lit_group: &wgpu::BindGroup, splats: &[PreparedSplat]) {
        if splats.is_empty() {
            return;
        }
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Splat Deform"), timestamp_writes: None });
        pass.set_pipeline(&self.deform);
        pass.set_bind_group(0, lit_group, &[]);
        for s in splats {
            let (x, y) = groups(s.draw.cloud.count);
            pass.set_bind_group(1, &s.deform, &[]);
            pass.dispatch_workgroups(x, y, 1);
        }
    }

    /// Stage 2: the cores into one light's shadow layer (already holding
    /// the meshes).
    pub(crate) fn encode_shadow(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        layer: usize,
        shadow_view: &wgpu::TextureView,
        light_group: &wgpu::BindGroup,
        splats: &[PreparedSplat],
    ) {
        if !splats.iter().any(|s| s.shadow_layers & (1 << layer) != 0) {
            return;
        }
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Splat Shadow"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: shadow_view,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.shadow);
        pass.set_bind_group(0, light_group, &[]);
        for s in splats.iter().filter(|s| s.shadow_layers & (1 << layer) != 0) {
            pass.set_bind_group(1, &s.shadow, &[]);
            pass.draw(0..4, 0..s.shadow_instances);
        }
    }

    /// Stage 3: relight, project and sort (after the shadow maps).
    pub(crate) fn encode_shade_sort(&self, encoder: &mut wgpu::CommandEncoder, lit_group: &wgpu::BindGroup, splats: &[PreparedSplat]) {
        for s in splats {
            encoder.clear_buffer(&s.draw.cloud.histogram, 0, None);
        }
        if splats.is_empty() {
            return;
        }
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Splat Relight Sort"), timestamp_writes: None });
        pass.set_bind_group(0, lit_group, &[]);
        for s in splats {
            let (x, y) = groups(s.draw.cloud.count);
            pass.set_pipeline(&self.shade);
            pass.set_bind_group(1, &s.shade, &[]);
            pass.dispatch_workgroups(x, y, 1);
            pass.set_pipeline(&self.scan);
            pass.set_bind_group(1, &s.scan, &[]);
            pass.dispatch_workgroups(1, 1, 1);
            pass.set_pipeline(&self.scatter);
            pass.set_bind_group(1, &s.scatter, &[]);
            pass.dispatch_workgroups(x, y, 1);
        }
    }

    /// The first `stages` sub-stages of stage 3 (profiling): shade, scan,
    /// scatter, each run from a cleared histogram.
    #[cfg(test)]
    pub(crate) fn encode_sub_stages(&self, encoder: &mut wgpu::CommandEncoder, lit_group: &wgpu::BindGroup, splats: &[PreparedSplat], stages: u32) {
        for s in splats {
            encoder.clear_buffer(&s.draw.cloud.histogram, 0, None);
        }
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_bind_group(0, lit_group, &[]);
        for s in splats {
            let (x, y) = groups(s.draw.cloud.count);
            let all = [(&self.shade, &s.shade, (x, y)), (&self.scan, &s.scan, (1, 1)), (&self.scatter, &s.scatter, (x, y))];
            for (pipeline, group, size) in all.into_iter().take(stages as usize) {
                pass.set_pipeline(pipeline);
                pass.set_bind_group(1, group, &[]);
                pass.dispatch_workgroups(size.0, size.1, 1);
            }
        }
    }

    /// Stage 4 with only the core or only the colour pipeline (profiling).
    #[cfg(test)]
    pub(crate) fn draw_part(&self, pass: &mut wgpu::RenderPass, lit_group: &wgpu::BindGroup, splats: &[PreparedSplat], core: bool) {
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_pipeline(if core { &self.core } else { &self.color });
        for s in splats {
            pass.set_bind_group(1, &s.raster, &[]);
            if core { pass.draw(0..4, 0..s.core_instances) } else { pass.draw_indirect(&s.draw.cloud.args, 0) }
        }
    }

    /// Stage 4, in the open G-buffer pass after the opaque meshes: the
    /// cores' depth (pushed back a little), normals and motion, then the
    /// splats blended back to front against it.
    pub(crate) fn draw(&self, pass: &mut wgpu::RenderPass, lit_group: &wgpu::BindGroup, splats: &[PreparedSplat]) {
        if splats.is_empty() {
            return;
        }
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_pipeline(&self.core);
        for s in splats {
            pass.set_bind_group(1, &s.raster, &[]);
            pass.draw(0..4, 0..s.core_instances);
        }
        pass.set_pipeline(&self.color);
        for s in splats {
            pass.set_bind_group(1, &s.raster, &[]);
            pass.draw_indirect(&s.draw.cloud.args, 0);
        }
    }
}
