// Soft particles: camera-facing puffs of noise that fade where they meet
// surfaces (scene depth) and the lens, lit from the field's volume (its
// transmittance, sky occlusion and the glow of nearby sparks) so a nebula
// of them is lit from inside by its own stars.

@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var<storage, read> pos: array<vec4f>;
@group(1) @binding(2) var<storage, read> vel: array<vec4f>;
@group(1) @binding(3) var<storage, read> home_b: array<vec4f>;
@group(1) @binding(4) var shade_tex: texture_3d<f32>;
@group(1) @binding(5) var glow_tex: texture_3d<f32>;
@group(1) @binding(6) var grad_tex: texture_3d<f32>;
@group(1) @binding(7) var vsmp: sampler;
@group(1) @binding(8) var scene_depth: texture_depth_2d;

struct SoftOut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) world: vec3f,
    @location(2) @interpolate(flat) lit: vec3f,
    @location(3) @interpolate(flat) glow: vec3f,
    @location(4) view_depth: f32,
    @location(5) @interpolate(flat) seed: f32,
};

@vertex
fn vs_soft(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> SoftOut {
    var out: SoftOut;
    let p = pos[i];
    let vv = vel[i];
    let seed = rnd(i * 7919u + 13u);
    let to_cam = frame.cam_pos.xyz - p.xyz;
    let dist = length(to_cam);
    let size = field.soft.x * (0.55 + 0.9 * seed);
    if (dist < frame.cam_pos.w + size * 0.2) {
        out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
        return out;
    }
    let fwd = to_cam / dist;
    let up0 = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(fwd.y) > 0.95);
    let right0 = normalize(cross(up0, fwd));
    let up1 = cross(fwd, right0);
    let a = seed * 6.2831853;
    let right = right0 * cos(a) + up1 * sin(a);
    let up = cross(fwd, right);
    let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;
    out.world = p.xyz + (right * corner.x + up * corner.y) * size;
    out.clip = frame.view_proj * vec4f(out.world, 1.0);
    out.uv = corner;
    out.view_depth = out.clip.w;
    out.seed = seed;
    let vs = volume_at(p.xyz);
    let albedo = base_color(i, seed, p.xyz, vv.xyz, vv.w, vs.shade.w);
    let view = fwd;
    // Puffs scatter (phase only), never a surface.
    var col = vec3f(0.0);
    let lc = min(light_count(), 6u);
    for (var k = 0u; k < lc; k++) {
        var tr = vs.shade.x;
        if (k == 1u) { tr = vs.shade.y; } else if (k > 1u) { tr = mix(vs.shade.x, vs.shade.y, 0.5); }
        let l = normalize(lights[k].pos.xyz - p.xyz);
        col += spot_open(k, p.xyz) * tr * henyey_greenstein(dot(-l, view), field.look3.x) * 4.0;
    }
    out.lit = albedo * (col + env_diffuse(view) * vs.shade.z * field.look.w + vs.glow * field.look3.z * field.soft2.y);
    out.glow = albedo * field.soft2.x * (1.0 + field.audio.x);
    return out;
}

@fragment
fn fs_soft(in: SoftOut) -> @location(0) vec4f {
    let r2 = dot(in.uv, in.uv);
    if (r2 >= 1.0) { discard; }
    // Billow: fbm on the puff's own plane, drifting with the clock.
    let q = in.world * field.soft.w + vec3f(in.seed * 17.0, field.time.x * 0.05, in.seed * 5.0);
    // Two octaves of value noise (four of fbm cost too much at puff overdraw).
    let billow = smoothstep(0.2, 0.8, value_noise(q) * 0.65 + value_noise(q * 2.1 + 3.7) * 0.35);
    var alpha = field.soft.z * exp(-r2 * 3.2) * billow;
    let scene = linear_depth(textureLoad(scene_depth, vec2i(in.clip.xy), 0));
    alpha *= clamp((scene - in.view_depth) / max(field.soft.y, 1e-3), 0.0, 1.0);
    alpha *= smoothstep(frame.cam_pos.w, frame.cam_pos.w + 1.0, in.view_depth);
    if (alpha < 1e-4) { discard; }
    return vec4f((in.lit + in.glow) * alpha, alpha);
}
