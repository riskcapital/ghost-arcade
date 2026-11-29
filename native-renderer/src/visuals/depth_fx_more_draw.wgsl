// ===================================== Ripple Pool, Particle Swarm, Bloom Garden, Fur, Overgrowth, Hex Field (draw)
@group(0) @binding(2) var<storage, read> parts: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> water_a: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> grow_a: array<u32>;

const GW: i32 = 320;
const GH: i32 = 240;

fn part_count() -> u32 { return u32(uf(96u)); }
fn aspect() -> f32 { return out_size().x / max(out_size().y, 1.0); }
fn uv_to_clip(uv: vec2<f32>) -> vec2<f32> { return vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0); }
fn gidx(c: vec2<i32>) -> u32 { let q = clamp(c, vec2<i32>(0), vec2<i32>(GW - 1, GH - 1)); return u32(q.y * GW + q.x); }

fn finish(col: vec3<f32>) -> vec4<f32> {
    let c = tone(col);
    let a = clamp(max(max(c.r, c.g), c.b) * 1.5 + bg_alpha(), 0.0, 1.0);
    return vec4<f32>(c + pal_core() * 0.03 * bg_alpha(), a);
}

struct QuadOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) local: vec2<f32>,
    @location(1) col: vec4<f32>,
    @location(2) @interpolate(flat) info: vec4<f32>,
};

fn corner(i: u32) -> vec2<f32> {
    var c = array<vec2<f32>, 6>(vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0));
    return c[i % 6u];
}

fn hidden() -> QuadOut {
    var o: QuadOut;
    o.pos = vec4<f32>(2.0, 2.0, 2.0, 1.0);
    o.local = vec2<f32>(0.0);
    o.col = vec4<f32>(0.0);
    o.info = vec4<f32>(0.0);
    return o;
}

// ---------------------------------------------------------------- Ripple Pool
// p3 reflection, p4 caustics, p5 body under the water.
fn water_h(uv: vec2<f32>) -> f32 {
    let pd = out_to_depth(uv) * 0.5;
    let i = vec2<i32>(floor(pd - 0.5));
    let f = fract(pd - 0.5);
    let a = water_a[gidx(i)].x; let b = water_a[gidx(i + vec2<i32>(1, 0))].x;
    let c = water_a[gidx(i + vec2<i32>(0, 1))].x; let d = water_a[gidx(i + vec2<i32>(1, 1))].x;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

@fragment fn fs_water(in: FullOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    let e = 1.5 / vec2<f32>(f32(GW), f32(GH));
    let hx = water_h(uv + vec2<f32>(e.x, 0.0)) - water_h(uv - vec2<f32>(e.x, 0.0));
    let hy = water_h(uv + vec2<f32>(0.0, e.y)) - water_h(uv - vec2<f32>(0.0, e.y));
    let n = normalize(vec3<f32>(-hx * 6.0, -hy * 6.0, 1.0));
    // Reflection of a soft sky band, bent by the ripples.
    let r = reflect(vec3<f32>(0.0, 0.35, -1.0), n);
    let sky = mix(pal_core() * 2.0, pal_mid(), smoothstep(-0.2, 0.6, r.y + uv.y * 0.3));
    let streak = pow(fbm2(vec2<f32>(r.x * 3.0 + uv.x * 2.0, r.y * 6.0 + time() * 0.05)), 3.0);
    let spec = pow(max(dot(n, normalize(vec3<f32>(0.3, -0.5, 1.0))), 0.0), 120.0);
    // Caustics: light gathers where the surface curves.
    let lap = water_h(uv + vec2<f32>(e.x, 0.0)) + water_h(uv - vec2<f32>(e.x, 0.0))
        + water_h(uv + vec2<f32>(0.0, e.y)) + water_h(uv - vec2<f32>(0.0, e.y)) - 4.0 * water_h(uv);
    let caustic = clamp(-lap * 40.0, 0.0, 1.0);
    // The body seen through the water, refracted.
    let ref_uv = uv + n.xy * 0.03;
    let pd = out_to_depth(ref_uv);
    let m = depth_soft(pd, 2.0).x;
    let rim = clamp((m - depth_soft(pd, 7.0).x) * 2.5, 0.0, 1.0);
    var col = (sky * 0.6 + pal_fringe() * streak * 0.5) * p(3u);
    col += pal_fringe() * spec * 2.0 * p(3u);
    col += mix(pal_mid(), pal_fringe(), 0.5) * caustic * p(4u);
    col = mix(col, pal_mid() * 0.35 + pal_extra() * caustic * 0.4, m * 0.5 * p(5u));
    col += pal_fringe() * rim * 0.5 * p(5u);
    return finish(col);
}

// ---------------------------------------------------------------- Particle Swarm
// p3 size, p4 streak, p5 share of the particles drawn, p7 trippiness.
// Particles holding a spot are lit by the body's shape (depth relief and rim);
// spilling ones glow brighter and shift colour as they fade.
fn swarm_hue(h: f32) -> vec3<f32> { return 0.5 + 0.5 * cos(6.2831853 * (h + vec3<f32>(0.0, 0.33, 0.67))); }

@vertex fn vs_swarm(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> QuadOut {
    if (f32(ii) >= f32(part_count()) * p(5u)) { return hidden(); }
    let a = parts[ii * 2u];
    let b = parts[ii * 2u + 1u];
    if (b.w == 0.0) { return hidden(); }
    var o: QuadOut;
    let k = corner(vi);
    let c = depth_to_out(a.xy) * out_size();
    let vel = vec2<f32>(a.z, a.w) * depth_px_scale();
    let speed = length(vel);
    let dir = select(vec2<f32>(1.0, 0.0), vel / max(speed, 1e-3), speed > 1.0);
    let trip = p(7u);
    let holding = b.x > 0.5 && b.x < 1.5;
    let spill = select(0.0, clamp(b.x - 2.0, 0.0, 1.0), b.x >= 2.0);
    let pulse = 1.0 + 0.35 * trip * sin(time() * 2.3 + b.w * 50.0) + audio_level() * 0.4;
    let w = 1.3 * p(3u) * depth_px_scale() * 0.6 * pulse * select(1.0, 1.0 + spill * 0.8, b.x >= 2.0);
    // Particles flying back to the body stay short and dim; only spills streak.
    let len = w + min(speed * 0.025 * p(4u), w * select(1.5, 8.0, b.x >= 2.0));
    let pix = c + dir * k.x * len + vec2<f32>(-dir.y, dir.x) * k.y * w;
    o.pos = vec4<f32>(uv_to_clip(pix / out_size()), 0.0, 1.0);
    o.local = k;

    let hue_base = b.w * 0.25 * trip + a.y * 0.0015 * (1.0 + trip) - time() * 0.08 * trip;
    var col: vec3<f32>;
    if (holding) {
        // Light the body by its shape so it reads as a figure.
        let q = vec2<i32>(b.yz);
        let z = depth_texel(q).x;
        let zx = depth_texel(q + vec2<i32>(3, 0)).x - depth_texel(q - vec2<i32>(3, 0)).x;
        let zy = depth_texel(q + vec2<i32>(0, 3)).x - depth_texel(q - vec2<i32>(0, 3)).x;
        let n = normalize(vec3<f32>(-clamp(zx, -0.2, 0.2) * 12.0, -clamp(zy, -0.2, 0.2) * 12.0, 1.0));
        let lit = 0.35 + 0.65 * max(dot(n, normalize(vec3<f32>(-0.4, -0.5, 0.8))), 0.0);
        let rim = clamp((depth_soft(b.yz, 1.5).x - depth_soft(b.yz, 7.0).x) * 3.0, 0.0, 1.0);
        let bands = 0.5 + 0.5 * sin(z * 14.0 - time() * 2.0 * trip + a.y * 0.02 * trip);
        let base = mix(pal_mid(), pal_mid() * swarm_hue(hue_base + z * 0.6) * 1.6, clamp(trip, 0.0, 1.0));
        col = base * lit * (0.28 + 0.12 * bands * trip) + mix(pal_fringe(), pal_extra(), bands * trip) * rim * 0.75;
        col *= 1.0 - smoothstep(4.0, 30.0, length(b.yz - a.xy)) * 0.85;
    } else if (b.x >= 2.0) {
        let h = hue_base + (1.0 - spill) * 0.7 * trip;
        let tint = mix(mix(pal_extra(), pal_fringe(), spill), swarm_hue(h) * 1.5, clamp(trip * 0.8, 0.0, 1.0));
        col = tint * (0.25 + 0.9 * spill * spill);
    } else {
        col = pal_mid() * 0.12;
    }
    o.col = vec4<f32>(col, 1.0);
    o.info = vec4<f32>(0.0);
    return o;
}

@fragment fn fs_streak(in: QuadOut) -> @location(0) vec4<f32> {
    let r = in.local.x * in.local.x * 0.6 + in.local.y * in.local.y;
    if (r > 1.0) { discard; }
    return vec4<f32>(in.col.rgb * exp(-r * 3.0) * brightness(), 0.0);
}

// ---------------------------------------------------------------- Bloom Garden
// p1 flower size, p4 petal variety, p5 glow.
@vertex fn vs_flower(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> QuadOut {
    if (ii >= part_count()) { return hidden(); }
    let a = parts[ii * 2u];
    let b = parts[ii * 2u + 1u];
    if (b.x <= 0.0) { return hidden(); }
    var o: QuadOut;
    let age = 1.0 - clamp(b.x, 0.0, 1.0);
    let open = smoothstep(0.0, 0.3, age);
    let fade = 1.0 - smoothstep(0.75, 1.0, age);
    let breathe = 1.0 + 0.12 * p(6u) * sin(time() * 1.3 + b.z * 30.0) + audio_level() * 0.25;
    let size = (10.0 + hash(u32(b.z * 9973.0)) * 18.0) * p(1u) * depth_px_scale() * (0.35 + 0.65 * open) * breathe;
    let k = corner(vi);
    let pix = depth_to_out(a.xy) * out_size() + k * size;
    o.pos = vec4<f32>(uv_to_clip(pix / out_size()), 0.0, 1.0);
    o.local = k;
    o.col = vec4<f32>(open, fade, b.z, age);
    o.info = vec4<f32>(open, fade, b.z, age);
    return o;
}

// p4 variety (how many kinds of flower), p5 glow, p6 warp, p7 trippiness.
fn iridescent(h: f32) -> vec3<f32> {
    return 0.5 + 0.5 * cos(6.2831853 * (h + vec3<f32>(0.0, 0.33, 0.67)));
}

@fragment fn fs_flower(in: QuadOut) -> @location(0) vec4<f32> {
    let seed = in.info.z;
    let open = in.info.x;
    let fade = in.info.y;
    let age = in.info.w;
    let sh = u32(seed * 7919.0);
    // The quad has headroom so warped petals are not clipped.
    var r = length(in.local) * 1.25;
    if (r > 1.25) { discard; }
    let warp = p(6u);
    let trip = p(7u);
    let tm = time();
    let kinds = 1.0 + floor(p(4u) * 4.99);
    let kind = floor(hash(sh + 11u) * kinds);
    let petals = 3.0 + floor(hash(sh + 3u) * (3.0 + p(4u) * 7.0));
    var th = atan2(in.local.y, in.local.x) + seed * 6.28 + age * (hash(sh + 5u) - 0.5) * 6.0;
    // Petals twist with the radius, bend in waves and breathe.
    th += warp * r * 2.2 * sin(tm * 0.6 + seed * 6.0);
    th += warp * 0.35 * sin(r * 9.0 - tm * 2.3 + seed * 10.0);
    r *= 1.0 + 0.16 * warp * sin(th * 3.0 + tm * 1.7 + seed * 20.0);
    var shape = 0.35 + 0.65 * pow(abs(cos(th * petals * 0.5)), 0.7);
    if (kind == 1.0) {
        let inner = 0.62 * (0.35 + 0.65 * pow(abs(cos((th + 3.14159 / petals) * petals)), 0.8));
        shape = max(shape, inner);
    } else if (kind == 2.0) {
        let ts = th + log(r + 0.06) * (2.0 + warp * 1.5);
        shape = 0.3 + 0.7 * pow(abs(cos(ts * petals * 0.5)), 1.4);
    } else if (kind == 3.0) {
        shape = 0.22 + 0.78 * pow(abs(cos(th * petals * 0.5)), 6.0);
    } else if (kind == 4.0) {
        shape = 0.55 + 0.25 * abs(cos(th * petals * 0.5)) + 0.18 * sin(th * petals * 3.0 + tm * 3.0);
    }
    let edge = shape * open;
    if (r > edge) { discard; }
    let t = r / max(edge, 1e-3);
    // Colour: the palette, drifting into iridescence as trippiness rises,
    // with rings that run outward through each flower.
    let hue = fract(seed * 3.7 + t * 0.6 * trip + tm * 0.08 * trip);
    let base = mix(mix(pal_mid(), pal_extra(), fract(seed * 3.7)), pal_fringe(), t * t);
    var petal = mix(base, iridescent(hue) * 1.2, clamp(trip * 0.75, 0.0, 0.9));
    let rings = 0.5 + 0.5 * sin(t * (10.0 + hash(sh + 7u) * 14.0) - tm * 3.0 * (0.4 + trip));
    petal *= 0.75 + 0.35 * rings * trip;
    let vein = 0.85 + 0.15 * cos(th * petals * 3.0);
    // The centre: a dark pupil in a bright ring.
    let centre = smoothstep(0.24, 0.14, r);
    let pupil = smoothstep(0.09, 0.05, r);
    var col = mix(petal * vein, pal_fringe() * 1.4 + iridescent(hue + 0.5) * trip * 0.6, centre);
    col = mix(col, pal_core() * 0.5, pupil * trip);
    col *= 0.6 + 0.4 * (1.0 - t) + p(5u) * 0.3;
    let alpha = fade * smoothstep(1.0, 0.85, t);
    return vec4<f32>(tone(col * 1.3) * alpha, alpha);
}

// ---------------------------------------------------------------- Fur
// p0 length, p1 ruffle on motion, p2 breeze, p3 strands across, p4 thickness,
// p5 sheen. A dark undercoat first, then tapered strands, 4 segments each
// (one instance per segment), gathered into clumps and lit like hair
// (Kajiya-Kay: diffuse and highlights from the strand's direction).
const FUR_SEGS: u32 = 4u;

struct FurOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) across: f32,
    @location(1) tip: f32,
    @location(2) @interpolate(flat) tangent: vec2<f32>,
    @location(3) @interpolate(flat) tint: vec4<f32>,
};

fn fur_hidden() -> FurOut {
    var o: FurOut;
    o.pos = vec4<f32>(2.0, 2.0, 2.0, 1.0);
    o.across = 0.0; o.tip = 0.0; o.tangent = vec2<f32>(0.0); o.tint = vec4<f32>(0.0);
    return o;
}

// Where a strand grows and which way, for a base point on the body.
fn fur_dir(base: vec2<f32>, h: vec2<f32>) -> vec3<f32> {
    let r = 5.0;
    let ml = depth_soft(base + vec2<f32>(-r, 0.0), 2.0).x;
    let mr = depth_soft(base + vec2<f32>(r, 0.0), 2.0).x;
    let mu = depth_soft(base + vec2<f32>(0.0, -r), 2.0).x;
    let md = depth_soft(base + vec2<f32>(0.0, r), 2.0).x;
    let grad = vec2<f32>(mr - ml, md - mu);
    let edge = clamp(length(grad) * 2.0, 0.0, 1.0);
    let out = select(vec2<f32>(0.0, 1.0), -grad / max(length(grad), 1e-3), length(grad) > 0.02);
    // Inside the body fur lies down and away from the middle, like a coat.
    let side = clamp((base.x - tracked_px(0u).x) / 80.0, -1.0, 1.0);
    let lay = normalize(vec2<f32>(side * 0.45 + (h.x - 0.5) * 0.5, 1.0));
    return vec3<f32>(normalize(mix(lay, out, edge * 0.75)), edge);
}

fn fur_point(base: vec2<f32>, dir: vec2<f32>, len: f32, t: f32, pull: vec2<f32>, wave: f32, sway: vec2<f32>) -> vec2<f32> {
    let n = vec2<f32>(-dir.y, dir.x);
    return base + dir * len * t
        + vec2<f32>(0.0, 1.0) * len * 0.35 * t * t        // gravity
        + pull * t * t                                     // clumping
        + n * sin(t * 5.0 + wave) * len * 0.05             // a little wave
        + sway * len * t * t;                              // breeze and ruffle
}

@vertex fn vs_fur(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> FurOut {
    let gx = u32(p(3u));
    let gy = gx * 3u / 4u;
    let strand = ii / FUR_SEGS;
    let seg = ii % FUR_SEGS;
    let cell = vec2<u32>(strand % gx, strand / gx);
    if (cell.y >= gy) { return fur_hidden(); }
    let cs = vec2<f32>(f32(DW) / f32(gx), f32(DH) / f32(gy));
    let h = vec2<f32>(hash(strand * 3u + 1u), hash(strand * 3u + 2u));
    let base = (vec2<f32>(cell) + h) * cs;
    let t = depth_texel(vec2<i32>(base));
    if (t.y < 0.5 || depth_soft(base, 1.5).x < 0.6) { return fur_hidden(); }
    // Clumps: strands in a patch share a direction and their tips meet.
    let ccell = vec2<i32>(floor(base / 9.0));
    let ch = vec2<f32>(hash2(ccell), hash2(ccell + vec2<i32>(17, 59)));
    let clump_base = (vec2<f32>(ccell) + 0.5) * 9.0;
    let d = fur_dir(base, h);
    let cd = fur_dir(clump_base, ch);
    let dir = normalize(mix(d.xy, cd.xy, 0.65));
    let len = (7.0 + h.y * 5.0 + ch.x * 4.0) * p(0u);
    let clump_tip = clump_base + cd.xy * len;
    let pull = (clump_tip - (base + dir * len)) * 0.55;
    let motion = depth_soft(base, 6.0).y;
    let sway = vec2<f32>(sin(time() * 1.6 + base.y * 0.03 + ch.x * 6.0), 0.15) * 0.18 * p(2u)
        + vec2<f32>(-dir.y, dir.x) * sin(time() * 11.0 + h.x * 30.0) * motion * 0.5 * p(1u);
    let wave = h.x * 12.0;
    let t0 = f32(seg) / f32(FUR_SEGS);
    let t1 = f32(seg + 1u) / f32(FUR_SEGS);
    let a = depth_to_out(fur_point(base, dir, len, t0, pull, wave, sway)) * out_size();
    let b = depth_to_out(fur_point(base, dir, len, t1, pull, wave, sway)) * out_size();
    let dd = b - a;
    let tan2 = dd / max(length(dd), 1e-3);
    let n = vec2<f32>(-tan2.y, tan2.x);
    let k = corner(vi);
    let tend = select(t0, t1, k.x > 0.0);
    let w = p(4u) * depth_px_scale() * 0.5 * pow(1.0 - tend, 0.8) + 0.25;
    let pix = select(a, b, k.x > 0.0) + n * k.y * w;
    var o: FurOut;
    o.pos = vec4<f32>(uv_to_clip(pix / out_size()), 0.0, 1.0);
    o.across = k.y;
    o.tip = tend;
    o.tangent = tan2;
    let near = clamp(1.5 - t.x * 0.3, 0.45, 1.0);
    o.tint = vec4<f32>(0.8 + h.x * 0.4, 0.85 + ch.y * 0.3, near, motion);
    return o;
}

@fragment fn fs_fur(in: FurOut) -> @location(0) vec4<f32> {
    // Strand direction in 3D: in the picture plane, leaning out of it a little.
    let tdir = normalize(vec3<f32>(in.tangent.x, -in.tangent.y, 0.45));
    let l = normalize(vec3<f32>(-0.45, 0.65, 0.6));
    let v = vec3<f32>(0.0, 0.0, 1.0);
    let hv = normalize(l + v);
    let tl = dot(tdir, l);
    let th1 = dot(tdir, hv);
    let th2 = dot(tdir, normalize(hv + vec3<f32>(0.0, -0.25, 0.0)));
    let diff = sqrt(max(1.0 - tl * tl, 0.0));
    let spec1 = pow(sqrt(max(1.0 - th1 * th1, 0.0)), 90.0);
    let spec2 = pow(sqrt(max(1.0 - th2 * th2, 0.0)), 24.0);
    let tint = in.tint.x * in.tint.y;
    var base = mix(pal_mid(), pal_fringe(), clamp(in.tip * 0.55 * tint, 0.0, 1.0)) * tint;
    // Roots sit in the shadow of the coat; tips catch the light.
    let ao = mix(0.18, 1.0, smoothstep(0.0, 0.85, in.tip));
    var col = base * (0.3 + 0.7 * diff) * ao;
    col += vec3<f32>(1.0) * spec1 * 0.45 * p(5u) * smoothstep(0.2, 0.8, in.tip);
    col += base * spec2 * 0.5 * p(5u);
    col *= in.tint.z * (1.0 + in.tint.w * 0.6);
    let alpha = (1.0 - in.across * in.across) * (1.0 - pow(in.tip, 5.0)) * 0.95;
    return vec4<f32>(tone(col * 1.5) * alpha, alpha);
}

// The undercoat: the body as dense, dark fur, so no gaps show between strands.
@fragment fn fs_fur_base(in: FullOut) -> @location(0) vec4<f32> {
    let pd = out_to_depth(in.uv);
    let m = depth_soft(pd, 2.0).x;
    let t = depth_texel(vec2<i32>(pd));
    let streak = fbm2(vec2<f32>(pd.x * 0.35, pd.y * 0.06 - time() * 0.02));
    let near = clamp(1.5 - t.x * 0.3, 0.45, 1.0);
    let col = mix(pal_core() * 2.5, pal_mid() * 0.45, streak) * near * m;
    let a = clamp(m + bg_alpha(), 0.0, 1.0);
    return vec4<f32>(tone(col * 1.3) + pal_core() * 0.02 * bg_alpha() * (1.0 - m), a);
}

// ---------------------------------------------------------------- Overgrowth
// p2 leaves, p3 blossoms, p5 body outline, p6 stem thickness.
@group(0) @binding(7) var<storage, read> vine_pts: array<vec4<f32>>;
const VP: u32 = 48u;

struct VineOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) local: vec2<f32>,
    @location(1) @interpolate(flat) info: vec4<f32>,
};

fn vine_hidden() -> VineOut {
    var o: VineOut;
    o.pos = vec4<f32>(2.0, 2.0, 2.0, 1.0);
    o.local = vec2<f32>(0.0);
    o.info = vec4<f32>(0.0);
    return o;
}

fn vine_count(v: u32) -> u32 { return u32(parts[v * 2u].w); }
// q1 warp, q2 trippiness. Warp sways the whole vine in travelling waves.
fn vine_pt(v: u32, i: u32) -> vec4<f32> {
    let p0 = vine_pts[v * VP + i];
    let seed = parts[v * 2u + 1u].y;
    let k = q(1u) * 3.0 * (0.15 + f32(i) / f32(VP));
    let off = vec2<f32>(sin(time() * 1.3 + p0.y * 0.05 + seed * 10.0 + f32(i) * 0.3),
        cos(time() * 1.1 + p0.x * 0.05 + seed * 7.0 + f32(i) * 0.25)) * k;
    return vec4<f32>(p0.xy + off, p0.zw);
}
fn grow_in(birth: f32, secs: f32) -> f32 { return clamp((time() - birth) / secs, 0.0, 1.0); }

// A quad from a to b (output pixels), half width w, extended by w at both ends.
fn vine_quad(vi: u32, a: vec2<f32>, b: vec2<f32>, w: f32) -> vec4<f32> {
    let d = b - a;
    let len = max(length(d), 1e-3);
    let t = d / len;
    let n = vec2<f32>(-t.y, t.x);
    let k = corner(vi);
    let along = select(a - t * w * 0.5, b + t * w * 0.5, k.x > 0.0);
    return vec4<f32>(along + n * k.y * w, k.x, k.y);
}

@vertex fn vs_stem(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VineOut {
    let v = ii / VP;
    let i = ii % VP;
    if (v >= part_count()) { return vine_hidden(); }
    let count = vine_count(v);
    if (i + 1u >= count) { return vine_hidden(); }
    let pa = vine_pt(v, i);
    let pb = vine_pt(v, i + 1u);
    let a = depth_to_out(pa.xy) * out_size();
    let b = depth_to_out(pb.xy) * out_size();
    let taper = 1.0 - f32(i) / f32(VP);
    let w = p(6u) * depth_px_scale() * (0.35 + 1.1 * taper) * mix(0.3, 1.0, grow_in(pb.w, 0.6));
    let q = vine_quad(vi, a, b, w);
    var o: VineOut;
    o.pos = vec4<f32>(uv_to_clip(q.xy / out_size()), 0.0, 1.0);
    o.local = vec2<f32>(q.z, q.w);
    o.info = vec4<f32>(1.0 - grow_in(pb.w, 5.0), parts[v * 2u + 1u].y, f32(i) / f32(VP), 0.0);
    return o;
}

@fragment fn fs_stem(in: VineOut) -> @location(0) vec4<f32> {
    let x = in.local.y;
    let round = sqrt(max(1.0 - x * x, 0.0));
    let young = in.info.x;
    let trip = q(2u);
    var col = mix(pal_mid() * 0.55, mix(pal_mid(), pal_fringe(), 0.6), young);
    // Trippy: colour runs along the vine and pulses of light climb it.
    let hue = fract(in.info.z * 0.8 + in.info.y + time() * 0.15 * trip);
    let pulse = 0.5 + 0.5 * sin(in.info.z * 30.0 - time() * 5.0 * (0.3 + trip));
    col = mix(col, iridescent(hue) * 1.1, clamp(trip * 0.75, 0.0, 0.9)) * (1.0 + pulse * pulse * trip * 0.9);
    col *= 0.45 + 0.75 * round + 0.25 * smoothstep(0.2, -0.6, x);
    col = mix(col, pal_core() * 1.5, smoothstep(0.7, 1.0, abs(x)));
    let a = smoothstep(1.0, 0.85, abs(x));
    return vec4<f32>(tone(col * 1.5) * a, a);
}

// Leaves on every third point, alternating sides.
@vertex fn vs_leaf(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VineOut {
    let v = ii / VP;
    let i = ii % VP;
    if (v >= part_count()) { return vine_hidden(); }
    let count = vine_count(v);
    let h = hash(v * 7919u + i * 104729u);
    if (i < 1u || i + 2u >= count || i % 3u != 1u || h > 0.9 * min(p(2u), 1.11)) { return vine_hidden(); }
    let at = vine_pt(v, i);
    let tang = normalize(vine_pt(v, i + 1u).xy - vine_pt(v, i - 1u).xy + vec2<f32>(1e-4, 0.0));
    let side = select(-1.0, 1.0, (i / 3u) % 2u == 0u);
    let ang = atan2(tang.y, tang.x) + side * (0.85 + h * 0.4);
    let dir = vec2<f32>(cos(ang), sin(ang));
    let nrm = vec2<f32>(-dir.y, dir.x);
    let grow = grow_in(at.w, 1.6);
    let breathe = 1.0 + 0.25 * q(1u) * sin(time() * 2.0 + h * 30.0);
    let size = (7.0 + h * 6.0) * max(p(2u), 0.4) * depth_px_scale() * grow * breathe;
    if (size < 0.5) { return vine_hidden(); }
    // Local leaf space: u along the leaf (petiole at -0.15), v across.
    var uvs = array<vec2<f32>, 6>(vec2<f32>(-0.15, -0.6), vec2<f32>(1.05, -0.6), vec2<f32>(1.05, 0.6),
        vec2<f32>(-0.15, -0.6), vec2<f32>(1.05, 0.6), vec2<f32>(-0.15, 0.6));
    let l = uvs[vi % 6u];
    let base = depth_to_out(at.xy) * out_size();
    let pix = base + dir * (l.x + 0.15) * size + nrm * l.y * size;
    var o: VineOut;
    o.pos = vec4<f32>(uv_to_clip(pix / out_size()), 0.0, 1.0);
    o.local = vec2<f32>(l.x, l.y * side);
    o.info = vec4<f32>(h, side, 1.0 - grow_in(at.w, 6.0), f32(i) / f32(VP));
    return o;
}

@fragment fn fs_leaf(in: VineOut) -> @location(0) vec4<f32> {
    let u = in.local.x;
    let v = in.local.y;
    let h = in.info.x;
    // Petiole.
    if (u < 0.0) {
        let a = smoothstep(0.05, 0.03, abs(v));
        return vec4<f32>(tone(pal_mid() * 0.9) * a, a);
    }
    // An ivy-like leaf: a heart at the base, a pointed tip. Warp bends and
    // flaps it; trippiness turns some into lobed, curled or ringed leaves.
    let warp = q(1u);
    let trip = q(2u);
    let uc = clamp(u, 0.0, 1.0);
    let vb = v - warp * 0.22 * sin(uc * 3.14159 + time() * 2.2 + h * 6.0) * uc;
    var half = 0.5 * pow(sin(3.14159 * uc), 0.7) * (1.0 - 0.3 * uc) + 0.12 * pow(1.0 - uc, 3.0) * (1.0 - smoothstep(0.0, 0.08, uc));
    half = half * (1.0 + 0.08 * sin(uc * 14.0 + h * 20.0));
    let weird = hash(u32(h * 99991.0) + 3u) < trip * 0.7;
    let kind = floor(hash(u32(h * 77777.0) + 5u) * 3.0);
    if (weird && kind == 0.0) { half *= 0.65 + 0.35 * abs(cos(uc * 9.0 + time() * warp)); }
    if (weird && kind == 1.0) { half *= 0.8 + 0.3 * sin(uc * 22.0 - time() * 3.0); }
    let d = abs(vb) - half;
    let aa = fwidth(d) + 1e-4;
    let a = smoothstep(aa, -aa, d) * step(u, 1.0);
    if (a <= 0.0) { discard; }
    let young = in.info.z;
    var col = mix(pal_mid(), mix(pal_mid(), pal_fringe(), 0.55), young * 0.7 + h * 0.25);
    let hue = fract(h + uc * 0.5 * trip + in.info.w + time() * 0.1 * trip);
    let rings = 0.5 + 0.5 * sin(uc * 20.0 + abs(vb) * 12.0 - time() * 4.0 * (0.3 + trip));
    col = mix(col, iridescent(hue) * (0.8 + 0.4 * rings), clamp(trip * 0.7, 0.0, 0.85));
    if (weird && kind == 2.0) { col = mix(col, iridescent(hue + 0.5) * 1.3, smoothstep(0.12, 0.05, abs(length(vec2<f32>(uc - 0.5, vb)) - 0.18))); }
    // Folded along the midrib, darker at the base and the rim, with veins.
    col *= select(0.78, 1.0, vb > 0.0);
    col *= 0.7 + 0.4 * uc;
    let midrib = smoothstep(0.03, 0.0, abs(vb)) * (1.0 - uc * 0.6);
    let side_veins = smoothstep(0.08, 0.0, abs(fract(uc * 6.0 - abs(vb) * 3.5) - 0.5) - 0.42) * smoothstep(0.0, 0.1, abs(vb));
    col = mix(col, mix(pal_mid(), pal_fringe(), 0.7), clamp(midrib * 0.8 + side_veins * 0.35, 0.0, 1.0));
    col = mix(col, pal_core() * 2.0, smoothstep(-0.06, 0.0, d) * 0.6);
    return vec4<f32>(tone(col * 1.35) * a, a);
}

// Curling tendrils, opposite some leaves.
@vertex fn vs_tendril(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VineOut {
    let v = ii / VP;
    let i = ii % VP;
    if (v >= part_count()) { return vine_hidden(); }
    let count = vine_count(v);
    let h = hash(v * 31u + i * 7907u);
    if (i < 2u || i + 2u >= count || i % 7u != 4u || h > 0.6) { return vine_hidden(); }
    let at = vine_pt(v, i);
    let size = 7.0 * (1.0 + q(1u) * 0.6) * depth_px_scale() * grow_in(at.w, 2.0);
    let k = corner(vi);
    let pix = depth_to_out(at.xy) * out_size() + k * size;
    var o: VineOut;
    o.pos = vec4<f32>(uv_to_clip(pix / out_size()), 0.0, 1.0);
    o.local = k;
    o.info = vec4<f32>(h, 0.0, 0.0, 0.0);
    return o;
}

@fragment fn fs_tendril(in: VineOut) -> @location(0) vec4<f32> {
    let p2 = in.local - vec2<f32>(0.3, 0.0);
    let r = length(p2);
    var th = atan2(p2.y, p2.x);
    if (th < 0.0) { th += 6.2831853; }
    var best = 1.0;
    for (var n = 0; n < 3; n++) {
        let tt = th + 6.2831853 * f32(n);
        let rr = 0.06 + 0.11 * tt / 6.2831853;
        if (tt < 6.2831853 * 2.6) { best = min(best, abs(r - rr)); }
    }
    let a = smoothstep(0.05, 0.02, best) * smoothstep(0.75, 0.6, r);
    if (a <= 0.0) { discard; }
    let trip = q(2u);
    let c = mix(mix(pal_mid(), pal_fringe(), 0.4), iridescent(fract(r * 2.0 + in.info.x + time() * 0.3)) * 1.3, clamp(trip * 0.8, 0.0, 0.9));
    return vec4<f32>(tone(c * 1.2) * a, a);
}

// Blossoms on some fully grown vines.
@vertex fn vs_blossom(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VineOut {
    let v = ii;
    if (v >= part_count()) { return vine_hidden(); }
    let count = vine_count(v);
    let h = hash(v * 6151u + 7u);
    if (count < VP || h > 0.3 * p(3u)) { return vine_hidden(); }
    let at = vine_pt(v, count - 1u);
    let size = (6.0 + h * 10.0) * depth_px_scale() * grow_in(at.w + 1.0, 2.5);
    let k = corner(vi);
    let pix = depth_to_out(at.xy) * out_size() + k * size;
    var o: VineOut;
    o.pos = vec4<f32>(uv_to_clip(pix / out_size()), 0.0, 1.0);
    o.local = k;
    o.info = vec4<f32>(h, 0.0, 0.0, 0.0);
    return o;
}

@fragment fn fs_blossom(in: VineOut) -> @location(0) vec4<f32> {
    var r = length(in.local);
    let warp = q(1u);
    let trip = q(2u);
    var th = atan2(in.local.y, in.local.x) + in.info.x * 6.28 + warp * r * 2.0 * sin(time() * 0.7 + in.info.x * 9.0);
    r *= 1.0 + 0.15 * warp * sin(th * 3.0 + time() * 1.8);
    let petals = 5.0 + floor(in.info.x * 4.0 * trip);
    let petal = 0.45 + 0.55 * pow(abs(cos(th * petals * 0.5)), 0.6);
    if (r > petal) { discard; }
    let t = r / petal;
    var col = mix(pal_extra() * 1.2, mix(pal_extra(), pal_fringe(), 0.6), t * t);
    col = mix(col, iridescent(fract(in.info.x * 3.0 + t * 0.6 + time() * 0.1)) * (0.8 + 0.4 * sin(t * 18.0 - time() * 3.0)), clamp(trip * 0.75, 0.0, 0.9));
    col = mix(col, pal_fringe() * 1.6, smoothstep(0.25, 0.1, r));
    let a = smoothstep(1.0, 0.9, t);
    return vec4<f32>(tone(col * 1.3) * a, a);
}

// Under the vines: the body as a faint shape.
@fragment fn fs_vine_ground(in: FullOut) -> @location(0) vec4<f32> {
    let pd = out_to_depth(in.uv);
    let m = depth_soft(pd, 1.5).x;
    let rim = clamp((m - depth_soft(pd, 6.0).x) * 3.0, 0.0, 1.0);
    let col = pal_mid() * rim * 0.35 * p(5u) + pal_core() * m * 0.8 * p(5u);
    return finish(col);
}

// ---------------------------------------------------------------- Hex Field
// p0 cell size (output px), p1 inset, p2 depth bands, p3 motion flash,
// p4 empty-grid glow, p5 facet shading.
@fragment fn fs_hex(in: FullOut) -> @location(0) vec4<f32> {
    let px = in.uv * out_size() / max(p(0u), 4.0);
    // Axial hex grid (pointy top).
    let r = vec2<f32>(1.0, 1.7320508);
    let h = r * 0.5;
    let a = (px - r * floor(px / r)) - h;
    let b = ((px - h) - r * floor((px - h) / r)) - h;
    let g = select(b, a, dot(a, a) < dot(b, b));
    let centre_px = px - g;
    let cuv = centre_px * max(p(0u), 4.0) / out_size();
    let t = depth_texel(vec2<i32>(out_to_depth(cuv)));
    let ag = abs(g);
    let hexd = max(dot(ag, normalize(vec2<f32>(1.0, 1.7320508))), ag.x);
    let inset = 0.5 - p(1u) * 0.12;
    let fill = smoothstep(inset, inset - 0.03, hexd);
    let border = smoothstep(0.5, 0.47, hexd) - smoothstep(0.47, 0.44, hexd);
    var col = pal_mid() * border * p(4u) * 0.25;
    if (t.y > 0.5) {
        let band = floor(fract(t.x * 0.5) * max(p(2u), 1.0)) / max(p(2u), 1.0);
        // Six facets, lit from the top left, give each cell a raised look.
        let ang = atan2(g.y, g.x);
        let facet = floor((ang + 3.14159) / 1.0472);
        let light = 0.65 + 0.35 * cos(facet * 1.0472 - 2.3) * p(5u);
        var c = palette3(0.25 + band * 0.75) * light;
        let flash = smoothstep(0.15, 0.6, t.z) * p(3u);
        c = mix(c, pal_fringe() * 1.6, flash);
        col = c * fill + pal_fringe() * border * (0.5 + flash);
    }
    return finish(col * 1.2);
}
