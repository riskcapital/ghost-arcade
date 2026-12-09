//! Data room: live data as architecture. A field of bars (columns of time
//! by rows of feeds) rebuilt every frame from the data, drawn as two Forge
//! meshes: dark glossy bodies, and caps that glow in the palette colour of
//! their value (a per-vertex emissive tint), so the room is lit, shadowed,
//! fogged and reflected like any Forge geometry.
//!
//! Layouts: 0 city (time across, rows deep, bars rising from the floor),
//! 1 arena (rows as rings round the viewer, time round each ring), 2 tunnel
//! (time running toward the camera, each slice a ring of bars pointing
//! in), 3 wall (bars pushing out of a vertical wall toward the viewer).
//! Each row reads one series (row % series) a little further back in time
//! (`echo`), so a few feeds fill a deep room. 4 lattice (one glowing cell
//! per sample at its value's height: the history as a 3D crystal), 5 barcode
//! (rows of slats in depth that light past a threshold, thickness = value). Heights ease toward their
//! targets, so new samples grow rather than jump.

use super::gbuffer::{GpuMesh, Vertex};

pub(crate) const MAX_COLUMNS: usize = 96;
pub(crate) const MAX_ROWS: usize = 48;
const MAX_BARS: usize = MAX_COLUMNS * MAX_ROWS;
const BOX_VERTS: usize = 24;
const BOX_INDICES: usize = 36;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct RoomParams {
    pub(crate) layout: u32,
    pub(crate) columns: u32,
    pub(crate) rows: u32,
    /// Footprint of the room (m): width/radius, depth/length.
    pub(crate) span: [f32; 2],
    pub(crate) center: [f32; 3],
    /// Bar width as a share of its cell (0..1).
    pub(crate) fill: f32,
    pub(crate) min_height: f32,
    pub(crate) max_height: f32,
    /// Samples further back per row.
    pub(crate) echo: f32,
    /// Cap thickness (m).
    pub(crate) cap: f32,
    /// 0..1 easing per frame toward the data.
    pub(crate) ease: f32,
    pub(crate) palette: [[f32; 3]; 4],
    /// Shifts the palette along the value (0..1).
    pub(crate) shift: f32,
    /// Bars above this value glow; below it, only their caps.
    pub(crate) glow_above: f32,
    /// Each row scaled to its own recent min..max (0 off, 1 full), so
    /// small real changes become big moves.
    pub(crate) auto_range: f32,
    /// Height of the ripple a change in a feed sends down its row.
    pub(crate) pulse: f32,
    /// A slow travelling wave over the room, so it lives between updates.
    pub(crate) wave: f32,
    /// The time axis scrolls (columns of the room per second); the tunnel's
    /// rings also travel toward the camera at this rate.
    pub(crate) scroll: f32,
}

impl Default for RoomParams {
    fn default() -> Self {
        Self {
            layout: 0,
            columns: 48,
            rows: 16,
            span: [9.0, 6.0],
            center: [0.0, 0.0, 0.0],
            fill: 0.72,
            min_height: 0.05,
            max_height: 3.0,
            echo: 6.0,
            cap: 0.04,
            ease: 0.12,
            palette: [[0.04, 0.1, 0.6], [0.1, 0.6, 1.0], [0.9, 0.35, 1.0], [1.0, 0.95, 0.9]],
            shift: 0.0,
            glow_above: 0.0,
            auto_range: 0.8,
            pulse: 0.6,
            wave: 0.15,
            scroll: 0.0,
        }
    }
}

pub(crate) struct DataRoom {
    pub(crate) bodies: GpuMesh,
    pub(crate) caps: GpuMesh,
    heights: Vec<f32>,
    verts: Vec<Vertex>,
    cap_verts: Vec<Vertex>,
    shape: (u32, u32, u32),
    /// Per lane: its newest value last frame, and when it last changed.
    newest: Vec<(f32, f32)>,
}

fn add(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn scale(a: [f32; 3], k: f32) -> [f32; 3] {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn pack(c: [f32; 3]) -> u32 {
    let q = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u32;
    // Never 0 (0 means "no tint" in the mesh shader).
    (q(c[0]) | (q(c[1]) << 8) | (q(c[2]) << 16) | (255 << 24)).max(1)
}

/// The 24 vertices of a box from `base` along `axis` (`len` long), `w`
/// half-wide along `s` and `t`.
#[allow(clippy::too_many_arguments)]
fn push_box(out: &mut Vec<Vertex>, base: [f32; 3], axis: [f32; 3], s: [f32; 3], t: [f32; 3], ws: f32, wt: f32, len: f32, tint: u32) {
    let top = add(base, scale(axis, len));
    let c = |p: [f32; 3], i: f32, j: f32| add(add(p, scale(s, i * ws)), scale(t, j * wt));
    let corners = [c(base, -1.0, -1.0), c(base, 1.0, -1.0), c(base, 1.0, 1.0), c(base, -1.0, 1.0), c(top, -1.0, -1.0), c(top, 1.0, -1.0), c(top, 1.0, 1.0), c(top, -1.0, 1.0)];
    let faces: [([usize; 4], [f32; 3]); 6] = [
        ([4, 5, 6, 7], axis),
        ([0, 3, 2, 1], scale(axis, -1.0)),
        ([0, 1, 5, 4], scale(t, -1.0)),
        ([2, 3, 7, 6], t),
        ([1, 2, 6, 5], s),
        ([3, 0, 4, 7], scale(s, -1.0)),
    ];
    for (quad, n) in faces {
        for k in quad {
            out.push(Vertex { position: corners[k], uv: 0, normal: n, color: tint });
        }
    }
}

fn indices() -> Vec<u32> {
    (0..MAX_BARS as u32)
        .flat_map(|b| {
            (0..6u32).flat_map(move |f| {
                let o = b * BOX_VERTS as u32 + f * 4;
                [o, o + 1, o + 2, o, o + 2, o + 3]
            })
        })
        .collect()
}

fn palette(p: &[[f32; 3]; 4], x: f32) -> [f32; 3] {
    let t = x.clamp(0.0, 1.0) * 3.0;
    let (a, b, f) = if t < 1.0 { (p[0], p[1], t) } else if t < 2.0 { (p[1], p[2], t - 1.0) } else { (p[2], p[3], t - 2.0) };
    [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
}

impl DataRoom {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let empty = vec![Vertex::new([0.0; 3], [0.0, 1.0, 0.0]); MAX_BARS * BOX_VERTS];
        let idx = indices();
        let mut bodies = GpuMesh::new_writable(device, &empty, &idx);
        let mut caps = GpuMesh::new_writable(device, &empty, &idx);
        bodies.index_count = 0;
        caps.index_count = 0;
        Self { bodies, caps, heights: Vec::new(), verts: Vec::new(), cap_verts: Vec::new(), shape: (u32::MAX, 0, 0), newest: Vec::new() }
    }

    /// Rebuild the bars from `series` (`lanes` rows of `len` values 0..1,
    /// oldest first) and upload them.
    pub(crate) fn update(&mut self, queue: &wgpu::Queue, p: &RoomParams, series: &[f32], lanes: usize, len: usize, time: f32) {
        let cols = (p.columns as usize).clamp(2, MAX_COLUMNS);
        let rows = (p.rows as usize).clamp(1, MAX_ROWS);
        let bars = cols * rows;
        if self.shape != (p.layout, cols as u32, rows as u32) {
            self.shape = (p.layout, cols as u32, rows as u32);
            self.heights = vec![0.0; bars];
        }
        let lanes = lanes.max(1);
        // Each lane's range, for auto-range, and when its newest value moved.
        let ranges: Vec<(f32, f32)> = (0..lanes)
            .map(|lane| {
                let row = series.get(lane * len..(lane + 1) * len).unwrap_or(&[]);
                let lo = row.iter().copied().fold(f32::INFINITY, f32::min);
                let hi = row.iter().copied().fold(f32::NEG_INFINITY, f32::max);
                if lo.is_finite() && hi.is_finite() { (lo, hi) } else { (0.0, 1.0) }
            })
            .collect();
        if self.newest.len() != lanes {
            self.newest = vec![(f32::NAN, -100.0); lanes];
        }
        for lane in 0..lanes {
            let now = series.get(lane * len + len - 1).copied().unwrap_or(0.0);
            let (last, _) = self.newest[lane];
            if last.is_nan() {
                self.newest[lane] = (now, -100.0);
            } else if (now - last).abs() > 1e-4 {
                self.newest[lane] = (now, time);
            }
        }
        let auto = p.auto_range.clamp(0.0, 1.0);
        let sample = |lane: usize, u: f32| -> f32 {
            let x = u.clamp(0.0, 1.0) * (len.max(2) - 1) as f32;
            let i = x.floor() as usize;
            let j = (i + 1).min(len - 1);
            let a = series.get(lane * len + i).copied().unwrap_or(0.0);
            let b = series.get(lane * len + j).copied().unwrap_or(0.0);
            let v = a + (b - a) * x.fract();
            let (lo, hi) = ranges[lane];
            // A flat row (a feed that has not changed) sits mid-height, not on the floor.
            let ranged = if hi - lo > 1e-3 { (v - lo) / (hi - lo) } else { 0.5 };
            v + (ranged - v) * auto
        };
        self.verts.clear();
        self.cap_verts.clear();
        let [sx, sz] = p.span;
        let o = p.center;
        let up = [0.0, 1.0, 0.0];
        for r in 0..rows {
            let lane = r % lanes;
            let back = (r / lanes) as f32 * p.echo / len.max(2) as f32;
            for c in 0..cols {
                let fc = c as f32 / (cols - 1) as f32;
                let fr = if rows > 1 { r as f32 / (rows - 1) as f32 } else { 0.5 };
                // The time axis scrolls; the tunnel's slices travel instead.
                let flow = if p.layout == 2 { 0.0 } else { p.scroll * time / cols as f32 };
                let mut target = sample(lane, ((fc - flow).rem_euclid(1.0) - back).max(0.0));
                // A ripple from the newest end when this row's feed changed.
                let (_, changed) = self.newest[lane];
                let age = time - changed;
                if p.pulse > 0.0 && age >= 0.0 && age < 4.0 {
                    let front = 1.0 - age * 0.45;
                    let d = (fc - front) / 0.06;
                    target += p.pulse * (-d * d).exp() * (1.0 - age / 4.0);
                }
                // The room breathes: a slow wave across it.
                if p.wave > 0.0 {
                    target += p.wave * (0.5 + 0.5 * (fc * 9.0 - time * 0.8 + r as f32 * 0.55).sin());
                }
                let h = &mut self.heights[r * cols + c];
                *h += (target - *h) * p.ease.clamp(0.01, 1.0);
                let v = *h;
                let len_bar = p.min_height + v * p.max_height;
                let (base, axis, s, t, w) = match p.layout {
                    1 => {
                        // Arena: rings round the centre, time round each ring.
                        let a = fc * std::f32::consts::TAU;
                        let radius = sx * 0.5 * (0.45 + 0.55 * fr);
                        let cell = (std::f32::consts::TAU * radius / cols as f32).min(sz / rows as f32 * 1.6);
                        let dir = [a.cos(), 0.0, a.sin()];
                        (add(o, scale(dir, radius)), up, dir, [-a.sin(), 0.0, a.cos()], cell * 0.5 * p.fill)
                    }
                    2 => {
                        // Tunnel: slices along -z, newest nearest the camera; each slice a ring pointing in.
                        let a = fr * std::f32::consts::TAU;
                        let radius = sx * 0.5;
                        let travel = (fc + p.scroll * time * 0.02).rem_euclid(1.0);
                        let z = o[2] - (1.0 - travel) * sz * 3.0;
                        let out = [a.cos(), a.sin(), 0.0];
                        let cell = (std::f32::consts::TAU * radius / rows as f32).min(sz * 3.0 / cols as f32);
                        (add([o[0], o[1] + radius, z], scale(out, radius)), scale(out, -1.0), [0.0, 0.0, 1.0], [-a.sin(), a.cos(), 0.0], cell * 0.5 * p.fill)
                    }
                    5 => {
                        // Barcode: rows of slats receding in depth.
                        let x = (fc - 0.5) * sx;
                        let z = -fr * sz;
                        let cell = sx / cols as f32;
                        ([o[0] + x, o[1], o[2] + z], up, [1.0, 0.0, 0.0], [0.0, 0.0, 1.0], cell * 0.5)
                    }
                    3 => {
                        // Wall: a vertical grid at z = centre, bars toward +z.
                        let x = (fc - 0.5) * sx;
                        let y = fr * sz;
                        let cell = (sx / cols as f32).min(sz / rows as f32);
                        ([o[0] + x, o[1] + y + cell * 0.5, o[2]], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], cell * 0.5 * p.fill)
                    }
                    _ => {
                        // City (and Lattice): time across, rows deep.
                        let x = (fc - 0.5) * sx;
                        let z = (fr - 0.5) * sz;
                        let cell = (sx / cols as f32).min(sz / rows as f32);
                        ([o[0] + x, o[1], o[2] + z], up, [1.0, 0.0, 0.0], [0.0, 0.0, 1.0], cell * 0.5 * p.fill)
                    }
                };
                let tint = palette(&p.palette, if p.shift > 0.0 { (v + p.shift).fract() } else { v });
                let body_tint = if v >= p.glow_above && p.glow_above < 0.999 { pack(scale(tint, 0.05)) } else { pack([0.0, 0.0, 0.0]) };
                match p.layout {
                    4 => {
                        // Lattice: one glowing cell at its value's height.
                        let at = add(base, scale(axis, len_bar - w));
                        push_box(&mut self.verts, at, axis, s, t, w, w, w * 2.0, pack(scale(tint, 0.55)));
                        push_box(&mut self.cap_verts, at, axis, s, t, 0.0, 0.0, 0.0, pack(tint));
                    }
                    5 => {
                        // Barcode: a slat that lights past the threshold; its
                        // thickness is the value (one to four units).
                        let on = v >= p.glow_above.min(0.999);
                        let units = (1.0 + (v * 4.0).floor()).min(4.0);
                        let thick = w * 0.22 * units;
                        let slat_tint = if on { pack(tint) } else { pack([0.0, 0.0, 0.0]) };
                        push_box(&mut self.verts, base, axis, s, t, thick, w * 0.08, p.max_height, slat_tint);
                        push_box(&mut self.cap_verts, base, axis, s, t, 0.0, 0.0, 0.0, pack(tint));
                    }
                    _ => {
                        push_box(&mut self.verts, base, axis, s, t, w, w, len_bar, body_tint);
                        let cap_base = add(base, scale(axis, len_bar));
                        push_box(&mut self.cap_verts, cap_base, axis, s, t, w * 1.02, w * 1.02, p.cap, pack(tint));
                    }
                }
            }
        }
        queue.write_buffer(&self.bodies.vertices, 0, bytemuck::cast_slice(&self.verts));
        queue.write_buffer(&self.caps.vertices, 0, bytemuck::cast_slice(&self.cap_verts));
        self.bodies.index_count = (bars * BOX_INDICES) as u32;
        self.caps.index_count = (bars * BOX_INDICES) as u32;
    }
}
