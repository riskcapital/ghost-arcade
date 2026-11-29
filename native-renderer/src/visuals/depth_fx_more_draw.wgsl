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
// p3 size, p4 streak, p5 share of the particles drawn.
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
    let w = 1.3 * p(3u) * depth_px_scale() * 0.6;
    let len = w + speed * 0.02 * p(4u);
    let pix = c + dir * k.x * len + vec2<f32>(-dir.y, dir.x) * k.y * w;
    o.pos = vec4<f32>(uv_to_clip(pix / out_size()), 0.0, 1.0);
    o.local = k;
    let heat = clamp(speed / (300.0 * depth_px_scale()), 0.0, 1.0);
    o.col = vec4<f32>(mix(pal_mid(), pal_fringe(), heat) * (0.55 + heat) * select(0.35, 1.0, b.x > 0.5), 1.0);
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
// p2 leaves, p3 blossoms, p5 body outline.
fn cell_age(c: vec2<i32>) -> f32 { return f32(grow_a[gidx(c)] & 255u); }

@fragment fn fs_growth(in: FullOut) -> @location(0) vec4<f32> {
    let pd = out_to_depth(in.uv) * 0.5;
    let base = vec2<i32>(floor(pd - 0.5));
    let f = fract(pd - 0.5);
    let a00 = step(0.5, cell_age(base)); let a10 = step(0.5, cell_age(base + vec2<i32>(1, 0)));
    let a01 = step(0.5, cell_age(base + vec2<i32>(0, 1))); let a11 = step(0.5, cell_age(base + vec2<i32>(1, 1)));
    let cover = mix(mix(a00, a10, f.x), mix(a01, a11, f.x), f.y);
    let vine = smoothstep(0.3, 0.6, cover);
    let age = cell_age(vec2<i32>(floor(pd)));
    var col = mix(pal_fringe() * 1.2, pal_mid() * 0.7, clamp(age / 90.0, 0.0, 1.0)) * vine;
    // Leaves and blossoms sit on a few older cells.
    let ci = vec2<i32>(floor(pd));
    for (var dy = -3; dy <= 3; dy++) { for (var dx = -3; dx <= 3; dx++) {
        let c = ci + vec2<i32>(dx, dy);
        let v = grow_a[gidx(c)];
        let ag = f32(v & 255u);
        if (ag < 1.0) { continue; }
        let hh = hash(u32(c.x) * 7919u + u32(c.y) * 104729u);
        let rel = pd - (vec2<f32>(c) + 0.5);
        if (hh < 0.05 * p(2u) && ag > 25.0) {
            let ang = hh * 125.0;
            let rr = vec2<f32>(rel.x * cos(ang) - rel.y * sin(ang), rel.x * sin(ang) + rel.y * cos(ang));
            let grow = clamp((ag - 25.0) / 60.0, 0.0, 1.0);
            let leaf = length(rr / vec2<f32>(3.2, 1.3) / max(grow, 0.05) - vec2<f32>(0.8, 0.0));
            if (leaf < 1.0) { col = mix(col, mix(pal_mid(), pal_fringe(), 0.25) * (1.0 - leaf * 0.4), 0.9); }
        } else if (hh > 1.0 - 0.012 * p(3u) && ag > 90.0) {
            let grow = clamp((ag - 90.0) / 80.0, 0.0, 1.0);
            let d = length(rel) / (2.6 * grow + 0.01);
            let th = atan2(rel.y, rel.x);
            let petal = 0.55 + 0.45 * abs(cos(th * 2.5));
            if (d < petal) { col = mix(pal_extra() * 1.3, pal_fringe() * 1.5, smoothstep(0.35, 0.0, d)); }
        }
    } }
    let m = depth_soft(out_to_depth(in.uv), 1.5).x;
    let rim = clamp((m - depth_soft(out_to_depth(in.uv), 6.0).x) * 3.0, 0.0, 1.0);
    col += pal_mid() * rim * 0.4 * p(5u) + pal_core() * m * 0.6 * p(5u);
    return finish(col * 1.2);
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
