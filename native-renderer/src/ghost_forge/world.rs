//! World streaming: integer-coordinate seeded terrain/instance tiles, floating
//! camera-relative origin, stable simulation IDs independent of origin shifts,
//! frustum-bounds culling, GPU instance pooling, and indirect draws with LOD
//! hysteresis.

use std::collections::HashMap;
use super::camera::{Camera, Mat4, Vec3};

pub(crate) const DEFAULT_TILE_SIZE: f32 = 18.0;
pub(crate) const MAX_ACTIVE_TILES: usize = 49;
pub(crate) const MAX_POOLED_INSTANCES: usize = 4096;

/// Integer tile coordinates in the infinite world grid.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Default)]
pub(crate) struct TileCoord {
    pub(crate) x: i32,
    pub(crate) z: i32,
}

/// Stable entity identity independent of camera-relative origin shifts.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) struct SimId(pub(crate) u64);

/// Deterministic SplitMix64 mixer.
#[inline]
pub(crate) fn mix64(mut z: u64) -> u64 {
    z = z.wrapping_add(0x9e37_79b9_7f4a_7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

/// Deterministic tile seed derived strictly from `(world_seed, coord.x, coord.z)`.
#[inline]
pub(crate) fn tile_seed(world_seed: u64, coord: TileCoord) -> u64 {
    let packed = ((coord.x as u32 as u64) << 32) | (coord.z as u32 as u64);
    mix64(world_seed ^ mix64(packed))
}

/// Stable simulation ID for `slot` inside integer tile `coord`.
#[inline]
pub(crate) fn sim_id(world_seed: u64, coord: TileCoord, slot: u32) -> SimId {
    SimId(mix64(tile_seed(world_seed, coord) ^ ((slot as u64).wrapping_mul(0x517c_c1b7_2722_0a95))))
}

/// Unit float in `[0, 1)` from a 64-bit hash state.
#[inline]
pub(crate) fn hash_unit(h: u64) -> f32 {
    ((h >> 40) as u32) as f32 / ((1u32 << 24) as f32)
}

/// Camera-relative floating origin snapped to integer tiles so long flights
/// retain full f32 precision near the camera while simulation IDs remain fixed.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct FloatingOrigin {
    pub(crate) tile: TileCoord,
    pub(crate) shifts: u64,
}

impl FloatingOrigin {
    /// Recenter origin when camera moves beyond 1 tile from the current anchor.
    /// Returns the `(dx, dz)` tile delta if shifted (so callers can offset
    /// camera-relative caches seamlessly).
    pub(crate) fn recenter(&mut self, world_cam_x: f64, world_cam_z: f64, tile_size: f32) -> Option<(i32, i32)> {
        let ts = f64::from(tile_size.max(1.0));
        let cam_tx = (world_cam_x / ts).floor() as i32;
        let cam_tz = (world_cam_z / ts).floor() as i32;
        let dx = cam_tx - self.tile.x;
        let dz = cam_tz - self.tile.z;
        if dx.abs() > 1 || dz.abs() > 1 {
            self.tile = TileCoord { x: cam_tx, z: cam_tz };
            self.shifts += 1;
            return Some((dx, dz));
        }
        None
    }

    /// Convert an integer tile origin + local offset `(lx, y, lz)` to
    /// camera-relative f32 world space.
    #[inline]
    pub(crate) fn relative_pos(&self, coord: TileCoord, local: Vec3, tile_size: f32) -> Vec3 {
        [
            (coord.x - self.tile.x) as f32 * tile_size + local[0],
            local[1],
            (coord.z - self.tile.z) as f32 * tile_size + local[2],
        ]
    }

    /// Convert a double-precision world `(x, y, z)` to camera-relative f32 space.
    #[inline]
    pub(crate) fn relative_world(&self, world: [f64; 3], tile_size: f32) -> Vec3 {
        let ts = f64::from(tile_size.max(1.0));
        [
            (world[0] - f64::from(self.tile.x) * ts) as f32,
            world[1] as f32,
            (world[2] - f64::from(self.tile.z) * ts) as f32,
        ]
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum LodLevel {
    Near = 0,
    Mid = 1,
    Far = 2,
}

/// Distance thresholds (metres) with hysteresis dead-bands to avoid LOD popping.
#[derive(Clone, Copy, Debug)]
pub(crate) struct LodHysteresis {
    pub(crate) near_to_mid: f32,
    pub(crate) mid_to_near: f32,
    pub(crate) mid_to_far: f32,
    pub(crate) far_to_mid: f32,
}

impl Default for LodHysteresis {
    fn default() -> Self {
        Self {
            near_to_mid: 20.0,
            mid_to_near: 16.0,
            mid_to_far: 42.0,
            far_to_mid: 36.0,
        }
    }
}

impl LodHysteresis {
    pub(crate) fn select(&self, prev: Option<LodLevel>, distance: f32) -> LodLevel {
        match prev {
            None => {
                let n = 0.5 * (self.near_to_mid + self.mid_to_near);
                let f = 0.5 * (self.mid_to_far + self.far_to_mid);
                if distance < n { LodLevel::Near } else if distance < f { LodLevel::Mid } else { LodLevel::Far }
            }
            Some(LodLevel::Near) => {
                if distance > self.mid_to_far { LodLevel::Far }
                else if distance > self.near_to_mid { LodLevel::Mid }
                else { LodLevel::Near }
            }
            Some(LodLevel::Mid) => {
                if distance < self.mid_to_near { LodLevel::Near }
                else if distance > self.mid_to_far { LodLevel::Far }
                else { LodLevel::Mid }
            }
            Some(LodLevel::Far) => {
                if distance < self.mid_to_near { LodLevel::Near }
                else if distance < self.far_to_mid { LodLevel::Mid }
                else { LodLevel::Far }
            }
        }
    }
}

/// GPU-ready pooled instance record (48 bytes): camera-relative position +
/// scale, orientation/phase/seed/species, and stable simulation ID split into
/// two u32 words.
#[repr(C)]
#[derive(Clone, Copy, Debug, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct PooledInstance {
    pub(crate) pos_scale: [f32; 4],
    pub(crate) params: [f32; 4],
    pub(crate) meta: [u32; 4], // sim_lo, sim_hi, lod, species
}

/// Indirect draw arguments matching WebGPU `DrawIndexedIndirectArgs` (20 bytes).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct DrawIndexedIndirect {
    pub(crate) index_count: u32,
    pub(crate) instance_count: u32,
    pub(crate) first_index: u32,
    pub(crate) base_vertex: i32,
    pub(crate) first_instance: u32,
}

#[derive(Clone, Debug)]
pub(crate) struct StreamedTile {
    pub(crate) coord: TileCoord,
    pub(crate) seed: u64,
    pub(crate) lod: LodLevel,
    pub(crate) visible: bool,
    pub(crate) bounds_min: Vec3,
    pub(crate) bounds_max: Vec3,
    pub(crate) instances: Vec<PooledInstance>,
}

#[derive(Clone, Debug, Default)]
pub(crate) struct StreamStats {
    pub(crate) active_tiles: usize,
    pub(crate) visible_tiles: usize,
    pub(crate) culled_tiles: usize,
    pub(crate) lod_counts: [usize; 3],
    pub(crate) visible_instances: usize,
    pub(crate) origin_shifts: u64,
}

/// Manages integer-seeded world tiles, frustum culling, LOD hysteresis, and a
/// bounded pooled instance list ready for indirect GPU rendering.
pub(crate) struct WorldStreamer {
    pub(crate) seed: u64,
    pub(crate) tile_size: f32,
    pub(crate) radius: i32,
    pub(crate) hysteresis: LodHysteresis,
    pub(crate) origin: FloatingOrigin,
    tiles: HashMap<TileCoord, StreamedTile>,
    pub(crate) stats: StreamStats,
}

impl WorldStreamer {
    pub(crate) fn new(seed: u64, tile_size: f32, radius: i32) -> Self {
        Self {
            seed,
            tile_size: tile_size.max(4.0),
            radius: radius.clamp(1, 3),
            hysteresis: LodHysteresis::default(),
            origin: FloatingOrigin::default(),
            tiles: HashMap::new(),
            stats: StreamStats::default(),
        }
    }

    /// Update active tiles around double-precision world camera position
    /// `world_cam`, culling by `camera` frustum (expressed in camera-relative
    /// coordinates after recentering). `populate` generates deterministic local
    /// instances for a newly streamed tile.
    pub(crate) fn update<F>(
        &mut self,
        world_cam: [f64; 3],
        camera: &Camera,
        aspect: f32,
        height_range: (f32, f32),
        mut populate: F,
    ) -> Vec<PooledInstance>
    where
        F: FnMut(TileCoord, u64, &mut Vec<PooledInstance>),
    {
        let _ = self.origin.recenter(world_cam[0], world_cam[2], self.tile_size);
        let ts = f64::from(self.tile_size);
        let center = TileCoord {
            x: (world_cam[0] / ts).floor() as i32,
            z: (world_cam[2] / ts).floor() as i32,
        };
        let r = self.radius;
        // Evict tiles outside the active streaming ring (with 1-tile keep margin
        // so reversing back across an edge reuses cached tiles when within cap).
        let keep = r + 1;
        self.tiles.retain(|c, _| (c.x - center.x).abs() <= keep && (c.z - center.z).abs() <= keep);
        while self.tiles.len() > MAX_ACTIVE_TILES {
            if let Some(&farthest) = self.tiles.keys().max_by_key(|c| (c.x - center.x).pow(2) + (c.z - center.z).pow(2)) {
                self.tiles.remove(&farthest);
            } else {
                break;
            }
        }

        let vp = camera.view_projection(aspect);
        let planes = frustum_planes(&vp);
        let rel_cam = self.origin.relative_world(world_cam, self.tile_size);
        let mut stats = StreamStats { origin_shifts: self.origin.shifts, ..Default::default() };
        let mut pooled = Vec::new();

        for dz in -r..=r {
            for dx in -r..=r {
                let coord = TileCoord { x: center.x + dx, z: center.z + dz };
                let seed = tile_seed(self.seed, coord);
                let tile = self.tiles.entry(coord).or_insert_with(|| {
                    let mut instances = Vec::new();
                    populate(coord, seed, &mut instances);
                    StreamedTile {
                        coord,
                        seed,
                        lod: LodLevel::Far,
                        visible: false,
                        bounds_min: [0.0; 3],
                        bounds_max: [0.0; 3],
                        instances,
                    }
                });
                let base = self.origin.relative_pos(coord, [0.0, 0.0, 0.0], self.tile_size);
                let lo = [base[0], height_range.0, base[2]];
                let hi = [base[0] + self.tile_size, height_range.1, base[2] + self.tile_size];
                tile.bounds_min = lo;
                tile.bounds_max = hi;
                let cx = base[0] + self.tile_size * 0.5;
                let cz = base[2] + self.tile_size * 0.5;
                let dist = ((cx - rel_cam[0]).powi(2) + (cz - rel_cam[2]).powi(2)).sqrt();
                tile.lod = self.hysteresis.select(Some(tile.lod), dist);
                tile.visible = aabb_in_frustum(lo, hi, &planes);
                stats.active_tiles += 1;
                stats.lod_counts[tile.lod as usize] += 1;
                if tile.visible {
                    stats.visible_tiles += 1;
                    let stride = match tile.lod {
                        LodLevel::Near => 1,
                        LodLevel::Mid => 2,
                        LodLevel::Far => 4,
                    };
                    for (idx, inst) in tile.instances.iter().enumerate() {
                        if idx % stride != 0 || pooled.len() >= MAX_POOLED_INSTANCES {
                            continue;
                        }
                        let mut world_inst = *inst;
                        world_inst.pos_scale[0] += base[0];
                        world_inst.pos_scale[2] += base[2];
                        world_inst.meta[2] = tile.lod as u32;
                        pooled.push(world_inst);
                    }
                } else {
                    stats.culled_tiles += 1;
                }
            }
        }
        stats.visible_instances = pooled.len();
        self.stats = stats;
        pooled
    }

    pub(crate) fn visible_tiles(&self) -> impl Iterator<Item = &StreamedTile> {
        self.tiles.values().filter(|t| t.visible)
    }
}

/// GPU pool holding streamed instances + indirect draw buffer (`DrawIndexedIndirect`).
pub(crate) struct GpuInstancePool {
    pub(crate) instances: wgpu::Buffer,
    pub(crate) indirect: wgpu::Buffer,
    pub(crate) capacity: usize,
    pub(crate) count: u32,
}

impl GpuInstancePool {
    pub(crate) fn new(device: &wgpu::Device, capacity: usize) -> Self {
        let cap = capacity.clamp(1, MAX_POOLED_INSTANCES);
        let instances = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("World Instance Pool"),
            size: (cap * std::mem::size_of::<PooledInstance>()) as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let indirect = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("World Indirect Draw"),
            size: std::mem::size_of::<DrawIndexedIndirect>() as u64,
            usage: wgpu::BufferUsages::INDIRECT | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self { instances, indirect, capacity: cap, count: 0 }
    }

    pub(crate) fn upload(&mut self, queue: &wgpu::Queue, items: &[PooledInstance], index_count: u32) {
        let n = items.len().min(self.capacity);
        self.count = n as u32;
        if n > 0 {
            queue.write_buffer(&self.instances, 0, bytemuck::cast_slice(&items[..n]));
        }
        let args = DrawIndexedIndirect {
            index_count,
            instance_count: self.count,
            first_index: 0,
            base_vertex: 0,
            first_instance: 0,
        };
        queue.write_buffer(&self.indirect, 0, bytemuck::bytes_of(&args));
    }
}

fn frustum_planes(vp: &Mat4) -> [[f32; 4]; 6] {
    let row = |r: usize| [vp[0][r], vp[1][r], vp[2][r], vp[3][r]];
    let (r0, r1, r2, r3) = (row(0), row(1), row(2), row(3));
    let add = |a: [f32; 4], b: [f32; 4]| [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]];
    let sub4 = |a: [f32; 4], b: [f32; 4]| [a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3]];
    [
        add(r3, r0),
        sub4(r3, r0),
        add(r3, r1),
        sub4(r3, r1),
        r2,
        sub4(r3, r2),
    ]
}

fn aabb_in_frustum(lo: Vec3, hi: Vec3, planes: &[[f32; 4]; 6]) -> bool {
    for p in planes {
        let px = if p[0] >= 0.0 { hi[0] } else { lo[0] };
        let py = if p[1] >= 0.0 { hi[1] } else { lo[1] };
        let pz = if p[2] >= 0.0 { hi[2] } else { lo[2] };
        if p[0] * px + p[1] * py + p[2] * pz + p[3] < 0.0 {
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dummy_populate(seed_world: u64) -> impl FnMut(TileCoord, u64, &mut Vec<PooledInstance>) {
        move |coord, seed, out| {
            for slot in 0..8u32 {
                let id = sim_id(seed_world, coord, slot);
                let h = mix64(seed ^ u64::from(slot));
                out.push(PooledInstance {
                    pos_scale: [hash_unit(h) * 16.0, 0.0, hash_unit(mix64(h)) * 16.0, 1.0],
                    params: [hash_unit(mix64(h ^ 7)), 0.0, 0.0, 0.0],
                    meta: [id.0 as u32, (id.0 >> 32) as u32, 0, slot % 3],
                });
            }
        }
    }

    #[test]
    fn tile_seeds_and_sim_ids_survive_floating_origin_shifts() {
        let mut origin = FloatingOrigin::default();
        let target_tile = TileCoord { x: 2500, z: -1800 };
        let id_before = sim_id(42, target_tile, 3);
        // Simulate flying 45 km across the world.
        let shifted = origin.recenter(2500.5 * 18.0, -1799.5 * 18.0, 18.0);
        assert!(shifted.is_some());
        assert_eq!(origin.shifts, 1);
        let rel = origin.relative_pos(target_tile, [4.0, 1.2, 5.0], 18.0);
        // Camera-relative coordinates remain small and precise near origin.
        assert!(rel[0].abs() < 40.0 && rel[2].abs() < 40.0, "rel={rel:?}");
        assert_eq!(sim_id(42, target_tile, 3), id_before, "SimId must be independent of floating origin");
    }

    #[test]
    fn lod_hysteresis_prevents_thrashing_across_tile_edges() {
        let h = LodHysteresis::default();
        let mut lod = h.select(None, 14.0);
        assert_eq!(lod, LodLevel::Near);
        // Hovering inside the 16..20 m hysteresis band stays Near without flipping.
        for d in [17.0, 18.5, 19.8, 17.5, 19.5] {
            lod = h.select(Some(lod), d);
            assert_eq!(lod, LodLevel::Near);
        }
        // Cross past 20 m -> switches to Mid, and stays Mid when reversing back to 17 m.
        lod = h.select(Some(lod), 20.5);
        assert_eq!(lod, LodLevel::Mid);
        for d in [19.5, 18.0, 16.2] {
            lod = h.select(Some(lod), d);
            assert_eq!(lod, LodLevel::Mid);
        }
        // Only drops back to Near below 16 m.
        assert_eq!(h.select(Some(lod), 15.5), LodLevel::Near);
    }

    #[test]
    fn long_run_and_reverse_across_tile_edges_keeps_pool_bounded_and_deterministic() {
        let mut streamer = WorldStreamer::new(1337, 18.0, 2);
        let mut cam = Camera { position: [0.0, 3.0, 0.0], target: [0.0, 2.0, -10.0], ..Camera::default() };
        let initial = streamer.update([0.0, 3.0, 0.0], &cam, 16.0 / 9.0, (-2.0, 6.0), dummy_populate(1337));
        let initial_ids: Vec<(u32, u32)> = initial.iter().map(|i| (i.meta[0], i.meta[1])).collect();
        assert!(streamer.stats.visible_tiles > 0);
        assert!(streamer.stats.culled_tiles > 0, "behind-camera tiles must be culled");

        // Fly forward 300 m, then reverse all the way back to origin.
        for step in 1..=60 {
            let z = -(step as f64) * 5.0;
            let rel = streamer.origin.relative_world([0.0, 3.0, z], 18.0);
            cam.position = rel;
            cam.target = [rel[0], rel[1] - 1.0, rel[2] - 10.0];
            let list = streamer.update([0.0, 3.0, z], &cam, 16.0 / 9.0, (-2.0, 6.0), dummy_populate(1337));
            assert!(list.len() <= MAX_POOLED_INSTANCES);
            assert!(streamer.tiles.len() <= MAX_ACTIVE_TILES);
        }
        assert!(streamer.origin.shifts >= 8);

        for step in (0..=59).rev() {
            let z = -(step as f64) * 5.0;
            let rel = streamer.origin.relative_world([0.0, 3.0, z], 18.0);
            cam.position = rel;
            cam.target = [rel[0], rel[1] - 1.0, rel[2] - 10.0];
            let _ = streamer.update([0.0, 3.0, z], &cam, 16.0 / 9.0, (-2.0, 6.0), dummy_populate(1337));
        }
        let rel0 = streamer.origin.relative_world([0.0, 3.0, 0.0], 18.0);
        cam.position = rel0;
        cam.target = [rel0[0], rel0[1] - 1.0, rel0[2] - 10.0];
        let returned = streamer.update([0.0, 3.0, 0.0], &cam, 16.0 / 9.0, (-2.0, 6.0), dummy_populate(1337));
        let returned_ids: Vec<(u32, u32)> = returned.iter().map(|i| (i.meta[0], i.meta[1])).collect();
        assert_eq!(returned_ids, initial_ids, "reversing back across tile edges must restore exact SimIds");
    }
}
