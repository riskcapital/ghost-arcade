// One neighbour grid for boids, cohesion and connectors: a spatial hash
// sorted by counting (count per cell, exclusive scan, scatter), so every
// particle's neighbours sit contiguously in `sorted`. `table` holds the
// counts [0, T), their exclusive offsets [T, 2T) and the scan's block sums.

@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var<storage, read> pos: array<vec4f>;
@group(1) @binding(2) var<storage, read_write> slot: array<vec2u>;
@group(1) @binding(3) var<storage, read_write> table: array<atomic<u32>>;
@group(1) @binding(4) var<storage, read_write> sorted: array<u32>;

fn cell_hash(c: vec3i) -> u32 {
    let u = bitcast<vec3u>(c);
    return ((u.x * 73856093u) ^ (u.y * 19349663u) ^ (u.z * 83492791u)) & (field.n.w - 1u);
}

@compute @workgroup_size(256)
fn grid_count(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= field.n.y) { return; }
    let c = cell_hash(vec3i(floor(pos[i].xyz / field.time.w)));
    let rank = atomicAdd(&table[c], 1u);
    slot[i] = vec2u(c, rank);
}

var<workgroup> scratch: array<u32, 1024>;

/// Exclusive scan of 1024 values in shared memory (256 threads, 4 each).
fn block_scan(lid: u32) -> u32 {
    for (var stride = 1u; stride < 1024u; stride <<= 1u) {
        workgroupBarrier();
        var add = array<u32, 4>(0u, 0u, 0u, 0u);
        for (var k = 0u; k < 4u; k++) {
            let at = lid * 4u + k;
            if (at >= stride) { add[k] = scratch[at - stride]; }
        }
        workgroupBarrier();
        for (var k = 0u; k < 4u; k++) {
            scratch[lid * 4u + k] += add[k];
        }
    }
    workgroupBarrier();
    return scratch[1023];
}

@compute @workgroup_size(256)
fn scan_blocks(@builtin(local_invocation_id) lid3: vec3u, @builtin(workgroup_id) wg: vec3u) {
    let lid = lid3.x;
    let t = field.n.w;
    let base = wg.x * 1024u;
    for (var k = 0u; k < 4u; k++) {
        let at = base + lid * 4u + k;
        scratch[lid * 4u + k] = select(0u, atomicLoad(&table[at]), at < t);
    }
    let total = block_scan(lid);
    // Inclusive in scratch: store exclusive offsets.
    for (var k = 0u; k < 4u; k++) {
        let at = base + lid * 4u + k;
        if (at < t) { atomicStore(&table[t + at], scratch[lid * 4u + k] - atomicLoad(&table[at])); }
    }
    if (lid == 0u) { atomicStore(&table[2u * t + wg.x], total); }
}

@compute @workgroup_size(256)
fn scan_top(@builtin(local_invocation_id) lid3: vec3u) {
    let lid = lid3.x;
    let t = field.n.w;
    let blocks = t / 1024u;
    for (var k = 0u; k < 4u; k++) {
        let at = lid * 4u + k;
        scratch[at] = select(0u, atomicLoad(&table[2u * t + at]), at < blocks);
    }
    let _total = block_scan(lid);
    for (var k = 0u; k < 4u; k++) {
        let at = lid * 4u + k;
        if (at < blocks) { atomicStore(&table[2u * t + at], scratch[at] - atomicLoad(&table[2u * t + at])); }
    }
}

@compute @workgroup_size(256)
fn scan_add(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    let t = field.n.w;
    if (i >= t) { return; }
    let add = atomicLoad(&table[2u * t + i / 1024u]);
    atomicAdd(&table[t + i], add);
}

@compute @workgroup_size(256)
fn grid_scatter(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= field.n.y) { return; }
    let s = slot[i];
    sorted[atomicLoad(&table[field.n.w + s.x]) + s.y] = i;
}
