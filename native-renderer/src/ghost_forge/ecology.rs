//! Ecology flow fields: camera-relative near/mid/far velocity cascades with
//! stored wake & displacement impulses, slow exponential recovery, bounded
//! simulation steps on slow frames, and C1-continuous boundary blending.
//!
//! Plants (anemones), wakes, lava-lamp displacements and creatures all sample
//! the same `EcologyField::sample_velocity` and `EcologyField::sample_impulse`.

use super::camera::Vec3;

/// Maximum simulation step per tick (50 ms) so slow frames or pauses never
/// destabilize wakes or snap elastic recovery.
pub(crate) const MAX_SIM_DT: f32 = 0.05;

const GRID_N: usize = 32;

/// One camera-relative horizontal velocity & impulse grid covering `extent`
/// metres centered on an integer-snapped cell anchor so wakes stay fixed in
/// world space while the camera flies past.
#[derive(Clone)]
struct FlowCascade {
    extent: f32,
    cell: f32,
    anchor: [i32; 2],
    /// Stored `(vx, vy, vz, energy)` per cell (length `GRID_N * GRID_N`).
    cells: Vec<[f32; 4]>,
    scratch: Vec<[f32; 4]>,
}

impl FlowCascade {
    fn new(extent: f32) -> Self {
        let n = GRID_N * GRID_N;
        Self {
            extent,
            cell: extent / GRID_N as f32,
            anchor: [0, 0],
            cells: vec![[0.0; 4]; n],
            scratch: vec![[0.0; 4]; n],
        }
    }

    fn center_world(&self) -> [f32; 2] {
        [self.anchor[0] as f32 * self.cell, self.anchor[1] as f32 * self.cell]
    }

    /// Shift the cascade anchor in integer cells to follow `cam_xz`, preserving
    /// existing world-space impulses in the overlapping region.
    fn recenter(&mut self, cam_xz: [f32; 2]) {
        let next = [
            (cam_xz[0] / self.cell).round() as i32,
            (cam_xz[1] / self.cell).round() as i32,
        ];
        let dx = next[0] - self.anchor[0];
        let dz = next[1] - self.anchor[1];
        if dx == 0 && dz == 0 {
            return;
        }
        self.scratch.fill([0.0; 4]);
        let n = GRID_N as i32;
        for z in 0..n {
            let oz = z + dz;
            if oz < 0 || oz >= n { continue; }
            for x in 0..n {
                let ox = x + dx;
                if ox < 0 || ox >= n { continue; }
                self.scratch[(z as usize) * GRID_N + (x as usize)] =
                    self.cells[(oz as usize) * GRID_N + (ox as usize)];
            }
        }
        std::mem::swap(&mut self.cells, &mut self.scratch);
        self.anchor = next;
    }

    /// Inject a Gaussian radial/directional impulse `(vx, vy, vz)` + scalar
    /// disturbance energy into the cascade around world `pos`.
    fn inject(&mut self, pos: Vec3, vel: Vec3, radius: f32, energy: f32) {
        let half = self.extent * 0.5;
        let center = self.center_world();
        let gx = (pos[0] - (center[0] - half)) / self.cell;
        let gz = (pos[2] - (center[1] - half)) / self.cell;
        let r_cells = (radius / self.cell).clamp(0.75, 8.0);
        let r_i = r_cells.ceil() as i32;
        let cx = gx.floor() as i32;
        let cz = gz.floor() as i32;
        let inv_r2 = 1.0 / (r_cells * r_cells).max(1e-4);
        for dz in -r_i..=r_i {
            let iz = cz + dz;
            if iz < 0 || iz >= GRID_N as i32 { continue; }
            for dx in -r_i..=r_i {
                let ix = cx + dx;
                if ix < 0 || ix >= GRID_N as i32 { continue; }
                let fx = (ix as f32 + 0.5) - gx;
                let fz = (iz as f32 + 0.5) - gz;
                let d2 = fx * fx + fz * fz;
                if d2 > r_cells * r_cells { continue; }
                let w = (-d2 * inv_r2 * 2.4).exp();
                let slot = &mut self.cells[(iz as usize) * GRID_N + (ix as usize)];
                slot[0] = (slot[0] + vel[0] * w).clamp(-8.0, 8.0);
                slot[1] = (slot[1] + vel[1] * w).clamp(-4.0, 4.0);
                slot[2] = (slot[2] + vel[2] * w).clamp(-8.0, 8.0);
                slot[3] = (slot[3] + energy * w).clamp(0.0, 4.0);
            }
        }
    }

    /// Diffuse gently and decay stored impulses with slow exponential recovery.
    fn step(&mut self, dt: f32, recovery_seconds: f32) {
        let decay = (-dt / recovery_seconds.max(0.25)).exp();
        let diff = (dt * 1.4).clamp(0.0, 0.18);
        for z in 0..GRID_N {
            let zm = z.saturating_sub(1);
            let zp = (z + 1).min(GRID_N - 1);
            for x in 0..GRID_N {
                let xm = x.saturating_sub(1);
                let xp = (x + 1).min(GRID_N - 1);
                let c = self.cells[z * GRID_N + x];
                let a = self.cells[z * GRID_N + xm];
                let b = self.cells[z * GRID_N + xp];
                let d = self.cells[zm * GRID_N + x];
                let e = self.cells[zp * GRID_N + x];
                let mut out = [0.0f32; 4];
                for k in 0..4 {
                    let avg = 0.25 * (a[k] + b[k] + d[k] + e[k]);
                    out[k] = (c[k] + (avg - c[k]) * diff) * decay;
                }
                self.scratch[z * GRID_N + x] = out;
            }
        }
        std::mem::swap(&mut self.cells, &mut self.scratch);
    }

    /// Bilinearly sample `(vx, vy, vz, energy)` plus an interior confidence
    /// weight in `[0, 1]` that fades smoothly to `0` across the outer 20% of
    /// the cascade so nested transitions are C1-continuous.
    fn sample(&self, pos: Vec3) -> ([f32; 4], f32) {
        let half = self.extent * 0.5;
        let center = self.center_world();
        let u = (pos[0] - (center[0] - half)) / self.extent;
        let v = (pos[2] - (center[1] - half)) / self.extent;
        if !(0.0..=1.0).contains(&u) || !(0.0..=1.0).contains(&v) {
            return ([0.0; 4], 0.0);
        }
        let edge = u.min(1.0 - u).min(v.min(1.0 - v));
        let t = (edge / 0.2).clamp(0.0, 1.0);
        let weight = t * t * (3.0 - 2.0 * t);

        let fx = (u * GRID_N as f32 - 0.5).clamp(0.0, (GRID_N - 1) as f32);
        let fz = (v * GRID_N as f32 - 0.5).clamp(0.0, (GRID_N - 1) as f32);
        let x0 = fx.floor() as usize;
        let z0 = fz.floor() as usize;
        let x1 = (x0 + 1).min(GRID_N - 1);
        let z1 = (z0 + 1).min(GRID_N - 1);
        let tx = fx - x0 as f32;
        let tz = fz - z0 as f32;

        let c00 = self.cells[z0 * GRID_N + x0];
        let c10 = self.cells[z0 * GRID_N + x1];
        let c01 = self.cells[z1 * GRID_N + x0];
        let c11 = self.cells[z1 * GRID_N + x1];
        let mut out = [0.0f32; 4];
        for k in 0..4 {
            let a = c00[k] + (c10[k] - c00[k]) * tx;
            let b = c01[k] + (c11[k] - c01[k]) * tx;
            out[k] = a + (b - a) * tz;
        }
        (out, weight)
    }
}

/// Three nested camera-relative ecology cascades (`near`, `mid`, `far`) over a
/// shared continuous ambient tidal current.
#[derive(Clone)]
pub(crate) struct EcologyField {
    near: FlowCascade,
    mid: FlowCascade,
    far: FlowCascade,
    pub(crate) current_strength: f32,
    pub(crate) recovery_seconds: f32,
    pub(crate) life_time: f32,
}

impl Default for EcologyField {
    fn default() -> Self {
        Self::new(0.45, 3.2)
    }
}

impl EcologyField {
    pub(crate) fn new(current_strength: f32, recovery_seconds: f32) -> Self {
        Self {
            near: FlowCascade::new(16.0),
            mid: FlowCascade::new(48.0),
            far: FlowCascade::new(144.0),
            current_strength,
            recovery_seconds: recovery_seconds.clamp(0.4, 20.0),
            life_time: 0.0,
        }
    }

    pub(crate) fn clear(&mut self) {
        self.near.cells.fill([0.0; 4]);
        self.mid.cells.fill([0.0; 4]);
        self.far.cells.fill([0.0; 4]);
    }

    /// Advance the ecology simulation with bounded `dt` (clamped to `MAX_SIM_DT`
    /// so slow frames never destabilize impulses or wakes) and shift cascades
    /// around camera world position `cam_xz`.
    pub(crate) fn step(&mut self, raw_dt: f32, cam_xz: [f32; 2]) {
        let dt = if raw_dt.is_finite() { raw_dt.clamp(0.0, MAX_SIM_DT) } else { 0.0 };
        self.near.recenter(cam_xz);
        self.mid.recenter(cam_xz);
        self.far.recenter(cam_xz);
        if dt > 0.0 {
            self.life_time += dt;
            self.near.step(dt, self.recovery_seconds);
            self.mid.step(dt, self.recovery_seconds * 1.35);
            self.far.step(dt, self.recovery_seconds * 1.8);
        }
    }

    /// Inject a creature wake or lava-lamp displacement impulse into all
    /// cascades that overlap `pos`.
    pub(crate) fn inject_impulse(&mut self, pos: Vec3, vel: Vec3, radius: f32, energy: f32) {
        self.near.inject(pos, vel, radius, energy);
        self.mid.inject(pos, vel, radius * 1.4, energy * 0.85);
        self.far.inject(pos, vel, radius * 2.0, energy * 0.6);
    }

    /// World-space ambient tidal current (C-infinity continuous everywhere;
    /// wraps cleanly when `loop_period > 0`).
    pub(crate) fn ambient_current(&self, pos: Vec3, loop_period: f32) -> Vec3 {
        let phase = if loop_period > 0.0 {
            (self.life_time / loop_period).rem_euclid(1.0) * std::f32::consts::TAU
        } else {
            self.life_time * 0.45
        };
        let s = self.current_strength;
        let wx = (pos[2] * 0.14 + phase).sin() * 0.65 + (pos[0] * 0.08 - phase * 2.0).cos() * 0.35;
        let wz = (pos[0] * 0.13 - phase).cos() * 0.65 + (pos[2] * 0.09 + phase * 2.0).sin() * 0.35;
        let wy = (pos[0] * 0.11 + pos[2] * 0.11 + phase).sin() * 0.2;
        [wx * s, wy * s, wz * s]
    }

    /// Shared velocity and stored-impulse sample `(velocity, disturbance_energy)`
    /// blended seamlessly across `near -> mid -> far` cascades + ambient tide.
    pub(crate) fn sample(&self, pos: Vec3, loop_period: f32) -> (Vec3, f32) {
        let (f_val, f_w) = self.far.sample(pos);
        let (m_val, m_w) = self.mid.sample(pos);
        let (n_val, n_w) = self.near.sample(pos);
        let mut blended = [0.0f32; 4];
        for k in 0..4 {
            let far_to_mid = f_val[k] * f_w * (1.0 - m_w) + m_val[k] * m_w;
            blended[k] = far_to_mid * (1.0 - n_w) + n_val[k] * n_w;
        }
        let base = self.ambient_current(pos, loop_period);
        (
            [base[0] + blended[0], base[1] + blended[1], base[2] + blended[2]],
            blended[3].clamp(0.0, 4.0),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cascade_boundaries_are_continuous_without_step_jumps() {
        let mut eco = EcologyField::new(0.4, 3.0);
        eco.step(0.016, [0.0, 0.0]);
        // Inject a broad disturbance spanning across the Near (r=8 m) and Mid (r=24 m) boundaries.
        eco.inject_impulse([7.5, 0.0, 0.0], [2.4, 0.2, -1.2], 4.0, 1.5);
        eco.inject_impulse([23.5, 0.0, 0.0], [1.6, 0.1, 0.8], 6.0, 1.0);
        for &(x_a, x_b) in &[(7.95, 8.05), (23.95, 24.05)] {
            let (va, ea) = eco.sample([x_a, 0.0, 0.0], 0.0);
            let (vb, eb) = eco.sample([x_b, 0.0, 0.0], 0.0);
            let dv = ((va[0] - vb[0]).powi(2) + (va[1] - vb[1]).powi(2) + (va[2] - vb[2]).powi(2)).sqrt();
            assert!(dv < 0.25, "velocity jumped across boundary ({x_a}->{x_b}): dv={dv}, va={va:?}, vb={vb:?}");
            assert!((ea - eb).abs() < 0.25, "energy jumped across boundary: {ea} vs {eb}");
        }
    }

    #[test]
    fn slow_frame_bounds_step_and_recovers_slowly() {
        let mut eco = EcologyField::new(0.0, 3.0);
        eco.inject_impulse([0.0, 0.0, 0.0], [3.0, 0.0, 0.0], 2.5, 2.0);
        let (v0, e0) = eco.sample([0.0, 0.0, 0.0], 0.0);
        assert!(v0[0] > 1.5 && e0 > 1.0);
        // Huge 5-second hitch frame must clamp dt to MAX_SIM_DT (0.05s) instead of snapping to zero.
        eco.step(5.0, [0.0, 0.0]);
        let (v1, e1) = eco.sample([0.0, 0.0, 0.0], 0.0);
        assert!(v1[0].is_finite() && v1[0] > v0[0] * 0.8, "hitch must not snap wake away: v0={v0:?} v1={v1:?}");
        assert!(e1 > e0 * 0.8 && e1 < e0, "recovery should decay smoothly: e0={e0} e1={e1}");
        // Over ~4 seconds of normal frames, wake recovers toward rest.
        for _ in 0..120 {
            eco.step(1.0 / 30.0, [0.0, 0.0]);
        }
        let (v2, _) = eco.sample([0.0, 0.0, 0.0], 0.0);
        assert!(v2[0] < v0[0] * 0.35, "wake should decay over seconds: v2={v2:?}");
    }

    #[test]
    fn stored_wake_persists_in_world_space_as_camera_moves() {
        let mut eco = EcologyField::new(0.0, 4.0);
        eco.step(0.016, [0.0, 0.0]);
        eco.inject_impulse([2.0, 0.0, -3.0], [0.0, 0.0, 2.5], 2.0, 1.5);
        // Move camera 3 m forward (multiple near-cell shifts).
        eco.step(0.016, [0.0, -3.0]);
        let (v, e) = eco.sample([2.0, 0.0, -3.0], 0.0);
        assert!(v[2] > 1.0 && e > 0.5, "wake should remain anchored at world (2,0,-3): v={v:?}, e={e}");
    }
}
