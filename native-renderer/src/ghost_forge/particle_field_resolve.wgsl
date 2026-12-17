@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var<storage, read> dbuf: array<u32>;
@group(1) @binding(2) var<storage, read> abuf: array<u32>;
@group(1) @binding(3) var<storage, read> mbuf: array<u32>;

struct FullOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs_full(@builtin(vertex_index) v: u32) -> FullOut {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: FullOut;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    out.uv = vec2f(p.x, 1.0 - p.y);
    return out;
}

struct Resolved { color: vec3f, alpha: f32, motion: vec2f, depth: f32 };

fn resolve_at(frag: vec2f) -> Resolved {
    var r: Resolved;
    r.alpha = 0.0;
    let size = vec2u(frame.cam_params.yz);
    let q = vec2u(frag);
    let pix = q.y * size.x + q.x;
    let key = dbuf[pix];
    if (key == 0u) { return r; }
    let o = pix * 4u;
    let w = f32(abuf[o + 3u]);
    if (w < 1.0) { return r; }
    r.color = vec3f(f32(abuf[o]), f32(abuf[o + 1u]), f32(abuf[o + 2u])) / w;
    r.alpha = 1.0 - exp(-w / 4096.0);
    r.motion = unpack2x16float(mbuf[pix]);
    let d = 1.0 / bitcast<f32>(key);
    let c = frame.proj * vec4f(0.0, 0.0, -d, 1.0);
    r.depth = clamp(c.z / c.w, 0.0, 1.0);
    return r;
}

struct OpaqueOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
    @builtin(frag_depth) depth: f32,
};

/// Where the grains cover the pixel: a surface (depth, motion, a normal
/// facing the camera, fully rough).
@fragment
fn fs_opaque(in: FullOut) -> OpaqueOut {
    let r = resolve_at(in.pos.xy);
    if (r.alpha < 0.5) { discard; }
    var out: OpaqueOut;
    out.color = vec4f(r.color, r.alpha);
    let ndc = vec4f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0, r.depth, 1.0);
    let world = frame.inv_view_proj * ndc;
    // Grains crossing more than a couple of pixels a frame are marked
    // reactive (roughness above 1.5): their neighbourhoods are noise, too
    // wide to clip a stale history against, so temporal AA keeps little.
    let speed_px = length(r.motion * frame.cam_params.yz);
    out.norm_rough = vec4f(normalize(frame.cam_pos.xyz - world.xyz / world.w), select(1.0, 2.5, speed_px > 2.0));
    out.velocity = r.motion;
    out.depth = r.depth;
    return out;
}

/// Where they only veil it: colour over what is there, nothing else (the
/// pipeline masks the other targets).
struct ThinOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

@fragment
fn fs_thin(in: FullOut) -> ThinOut {
    let r = resolve_at(in.pos.xy);
    if (r.alpha < 1e-3 || r.alpha >= 0.5) { discard; }
    return ThinOut(vec4f(r.color, r.alpha), vec4f(0.0), vec2f(0.0));
}
