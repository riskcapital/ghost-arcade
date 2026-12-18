// Interactive Stage glass (interactive_glass.rs): crystal blocks and crystal
// orbs, drawn after the opaque surfaces over a copy of the lit frame.
//
// Each pixel follows its ray through the glass exactly, per colour channel
// (dispersion): into the surface by Snell, through the solid (a block by
// sphere tracing its own prism SDF, the same one the orbs collide with; an
// orb by its exact chord), out of the far side (total internal reflection
// turns the ray back in), on to whatever lies behind (the depth copy), and
// reads the lit frame there. Beer absorption tints by the path inside;
// Fresnel adds the environment and every spot's highlight.

struct Glass {
    lift: vec4f,     // y lift, ior, dispersion, highlight roughness
    absorb: vec4f,   // per metre rgb, _
}
struct Block { box: vec4f, info: vec4f, o: vec4f, u: vec4f, v: vec4f, n: vec4f, pts: array<vec4f, 32> }
struct Ball { pos: vec4f, vel: vec4f, info: vec4f, extra: vec4f }

@group(1) @binding(0) var<uniform> G: Glass;
@group(1) @binding(1) var<storage, read> blocks: array<Block>;
@group(1) @binding(2) var<storage, read> balls: array<Ball>;
@group(1) @binding(3) var scene_copy: texture_2d<f32>;
@group(1) @binding(4) var depth_copy: texture_depth_2d;
@group(1) @binding(5) var scene_sampler: sampler;

fn corner_of(bi: u32, i: u32) -> vec2f {
    let v = blocks[bi].pts[i / 2u];
    return select(v.xy, v.zw, (i & 1u) == 1u);
}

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

// Exact signed distance to a block (its outline from the face back to its depth).
fn sd_block(bi: u32, p: vec3f) -> f32 {
    let blk = blocks[bi];
    let r = p - blk.o.xyz;
    let l = vec3f(dot(r, blk.u.xyz), dot(r, blk.v.xyz), dot(r, blk.n.xyz));
    let w = vec2f(sd_outline(bi, l.xy), max(l.z, -l.z - blk.info.x));
    return min(max(w.x, w.y), 0.0) + length(max(w, vec2f(0.0)));
}

fn block_normal(bi: u32, p: vec3f) -> vec3f {
    let e = 0.0015;
    let k = vec2f(1.0, -1.0);
    return normalize(
        k.xyy * sd_block(bi, p + k.xyy * e) + k.yyx * sd_block(bi, p + k.yyx * e) +
        k.yxy * sd_block(bi, p + k.yxy * e) + k.xxx * sd_block(bi, p + k.xxx * e));
}

fn to_screen(p: vec3f) -> vec3f {
    let c = frame.view_proj * vec4f(p, 1.0);
    let ndc = c.xyz / c.w;
    return vec3f(ndc.xy * vec2f(0.5, -0.5) + 0.5, ndc.z);
}

// What the ray leaving the glass at `x` along `o` sees: the lit frame where
// it meets what is behind (the depth there, one refinement), per channel.
fn behind(x: vec3f, o: vec3f) -> vec3f {
    let dims = vec2f(textureDimensions(depth_copy));
    var s = to_screen(x + o * 0.5);
    for (var k = 0; k < 2; k++) {
        let uv = clamp(s.xy, vec2f(0.001), vec2f(0.999));
        let d = textureLoad(depth_copy, vec2i(uv * dims), 0);
        let w = frame.inv_view_proj * vec4f((uv - 0.5) * vec2f(2.0, -2.0), d, 1.0);
        let b = w.xyz / w.w;
        // Along the ray as far as the background is from the exit.
        let reach = clamp(dot(b - x, o), 0.05, 40.0);
        s = to_screen(x + o * reach);
    }
    return textureSampleLevel(scene_copy, scene_sampler, clamp(s.xy, vec2f(0.001), vec2f(0.999)), 0.0).rgb;
}

fn fresnel(cos_t: f32) -> f32 {
    return 0.04 + 0.96 * pow(1.0 - clamp(cos_t, 0.0, 1.0), 5.0);
}

// Environment and every spot's GGX highlight on the surface, times Fresnel.
fn surface_reflection(p: vec3f, n: vec3f, v: vec3f) -> vec3f {
    let f = fresnel(dot(-v, n));
    var spec = env_specular(reflect(v, n), G.lift.w) * f;
    let a2 = max(G.lift.w * G.lift.w, 2e-4);
    for (var i = 0u; i < light_count(); i++) {
        let l = normalize(lights[i].pos.xyz - p);
        let nl = dot(n, l);
        if (nl <= 0.0) { continue; }
        let h = normalize(l - v);
        let nh = max(dot(n, h), 0.0);
        let dd = nh * nh * (a2 - 1.0) + 1.0;
        let ggx = a2 / (PI * dd * dd);
        spec += spot_radiance(i, p, n, 1) * nl * ggx * fresnel(dot(h, l)) * 0.25 / max(dot(n, -v) * nl, 0.05);
    }
    return spec;
}

struct GlassIn {
    @location(0) position: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: u32,
    @location(3) color: u32,
}
struct GlassOut {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) @interpolate(flat) index: u32,
}

// Blocks are drawn in the Studio's frame, lifted; the face index rides in colour.
@vertex
fn vs_block(in: GlassIn) -> GlassOut {
    var out: GlassOut;
    out.world = in.position + vec3f(0.0, G.lift.x, 0.0);
    out.clip = frame.view_proj * vec4f(out.world, 1.0);
    out.normal = in.normal;
    out.index = in.color;
    return out;
}

// Orbs are skinned already lifted; the orb index rides in uv.
@vertex
fn vs_orb(in: GlassIn) -> GlassOut {
    var out: GlassOut;
    out.world = in.position;
    out.clip = frame.view_proj * vec4f(out.world, 1.0);
    out.normal = in.normal;
    out.index = in.uv;
    return out;
}

@fragment
fn fs_block(in: GlassOut) -> @location(0) vec4f {
    let bi = in.index;
    let lift = vec3f(0.0, G.lift.x, 0.0);
    let pw = in.world;
    let v = normalize(pw - frame.cam_pos.xyz);
    var n = normalize(in.normal);
    // The near side only: a face turned away is the far side, seen from inside.
    if (dot(n, v) > 0.0) { discard; }
    // One path through the block (the middle of the spectrum); the colours
    // part where it leaves, each at its own index.
    let ior = G.lift.y;
    var t = refract(v, n, 1.0 / ior);
    var q = pw - lift + t * 0.004;
    var path = 0.004;
    var bounces = 0;
    for (var k = 0; k < 64; k++) {
        let d = -sd_block(bi, q);
        if (d < 0.0006) {
            // At the far side: out, or (past the critical angle) back in.
            let ne = block_normal(bi, q);
            if (dot(refract(t, -ne, ior), refract(t, -ne, ior)) > 1e-6 || bounces >= 2) { break; }
            t = reflect(t, -ne);
            q += t * 0.003;
            bounces += 1;
            continue;
        }
        let step = max(d, 0.002);
        q += t * step;
        path += step;
    }
    let ne = block_normal(bi, q);
    var trans = vec3f(0.0);
    for (var c = 0u; c < 3u; c++) {
        var o = refract(t, -ne, ior + (f32(c) - 1.0) * G.lift.z * 2.0);
        if (dot(o, o) < 1e-6) { o = reflect(t, -ne); }
        // Lane c of the sample, by select: FXC (D3D12) cannot write a
        // vector at a dynamic index (X3500).
        trans += select(vec3f(0.0), behind(q + lift, o), vec3u(0u, 1u, 2u) == vec3u(c));
    }
    let f = fresnel(dot(-v, n));
    let color = trans * exp(-G.absorb.rgb * path) * (1.0 - f) + surface_reflection(pw, n, v);
    return vec4f(color, 1.0);
}

@fragment
fn fs_orb(in: GlassOut) -> @location(0) vec4f {
    let b = balls[in.index];
    let center = b.pos.xyz + vec3f(0.0, G.lift.x, 0.0);
    let pw = in.world;
    let n = normalize(pw - center);
    let v = normalize(pw - frame.cam_pos.xyz);
    if (dot(n, v) > 0.0) { discard; }
    var trans = vec3f(0.0);
    var path = 0.0;
    for (var c = 0u; c < 3u; c++) {
        let ior = G.lift.y + (f32(c) - 1.0) * G.lift.z;
        let t = refract(v, n, 1.0 / ior);
        // The far side of the sphere along t, exactly.
        let s = max(-2.0 * dot(pw - center, t), 0.0);
        let exit = pw + t * s;
        let ne = normalize(exit - center);
        var o = refract(t, -ne, ior);
        if (dot(o, o) < 1e-6) { o = reflect(t, -ne); }
        trans += select(vec3f(0.0), behind(exit, o), vec3u(0u, 1u, 2u) == vec3u(c));
        path += s / 3.0;
    }
    let f = fresnel(dot(-v, n));
    let color = trans * exp(-G.absorb.rgb * path) * (1.0 - f) + surface_reflection(pw, n, v);
    return vec4f(color, 1.0);
}
