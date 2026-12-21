//! Turning a bundle's WGSL into one checked compute module.
//!
//! The source is the prelude, the bundle's `field.wgsl`, its `mesh.wgsl`
//! and the engine's entry point for the mesh kind, in that order. Before
//! the GPU sees it, the bundle's own text passes two checks:
//! - a lexical one: no bindings, entry points, workgroup memory or
//!   unbounded loops, and every `for` loop counts to a literal bound, with
//!   nested loops under `MAX_LOOP_WORK` iterations per point (a kernel that
//!   runs away would stall the GPU, and Windows resets the device for it);
//! - naga: parse and validate the whole module.
//!
//! Errors come back as `file:line:column` in the bundle's own files.

use serde::Serialize;

pub(crate) const PRELUDE: &str = include_str!("prelude.wgsl");
const GLASS_CORE: &str = include_str!("../mill_core.wgsl");
const DEFAULT_FIELD: &str = "fn apparitionField(v: vec3f, core: vec4f) -> f32 { return glassField(v); }\n";
/// Largest bound one `for` loop may have.
pub(crate) const MAX_LOOP_BOUND: u64 = 256;
/// Iterations nested loops may run per point (the product of their bounds).
pub(crate) const MAX_LOOP_WORK: u64 = 4096;
pub(crate) const MAX_SOURCE_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum MeshKind {
    Strip,
    Blocks,
    /// The field (`apparitionField`) as a lit surface: a grid of cells, one
    /// vertex each, quads where the field changes sign (surface nets).
    Sdf,
    /// A persistent simulation: `spawn(i)` once, then `step(i, p)` every
    /// frame over the last frame's state (`peer(j)`), each particle drawn as
    /// a block. The state lives on the GPU between frames (64 bytes each).
    Sim,
}

impl MeshKind {
    pub(crate) fn parse(s: &str) -> Self {
        match s {
            "blocks" => MeshKind::Blocks,
            "sdf" => MeshKind::Sdf,
            "sim" => MeshKind::Sim,
            _ => MeshKind::Strip,
        }
    }
    pub(crate) fn entry(self) -> &'static str {
        match self {
            MeshKind::Strip => "apparition_strip",
            MeshKind::Blocks => "apparition_blocks",
            MeshKind::Sdf => "apparition_sdf",
            MeshKind::Sim => "apparition_sim",
        }
    }
    fn function(self) -> Option<&'static str> {
        match self {
            MeshKind::Strip => Some("weave"),
            MeshKind::Blocks => Some("block"),
            MeshKind::Sdf => None,
            MeshKind::Sim => Some("step"),
        }
    }
    fn signature(self) -> &'static str {
        match self {
            MeshKind::Strip => "fn weave(strip: u32, u: f32) -> Strand",
            MeshKind::Blocks => "fn block(index: u32) -> Block",
            MeshKind::Sdf => "fn apparitionField(v: vec3f, core: vec4f) -> f32",
            MeshKind::Sim => "fn step(i: u32, p: Particle) -> Particle (and fn spawn(i: u32) -> Particle)",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Diagnostic {
    pub file: String,
    pub line: u32,
    pub column: u32,
    pub message: String,
}

impl std::fmt::Display for Diagnostic {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.line > 0 {
            write!(f, "{}:{}:{}: {}", self.file, self.line, self.column, self.message)
        } else {
            write!(f, "{}: {}", self.file, self.message)
        }
    }
}

fn diag(file: &str, line: u32, column: u32, message: impl Into<String>) -> Diagnostic {
    Diagnostic { file: file.to_string(), line, column, message: message.into() }
}

/// Where each file starts in the assembled source (0-based line numbers).
struct Regions {
    field: u32,
    mesh: u32,
    engine: u32,
    field_is_default: bool,
}

fn lines(s: &str) -> u32 {
    s.matches('\n').count() as u32
}

fn strip_entry(rows: u32) -> String {
    format!(
        r#"
const APPARITION_ROWS: u32 = {rows}u;
var<workgroup> apparition_path: array<vec4f, {rows}>;
@compute @workgroup_size({rows})
fn apparition_strip(@builtin(workgroup_id) apparition_group: vec3u, @builtin(local_invocation_index) apparition_row: u32) {{
    let k = apparition_group.x;
    let row = apparition_row;
    let t = f32(row) / f32(APPARITION_ROWS - 1u);
    // PANEL_DISPATCH
    let s = weave(k, t);
    let ok = all(abs(s.position) < vec3f(1000.0)) && abs(s.radius) < 10.0;
    let p = select(vec3f(0.0), s.position, ok);
    apparition_path[row] = vec4f(p, select(0.0, clamp(s.radius, 0.0, 2.0), ok));
    workgroupBarrier();
    let ahead = apparition_path[min(row + 1u, APPARITION_ROWS - 1u)].xyz;
    let behind = apparition_path[max(row, 1u) - 1u].xyz;
    let span = ahead - behind;
    let tangent = select(vec3f(0.0, 1.0, 0.0), normalize(span), length(span) > 1e-7);
    let up = select(vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 0.0), abs(tangent.z) > 0.96);
    let side = normalize(cross(tangent, up));
    let binormal = cross(tangent, side);
    let thin = 1.0 - 0.92 * clamp(select(0.0, s.flatness, ok), 0.0, 1.0);
    let radius = apparition_path[row].w;
    let lanes = max(u.lanes, 3u);
    let glow = select(vec3f(0.0), s.emission, ok && all(abs(s.emission) < vec3f(1e4)));
    let lane_count = f32(max(u.lanes, 3u) - 1u);
    for (var j = 0u; j < lanes; j++) {{
        let a = f32(j) * TAU / f32(lanes - 1u);
        let offset = side * cos(a) + binormal * (sin(a) * thin);
        var n = normalize(side * (cos(a) * thin) + binormal * sin(a));
        // Polar strips are circular but their normals turn toward each pole.
        // Keep the normal of every existing tube and foil unchanged.
        let nucleus = s.flatness <= -3.0 && s.flatness >= -4.0;
        if (s.flatness == -2.0 || nucleus) {{
            n = n * sin(PI * t) - tangent * cos(PI * t);
        }}
        let uv = vec2f(f32(j) / lane_count, t);
        let at = p + offset * radius;
        // Reserved polar UV tag. The low half carries the core radius.
        var packed = apparition_uv(uv);
        if (nucleus) {{ packed = 0xd8000000u | apparition_half(0.1+0.55*(-s.flatness-3.0)); }}
        apparition_vertices[(k * APPARITION_ROWS + row) * lanes + j] = Vertex(at, packed, n, apparition_shade(at, n, uv, glow));
    }}
}}
"#
    )
}

const BLOCKS_ENTRY: &str = r#"
@compute @workgroup_size(64)
fn apparition_blocks(@builtin(global_invocation_id) apparition_id: vec3u) {
    let k = apparition_id.x;
    if (k >= u.stripCount) { return; }
    let b = block(k);
    let ok = all(abs(b.center) < vec3f(1000.0)) && all(abs(b.size) < vec3f(100.0)) && all(abs(b.rotation) < vec3f(10000.0));
    let half = select(vec3f(0.0), abs(b.size) * 0.5, ok);
    let c = select(vec3f(0.0), b.center, ok);
    let r = select(vec3f(0.0), b.rotation, ok);
    let glow = select(vec3f(0.0), b.emission, ok && all(abs(b.emission) < vec3f(1e4)));
    // PRISM_DISPATCH
    apparition_box(k, c, half, r, glow, mat3x3f(vec3f(1.,0.,0.), vec3f(0.,1.,0.), vec3f(0.,0.,1.)));
}
fn apparition_box(k:u32, c:vec3f, half:vec3f, r:vec3f, glow:vec3f, basis:mat3x3f) {
    for (var f = 0u; f < 6u; f++) {
        let axis = f / 2u;
        let sgn = select(-1.0, 1.0, f % 2u == 1u);
        let n = vec3f(select(0.0, sgn, axis == 0u), select(0.0, sgn, axis == 1u), select(0.0, sgn, axis == 2u));
        let ta = vec3f(select(0.0, 1.0, axis == 2u), select(0.0, 1.0, axis == 0u), select(0.0, 1.0, axis == 1u));
        let tb = cross(n, ta);
        for (var q = 0u; q < 4u; q++) {
            let s = vec2f(select(-1.0, 1.0, (q & 1u) == 1u), select(-1.0, 1.0, (q & 2u) == 2u));
            let local = (n + ta * s.x + tb * s.y) * half;
            let at = c + rot3(basis * local, r);
            let uv = s * 0.5 + 0.5;
            apparition_vertices[k * 24u + f * 4u + q] = Vertex(at, apparition_uv(uv), rot3(basis * n, r), apparition_shade(at, rot3(basis * n, r), uv, glow));
        }
    }
}
"#;

/// The surface-nets entry: cell `k` of an `res`³ grid (res in the low byte of
/// `steps`, the half extent in cm above it) writes its vertex and the quads
/// of its three lower edges (degenerate where the field keeps its sign).
fn sdf_entry(steps: u32) -> String {
    let res = (steps & 0xff).clamp(8, 96);
    let extent = ((steps >> 8).clamp(20, 600)) as f32 / 100.0;
    format!(
        r#"
const APPARITION_RES: u32 = {res}u;
const APPARITION_EXTENT: f32 = {extent:.3};
@group(0) @binding(2) var<storage, read_write> apparition_indices: array<u32>;
fn apparition_grid(c: vec3u) -> vec3f {{
    return vec3f(0.0, 0.9, 0.0) + (vec3f(c) / f32(APPARITION_RES) * 2.0 - 1.0) * APPARITION_EXTENT;
}}
fn apparition_cell(x: i32, y: i32, z: i32) -> u32 {{
    let r = i32(APPARITION_RES);
    let q = clamp(vec3i(x, y, z), vec3i(0), vec3i(r - 1));
    return u32(q.x + q.y * r + q.z * r * r);
}}
@compute @workgroup_size(64)
fn apparition_sdf(@builtin(global_invocation_id) apparition_id: vec3u) {{
    let r = APPARITION_RES;
    let k = apparition_id.x;
    if (k >= r * r * r) {{ return; }}
    let c = vec3u(k % r, (k / r) % r, k / (r * r));
    var d: array<f32, 8>;
    for (var q = 0u; q < 8u; q++) {{
        let o = vec3u(q & 1u, (q >> 1u) & 1u, (q >> 2u) & 1u);
        let v = apparitionField(apparition_grid(c + o), u.core);
        d[q] = select(1e3, v, abs(v) < 1e6);
    }}
    // The vertex: the mean of the cell's edge crossings.
    var sum = vec3f(0.0);
    var hits = 0.0;
    for (var e = 0u; e < 12u; e++) {{
        let axis = e / 4u;
        let w = e % 4u;
        var a = 0u;
        if (axis == 0u) {{ a = (w & 1u) * 2u + (w >> 1u) * 4u; }}
        if (axis == 1u) {{ a = (w & 1u) + (w >> 1u) * 4u; }}
        if (axis == 2u) {{ a = (w & 1u) + (w >> 1u) * 2u; }}
        let b = a + select(select(4u, 2u, axis == 1u), 1u, axis == 0u);
        if ((d[a] < 0.0) != (d[b] < 0.0)) {{
            let t = clamp(d[a] / (d[a] - d[b]), 0.0, 1.0);
            let pa = vec3f(f32(a & 1u), f32((a >> 1u) & 1u), f32((a >> 2u) & 1u));
            let pb = vec3f(f32(b & 1u), f32((b >> 1u) & 1u), f32((b >> 2u) & 1u));
            sum += mix(pa, pb, t);
            hits += 1.0;
        }}
    }}
    let cellSize = 2.0 * APPARITION_EXTENT / f32(r);
    let local = select(vec3f(0.5), sum / max(hits, 1.0), hits > 0.0);
    let p = apparition_grid(c) + local * cellSize;
    let h = cellSize * 0.5;
    let g = vec3f(
        apparitionField(p + vec3f(h, 0.0, 0.0), u.core) - apparitionField(p - vec3f(h, 0.0, 0.0), u.core),
        apparitionField(p + vec3f(0.0, h, 0.0), u.core) - apparitionField(p - vec3f(0.0, h, 0.0), u.core),
        apparitionField(p + vec3f(0.0, 0.0, h), u.core) - apparitionField(p - vec3f(0.0, 0.0, h), u.core));
    let n = select(vec3f(0.0, 1.0, 0.0), normalize(g), length(g) > 1e-7);
    let uv = vec2f(p.x, p.z) * 0.5 + 0.5;
    apparition_vertices[k] = Vertex(p, apparition_uv(uv), n, apparition_shade(p, n, uv, vec3f(0.0)));
    // Quads on the three edges from this cell's lower corner.
    let x = i32(c.x);
    let y = i32(c.y);
    let z = i32(c.z);
    for (var axis = 0u; axis < 3u; axis++) {{
        let far = select(select(4u, 2u, axis == 1u), 1u, axis == 0u);
        var ok = (d[0] < 0.0) != (d[far] < 0.0);
        var q0 = k;
        var q1 = k;
        var q2 = k;
        var q3 = k;
        if (axis == 0u) {{
            ok = ok && y > 0 && z > 0;
            q1 = apparition_cell(x, y - 1, z); q2 = apparition_cell(x, y - 1, z - 1); q3 = apparition_cell(x, y, z - 1);
        }} else if (axis == 1u) {{
            ok = ok && z > 0 && x > 0;
            q1 = apparition_cell(x, y, z - 1); q2 = apparition_cell(x - 1, y, z - 1); q3 = apparition_cell(x - 1, y, z);
        }} else {{
            ok = ok && x > 0 && y > 0;
            q1 = apparition_cell(x - 1, y, z); q2 = apparition_cell(x - 1, y - 1, z); q3 = apparition_cell(x, y - 1, z);
        }}
        let base = (k * 3u + axis) * 6u;
        let flip = d[0] > 0.0;
        let a1 = select(q1, q3, flip);
        let a3 = select(q3, q1, flip);
        apparition_indices[base] = select(0u, q0, ok);
        apparition_indices[base + 1u] = select(0u, a1, ok);
        apparition_indices[base + 2u] = select(0u, q2, ok);
        apparition_indices[base + 3u] = select(0u, q0, ok);
        apparition_indices[base + 4u] = select(0u, q2, ok);
        apparition_indices[base + 5u] = select(0u, a3, ok);
    }}
}}
"#
    )
}

/// The simulation's state and entry. The state struct and `peer` come before
/// the bundle's code (it uses them); the entry after.
pub(crate) const SIM_HEAD: &str = r#"
struct Particle { pos: vec3f, life: f32, vel: vec3f, size: f32, color: vec3f, seed: f32, data: vec4f };
@group(0) @binding(3) var<storage, read> apparition_prev: array<Particle>;
@group(0) @binding(4) var<storage, read_write> apparition_next: array<Particle>;
fn peer(j: u32) -> Particle { return apparition_prev[min(j, max(u.stripCount, 1u) - 1u)]; }
"#;
const SIM_ENTRY: &str = r#"
@compute @workgroup_size(64)
fn apparition_sim(@builtin(global_invocation_id) apparition_id: vec3u) {
    let k = apparition_id.x;
    if (k >= u.stripCount) { return; }
    var p: Particle;
    if (u.frame <= 2u) { p = spawn(k); } else { p = step(k, apparition_prev[k]); }
    let ok = all(abs(p.pos) < vec3f(100.0)) && all(abs(p.vel) < vec3f(1000.0)) && abs(p.size) < 10.0;
    if (!ok) { p = spawn(k); }
    apparition_next[k] = p;
    let half = vec3f(abs(p.size) * 0.5) * vec3f(0.6, 0.6, 1.8);
    let dir = select(vec3f(0.0, 0.0, 1.0), normalize(p.vel), length(p.vel) > 1e-5);
    let yaw = atan2(dir.x, dir.z);
    let pitch = -asin(clamp(dir.y, -1.0, 1.0));
    let r = vec3f(pitch, yaw, 0.0);
    let glow = clamp(p.color, vec3f(0.0), vec3f(1e3));
    for (var f = 0u; f < 6u; f++) {
        let axis = f / 2u;
        let sgn = select(-1.0, 1.0, f % 2u == 1u);
        let n = vec3f(select(0.0, sgn, axis == 0u), select(0.0, sgn, axis == 1u), select(0.0, sgn, axis == 2u));
        let ta = vec3f(select(0.0, 1.0, axis == 2u), select(0.0, 1.0, axis == 0u), select(0.0, 1.0, axis == 1u));
        let tb = cross(n, ta);
        for (var q = 0u; q < 4u; q++) {
            let s = vec2f(select(-1.0, 1.0, (q & 1u) == 1u), select(-1.0, 1.0, (q & 2u) == 2u));
            let at = p.pos + rot3((n + ta * s.x + tb * s.y) * half, r);
            let uv = s * 0.5 + 0.5;
            apparition_vertices[k * 24u + f * 4u + q] = Vertex(at, apparition_uv(uv), rot3(n, r), apparition_shade(at, rot3(n, r), uv, glow));
        }
    }
}
"#;

/// The assembled module text and where the bundle's files sit in it.
fn assemble(mesh: &str, field: &str, kind: MeshKind, steps: u32) -> (String, Regions) {
    let mut source = String::with_capacity(PRELUDE.len() + GLASS_CORE.len() + mesh.len() + field.len() + 4096);
    source.push_str(PRELUDE);
    source.push('\n');
    source.push_str(GLASS_CORE);
    source.push('\n');
    // Other meshes of a system with a simulation compile its functions too.
    if kind == MeshKind::Sim || mesh.contains("Particle") {
        source.push_str(SIM_HEAD);
    }
    let field_is_default = field.trim().is_empty();
    let field_line = lines(&source);
    source.push_str(if field_is_default { DEFAULT_FIELD } else { field });
    source.push('\n');
    let mesh_line = lines(&source);
    source.push_str(mesh);
    source.push('\n');
    let engine_line = lines(&source);
    // A mesh may shade itself: `fn surface(p, n, uv, glow) -> vec3f` sets each
    // vertex's glow and turns on its uvs. Without it, uvs stay 0 (as before).
    // Half floats by hand (pack2x16float needs a capability not every device has).
    source.push_str("fn apparition_half(x: f32) -> u32 { let b = bitcast<u32>(clamp(x, -60000.0, 60000.0)); let s = (b >> 16u) & 0x8000u; let e = i32((b >> 23u) & 0xffu) - 112; if (e <= 0) { return s; } return s | (u32(min(e, 30)) << 10u) | ((b >> 13u) & 0x3ffu); }\n");
    if has_function(mesh, "surface") {
        source.push_str("fn apparition_uv(uv: vec2f) -> u32 { return apparition_half(uv.x) | (apparition_half(uv.y) << 16u); }\n");
        source.push_str("fn apparition_shade(p: vec3f, n: vec3f, uv: vec2f, glow: vec3f) -> u32 { let c = surface(p, n, uv, glow); return packColor(select(glow, c, all(abs(c) < vec3f(1e4)))); }\n");
    } else {
        source.push_str("fn apparition_uv(uv: vec2f) -> u32 { return 0u; }\n");
        source.push_str("fn apparition_shade(p: vec3f, n: vec3f, uv: vec2f, glow: vec3f) -> u32 { return packColor(glow); }\n");
    }
    match kind {
        MeshKind::Strip if has_function(mesh, "panelPoint") && has_function(mesh, "hasPanel") => {
            source.push_str(&strip_entry(steps + 1).replace("// PANEL_DISPATCH", include_str!("panel.wgsl")));
        }
        MeshKind::Strip => source.push_str(&strip_entry(steps + 1)),
        MeshKind::Blocks if has_function(mesh, "prismProfile") => {
            source.push_str(include_str!("prism.wgsl"));
            source.push_str(&BLOCKS_ENTRY.replace("// PRISM_DISPATCH", r#"
    let profile = prismProfile(k);
    if (profile.x >= 3. && all(abs(profile) < vec2f(100.))) {
        apparition_prism(k, profile, c, half, r, glow);
        return;
    }"#));
        }
        MeshKind::Blocks => source.push_str(BLOCKS_ENTRY),
        MeshKind::Sdf => source.push_str(&sdf_entry(steps)),
        MeshKind::Sim => source.push_str(SIM_ENTRY),
    }
    (source, Regions { field: field_line, mesh: mesh_line, engine: engine_line, field_is_default })
}

/// A line (1-based) of the assembled source, as a place in the bundle.
fn locate(regions: &Regions, line: u32) -> (&'static str, u32) {
    let zero = line.saturating_sub(1);
    if zero >= regions.engine {
        ("engine", 0)
    } else if zero >= regions.mesh {
        ("mesh.wgsl", zero - regions.mesh + 1)
    } else if zero >= regions.field && !regions.field_is_default {
        ("field.wgsl", zero - regions.field + 1)
    } else {
        ("prelude", 0)
    }
}

/// Comments blanked out, line breaks and offsets kept.
fn without_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    let mut depth = 0usize;
    while i < bytes.len() {
        let two = (bytes[i], bytes.get(i + 1).copied().unwrap_or(0));
        if depth > 0 {
            if two == (b'*', b'/') {
                depth -= 1;
                out.extend_from_slice(b"  ");
                i += 2;
            } else if two == (b'/', b'*') {
                depth += 1;
                out.extend_from_slice(b"  ");
                i += 2;
            } else {
                out.push(if bytes[i] == b'\n' { b'\n' } else { b' ' });
                i += 1;
            }
        } else if two == (b'/', b'/') {
            while i < bytes.len() && bytes[i] != b'\n' {
                out.push(b' ');
                i += 1;
            }
        } else if two == (b'/', b'*') {
            depth = 1;
            out.extend_from_slice(b"  ");
            i += 2;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_default()
}

fn line_col(src: &str, offset: usize) -> (u32, u32) {
    let before = &src[..offset.min(src.len())];
    let line = lines(before) + 1;
    let column = before.rfind('\n').map_or(before.chars().count(), |nl| before[nl + 1..].chars().count()) + 1;
    (line, column as u32)
}

fn is_ident(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Offsets of `word` as a whole identifier.
fn find_word(src: &str, word: &str) -> Vec<usize> {
    let bytes = src.as_bytes();
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(at) = src[from..].find(word) {
        let start = from + at;
        let end = start + word.len();
        let before = start == 0 || !is_ident(bytes[start - 1]);
        let after = end >= bytes.len() || !is_ident(bytes[end]);
        if before && after {
            out.push(start);
        }
        from = end;
    }
    out
}

fn matching(bytes: &[u8], open: usize, l: u8, r: u8) -> Option<usize> {
    let mut depth = 0i32;
    for (i, &b) in bytes.iter().enumerate().skip(open) {
        if b == l {
            depth += 1;
        } else if b == r {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
        }
    }
    None
}

/// The literal bound of a `for` condition such as `i < 64` or `j <= 7u`.
fn loop_bound(condition: &str) -> Option<u64> {
    let c = condition.trim();
    let (op, at) = ["<=", "<"].iter().find_map(|op| c.find(op).map(|at| (*op, at)))?;
    let left = c[..at].trim();
    let right = c[at + op.len()..].trim().trim_end_matches(['u', 'i']);
    if left.is_empty() || !left.bytes().all(is_ident) || left.as_bytes()[0].is_ascii_digit() {
        return None;
    }
    let n: u64 = right.parse().ok()?;
    Some(if op == "<=" { n + 1 } else { n })
}

/// The lexical rules for one of the bundle's files.
pub(crate) fn lint(file: &str, text: &str) -> Vec<Diagnostic> {
    let mut out = Vec::new();
    if text.len() > MAX_SOURCE_BYTES {
        out.push(diag(file, 0, 0, format!("is {} KB; the limit is {} KB", text.len() / 1024, MAX_SOURCE_BYTES / 1024)));
        return out;
    }
    let src = without_comments(text);
    let bytes = src.as_bytes();
    let at = |offset: usize, message: String| {
        let (line, column) = line_col(&src, offset);
        diag(file, line, column, message)
    };
    for (needle, why) in [
        ("@group", "declares a binding; the engine provides `u` and the vertex buffer"),
        ("@binding", "declares a binding; the engine provides `u` and the vertex buffer"),
        ("@compute", "declares an entry point; write weave() or block() and the engine calls it"),
        ("@vertex", "declares an entry point; write weave() or block() and the engine calls it"),
        ("@fragment", "declares an entry point; write weave() or block() and the engine calls it"),
        ("@workgroup_size", "declares an entry point; write weave() or block() and the engine calls it"),
        ("var<storage", "declares a buffer; kernels only read `u` and return points"),
        ("var<uniform", "declares a buffer; kernels only read `u` and return points"),
        ("var<workgroup", "uses workgroup memory, which the engine owns"),
    ] {
        if let Some(offset) = src.find(needle) {
            out.push(at(offset, format!("`{needle}` is not allowed: it {why}")));
        }
    }
    for word in ["loop", "while", "enable", "requires", "diagnostic", "override", "atomic", "textureStore", "workgroupBarrier", "storageBarrier"] {
        if let Some(&offset) = find_word(&src, word).first() {
            let why = if word == "loop" || word == "while" {
                "loops must be `for` loops with a fixed bound, such as `for (var i = 0; i < 16; i++)`"
            } else {
                "kernels may not use it"
            };
            out.push(at(offset, format!("`{word}` is not allowed: {why}")));
        }
    }
    let reserved = "apparition_";
    if let Some(offset) = src.match_indices(reserved).map(|(i, _)| i).find(|&i| i == 0 || !is_ident(bytes[i - 1])) {
        out.push(at(offset, format!("names starting with `{reserved}` belong to the engine")));
    }
    // Every for loop: a literal bound, and nested work under the cap.
    struct Loop {
        header: usize,
        body: (usize, usize),
        bound: u64,
    }
    let mut loops: Vec<Loop> = Vec::new();
    for start in find_word(&src, "for") {
        let Some(open) = src[start..].find('(').map(|i| start + i) else { continue };
        if !src[start + 3..open].trim().is_empty() {
            continue;
        }
        let Some(close) = matching(bytes, open, b'(', b')') else {
            out.push(at(start, "this `for` loop has no closing parenthesis".into()));
            continue;
        };
        let parts: Vec<&str> = src[open + 1..close].split(';').collect();
        let bound = parts.get(1).and_then(|c| loop_bound(c));
        let Some(bound) = bound else {
            out.push(at(start, "a `for` loop must count to a number written in the code, such as `i < 32`".into()));
            continue;
        };
        if bound > MAX_LOOP_BOUND {
            out.push(at(start, format!("this loop runs {bound} times; the limit is {MAX_LOOP_BOUND}")));
            continue;
        }
        let body_open = src[close..].find('{').map(|i| close + i);
        let body_close = body_open.and_then(|o| matching(bytes, o, b'{', b'}'));
        if let (Some(o), Some(c)) = (body_open, body_close) {
            loops.push(Loop { header: start, body: (o, c), bound });
        }
    }
    for l in &loops {
        let work: u64 = loops
            .iter()
            .filter(|outer| outer.body.0 < l.header && l.header < outer.body.1)
            .map(|outer| outer.bound)
            .product::<u64>()
            * l.bound;
        if work > MAX_LOOP_WORK {
            out.push(at(l.header, format!("nested loops run {work} times per point; keep it under {MAX_LOOP_WORK}")));
        }
    }
    out
}

fn has_function(src: &str, name: &str) -> bool {
    let clean = without_comments(src);
    find_word(&clean, name).into_iter().any(|at| clean[..at].trim_end().ends_with("fn"))
}

/// The bundle's WGSL as one validated module for a mesh of this kind, or
/// what is wrong with it, in the bundle's own files.
pub(crate) fn check(mesh: &str, field: &str, kind: MeshKind, steps: u32) -> Result<String, Vec<Diagnostic>> {
    let mut problems = lint("mesh.wgsl", mesh);
    problems.extend(lint("field.wgsl", field));
    if let Some(f) = kind.function() {
        if !has_function(mesh, f) || (kind == MeshKind::Sim && !has_function(mesh, "spawn")) {
            problems.push(diag("mesh.wgsl", 0, 0, format!("must define `{}`", kind.signature())));
        }
    } else if field.trim().is_empty() {
        problems.push(diag("field.wgsl", 0, 0, "an SDF surface needs a field: define `fn apparitionField(v: vec3f, core: vec4f) -> f32`"));
    }
    if !field.trim().is_empty() && !has_function(field, "apparitionField") {
        problems.push(diag("field.wgsl", 0, 0, "must define `fn apparitionField(v: vec3f, core: vec4f) -> f32`"));
    }
    if !problems.is_empty() {
        return Err(problems);
    }
    let (source, regions) = assemble(mesh, field, kind, steps);
    let module = match naga::front::wgsl::parse_str(&source) {
        Ok(module) => module,
        Err(e) => {
            let place = best_place(&regions, e.labels().map(|(span, _)| span.location(&source)));
            let detail: Vec<String> = e.labels().map(|(_, l)| l.to_string()).filter(|l| !l.is_empty()).collect();
            let message = if detail.is_empty() { e.message().to_string() } else { format!("{} ({})", e.message(), detail.join("; ")) };
            return Err(vec![place_diag(&regions, place, message, kind)]);
        }
    };
    let flags = naga::valid::ValidationFlags::all();
    if let Err(e) = naga::valid::Validator::new(flags, naga::valid::Capabilities::empty()).validate(&module) {
        let place = best_place(&regions, e.spans().map(|(span, _)| span.location(&source)));
        let mut message = e.as_inner().to_string();
        let mut cause = std::error::Error::source(e.as_inner());
        while let Some(c) = cause {
            message.push_str(": ");
            message.push_str(&c.to_string());
            cause = c.source();
        }
        return Err(vec![place_diag(&regions, place, message, kind)]);
    }
    Ok(source)
}

/// The first place in the bundle's own files, else the first place at all.
fn best_place(regions: &Regions, places: impl Iterator<Item = naga::SourceLocation>) -> Option<(u32, u32)> {
    let places: Vec<(u32, u32)> = places.map(|p| (p.line_number, p.line_position)).collect();
    places.iter().copied().find(|&(line, _)| matches!(locate(regions, line).0, "mesh.wgsl" | "field.wgsl")).or(places.first().copied())
}

fn place_diag(regions: &Regions, place: Option<(u32, u32)>, message: String, kind: MeshKind) -> Diagnostic {
    match place {
        Some((line, column)) => match locate(regions, line) {
            ("engine", _) => diag("mesh.wgsl", 0, 0, format!("`{}` does not fit the engine: {message}", kind.signature())),
            ("prelude", _) => diag("mesh.wgsl", 0, 0, format!("clashes with a name the engine defines: {message}")),
            (file, line) => diag(file, line, column, message),
        },
        None => diag("mesh.wgsl", 0, 0, message),
    }
}
