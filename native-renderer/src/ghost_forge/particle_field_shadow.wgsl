// The field in the engine's spot shadow maps: points (one texel each, a
// dense cloud fills the map), sphere discs and instanced meshes.

@group(0) @binding(0) var<uniform> light_view_proj: mat4x4f;
@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var<storage, read> pos: array<vec4f>;
@group(1) @binding(2) var<storage, read> vel: array<vec4f>;

@vertex
fn vs_point_shadow(@builtin(vertex_index) v: u32) -> @builtin(position) vec4f {
    // Every fourth grain: a dense cloud still fills the map, at a quarter
    // of the cost (its own self-shadow comes from the volume).
    let i = field.r_splat.x + v * 4u + (field.n.z & 3u);
    if (i >= field.r_splat.y) { return vec4f(2.0, 2.0, 2.0, 1.0); }
    let c = light_view_proj * vec4f(pos[i].xyz, 1.0);
    return vec4f(c.xy, c.z + 0.0004 * c.w, c.w);
}

struct DiscOut { @builtin(position) clip: vec4f, @location(0) uv: vec2f };

@vertex
fn vs_disc_shadow(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> DiscOut {
    let p = pos[i];
    var out: DiscOut;
    let c = light_view_proj * vec4f(p.xyz, 1.0);
    let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;
    let rx = length(vec3f(light_view_proj[0][0], light_view_proj[1][0], light_view_proj[2][0])) * p.w;
    let ry = length(vec3f(light_view_proj[0][1], light_view_proj[1][1], light_view_proj[2][1])) * p.w;
    out.clip = vec4f(c.x + corner.x * rx, c.y + corner.y * ry, c.z, c.w);
    out.uv = corner;
    return out;
}

@fragment
fn fs_disc_shadow(in: DiscOut) {
    if (dot(in.uv, in.uv) > 1.0) { discard; }
}

@vertex
fn vs_mesh_shadow(@location(0) position: vec3f, @builtin(instance_index) i: u32) -> @builtin(position) vec4f {
    let pose = instance_pose(i, 0.0);
    return light_view_proj * vec4f(pose_point(pose, position, pos[i].w * field.mesh2.x), 1.0);
}

/// Glass lets light through: a screen-door share of its shadow texels is
/// left open (moving each frame), and the lamp's soft filter turns that
/// into a partial shadow.
@fragment
fn fs_mesh_shadow(@builtin(position) at: vec4f) {
    if (field.mesh.z > 0.5) {
        let h = rnd(u32(at.x) * 73u + u32(at.y) * 9277u + field.n.z * 26699u);
        if (h < field.extra.y) { discard; }
    }
}
