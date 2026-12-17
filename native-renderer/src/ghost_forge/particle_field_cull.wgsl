// Draw lists: the spheres, meshes and wire shapes in view, compacted and
// counted into indirect arguments; and the connectors, found through the
// neighbour grid and appended as segments for one indirect draw.

@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var<storage, read> pos: array<vec4f>;
@group(1) @binding(2) var<storage, read_write> lists: array<u32>;
@group(1) @binding(3) var<storage, read_write> args: array<atomic<u32>>;
@group(1) @binding(4) var<storage, read> table: array<u32>;
@group(1) @binding(5) var<storage, read> sorted: array<u32>;
@group(1) @binding(6) var<storage, read_write> segments: array<vec4u>;

const ARG_SPHERES: u32 = 1u;
const ARG_MESHES: u32 = 5u;
const ARG_WIRES: u32 = 13u;
const ARG_LINKS: u32 = 17u;

fn cell_hash(c: vec3i) -> u32 {
    let u = bitcast<vec3u>(c);
    return ((u.x * 73856093u) ^ (u.y * 19349663u) ^ (u.z * 83492791u)) & (field.n.w - 1u);
}

@compute @workgroup_size(1)
fn reset_args() {
    atomicStore(&args[ARG_SPHERES], 0u);
    atomicStore(&args[ARG_MESHES], 0u);
    atomicStore(&args[ARG_WIRES], 0u);
    atomicStore(&args[ARG_LINKS], 0u);
}

fn in_view(p: vec3f, radius: f32) -> bool {
    let clip = frame.view_proj * vec4f(p, 1.0);
    let margin = clip.w * 1.05 + radius * 4.0;
    return clip.w > frame.cam_pos.w - radius && abs(clip.x) < margin && abs(clip.y) < margin;
}

@compute @workgroup_size(256)
fn cull(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= field.n.x) { return; }
    let p = pos[i];
    let spheres = field.r_splat.w - field.r_splat.z;
    let meshes = field.r_mesh.y - field.r_mesh.x;
    if (i >= field.r_splat.z && i < field.r_splat.w && in_view(p.xyz, p.w)) {
        let k = atomicAdd(&args[ARG_SPHERES], 1u);
        lists[k] = i;
    }
    if (i >= field.r_mesh.x && i < field.r_mesh.y && in_view(p.xyz, p.w * field.mesh2.x * (1.0 + field.mesh2.y))) {
        let k = atomicAdd(&args[ARG_MESHES], 1u);
        lists[spheres + k] = i;
    }
    if (i >= field.r_mesh.z && i < field.r_mesh.w && in_view(p.xyz, p.w * field.wire.w)) {
        let k = atomicAdd(&args[ARG_WIRES], 1u);
        lists[spheres + meshes + k] = i;
    }
}

const MAX_CONNECT_CELLS: i32 = 2;

@compute @workgroup_size(256)
fn connect(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = field.r_soft.z + id.x + id.y * groups.x * 256u;
    if (i >= field.r_soft.w || i >= field.n.y) { return; }
    let p = pos[i].xyz;
    if (!in_view(p, field.conn.x)) { return; }
    // At most two cells each way (5³ cells x 16 entries a thread): a live
    // reach far past the grid cell would otherwise walk thousands of cells
    // per particle and stall the GPU. The reach is held to what is searched.
    let h = max(field.time.w, 1e-4);
    let reach = clamp(i32(ceil(field.conn.x / h)), 1, MAX_CONNECT_CELLS);
    let radius = min(field.conn.x, f32(reach) * h);
    let base = vec3i(floor(p / h));
    let max_links = u32(field.conn.y);
    let cap = arrayLength(&segments);
    let t = field.n.w;
    var links = 0u;
    for (var z = -reach; z <= reach; z++) {
        for (var y = -reach; y <= reach; y++) {
            for (var x = -reach; x <= reach; x++) {
                let c = cell_hash(base + vec3i(x, y, z));
                let start = table[t + c];
                let n = min(table[c], 16u);
                for (var k = 0u; k < n; k++) {
                    let j = sorted[start + k];
                    if (j <= i || j >= field.r_soft.w || j < field.r_soft.z) { continue; }
                    let d = pos[j].xyz - p;
                    let r2 = dot(d, d);
                    if (r2 >= radius * radius) { continue; }
                    let fade = 1.0 - sqrt(r2) / radius;
                    let slot = atomicAdd(&args[ARG_LINKS], 1u);
                    if (slot >= cap) { return; }
                    segments[slot] = vec4u(i, j, bitcast<u32>(fade), 0u);
                    links += 1u;
                    if (links >= max_links) { return; }
                }
            }
        }
    }
}
