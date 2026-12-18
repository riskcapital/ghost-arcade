//! Dancer bodies for particle fields: human body models (MakeHuman's MPFB
//! base mesh and its game-engine rig, CC0; built by
//! scripts/dancer/build_bodies.py) that a tracked field's particles live on.
//!
//! Each particle is placed once, at the field's start, on the body's skin
//! (or a little under it) in its rest pose, with up to three of the 15 body
//! bones and their weights. Every frame the caller sends the bones' rest to
//! posed transforms (src/lib/dancer/bodies.ts), and the simulation blends
//! them (particle_field_sim.wgsl `skin_target`): linear-blend skinning.

use std::sync::OnceLock;

use serde_json::Value;

use super::particle_field::Rng;

/// Bones a body is skinned to (src/lib/dancer/bodies.ts `BODY_BONES`).
pub(crate) const BODY_BONES: usize = 15;
/// Nuclei before the bone transforms: the chest, then two free slots (cores).
pub(crate) const SKIN_FIRST_NUCLEUS: usize = 3;

pub(crate) struct Body {
    verts: Vec<[f32; 3]>,
    tris: Vec<[u32; 3]>,
    weights: Vec<Vec<(usize, f32)>>,
    /// Cumulative triangle areas (the last is the total).
    cdf: Vec<f32>,
}

const FILES: [(&str, &str); 3] = [
    ("athletic-male", include_str!("bodies/athletic-male.json")),
    ("athletic-female", include_str!("bodies/athletic-female.json")),
    ("slim-dancer", include_str!("bodies/slim-dancer.json")),
];

fn parse(text: &str) -> Option<Body> {
    let v: Value = serde_json::from_str(text).ok()?;
    let verts: Vec<[f32; 3]> = v.get("verts")?.as_array()?.chunks(3).map(|c| std::array::from_fn(|k| c.get(k).and_then(Value::as_f64).unwrap_or(0.0) as f32 / 1000.0)).collect();
    let tris: Vec<[u32; 3]> = v.get("tris")?.as_array()?.chunks(3).filter(|c| c.len() == 3).map(|c| std::array::from_fn(|k| c[k].as_u64().unwrap_or(0) as u32)).collect();
    let weights: Vec<Vec<(usize, f32)>> = v.get("weights")?.as_array()?.iter().map(|w| {
        let a = w.as_array().cloned().unwrap_or_default();
        a.chunks(2).filter(|p| p.len() == 2).map(|p| ((p[0].as_u64().unwrap_or(0) as usize).min(BODY_BONES - 1), p[1].as_f64().unwrap_or(0.0) as f32)).collect()
    }).collect();
    if verts.is_empty() || tris.iter().any(|t| t.iter().any(|&i| i as usize >= verts.len())) || weights.len() != verts.len() {
        return None;
    }
    let mut total = 0.0;
    let cdf = tris.iter().map(|t| {
        let [a, b, c] = t.map(|i| verts[i as usize]);
        let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        total += 0.5 * (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        total
    }).collect();
    Some(Body { verts, tris, weights, cdf })
}

/// A body by id (parsed once), or None for an unknown one.
pub(crate) fn body(id: &str) -> Option<&'static Body> {
    static BODIES: OnceLock<Vec<(&'static str, Option<Body>)>> = OnceLock::new();
    BODIES.get_or_init(|| FILES.iter().map(|(id, text)| (*id, parse(text))).collect())
        .iter().find(|(k, _)| *k == id).and_then(|(_, b)| b.as_ref())
}

/// One particle's place on the body: rest position (metres, y up, facing +z),
/// up to three bones packed `a + 16 b + 256 c`, and the weights of a and b.
pub(crate) struct SkinSample {
    pub(crate) pos: [f32; 3],
    pub(crate) bones: f32,
    pub(crate) weights: [f32; 2],
}

impl Body {
    /// A point on the skin, area-weighted, up to `depth` metres under it (most near the surface).
    pub(crate) fn sample(&self, rng: &mut Rng, depth: f32) -> SkinSample {
        let total = *self.cdf.last().unwrap_or(&1.0);
        let r = rng.next() * total;
        let t = self.cdf.partition_point(|&c| c < r).min(self.tris.len() - 1);
        let [ia, ib, ic] = self.tris[t].map(|i| i as usize);
        let (a, b, c) = (self.verts[ia], self.verts[ib], self.verts[ic]);
        let (r1, r2) = (rng.next().sqrt(), rng.next());
        let bary = [1.0 - r1, r1 * (1.0 - r2), r1 * r2];
        let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let mut n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-9);
        n = n.map(|x| x / len);
        let inset = depth * rng.next().powi(3);
        let pos = std::array::from_fn(|k| a[k] * bary[0] + b[k] * bary[1] + c[k] * bary[2] - n[k] * inset);
        let mut dense = [0.0f32; BODY_BONES];
        for (v, f) in [(ia, bary[0]), (ib, bary[1]), (ic, bary[2])] {
            for &(bone, weight) in &self.weights[v] {
                dense[bone] += weight * f;
            }
        }
        let mut order: Vec<usize> = (0..BODY_BONES).collect();
        order.sort_by(|&x, &y| dense[y].partial_cmp(&dense[x]).unwrap_or(std::cmp::Ordering::Equal));
        let top = [order[0], order[1], order[2]];
        let sum = (dense[top[0]] + dense[top[1]] + dense[top[2]]).max(1e-6);
        SkinSample {
            pos,
            bones: (top[0] + 16 * top[1] + 256 * top[2]) as f32,
            weights: [dense[top[0]] / sum, dense[top[1]] / sum],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_body_loads_with_weights_on_known_bones() {
        for (id, _) in FILES {
            let b = body(id).unwrap_or_else(|| panic!("{id} did not load"));
            assert!(b.verts.len() > 1000 && b.tris.len() > 2000, "{id}");
            let ys: Vec<f32> = b.verts.iter().map(|v| v[1]).collect();
            let height = ys.iter().cloned().fold(f32::MIN, f32::max) - ys.iter().cloned().fold(f32::MAX, f32::min);
            assert!((1.4..2.0).contains(&height), "{id}: {height}");
            let mut rng = Rng(7);
            for _ in 0..2000 {
                let s = b.sample(&mut rng, 0.02);
                let packed = s.bones as usize;
                assert!(packed % 16 < BODY_BONES && (packed / 16) % 16 < BODY_BONES && packed / 256 < BODY_BONES);
                assert!(s.weights[0] >= s.weights[1] && s.weights[0] + s.weights[1] <= 1.0001);
            }
        }
        assert!(body("nobody").is_none());
    }
}
