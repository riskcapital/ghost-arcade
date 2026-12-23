// The field's surfaces in the shared G-buffer: ray-traced sphere
// impostors (exact depth, normal and motion; mirror, coat and glass, with
// reflections and shadows traced through the neighbour grid among the
// spheres themselves), instanced meshes (glass or metal), wire shapes and
// connector lines (screen-width, emissive, depth-writing so focus and fog
// treat them as things in the room).

@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var<storage, read> pos: array<vec4f>;
@group(1) @binding(2) var base_smp: sampler;
@group(1) @binding(5) var<storage, read> vel: array<vec4f>;
@group(1) @binding(6) var<storage, read> home_b: array<vec4f>;
@group(1) @binding(7) var<storage, read> lists: array<u32>;
@group(1) @binding(8) var<storage, read> table: array<u32>;
@group(1) @binding(9) var<storage, read> sorted: array<u32>;
@group(1) @binding(10) var shade_tex: texture_3d<f32>;
@group(1) @binding(11) var glow_tex: texture_3d<f32>;
@group(1) @binding(12) var grad_tex: texture_3d<f32>;
@group(1) @binding(13) var<storage, read> segments: array<vec4u>;
@group(1) @binding(14) var vsmp: sampler;
@group(1) @binding(15) var scene_depth: texture_depth_2d;

struct GOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

struct GOutDepth {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
    @builtin(frag_depth) depth: f32,
};

fn d_ggx(n_h: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = n_h * n_h * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}
fn v_smith(n_v: f32, n_l: f32, a: f32) -> f32 {
    let k = a * 0.5;
    return 0.25 / ((n_v * (1.0 - k) + k) * (n_l * (1.0 - k) + k));
}
fn motion_of(cur: vec4f, prev: vec4f) -> vec2f {
    return (cur.xy / cur.w - prev.xy / max(prev.w, 1e-5)) * vec2f(0.5, -0.5);
}
fn seed_of(i: u32) -> f32 { return rnd(i * 7919u + 13u); }

fn cell_hash(c: vec3i) -> u32 {
    let u = bitcast<vec3u>(c);
    return ((u.x * 73856093u) ^ (u.y * 19349663u) ^ (u.z * 83492791u)) & (field.n.w - 1u);
}

struct Hit { t: f32, j: u32 };

/// The nearest sphere along a ray, through the neighbour grid: step the
/// ray a half cell at a time and test the spheres hashed to each new cell.
/// Real ray tracing among a quarter of a million spheres, a few cells deep.
fn trace_spheres(o: vec3f, d: vec3f, skip: u32, steps: i32) -> Hit {
    var best = Hit(1e9, 0xffffffffu);
    let h = field.time.w;
    let t_cells = field.n.w;
    var last = 0xffffffffu;
    for (var s = 0; s < steps; s++) {
        let along = (f32(s) + 0.5) * h * 0.5;
        if (along > best.t + h) { break; }
        let c = cell_hash(vec3i(floor((o + d * along) / h)));
        if (c == last) { continue; }
        last = c;
        let start = table[t_cells + c];
        let n = min(table[c], 10u);
        for (var k = 0u; k < n; k++) {
            let j = sorted[start + k];
            if (j == skip || j < field.r_splat.z || j >= field.r_splat.w) { continue; }
            let sp = pos[j];
            let oc = o - sp.xyz;
            let b = dot(oc, d);
            let disc = b * b - (dot(oc, oc) - sp.w * sp.w);
            if (disc <= 0.0) { continue; }
            let t = -b - sqrt(disc);
            if (t > 1e-4 && t < best.t) { best = Hit(t, j); }
        }
    }
    return best;
}

/// What a traced ray sees on the sphere it hits: its colour under the key
/// light and the room, and the room reflected in it.
fn shade_hit(j: u32, o: vec3f, d: vec3f, t: f32) -> vec3f {
    let sp = pos[j];
    let p = o + d * t;
    let n = (p - sp.xyz) / sp.w;
    let vv = vel[j];
    let albedo = base_color(j, seed_of(j), sp.xyz, vv.xyz, vv.w, 0.0);
    let metal = field.sphere.x;
    var c = vec3f(0.0);
    if (light_count() > 0u) {
        let l = normalize(lights[0].pos.xyz - p);
        c += spot_open(0u, p) * max(dot(n, l), 0.0) * albedo * (1.0 - metal) * 0.318;
    }
    c += env_diffuse(n) * albedo * (1.0 - metal);
    let r = reflect(d, n);
    c += env_specular(r, field.sphere.y) * mix(vec3f(0.04), albedo, metal);
    return c + albedo * field.sphere2.z;
}

// ---- spheres ----

struct SphereOut {
    @builtin(position) clip: vec4f,
    @location(0) quad: vec3f,
    @location(1) @interpolate(flat) index: u32,
};

@vertex
fn vs_sphere(@builtin(vertex_index) v: u32, @builtin(instance_index) inst: u32) -> SphereOut {
    let i = lists[inst];
    let p = pos[i];
    var out: SphereOut;
    out.index = i;
    let to_cam = frame.cam_pos.xyz - p.xyz;
    let dist = length(to_cam);
    if (dist <= p.w * 1.05 || p.w < 1e-5) {
        out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
        return out;
    }
    let fwd = to_cam / dist;
    let up0 = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(fwd.y) > 0.95);
    let right = normalize(cross(up0, fwd));
    let up = cross(fwd, right);
    let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;
    // The sphere's silhouette cone, cut at its front: the quad never clips it.
    let h = p.w * sqrt(dist * dist / max(dist * dist - p.w * p.w, 1e-6)) * 1.04;
    out.quad = p.xyz + fwd * p.w + (right * corner.x + up * corner.y) * h * (dist - p.w) / dist;
    out.clip = frame.view_proj * vec4f(out.quad, 1.0);
    return out;
}

fn fresnel_schlick(f0: vec3f, c: f32) -> vec3f {
    return f0 + (1.0 - f0) * pow(1.0 - clamp(c, 0.0, 1.0), 5.0);
}

/// The room behind a refracted ray: other spheres first, then last
/// frame's picture where the ray lands on screen, else the environment.
fn behind(o: vec3f, d: vec3f, skip: u32, trace: i32) -> vec3f {
    if (trace > 0) {
        let hit = trace_spheres(o, d, skip, trace);
        if (hit.j != 0xffffffffu) { return shade_hit(hit.j, o, d, hit.t); }
    }
    var c = env_specular(d, 0.02);
    if (frame.taa.w > 0.0) {
        // March last frame's depth along the bent ray; where it finds
        // nothing, take the picture a couple of metres on (the room behind).
        let hit = ssr_trace(o, d, d, 0.03);
        if (hit.a > 0.0) {
            return mix(c, hit.rgb, hit.a);
        }
        let s = ssr_prev_screen(o + d * 2.5);
        if (all(s.xy > vec2f(0.0)) && all(s.xy < vec2f(1.0)) && s.z < 1.0) {
            let scene = textureSampleLevel(ssr_color, base_smp, s.xy, 0.0).rgb;
            c = mix(c, min(scene, vec3f(16.0)), 0.85);
        }
    }
    return c;
}

/// The exact surface: ray and sphere, in the G-buffer pass, depth only
/// (cheap, so overdraw in a dense flock costs little).
@fragment
fn fs_sphere_depth(in: SphereOut) -> GOutDepth {
    let sp = pos[in.index];
    let ro = frame.cam_pos.xyz;
    let rd = normalize(in.quad - ro);
    let oc = ro - sp.xyz;
    let b = dot(oc, rd);
    let disc = b * b - (dot(oc, oc) - sp.w * sp.w);
    if (disc < 0.0) { discard; }
    let t = -b - sqrt(disc);
    if (t <= frame.cam_pos.w) { discard; }
    let cur = frame.view_proj * vec4f(ro + rd * t, 1.0);
    var out: GOutDepth;
    out.depth = clamp(cur.z / cur.w, 0.0, 1.0);
    return out;
}

/// Then each visible sphere pixel is shaded once: the quad's front plane
/// passes the hardware depth test conservatively, and anything but the
/// sphere that won the depth pass leaves before the traced shading.
@fragment
fn fs_sphere(in: SphereOut) -> GOut {
    let i = in.index;
    let sp = pos[i];
    let center = sp.xyz;
    let r = sp.w;
    let ro = frame.cam_pos.xyz;
    let rd = normalize(in.quad - ro);
    let oc = ro - center;
    let b = dot(oc, rd);
    let disc = b * b - (dot(oc, oc) - r * r);
    if (disc < 0.0) { discard; }
    let t = -b - sqrt(disc);
    if (t <= frame.cam_pos.w) { discard; }
    let hit = ro + rd * t;
    let cur_clip = frame.view_proj * vec4f(hit, 1.0);
    let my_depth = clamp(cur_clip.z / cur_clip.w, 0.0, 1.0);
    if (my_depth > textureLoad(scene_depth, vec2i(in.clip.xy), 0) + 2e-7) { discard; }
    let n = (hit - center) / r;
    let v = -rd;
    let n_v = max(dot(n, v), 1e-3);
    let vv = vel[i];
    let seed = seed_of(i);
    let vs = volume_at(hit);
    let albedo = base_color(i, seed, center, vv.xyz, vv.w, vs.shade.w);
    let mode = u32(field.sphere.w + 0.5);
    let metal = select(field.sphere.x, 0.0, mode == 2u);
    let rough = clamp(field.sphere.y * (0.8 + 0.4 * seed), 0.02, 1.0);
    let a = rough * rough;
    // Level of detail: beyond the trace distance a bead reflects only the
    // room (no rays, no screen trace); near ones get the full treatment.
    let far = field.extra.x > 0.0 && t > field.extra.x;
    let trace = select(i32(field.sphere2.w), 0, far);
    var f0 = mix(vec3f(0.04), albedo, metal);
    if (mode == 2u) { let f = (field.sphere2.x - 1.0) / (field.sphere2.x + 1.0); f0 = vec3f(f * f); }
    let diffuse = albedo * (1.0 - metal) * select(1.0, 0.0, mode == 2u);

    var color = vec3f(0.0);
    let lc = light_count();
    for (var k = 0u; k < lc; k++) {
        let l = normalize(lights[k].pos.xyz - hit);
        let n_l = dot(n, l);
        if (n_l <= 0.0) { continue; }
        var rad = spot_radiance(k, hit, n, 1);
        var cloud = 1.0;
        if (k == 0u) { cloud = vs.shade.x; } else if (k == 1u) { cloud = vs.shade.y; }
        rad *= mix(1.0, cloud, 0.75);
        if (k == 0u && trace > 0 && max(rad.r, max(rad.g, rad.b)) > 0.0) {
            // A shadow ray among the spheres: contact shadows the map is
            // far too coarse to hold.
            // Contact range only: half the reflection ray's cells.
            let occl = trace_spheres(hit + n * r * 0.02, l, i, (trace + 1) / 2);
            if (occl.j != 0xffffffffu) { rad *= 0.04; }
        }
        let hv = normalize(l + v);
        let n_h = max(dot(n, hv), 0.0);
        let fr = fresnel_schlick(f0, dot(v, hv));
        let spec = fr * d_ggx(n_h, a) * v_smith(n_v, n_l, a);
        var lobe = (diffuse * (1.0 - fr) / PI + spec) * n_l;
        if (field.sphere.z > 0.0) {
            let ca = 0.03 * 0.03;
            let cf = 0.04 + 0.96 * pow(1.0 - dot(v, hv), 5.0);
            lobe = lobe * (1.0 - field.sphere.z * cf) + vec3f(cf * d_ggx(n_h, ca) * v_smith(n_v, n_l, ca)) * field.sphere.z * n_l;
        }
        color += rad * lobe;
    }
    // Ambient and the glow of the cloud around.
    color += diffuse * (env_diffuse(n) * vs.shade.z * field.look.w + vs.glow * field.look3.z);

    // Reflection: other spheres traced through the grid, then the screen,
    // then the room.
    let rr = reflect(rd, n);
    var refl = env_specular(rr, rough);
    var traced = false;
    if (trace > 0 && rough < 0.6) {
        let rh = trace_spheres(hit + n * r * 0.02, rr, i, trace);
        if (rh.j != 0xffffffffu) {
            refl = shade_hit(rh.j, hit, rr, rh.t);
            traced = true;
        }
    }
    // The screen only where no sphere was hit (it is the dearer trace).
    if (!traced && !far && frame.taa.w > 0.0 && rough < 0.5) {
        let ssr = ssr_trace(hit, n, rr, rough);
        refl = mix(refl, ssr.rgb, ssr.a);
    }
    refl *= mix(1.0, vs.shade.z, 0.5);
    let kr = fresnel_schlick(f0, n_v);
    if (mode == 2u) {
        // Glass: in, across the sphere, out (or totally reflected), and
        // what is behind tinted by the path length.
        let eta = 1.0 / max(field.sphere2.x, 1.01);
        let d1 = refract(rd, n, eta);
        let bi = dot(hit - center, d1);
        let ci = dot(hit - center, hit - center) - r * r;
        let t2 = -bi + sqrt(max(bi * bi - ci, 0.0));
        let exit = hit + d1 * t2;
        let n2 = (exit - center) / r;
        var d2 = refract(d1, -n2, max(field.sphere2.x, 1.01));
        if (dot(d2, d2) < 1e-4) { d2 = reflect(d1, -n2); }
        let absorb = exp(-(1.0 - albedo) * field.sphere2.y * t2 / max(r, 1e-3));
        let through = behind(exit + d2 * r * 0.02, d2, i, trace) * absorb;
        color = color + through * (1.0 - kr) + refl * kr;
    } else {
        color += refl * env_brdf(f0, rough, n_v);
        if (field.sphere.z > 0.0) {
            let cf = 0.04 + 0.96 * pow(1.0 - n_v, 5.0);
            color += refl * cf * field.sphere.z;
        }
    }
    color += albedo * field.sphere2.z * (1.0 + field.audio.y);
    // A well's core: a burning heart, or glass that bends the dust behind it
    // with a hot rim and a faint heart, in the cores' light.
    let core_i = i - field.r_splat.z;
    if (field.wells.x > 0.5 && core_i < u32(clamp(field.wells.x, 1.0, 8.0))) {
        let heart = pow(n_v, 4.0) * select(2.2, 0.18, mode == 2u);
        let rim = pow(1.0 - n_v, 2.0);
        color += field.extra2.rgb * field.extra.z * (rim * 1.6 + heart) * 0.6 * (1.0 + field.audio.y * 2.0);
    }

    var out: GOut;
    out.color = vec4f(max(color, vec3f(0.0)), 1.0);
    out.norm_rough = vec4f(n, rough);
    let prev = frame.prev_view_proj * vec4f(hit - vv.xyz * field.time.y, 1.0);
    out.velocity = motion_of(cur_clip, prev);
    return out;
}

// ---- meshes ----

struct MeshOut {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) local: vec3f,
    @location(3) cur: vec4f,
    @location(4) prev: vec4f,
    @location(5) @interpolate(flat) index: u32,
};

@vertex
fn vs_mesh(@location(0) position: vec3f, @location(1) normal: vec3f, @builtin(instance_index) inst: u32) -> MeshOut {
    let spheres = field.r_splat.w - field.r_splat.z;
    let i = lists[spheres + inst];
    let size = pos[i].w * field.mesh2.x;
    let pose = instance_pose(i, 0.0);
    let last = instance_pose(i, field.time.y);
    var out: MeshOut;
    out.world = pose_point(pose, position, size);
    out.normal = pose_normal(pose, normal);
    out.local = position;
    out.clip = frame.view_proj * vec4f(out.world, 1.0);
    out.cur = out.clip;
    out.prev = frame.prev_view_proj * vec4f(pose_point(last, position, size), 1.0);
    out.index = i;
    return out;
}

@fragment
fn fs_mesh(in: MeshOut, @builtin(front_facing) front: bool) -> GOut {
    let i = in.index;
    var n = normalize(in.normal);
    if (!front) { n = -n; }
    let v = normalize(frame.cam_pos.xyz - in.world);
    let n_v = max(dot(n, v), 1e-3);
    let vv = vel[i];
    let seed = seed_of(i);
    let vs = volume_at(in.world);
    let albedo = base_color(i, seed, pos[i].xyz, vv.xyz, vv.w, vs.shade.w);
    let glass = field.mesh.z > 0.5;
    let metal = select(field.mesh.x, 0.0, glass);
    let rough = clamp(field.mesh.y, 0.02, 1.0);
    let a = rough * rough;
    var f0 = mix(vec3f(0.04), albedo, metal);
    let diffuse = select(albedo * (1.0 - metal), vec3f(0.0), glass);
    var color = vec3f(0.0);
    let lc = light_count();
    for (var k = 0u; k < lc; k++) {
        let l = normalize(lights[k].pos.xyz - in.world);
        let n_l = dot(n, l);
        if (n_l <= 0.0) { continue; }
        var rad = spot_radiance(k, in.world, n, 4);
        var cloud = 1.0;
        if (k == 0u) { cloud = vs.shade.x; } else if (k == 1u) { cloud = vs.shade.y; }
        rad *= mix(1.0, cloud, 0.6);
        let hv = normalize(l + v);
        let fr = fresnel_schlick(f0, dot(v, hv));
        let spec = fr * d_ggx(max(dot(n, hv), 0.0), a) * v_smith(n_v, n_l, a);
        color += rad * (diffuse * (1.0 - fr) / PI + spec) * n_l;
    }
    color += diffuse * (env_diffuse(n) * vs.shade.z * field.look.w + vs.glow * field.look3.z);
    let rr = reflect(-v, n);
    var refl = env_specular(rr, rough);
    if (frame.taa.w > 0.0 && rough < 0.5) {
        let ssr = ssr_trace(in.world, n, rr, rough);
        refl = mix(refl, ssr.rgb, ssr.a);
    }
    let kr = fresnel_schlick(f0, n_v);
    if (glass) {
        // A glass block: the room bent through it (last frame's picture
        // where it lands), tinted, with the bevelled edges catching light.
        let d = refract(-v, n, 1.0 / 1.5);
        let through = behind(in.world + d * pos[i].w * field.mesh2.x * 1.2, d, i, 0);
        let tint = mix(vec3f(1.0), albedo, field.mesh2.w);
        let q = abs(in.local) * 2.0;
        let m = max(q.x, max(q.y, q.z));
        let second = q.x + q.y + q.z - m - min(q.x, min(q.y, q.z));
        // Real glass edges go dark and green (light leaks out along them),
        // with a hair of highlight on the very corner.
        let edge = smoothstep(0.8, 0.97, second);
        let edge_tint = mix(vec3f(1.0), vec3f(0.18, 0.32, 0.26), edge);
        color += through * tint * edge_tint * (1.0 - kr) + refl * kr * (1.0 + edge);
        color += albedo * field.mesh2.z * edge * 2.0;
    } else {
        color += refl * env_brdf(f0, rough, n_v);
    }
    color += albedo * field.mesh2.z * (1.0 + field.audio.y);
    var out: GOut;
    out.color = vec4f(max(color, vec3f(0.0)), 1.0);
    out.norm_rough = vec4f(n, rough);
    out.velocity = motion_of(in.cur, in.prev);
    return out;
}

// ---- lines: wire shapes and connectors ----

const CUBE_V = array<vec3f, 8>(
    vec3f(-0.5, -0.5, -0.5), vec3f(0.5, -0.5, -0.5), vec3f(-0.5, 0.5, -0.5), vec3f(0.5, 0.5, -0.5),
    vec3f(-0.5, -0.5, 0.5), vec3f(0.5, -0.5, 0.5), vec3f(-0.5, 0.5, 0.5), vec3f(0.5, 0.5, 0.5));
const CUBE_E = array<vec2u, 12>(
    vec2u(0u, 1u), vec2u(1u, 3u), vec2u(3u, 2u), vec2u(2u, 0u), vec2u(4u, 5u), vec2u(5u, 7u),
    vec2u(7u, 6u), vec2u(6u, 4u), vec2u(0u, 4u), vec2u(1u, 5u), vec2u(2u, 6u), vec2u(3u, 7u));
const OCTA_V = array<vec3f, 6>(
    vec3f(0.5, 0.0, 0.0), vec3f(-0.5, 0.0, 0.0), vec3f(0.0, 0.5, 0.0),
    vec3f(0.0, -0.5, 0.0), vec3f(0.0, 0.0, 0.5), vec3f(0.0, 0.0, -0.5));
const OCTA_E = array<vec2u, 12>(
    vec2u(0u, 2u), vec2u(0u, 3u), vec2u(0u, 4u), vec2u(0u, 5u), vec2u(1u, 2u), vec2u(1u, 3u),
    vec2u(1u, 4u), vec2u(1u, 5u), vec2u(2u, 4u), vec2u(2u, 5u), vec2u(3u, 4u), vec2u(3u, 5u));
const ICO_V = array<vec3f, 12>(
    vec3f(0.0000, -0.2629, -0.4253), vec3f(-0.2629, -0.4253, 0.0000), vec3f(-0.4253, 0.0000, -0.2629),
    vec3f(0.0000, -0.2629, 0.4253), vec3f(-0.2629, 0.4253, 0.0000), vec3f(0.4253, 0.0000, -0.2629),
    vec3f(0.0000, 0.2629, -0.4253), vec3f(0.2629, -0.4253, 0.0000), vec3f(-0.4253, 0.0000, 0.2629),
    vec3f(0.0000, 0.2629, 0.4253), vec3f(0.2629, 0.4253, 0.0000), vec3f(0.4253, 0.0000, 0.2629));
const ICO_E = array<vec2u, 30>(
    vec2u(0u, 1u), vec2u(0u, 2u), vec2u(0u, 5u), vec2u(0u, 6u), vec2u(0u, 7u), vec2u(1u, 2u),
    vec2u(1u, 3u), vec2u(1u, 7u), vec2u(1u, 8u), vec2u(2u, 4u), vec2u(2u, 6u), vec2u(2u, 8u),
    vec2u(3u, 7u), vec2u(3u, 8u), vec2u(3u, 9u), vec2u(3u, 11u), vec2u(4u, 6u), vec2u(4u, 8u),
    vec2u(4u, 9u), vec2u(4u, 10u), vec2u(5u, 6u), vec2u(5u, 7u), vec2u(5u, 10u), vec2u(5u, 11u),
    vec2u(6u, 10u), vec2u(7u, 11u), vec2u(8u, 9u), vec2u(9u, 10u), vec2u(9u, 11u), vec2u(10u, 11u));
const TET_V = array<vec3f, 4>(
    vec3f(0.29, 0.29, 0.29), vec3f(0.29, -0.29, -0.29), vec3f(-0.29, 0.29, -0.29), vec3f(-0.29, -0.29, 0.29));
const TET_E = array<vec2u, 6>(vec2u(0u, 1u), vec2u(0u, 2u), vec2u(0u, 3u), vec2u(1u, 2u), vec2u(1u, 3u), vec2u(2u, 3u));

fn shape_edge(shape: u32, e: u32) -> array<vec3f, 2> {
    switch shape {
        case 1u: { let k = OCTA_E[e % 12u]; return array<vec3f, 2>(OCTA_V[k.x], OCTA_V[k.y]); }
        case 2u: { let k = ICO_E[e % 30u]; return array<vec3f, 2>(ICO_V[k.x], ICO_V[k.y]); }
        case 3u: { let k = TET_E[e % 6u]; return array<vec3f, 2>(TET_V[k.x], TET_V[k.y]); }
        default: { let k = CUBE_E[e % 12u]; return array<vec3f, 2>(CUBE_V[k.x], CUBE_V[k.y]); }
    }
    // Unreachable (the switch returns on every path), for D3D12's FXC,
    // which wants a return after it (X3507).
    return array<vec3f, 2>(vec3f(0.0), vec3f(0.0));
}

struct LineOut {
    @builtin(position) clip: vec4f,
    @location(0) color: vec3f,
    @location(1) cur: vec4f,
    @location(2) prev: vec4f,
    @location(3) world: vec3f,
    @location(4) across: f32,
};

/// One corner of a screen-width quad along a -> b (two triangles, six
/// corners), extended by half a width past each end so joints close.
fn line_corner(a: vec3f, b: vec3f, pa: vec3f, pb: vec3f, corner: u32, width: f32, color: vec3f) -> LineOut {
    var out: LineOut;
    let ca = frame.view_proj * vec4f(a, 1.0);
    let cb = frame.view_proj * vec4f(b, 1.0);
    if (ca.w <= frame.cam_pos.w || cb.w <= frame.cam_pos.w) {
        out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
        return out;
    }
    let half = frame.cam_params.yz * 0.5;
    let sa = ca.xy / ca.w * half;
    let sb = cb.xy / cb.w * half;
    let dir = normalize(sb - sa + vec2f(1e-5, 0.0));
    let side_dir = vec2f(-dir.y, dir.x);
    let use_b = corner == 1u || corner == 4u || corner == 5u;
    let side = select(-1.0, 1.0, corner == 2u || corner == 3u || corner == 5u);
    let c = select(ca, cb, use_b);
    let along = select(-1.0, 1.0, use_b);
    let offset = (side_dir * side + dir * along * 0.5) * width * 0.5 / half;
    out.clip = c + vec4f(offset * c.w, 0.0, 0.0);
    out.color = color;
    out.world = select(a, b, use_b);
    out.cur = out.clip;
    let pw = select(pa, pb, use_b);
    let pc = frame.prev_view_proj * vec4f(pw, 1.0);
    out.prev = pc + vec4f(offset * pc.w, 0.0, 0.0);
    out.across = side;
    return out;
}

@vertex
fn vs_wire(@builtin(vertex_index) v: u32, @builtin(instance_index) inst: u32) -> LineOut {
    let spheres = field.r_splat.w - field.r_splat.z;
    let meshes = field.r_mesh.y - field.r_mesh.x;
    let i = lists[spheres + meshes + inst];
    let edge = shape_edge(u32(field.wire.y + 0.5), v / 6u);
    let size = pos[i].w * field.wire.w;
    let pose = instance_pose(i, 0.0);
    let last = instance_pose(i, field.time.y);
    let vv = vel[i];
    let albedo = base_color(i, seed_of(i), pos[i].xyz, vv.xyz, vv.w, 0.0);
    return line_corner(
        pose_point(pose, edge[0], size), pose_point(pose, edge[1], size),
        pose_point(last, edge[0], size), pose_point(last, edge[1], size),
        v % 6u, field.wire.x, albedo * field.wire.z * (1.0 + field.audio.y));
}

@vertex
fn vs_link(@builtin(vertex_index) v: u32, @builtin(instance_index) inst: u32) -> LineOut {
    if (inst >= arrayLength(&segments)) {
        var out: LineOut;
        out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
        return out;
    }
    let seg = segments[inst];
    let fade = bitcast<f32>(seg.z);
    let a = pos[seg.x];
    let b = pos[seg.y];
    let va = vel[seg.x];
    let vb = vel[seg.y];
    let ca = base_color(seg.x, seed_of(seg.x), a.xyz, va.xyz, va.w, 0.0);
    let cb = base_color(seg.y, seed_of(seg.y), b.xyz, vb.xyz, vb.w, 0.0);
    let dt = field.time.y;
    var color = (ca + cb) * 0.5 * field.conn.w * fade * fade;
    if (field.link_b.w > 0.5) {
        // Own colours: near pairs in one, the long bridges in another.
        let near = (1.0 - fade) < field.link_a.w;
        color = select(field.link_b.rgb, field.link_a.rgb, near) * field.conn.w * (0.35 + 0.65 * fade) * chase_at((a.xyz + b.xyz) * 0.5);
    }
    return line_corner(a.xyz, b.xyz, a.xyz - va.xyz * dt, b.xyz - vb.xyz * dt, v % 6u,
        field.conn.z * (0.5 + 0.5 * fade), color);
}

@fragment
fn fs_line(in: LineOut) -> GOut {
    var out: GOut;
    let core = 1.0 - in.across * in.across * 0.0;
    out.color = vec4f(in.color * core, 1.0);
    out.norm_rough = vec4f(normalize(frame.cam_pos.xyz - in.world), 1.0);
    out.velocity = motion_of(in.cur, in.prev);
    return out;
}
