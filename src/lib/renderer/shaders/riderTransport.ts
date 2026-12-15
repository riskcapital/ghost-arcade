export function riderTransportWgsl(liquid: boolean): string {
  return /* wgsl */ `
struct Rider {
  pos:    vec3<f32>, radius: f32,
  vel:    vec3<f32>, tau:    f32,
  seed:   f32, tint: f32, life: f32, fade: f32,
};

struct RiderU {
  gridX: u32, gridY: u32, gridZ: u32, riderCount: u32,
  dt: f32, time: f32, flowScale: f32, tauScale: f32,
  buoyancy: f32, gravity: f32, vortexPull: f32, damping: f32,
  tauSpread: f32, gravityFactor: f32, radiusMin: f32, radiusVar: f32,
  bounds: vec3<f32>, containStrength: f32,
  spawnCenter: vec3<f32>, spawnRadius: f32,
  lifeSpan: f32, pressureGain: f32, bass: f32, treble: f32,
  radiusScale: f32, tauRefRadius: f32, surfaceStick: f32, isoLevel: f32,
  surfaceBias: f32, jets: f32, spread: f32, splatRadius: f32,
};

@group(0) @binding(0) var<uniform>             ru:      RiderU;
@group(0) @binding(1) var<storage, read_write> riders:  array<Rider>;
@group(0) @binding(2) var<storage, read>       velField: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read>       denField: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read>       prsField: array<f32>;

fn riderHash(n: f32) -> f32 {
  return fract(sin(n * 127.1 + 311.7) * 43758.5453);
}

fn gridIdx(p: vec3<i32>) -> u32 {
  return u32(p.x) + u32(p.y) * ru.gridX + u32(p.z) * ru.gridX * ru.gridY;
}

fn gridClamp(p: vec3<i32>) -> vec3<i32> {
  let mx = vec3<i32>(i32(ru.gridX) - 1, i32(ru.gridY) - 1, i32(ru.gridZ) - 1);
  return clamp(p, vec3<i32>(0), mx);
}

// Full trilinear fetch of the velocity field. The grid is a storage
// buffer (no hardware filtering), so the eight corners are mixed by
// hand — exactly what the fluid's own advection does, which keeps the
// riders on the same field the dye is on.
fn sampleVelocityTrilinear(uvw: vec3<f32>) -> vec3<f32> {
  let dim = vec3<f32>(f32(ru.gridX), f32(ru.gridY), f32(ru.gridZ));
  let p = clamp(uvw, vec3<f32>(0.0), vec3<f32>(1.0)) * dim - vec3<f32>(0.5);
  let p0 = vec3<i32>(floor(p));
  let f = p - vec3<f32>(p0);
  let v000 = velField[gridIdx(gridClamp(p0 + vec3<i32>(0, 0, 0)))].xyz;
  let v100 = velField[gridIdx(gridClamp(p0 + vec3<i32>(1, 0, 0)))].xyz;
  let v010 = velField[gridIdx(gridClamp(p0 + vec3<i32>(0, 1, 0)))].xyz;
  let v110 = velField[gridIdx(gridClamp(p0 + vec3<i32>(1, 1, 0)))].xyz;
  let v001 = velField[gridIdx(gridClamp(p0 + vec3<i32>(0, 0, 1)))].xyz;
  let v101 = velField[gridIdx(gridClamp(p0 + vec3<i32>(1, 0, 1)))].xyz;
  let v011 = velField[gridIdx(gridClamp(p0 + vec3<i32>(0, 1, 1)))].xyz;
  let v111 = velField[gridIdx(gridClamp(p0 + vec3<i32>(1, 1, 1)))].xyz;
  let x00 = mix(v000, v100, f.x);
  let x10 = mix(v010, v110, f.x);
  let x01 = mix(v001, v101, f.x);
  let x11 = mix(v011, v111, f.x);
  let y0 = mix(x00, x10, f.y);
  let y1 = mix(x01, x11, f.y);
  return mix(y0, y1, f.z);
}

// Differentiate the same eight samples used for density, in world units.
fn densityJet(uvw: vec3<f32>) -> vec4<f32> {
  let dim = vec3<f32>(f32(ru.gridX), f32(ru.gridY), f32(ru.gridZ));
  let p = clamp(uvw, vec3<f32>(0.0), vec3<f32>(1.0)) * dim - vec3<f32>(0.5);
  let p0 = vec3<i32>(floor(p));
  let f = p - vec3<f32>(p0);
  let d000 = denField[gridIdx(gridClamp(p0 + vec3<i32>(0, 0, 0)))].w;
  let d100 = denField[gridIdx(gridClamp(p0 + vec3<i32>(1, 0, 0)))].w;
  let d010 = denField[gridIdx(gridClamp(p0 + vec3<i32>(0, 1, 0)))].w;
  let d110 = denField[gridIdx(gridClamp(p0 + vec3<i32>(1, 1, 0)))].w;
  let d001 = denField[gridIdx(gridClamp(p0 + vec3<i32>(0, 0, 1)))].w;
  let d101 = denField[gridIdx(gridClamp(p0 + vec3<i32>(1, 0, 1)))].w;
  let d011 = denField[gridIdx(gridClamp(p0 + vec3<i32>(0, 1, 1)))].w;
  let d111 = denField[gridIdx(gridClamp(p0 + vec3<i32>(1, 1, 1)))].w;
  let x00 = mix(d000, d100, f.x);
  let x10 = mix(d010, d110, f.x);
  let x01 = mix(d001, d101, f.x);
  let x11 = mix(d011, d111, f.x);
  let dx = mix(mix(d100-d000, d110-d010, f.y), mix(d101-d001, d111-d011, f.y), f.z);
  let dy = mix(x10-x00, x11-x01, f.z);
  let lo = mix(x00, x10, f.y);
  let hi = mix(x01, x11, f.y);
  return vec4<f32>(vec3<f32>(dx, dy, hi-lo) * dim / (2.0 * ru.bounds), mix(lo, hi, f.z));
}

// Pressure at a cell offset from the rider. In an incompressible flow a
// vortex core is a PRESSURE MINIMUM, so -∇p points into the core: one
// signed knob gives both "riders pool in the vortices" (positive) and
// "riders are flung out onto the strain filaments" (negative).
fn pressureAtCell(uvw: vec3<f32>, offset: vec3<i32>) -> f32 {
  let dim = vec3<f32>(f32(ru.gridX), f32(ru.gridY), f32(ru.gridZ));
  let p = vec3<i32>(floor(clamp(uvw, vec3<f32>(0.0), vec3<f32>(1.0)) * dim));
  return prsField[gridIdx(gridClamp(p + offset))];
}

fn pressureGradient(uvw: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    pressureAtCell(uvw, vec3<i32>( 1,  0,  0)) - pressureAtCell(uvw, vec3<i32>(-1,  0,  0)),
    pressureAtCell(uvw, vec3<i32>( 0,  1,  0)) - pressureAtCell(uvw, vec3<i32>( 0, -1,  0)),
    pressureAtCell(uvw, vec3<i32>( 0,  0,  1)) - pressureAtCell(uvw, vec3<i32>( 0,  0, -1)),
  ) * 0.5;
}

const liquid = ${liquid};

// Try the jet shoulder, then fall back toward the nozzle in thin flow.
fn riderSpawn(seed: f32) -> vec3<f32> {
  let count = max(1.0, ru.jets);
  let angle = floor(riderHash(seed) * count) * 6.2831853 / count;
  let center = vec3<f32>(cos(angle)*ru.spread, ru.spawnCenter.y, sin(angle)*ru.spread)*0.5 + 0.5;
  let a = riderHash(seed*3.17+1.7)*6.2831853;
  let y = riderHash(seed*7.31+4.1)*2.0-1.0;
  let radial = sqrt(max(0.0, 1.0-y*y));
  let dir = vec3<f32>(cos(a)*radial, y, sin(a)*radial);
  let offset = dir * ru.splatRadius * (0.6 + riderHash(seed*11.93)*1.15);
  var uv = clamp(center + offset, vec3<f32>(0.01), vec3<f32>(0.99));
  for (var k=0; k<3; k++) {
    if (densityJet(uv).w >= select(0.05, ru.isoLevel, liquid)) { break; }
    uv = mix(uv, center, 0.42);
  }
  return uv;
}

// Analytic solution of dv/dt = (u - v)/tau + a over one step with u and
// a frozen. exp(-dt/tau) lies in (0,1) for ANY dt and ANY tau, so v1 is
// always a convex combination of v0 and vInf — unconditionally stable,
// no clamping and no substepping, at any weight the operator dials in.
//
// The explicit-Euler form this replaces (v += (u-v)*(dt/tau)) is only
// stable for dt < 2*tau, and a small tau — a light, responsive rider —
// is exactly the unstable case. It could only ever be tuned by making
// the whole population sluggish.
//
// The position update must use the integral of v over the step, not
// x + v1*dt: the latter is first order and gets the tau -> 0 tracer
// limit wrong, which is the limit the droplets live in.
struct RiderStep {
  vel: vec3<f32>,
  pos: vec3<f32>,
};

fn riderIntegrate(
  x0: vec3<f32>,
  v0: vec3<f32>,
  vInf: vec3<f32>,
  tau: f32,
  dt: f32,
) -> RiderStep {
  let z = dt / tau;
  let a = exp(-z);
  // 1-exp(-z) cancels catastrophically for tiny z; the series does not.
  var oneMinusA = 1.0 - a;
  if (z < 1e-3) { oneMinusA = z * (1.0 - z * 0.5 * (1.0 - z / 3.0)); }
  var out: RiderStep;
  out.vel = vInf + (v0 - vInf) * a;
  out.pos = x0 + vInf * dt + (v0 - vInf) * (tau * oneMinusA);
  return out;
}

@compute @workgroup_size(64)
fn cs_riders(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= ru.riderCount) { return; }
  var r = riders[i];
  let dt = ru.dt;
  let extent = ru.bounds * 2.0;
  if (r.tau <= 0.0 || (r.life <= 0.0 && r.fade < 0.035)) {
    let seed = r.seed + ru.time * 0.37 + f32(i) * 0.017;
    let birth = riderSpawn(seed);
    r.pos = birth * extent - ru.bounds;
    r.vel = sampleVelocityTrilinear(birth) * extent * ru.flowScale;
    r.life = ru.lifeSpan * (0.25 + riderHash(seed * 5.7) * 1.1);
    r.fade = 0.0;
    r.tint = riderHash(seed * 13.3 + 0.9);
    r.radius = ru.radiusMin + pow(riderHash(seed * 23.1 + 3.3), 1.7) * ru.radiusVar;
  }

  // ── Stokes relaxation time, derived from the rider's own radius. ─
  // τ = 2ρ_p r² / (9 ρ_f ν), i.e. τ ∝ r². Doubling a rider's radius
  // quadruples its lag, which is both the physics and the art
  // direction: the big spheres read as heavy while the droplets whip
  // around. Terminal velocity g_eff·τ ∝ r² falls out for free.
  let worldRadius = max(r.radius * ru.radiusScale, 1e-5);
  let radiusRatio = worldRadius / max(ru.tauRefRadius, 1e-5);
  // Spread the population across decades of τ. Preferential
  // concentration peaks at Stokes number ~1, so a population spanning
  // [0.1, 10]× the eddy turnover time has riders clustering on several
  // different structures at once instead of all picking the same one.
  let spreadT = riderHash(r.seed * 31.77 + 5.31) * 2.0 - 1.0;
  let spread = pow(10.0, ru.tauSpread * spreadT);
  // ±20% per-rider jitter — a uniform τ makes the whole population move
  // as one rigid mass.
  let jitter = 0.8 + 0.4 * riderHash(r.seed * 19.19 + 2.4);
  let tau = max(ru.tauScale * radiusRatio * radiusRatio * spread * jitter, 1e-4);

  // Consume the entire advection interval, including low-FPS / high speed frames.
  let steps = clamp(u32(ceil(dt * 30.0)), 1u, 4u);
  let h = dt / f32(steps);
  let lag = tau / (1.0 + tau / 0.24);
  let response = lag / (1.0 + lag * max(0.0, ru.damping));
  for (var j=0u; j<steps; j++) {
    let uv = r.pos / extent + 0.5;
    let v = sampleVelocityTrilinear(uv) * ru.flowScale;
    let flow = sampleVelocityTrilinear(uv + v * (0.5*h)) * extent * ru.flowScale;
    var force = vec3<f32>(0.0, ru.buoyancy*densityJet(uv).w - ru.gravity*ru.gravityFactor, 0.0);
    if (abs(ru.vortexPull) > 0.00001) {
      force -= pressureGradient(uv) * (ru.vortexPull * ru.pressureGain);
    }
    let outside = r.pos - clamp(r.pos, -ru.bounds, ru.bounds);
    let terminal = (flow - outside*ru.containStrength) * (response/lag) + force*response;
    let inertial = riderIntegrate(r.pos, r.vel, terminal, response, h);
    // Keep the eddy's translation. Limit only slip relative to its midpoint trajectory.
    let tracer = r.pos + flow*h;
    let slip = inertial.pos - tracer;
    let budget = h * (0.085 + 0.24*length(flow));
    r.pos = tracer + slip * min(1.0, budget/max(length(slip), 1e-7));
    r.vel = inertial.vel;
  }

  // Project along the NEW surface normal once, after the field has moved.
  // Smoke has no hard skin. Only recapture the thinning edge by default.
  var field = densityJet(r.pos / extent + 0.5);
  let slope = length(field.xyz);
  let depth = riderHash(r.seed * 41.13 + 7.77) * 1.3 - 0.3;
  let level = ru.isoLevel * (1.0 + ru.surfaceBias * depth * 1.7);
  // Keep the center slightly inside the rendered skin, even for proud riders.
  let submerged = max(level, ru.isoLevel + min(0.15*ru.isoLevel, slope*worldRadius*0.18));
  let edge = !liquid && ru.surfaceStick < 0.0001 && field.w < 0.12;
  if (slope > 0.0001 && (edge || ru.surfaceStick > 0.0001)) {
    let error = (select(select(level, submerged, liquid), 0.12, edge) - field.w) / slope;
    let gain = 1.0 - exp(-dt * select(10.0*ru.surfaceStick, 5.0, edge));
    let limit = min(1.5 / f32(ru.gridX), dt * select(0.8, 0.16, edge));
    r.pos += (field.xyz / slope) * clamp(error * gain, -limit, limit);
    field = densityJet(r.pos / extent + 0.5);
  }

  let floorD = select(0.035, ru.isoLevel*0.98, liquid);
  let support = smoothstep(floorD, select(0.115, ru.isoLevel*1.12, liquid), field.w);
  r.life -= dt;
  if (any(abs(r.pos) > ru.bounds) || r.pos.y > ru.bounds.y*0.93 || support <= 0.0) {
    r.life = 0.0;
  }
  let visibility = select(0.0, support, r.life > 0.0);
  r.fade = mix(r.fade, visibility, 1.0-exp(-dt*select(13.0, 36.0, visibility < r.fade)));
  // Do not carry a visible sphere beyond the last drawable density cell.
  r.fade = min(r.fade, sqrt(support));
  r.tau = tau;
  riders[i] = r;
}
`;
}
