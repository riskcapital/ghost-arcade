// Apparition Interactive Stage: the orbs (interactive_stage.rs).
//
// `step` is one physics substep, the same maths as the Studio's
// `cs_balls_step` (scene3dWorldShaders.ts): gravity, every pair pushed apart
// half each way from last substep's copy, then out of the world (exact
// prism SDFs for the mapped faces, the wall or ground plane, the floor
// ledge and the front pane) with bounce, friction and resting contact.
// `skin_shell` and `skin_band` write the orbs into two forge meshes, so they
// draw into the G-buffer and the shadow maps like any surface.

struct Params {
    down: vec4f,     // which way things fall (unit), gravity m/s²
    counts: vec4f,   // orbs, faces, substep seconds, time
    bounds: vec4f,   // front pane z (0 none), floor top y, floor depth z, wall mode
    plane: vec4f,    // the plane behind or under everything: normal (0 none), offset
    kill: vec4f,     // wall: below this y, beyond this |x|, nearer than this z; share of hero orbs
    middle: vec4f,   // room: the middle, lost beyond w
    spawn_c: vec4f,  // spawn centre, bounce
    spawn_e: vec4f,  // spawn half extent, friction
    look: vec4f,     // lift (y added when drawn), shell verts, band verts, base radius
    drive: vec4f,    // pulse lift, variety, band spin, lifetime s (0 forever)
    input: vec4f,    // touches, wet trail seconds, trail verts per stamp, stamps
    // Touches (Studio frame): position + tool (1 push, 2 attract, 3 repel, 4 vortex), velocity + strength.
    touch: array<vec4f, 16>,
    // The swarm (its own population on the same kernels): x 1 = no pair
    // collisions (grains pass through each other), y curl drift, z drag a second.
    flags: vec4f,
}
struct Ball { pos: vec4f, vel: vec4f, info: vec4f, extra: vec4f }
struct Block { box: vec4f, info: vec4f, o: vec4f, u: vec4f, v: vec4f, n: vec4f, pts: array<vec4f, 32> }
struct OutVertex { p: vec3f, uv: u32, n: vec3f, color: u32 }

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read_write> balls: array<Ball>;
@group(0) @binding(2) var<storage, read> prev: array<Ball>;
@group(0) @binding(3) var<storage, read> blocks: array<Block>;
@group(0) @binding(4) var<storage, read> shell_t: array<vec4f>;
@group(0) @binding(5) var<storage, read> band_t: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> shell_out: array<OutVertex>;
@group(0) @binding(7) var<storage, read_write> band_out: array<OutVertex>;
// Wet trails: two vec4 per stamp (contact point + birth time, surface normal + radius), a ring.
@group(0) @binding(8) var<storage, read_write> stamps: array<vec4f>;
@group(0) @binding(9) var<storage, read_write> stamp_head: array<atomic<u32>>;
@group(0) @binding(10) var<storage, read_write> trail_out: array<OutVertex>;

fn stamp(p: vec3f, n: vec3f, radius: f32) {
    let count = u32(P.input.w);
    if (count == 0u) { return; }
    let k = atomicAdd(&stamp_head[0], 1u) % count;
    stamps[k * 2u] = vec4f(p, P.counts.w);
    stamps[k * 2u + 1u] = vec4f(n, radius);
}

// A finger on the world: sweep, pull, push away or swirl the orbs near it.
fn touched(p: vec3f, v: vec3f, h: f32) -> vec3f {
    var out = v;
    for (var i = 0u; i < u32(P.input.x); i++) {
        let a = P.touch[i * 2u];
        let b = P.touch[i * 2u + 1u];
        let d = p - a.xyz;
        let reach = 0.9;
        let dist = length(d);
        if (dist > reach) { continue; }
        let w = (1.0 - smoothstep(0.0, reach, dist)) * max(b.w, 0.6);
        let dir = d / max(dist, 1e-3);
        let tool = u32(a.w + 0.5);
        if (tool == 2u) { out -= dir * 22.0 * h * w; }
        else if (tool == 3u) { out += dir * 26.0 * h * w; }
        else if (tool == 4u) { out += (cross(dir, vec3f(0.0, 0.0, 1.0)) * 20.0 - dir * 4.0) * h * w; }
        else { out += (b.xyz - out) * min(1.0, 10.0 * h) * w; }
    }
    return out;
}

fn hash(x: u32) -> u32 {
    var h = x * 747796405u + 2891336453u;
    h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
    return (h >> 22u) ^ h;
}
fn rnd(seed: u32) -> f32 { return f32(hash(seed) & 0xffffffu) / 16777216.0; }

fn corner_of(bi: u32, i: u32) -> vec2f {
    let v = blocks[bi].pts[i / 2u];
    return select(v.xy, v.zw, (i & 1u) == 1u);
}

// Signed distance to an outline in its face's plane (negative inside).
fn sd_outline(bi: u32, q: vec2f) -> f32 {
    let n = u32(blocks[bi].info.y);
    let v0 = corner_of(bi, 0u);
    var d = dot(q - v0, q - v0);
    var s = 1.0;
    var j = n - 1u;
    for (var i = 0u; i < n; i++) {
        let vi = corner_of(bi, i);
        let vj = corner_of(bi, j);
        let e = vj - vi;
        let w = q - vi;
        let b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
        d = min(d, dot(b, b));
        let c = vec3<bool>((q.y >= vi.y), (q.y < vj.y), (e.x * w.y > e.y * w.x));
        if (all(c) || !any(c)) { s = -s; }
        j = i;
    }
    return s * sqrt(d);
}

// A block: its face's outline, from the face back to its depth.
fn sd_block(bi: u32, p: vec3f) -> f32 {
    let blk = blocks[bi];
    let r = p - blk.o.xyz;
    let l = vec3f(dot(r, blk.u.xyz), dot(r, blk.v.xyz), dot(r, blk.n.xyz));
    let dz = max(l.z, -l.z - blk.info.x);
    let q = clamp(l.xy, blk.box.xy, blk.box.zw);
    let dxy = length(l.xy - q);
    if (dxy > 0.3) { return length(vec2f(dxy, max(dz, 0.0))); }
    let w = vec2f(sd_outline(bi, l.xy), dz);
    return min(max(w.x, w.y), 0.0) + length(max(w, vec2f(0.0)));
}

fn world_sdf(p: vec3f) -> f32 {
    var d = 1.0e9;
    if (dot(P.plane.xyz, P.plane.xyz) > 0.5) { d = dot(p, P.plane.xyz) - P.plane.w; }
    if (P.bounds.w > 0.5) {
        if (P.bounds.x > 0.0) { d = min(d, P.bounds.x - p.z); }
        if (p.z < P.bounds.z) { d = min(d, p.y - P.bounds.y); }
    }
    for (var i = 0u; i < u32(P.counts.y); i++) { d = min(d, sd_block(i, p)); }
    return d;
}

fn world_normal(p: vec3f) -> vec3f {
    let e = 0.002;
    let k = vec2f(1.0, -1.0);
    return normalize(
        k.xyy * world_sdf(p + k.xyy * e) + k.yyx * world_sdf(p + k.yyx * e) +
        k.yxy * world_sdf(p + k.yxy * e) + k.xxx * world_sdf(p + k.xxx * e));
}

fn lost(p: vec3f) -> bool {
    if (P.bounds.w < 0.5) { return length(p - P.middle.xyz) > P.middle.w; }
    return p.y < P.kill.x || abs(p.x) > P.kill.y || p.z > P.kill.z;
}

// Each orb's own lifetime: the scene's, give or take 30%.
fn life_of(b: Ball) -> f32 { return P.drive.w * (0.7 + 0.6 * b.info.x); }

fn spawn(i: u32, gen: u32) -> Ball {
    let s = hash(i * 9781u + gen * 6271u + 17u);
    var b: Ball;
    let j = vec3f(rnd(s), rnd(s + 1u), rnd(s + 2u)) * 2.0 - 1.0;
    let spread = (rnd(s + 3u) - 0.5) * P.drive.y * 0.7;
    let hero = select(1.0, 2.2, rnd(s + 8u) < P.kill.w);
    b.pos = vec4f(P.spawn_c.xyz + j * P.spawn_e.xyz, P.look.w * (1.0 + spread) * hero);
    let k = vec3f(rnd(s + 4u), rnd(s + 5u), rnd(s + 6u)) * 2.0 - 1.0;
    b.vel = vec4f(k * vec3f(0.6, 0.2, 0.25), 0.0);
    if (P.flags.w < -0.5) {
        // A spectral figure (spawn_e.x is its size): grains born on the skin of a
        // hooded head and a shroud that flares and ripples toward its hem,
        // wisps trailing below, flattened toward the wall. They drift up and off it.
        let sz = P.spawn_e.x * 2.0;
        let part = rnd(s + 9u);
        let a = rnd(s + 10u) * 6.2831853;
        let inward = 1.0 - 0.18 * rnd(s + 11u);
        var q: vec3f;
        if (part < 0.28) {
            let u = rnd(s + 12u) * 2.0 - 1.0;
            let ring = sqrt(max(0.0, 1.0 - u * u));
            q = vec3f(cos(a) * ring, u, sin(a) * ring) * 0.2 * sz * inward + vec3f(0.0, 0.58 * sz, 0.0);
        } else if (part < 0.86) {
            let v = rnd(s + 12u);
            let r = (0.13 + 0.3 * v * v + 0.05 * sin(v * 9.0)) * sz;
            let hem = sin(a * 5.0 + P.counts.w * 1.3) * 0.07 * sz * v;
            q = vec3f(cos(a) * r * inward, mix(0.38, -0.72, v) * sz + hem, sin(a) * r * inward);
        } else {
            let v = rnd(s + 12u);
            let lane = floor(rnd(s + 13u) * 5.0) - 2.0;
            q = vec3f(lane * 0.11 * sz + sin(v * 7.0 + P.counts.w + lane) * 0.06 * sz, (-0.72 - 0.45 * v) * sz, 0.0);
        }
        q.z *= 0.45;
        b.pos = vec4f(P.spawn_c.xyz + q, P.look.w * (1.0 + spread));
        b.vel = vec4f(vec3f(k.x * 0.04, 0.06 + 0.05 * k.y, k.z * 0.02), 0.0);
    }
    b.info = vec4f(rnd(s + 7u), f32(gen), 0.0, 0.0);
    b.extra = vec4f(0.0);
    return b;
}

@compute @workgroup_size(64)
fn step(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    let count = u32(P.counts.x);
    if (i >= count) { return; }
    var b = prev[i];
    let h = P.counts.z;
    // Waiting to be born (staggered at the start).
    if (b.vel.w < 0.0) {
        b.vel.w += h;
        if (b.vel.w >= 0.0) { b = spawn(i, u32(b.info.y) + 1u); }
        balls[i] = b;
        return;
    }
    if (b.pos.w <= 0.0) { balls[i] = spawn(i, u32(b.info.y) + 1u); return; }
    let r = b.pos.w;
    let e = clamp(P.spawn_c.w, 0.0, 0.98);
    var v = b.vel.xyz;
    v += P.down.xyz * P.down.w * h;
    // The music lifts against gravity on a hit (smooth AudioMotion pulse).
    v -= P.down.xyz * P.drive.x * h;
    v = touched(b.pos.xyz, v, h);
    // The others, as they were: each pair is pushed apart half each way.
    var shift = vec3f(0.0);
    var dv = vec3f(0.0);
    if (P.flags.y > 0.0) {
        // A slow curling current: the swarm drifts and eddies between hits.
        let q = b.pos.xyz * 0.9;
        let t = P.counts.w * 0.35;
        let curl = vec3f(sin(q.y * 1.7 + t) - cos(q.z * 1.3 - t * 0.6), sin(q.z * 1.5 + t * 0.8) - cos(q.x * 1.1 + t), sin(q.x * 1.3 - t * 0.7) - cos(q.y * 1.6 + t * 0.5));
        v += curl * P.flags.y * h;
    }
    v *= 1.0 - min(1.0, P.flags.z * h);
    for (var j = 0u; j < select(count, 0u, P.flags.x > 0.5); j++) {
        if (j == i) { continue; }
        let o = prev[j];
        if (o.pos.w <= 0.0 || o.vel.w < 0.0) { continue; }
        let d = b.pos.xyz - o.pos.xyz;
        let reach = r + o.pos.w;
        let d2 = dot(d, d);
        if (d2 >= reach * reach || d2 < 1e-12) { continue; }
        let dist = sqrt(d2);
        let n = d / dist;
        shift += n * (reach - dist) * 0.5;
        let vn = dot(v - o.vel.xyz, n);
        if (vn < 0.0) { dv -= n * vn * (1.0 + e) * 0.5; }
    }
    v += dv;
    var p = b.pos.xyz + shift + v * h;
    // The world: out of whatever it went into, bounce and friction.
    let s = world_sdf(p) - r;
    if (s < 0.0) {
        let n = world_normal(p);
        p += n * (-s);
        let vn = dot(v, n);
        if (vn < 0.0) {
            let vt = v - n * vn;
            let hit = -vn;
            // Resting contact does not bounce, or orbs never settle.
            let bounce = select(0.0, e, hit > 0.6);
            let slip = length(vt);
            let keep = max(0.0, 1.0 - clamp(P.spawn_e.w, 0.0, 1.0) * 0.5 * hit * (1.0 + bounce) / max(slip, 1e-4));
            v = vt * keep + n * hit * bounce;
            b.extra.x = max(b.extra.x, hit);
            // A wet mark where it landed hard, and now and then where it rolls.
            let seed = hash(i * 7919u + u32(P.counts.w * 600.0));
            // Not on the invisible front pane, nor on the wall and faces seen
            // square on (a dark disc behind every orb that grazes them).
            let on_pane = P.bounds.w > 0.5 && abs(n.z) > 0.7;
            // Only where wet would pool: on what faces up (block tops, ledges,
            // the floor). A disc on a side or across an edge reads as a black
            // hole or a shard, never as wet.
            let facing_up = dot(n, -normalize(P.down.xyz)) > 0.8;
            if (!on_pane && facing_up && (hit > 0.9 || (slip > 0.2 && rnd(seed) < 0.05))) {
                stamp(p - n * r, n, r * select(0.5, 0.7 + 0.3 * min(hit / 3.0, 1.0), hit > 0.9));
            }
        }
    }
    v *= 1.0 - 0.08 * h;
    let speed = length(v);
    if (speed > 18.0) { v *= 18.0 / speed; }
    b.extra.x *= 1.0 - min(1.0, h * 3.0);
    b.pos = vec4f(p, r);
    b.vel = vec4f(v, b.vel.w + h);
    if (lost(p) || (P.drive.w > 0.0 && b.vel.w > life_of(b))) { b = spawn(i, u32(b.info.y) + 1u); }
    balls[i] = b;
}

fn pack_unorm(c: vec4f) -> u32 {
    let q = vec4u(round(clamp(c, vec4f(0.0), vec4f(1.0)) * 255.0));
    return q.x | (q.y << 8u) | (q.z << 16u) | (q.w << 24u);
}

fn alive(b: Ball) -> bool { return b.pos.w > 0.0 && b.vel.w >= 0.0; }

// Grow in over the first fifth of a second, so a respawn never pops.
// and shrink out over the last half second of its life.
fn shown_radius(b: Ball) -> f32 {
    var k = smoothstep(0.0, 0.2, b.vel.w);
    if (P.drive.w > 0.0) { k *= 1.0 - smoothstep(life_of(b) - 0.5, life_of(b), b.vel.w); }
    return b.pos.w * k;
}

@compute @workgroup_size(64)
fn skin_shell(@builtin(global_invocation_id) gid: vec3u) {
    let per = u32(P.look.y);
    let total = u32(P.counts.x) * per;
    let k = gid.x;
    if (k >= total) { return; }
    let b = balls[k / per];
    let t = shell_t[k % per];
    var o: OutVertex;
    o.n = t.xyz;
    // The orb's index, for the glass pass (interactive_glass.wgsl).
    o.uv = k / per;
    o.color = pack_unorm(vec4f(b.info.x, b.extra.x, 0.0, 1.0));
    if (P.flags.x > 0.5) {
        // A swarm grain glows in its own colour (the forge tints a glow by
        // the vertex colour): grey, a little brighter per grain.
        let lum = mix(0.6, 1.0, b.info.x);
        o.color = pack_unorm(vec4f(lum, lum, lum, 1.0));
    }
    if (!alive(b)) { o.p = vec3f(0.0, -100.0, 0.0); shell_out[k] = o; return; }
    if (P.flags.x < 0.5 && P.flags.w >= 1.0) {
        // A snow flake: a soft flattened lens, tumbling slowly on its own axis,
        // shrinking away as the snow melts.
        let seed = b.info.x * 6.2831853;
        let spin = seed + P.counts.w * (0.25 + 0.5 * fract(b.info.x * 5.3)) * select(1.0, 0.15, length(b.vel.xyz) < 0.2);
        let tilt = 0.6 + fract(b.info.x * 9.7) * 1.2;
        let cy = cos(spin); let sy = sin(spin); let cx = cos(tilt); let sx = sin(tilt);
        let m = mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, cx, sx), vec3f(0.0, -sx, cx)) * mat3x3f(vec3f(cy, 0.0, -sy), vec3f(0.0, 1.0, 0.0), vec3f(sy, 0.0, cy));
        let flat = vec3f(1.0, 0.32, 1.0);
        o.n = normalize(m * (t.xyz / flat));
        o.p = b.pos.xyz + m * (t.xyz * flat) * shown_radius(b) * (1.0 - fract(P.flags.w)) + vec3f(0.0, P.look.x, 0.0);
        shell_out[k] = o;
        return;
    }
    o.p = b.pos.xyz + t.xyz * shown_radius(b) + vec3f(0.0, P.look.x, 0.0);
    shell_out[k] = o;
}

// A tilted ring about each orb (its own seed), turning slowly.
@compute @workgroup_size(64)
fn skin_band(@builtin(global_invocation_id) gid: vec3u) {
    let per = u32(P.look.z);
    let total = u32(P.counts.x) * per;
    let k = gid.x;
    if (k >= total || per == 0u) { return; }
    let b = balls[k / per];
    let tp = band_t[(k % per) * 2u];
    let tn = band_t[(k % per) * 2u + 1u];
    let seed = b.info.x * 6.2831853;
    let tilt = 0.35 + fract(b.info.x * 7.31) * 0.9;
    let spin = seed + P.counts.w * P.drive.z * (0.5 + fract(b.info.x * 3.7));
    // Rotate about y (spin), then x (tilt).
    let cy = cos(spin); let sy = sin(spin);
    let cx = cos(tilt); let sx = sin(tilt);
    let ry = mat3x3f(vec3f(cy, 0.0, -sy), vec3f(0.0, 1.0, 0.0), vec3f(sy, 0.0, cy));
    let rx = mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, cx, sx), vec3f(0.0, -sx, cx));
    let m = rx * ry;
    var o: OutVertex;
    o.n = m * tn.xyz;
    o.uv = 0u;
    // The forge tints a glow by its vertex colour (gbuffer.rs): grey, so the
    // band keeps its own hue, a little brighter per orb and flaring on impact.
    let lum = mix(0.72, 1.0, max(b.info.x, min(b.extra.x, 1.0)));
    o.color = pack_unorm(vec4f(lum, lum, lum, 1.0));
    if (!alive(b)) { o.p = vec3f(0.0, -100.0, 0.0); band_out[k] = o; return; }
    o.p = b.pos.xyz + (m * tp.xyz) * shown_radius(b) + vec3f(0.0, P.look.x, 0.0);
    band_out[k] = o;
}

// A wet mark: a disc on the surface, drying (shrinking) over its life.
@compute @workgroup_size(64)
fn skin_trail(@builtin(global_invocation_id) gid: vec3u) {
    let per = u32(P.input.z);
    let total = u32(P.input.w) * per;
    let k = gid.x;
    if (k >= total || per < 3u) { return; }
    let si = k / per;
    let j = k % per;
    let a = stamps[si * 2u];
    let b = stamps[si * 2u + 1u];
    var o: OutVertex;
    o.uv = 0u;
    o.color = 0u;
    o.n = b.xyz;
    let age = P.counts.w - a.w;
    let life = max(P.input.y, 0.1);
    if (b.w <= 0.0 || age < 0.0 || age > life || dot(b.xyz, b.xyz) < 0.5) {
        o.p = vec3f(0.0, -100.0, 0.0);
        trail_out[k] = o;
        return;
    }
    let radius = b.w * sqrt(1.0 - age / life);
    let n = normalize(b.xyz);
    var t = cross(n, vec3f(0.0, 0.0, 1.0));
    if (dot(t, t) < 1e-3) { t = cross(n, vec3f(1.0, 0.0, 0.0)); }
    t = normalize(t);
    let bt = cross(n, t);
    var q = a.xyz + n * 0.003;
    if (j > 0u) {
        let ang = f32(j - 1u) / f32(per - 1u) * 6.2831853;
        // A little uneven, like a splash.
        let wob = 1.0 + 0.18 * sin(ang * 3.0 + a.w * 17.0);
        q += (t * cos(ang) + bt * sin(ang)) * radius * wob;
    }
    o.p = q + vec3f(0.0, P.look.x, 0.0);
    trail_out[k] = o;
}

// Plexus: a thin quad between every pair of grains nearer than the link
// distance (P.drive.z, metres), fading with distance (its glow is tinted by
// the vertex colour); farther pairs fold away. Four vertices per pair.
@compute @workgroup_size(64)
fn skin_links(@builtin(global_invocation_id) gid: vec3u) {
    let n = u32(P.counts.x);
    let pairs = n * (n - 1u) / 2u;
    let k = gid.x;
    if (k >= pairs * 4u || n < 2u) { return; }
    let q = f32(k / 4u);
    let corner = k % 4u;
    let m = 2.0 * f32(n) - 1.0;
    let i = u32(floor((m - sqrt(max(m * m - 8.0 * q, 0.0))) * 0.5));
    let j = u32(q) - i * (2u * n - i - 1u) / 2u + i + 1u;
    var o: OutVertex;
    o.uv = 0u;
    o.n = vec3f(0.0, 0.0, 1.0);
    let reach = P.drive.z;
    if (j >= n) { o.p = vec3f(0.0, -100.0, 0.0); o.color = 0u; band_out[k] = o; return; }
    let a = balls[i];
    let b = balls[j];
    let d = b.pos.xyz - a.pos.xyz;
    let len = length(d);
    if (!alive(a) || !alive(b) || len > reach || len < 1e-4) { o.p = vec3f(0.0, -100.0, 0.0); o.color = 0u; band_out[k] = o; return; }
    var side = cross(d / len, vec3f(0.0, 0.0, 1.0));
    if (dot(side, side) < 1e-4) { side = vec3f(1.0, 0.0, 0.0); }
    side = normalize(side) * P.look.w * 0.3;
    let end = select(a.pos.xyz, b.pos.xyz, corner == 1u || corner == 2u);
    let off = select(-side, side, corner >= 2u);
    o.p = end + off + vec3f(0.0, P.look.x, 0.0);
    let fade = 1.0 - smoothstep(reach * 0.35, reach, len);
    o.color = pack_unorm(vec4f(fade, fade, fade, 1.0));
    band_out[k] = o;
}
