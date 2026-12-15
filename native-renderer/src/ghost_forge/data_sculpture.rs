//! Data sculpture: a swarm whose particles hold a form built from live
//! data and flow round it like pigment in water.
//!
//! Every particle has a home on the form: a place along a data series
//! (`u`, its time), across it (`v`) and which series it belongs to
//! (`lane`). Each frame the home is rebuilt from the series, so the form
//! breathes with the data; the particle is pulled toward it by a spring and
//! carried by a divergence-free 3D flow (two octaves of warped ABC flow),
//! so the sculpture never sits still. Events (trigger envelopes) push a
//! surge out through the form. Particles are emissive: their colour comes
//! from a four-stop palette indexed by the data value they stand on, mixed
//! with their speed, so dense parts glow and moving parts flare.
//!
//! Forms: 0 ring (a torus whose tube swells with the value, one ring per
//! series), 1 terrain (series side by side as ridges), 2 sphere (time runs
//! round the equator, value lifts the surface), 3 helix (series as strands
//! of a twisted rope), 4 cloud (a breathing ball the flow does most of).
//!
//! Drivers (0..1, any data field): `flow` boost, `size`/glow, form `scale`,
//! palette `shift`.

use super::gbuffer::Particle;
use super::{FRAME_PRELUDE, LIGHT_FNS};

/// Samples per series (the DataHub history width).
pub(crate) const SERIES_LEN: usize = 256;
pub(crate) const MAX_SERIES: usize = 8;
/// One drawn mark: position + radius, colour, velocity + style.
pub(crate) const MARK_BYTES: u64 = 48;

const SHADER: &str = r#"
struct Body { pos: vec4f, vel: vec4f, attr: vec4f };
struct Args { vertex_count: u32, instance_count: atomic<u32>, first_vertex: u32, first_instance: u32 };
struct Sculpt {
    form: vec4f,     // kind, scale (m), thickness (m), series count
    motion: vec4f,   // time, dt, flow, spring
    look: vec4f,     // size (m), brightness, speed tint, flow scale (1/m)
    drive: vec4f,    // flow boost, glow, scale, palette shift (0..1)
    events: vec4f,   // surge envelope, swirl, style, ribbon length (s)
    hold: vec4f,     // hold (1 = keep the form, 0 = free flow), life (s), orbit (rad/s), _
    center: vec4f,   // world centre xyz, turns (ring/helix)
    accent: vec4f,   // style (< 0 off), value threshold, size x, glow x
    scan: vec4f,     // intensity, sweeps/s, width (m), accent share (0..1)
    fil: vec4f,      // every n-th particle (0 off), max length (m), glow, _
    label: vec4f,    // on, height (m), decimals, _
    raw0: vec4f,     // newest raw value of each series
    raw1: vec4f,
    flock: vec4f,    // path speed, path radius (m), predator radius (m), predator strength
    marks: vec4f,    // vectors every n (0 off), vector length (s), boxes every n (0 off), box size (m)
    diag: vec4f,     // diagram colour rgb, crosshair on
    pal0: vec4f,
    pal1: vec4f,
    pal2: vec4f,
    pal3: vec4f,
};

@group(1) @binding(0) var<storage, read_write> bodies: array<Body>;
@group(1) @binding(1) var<storage, read_write> visible: array<Mark>;
struct Mark { pos_size: vec4f, color: vec4f, vel_style: vec4f };
@group(1) @binding(2) var<storage, read_write> args: Args;
@group(1) @binding(3) var<uniform> sc: Sculpt;
@group(1) @binding(4) var<storage, read> series: array<f32>;

const TAU: f32 = 6.2831853;
const LEN: f32 = 256.0;

@compute @workgroup_size(1)
fn reset() {
    args.vertex_count = 4u;
    atomicStore(&args.instance_count, 0u);
    args.first_vertex = 0u;
    args.first_instance = 0u;
}

// A series' value at u (0 oldest .. 1 newest), linear between samples.
fn value_at(lane: f32, u: f32) -> f32 {
    let n = max(sc.form.w, 1.0);
    let l = u32(clamp(lane, 0.0, n - 1.0));
    let x = clamp(u, 0.0, 1.0) * (LEN - 1.0);
    let i = u32(floor(x));
    let j = min(i + 1u, u32(LEN) - 1u);
    let a = series[l * 256u + i];
    let b = series[l * 256u + j];
    return mix(a, b, fract(x));
}

// Divergence-free flow: two octaves of ABC flow, the second warped by the
// first, drifting with time.
fn abc(p: vec3f, t: f32) -> vec3f {
    let a = 1.0;
    let b = 0.7;
    let c = 0.43;
    return vec3f(a * sin(p.z + t) + c * cos(p.y - t * 0.7), b * sin(p.x + t * 0.6) + a * cos(p.z), c * sin(p.y + t * 0.3) + b * cos(p.x));
}

fn flow_at(p: vec3f, t: f32) -> vec3f {
    let k = sc.look.w;
    let f1 = abc(p * k, t * 0.35);
    let f2 = abc(p * k * 2.3 + f1 * 0.6 + vec3f(1.7, 4.1, 2.9), t * 0.55);
    return f1 + 0.55 * f2;
}

// The particle's home on the form.
fn home(attr: vec4f, seed: f32) -> vec3f {
    let kind = i32(sc.form.x + 0.5);
    let scale = sc.form.y * (0.75 + 0.5 * sc.drive.z);
    let thick = sc.form.z;
    let n = max(sc.form.w, 1.0);
    let u = attr.x;
    let v = attr.y;
    let lane = attr.z;
    let s = value_at(lane, u);
    let turns = max(sc.center.w, 1.0);
    let jitter = (fract(seed * 91.7) - 0.5) * 0.15;
    if (kind == 6) {
        let x = (u-0.5)*6.8;
        let fold = 0.33*sin(x*1.7+sc.motion.x*0.47+lane*0.7);
        return vec3f(x,(v-0.5)*(2.1+thick*3.0)+fold,(seed-0.5)*1.8)*scale;
    }
    if (kind == 0) {
        // Ring: one torus per series, nested and tilted apart.
        let a = u * TAU;
        let r = scale * (1.0 - 0.16 * lane / n);
        let tube = thick * (0.15 + 1.6 * s) * (0.6 + 0.8 * fract(seed * 13.1));
        let b = v * TAU;
        let tilt = (lane / n - 0.5) * 0.9;
        var p = vec3f(cos(a) * (r + tube * cos(b)), tube * sin(b), sin(a) * (r + tube * cos(b)));
        p = vec3f(p.x, p.y * cos(tilt) - p.z * sin(tilt), p.y * sin(tilt) + p.z * cos(tilt));
        return p;
    }
    if (kind == 1) {
        // Terrain: series side by side, time running across.
        let x = (u - 0.5) * 2.0 * scale;
        let z = ((lane + v) / n - 0.5) * 1.4 * scale;
        let y = s * scale * 0.9 + (fract(seed * 7.3) - 0.5) * thick * 0.4;
        return vec3f(x, y - scale * 0.35, z);
    }
    if (kind == 2) {
        // Sphere: time round the equator, latitude across, value lifts.
        let lon = u * TAU;
        let lat = (v - 0.5) * 3.0;
        let r = scale * (0.7 + 0.45 * s) + jitter * thick;
        return vec3f(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon)) * r;
    }
    if (kind == 3) {
        // Helix: each series a strand wound round the axis.
        let a = u * TAU * turns + lane / n * TAU;
        let y = (u - 0.5) * 2.4 * scale;
        let r = scale * 0.45 * (0.55 + 0.9 * s);
        let tube = thick * (0.3 + s) ;
        let b = v * TAU;
        let c = vec3f(cos(a) * r, y, sin(a) * r);
        let nrm = vec3f(cos(a), 0.0, sin(a));
        return c + (nrm * cos(b) + vec3f(0.0, 1.0, 0.0) * sin(b)) * tube;
    }
    if (kind == 5) {
        // Flock: a flattened, folding cloud (the murmuration's body); its
        // centre is moved by the simulation along a wandering path.
        let dir = normalize(vec3f(cos(v * TAU) * sin(u * 3.14159), cos(u * 3.14159) * 0.35, sin(v * TAU) * sin(u * 3.14159)));
        let rr = scale * pow(fract(seed * 37.3), 0.5) * (0.5 + 0.7 * value_at(lane, 1.0));
        return dir * rr;
    }
    // Cloud: a ball whose radius breathes with the newest values.
    let dir = normalize(vec3f(cos(v * TAU) * sin(u * 3.14159), cos(u * 3.14159), sin(v * TAU) * sin(u * 3.14159)));
    let rr = scale * pow(fract(seed * 37.3), 0.33) * (0.6 + 0.6 * value_at(lane, 1.0));
    return dir * rr;
}

fn palette(x: f32) -> vec3f {
    let t = clamp(x, 0.0, 1.0) * 3.0;
    if (t < 1.0) { return mix(sc.pal0.rgb, sc.pal1.rgb, t); }
    if (t < 2.0) { return mix(sc.pal1.rgb, sc.pal2.rgb, t - 1.0); }
    return mix(sc.pal2.rgb, sc.pal3.rgb, t - 2.0);
}

// The flock's centre: a slow wandering loop through the space.
fn flock_center(t: f32) -> vec3f {
    let k = t * sc.flock.x;
    let r = sc.flock.y;
    return sc.center.xyz + vec3f(sin(k * 0.71) * r + sin(k * 1.37 + 1.3) * r * 0.35, sin(k * 0.53 + 0.4) * r * 0.35, cos(k * 0.61) * r * 0.6);
}

// The predator: chases where the flock was a moment ago, then overshoots.
fn predator(t: f32) -> vec3f {
    return flock_center(t - 1.1) + vec3f(sin(t * 1.9) * 0.4, cos(t * 1.3) * 0.25, sin(t * 1.1 + 2.0) * 0.4);
}

@compute @workgroup_size(256)
fn simulate(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= arrayLength(&bodies)) { return; }
    var b = bodies[i];
    let t = sc.motion.x;
    let dt = sc.motion.y;
    let seed = b.vel.w;
    let h = home(b.attr, seed);
    let ang = sc.hold.z * t;
    let flocking = i32(sc.form.x + 0.5) == 5;
    let fc = flock_center(t);
    var base = sc.center.xyz;
    var hh = vec3f(h.x * cos(ang) - h.z * sin(ang), h.y, h.x * sin(ang) + h.z * cos(ang));
    if (flocking) {
        base = fc;
        // A sheet stretched along the heading, twisting as it turns.
        let heading = flock_center(t + 0.3) - fc;
        let fwd = normalize(heading + vec3f(1e-4, 0.0, 0.0));
        let side = normalize(cross(vec3f(0.0, 1.0, 0.0), fwd) + vec3f(0.0, 0.0, 1e-4));
        let upv = cross(fwd, side);
        let tw = sin(t * 0.37) * 1.2 + sin(t * 0.13) * 0.8;
        let sd = side * cos(tw) + upv * sin(tw);
        let ud = cross(fwd, sd);
        let local = vec3f(h.x * 1.7, h.y * 0.45, h.z * 0.6);
        // The sheet bends: its far ends lag behind the turn.
        let bend = local.x * local.x * 0.18;
        hh = fwd * local.x + sd * local.z + ud * (local.y + bend * sin(t * 0.5 + local.x));
    }
    let goal = base + hh;
    var p = b.pos.xyz;
    var v = b.vel.xyz;
    let flow = sc.motion.z * (0.5 + 1.5 * sc.drive.x);
    // Pigment in water: the flow carries it, the spring keeps the form.
    let f = flow_at(p, t) * flow;
    let hold = clamp(sc.hold.x, 0.0, 1.0);
    var acc = (goal - p) * sc.motion.w * hold + f * mix(1.6, 1.0, hold) - v * mix(0.9, 1.6, hold);
    // Free flow: each particle lives a while, then is born again on the form.
    var age = b.attr.w + dt;
    let life = sc.hold.y * (0.6 + 0.8 * fract(seed * 53.7));
    if (hold < 0.999 && age > life) {
        age = 0.0;
        p = goal;
        v = vec3f(0.0);
    }
    b.attr.w = age;
    // A surge from the centre, with a twist.
    let rel = p - sc.center.xyz;
    let r = max(length(rel), 1e-3);
    acc += (rel / r) * sc.events.x * 9.0 + cross(vec3f(0.0, 1.0, 0.0), rel / r) * sc.events.y * 4.0;
    if (flocking && sc.flock.w > 0.0) {
        // The predator tears a hole: birds near it scatter, hard.
        let away = p - predator(t);
        let dd = length(away);
        let rr = max(sc.flock.z, 0.05);
        if (dd < rr * 2.5) {
            acc += normalize(away + vec3f(1e-4)) * sc.flock.w * 30.0 * exp(-dd * dd / (rr * rr));
        }
    }
    if (frame.figure.w > 0.0) {
        let nd = frame.view_proj * vec4f(p,1.0);
        let field = figure_field(nd.xy * (0.5/max(nd.w,0.01)));
        let outward = field.yz;
        let tangent = vec2f(-outward.y, outward.x);
        let strength = frame.figure.z * exp(-max(field.x,0.0)*18.0);
        let turn = outward * (8.0 + 55.0*max(-field.x,0.0)) + tangent * 4.8;
        acc += (transpose(frame.view)*vec4f(turn*strength,0.0,0.0)).xyz;
    }
    v += acc * dt;
    p += v * dt;
    if (dt <= 0.0) { p = goal; v = vec3f(0.0); }
    b.pos = vec4f(p, b.pos.w);
    b.vel = vec4f(v, seed);
    bodies[i] = b;

    // The predator's crosshair, from the first thread.
    if (i == 0u && i32(sc.form.x + 0.5) == 5 && sc.diag.w > 0.5 && sc.flock.w > 0.0) {
        let cslot = atomicAdd(&args.instance_count, 1u);
        if (cslot < arrayLength(&visible)) {
            visible[cslot] = Mark(vec4f(predator(t), max(sc.flock.z, 0.05) * 0.8), vec4f(sc.diag.rgb * sc.look.y * 80.0, -1.0), vec4f(0.0, 0.0, 0.0, 6.0));
        }
    }

    // Labels: each strand's newest raw value at its tip.
    let lanes = u32(max(sc.form.w, 1.0));
    if (sc.label.x > 0.5 && i < lanes) {
        let lh = home(vec4f(0.999, 0.25, f32(i), 0.0), 0.5);
        let at = sc.center.xyz + vec3f(lh.x * cos(ang) - lh.z * sin(ang), lh.y, lh.x * sin(ang) + lh.z * cos(ang));
        let out_dir = normalize(vec3f(at.x - sc.center.x, 0.0, at.z - sc.center.z) + vec3f(1e-4, 0.0, 0.0));
        var raw = sc.raw0[min(i, 3u)];
        if (i >= 4u) { raw = sc.raw1[min(i - 4u, 3u)]; }
        let lslot = atomicAdd(&args.instance_count, 1u);
        if (lslot < arrayLength(&visible)) {
            let lc = palette(0.95) * sc.look.y * 40.0;
            visible[lslot] = Mark(vec4f(at + out_dir * 0.25 + vec3f(0.0, 0.08, 0.0), sc.label.y), vec4f(lc, -1.0), vec4f(raw, sc.label.z, 0.0, 4.0));
        }
    }

    let clip = frame.view_proj * vec4f(p, 1.0);
    let margin = clip.w * 1.02 + b.pos.w;
    if (clip.w <= frame.cam_pos.w || abs(clip.x) > margin || abs(clip.y) > margin || clip.z > clip.w) { return; }
    let s = value_at(b.attr.z, b.attr.x);
    let speed = length(v);
    let k = fract(s * 0.85 + sc.drive.w + b.attr.z * 0.07);
    var color = palette(k);
    // Fast pigment flares toward the palette's last stop.
    color = mix(color, sc.pal3.rgb * 1.6, clamp(speed * sc.look.z, 0.0, 1.0));
    color *= sc.look.y * (0.55 + 0.9 * s) * (0.7 + 0.9 * sc.drive.y);
    var size = sc.look.x * b.pos.w * (0.7 + 0.8 * sc.drive.y);
    // Fade in after birth and out before death in free flow.
    let lifef = select(1.0, smoothstep(0.0, 0.15, age / max(life, 1e-3)) * smoothstep(1.0, 0.75, age / max(life, 1e-3)), hold < 0.999);
    var style = sc.events.z + clamp(sc.events.w / 4.0, 0.0, 0.99);
    // A second material where the data peaks.
    if (sc.accent.x >= 0.0 && s > sc.accent.y && fract(seed * 71.3) < sc.scan.w) {
        style = sc.accent.x + clamp(sc.events.w / 4.0, 0.0, 0.99);
        size *= sc.accent.z;
        color *= sc.accent.w;
    }
    // The scan: a plane sweeping up the form; what it crosses flares white.
    if (sc.scan.x > 0.0) {
        let span = sc.form.y * 1.4;
        let ys = sc.center.y + (fract(t * sc.scan.y) * 2.0 - 1.0) * span;
        let d = (p.y - ys) / max(sc.scan.z, 1e-3);
        let flare = exp(-d * d) * sc.scan.x;
        color += vec3f(1.0, 0.98, 0.95) * flare * sc.look.y * 6.0;
        size *= 1.0 + flare * 0.6;
    }
    let slot = atomicAdd(&args.instance_count, 1u);
    visible[slot] = Mark(vec4f(p, size), vec4f(color * lifef, -1.0), vec4f(v, style));

    // Diagram marks: the machine reading the flock.
    let diag = sc.diag.rgb * sc.look.y * 60.0;
    let vn = u32(sc.marks.x);
    if (vn > 0u && i % vn == 7u) {
        let vslot = atomicAdd(&args.instance_count, 1u);
        if (vslot < arrayLength(&visible)) {
            visible[vslot] = Mark(vec4f(p, sc.look.x * 0.35), vec4f(diag * 0.5 * lifef, -1.0), vec4f(v * sc.marks.y, 3.0));
        }
    }
    let bn = u32(sc.marks.z);
    if (bn > 0u && i % bn == 11u) {
        let bslot = atomicAdd(&args.instance_count, 2u);
        if (bslot + 1u < arrayLength(&visible)) {
            visible[bslot] = Mark(vec4f(p, sc.marks.w), vec4f(diag * lifef, -1.0), vec4f(0.0, 0.0, 0.0, 5.0));
            let right = vec3f(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
            let up = vec3f(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
            let id = f32((i / bn) % 1000u);
            visible[bslot + 1u] = Mark(vec4f(p + right * sc.marks.w * 1.9 + up * sc.marks.w * 0.75, sc.marks.w * 0.45), vec4f(diag * lifef, -1.0), vec4f(id, 0.0, 0.0, 4.0));
        }
    }

    // Filaments: every n-th particle threads to its neighbour on the strand.
    let n = u32(sc.fil.x);
    if (n > 0u && i % n == 0u && i + 1u < arrayLength(&bodies)) {
        let q = bodies[i + 1u].pos.xyz;
        let off = q - p;
        let len = length(off);
        if (len > 1e-4 && len < sc.fil.y) {
            let fade = 1.0 - len / sc.fil.y;
            let fslot = atomicAdd(&args.instance_count, 1u);
            if (fslot < arrayLength(&visible)) {
                visible[fslot] = Mark(vec4f(p, sc.look.x * 0.35), vec4f(palette(k) * sc.fil.z * sc.look.y * 40.0 * fade * lifef, -1.0), vec4f(off, 3.0));
            }
        }
    }

}
"#;

/// What a sculpture shows and how it moves (see the module docs).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SculptParams {
    pub(crate) form: u32,
    pub(crate) figure: super::unowned::Figure,
    pub(crate) scale: f32,
    pub(crate) thickness: f32,
    pub(crate) center: [f32; 3],
    pub(crate) turns: f32,
    pub(crate) flow: f32,
    pub(crate) flow_scale: f32,
    pub(crate) spring: f32,
    pub(crate) size: f32,
    pub(crate) brightness: f32,
    pub(crate) speed_tint: f32,
    /// flow boost, glow, scale, palette shift (0..1).
    pub(crate) drive: [f32; 4],
    /// surge, swirl.
    pub(crate) events: [f32; 2],
    /// 0 grain, 1 pearl, 2 ribbon.
    pub(crate) style: u32,
    /// Ribbon length: seconds of motion each ribbon spans.
    pub(crate) ribbon: f32,
    /// 1 holds the form, 0 flows freely (particles reborn on the form).
    pub(crate) hold: f32,
    /// Seconds a freely flowing particle lives.
    pub(crate) life: f32,
    /// The form turns about its axis (radians per second).
    pub(crate) orbit: f32,
    /// Second material where values pass `accent_threshold`: its style
    /// (`None` = off), size and glow multipliers.
    pub(crate) accent_style: Option<u32>,
    pub(crate) accent_threshold: f32,
    pub(crate) accent_size: f32,
    pub(crate) accent_glow: f32,
    /// Share of the peak particles that take the second material.
    pub(crate) accent_share: f32,
    /// Scan: intensity (0 off), sweeps per second, width (m).
    pub(crate) scan: [f32; 3],
    /// Filaments: every n-th particle (0 off), max length (m), glow.
    pub(crate) filament_every: u32,
    pub(crate) filament_len: f32,
    pub(crate) filament_glow: f32,
    /// Labels at the strands' tips: on, height (m), decimals.
    pub(crate) labels: bool,
    pub(crate) label_size: f32,
    pub(crate) decimals: u32,
    /// Flock: path speed, path radius (m), predator radius (m), predator strength (0 off).
    pub(crate) flock: [f32; 4],
    /// Diagram marks: vectors every n (0 off), vector length (s), boxes every n (0 off), box size (m).
    pub(crate) marks: [f32; 4],
    /// Diagram colour; crosshair on the predator.
    pub(crate) diagram: [f32; 3],
    pub(crate) crosshair: bool,
    pub(crate) palette: [[f32; 3]; 4],
}

impl Default for SculptParams {
    fn default() -> Self {
        Self {
            form: 0,
            figure: Default::default(),
            scale: 1.6,
            thickness: 0.22,
            center: [0.0, 1.6, 0.0],
            turns: 3.0,
            flow: 0.9,
            flow_scale: 1.6,
            spring: 2.2,
            size: 0.006,
            brightness: 0.05,
            speed_tint: 0.25,
            drive: [0.5; 4],
            events: [0.0; 2],
            style: 0,
            ribbon: 0.25,
            hold: 1.0,
            life: 6.0,
            orbit: 0.0,
            accent_style: None,
            accent_threshold: 0.75,
            accent_size: 3.0,
            accent_glow: 1.5,
            accent_share: 0.08,
            scan: [0.0, 0.08, 0.06],
            filament_every: 0,
            filament_len: 0.25,
            filament_glow: 0.6,
            labels: false,
            label_size: 0.09,
            decimals: 1,
            flock: [0.25, 1.2, 0.35, 0.0],
            marks: [0.0, 0.25, 0.0, 0.08],
            diagram: [1.0, 0.25, 0.2],
            crosshair: true,
            palette: [[0.08, 0.12, 0.9], [0.1, 0.75, 1.0], [1.0, 0.35, 0.65], [1.0, 0.92, 0.75]],
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct SculptUniforms {
    form: [f32; 4],
    motion: [f32; 4],
    look: [f32; 4],
    drive: [f32; 4],
    events: [f32; 4],
    hold: [f32; 4],
    center: [f32; 4],
    accent: [f32; 4],
    scan: [f32; 4],
    fil: [f32; 4],
    label: [f32; 4],
    raw: [f32; 8],
    flock: [f32; 4],
    marks: [f32; 4],
    diag: [f32; 4],
    pal: [[f32; 4]; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Body {
    pos: [f32; 4],
    vel: [f32; 4],
    attr: [f32; 4],
}

/// Pipelines shared by every sculpture a Forge renders.
pub(crate) struct SculptPass {
    reset: wgpu::ComputePipeline,
    simulate: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
}

impl SculptPass {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        let storage = |binding, read_only| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Sculpture Layout"),
            entries: &[storage(0, false), storage(1, false), storage(2, false), super::uniform_layout_entry(3, wgpu::ShaderStages::COMPUTE), storage(4, true)],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Sculpture"),
            bind_group_layouts: &[Some(lit_layout), Some(&layout)],
            immediate_size: 0,
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Sculpture"),
            source: wgpu::ShaderSource::Wgsl(format!("{FRAME_PRELUDE}{LIGHT_FNS}struct Particle {{ pos_size: vec4f, color: vec4f }};\n{SHADER}").into()),
        });
        let compute = |entry: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        Self { reset: compute("reset"), simulate: compute("simulate"), layout }
    }

    pub(crate) fn encode(&self, encoder: &mut wgpu::CommandEncoder, lit_group: &wgpu::BindGroup, state: &SculptState, count: u32) {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Sculpture Reset"), timestamp_writes: None });
        pass.set_pipeline(&self.reset);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &state.group, &[]);
        pass.dispatch_workgroups(1, 1, 1);
        drop(pass);
        let slot = crate::pass_timing::slot("forge-sculpture");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Sculpture"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
        pass.set_pipeline(&self.simulate);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &state.group, &[]);
        let groups = count.div_ceil(256);
        let (x, y) = if groups <= 65_535 { (groups, 1) } else { (65_535, groups.div_ceil(65_535)) };
        pass.dispatch_workgroups(x, y, 1);
    }
}

/// One sculpture's bodies, its series and uniforms (it draws through the
/// owning swarm's visible list and arguments).
pub(crate) struct SculptState {
    _bodies: wgpu::Buffer,
    series: wgpu::Buffer,
    uniforms: wgpu::Buffer,
    group: wgpu::BindGroup,
    pub(crate) params: SculptParams,
    /// Newest raw value per series (for labels).
    pub(crate) raw: [f32; 8],
    last_time: Option<f32>,
}

impl SculptState {
    pub(crate) fn new(device: &wgpu::Device, pass: &SculptPass, count: u32, series_count: u32, visible: &wgpu::Buffer, args: &wgpu::Buffer, seed: u64) -> Self {
        use wgpu::util::DeviceExt;
        let mut state = seed | 1;
        let mut next = move || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 40) as f32 / (1u64 << 24) as f32
        };
        let lanes = series_count.clamp(1, MAX_SERIES as u32) as f32;
        let total = count.max(1);
        // Laid out strand by strand along time, so a particle's neighbour
        // in the buffer sits beside it (filaments join them).
        let per_lane = (total as f32 / lanes).ceil().max(1.0);
        let bodies: Vec<Body> = (0..total)
            .map(|i| {
                let size = 0.5 + next();
                let lane = (i as f32 / per_lane).floor().min(lanes - 1.0);
                let u = ((i as f32 - lane * per_lane) + next()) / per_lane;
                Body { pos: [0.0, 0.0, 0.0, size], vel: [0.0, 0.0, 0.0, next()], attr: [u.clamp(0.0, 0.999), next(), lane, 0.0] }
            })
            .collect();
        let bodies_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge Sculpture Bodies"),
            contents: bytemuck::cast_slice(&bodies),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let series = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Sculpture Series"),
            size: (MAX_SERIES * SERIES_LEN * 4) as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Sculpture Uniforms"),
            size: std::mem::size_of::<SculptUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Sculpture"),
            layout: &pass.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: bodies_buffer.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: visible.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: args.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 4, resource: series.as_entire_binding() },
            ],
        });
        Self { _bodies: bodies_buffer, series, uniforms, group, params: SculptParams::default(), raw: [0.0; 8], last_time: None }
    }

    /// This frame's step: `series` holds up to `MAX_SERIES` rows of
    /// `SERIES_LEN` values (0..1, oldest first).
    pub(crate) fn update(&mut self, queue: &wgpu::Queue, time: f32, series: &[f32], series_count: u32) {
        let dt = self.last_time.map_or(0.0, |last| (time - last).clamp(0.0, 1.0 / 30.0));
        self.last_time = Some(time);
        let n = series.len().min(MAX_SERIES * SERIES_LEN);
        queue.write_buffer(&self.series, 0, bytemuck::cast_slice(&series[..n]));
        let p = &self.params;
        let pal = |c: [f32; 3]| [c[0], c[1], c[2], 1.0];
        let u = SculptUniforms {
            form: [p.form as f32, p.scale, p.thickness, series_count.clamp(1, MAX_SERIES as u32) as f32],
            motion: [time, dt, p.flow, p.spring],
            look: [p.size, p.brightness, p.speed_tint, p.flow_scale],
            drive: p.drive,
            events: [p.events[0], p.events[1], p.style as f32, p.ribbon],
            hold: [p.hold, p.life, p.orbit, 0.0],
            center: [p.center[0], p.center[1], p.center[2], p.turns],
            accent: [p.accent_style.map_or(-1.0, |s| s as f32), p.accent_threshold, p.accent_size, p.accent_glow],
            scan: [p.scan[0], p.scan[1], p.scan[2], p.accent_share],
            fil: [p.filament_every as f32, p.filament_len, p.filament_glow, 0.0],
            label: [if p.labels { 1.0 } else { 0.0 }, p.label_size, p.decimals as f32, 0.0],
            raw: self.raw,
            flock: p.flock,
            marks: p.marks,
            diag: [p.diagram[0], p.diagram[1], p.diagram[2], if p.crosshair { 1.0 } else { 0.0 }],
            pal: [pal(p.palette[0]), pal(p.palette[1]), pal(p.palette[2]), pal(p.palette[3])],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&u));
    }
}

/// `count` sculpture particles drawn through a swarm's visible list.
pub(crate) fn empty_particles(count: u32) -> Vec<Particle> {
    vec![Particle { pos_size: [0.0; 4], color: [0.0; 4] }; count.max(1) as usize]
}

#[test]
fn unowned_simulation_compiles() {
    super::unowned::validate(format!("{FRAME_PRELUDE}{LIGHT_FNS}struct Particle {{ pos_size: vec4f, color: vec4f }};\n{SHADER}"));
}
