// Generated from src/lib/renderer/model3dNative.ts (the classic model3d
// shader's m_deform and its noise helpers), uniforms renamed to `dp`.
// model3dDeformParity.test.ts fails when the two drift: regenerate this copy.

struct DeformParams {
  a: vec4<f32>, // type, intensity, speed, scale
  b: vec4<f32>, // spread, to canonical, axis, time
  c: vec4<u32>, // vertices
};
@group(0) @binding(0) var<uniform> dp: DeformParams;
@group(0) @binding(1) var<storage, read> rest: array<u32>;
@group(0) @binding(2) var<storage, read_write> posed: array<u32>;

fn m_hash3(p: vec3<f32>) -> f32 { return fract(sin(dot(p, vec3<f32>(127.1, 311.7, 74.7))) * 43758.5453); }
fn m_noise3(p: vec3<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(m_hash3(i), m_hash3(i + vec3<f32>(1.0, 0.0, 0.0)), u.x);
  let b = mix(m_hash3(i + vec3<f32>(0.0, 1.0, 0.0)), m_hash3(i + vec3<f32>(1.0, 1.0, 0.0)), u.x);
  let c = mix(m_hash3(i + vec3<f32>(0.0, 0.0, 1.0)), m_hash3(i + vec3<f32>(1.0, 0.0, 1.0)), u.x);
  let d = mix(m_hash3(i + vec3<f32>(0.0, 1.0, 1.0)), m_hash3(i + vec3<f32>(1.0, 1.0, 1.0)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z) * 2.0 - 1.0;
}
// Time-driven variants for the sites that feed the clock into the hash
// (deform noise, lava flow, hologram/glitch bands). sin() of a huge argument
// keeps no fraction in f32 and differs per GPU, so after hours of uptime they
// freeze or pattern. Below |argument| 2^20 the old sin hash is kept
// bit-for-bit (the look is unchanged; t = 10 s peaks ~190k at max speed and
// scale); above it an integer PCG hash of the lattice point takes over.
// Static callers (dissolve, explode, fracture, ...) keep m_hash3/m_noise3.
fn m_pcg(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
fn m_hash3_t(p: vec3<f32>) -> f32 {
  let a = dot(p, vec3<f32>(127.1, 311.7, 74.7));
  let k = m_pcg(bitcast<u32>(i32(p.x)) ^ m_pcg(bitcast<u32>(i32(p.y)) ^ m_pcg(bitcast<u32>(i32(p.z)))));
  return select(f32(k >> 8u) * (1.0 / 16777216.0), fract(sin(a) * 43758.5453), abs(a) < 1048576.0);
}
fn m_noise3_t(p: vec3<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(m_hash3_t(i), m_hash3_t(i + vec3<f32>(1.0, 0.0, 0.0)), u.x);
  let b = mix(m_hash3_t(i + vec3<f32>(0.0, 1.0, 0.0)), m_hash3_t(i + vec3<f32>(1.0, 1.0, 0.0)), u.x);
  let c = mix(m_hash3_t(i + vec3<f32>(0.0, 0.0, 1.0)), m_hash3_t(i + vec3<f32>(1.0, 0.0, 1.0)), u.x);
  let d = mix(m_hash3_t(i + vec3<f32>(0.0, 1.0, 1.0)), m_hash3_t(i + vec3<f32>(1.0, 1.0, 1.0)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z) * 2.0 - 1.0;
}
// Only the noise deform calls this, always with the clock: time-driven hash.
fn m_fbm3(p0: vec3<f32>) -> f32 {
  var p = p0;
  var f = 0.5 * m_noise3_t(p); p = p * 2.01;
  f = f + 0.25 * m_noise3_t(p); p = p * 2.02;
  f = f + 0.125 * m_noise3_t(p); p = p * 2.03;
  f = f + 0.0625 * m_noise3_t(p);
  return f / 0.9375;
}
fn m_safe_norm(v: vec3<f32>) -> vec3<f32> {
  let l = length(v);
  return select(vec3<f32>(0.0), v / max(l, 1e-6), l > 1e-6);
}

// Deformations: the WebGL renderer's applyMorph, in its canonical space (the
// model's bounding diagonal = 2 units, centred), so each type reads the same
// controls and looks the same in both renderers. Indices follow
// MODEL3D_DEFORM_ORDER in model3dDeforms.ts.
fn m_deform(p: vec3<f32>, nrm: vec3<f32>) -> vec3<f32> {
  let dt = i32(dp.a.x + 0.5);
  let di = dp.a.y;          // intensity, with audio and beat
  let spd = dp.a.z;
  let tt = dp.b.w * spd;    // time * speed
  let dsc = dp.a.w;         // scale
  let dspr = dp.b.x;       // spread
  let to_c = max(dp.b.y, 1e-6);
  if (dt <= 0 || di < 0.001) { return p; }
  let cp = p * to_c;
  var off = vec3<f32>(0.0);
  if (dt == 1) { // noise
    let n1 = m_fbm3(cp * dsc + vec3<f32>(tt * 0.5));
    let n2 = m_fbm3(cp * dsc * 1.5 - vec3<f32>(tt * 0.3));
    off = nrm * (n1 * 0.7 + n2 * 0.3) * di * dspr;
  } else if (dt == 2) { // wave
    let w = (sin(cp.x * dsc * 2.0 + tt * 2.0) + sin(cp.z * dsc * 2.0 + tt * 1.7) + sin((cp.x + cp.z) * dsc + tt * 2.3)) / 3.0;
    off = nrm * w * di * 0.5 * dspr;
  } else if (dt == 3) { // twist
    let a = sin(cp.y * dsc + tt) * di * 0.5 * dspr;
    let ca = cos(a); let sa = sin(a);
    off = vec3<f32>(cp.x * ca - cp.z * sa, cp.y, cp.x * sa + cp.z * ca) - cp;
  } else if (dt == 4) { // bend
    let a = cp.y * di * dspr;
    let ca = cos(a); let sa = sin(a);
    off = vec3<f32>(cp.x, cp.y * ca - cp.z * sa, cp.y * sa + cp.z * ca) - cp;
  } else if (dt == 5) { // taper
    off = -vec3<f32>(cp.x, 0.0, cp.z) * abs(cp.y) * di * dspr;
  } else if (dt == 6) { // spherify (spread = radius)
    off = (m_safe_norm(cp) * dspr - cp) * di;
  } else if (dt == 7) { // inflate
    let b = pow(sin(tt * 2.0) * 0.5 + 0.5, 0.7);
    let v = 1.0 + m_noise3_t(cp * dsc * 2.0 + vec3<f32>(tt * 0.5)) * 0.2;
    off = nrm * b * di * v * dspr;
  } else if (dt == 8) { // explode
    let n = m_noise3(cp * 10.0) * 0.3 + 0.7;
    off = m_safe_norm(cp) * di * n * dspr;
  } else if (dt == 9) { // implode
    let n = m_noise3(cp * 10.0) * 0.3 + 0.7;
    off = -cp * clamp(di * dspr, 0.0, 1.5) * n * 0.5;
  } else if (dt == 10) { // shatter
    let q = max(dsc * 0.8, 1e-3);
    let chunk = floor(cp * q) / q;
    let n1 = m_noise3(chunk * 5.0);
    let n2 = m_noise3(chunk * 5.0 + vec3<f32>(100.0));
    let n3 = m_noise3(chunk * 5.0 + vec3<f32>(200.0));
    let sc = m_safe_norm(vec3<f32>(n1, n2, n3) + m_safe_norm(cp + vec3<f32>(0.001)) * 0.5);
    off = sc * di * dspr * (0.6 + abs(n1) * 0.4);
  } else if (dt == 11) { // melt
    let h = clamp((cp.y + 1.0) * 0.5, 0.0, 1.0);
    let m = h * h * di * dspr;
    let n = m_noise3_t(cp * dsc + vec3<f32>(tt * 0.6));
    off = vec3<f32>(n * m * 0.3, -m * 0.5, n * m * 0.3);
  } else if (dt == 12) { // voxelize
    let vs = max(0.04, 0.5 / max(dsc, 0.1));
    off = (floor(cp / vs + 0.5) * vs - cp) * di * dspr;
  } else if (dt == 13) { // jelly
    let w1 = sin(cp.y * 3.0 + tt * 4.0) * sin(cp.x * 2.0 + tt * 3.0);
    let w2 = sin(cp.z * 2.5 + tt * 3.5) * cos(cp.y * 2.0 + tt * 2.5);
    let j = sin((w1 + w2) * 0.5 * 3.14159 + length(cp) * 0.5);
    off = nrm * j * di * 0.4 * dspr;
  } else if (dt == 14) { // breathe
    off = cp * sin(tt * 2.0) * di * 0.2 * dspr;
  } else if (dt == 15) { // pulse
    var pl = sin(length(cp) * dsc * 3.0 - tt * 4.0) * 0.5 + 0.5;
    pl = pl * pl;
    off = m_safe_norm(cp) * pl * di * 0.5 * dspr;
  } else if (dt == 16) { // bulge
    var w = max(0.0, sin(cp.y * dsc * 2.0 - tt * 3.0));
    w = w * w;
    off = nrm * w * di * dspr;
  } else if (dt == 17) { // tentacle
    let k = cp.y * dsc * 4.0 - tt * 3.0;
    let a = di * 0.3 * (cp.y + 1.0) * dspr;
    off = vec3<f32>(sin(k + cp.x * 2.0) * a, 0.0, sin(k + cp.z * 2.0 + 1.0) * a);
  } else if (dt == 18) { // magnetic
    let pull = (sin(tt) * 0.5 + 0.5) * di * dspr;
    off = vec3<f32>(-cp.x * pull * 0.2, sign(cp.y) * pull * 0.5, -cp.z * pull * 0.2);
  } else if (dt == 19) { // swirl
    let r = length(cp.xz);
    let ang = atan2(cp.z, cp.x) + (cp.y * dsc + tt * spd * 0.5) * di;
    let pr = r * (1.0 + di * dspr * 0.3);
    off = vec3<f32>(cos(ang) * pr, cp.y, sin(ang) * pr) - cp;
  } else if (dt == 20) { // fracture
    let id = floor(cp * dsc * 0.5);
    let seed = m_noise3(id * 7.0);
    let dir = m_safe_norm(vec3<f32>(
      m_noise3(id * 3.1 + vec3<f32>(11.0)),
      m_noise3(id * 3.1 + vec3<f32>(22.0)),
      m_noise3(id * 3.1 + vec3<f32>(33.0))) + cp * 0.4);
    off = dir * (0.6 + abs(seed) * 0.6) * di * dspr;
  }
  // Axis restriction: keep only the chosen component of the displacement.
  let dax = i32(dp.b.z + 0.5);
  if (dax == 1) { off = vec3<f32>(off.x, 0.0, 0.0); }
  else if (dax == 2) { off = vec3<f32>(0.0, off.y, 0.0); }
  else if (dax == 3) { off = vec3<f32>(0.0, 0.0, off.z); }
  return (cp + off) / to_c;
}


// One vertex (8 words: position, uv, normal, colour): its rest position
// deformed, and its normal carried through the same deformation.

// The deformed normal: the rest tangent plane pushed through m_deform by
// finite differences (a step 1/200 of the canonical half-diagonal). Where
// the deformation is off, singular or breaks apart between the samples
// (shatter, fracture and voxelize chunks), the rest normal stays.
fn m_deform_normal(p: vec3<f32>, n: vec3<f32>, q: vec3<f32>) -> vec3<f32> {
  if (i32(dp.a.x + 0.5) <= 0 || dp.a.y < 0.001) { return n; }
  let nl = length(n);
  if (nl < 1e-6) { return n; }
  let nu = n / nl;
  let helper = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(nu.y) > 0.9);
  let t1 = normalize(cross(nu, helper));
  let t2 = cross(nu, t1); // cross(t1, t2) == nu, so the winding is kept
  let eps = 0.005 / max(dp.b.y, 1e-6);
  let d1 = m_deform(p + t1 * eps, n) - q;
  let d2 = m_deform(p + t2 * eps, n) - q;
  let tear = 64.0 * eps;
  let c = cross(d1, d2);
  let cl = length(c);
  if (!(cl > 1e-10 * eps * eps) || length(d1) > tear || length(d2) > tear) { return n; }
  return c / cl * nl;
}

@compute @workgroup_size(64)
fn deform_vertices(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) groups: vec3<u32>) {
  let v = gid.x + gid.y * groups.x * 64u;
  if (v >= dp.c.x) { return; }
  let o = v * 8u;
  let p = vec3<f32>(bitcast<f32>(rest[o]), bitcast<f32>(rest[o + 1u]), bitcast<f32>(rest[o + 2u]));
  let n = vec3<f32>(bitcast<f32>(rest[o + 4u]), bitcast<f32>(rest[o + 5u]), bitcast<f32>(rest[o + 6u]));
  let q = m_deform(p, n);
  let m = m_deform_normal(p, n, q);
  posed[o] = bitcast<u32>(q.x);
  posed[o + 1u] = bitcast<u32>(q.y);
  posed[o + 2u] = bitcast<u32>(q.z);
  posed[o + 3u] = rest[o + 3u];
  posed[o + 4u] = bitcast<u32>(m.x);
  posed[o + 5u] = bitcast<u32>(m.y);
  posed[o + 6u] = bitcast<u32>(m.z);
  posed[o + 7u] = rest[o + 7u];
}
