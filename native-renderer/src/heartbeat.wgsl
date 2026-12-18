struct Uniforms {
  resolution: vec2<f32>,
  time: f32,
  command_phase: f32,
  layer_count: f32,
  frame_count: f32,
  // Master output gate: 1.0 normal, 0.0 blackout. Applied to the final
  // composite so blackout kills the real output, not just the editor's
  // DOM preview overlay.
  output_gate: f32,
  // Number of composite-stage effects in `post` (0..8).
  post_count: f32,
  audio0: vec4<f32>, // level, bass, mid, treble
  audio1: vec4<f32>, // high, beat, beat phase, bpm
  audio2: vec4<f32>, // centroid, kick, snare, active
  // Composite-stage effects, applied to the blended frame: composition
  // effects first, then macro effect bundles. Each entry is the same
  // [op, amount, _, mix] descriptor apply_native_effect() takes for layer
  // effects; `mix` carries the macro's wet/dry knob (1.0 for composition
  // effects, which are always fully wet).
  post: array<vec4<f32>, 8>,
  // Output stage, mirroring the WebGL output quad + overlay:
  //   out0 = crop (x, y, width, height) in source UV
  //   out1 = (rotation quarter-turns, brightness, contrast, gamma)
  //   edge = edge-blend widths (left, right, top, bottom) as UV fractions
  //   dome0 = (enabled, mode, fov radians, rotation radians)
  //   dome1 = (tilt radians, offset x, offset y, curvature)
  //   dome2 = (truncation, edge-blend gamma, slice mode, _)
  //   edge_gamma = per-edge blend gamma (left, right, top, bottom)
  //   black_level = projector black-level lift (r, g, b, feather)
  // Slice mode selects the multi-projector grade used by blendRenderer —
  // linear-light working space, inverse gamma, Bourke blend curve and
  // black-level lift — instead of the single-output grade.
  out0: vec4<f32>,
  out1: vec4<f32>,
  edge: vec4<f32>,
  dome0: vec4<f32>,
  dome1: vec4<f32>,
  dome2: vec4<f32>,
  edge_gamma: vec4<f32>,
  black_level: vec4<f32>,
  // Output-side geometry warp, run in two stages so a keystoned projector
  // can sit under a master warp exactly as the WebGL two-pass path does:
  //   swarp  = per-slice screen warp   (mode 0 rect, 1 corners, 2 mesh)
  //   mwarp  = master warp             (mode 0 off,  3 corners+mesh)
  // Each block is (mode, rows, cols, bezier) with its corner quad in c0/c1 as
  // (TL.xy, TR.xy) and (BR.xy, BL.xy), and its control points packed two
  // per vec4 in the matching mesh array (row-major, up to 16x16).
  projector_calibration: array<vec4<f32>, 5>,
  swarp: vec4<f32>,
  swarp_c0: vec4<f32>,
  swarp_c1: vec4<f32>,
  mwarp: vec4<f32>,
  mwarp_c0: vec4<f32>,
  mwarp_c1: vec4<f32>,
  swarp_mesh: array<vec4<f32>, 128>,
  mwarp_mesh: array<vec4<f32>, 128>,
  // Per-screen polygon masks, cut from the projector's frame after the
  // crop and warp have been resolved (slice mode only):
  //   smask        = (mask count, keep count, alpha output, _)
  //                  alpha output (z > 0.5) is set only by the recording
  //                  target pass: fs_main then returns straight colour and
  //                  the blended layers' coverage instead of an opaque frame.
  //   smask_info   = per mask (point start, point count, feather, invert)
  //   smask_bounds = per mask vertex bounds (x0, y0, x1, y1), padded
  //   smask_pts    = vertices in screen UV, two per vec4, up to 8 x 128
  //                  (curved edges arrive already cut into polylines)
  smask: vec4<f32>,
  smask_info: array<vec4<f32>, 8>,
  smask_bounds: array<vec4<f32>, 8>,
  smask_pts: array<vec4<f32>, 512>,
  // Bezier tangents of the screen and master meshes, two vec4 per point
  // exactly like LayerData.mesh_tangents. Read only while swarp.w / mwarp.w
  // is 1, so a tangent-free mesh keeps its straight bilinear cells.
  swarp_tangents: array<vec4<f32>, 512>,
  mwarp_tangents: array<vec4<f32>, 512>,
  // Beat clock (beat position, bpm, _, _): the editor's launch clock, run on
  // the render clock between anchors. Drives beat-synced Edge Effects.
  clock: vec4<f32>,
  // Flux, played from a paired phone, applied by the output stage:
  //   flux0 = (x, y, energy, wet amount; 0 = off)
  //   flux1 = (beat lock, blend mode, screen count, module bits)
  // Module bits follow FLUX_MODULES in flux.ts: Liquid, Fold, Prism, Echo,
  // Solar, Slice, Tile, Tunnel, Pixel, Glitch, Ink, Pulse.
  //   flux_regions = each screen's box in composition UV (x0, y0, x1, y1),
  //   y up; Flux plays inside each one on its own. None = the whole frame.
  //   x0 carries a group tag in its whole part (x0 + 2 * tag): screens that
  //   share a tag above 0 play Flux across the box around all of them.
  flux0: vec4<f32>,
  flux1: vec4<f32>,
  flux_regions: array<vec4<f32>, 16>,
  // How the canvas lies on the dome, for the dome output (dome0 on):
  //   dome3 = (canvas kind: 0 flat view, 1 panorama, 2 domemaster;
  //            panorama bottom elevation, panorama top elevation,
  //            panorama span around; radians)
  //   dome4 = (flat: horizontal view angle, domemaster: its fisheye angle
  //            (radians); dome grid strength 0..1; full-circle panorama
  //            seam blend, a fraction of the canvas width; _)
  //   dlayer = layers placed on the dome: (drawn in their own pass, lens,
  //            dome angle radians, _). See fs_main's dome pass.
  dome3: vec4<f32>,
  dome4: vec4<f32>,
  dlayer: vec4<f32>,
  // The view from inside the dome (fs_output only, the editor's Inside
  // view): (on, look azimuth, look elevation, tangent of half the vertical
  // field of view), radians; dview1 = (eye pulled back from the center
  // toward the back of the room 0..1, room drawn 0/1, _, _).
  dview: vec4<f32>,
  dview1: vec4<f32>,
  // This Screen as one projector of a dome rig (dome_projector_view):
  //   dproj0 = (on, its index in the rig, projectors in the rig, blend width)
  //   dproj1 = (blend gamma, _, _, _)
  //   dprojs = per projector, four vec4: (lens position, tangent of half
  //            the frame across), (right, tangent of half the frame up),
  //            (up, lens shift as a tangent), (forward, _). Dome frame.
  dproj0: vec4<f32>,
  dproj1: vec4<f32>,
  dprojs: array<vec4<f32>, 32>,
}

@group(0) @binding(0)
var<uniform> u: Uniforms;

struct GhostAudioUniforms {
  audio0: vec4<f32>,
  audio1: vec4<f32>,
  audio2: vec4<f32>,
}

fn ghost_audio_from_vecs(audio0: vec4<f32>, audio1: vec4<f32>, audio2: vec4<f32>) -> GhostAudioUniforms {
  return GhostAudioUniforms(audio0, audio1, audio2);
}

fn ghost_audio_scene() -> GhostAudioUniforms {
  return ghost_audio_from_vecs(u.audio0, u.audio1, u.audio2);
}

fn ghost_audio_active(audio: GhostAudioUniforms) -> f32 {
  return clamp(audio.audio2.w, 0.0, 1.0);
}

fn ghost_audio_raw_level(audio: GhostAudioUniforms) -> f32 { return audio.audio0.x; }
fn ghost_audio_raw_bass(audio: GhostAudioUniforms) -> f32 { return audio.audio0.y; }
fn ghost_audio_raw_mid(audio: GhostAudioUniforms) -> f32 { return audio.audio0.z; }
fn ghost_audio_raw_treble(audio: GhostAudioUniforms) -> f32 { return audio.audio0.w; }
fn ghost_audio_raw_high(audio: GhostAudioUniforms) -> f32 { return audio.audio1.x; }
fn ghost_audio_raw_beat(audio: GhostAudioUniforms) -> f32 { return audio.audio1.y; }
fn ghost_audio_beat_phase(audio: GhostAudioUniforms) -> f32 { return audio.audio1.z; }
fn ghost_audio_bpm(audio: GhostAudioUniforms) -> f32 { return audio.audio1.w; }
fn ghost_audio_raw_centroid(audio: GhostAudioUniforms) -> f32 { return audio.audio2.x; }
fn ghost_audio_raw_kick(audio: GhostAudioUniforms) -> f32 { return audio.audio2.y; }
fn ghost_audio_raw_snare(audio: GhostAudioUniforms) -> f32 { return audio.audio2.z; }

fn ghost_audio_level(audio: GhostAudioUniforms) -> f32 { return ghost_audio_raw_level(audio) * ghost_audio_active(audio); }
fn ghost_audio_bass(audio: GhostAudioUniforms) -> f32 { return ghost_audio_raw_bass(audio) * ghost_audio_active(audio); }
fn ghost_audio_mid(audio: GhostAudioUniforms) -> f32 { return ghost_audio_raw_mid(audio) * ghost_audio_active(audio); }
fn ghost_audio_treble(audio: GhostAudioUniforms) -> f32 { return ghost_audio_raw_treble(audio) * ghost_audio_active(audio); }
fn ghost_audio_high(audio: GhostAudioUniforms) -> f32 { return ghost_audio_raw_high(audio) * ghost_audio_active(audio); }
fn ghost_audio_beat(audio: GhostAudioUniforms) -> f32 { return ghost_audio_raw_beat(audio) * ghost_audio_active(audio); }
fn ghost_audio_centroid(audio: GhostAudioUniforms) -> f32 { return ghost_audio_raw_centroid(audio) * ghost_audio_active(audio); }
fn ghost_audio_kick(audio: GhostAudioUniforms) -> f32 { return ghost_audio_raw_kick(audio) * ghost_audio_active(audio); }
fn ghost_audio_snare(audio: GhostAudioUniforms) -> f32 { return ghost_audio_raw_snare(audio) * ghost_audio_active(audio); }

fn ghost_audio_band_drive(bass: f32, mid: f32, treble: f32, weights: vec3<f32>) -> f32 {
  return clamp(dot(vec3<f32>(bass, mid, treble), weights), 0.0, 1.0);
}

fn ghost_audio_uniform_band_drive(audio: GhostAudioUniforms, weights: vec3<f32>) -> f32 {
  return ghost_audio_band_drive(
    ghost_audio_bass(audio),
    ghost_audio_mid(audio),
    ghost_audio_treble(audio),
    weights,
  );
}

fn ghost_audio_soft_gate(x: f32, threshold: f32, softness: f32) -> f32 {
  return smoothstep(threshold - softness, threshold + softness, x);
}

fn ghost_audio_pulse(phase: f32, width: f32) -> f32 {
  let p = abs(fract(phase) * 2.0 - 1.0);
  return 1.0 - smoothstep(0.0, max(width, 1e-4), p);
}

// One layer's core record (main.rs LayerCoreGpu, 240 bytes): what every
// layer has. What only some layers use (a shape, effects, a mask, a mesh,
// Edge Effects) lives in `layer_pool` records, read through pool_*().
struct LayerData {
  // Conservative canvas-UV rectangle the layer can affect (see
  // layer_cull_bounds in main.rs); tested first in the composite loop.
  cull: vec4<f32>,
  p0: vec4<f32>,
  p1: vec4<f32>,
  color: vec4<f32>,
  info: vec4<f32>,
  style: vec4<f32>,
  uv0: vec4<f32>,
  uv1: vec4<f32>,
  source_rect: vec4<f32>,
  fast_flags: vec4<u32>,
  // (r, g, b) colour multiplier (Screen FX colour chases; white leaves the
  // layer be), w the content alpha folded into color.a (see fs_main).
  tint: vec4<f32>,
  // Placed on the dome (fast_flags.z): (azimuth, elevation, tangent of half
  // the angular width, roll), radians. See dome_place_uv.
  dome: vec4<f32>,
  // x = edge-effect seed; y = strength of the layer's own colour when it has
  // no source (1.0 for a colour layer, 0.56 for an empty layer's placeholder).
  edge_extra: vec4<f32>,
  // Where the layer's pool records start in `layer_pool` (vec4 index):
  // (shape, effects, mask, mesh); pool2.x Edge Effects. 0 is an all-zero
  // record, which every layer without that data points at.
  pool: vec4<u32>,
  pool2: vec4<u32>,
}

@group(0) @binding(1)
var<storage, read> layers: array<LayerData>;

@group(0) @binding(2)
var<storage, read> source_previews: array<vec4<f32>>;

// Picture slots (source_frames.rs): `source_frames` and the
// source_frame_count/dims/load/sample readers are spliced in here for the
// device's store (one shared array, or one texture per slot).
//#SOURCE_FRAMES

@group(0) @binding(4)
var source_frame_sampler: sampler;

// Painted masks (paint_mask.rs): one R8 layer per painted layer, 1 =
// visible. Addressed in the layer's content UV so a painted hole rides
// along with corner pins and mesh warps.
@group(0) @binding(5)
var paint_masks: texture_2d_array<f32>;

// Tile bins (main.rs LAYER_TILES): [tiles_x, tiles_y, enabled, total], one
// start per tile plus the end, then the layer indices, bottom to top.
@group(0) @binding(6)
var<storage, read> layer_tiles: array<u32>;

// Layer pool records (main.rs pack_layer_pools), all vec4:
//  shape   (shape, shape2, shape_meta, shape_pts[32])
//  effects (params0, params1, effect0..3)
//  mask    (mask_info, mask[64])
//  mesh    (mesh_bounds, mesh[128], mesh_rest[128], mesh_tangents[512])
//  edges   (edge_info, edge_geom, edge_extra2 (centerline bbox px),
//           edge_bounds, edge_effects[16][22], edge_chunks[32],
//           edge_corners[64], edge_diags[32], edge_pts[512])
@group(0) @binding(7)
var<storage, read> layer_pool: array<vec4<f32>>;
const POOL_SHAPE_PTS: u32 = 3u;
const POOL_MASK_PTS: u32 = 1u;
const POOL_MESH_POINTS: u32 = 1u;
const POOL_MESH_REST: u32 = 129u;
const POOL_MESH_TANGENTS: u32 = 257u;
const POOL_EDGE_EFFECTS: u32 = 4u;
const POOL_EDGE_CHUNKS: u32 = 356u;
const POOL_EDGE_CORNERS: u32 = 388u;
const POOL_EDGE_DIAGS: u32 = 452u;
const POOL_EDGE_PTS: u32 = 484u;
fn pool_shape(li: u32, at: u32) -> vec4<f32> { return layer_pool[layers[li].pool.x + at]; }
fn pool_fx(li: u32, at: u32) -> vec4<f32> { return layer_pool[layers[li].pool.y + at]; }
fn pool_mask(li: u32, at: u32) -> vec4<f32> { return layer_pool[layers[li].pool.z + at]; }
// Mesh reads are unclamped: layer_mesh_uv bounds rows and cols to 16, so
// a point index stays inside its arrays, and these sit in the per-pixel
// cell search.
fn pool_mesh(li: u32, at: u32) -> vec4<f32> { return layer_pool[layers[li].pool.w + at]; }
fn pool_edge(li: u32, at: u32) -> vec4<f32> { return layer_pool[layers[li].pool2.x + at]; }
// Inside the Edge Effects code: the record of the layer being drawn, its
// start read once (apply_native_edge_effects) instead of per point.
var<private> edge_base: u32;
fn pool_edge_at(at: u32) -> vec4<f32> { return layer_pool[edge_base + at]; }
const LAYER_TILES_HEADER: u32 = 4u;
// Mesh cell bounds after the bins (main.rs MESH_CELL_BOUNDS_BASE): one word
// per layer slot, where its cell boxes start (0 = none), then per meshed
// layer its cells row by row as (min.xy, max.xy) f32 bits. Each box holds
// the one layer_mesh_*_cell tests, so outside it the cell is skipped unbuilt.
const MESH_CELL_BOUNDS_BASE: u32 = 263173u;

const SOURCE_PREVIEW_SIZE: i32 = 256;
const SOURCE_PREVIEW_PIXELS: i32 = SOURCE_PREVIEW_SIZE * SOURCE_PREVIEW_SIZE;
const MAX_SOURCE_PREVIEW_SLOTS: i32 = 16;
const SOURCE_FRAME_SLOT_OFFSET: f32 = 100.0;
const NATIVE_SHADER_SOURCE_KIND: f32 = 17.0;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  // The draw's instance: 0 composites the canvas, 1 is the dome pass that
  // draws only the layers placed on the dome (see fs_main).
  @location(1) @interpolate(flat) pass_kind: u32,
}

@vertex
fn vs_main(@builtin(vertex_index) vertex_index: u32, @builtin(instance_index) instance_index: u32) -> VertexOut {
  let pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -3.0),
    vec2<f32>(-1.0,  1.0),
    vec2<f32>( 3.0,  1.0),
  );
  let p = pos[vertex_index];
  var out: VertexOut;
  out.position = vec4<f32>(p, 0.0, 1.0);
  out.uv = p * 0.5 + vec2<f32>(0.5);
  out.pass_kind = instance_index;
  return out;
}

fn hash21(p: vec2<f32>) -> f32 {
  let q = fract(vec2<f32>(
    dot(p, vec2<f32>(127.1, 311.7)),
    dot(p, vec2<f32>(269.5, 183.3))
  ));
  return fract(sin(q.x + q.y) * 43758.5453123);
}

fn value_noise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  let w = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}

fn fbm(p: vec2<f32>) -> f32 {
  var sum = 0.0;
  var amp = 0.5;
  var freq = 1.0;
  for (var i: i32 = 0; i < 4; i = i + 1) {
    sum += value_noise(p * freq) * amp;
    freq *= 2.13;
    amp *= 0.52;
  }
  return sum;
}

fn proxy_palette(x: f32) -> vec3<f32> {
  return 0.55 + 0.45 * cos(vec3<f32>(0.0, 2.1, 4.2) + x * 6.2831853);
}

fn soft_particle(p: vec2<f32>, center: vec2<f32>, radius: f32) -> f32 {
  let d = p - center;
  return exp(-dot(d, d) / max(0.0001, radius * radius));
}

fn shaded_proxy_sphere(uv: vec2<f32>, center: vec2<f32>, radius: f32, hue: f32, depth: f32, t: f32) -> vec4<f32> {
  let d = uv - center;
  let dist = length(d);
  let px = 1.5 / max(1.0, min(u.resolution.x, u.resolution.y));
  let edge_width = max(px * 2.5, fwidth(dist) * 1.65);
  let mask = 1.0 - smoothstep(radius - edge_width, radius + edge_width, dist);
  let q = d / max(radius, 0.0001);
  let z = sqrt(max(0.0, 1.0 - dot(q, q)));
  let n = normalize(vec3<f32>(q.x, q.y, z));
  let light_dir = normalize(vec3<f32>(-0.42 + 0.22 * sin(t * 0.37 + depth), 0.56, 0.72));
  let view_dir = vec3<f32>(0.0, 0.0, 1.0);
  let diffuse = pow(clamp(dot(n, light_dir) * 0.5 + 0.5, 0.0, 1.0), 1.45);
  let spec = pow(max(dot(reflect(-light_dir, n), view_dir), 0.0), 30.0);
  let fresnel = pow(1.0 - clamp(z, 0.0, 1.0), 2.4);
  let striation = 0.5 + 0.5 * sin((n.x * 7.0 + n.y * 5.5 + n.z * 2.0) + t * 0.32 + hue * 6.2831853);
  let surface_noise = fbm(uv * (5.0 + depth * 3.0) + vec2<f32>(t * 0.035, -t * 0.025));
  let base = proxy_palette(hue + striation * 0.035 + surface_noise * 0.05);
  var rgb = base * (0.18 + diffuse * 0.95);
  rgb += proxy_palette(hue + 0.22) * fresnel * (0.34 + depth * 0.22);
  rgb += vec3<f32>(1.0, 0.92, 0.78) * spec * (0.58 + depth * 0.42);
  rgb *= 0.78 + depth * 0.38;
  let edge_lift = smoothstep(0.0, 0.22, z);
  let alpha = mask * edge_lift * (0.25 + z * 0.54 + fresnel * 0.16);
  return vec4<f32>(rgb, alpha);
}

fn proxy_ray_sphere(ro: vec3<f32>, rd: vec3<f32>, center: vec3<f32>, radius: f32) -> vec2<f32> {
  let oc = ro - center;
  let b = dot(oc, rd);
  let c = dot(oc, oc) - radius * radius;
  let h = b * b - c;
  if (h <= 0.0) {
    return vec2<f32>(-1.0);
  }
  let root = sqrt(h);
  return vec2<f32>(-b - root, root);
}

fn native_isf_proxy(source_uv: vec2<f32>, t: f32, seed: f32, params0: vec4<f32>, params1: vec4<f32>) -> vec4<f32> {
  let intensity = clamp(params0.x, 0.0, 4.0);
  let scale = clamp(params0.y, 0.18, 4.0);
  let density = clamp(params0.z, 0.0, 1.0);
  let speed = clamp(params0.w, 0.0, 2.0);
  let style = clamp(params1.x, 0.0, 1.0);
  let variation = clamp(params1.y, 0.0, 1.0);
  let detail = clamp(params1.z, 0.0, 1.0);
  let bg_alpha = clamp(params1.w, 0.0, 1.0);
  let audio = ghost_audio_scene();
  let audio_level = ghost_audio_level(audio);
  let audio_bass = ghost_audio_bass(audio);
  let audio_high = ghost_audio_high(audio);
  let audio_beat = ghost_audio_beat(audio);
  let local_t = t * (0.20 + speed * 1.85) + seed * 0.017 + audio_beat * 0.22;
  let uv = source_uv * 2.0 - vec2<f32>(1.0);
  let aspect_uv = uv * vec2<f32>(max(0.2, u.resolution.x / max(1.0, u.resolution.y)), 1.0);
  let r = length(aspect_uv);
  let a = atan2(uv.y, uv.x);
  let tunnel = sin((r * (18.0 + detail * 52.0)) - local_t * (2.4 + audio_bass * 1.8) + a * (3.0 + variation * 8.0));
  let rings = pow(1.0 - smoothstep(0.0, 0.95, abs(tunnel)), 1.4 + detail * 2.6);
  let field_a = fbm(source_uv * (2.2 + scale * 1.35) + vec2<f32>(local_t * 0.13, -local_t * 0.11));
  let field_b = fbm((source_uv.yx + vec2<f32>(style, variation)) * (5.0 + density * 12.0) - vec2<f32>(local_t * 0.18, local_t * 0.15));
  let rays = smoothstep(0.04, 0.0, abs(fract(a / 6.2831853 * (8.0 + detail * 22.0) + field_b * 0.22 + local_t * 0.09) - 0.5));
  let core = exp(-r * r * (2.2 + scale * 0.8));
  let glow = clamp(rings * (0.35 + density * 0.82) + rays * (0.14 + variation * 0.38) + core * (0.30 + audio_level * 0.62), 0.0, 2.5);
  var col = proxy_palette(style + field_a * 0.13 + local_t * 0.025) * glow;
  col += proxy_palette(style + 0.27 + field_b * 0.08) * core * (0.26 + audio_high * 0.42);
  col += vec3<f32>(0.015, 0.025, 0.045) * bg_alpha;
  col *= 0.48 + intensity * 0.72 + audio_level * 0.35;
  let alpha = clamp(bg_alpha * (0.22 + glow * 0.62 + core * 0.25), 0.0, 0.98);
  return vec4<f32>(max(col, vec3<f32>(0.0)), alpha);
}

fn gpu_proxy(kind: f32, source_uv: vec2<f32>, t: f32, seed: f32, params0: vec4<f32>, params1: vec4<f32>) -> vec4<f32> {
  if (abs(kind - NATIVE_SHADER_SOURCE_KIND) < 0.5) {
    return native_isf_proxy(source_uv, t, seed, params0, params1);
  }
  let intensity = clamp(params0.x, 0.0, 4.0);
  let scale = clamp(params0.y, 0.18, 4.0);
  let density = clamp(params0.z, 0.0, 1.0);
  let speed = clamp(params0.w, 0.0, 2.0);
  let style = clamp(params1.x, 0.0, 1.0);
  let variation = clamp(params1.y, 0.0, 1.0);
  let detail = clamp(params1.z, 0.0, 1.0);
  let bg_alpha = clamp(params1.w, 0.0, 1.0);
  let audio = ghost_audio_scene();
  let audio_level = ghost_audio_level(audio);
  let audio_bass = ghost_audio_bass(audio);
  let audio_treble = ghost_audio_treble(audio);
  let audio_beat = ghost_audio_beat(audio);
  let audio_kick = ghost_audio_kick(audio);
  let audio_snare = ghost_audio_snare(audio);
  let audio_drive = clamp(audio_level * 0.42 + audio_bass * 0.30 + audio_beat * 0.38 + audio_kick * 0.22 + audio_snare * 0.12, 0.0, 1.75);
  let local_t = t * (0.18 + speed * 1.65) * (1.0 + audio_level * 0.45 + audio_beat * 0.28);
  let uv = source_uv * 2.0 - vec2<f32>(1.0);
  let r = length(uv);
  var col = vec3<f32>(0.02, 0.035, 0.055);
  var alpha = 0.72;

  if (kind < 10.5) {
    let body_radius = clamp(0.50 * sqrt(scale), 0.22, 0.82);
    let body = 1.0 - smoothstep(body_radius, body_radius + 0.035, r);
    let band_warp = sin(uv.x * (6.0 + detail * 18.0) + local_t * 0.55 + sin(uv.y * 4.0) * (1.0 + variation * 2.0));
    let bands = 0.5 + 0.5 * sin(uv.y * (14.0 + detail * 34.0) + band_warp + seed * 0.31 + style * 6.2831853);
    let terminator = smoothstep(-0.45, 0.8, -uv.x + uv.y * 0.22 + (style - 0.5) * 0.35);
    let rim = smoothstep(body_radius + 0.02, body_radius - 0.06, r) * smoothstep(body_radius - 0.24, body_radius, r);
    let ring_y = uv.y + 0.14 + 0.08 * variation * sin(uv.x * (4.0 + detail * 12.0) + local_t);
    let ring_width = mix(0.055, 0.018, detail);
    let ring_band = (1.0 - smoothstep(0.012, ring_width, abs(ring_y))) * smoothstep(body_radius * 0.92, body_radius * 1.18, abs(uv.x)) * (1.0 - smoothstep(body_radius * 1.85, body_radius * 2.25, abs(uv.x)));
    let planet = proxy_palette(style + bands * 0.12) * (0.35 + bands * 0.95);
    col = mix(col, planet * (0.42 + terminator * 0.9), body);
    col += proxy_palette(style + 0.32) * rim * (0.24 + detail * 0.45);
    col += proxy_palette(style + 0.64) * ring_band * (0.35 + variation * 0.65);
    alpha = max(body * 0.98, ring_band * (0.42 + variation * 0.52));
  } else if (kind < 13.5) {
    let cell_count = mix(14.0, 58.0, density);
    let flow = vec2<f32>(0.08 * sin(local_t * 0.7 + seed), 0.10 * cos(local_t * 0.58 + seed));
    let grid_uv = source_uv * cell_count / sqrt(scale) + flow * 12.0;
    let cell = floor(grid_uv);
    let f = fract(grid_uv) - vec2<f32>(0.5);
    let sparkle = exp(-dot(f, f) * mix(38.0, 140.0, scale / 4.0)) * (0.35 + 0.65 * hash21(cell + style * 17.0));
    let tunnel = pow(1.0 - abs(fract(r * mix(4.5, 12.5, detail) - local_t * 0.95 + seed * 0.07) - 0.5) * 2.0, 3.0 + variation * 3.0);
    let scan = smoothstep(0.03, 0.0, abs(fract((uv.x - uv.y) * (3.0 + detail * 9.0) + local_t * 0.33) - 0.5));
    col = proxy_palette(r + local_t * 0.08 + seed * 0.01 + style) * (sparkle * (0.75 + density) + tunnel * (0.25 + variation * 0.45) + scan * 0.16);
    col += vec3<f32>(0.02, 0.08, 0.12);
    alpha = clamp(0.36 + sparkle * 0.75 + tunnel * 0.35, 0.0, 0.95);
  } else if (kind < 14.5) {
    let field_scale = mix(20.0, 72.0, density) / sqrt(scale);
    let swirl = sin(r * (14.0 + detail * 40.0) - local_t * 2.2 + uv.x * uv.y * (5.0 + variation * 18.0) + seed * 0.12);
    let arms = pow(1.0 - smoothstep(0.0, 0.9, abs(swirl)), 1.4 + detail * 2.5) * (1.0 - smoothstep(0.0, 1.15 + scale * 0.2, r));
    let star_cell = floor(source_uv * field_scale + vec2<f32>(local_t * 0.18, -local_t * 0.12));
    let star_f = fract(source_uv * field_scale + vec2<f32>(local_t * 0.18, -local_t * 0.12)) - vec2<f32>(0.5);
    let stars = exp(-dot(star_f, star_f) * mix(55.0, 180.0, scale / 4.0)) * step(0.92 - density * 0.34, hash21(star_cell));
    let gravity = exp(-r * r * 5.0);
    col = vec3<f32>(0.04, 0.08, 0.14) + proxy_palette(r * 0.7 + local_t * 0.06 + style) * (arms * 0.9 + stars * 1.25);
    col += proxy_palette(style + 0.22) * gravity * (0.2 + variation * 0.48);
    alpha = clamp(0.38 + arms * 0.48 + stars * 0.9 + gravity * 0.18, 0.0, 0.95);
  } else if (kind < 15.5) {
    let lens = (source_uv - vec2<f32>(0.5)) * vec2<f32>(max(0.4, u.resolution.x / max(1.0, u.resolution.y)), 1.0);
    let soft_vignette = smoothstep(1.2, 0.12, length(lens));
    let ro = vec3<f32>(0.0, 0.04, 3.45);
    let rd = normalize(vec3<f32>(lens * (0.90 - detail * 0.06), -1.84));
    var closest_t = 1.0e6;
    var hit_color = vec3<f32>(0.0);
    var hit_alpha = 0.0;
    var volume_color = vec3<f32>(0.0);
    var volume_alpha = 0.0;
    var glow = vec3<f32>(0.0);
    var glow_energy = 0.0;
    col = vec3<f32>(0.014, 0.018, 0.032) + proxy_palette(style + 0.58) * soft_vignette * 0.055;
    let sphere_count = 34 + i32(floor(detail * 14.0 + density * 12.0));
    for (var i: i32 = 0; i < 64; i = i + 1) {
      if (i >= sphere_count) {
        break;
      }
      let fi = f32(i);
      let depth = 0.5 + 0.5 * sin(local_t * (0.22 + fi * 0.012) + fi * 1.91 + seed * 0.041);
      let lane = fi / max(1.0, f32(sphere_count - 1));
      let swirl = local_t * (0.18 + fi * 0.007) + fi * 2.399963 + seed * 0.037;
      let jitter = hash21(vec2<f32>(fi, seed));
      let center = vec3<f32>(
        sin(swirl) * (0.55 + density * 0.32 + lane * 0.12),
        cos(swirl * 0.78 + variation * 2.7) * (0.36 + density * 0.20) + sin(lane * 7.0 + local_t * 0.27) * 0.07,
        0.55 - lane * (2.65 + density * 0.62) + sin(swirl * 0.37 + fi) * 0.18
      );
      let radius = (0.052 + scale * 0.024) * (0.76 + depth * 0.46 + variation * 0.22 * jitter);
      let hue = style + fi * 0.061 + local_t * 0.012 + jitter * 0.08;
      let hit = proxy_ray_sphere(ro, rd, center, radius);
      let closest_on_ray = dot(center - ro, rd);
      let miss = length(ro - center + rd * closest_on_ray);
      let shell = max(0.0, 1.0 - miss / max(radius * (1.45 + density * 0.65), 0.0001));
      let halo = pow(shell, 3.1) * (0.045 + radius * 0.8) * (0.76 + density * 0.85);
      glow += proxy_palette(hue + 0.08) * halo * (0.50 + depth * 0.48);
      glow_energy += halo;
      if (hit.x > 0.02) {
        let pos = ro + rd * hit.x;
        let n = normalize(pos - center);
        let light_dir = normalize(vec3<f32>(-0.44 + 0.18 * sin(local_t * 0.24), 0.58, 0.68));
        let rim = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 2.15);
        let diffuse = pow(clamp(dot(n, light_dir) * 0.5 + 0.5, 0.0, 1.0), 1.18);
        let spec = pow(max(dot(reflect(-light_dir, n), -rd), 0.0), 48.0);
        let span_width = hit.y / max(radius, 0.0001);
        let tangent_softness = smoothstep(0.0, max(0.13, 0.18 + fwidth(span_width) * 4.5), span_width);
        let surface = fbm(n.xy * (2.0 + detail * 4.0) + vec2<f32>(local_t * 0.025, -local_t * 0.017));
        var sphere_color = proxy_palette(hue + surface * 0.05) * (0.15 + diffuse * 1.04);
        sphere_color += proxy_palette(hue + 0.22) * rim * (0.32 + depth * 0.24);
        sphere_color += vec3<f32>(1.0, 0.94, 0.82) * spec * (0.48 + depth * 0.46);
        sphere_color *= 0.70 + (1.0 - lane) * 0.20;
        let sphere_alpha = clamp(tangent_softness * (0.78 + rim * 0.14), 0.0, 1.0);
        let depth_fade = exp(-max(hit.x, 0.0) * (0.19 + density * 0.06));
        volume_color += sphere_color * sphere_alpha * depth_fade * (0.026 + density * 0.020);
        volume_alpha += sphere_alpha * depth_fade * 0.024;
        if (hit.x < closest_t) {
          closest_t = hit.x;
          hit_color = sphere_color;
          hit_alpha = sphere_alpha;
        }
      }
    }
    let haze = fbm(source_uv * (2.0 + detail * 6.0) + vec2<f32>(local_t * 0.13, -local_t * 0.10));
    let bloom = smoothstep(0.0, 0.48 + density * 0.42, glow_energy);
    col = mix(col + glow + volume_color, hit_color + glow * 0.44 + volume_color * 0.70, hit_alpha);
    col += proxy_palette(style + 0.47) * haze * (0.07 + variation * 0.22);
    col += proxy_palette(style + 0.18) * bloom * (0.08 + detail * 0.16);
    alpha = clamp(0.20 + hit_alpha * 0.58 + bloom * 0.34 + glow_energy * 0.42 + volume_alpha + haze * 0.08, 0.0, 0.96);
  } else {
    let drift = vec2<f32>(local_t * 0.11 + seed * 0.01, -local_t * 0.085);
    let smoke = fbm(source_uv * (2.0 + density * 3.0) + drift)
      + 0.55 * fbm(source_uv * (4.5 + detail * 8.0) - drift.yx * (1.0 + variation))
      + 0.24 * fbm(source_uv * (8.0 + detail * 14.0) + drift * 2.1);
    let plume = smoothstep(0.28 - density * 0.20, 1.15, smoke) * (1.0 - smoothstep(0.55 + scale * 0.05, 1.25 + scale * 0.14, r));
    let ember = smoothstep(0.94 - detail * 0.18, 1.0, value_noise(source_uv * (18.0 + density * 28.0) + vec2<f32>(local_t * 1.8, seed)));
    col = mix(vec3<f32>(0.035, 0.055, 0.075), proxy_palette(style + 0.1) * 0.92, plume);
    col += proxy_palette(smoke * 0.18 + local_t * 0.04 + style) * ember * (0.2 + variation * 0.55);
    alpha = clamp(0.34 + plume * 0.52 + ember * 0.18, 0.0, 0.92);
  }

  col *= (0.35 + intensity * 0.75) * (1.0 + audio_drive * 0.72);
  col += proxy_palette(style + audio_treble * 0.18 + audio_beat * 0.08) * audio_drive * 0.14;
  alpha *= mix(0.38, 1.0, bg_alpha) * (1.0 + audio_beat * 0.18 + audio_kick * 0.12);
  return vec4<f32>(max(col, vec3<f32>(0.0)), alpha);
}

fn glow_line(p: vec2<f32>, origin: vec2<f32>, dir: vec2<f32>, width: f32) -> f32 {
  let d = normalize(dir);
  let local = p - origin;
  let along = dot(local, d);
  let lateral = length(local - d * along);
  let gate = smoothstep(-0.05, 0.2, along) * (1.0 - smoothstep(0.65, 1.05, along));
  return exp(-lateral * lateral / max(0.0001, width)) * gate;
}

fn tri_sign(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> f32 {
  return (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);
}

fn point_in_triangle(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>, c: vec2<f32>) -> bool {
  let d1 = tri_sign(p, a, b);
  let d2 = tri_sign(p, b, c);
  let d3 = tri_sign(p, c, a);
  let has_neg = (d1 < 0.0) || (d2 < 0.0) || (d3 < 0.0);
  let has_pos = (d1 > 0.0) || (d2 > 0.0) || (d3 > 0.0);
  return !(has_neg && has_pos);
}

fn point_in_quad(p: vec2<f32>, tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>) -> bool {
  return point_in_triangle(p, tl, tr, br) || point_in_triangle(p, tl, br, bl);
}

fn barycentric(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>, c: vec2<f32>) -> vec3<f32> {
  let ab = b - a;
  let ac = c - a;
  let ap = p - a;
  let determinant = cross2(ab, ac);
  if (abs(determinant) < 0.0000000001) { return vec3<f32>(-1.0); }
  let v = cross2(ap, ac) / determinant;
  let w = cross2(ab, ap) / determinant;
  return vec3<f32>(1.0 - v - w, v, w);
}

fn barycentric_inside(b: vec3<f32>) -> bool {
  return b.x >= -0.0005 && b.y >= -0.0005 && b.z >= -0.0005;
}

// A corner warp is one bilinear surface, not a pair of filled triangles.
// Beyond a fold its inverse has no solution; triangle fallback there draws
// an extra affine copy of the content under the actual folded surface.
fn quad_local_uv(p: vec2<f32>, tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>) -> vec3<f32> {
  let uv = inverse_bilinear(p, tl, tr, br, bl);
  if (all(uv >= vec2<f32>(-0.0005)) && all(uv <= vec2<f32>(1.0005))) {
    return vec3<f32>(1.0, clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)));
  }
  return vec3<f32>(0.0);
}

// A perspective corner pin: the homography taking the unit square to the
// quad (tl, tr, br, bl), inverted at p. A flat face seen at a slant lands
// exactly, straight lines stay straight, and nothing is meshed.
fn quad_local_uv_perspective(p: vec2<f32>, tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>) -> vec3<f32> {
  // Square -> quad (Heckbert): x = (a u + b v + c) / (g u + h v + 1), likewise y.
  let s = tl - tr + br - bl;
  let d1 = tr - br;
  let d2 = bl - br;
  let den = cross2(d1, d2);
  if (abs(den) < 1e-12) { return quad_local_uv(p, tl, tr, br, bl); }
  let g = cross2(s, d2) / den;
  let h = cross2(d1, s) / den;
  let m = mat3x3<f32>(
    vec3<f32>(tr.x - tl.x + g * tr.x, tr.y - tl.y + g * tr.y, g),
    vec3<f32>(bl.x - tl.x + h * bl.x, bl.y - tl.y + h * bl.y, h),
    vec3<f32>(tl.x, tl.y, 1.0));
  // Invert by the adjugate (scale does not matter for a projective map).
  let c0 = m[0]; let c1 = m[1]; let c2 = m[2];
  let r0 = cross(c1, c2); let r1 = cross(c2, c0); let r2 = cross(c0, c1);
  let q = vec3<f32>(dot(r0, vec3<f32>(p, 1.0)), dot(r1, vec3<f32>(p, 1.0)), dot(r2, vec3<f32>(p, 1.0)));
  if (abs(q.z) < 1e-12) { return vec3<f32>(0.0); }
  let uv = q.xy / q.z;
  if (all(uv >= vec2<f32>(-0.0005)) && all(uv <= vec2<f32>(1.0005))) {
    return vec3<f32>(1.0, clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)));
  }
  return vec3<f32>(0.0);
}

// The perspective corner pin's inverse at p, unclamped (source mips only):
// (u, v, ok) where ok is 1 when solved, 0 at the horizon and -1 for a
// degenerate quad (whose caller falls back to the bilinear map).
fn quad_perspective_raw(p: vec2<f32>, tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>) -> vec3<f32> {
  // Square -> quad (Heckbert): x = (a u + b v + c) / (g u + h v + 1), likewise y.
  let s = tl - tr + br - bl;
  let d1 = tr - br;
  let d2 = bl - br;
  let den = cross2(d1, d2);
  if (abs(den) < 1e-12) { return vec3<f32>(0.0, 0.0, -1.0); }
  let g = cross2(s, d2) / den;
  let h = cross2(d1, s) / den;
  let m = mat3x3<f32>(
    vec3<f32>(tr.x - tl.x + g * tr.x, tr.y - tl.y + g * tr.y, g),
    vec3<f32>(bl.x - tl.x + h * bl.x, bl.y - tl.y + h * bl.y, h),
    vec3<f32>(tl.x, tl.y, 1.0));
  // Invert by the adjugate (scale does not matter for a projective map).
  let c0 = m[0]; let c1 = m[1]; let c2 = m[2];
  let r0 = cross(c1, c2); let r1 = cross(c2, c0); let r2 = cross(c0, c1);
  let q = vec3<f32>(dot(r0, vec3<f32>(p, 1.0)), dot(r1, vec3<f32>(p, 1.0)), dot(r2, vec3<f32>(p, 1.0)));
  if (abs(q.z) < 1e-12) { return vec3<f32>(0.0); }
  return vec3<f32>(q.xy / q.z, 1.0);
}

// A Bezier layer mesh can bulge past its corner quad, so its pixels are
// bounded by the surface's reach (mesh_bounds) instead. The corner pin is
// the bilinear map of the quad, continued outward: this inverts it on that
// continued map and returns (inside the reach, u, v) with u, v unclamped.
// Of the two roots the one inside the reach and nearest its centre wins,
// which inside the quad is the same root quad_local_uv takes.
fn quad_local_uv_reach(p: vec2<f32>, tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>, reach: vec4<f32>) -> vec3<f32> {
  let lo = min(reach.xy, vec2<f32>(0.0)) - vec2<f32>(0.0005);
  let hi = max(reach.zw, vec2<f32>(1.0)) + vec2<f32>(0.0005);
  let centre = (lo + hi) * 0.5;
  let e = tr - tl;
  let f = bl - tl;
  let g = tl - tr + br - bl;
  let h = p - tl;
  let k2 = cross2(g, f);
  let k1 = cross2(e, f) + cross2(h, g);
  let k0 = cross2(h, e);
  var roots = vec2<f32>(0.0);
  if (abs(k2) < 0.0001) {
    if (abs(k1) < 0.0001) { return vec3<f32>(0.0); }
    roots = vec2<f32>(-k0 / k1);
  } else {
    let discriminant = k1 * k1 - 4.0 * k0 * k2;
    if (discriminant < 0.0) { return vec3<f32>(0.0); }
    let root = sqrt(discriminant);
    roots = vec2<f32>((-k1 - root) / (2.0 * k2), (-k1 + root) / (2.0 * k2));
  }
  var best = vec3<f32>(0.0);
  var best_distance = 1e30;
  for (var i = 0u; i < 2u; i = i + 1u) {
    let v_coord = roots[i];
    let denom_x = e.x + g.x * v_coord;
    let denom_y = e.y + g.y * v_coord;
    var u_coord = 0.0;
    if (abs(denom_x) >= abs(denom_y)) {
      if (abs(denom_x) <= 1e-7) { continue; }
      u_coord = (h.x - f.x * v_coord) / denom_x;
    } else {
      u_coord = (h.y - f.y * v_coord) / denom_y;
    }
    let uv = vec2<f32>(u_coord, v_coord);
    if (any(uv < lo) || any(uv > hi)) { continue; }
    let distance = dot(uv - centre, uv - centre);
    if (distance < best_distance) {
      best_distance = distance;
      best = vec3<f32>(1.0, uv);
    }
  }
  return best;
}

/// Output-space rectangle (min, max) the corner pin maps a Bezier mesh's
/// reach to. A bilinear map keeps a rectangle inside the hull of its
/// mapped corners, so the four corners bound it.
fn quad_reach_bounds(tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>, reach: vec4<f32>) -> vec4<f32> {
  let lo = min(reach.xy, vec2<f32>(0.0));
  let hi = max(reach.zw, vec2<f32>(1.0));
  let c0 = mix(mix(tl, tr, lo.x), mix(bl, br, lo.x), lo.y);
  let c1 = mix(mix(tl, tr, hi.x), mix(bl, br, hi.x), lo.y);
  let c2 = mix(mix(tl, tr, hi.x), mix(bl, br, hi.x), hi.y);
  let c3 = mix(mix(tl, tr, lo.x), mix(bl, br, lo.x), hi.y);
  return vec4<f32>(min(min(c0, c1), min(c2, c3)), max(max(c0, c1), max(c2, c3)));
}

fn mesh_cell_uv(p: vec2<f32>, tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>) -> vec3<f32> {
  // Smooth inverse-bilinear mapping across the whole warped quad. The old
  // two-triangle barycentric split was affine per triangle, which sheared
  // content along the tl-br diagonal into a visible hard edge. The
  // triangle path remains as a fallback for concave handle layouts where
  // the bilinear inverse has no solution.
  let uvb = inverse_bilinear(p, tl, tr, br, bl);
  if (uvb.x >= -0.0005 && uvb.x <= 1.0005 && uvb.y >= -0.0005 && uvb.y <= 1.0005) {
    return vec3<f32>(1.0, clamp(uvb, vec2<f32>(0.0), vec2<f32>(1.0)));
  }
  let b0 = barycentric(p, tl, tr, br);
  if (barycentric_inside(b0)) {
    let uv = b0.x * vec2<f32>(0.0, 0.0) + b0.y * vec2<f32>(1.0, 0.0) + b0.z * vec2<f32>(1.0, 1.0);
    return vec3<f32>(1.0, uv);
  }
  let b1 = barycentric(p, tl, br, bl);
  if (barycentric_inside(b1)) {
    let uv = b1.x * vec2<f32>(0.0, 0.0) + b1.y * vec2<f32>(1.0, 1.0) + b1.z * vec2<f32>(0.0, 1.0);
    return vec3<f32>(1.0, uv);
  }
  return vec3<f32>(0.0, 0.0, 0.0);
}

fn cross2(a: vec2<f32>, b: vec2<f32>) -> f32 {
  return a.x * b.y - a.y * b.x;
}

fn inverse_bilinear(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>, c: vec2<f32>, d: vec2<f32>) -> vec2<f32> {
  let e = b - a;
  let f = d - a;
  let g = a - b + c - d;
  let h = p - a;
  let k2 = cross2(g, f);
  let k1 = cross2(e, f) + cross2(h, g);
  let k0 = cross2(h, e);
  var u_coord = -1.0;
  var v_coord = -1.0;
  if (abs(k2) < 0.0001) {
    if (abs(k1) < 0.0001) { return vec2<f32>(-1.0); }
    v_coord = -k0 / k1;
  } else {
    let discriminant = k1 * k1 - 4.0 * k0 * k2;
    if (discriminant < 0.0) { return vec2<f32>(-1.0); }
    let root = sqrt(discriminant);
    let v0 = (-k1 - root) / (2.0 * k2);
    let v1 = (-k1 + root) / (2.0 * k2);
    v_coord = select(v1, v0, v0 >= 0.0 && v0 <= 1.0);
  }
  let denom_x = e.x + g.x * v_coord;
  let denom_y = e.y + g.y * v_coord;
  if (abs(denom_x) > 0.0001) {
    u_coord = (h.x - f.x * v_coord) / denom_x;
  } else if (abs(denom_y) > 0.0001) {
    u_coord = (h.y - f.y * v_coord) / denom_y;
  }
  return vec2<f32>(u_coord, v_coord);
}

fn layer_mesh_point(layer_index: u32, index: u32) -> vec2<f32> {
  let packed = pool_mesh(layer_index, POOL_MESH_POINTS + index / 2u);
  return select(packed.zw, packed.xy, (index & 1u) == 0u);
}

fn layer_mesh_rest_point(layer_index: u32, index: u32) -> vec2<f32> {
  let packed = pool_mesh(layer_index, POOL_MESH_REST + index / 2u);
  return select(packed.zw, packed.xy, (index & 1u) == 0u);
}

/// The layer position cell (row, col) shows at (u, v): its rest corners,
/// interpolated. A mesh fitted to a shape rests on the shape, so its cells
/// show the shape rather than an even share of the whole layer.
fn layer_mesh_rest_uv(layer_index: u32, row: u32, col: u32, cols: u32, uv: vec2<f32>) -> vec2<f32> {
  let a = layer_mesh_rest_point(layer_index, row * cols + col);
  let b = layer_mesh_rest_point(layer_index, row * cols + col + 1u);
  let c = layer_mesh_rest_point(layer_index, (row + 1u) * cols + col + 1u);
  let d = layer_mesh_rest_point(layer_index, (row + 1u) * cols + col);
  return mix(mix(a, b, uv.x), mix(d, c, uv.x), uv.y);
}

// Bezier mesh: every cell is a Coons patch bounded by four cubic edges, the
// same surface src/lib/utils/meshWarp.ts evaluates for the editor outline.
// Its bicubic form has 16 control points, so a cell can be rejected exactly
// by their bounds before the per-pixel Newton inverse runs.

const MESH_TANGENT_RIGHT: u32 = 0u;
const MESH_TANGENT_DOWN: u32 = 1u;
const MESH_TANGENT_LEFT: u32 = 2u;
const MESH_TANGENT_UP: u32 = 3u;

fn layer_mesh_tangent(layer_index: u32, index: u32, side: u32) -> vec2<f32> {
  let packed = pool_mesh(layer_index, POOL_MESH_TANGENTS + index * 2u + (side >> 1u));
  return select(packed.zw, packed.xy, (side & 1u) == 0u);
}

struct MeshPatch {
  // Corners: a = (row, col), b = (row, col + 1), c = (row + 1, col + 1), d = (row + 1, col).
  a: vec2<f32>,
  b: vec2<f32>,
  c: vec2<f32>,
  d: vec2<f32>,
  // Inner control points of the top (a->b), bottom (d->c), left (a->d) and right (b->c) edges.
  ab1: vec2<f32>,
  ab2: vec2<f32>,
  dc1: vec2<f32>,
  dc2: vec2<f32>,
  ad1: vec2<f32>,
  ad2: vec2<f32>,
  bc1: vec2<f32>,
  bc2: vec2<f32>,
}

/// A cell's patch from its four corners and the eight tangents that bend
/// its edges. Every mesh builds its cells here: layer meshes, screen meshes
/// and the Master Warp only differ in where their points are stored.
fn mesh_patch_build(
  a: vec2<f32>, b: vec2<f32>, c: vec2<f32>, d: vec2<f32>,
  a_right: vec2<f32>, a_down: vec2<f32>,
  b_left: vec2<f32>, b_down: vec2<f32>,
  c_left: vec2<f32>, c_up: vec2<f32>,
  d_right: vec2<f32>, d_up: vec2<f32>,
) -> MeshPatch {
  var mp: MeshPatch;
  mp.a = a;
  mp.b = b;
  mp.c = c;
  mp.d = d;
  mp.ab1 = a + a_right;
  mp.ab2 = b + b_left;
  mp.dc1 = d + d_right;
  mp.dc2 = c + c_left;
  mp.ad1 = a + a_down;
  mp.ad2 = d + d_up;
  mp.bc1 = b + b_down;
  mp.bc2 = c + c_up;
  return mp;
}

fn layer_mesh_patch(layer_index: u32, row: u32, col: u32, cols: u32) -> MeshPatch {
  let ia = row * cols + col;
  let ib = ia + 1u;
  let id = ia + cols;
  let ic = id + 1u;
  return mesh_patch_build(
    layer_mesh_point(layer_index, ia), layer_mesh_point(layer_index, ib),
    layer_mesh_point(layer_index, ic), layer_mesh_point(layer_index, id),
    layer_mesh_tangent(layer_index, ia, MESH_TANGENT_RIGHT), layer_mesh_tangent(layer_index, ia, MESH_TANGENT_DOWN),
    layer_mesh_tangent(layer_index, ib, MESH_TANGENT_LEFT), layer_mesh_tangent(layer_index, ib, MESH_TANGENT_DOWN),
    layer_mesh_tangent(layer_index, ic, MESH_TANGENT_LEFT), layer_mesh_tangent(layer_index, ic, MESH_TANGENT_UP),
    layer_mesh_tangent(layer_index, id, MESH_TANGENT_RIGHT), layer_mesh_tangent(layer_index, id, MESH_TANGENT_UP),
  );
}

fn bezier3(p0: vec2<f32>, p1: vec2<f32>, p2: vec2<f32>, p3: vec2<f32>, t: f32) -> vec2<f32> {
  let s = 1.0 - t;
  return s * s * s * p0 + 3.0 * s * s * t * p1 + 3.0 * s * t * t * p2 + t * t * t * p3;
}

fn bezier3_tangent(p0: vec2<f32>, p1: vec2<f32>, p2: vec2<f32>, p3: vec2<f32>, t: f32) -> vec2<f32> {
  let s = 1.0 - t;
  return 3.0 * (s * s * (p1 - p0) + 2.0 * s * t * (p2 - p1) + t * t * (p3 - p2));
}

/// Coons patch: blend the top/bottom edges in v and the left/right edges in
/// u, minus the bilinear corner sheet counted twice. Straight edges reduce
/// it to the plain bilinear cell.
fn mesh_patch_eval(p: MeshPatch, uv: vec2<f32>) -> vec2<f32> {
  let top = bezier3(p.a, p.ab1, p.ab2, p.b, uv.x);
  let bottom = bezier3(p.d, p.dc1, p.dc2, p.c, uv.x);
  let left = bezier3(p.a, p.ad1, p.ad2, p.d, uv.y);
  let right = bezier3(p.b, p.bc1, p.bc2, p.c, uv.y);
  let sheet = mix(mix(p.a, p.b, uv.x), mix(p.d, p.c, uv.x), uv.y);
  return mix(top, bottom, uv.y) + mix(left, right, uv.x) - sheet;
}

/// The patch's derivatives (d/du, d/dv) at uv, as mesh_patch_newton steps by.
fn mesh_patch_jacobian(p: MeshPatch, uv: vec2<f32>) -> mat2x2<f32> {
  let top = bezier3(p.a, p.ab1, p.ab2, p.b, uv.x);
  let bottom = bezier3(p.d, p.dc1, p.dc2, p.c, uv.x);
  let left = bezier3(p.a, p.ad1, p.ad2, p.d, uv.y);
  let right = bezier3(p.b, p.bc1, p.bc2, p.c, uv.y);
  let d_top = bezier3_tangent(p.a, p.ab1, p.ab2, p.b, uv.x);
  let d_bottom = bezier3_tangent(p.d, p.dc1, p.dc2, p.c, uv.x);
  let d_left = bezier3_tangent(p.a, p.ad1, p.ad2, p.d, uv.y);
  let d_right = bezier3_tangent(p.b, p.bc1, p.bc2, p.c, uv.y);
  let d_sheet_u = mix(p.b - p.a, p.c - p.d, uv.y);
  let d_sheet_v = mix(p.d, p.c, uv.x) - mix(p.a, p.b, uv.x);
  return mat2x2<f32>(
    mix(d_top, d_bottom, uv.y) + (right - left) - d_sheet_u,
    (bottom - top) + mix(d_left, d_right, uv.x) - d_sheet_v);
}

/// Inner control point (i, j) in 1..2 of the patch's bicubic Bezier form.
fn mesh_patch_inner(p: MeshPatch, i: u32, j: u32) -> vec2<f32> {
  let fu = f32(i) / 3.0;
  let fv = f32(j) / 3.0;
  let top_i = select(p.ab2, p.ab1, i == 1u);
  let bottom_i = select(p.dc2, p.dc1, i == 1u);
  let left_j = select(p.ad2, p.ad1, j == 1u);
  let right_j = select(p.bc2, p.bc1, j == 1u);
  let sheet = mix(mix(p.a, p.b, fu), mix(p.d, p.c, fu), fv);
  return mix(top_i, bottom_i, fv) + mix(left_j, right_j, fu) - sheet;
}

/// The patch lies inside the convex hull of its 16 Bezier control points,
/// so a pixel outside their bounds can skip the solve.
fn mesh_patch_contains_bounds(p: MeshPatch, q: vec2<f32>) -> bool {
  var lo = min(min(p.a, p.b), min(p.c, p.d));
  var hi = max(max(p.a, p.b), max(p.c, p.d));
  lo = min(lo, min(min(p.ab1, p.ab2), min(p.dc1, p.dc2)));
  hi = max(hi, max(max(p.ab1, p.ab2), max(p.dc1, p.dc2)));
  lo = min(lo, min(min(p.ad1, p.ad2), min(p.bc1, p.bc2)));
  hi = max(hi, max(max(p.ad1, p.ad2), max(p.bc1, p.bc2)));
  for (var j = 1u; j <= 2u; j = j + 1u) {
    for (var i = 1u; i <= 2u; i = i + 1u) {
      let inner = mesh_patch_inner(p, i, j);
      lo = min(lo, inner);
      hi = max(hi, inner);
    }
  }
  return all(q >= lo - vec2<f32>(0.002)) && all(q <= hi + vec2<f32>(0.002));
}

/// Newton steps from `start` toward the (u, v) whose patch position is `q`.
/// Returns (found, u, v). A step that lands far outside the cell is clamped
/// back so a wild first guess cannot run off to another cell's surface.
fn mesh_patch_newton(q: vec2<f32>, p: MeshPatch, start: vec2<f32>) -> vec3<f32> {
  var uv = start;
  var residual = mesh_patch_eval(p, uv) - q;
  for (var iteration = 0u; iteration < 10u; iteration = iteration + 1u) {
    if (dot(residual, residual) < 1e-12) { break; }
    let top = bezier3(p.a, p.ab1, p.ab2, p.b, uv.x);
    let bottom = bezier3(p.d, p.dc1, p.dc2, p.c, uv.x);
    let left = bezier3(p.a, p.ad1, p.ad2, p.d, uv.y);
    let right = bezier3(p.b, p.bc1, p.bc2, p.c, uv.y);
    let d_top = bezier3_tangent(p.a, p.ab1, p.ab2, p.b, uv.x);
    let d_bottom = bezier3_tangent(p.d, p.dc1, p.dc2, p.c, uv.x);
    let d_left = bezier3_tangent(p.a, p.ad1, p.ad2, p.d, uv.y);
    let d_right = bezier3_tangent(p.b, p.bc1, p.bc2, p.c, uv.y);
    let d_sheet_u = mix(p.b - p.a, p.c - p.d, uv.y);
    let d_sheet_v = mix(p.d, p.c, uv.x) - mix(p.a, p.b, uv.x);
    let du = mix(d_top, d_bottom, uv.y) + (right - left) - d_sheet_u;
    let dv = (bottom - top) + mix(d_left, d_right, uv.x) - d_sheet_v;
    let det = du.x * dv.y - dv.x * du.y;
    if (abs(det) < 1e-9) { return vec3<f32>(0.0, uv); }
    let delta = vec2<f32>(
      (residual.x * dv.y - residual.y * dv.x) / det,
      (du.x * residual.y - du.y * residual.x) / det,
    );
    uv = clamp(uv - delta, vec2<f32>(-0.5), vec2<f32>(1.5));
    residual = mesh_patch_eval(p, uv) - q;
  }
  let inside = all(uv >= vec2<f32>(-0.0005)) && all(uv <= vec2<f32>(1.0005));
  let converged = dot(residual, residual) < 1e-9;
  return vec3<f32>(select(0.0, 1.0, inside && converged), clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)));
}

/// Inverse of one Bezier cell: (inside, u, v). The bilinear inverse of the
/// corner quad is the first guess; when that misses (the pixel sits in a
/// bulge outside the quad) the centre and quadrants are tried in turn.
fn mesh_patch_uv(q: vec2<f32>, p: MeshPatch) -> vec3<f32> {
  let start = inverse_bilinear(q, p.a, p.b, p.c, p.d);
  if (all(start >= vec2<f32>(-0.25)) && all(start <= vec2<f32>(1.25))) {
    let hit = mesh_patch_newton(q, p, clamp(start, vec2<f32>(0.0), vec2<f32>(1.0)));
    if (hit.x > 0.5) { return hit; }
  }
  let centre = mesh_patch_newton(q, p, vec2<f32>(0.5));
  if (centre.x > 0.5) { return centre; }
  for (var quadrant = 0u; quadrant < 4u; quadrant = quadrant + 1u) {
    let seed = vec2<f32>(
      select(0.25, 0.75, (quadrant & 1u) == 1u),
      select(0.25, 0.75, quadrant >= 2u),
    );
    let hit = mesh_patch_newton(q, p, seed);
    if (hit.x > 0.5) { return hit; }
  }
  return vec3<f32>(0.0, 0.0, 0.0);
}

/// Row and column range of the cells a mesh search tries first: the cell
/// under the pixel's grid estimate and its neighbours, or every cell of a
/// mesh of at most 4 x 4 points (whose search stops there). (r0, r1, c0, c1)
/// inclusive; the cells are tried row by row, as the full sweep orders them.
fn layer_mesh_nearby(local_uv: vec2<f32>, rows: u32, cols: u32) -> vec4<u32> {
  if (rows <= 4u && cols <= 4u) {
    return vec4<u32>(0u, rows - 2u, 0u, cols - 2u);
  }
  let estimated_row = min(rows - 2u, u32(clamp(floor(local_uv.y * f32(rows - 1u)), 0.0, f32(rows - 2u))));
  let estimated_col = min(cols - 2u, u32(clamp(floor(local_uv.x * f32(cols - 1u)), 0.0, f32(cols - 2u))));
  return vec4<u32>(
    max(estimated_row, 1u) - 1u, min(estimated_row + 1u, rows - 2u),
    max(estimated_col, 1u) - 1u, min(estimated_col + 1u, cols - 2u),
  );
}

/// Outside the cell's stored box (see MESH_CELL_BOUNDS_BASE)? `boxes` is
/// where the layer's boxes start, 0 when it has none (then: never).
fn layer_mesh_cell_skipped(local_uv: vec2<f32>, boxes: u32, row: u32, col: u32, cols: u32) -> bool {
  if (boxes == 0u) { return false; }
  let at = boxes + (row * (cols - 1u) + col) * 4u;
  let lo = vec2<f32>(bitcast<f32>(layer_tiles[at]), bitcast<f32>(layer_tiles[at + 1u]));
  let hi = vec2<f32>(bitcast<f32>(layer_tiles[at + 2u]), bitcast<f32>(layer_tiles[at + 3u]));
  return any(local_uv < lo) || any(local_uv > hi);
}

/// One Bezier cell tried at local_uv: (found, rest u, rest v).
fn layer_mesh_bezier_cell(local_uv: vec2<f32>, layer_index: u32, row: u32, col: u32, cols: u32) -> vec3<f32> {
  let mesh_cell = layer_mesh_patch(layer_index, row, col, cols);
  if (!mesh_patch_contains_bounds(mesh_cell, local_uv)) { return vec3<f32>(0.0); }
  let cell = mesh_patch_uv(local_uv, mesh_cell);
  if (cell.x > 0.5) {
    if (SOURCE_MIPS) { mesh_hit = vec4<f32>(f32(row), f32(col), cell.yz); }
    return vec3<f32>(1.0, layer_mesh_rest_uv(layer_index, row, col, cols, cell.yz));
  }
  return vec3<f32>(0.0);
}

/// One straight cell tried at local_uv: (found, rest u, rest v).
fn layer_mesh_straight_cell(local_uv: vec2<f32>, layer_index: u32, row: u32, col: u32, cols: u32) -> vec3<f32> {
  let a = layer_mesh_point(layer_index, row * cols + col);
  let b = layer_mesh_point(layer_index, row * cols + col + 1u);
  let c = layer_mesh_point(layer_index, (row + 1u) * cols + col + 1u);
  let d = layer_mesh_point(layer_index, (row + 1u) * cols + col);
  let bounds_min = min(min(a, b), min(c, d)) - vec2<f32>(0.000001);
  let bounds_max = max(max(a, b), max(c, d)) + vec2<f32>(0.000001);
  if (any(local_uv < bounds_min) || any(local_uv > bounds_max)) { return vec3<f32>(0.0); }
  // Concave/folded cells use the same two triangles as the mesh, rather
  // than turning an unsolved bilinear inverse into transparent pixels.
  let cell = mesh_cell_uv(local_uv, a, b, c, d);
  if (cell.x > 0.5) {
    if (SOURCE_MIPS) { mesh_hit = vec4<f32>(f32(row), f32(col), cell.yz); }
    return vec3<f32>(1.0, layer_mesh_rest_uv(layer_index, row, col, cols, cell.yz));
  }
  return vec3<f32>(0.0);
}

/// The cell the last layer_mesh_uv hit: (row, col, cell u, cell v). Read
/// only right after a hit, by layer_mesh_rest_step.
var<private> mesh_hit: vec4<f32>;

/// How far the rest position moves for a step `d_local` in quad-local UV
/// from `local_uv`, which the last layer_mesh_uv call mapped to `rest_uv`:
/// the step through the hit cell's inverse Jacobian, then its rest map.
fn layer_mesh_rest_step(layer_index: u32, rest_uv: vec2<f32>, d_local: vec2<f32>) -> vec2<f32> {
  let rows = u32(clamp(floor(layers[layer_index].style.z + 0.5), 0.0, 16.0));
  let cols = u32(clamp(floor(layers[layer_index].style.w + 0.5), 0.0, 16.0));
  if (rows < 2u || cols < 2u) {
    return d_local;
  }
  let row = u32(mesh_hit.x);
  let col = u32(mesh_hit.y);
  let cell_uv = mesh_hit.zw;
  var du: vec2<f32>;
  var dv: vec2<f32>;
  if (layers[layer_index].fast_flags.y == 1u) {
    let j = mesh_patch_jacobian(layer_mesh_patch(layer_index, row, col, cols), cell_uv);
    du = j[0];
    dv = j[1];
  } else {
    let a = layer_mesh_point(layer_index, row * cols + col);
    let b = layer_mesh_point(layer_index, row * cols + col + 1u);
    let c = layer_mesh_point(layer_index, (row + 1u) * cols + col + 1u);
    let d = layer_mesh_point(layer_index, (row + 1u) * cols + col);
    du = mix(b - a, c - d, cell_uv.y);
    dv = mix(d - a, c - b, cell_uv.x);
  }
  let det = cross2(du, dv);
  if (abs(det) < 1e-12) { return vec2<f32>(0.0); }
  let d_cell = vec2<f32>(cross2(d_local, dv), cross2(du, d_local)) / det;
  return layer_mesh_rest_uv(layer_index, row, col, cols, cell_uv + d_cell) - rest_uv;
}

fn layer_mesh_uv(local_uv: vec2<f32>, layer_index: u32) -> vec3<f32> {
  if (SOURCE_MIPS) { mesh_hit = vec4<f32>(0.0); }
  let rows = u32(clamp(floor(layers[layer_index].style.z + 0.5), 0.0, 16.0));
  let cols = u32(clamp(floor(layers[layer_index].style.w + 0.5), 0.0, 16.0));
  if (rows < 2u || cols < 2u) {
    return vec3<f32>(1.0, local_uv);
  }
  let bezier = layers[layer_index].fast_flags.y == 1u;
  // Try nearby cells first: the pixel's grid cell and its neighbours, looped
  // over directly. A strong warp can move a cell far beyond its original
  // grid neighborhood, so unresolved pixels also search the rest, row by
  // row (a mesh of at most 4 x 4 points has no rest). Bounds reject
  // unrelated cells before any inverse/triangle or Newton solve.
  let boxes = layer_tiles[MESH_CELL_BOUNDS_BASE + layer_index];
  let near = layer_mesh_nearby(local_uv, rows, cols);
  for (var row = near.x; row <= near.y; row = row + 1u) {
    for (var col = near.z; col <= near.w; col = col + 1u) {
      if (layer_mesh_cell_skipped(local_uv, boxes, row, col, cols)) { continue; }
      var hit: vec3<f32>;
      if (bezier) {
        hit = layer_mesh_bezier_cell(local_uv, layer_index, row, col, cols);
      } else {
        hit = layer_mesh_straight_cell(local_uv, layer_index, row, col, cols);
      }
      if (hit.x > 0.5) { return hit; }
    }
  }
  if (rows <= 4u && cols <= 4u) {
    return vec3<f32>(0.0, local_uv);
  }
  for (var row = 0u; row < 15u; row = row + 1u) {
    if (row >= rows - 1u) { break; }
    for (var col = 0u; col < 15u; col = col + 1u) {
      if (col >= cols - 1u) { break; }
      if (row >= near.x && row <= near.y && col >= near.z && col <= near.w) { continue; }
      if (layer_mesh_cell_skipped(local_uv, boxes, row, col, cols)) { continue; }
      var hit: vec3<f32>;
      if (bezier) {
        hit = layer_mesh_bezier_cell(local_uv, layer_index, row, col, cols);
      } else {
        hit = layer_mesh_straight_cell(local_uv, layer_index, row, col, cols);
      }
      if (hit.x > 0.5) { return hit; }
    }
  }
  return vec3<f32>(0.0, local_uv);
}

fn sample_source_preview_pixel(slot: i32, x: i32, y: i32) -> vec4<f32> {
  let safe_slot = clamp(slot, 0, MAX_SOURCE_PREVIEW_SLOTS - 1);
  let sx = clamp(x, 0, SOURCE_PREVIEW_SIZE - 1);
  let sy = clamp(y, 0, SOURCE_PREVIEW_SIZE - 1);
  let index = safe_slot * SOURCE_PREVIEW_PIXELS + sy * SOURCE_PREVIEW_SIZE + sx;
  return source_previews[u32(index)];
}

fn cubic_weight(x: f32) -> f32 {
  let a = -0.5;
  let ax = abs(x);
  let ax2 = ax * ax;
  let ax3 = ax2 * ax;
  if (ax <= 1.0) {
    return (a + 2.0) * ax3 - (a + 3.0) * ax2 + 1.0;
  }
  if (ax < 2.0) {
    return a * ax3 - 5.0 * a * ax2 + 8.0 * a * ax - 4.0 * a;
  }
  return 0.0;
}

fn sample_source_preview(slot_plus_one: f32, uv: vec2<f32>) -> vec4<f32> {
  let slot = clamp(i32(floor(slot_plus_one - 1.0)), 0, MAX_SOURCE_PREVIEW_SLOTS - 1);
  let coord = clamp(uv, vec2<f32>(0.0), vec2<f32>(0.9999)) * f32(SOURCE_PREVIEW_SIZE) - vec2<f32>(0.5);
  let base = floor(coord);
  let f = fract(coord);
  var sampled = vec4<f32>(0.0);
  var total = 0.0;
  for (var oy: i32 = -1; oy <= 2; oy = oy + 1) {
    let wy = cubic_weight(f.y - f32(oy));
    for (var ox: i32 = -1; ox <= 2; ox = ox + 1) {
      let wx = cubic_weight(f.x - f32(ox));
      let w = wx * wy;
      sampled += sample_source_preview_pixel(slot, i32(base.x) + ox, i32(base.y) + oy) * w;
      total += w;
    }
  }
  return sampled / max(total, 0.0001);
}

// The store's slot count bounds every slot the layer records name; a
// tighter bound once drew another layer's picture in place of a high slot.
fn safe_source_slot(slot: i32) -> i32 {
  return clamp(slot, 0, source_frame_count() - 1);
}

fn sample_source_frame_texel(slot: i32, x: i32, y: i32) -> vec4<f32> {
  let safe_slot = safe_source_slot(slot);
  let dims = source_frame_dims(safe_slot);
  let sx = clamp(x, 0, dims.x - 1);
  let sy = clamp(y, 0, dims.y - 1);
  return source_frame_load(safe_slot, vec2<i32>(sx, sy));
}

fn sample_source_frame_linear(slot: i32, uv: vec2<f32>) -> vec4<f32> {
  let sample_uv = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0));
  return source_frame_sample(safe_source_slot(slot), source_frame_sampler, sample_uv);
}

fn sample_source_frame_live(slot: i32, uv: vec2<f32>) -> vec4<f32> {
  let sample_uv = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0));
  // Streaming video replaces level zero every frame and deliberately skips
  // per-frame mip generation. Pin live media to the resident level so the
  // sampler can never select an untouched (black) mip.
  return source_frame_sample(safe_source_slot(slot), source_frame_sampler, sample_uv);
}

fn sample_source_frame_minified(slot: i32, uv: vec2<f32>, footprint: f32) -> vec4<f32> {
  let dims = vec2<f32>(source_frame_dims(safe_source_slot(slot)));
  let texel = vec2<f32>(1.0) / max(dims, vec2<f32>(1.0));
  let radius = clamp(footprint * 0.42, 0.75, 3.25);
  let sample_uv = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0));
  let center = sample_source_frame_linear(slot, sample_uv);
  let axis_x = texel * vec2<f32>(radius, 0.0);
  let axis_y = texel * vec2<f32>(0.0, radius);
  let diag = texel * vec2<f32>(radius * 0.70710678);
  var sampled = center * 0.28;
  sampled += sample_source_frame_linear(slot, sample_uv + axis_x) * 0.11;
  sampled += sample_source_frame_linear(slot, sample_uv - axis_x) * 0.11;
  sampled += sample_source_frame_linear(slot, sample_uv + axis_y) * 0.11;
  sampled += sample_source_frame_linear(slot, sample_uv - axis_y) * 0.11;
  sampled += sample_source_frame_linear(slot, sample_uv + diag) * 0.07;
  sampled += sample_source_frame_linear(slot, sample_uv - diag) * 0.07;
  sampled += sample_source_frame_linear(slot, sample_uv + vec2<f32>(diag.x, -diag.y)) * 0.07;
  sampled += sample_source_frame_linear(slot, sample_uv + vec2<f32>(-diag.x, diag.y)) * 0.07;
  let blur_amount = smoothstep(1.25, 3.25, footprint);
  return mix(center, max(sampled, vec4<f32>(0.0)), blur_amount);
}

fn sample_source_frame(slot_code: f32, uv: vec2<f32>) -> vec4<f32> {
  let slot = safe_source_slot(i32(floor(slot_code - SOURCE_FRAME_SLOT_OFFSET - 1.0)));
  let sample_uv = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0));
  return sample_source_frame_linear(slot, sample_uv);
}

fn sample_source_content(slot_code: f32, uv: vec2<f32>, layer_index: u32) -> vec4<f32> {
  if (slot_code >= SOURCE_FRAME_SLOT_OFFSET) {
    let rect = layers[layer_index].source_rect;
    let slot = safe_source_slot(i32(floor(slot_code - SOURCE_FRAME_SLOT_OFFSET - 1.0)));
    let sample_uv = rect.xy + uv * rect.zw;
    if (layers[layer_index].info.z > 2.5 && layers[layer_index].info.z < 3.5) {
      return sample_source_frame_live(slot, sample_uv);
    }
    return sample_source_frame(slot_code, sample_uv);
  }
  return sample_source_preview(slot_code, uv);
}

/// sample_source_content at mip level `lod` (0 or less: exactly the level
/// zero read sample_source_content makes).
fn sample_source_content_lod(slot_code: f32, uv: vec2<f32>, layer_index: u32, lod: f32) -> vec4<f32> {
  if (lod <= 0.0 || slot_code < SOURCE_FRAME_SLOT_OFFSET) {
    return sample_source_content(slot_code, uv, layer_index);
  }
  let rect = layers[layer_index].source_rect;
  let slot = safe_source_slot(i32(floor(slot_code - SOURCE_FRAME_SLOT_OFFSET - 1.0)));
  let sample_uv = clamp(rect.xy + uv * rect.zw, vec2<f32>(0.0), vec2<f32>(1.0));
  return source_frame_sample_lod(slot, source_frame_sampler, sample_uv, lod);
}

/// The mip level a screen pixel's footprint asks for: `duv_dx`, `duv_dy`
/// are how far the layer's content UV moves across one output pixel. The
/// isotropic level the hardware would pick from the same derivatives.
fn source_content_lod(slot_code: f32, layer_index: u32, duv_dx: vec2<f32>, duv_dy: vec2<f32>) -> f32 {
  let slot = safe_source_slot(i32(floor(slot_code - SOURCE_FRAME_SLOT_OFFSET - 1.0)));
  let texels = vec2<f32>(source_frame_dims(slot)) * layers[layer_index].source_rect.zw;
  let rho = max(length(duv_dx * texels), length(duv_dy * texels));
  if (!(rho > 1.0)) { return 0.0; }
  return min(log2(rho), 16.0);
}

/// Quad-local UV at p, unclamped, by the map the layer draws with: (ok, u, v).
fn layer_local_raw(p: vec2<f32>, layer_index: u32, tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>) -> vec3<f32> {
  if (layers[layer_index].fast_flags.y == 1u) {
    return quad_local_uv_reach(p, tl, tr, br, bl, pool_mesh(layer_index, 0u));
  }
  if ((layers[layer_index].fast_flags.w & 2u) != 0u) {
    let raw = quad_perspective_raw(p, tl, tr, br, bl);
    if (raw.z >= 0.0) { return vec3<f32>(raw.z, raw.xy); }
  }
  let uv = inverse_bilinear(p, tl, tr, br, bl);
  return vec3<f32>(1.0, uv);
}

/// How far quad-local UV moves for a step `step` in layer (canvas) UV from
/// `p`, whose local UV is `local_uv`: forward, or backward when the forward
/// point has no solution.
fn layer_local_step(p: vec2<f32>, step: vec2<f32>, local_uv: vec2<f32>, layer_index: u32,
    tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>) -> vec2<f32> {
  let forward = layer_local_raw(p + step, layer_index, tl, tr, br, bl);
  if (forward.x > 0.5) { return forward.yz - local_uv; }
  let backward = layer_local_raw(p - step, layer_index, tl, tr, br, bl);
  if (backward.x > 0.5) { return local_uv - backward.yz; }
  return vec2<f32>(0.0);
}

/// Mip level for a source-frame layer at this pixel: the chain from canvas
/// UV through the corner pin, the mesh cell and the content mapping
/// (layer_sample_uv), stepped one output pixel along x and along y.
fn layer_source_lod(layer_index: u32, p: vec2<f32>, step_x: vec2<f32>, step_y: vec2<f32>,
    local_uv: vec2<f32>, rest_uv: vec2<f32>, sample_uv: vec2<f32>,
    tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>) -> f32 {
  var local_x: vec2<f32>;
  var local_y: vec2<f32>;
  if ((layers[layer_index].fast_flags.w & 2u) != 0u) {
    local_x = layer_local_step(p, step_x, local_uv, layer_index, tl, tr, br, bl);
    local_y = layer_local_step(p, step_y, local_uv, layer_index, tl, tr, br, bl);
  } else {
    // The bilinear corner map (and a Bezier mesh's continuation of it):
    // its inverse Jacobian at local_uv, rather than two more inversions.
    let g = tl - tr + br - bl;
    let du = tr - tl + g * local_uv.y;
    let dv = bl - tl + g * local_uv.x;
    let det = cross2(du, dv);
    if (abs(det) < 1e-12) { return 0.0; }
    local_x = vec2<f32>(cross2(step_x, dv), cross2(du, step_x)) / det;
    local_y = vec2<f32>(cross2(step_y, dv), cross2(du, step_y)) / det;
  }
  let rest_x = rest_uv + layer_mesh_rest_step(layer_index, rest_uv, local_x);
  let rest_y = rest_uv + layer_mesh_rest_step(layer_index, rest_uv, local_y);
  let duv_x = layer_sample_uv(rest_x, layer_index).xy - sample_uv;
  let duv_y = layer_sample_uv(rest_y, layer_index).xy - sample_uv;
  return source_content_lod(layers[layer_index].info.w, layer_index, duv_x, duv_y);
}

fn source_content_for_layer(sampled: vec4<f32>, source_kind: f32) -> vec4<f32> {
  if (source_kind >= 9.0 && sampled.a > 0.0001) {
    return vec4<f32>(sampled.rgb / sampled.a, sampled.a);
  }
  return sampled;
}

// Surface-space transform for warped shapes. The shape is a
// deformable surface — handles move the GEOMETRY, and both the mask and the
// content are evaluated in the surface's local space, so they deform as one.
fn native_shape_surface_uv(local_uv: vec2<f32>, layer_index: u32) -> vec2<f32> {
  let warp_kind = i32(floor(pool_shape(layer_index, 2u).w + 0.5));
  if (warp_kind == 1) {
    let pts0 = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(0), 31u));
    let pts1 = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(1), 31u));
    let pts2 = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(2), 31u));
    var w = native_inverse_quad_warp(local_uv, pts0.xy, pts0.zw, pts1.xy, pts1.zw);
    let center_offset = pts2.xy - vec2<f32>(0.5);
    let center_weight = 1.0 - smoothstep(0.0, 0.5, length(w - vec2<f32>(0.5)));
    w = w - center_offset * center_weight * 0.6;
    return w;
  }
  return local_uv;
}

// Mean-value coordinates: content-follow for warped custom polygons. Maps a
// pixel inside the CURRENT (dragged) polygon back to the BASE outline the
// content was authored against, so the texture stretches smoothly with the
// dragged vertices.
fn native_custom_mvc_vertex(layer_index: u32, i: i32) -> vec2<f32> {
  let packed = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(i / 2), 31u));
  return select(packed.zw, packed.xy, (i % 2) == 0);
}

fn native_custom_mvc_base(layer_index: u32, i: i32) -> vec2<f32> {
  let packed = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(16 + i / 2), 31u));
  return select(packed.zw, packed.xy, (i % 2) == 0);
}

// tan(angle/2) at `p` between the edges to vertices a and b, signed by winding.
fn native_mvc_half_tan(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> f32 {
  let e_a = a - p;
  let e_b = b - p;
  let cross_z = e_a.x * e_b.y - e_a.y * e_b.x;
  let denom = select(cross_z, sign(cross_z) * 0.000001, abs(cross_z) < 0.000001);
  return (length(e_a) * length(e_b) - dot(e_a, e_b)) / denom;
}

// One pass with the previous edge's value carried along (no per-pixel
// arrays: they spilled out of registers and made every pixel of a custom
// shape layer slow); vertex 0, which needs the last edge, is added at the end.
fn native_custom_mvc_uv(p: vec2<f32>, layer_index: u32) -> vec2<f32> {
  let count = min(32, i32(floor(pool_shape(layer_index, 2u).x + 0.5)));
  if (count < 3) {
    return p;
  }
  let v0 = native_custom_mvc_vertex(layer_index, 0);
  let d0 = length(v0 - p);
  if (d0 < 0.0005) { return native_custom_mvc_base(layer_index, 0); }
  var uv = vec2<f32>(0.0);
  var wsum = 0.0;
  var v_i = v0;
  var tan_prev = 0.0;
  var tan_first = 0.0;
  for (var i: i32 = 0; i < 32; i = i + 1) {
    if (i >= count) { break; }
    let next = (i + 1) % count;
    let v_n = native_custom_mvc_vertex(layer_index, next);
    if (next != 0 && length(v_n - p) < 0.0005) { return native_custom_mvc_base(layer_index, next); }
    let tan_i = native_mvc_half_tan(p, v_i, v_n);
    if (i == 0) {
      tan_first = tan_i;
    } else {
      let w_i = (tan_prev + tan_i) / max(length(v_i - p), 0.0005);
      uv = uv + native_custom_mvc_base(layer_index, i) * w_i;
      wsum = wsum + w_i;
    }
    tan_prev = tan_i;
    v_i = v_n;
  }
  // Vertex 0: its edges are the last one (tan_prev) and the first.
  let w0 = (tan_prev + tan_first) / max(d0, 0.0005);
  uv = uv + native_custom_mvc_base(layer_index, 0) * w0;
  wsum = wsum + w0;
  if (abs(wsum) < 0.000001) {
    return p;
  }
  return uv / wsum;
}

/// How far `p` lies outside a custom shape's bounding box (0 inside it), in
/// the shape's own UV.
fn native_custom_box_outside(p: vec2<f32>, layer_index: u32) -> f32 {
  let bb = pool_shape(layer_index, 1u);
  let d = max(max(bb.xy - p, p - (bb.xy + bb.zw)), vec2<f32>(0.0));
  return length(d);
}

// Iterative inverse bilinear: find uv such that bilerp(quad, uv) = p.
fn native_inverse_quad_warp(p: vec2<f32>, tl: vec2<f32>, tr: vec2<f32>, bl: vec2<f32>, br: vec2<f32>) -> vec2<f32> {
  var uv = vec2<f32>(0.5, 0.5);
  for (var i = 0; i < 6; i = i + 1) {
    let top = mix(tl, tr, uv.x);
    let bottom = mix(bl, br, uv.x);
    let predicted = mix(top, bottom, uv.y);
    let error = p - predicted;
    let d_x = mix(tr - tl, br - bl, uv.y);
    let d_y = bottom - top;
    let det = d_x.x * d_y.y - d_x.y * d_y.x;
    if (abs(det) < 0.00001) { break; }
    uv = uv + vec2<f32>(
      (error.x * d_y.y - error.y * d_y.x) / det,
      (d_x.x * error.y - d_x.y * error.x) / det
    );
  }
  return uv;
}

fn native_barycentric(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>, c: vec2<f32>) -> vec3<f32> {
  let v0 = b - a;
  let v1 = c - a;
  let v2 = p - a;
  let d00 = dot(v0, v0);
  let d01 = dot(v0, v1);
  let d11 = dot(v1, v1);
  let d20 = dot(v2, v0);
  let d21 = dot(v2, v1);
  let denom = d00 * d11 - d01 * d01;
  if (abs(denom) < 0.000001) {
    return vec3<f32>(1.0, 0.0, 0.0);
  }
  let v = (d11 * d20 - d01 * d21) / denom;
  let w = (d00 * d21 - d01 * d20) / denom;
  return vec3<f32>(1.0 - v - w, v, w);
}

fn layer_sample_uv(raw_uv: vec2<f32>, layer_index: u32) -> vec3<f32> {
  var sampled_uv = raw_uv;
  // Shape control-point warp. Kind 1: circle quad+center —
  // content is bilinearly warped through the 4 corner handles and pulled
  // toward the center handle. Kind 2: triangle — content is barycentrically
  // remapped so it stretches with the dragged vertices.
  let warp_kind = i32(floor(pool_shape(layer_index, 2u).w + 0.5));
  let content_follow = pool_shape(layer_index, 2u).z >= 0.5;
  if (warp_kind == 1 && content_follow) {
    sampled_uv = clamp(native_shape_surface_uv(raw_uv, layer_index), vec2<f32>(0.0), vec2<f32>(1.0));
  } else if (warp_kind == 3 && native_custom_box_outside(raw_uv, layer_index) < 0.02) {
    sampled_uv = clamp(native_custom_mvc_uv(raw_uv, layer_index), vec2<f32>(0.0), vec2<f32>(1.0));
  } else if (warp_kind == 2 && content_follow) {
    let pts0 = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(0), 31u));
    let pts1 = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(1), 31u));
    let bc = native_barycentric(raw_uv, pts0.xy, pts0.zw, pts1.xy);
    if (bc.x >= 0.0 && bc.y >= 0.0 && bc.z >= 0.0) {
      let d0 = vec2<f32>(0.5, 0.1);
      let d1 = vec2<f32>(0.1, 0.9);
      let d2 = vec2<f32>(0.9, 0.9);
      sampled_uv = clamp(d0 * bc.x + d1 * bc.y + d2 * bc.z, vec2<f32>(0.0), vec2<f32>(1.0));
    }
  }
  // Custom-shape content fit: 1 = warp (stretch content into the polygon's
  // bounding box), 2 = fill (aspect-preserving cover of the bbox). shape2
  // carries the polygon bbox [minX, minY, sizeX, sizeY] for custom shapes.
  if (pool_shape(layer_index, 0u).x >= 5.5 && warp_kind != 3) {
    let fit = i32(floor(pool_shape(layer_index, 2u).z + 0.5));
    if (fit >= 1) {
      let bb_min = pool_shape(layer_index, 1u).xy;
      let bb_size = max(pool_shape(layer_index, 1u).zw, vec2<f32>(0.0001));
      var fitted = (sampled_uv - bb_min) / bb_size;
      if (fit == 2) {
        let bb_aspect = bb_size.x / bb_size.y;
        if (bb_aspect > 1.0) {
          fitted.y = (fitted.y - 0.5) / bb_aspect + 0.5;
        } else {
          fitted.x = (fitted.x - 0.5) * bb_aspect + 0.5;
        }
      }
      sampled_uv = clamp(fitted, vec2<f32>(0.0), vec2<f32>(1.0));
    }
  }
  if (layers[layer_index].uv1.z > 0.5) {
    sampled_uv.x = 1.0 - sampled_uv.x;
  }
  if (layers[layer_index].uv1.w > 0.5) {
    sampled_uv.y = 1.0 - sampled_uv.y;
  }

  var content_mask = 1.0;
  let fit_mode = i32(floor(layers[layer_index].uv1.x + 0.5));
  let ratio = max(layers[layer_index].uv1.y, 0.0001);
  if (fit_mode == 1) {
    if (ratio > 1.0) {
      sampled_uv.x = (sampled_uv.x - 0.5) / ratio + 0.5;
    } else {
      sampled_uv.y = (sampled_uv.y - 0.5) * ratio + 0.5;
    }
  } else if (fit_mode == 2) {
    if (ratio > 1.0) {
      sampled_uv.y = (sampled_uv.y - 0.5) * ratio + 0.5;
    } else {
      sampled_uv.x = (sampled_uv.x - 0.5) / ratio + 0.5;
    }
    let in_bounds = sampled_uv.x >= 0.0 && sampled_uv.x <= 1.0 && sampled_uv.y >= 0.0 && sampled_uv.y <= 1.0;
    content_mask = select(0.0, 1.0, in_bounds);
  }

  sampled_uv = layers[layer_index].uv0.xy + sampled_uv * layers[layer_index].uv0.zw;
  return vec3<f32>(sampled_uv, content_mask);
}

fn hue_rotate(c: vec3<f32>, turns: f32) -> vec3<f32> {
  let angle = turns * 6.2831853;
  let co = cos(angle);
  let si = sin(angle);
  return vec3<f32>(
    dot(c, vec3<f32>(0.299 + 0.701 * co + 0.168 * si, 0.587 - 0.587 * co + 0.330 * si, 0.114 - 0.114 * co - 0.497 * si)),
    dot(c, vec3<f32>(0.299 - 0.299 * co - 0.328 * si, 0.587 + 0.413 * co + 0.035 * si, 0.114 - 0.114 * co + 0.292 * si)),
    dot(c, vec3<f32>(0.299 - 0.300 * co + 1.250 * si, 0.587 - 0.588 * co - 1.050 * si, 0.114 + 0.886 * co - 0.203 * si))
  );
}

fn apply_native_effect(color_in: vec3<f32>, effect: vec4<f32>, uv: vec2<f32>, t: f32) -> vec3<f32> {
  let op = i32(floor(effect.x + 0.5));
  let amount = effect.y;
  let color = max(color_in, vec3<f32>(0.0));
  let luma = dot(color, vec3<f32>(0.299, 0.587, 0.114));
  if (op == 1) {
    return mix(color, vec3<f32>(1.0) - color, clamp(amount, 0.0, 1.0));
  }
  if (op == 2) {
    return mix(color, vec3<f32>(luma), clamp(amount, 0.0, 1.0));
  }
  if (op == 3) {
    return color * max(0.0, amount);
  }
  if (op == 4) {
    return (color - vec3<f32>(0.5)) * max(0.0, amount) + vec3<f32>(0.5);
  }
  if (op == 5) {
    return pow(max(color, vec3<f32>(0.0)), vec3<f32>(1.0 / max(0.05, amount)));
  }
  if (op == 6) {
    return mix(vec3<f32>(luma), color, max(0.0, amount));
  }
  if (op == 7) {
    return hue_rotate(color, amount);
  }
  if (op == 8) {
    let levels = max(2.0, floor(amount + 0.5));
    return floor(clamp(color, vec3<f32>(0.0), vec3<f32>(1.0)) * levels + vec3<f32>(0.5)) / levels;
  }
  if (op == 9) {
    let grain_uv = uv * u.resolution.xy * 0.42 + vec2<f32>(t * 19.0, u.frame_count * 0.37);
    let n = value_noise(grain_uv) - 0.5;
    return color + vec3<f32>(n * clamp(amount, 0.0, 1.0) * 0.72);
  }
  return color;
}

fn apply_native_effects(color: vec3<f32>, layer_index: u32, uv: vec2<f32>, t: f32) -> vec3<f32> {
  let count = i32(floor(layers[layer_index].style.y + 0.5));
  var out = color;
  if (count > 0) { out = apply_native_effect(out, pool_fx(layer_index, 2u), uv, t); }
  if (count > 1) { out = apply_native_effect(out, pool_fx(layer_index, 3u), uv, t); }
  if (count > 2) { out = apply_native_effect(out, pool_fx(layer_index, 4u), uv, t); }
  if (count > 3) { out = apply_native_effect(out, pool_fx(layer_index, 5u), uv, t); }
  return out;
}

/// Composite-stage chain: runs after every layer has blended, mirroring the
/// WebGL engine's order (composition effects, then macro bundles). Each entry
/// mixes its result back by `mix` so a macro knob at 0.5 reads as half-wet,
/// exactly like the engine's bundle mix.
fn apply_composite_effects(color_in: vec3<f32>, uv: vec2<f32>, t: f32) -> vec3<f32> {
  let count = i32(floor(u.post_count + 0.5));
  var out = color_in;
  for (var i = 0; i < count; i = i + 1) {
    let descriptor = u.post[i];
    let wet = apply_native_effect(out, descriptor, uv, t);
    out = mix(out, wet, clamp(descriptor.w, 0.0, 1.0));
  }
  return out;
}

const WARP_MESH_MAX_DIM: u32 = 16u;

fn swarp_mesh_point(index: u32) -> vec2<f32> {
  let slot = min(index / 2u, 127u);
  let packed = u.swarp_mesh[slot];
  return select(packed.zw, packed.xy, (index & 1u) == 0u);
}

fn mwarp_mesh_point(index: u32) -> vec2<f32> {
  let slot = min(index / 2u, 127u);
  let packed = u.mwarp_mesh[slot];
  return select(packed.zw, packed.xy, (index & 1u) == 0u);
}

/// Solve for the (u, v) inside a quad that maps to `p`. Returns values
/// outside 0..1 when `p` lies outside the quad, which callers use as the
/// containment test. Same solver the layer mesh warp uses.
fn warp_inverse_bilinear(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>, c: vec2<f32>, d: vec2<f32>) -> vec2<f32> {
  return inverse_bilinear(p, a, b, c, d);
}

fn swarp_mesh_tangent(index: u32, side: u32) -> vec2<f32> {
  let packed = u.swarp_tangents[min(index * 2u + (side >> 1u), 511u)];
  return select(packed.zw, packed.xy, (side & 1u) == 0u);
}

fn mwarp_mesh_tangent(index: u32, side: u32) -> vec2<f32> {
  let packed = u.mwarp_tangents[min(index * 2u + (side >> 1u), 511u)];
  return select(packed.zw, packed.xy, (side & 1u) == 0u);
}

fn swarp_mesh_patch(row: u32, col: u32, cols: u32) -> MeshPatch {
  let ia = row * cols + col;
  let ib = ia + 1u;
  let id = ia + cols;
  let ic = id + 1u;
  return mesh_patch_build(
    swarp_mesh_point(ia), swarp_mesh_point(ib), swarp_mesh_point(ic), swarp_mesh_point(id),
    swarp_mesh_tangent(ia, MESH_TANGENT_RIGHT), swarp_mesh_tangent(ia, MESH_TANGENT_DOWN),
    swarp_mesh_tangent(ib, MESH_TANGENT_LEFT), swarp_mesh_tangent(ib, MESH_TANGENT_DOWN),
    swarp_mesh_tangent(ic, MESH_TANGENT_LEFT), swarp_mesh_tangent(ic, MESH_TANGENT_UP),
    swarp_mesh_tangent(id, MESH_TANGENT_RIGHT), swarp_mesh_tangent(id, MESH_TANGENT_UP),
  );
}

fn mwarp_mesh_patch(row: u32, col: u32, cols: u32) -> MeshPatch {
  let ia = row * cols + col;
  let ib = ia + 1u;
  let id = ia + cols;
  let ic = id + 1u;
  return mesh_patch_build(
    mwarp_mesh_point(ia), mwarp_mesh_point(ib), mwarp_mesh_point(ic), mwarp_mesh_point(id),
    mwarp_mesh_tangent(ia, MESH_TANGENT_RIGHT), mwarp_mesh_tangent(ia, MESH_TANGENT_DOWN),
    mwarp_mesh_tangent(ib, MESH_TANGENT_LEFT), mwarp_mesh_tangent(ib, MESH_TANGENT_DOWN),
    mwarp_mesh_tangent(ic, MESH_TANGENT_LEFT), mwarp_mesh_tangent(ic, MESH_TANGENT_UP),
    mwarp_mesh_tangent(id, MESH_TANGENT_RIGHT), mwarp_mesh_tangent(id, MESH_TANGENT_UP),
  );
}

/// Master Warp Bezier mesh: the control points are destinations, so each
/// pixel inverts the Coons patch of the cell it lands in, with the same
/// nearby-first search and bounds rejection as layer_mesh_uv. It is a
/// separate loop only because the fs_output pipeline has no layer buffer.
fn mwarp_mesh_uv_bezier(q: vec2<f32>, rows: u32, cols: u32) -> vec3<f32> {
  let exact_search = rows <= 4u && cols <= 4u;
  let estimated_row = min(rows - 2u, u32(clamp(floor(q.y * f32(rows - 1u)), 0.0, f32(rows - 2u))));
  let estimated_col = min(cols - 2u, u32(clamp(floor(q.x * f32(cols - 1u)), 0.0, f32(cols - 2u))));
  for (var search = 0u; search < 2u; search = search + 1u) {
    if (search == 1u && exact_search) { break; }
    for (var row = 0u; row < WARP_MESH_MAX_DIM - 1u; row = row + 1u) {
      if (row >= rows - 1u) { break; }
      for (var col = 0u; col < WARP_MESH_MAX_DIM - 1u; col = col + 1u) {
        if (col >= cols - 1u) { break; }
        let nearby = exact_search || (row + 1u >= estimated_row && row <= estimated_row + 1u
          && col + 1u >= estimated_col && col <= estimated_col + 1u);
        if ((search == 0u && !nearby) || (search == 1u && nearby)) { continue; }
        let mesh_cell = mwarp_mesh_patch(row, col, cols);
        if (!mesh_patch_contains_bounds(mesh_cell, q)) { continue; }
        let cell = mesh_patch_uv(q, mesh_cell);
        if (cell.x > 0.5) {
          return vec3<f32>(
            (f32(col) + cell.y) / f32(cols - 1u),
            (f32(row) + cell.z) / f32(rows - 1u),
            1.0,
          );
        }
      }
    }
  }
  return vec3<f32>(q, 0.0);
}

/// Per-slice screen warp: projector UV -> master-canvas sample position.
/// Corners and mesh control points are already sample positions, so this is
/// a direct forward interpolation with no solve. A Bezier mesh evaluates
/// its cell as the Coons patch instead of the bilinear sheet.
fn slice_warp_uv(uv: vec2<f32>) -> vec2<f32> {
  let mode = i32(floor(u.swarp.x + 0.5));
  if (mode == 1) {
    let top = mix(u.swarp_c0.xy, u.swarp_c0.zw, uv.x);
    let bottom = mix(u.swarp_c1.zw, u.swarp_c1.xy, uv.x);
    return mix(top, bottom, uv.y);
  }
  if (mode == 2) {
    let rows = u32(clamp(u.swarp.y, 2.0, f32(WARP_MESH_MAX_DIM)));
    let cols = u32(clamp(u.swarp.z, 2.0, f32(WARP_MESH_MAX_DIM)));
    let fx = uv.x * f32(cols - 1u);
    let fy = uv.y * f32(rows - 1u);
    let ci = u32(clamp(floor(fx), 0.0, f32(cols - 2u)));
    let ri = u32(clamp(floor(fy), 0.0, f32(rows - 2u)));
    let su = clamp(fx - f32(ci), 0.0, 1.0);
    let sv = clamp(fy - f32(ri), 0.0, 1.0);
    if (u.swarp.w > 0.5) {
      return mesh_patch_eval(swarp_mesh_patch(ri, ci, cols), vec2<f32>(su, sv));
    }
    let p00 = swarp_mesh_point(ri * cols + ci);
    let p10 = swarp_mesh_point(ri * cols + ci + 1u);
    let p01 = swarp_mesh_point((ri + 1u) * cols + ci);
    let p11 = swarp_mesh_point((ri + 1u) * cols + ci + 1u);
    return mix(mix(p00, p10, su), mix(p01, p11, su), sv);
  }
  // Rect: the plain axis-aligned crop.
  return u.out0.xy + uv * u.out0.zw;
}

/// Master warp: FORWARD / destination semantics — the corners say where the
/// content lands on the output, so sampling has to invert them. Returns the
/// source UV in xy and 0 in z for pixels outside the warped quad, which the
/// caller paints black (pulling a corner in crops, like layer map mode).
fn master_warp_uv(uv: vec2<f32>) -> vec3<f32> {
  if (u.mwarp.x < 0.5) {
    return vec3<f32>(uv, 1.0);
  }
  let q = warp_inverse_bilinear(uv, u.mwarp_c0.xy, u.mwarp_c0.zw, u.mwarp_c1.xy, u.mwarp_c1.zw);
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) {
    return vec3<f32>(uv, 0.0);
  }
  let rows = u32(clamp(u.mwarp.y, 0.0, f32(WARP_MESH_MAX_DIM)));
  let cols = u32(clamp(u.mwarp.z, 0.0, f32(WARP_MESH_MAX_DIM)));
  if (rows < 2u || cols < 2u) {
    return vec3<f32>(q, 1.0);
  }
  if (u.mwarp.w > 0.5) {
    return mwarp_mesh_uv_bezier(q, rows, cols);
  }
  // The mesh deforms within the corner-pinned quad, so its cells have to be
  // searched: unlike the slice mesh, the control points are destinations.
  // The regular grid cell is a good first guess; neighbours cover the rest.
  let est_row = min(rows - 2u, u32(clamp(floor(q.y * f32(rows - 1u)), 0.0, f32(rows - 2u))));
  let est_col = min(cols - 2u, u32(clamp(floor(q.x * f32(cols - 1u)), 0.0, f32(cols - 2u))));
  for (var row = 0u; row < WARP_MESH_MAX_DIM - 1u; row = row + 1u) {
    if (row >= rows - 1u) { break; }
    if (row + 1u < est_row || row > est_row + 1u) { continue; }
    for (var col = 0u; col < WARP_MESH_MAX_DIM - 1u; col = col + 1u) {
      if (col >= cols - 1u) { break; }
      if (col + 1u < est_col || col > est_col + 1u) { continue; }
      let a = mwarp_mesh_point(row * cols + col);
      let b = mwarp_mesh_point(row * cols + col + 1u);
      let c = mwarp_mesh_point((row + 1u) * cols + col + 1u);
      let d = mwarp_mesh_point((row + 1u) * cols + col);
      let t = warp_inverse_bilinear(q, a, b, c, d);
      if (t.x >= 0.0 && t.x <= 1.0 && t.y >= 0.0 && t.y <= 1.0) {
        return vec3<f32>(
          (f32(col) + t.x) / f32(cols - 1u),
          (f32(row) + t.y) / f32(rows - 1u),
          1.0,
        );
      }
    }
  }
  return vec3<f32>(q, 0.0);
}

const SCREEN_MASK_MAX: i32 = 8;
const SCREEN_MASK_FLAT_POINTS: i32 = 128;

fn screen_mask_point(index: i32) -> vec2<f32> {
  let slot = clamp(index / 2, 0, 511);
  let packed = u.smask_pts[slot];
  return select(packed.zw, packed.xy, (index % 2) == 0);
}

/// Coverage of one screen mask polygon at `uv`: 1 inside, ramping to 0 over
/// `feather` UV units measured inward from the edge, 0 outside. Same ray
/// crossing and edge distance test as native_polygon_mask. A curved mask is
/// its flattened polyline (flatten_screen_mask), whose distance field stays
/// within the flattening tolerance of the curve's, so the feather follows
/// the curve. Pixels outside the padded bounds have no crossing to count.
fn screen_mask_coverage(uv: vec2<f32>, mask_index: i32) -> f32 {
  let info = u.smask_info[mask_index];
  let start = i32(floor(info.x + 0.5));
  let count = min(i32(floor(info.y + 0.5)), SCREEN_MASK_FLAT_POINTS);
  if (count < 3) { return 0.0; }
  let bounds = u.smask_bounds[mask_index];
  if (any(uv < bounds.xy) || any(uv > bounds.zw)) { return 0.0; }
  var crossings = 0;
  var min_edge_distance = 1000.0;
  for (var i: i32 = 0; i < SCREEN_MASK_FLAT_POINTS; i = i + 1) {
    if (i >= count) { break; }
    let a = screen_mask_point(start + i);
    let b = screen_mask_point(start + ((i + 1) % count));
    let crosses = ((a.y <= uv.y && b.y > uv.y) || (a.y > uv.y && b.y <= uv.y)) &&
      (uv.x < (b.x - a.x) * (uv.y - a.y) / max(abs(b.y - a.y), 0.000001) * sign(b.y - a.y) + a.x);
    if (crosses) { crossings = crossings + 1; }
    min_edge_distance = min(min_edge_distance, segment_distance(uv, a, b));
  }
  if ((crossings % 2) != 1) { return 0.0; }
  let feather = max(0.0, info.z);
  if (feather > 0.001) {
    return smoothstep(0.0, feather, min_edge_distance);
  }
  return 1.0;
}

/// Per-screen mask stack, evaluated in the screen's content UV (after
/// rotation, before the crop / warp sample) so it rides along with a
/// re-pinned projector. Normal masks keep the union of their insides (no
/// normal mask keeps everything); each inverted mask then cuts a hole.
fn screen_mask_alpha(uv: vec2<f32>) -> f32 {
  let count = min(i32(floor(u.smask.x + 0.5)), SCREEN_MASK_MAX);
  if (count <= 0) { return 1.0; }
  let keep_count = i32(floor(u.smask.y + 0.5));
  var keep = select(1.0, 0.0, keep_count > 0);
  var cut = 1.0;
  for (var m: i32 = 0; m < SCREEN_MASK_MAX; m = m + 1) {
    if (m >= count) { break; }
    let coverage = screen_mask_coverage(uv, m);
    if (u.smask_info[m].w > 0.5) {
      cut = cut * (1.0 - coverage);
    } else {
      keep = max(keep, coverage);
    }
  }
  return clamp(keep * cut, 0.0, 1.0);
}

/// Alignment test patterns, drawn OVER the composited frame on the output.
/// Codes mirror TestPatternType: 1 grid, 2 crosshair, 3 colour bars,
/// 4 white, 5 gradient, 6 checkerboard. Patterns draw in screen space
/// (pre-warp UV) so a keystoned rig shows the pattern through its warp —
/// which is the whole point of an alignment pattern.
fn apply_test_pattern(color_in: vec3<f32>, uv: vec2<f32>, aspect: f32) -> vec3<f32> {
  let code = i32(floor(u.dome2.w + 0.5));
  // 7 and 8 are Screen alignment aids, drawn by fs_output.
  if (code <= 0 || code > 6) { return color_in; }
  if (code == 4) { return vec3<f32>(1.0); }
  if (code == 5) {
    return vec3<f32>(uv.x, uv.y, 1.0 - uv.x);
  }
  if (code == 6) {
    let cells = 8.0;
    let cx = floor(uv.x * cells * aspect);
    let cy = floor(uv.y * cells);
    let odd = (cx + cy) - 2.0 * floor((cx + cy) / 2.0);
    return vec3<f32>(select(0.08, 0.92, odd > 0.5));
  }
  if (code == 3) {
    let bars = array<vec3<f32>, 7>(
      vec3<f32>(1.0, 1.0, 1.0), vec3<f32>(1.0, 1.0, 0.0), vec3<f32>(0.0, 1.0, 1.0),
      vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 1.0), vec3<f32>(1.0, 0.0, 0.0),
      vec3<f32>(0.0, 0.0, 1.0));
    let index = i32(clamp(floor(uv.x * 7.0), 0.0, 6.0));
    return bars[index];
  }
  // Grid and crosshair overlay the content rather than replacing it, so
  // alignment can happen against live footage.
  var out = color_in * 0.35;
  let px = 1.0 / max(u.resolution.x, 1.0);
  let py = 1.0 / max(u.resolution.y, 1.0);
  if (code == 1) {
    let cols = 12.0;
    let rows = 12.0 / aspect;
    let gx = abs(fract(uv.x * cols) - 0.5);
    let gy = abs(fract(uv.y * rows) - 0.5);
    let line = max(step(gx, px * cols * 1.2), step(gy, py * rows * 1.2));
    out = mix(out, vec3<f32>(0.0, 1.0, 0.55), line);
  }
  let cx = abs(uv.x - 0.5);
  let cy = abs(uv.y - 0.5);
  let cross = max(step(cx, px * 1.5), step(cy, py * 1.5));
  let ring = abs(length(vec2<f32>((uv.x - 0.5) * aspect, uv.y - 0.5)) - 0.25);
  let circle = step(ring, px * 2.0);
  if (code == 2 || code == 1) {
    out = mix(out, vec3<f32>(1.0, 0.3, 0.9), max(cross, circle));
  }
  return out;
}

/// Output rotation, in quarter turns, matching opaqueOutputFragmentShader.
fn output_rotate_uv(uv: vec2<f32>) -> vec2<f32> {
  let index = i32(floor(u.out1.x + 0.5));
  if (index == 1) { return vec2<f32>(uv.y, 1.0 - uv.x); }
  if (index == 2) { return vec2<f32>(1.0 - uv.x, 1.0 - uv.y); }
  if (index == 3) { return vec2<f32>(1.0 - uv.y, uv.x); }
  return uv;
}

/// Screen UV -> composition UV: rotation then crop. The compositor has no
/// intermediate texture to resample, so the output transform runs as an
/// inverse map on the sampling coordinate instead of a blit — which also
/// means cropping costs no resolution.
fn projector_local_uv(uv: vec2<f32>) -> vec3<f32> {
  let enabled = u.projector_calibration[2].w;
  if (enabled < -0.5) { return vec3(uv, 0.0); }
  if (enabled < 0.5) { return vec3(uv, 1.0); }
  let p = vec3(uv.x, 1.0-uv.y, 1.0);
  let z = dot(u.projector_calibration[2].xyz, p);
  if (abs(z)<0.000001) { return vec3(uv,0.0); }
  let q = vec2(dot(u.projector_calibration[0].xyz,p), dot(u.projector_calibration[1].xyz,p))/z;
  let valid = all(q>=vec2(0.0)) && all(q<=vec2(1.0));
  return vec3(q.x,1.0-q.y,select(0.0,1.0,valid));
}
fn calibrated_overlap(uv: vec2<f32>) -> f32 {
  if (u.projector_calibration[4].x < 0.5) { return 1.0; }
  let local = projector_local_uv(uv);
  let composition_uv = slice_warp_uv(output_rotate_uv(local.xy));
  let band = u.projector_calibration[3];
  let start = mix(band.x,band.y,1.0-composition_uv.y);
  let end = mix(band.z,band.w,1.0-composition_uv.y);
  let weight = clamp((composition_uv.x-start)/max(end-start,0.000001),0.0,1.0);
  // The ramp is linear in light, which sums to one on a projector with a
  // standard 2.2 response. Row 4 z reshapes it (2.2 / projector gamma) so a
  // darker or brighter projector mode still sums to the unblended level.
  let shape = u.projector_calibration[4].z;
  let exponent = select(1.0, shape, shape > 0.01);
  let side = select(1.0-weight,weight,u.projector_calibration[4].y>0.5);
  return pow(side, exponent);
}

/// 3x5 digit glyphs, three bits per row from the top, bit 14 = top left.
fn digit_bits(d: i32) -> u32 {
  switch d {
    case 0 { return 0x7B6Fu; }
    case 1 { return 0x2C97u; }
    case 2 { return 0x73E7u; }
    case 3 { return 0x73CFu; }
    case 4 { return 0x5BC9u; }
    case 5 { return 0x79CFu; }
    case 6 { return 0x79EFu; }
    case 7 { return 0x7249u; }
    case 8 { return 0x7BEFu; }
    default { return 0x7BCFu; }
  }
  // Unreachable (the switch returns on every path), for D3D12's FXC,
  // which wants a return after it (X3507).
  return 0u;
}

/// Coverage of `value` (0-999, no leading zeros) in a box 11 units wide and
/// 5 tall; `p` is 0..1 across that box with y down.
fn number_coverage(p: vec2<f32>, value: i32) -> f32 {
  if (p.x < 0.0 || p.x >= 1.0 || p.y < 0.0 || p.y >= 1.0) { return 0.0; }
  let count = select(select(1, 2, value >= 10), 3, value >= 100);
  // Centre the digits that are actually drawn.
  let width = f32(count) * 4.0 - 1.0;
  let x = p.x * 11.0 - (11.0 - width) * 0.5;
  if (x < 0.0 || x >= width) { return 0.0; }
  let slot = i32(floor(x / 4.0));
  let gx = i32(floor(x - f32(slot) * 4.0));
  if (gx > 2) { return 0.0; }
  var divisor = 1;
  for (var i = slot; i < count - 1; i = i + 1) { divisor = divisor * 10; }
  let digit = (value / divisor) % 10;
  let gy = i32(clamp(floor(p.y * 5.0), 0.0, 4.0));
  let bit = u32(14 - (gy * 3 + gx));
  return f32((digit_bits(digit) >> bit) & 1u);
}

/// Colour of this Screen's alignment marks: the left projector of a pair
/// draws green and the right magenta, so marks that land on each other read
/// white and a doubled mark shows which projector is off. Unpaired: white.
fn alignment_tint() -> vec3<f32> {
  if (u.projector_calibration[4].x < 0.5) { return vec3<f32>(1.0); }
  return select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 1.0), u.projector_calibration[4].y > 0.5);
}

/// Numbered alignment grid in COMPOSITION coordinates (y-up `uv`), so both
/// projectors of a pair draw the same lines, circles, diagonals and cell
/// numbers and they must coincide on the wall. Drawn without the overlap
/// fade: the band boundaries are marked in yellow instead.
fn alignment_grid(uv: vec2<f32>, dims: vec2<f32>, fade_uv: vec2<f32>) -> vec3<f32> {
  let aspect = dims.x / max(dims.y, 1.0);
  let cols = 16.0;
  let rows = max(1.0, round(cols / aspect));
  let top = vec2<f32>(uv.x, 1.0 - uv.y);
  let g = top * vec2<f32>(cols, rows);
  let gw = max(fwidth(g), vec2<f32>(0.000001));
  let px = (top - vec2<f32>(0.5)) * dims;
  let radius = length(px);
  let rw = max(fwidth(radius), 0.000001);
  let side = vec2<f32>(length(px - vec2<f32>(-0.25 * dims.x, 0.0)), length(px - vec2<f32>(0.25 * dims.x, 0.0)));
  let sw = max(fwidth(side), vec2<f32>(0.000001));
  let diag = vec2<f32>(top.x - top.y, top.x + top.y - 1.0);
  let dw = max(fwidth(diag), vec2<f32>(0.000001));
  // The fade is measured before the master warp (calibrated_overlap), so
  // its boundary lines are too; the grid itself follows the content.
  let band = u.projector_calibration[3];
  let fade = vec2<f32>(fade_uv.x, 1.0 - fade_uv.y);
  let edges = vec2<f32>(fade.x - mix(band.x, band.y, fade.y), fade.x - mix(band.z, band.w, fade.y));
  let ew = max(fwidth(edges), vec2<f32>(0.000001));
  let border = min(min(top.x, 1.0 - top.x) / max(fwidth(top.x), 0.000001), min(top.y, 1.0 - top.y) / max(fwidth(top.y), 0.000001));

  // Distances in output pixels; every mark is about three pixels wide.
  let cell = abs(fract(g + vec2<f32>(0.5)) - vec2<f32>(0.5)) / gw;
  var mark = 1.0 - smoothstep(1.0, 2.0, min(cell.x, cell.y));
  mark = max(mark, 1.0 - smoothstep(1.0, 2.0, abs(radius - 0.45 * dims.y) / rw));
  let ring = abs(side - vec2<f32>(0.22 * dims.y)) / sw;
  mark = max(mark, 1.0 - smoothstep(1.0, 2.0, min(ring.x, ring.y)));
  let slash = abs(diag) / dw;
  mark = max(mark, 0.6 * (1.0 - smoothstep(0.75, 1.75, min(slash.x, slash.y))));
  let index = floor(g);
  let number = i32(index.y * cols + index.x) + 1;
  let label = (fract(g) - vec2<f32>(0.2, 0.36)) / vec2<f32>(0.6, 0.28);
  mark = max(mark, number_coverage(label, number));

  var color = mix(vec3<f32>(0.03), alignment_tint(), mark);
  if (u.projector_calibration[4].x > 0.5) {
    let line = abs(edges) / ew;
    color = mix(color, vec3<f32>(1.0, 0.85, 0.0), 1.0 - smoothstep(1.5, 2.5, min(line.x, line.y)));
  }
  return mix(color, vec3<f32>(1.0), 1.0 - smoothstep(3.0, 4.0, border));
}

/// Auto-map stripe pattern in the projector's own raster (no geometry, no
/// rotation), top-left origin. projector_calibration[4].w carries the frame:
/// 0 white, 1 black, else 2 + ((axis * 16 + bit) * 2 + inverted), where bit 0
/// is the most significant bit of the Gray code of floor(pixel / cell). It must
/// match patternValue() in structuredLight.ts exactly: the phone decodes
/// what this draws.
fn structured_light_pattern(screen_uv: vec2<f32>, dims: vec2<f32>) -> f32 {
  // Hundreds carry the stripe size: cell = 8 << (number / 100), so a phone
  // far from the wall can ask for stripes it can resolve.
  let number = u32(max(u.projector_calibration[4].w, 0.0) + 0.5);
  let cell_px = f32(8u << min(number / 100u, 4u));
  let frame = number % 100u;
  if (frame == 0u) { return 1.0; }
  if (frame == 1u) { return 0.0; }
  let k = frame - 2u;
  let inverted = k & 1u;
  let axis = (k >> 5u) & 1u;
  let bit = (k >> 1u) & 15u;
  let px = vec2<f32>(screen_uv.x, 1.0 - screen_uv.y) * dims;
  let pos = select(px.x, px.y, axis == 1u);
  let size = select(dims.x, dims.y, axis == 1u);
  let cells = u32(ceil(size / cell_px));
  var bits = 0u;
  for (var i = 0u; i < 16u; i = i + 1u) {
    if ((1u << bits) >= cells) { break; }
    bits = bits + 1u;
  }
  if (bit >= bits) { return 0.0; }
  let cell = u32(clamp(floor(pos / cell_px), 0.0, f32(max(cells, 1u) - 1u)));
  let gray = cell ^ (cell >> 1u);
  let lit = ((gray >> (bits - 1u - bit)) & 1u) ^ inverted;
  return f32(lit);
}

/// Screen alignment aids replace a Screen's picture and skip its grade,
/// overlap fade and masks. dome2.w: 7 = numbered grid in composition space
/// (through the Screen's crop, warp and projector corners), 8 = identify.
/// Returns alpha 1 when an aid was drawn.
fn screen_alignment_aid(screen_uv: vec2<f32>, comp_uv: vec2<f32>, comp_dims: vec2<f32>, mask: f32) -> vec4<f32> {
  // The target's own aspect, from how fast its UV crosses a pixel.
  let aspect = abs(dpdy(screen_uv.y)) / max(abs(dpdx(screen_uv.x)), 0.0000001);
  let code = i32(floor(u.dome2.w + 0.5));
  let fade_uv = slice_warp_uv(output_rotate_uv(projector_local_uv(screen_uv).xy));
  if (u.dome2.z > 0.5 && code == 7) { return vec4<f32>(alignment_grid(comp_uv, comp_dims, fade_uv) * mask, 1.0); }
  if (u.dome2.z > 0.5 && code == 8) { return vec4<f32>(alignment_identify(screen_uv, aspect), 1.0); }
  // Stripes for a phone's auto map: on a Screen, or on the main output (no
  // slice mode there; code 9 only ever comes from a scan).
  if (code == 9) {
    // The raster's own size, from how fast its UV crosses a pixel; the main
    // output names the size the phone planned for (row 0, calibration off),
    // so a resized window still shows the stripes the phone expects.
    var dims = vec2<f32>(floor(1.0 / max(abs(dpdx(screen_uv.x)), 0.0000001) + 0.5), floor(1.0 / max(abs(dpdy(screen_uv.y)), 0.0000001) + 0.5));
    let planned = u.projector_calibration[0].xy;
    if (abs(u.projector_calibration[2].w) < 0.5 && planned.x > 1.5 && planned.y > 1.5) { dims = planned; }
    return vec4<f32>(vec3<f32>(structured_light_pattern(screen_uv, dims)), 1.0);
  }
  return vec4<f32>(0.0);
}

/// Identify: this Screen's number, large and upright, over a tinted field
/// with a white frame, in the projector's own raster (no geometry applied).
fn alignment_identify(screen_uv: vec2<f32>, aspect_in: f32) -> vec3<f32> {
  let quarter = i32(floor(u.out1.x + 0.5));
  let r = output_rotate_uv(screen_uv);
  let aspect = select(aspect_in, 1.0 / max(aspect_in, 0.0001), quarter == 1 || quarter == 3);
  let top = vec2<f32>(r.x, 1.0 - r.y);
  // Box 11:5 units, half the shorter side tall, centred.
  let height = select(0.5, 0.5 * aspect * 5.0 / 11.0 * 1.6, aspect < 1.0);
  let size = vec2<f32>(height * 11.0 / 5.0 / aspect, height);
  let p = (top - vec2<f32>(0.5) + size * 0.5) / size;
  let frame = min(min(screen_uv.x, 1.0 - screen_uv.x) * aspect_in, min(screen_uv.y, 1.0 - screen_uv.y));
  var color = alignment_tint() * 0.25;
  color = mix(color, vec3<f32>(1.0), number_coverage(p, i32(u.projector_calibration[4].w + 0.5)));
  return mix(color, vec3<f32>(1.0), step(frame, 0.02));
}
/// Projector pixel -> the screen's content UV, where its masks are drawn:
/// through the projector calibration and rotation, before the warp. The
/// picture is sampled through the same two steps (output_source_uv), so a
/// mask stays on the surface when a keystoned projector is corrected.
fn screen_content_uv(uv: vec2<f32>) -> vec2<f32> {
  return output_rotate_uv(projector_local_uv(uv).xy);
}
fn output_source_uv(uv: vec2<f32>) -> vec3<f32> {
  // Rotation first, so "left"/"top" always mean the projector's physical
  // edges regardless of how the screen is mounted, then the screen warp
  // (or plain crop), then the master warp underneath it.
  let local = projector_local_uv(uv);
  let rotated = output_rotate_uv(local.xy);
  let warped = slice_warp_uv(rotated);
  let result = master_warp_uv(warped);
  return vec3(result.xy,result.z*local.z);
}

fn output_color_grade(color_in: vec3<f32>) -> vec3<f32> {
  var out = color_in * max(u.out1.y, 0.0);
  out = (out - vec3<f32>(0.5)) * max(u.out1.z, 0.0) + vec3<f32>(0.5);
  return pow(max(out, vec3<f32>(0.0)), vec3<f32>(max(u.out1.w, 0.001)));
}

/// Projector soft-edge ramp. The 2D overlay painted a black gradient with
/// alpha `1 - t^(1/gamma)` over each blend band, so the surviving image
/// multiplier is `t^(1/gamma)` where t runs 0 at the panel edge to 1 at the
/// inner boundary. UV here is y-up, so the top band is measured from 1.
fn edge_blend_alpha(uv: vec2<f32>) -> f32 {
  let inv_gamma = 1.0 / max(u.dome2.y, 0.05);
  var alpha = 1.0;
  if (u.edge.x > 0.0001) {
    alpha = alpha * pow(clamp(uv.x / u.edge.x, 0.0, 1.0), inv_gamma);
  }
  if (u.edge.y > 0.0001) {
    alpha = alpha * pow(clamp((1.0 - uv.x) / u.edge.y, 0.0, 1.0), inv_gamma);
  }
  if (u.edge.z > 0.0001) {
    alpha = alpha * pow(clamp((1.0 - uv.y) / u.edge.z, 0.0, 1.0), inv_gamma);
  }
  if (u.edge.w > 0.0001) {
    alpha = alpha * pow(clamp(uv.y / u.edge.w, 0.0, 1.0), inv_gamma);
  }
  return alpha;
}

fn srgb_to_linear(c: vec3<f32>) -> vec3<f32> {
  let lo = c / 12.92;
  let hi = pow(max(c + vec3<f32>(0.055), vec3<f32>(0.0)) / 1.055, vec3<f32>(2.4));
  return select(lo, hi, c >= vec3<f32>(0.04045));
}

fn linear_to_srgb(c: vec3<f32>) -> vec3<f32> {
  let lo = c * 12.92;
  let hi = 1.055 * pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055);
  return select(lo, hi, c >= vec3<f32>(0.0031308));
}

/// Paul Bourke's piecewise soft-edge curve — the one blendRenderer uses for
/// projector overlaps. A plain power ramp leaves a visible seam at the
/// midpoint; this is symmetric about 0.5 so two overlapping projectors sum
/// to unity.
fn blend_curve(x: f32, p: f32) -> f32 {
  if (x < 0.5) {
    return 0.5 * pow(2.0 * x, p);
  }
  return 1.0 - 0.5 * pow(2.0 * (1.0 - x), p);
}

/// Per-slice edge-blend alpha, with an independent gamma per edge.
fn slice_blend_alpha(uv: vec2<f32>) -> f32 {
  var alpha = 1.0;
  if (u.edge.x > 0.0) {
    alpha = alpha * blend_curve(clamp(uv.x / u.edge.x, 0.0, 1.0), u.edge_gamma.x);
  }
  if (u.edge.y > 0.0) {
    alpha = alpha * blend_curve(clamp((1.0 - uv.x) / u.edge.y, 0.0, 1.0), u.edge_gamma.y);
  }
  if (u.edge.z > 0.0) {
    alpha = alpha * blend_curve(clamp((1.0 - uv.y) / u.edge.z, 0.0, 1.0), u.edge_gamma.z);
  }
  if (u.edge.w > 0.0) {
    alpha = alpha * blend_curve(clamp(uv.y / u.edge.w, 0.0, 1.0), u.edge_gamma.w);
  }
  return alpha;
}

/// Multi-projector grade for a slice display. Mirrors blendRenderer's
/// fragment shader so a native slice and a sender slice of the same screen
/// match: linear-light grade, inverse gamma, blend curve, then a black-level
/// lift that feathers across the overlap so non-overlap regions match the
/// projector's real black floor.
fn slice_output_grade(color_in: vec3<f32>, uv: vec2<f32>) -> vec3<f32> {
  var col = srgb_to_linear(clamp(color_in, vec3<f32>(0.0), vec3<f32>(1.0)));
  col = col * max(u.out1.y, 0.0);
  col = (col - vec3<f32>(0.5)) * max(u.out1.z, 0.0) + vec3<f32>(0.5);
  col = pow(max(col, vec3<f32>(0.0)), vec3<f32>(1.0 / max(u.out1.w, 0.001)));

  let alpha = slice_blend_alpha(uv) * calibrated_overlap(uv);
  let lift_mix = mix(alpha, smoothstep(0.0, 1.0, alpha), clamp(u.black_level.w, 0.0, 1.0));
  col = col + u.black_level.rgb * lift_mix;
  col = col * alpha;
  return linear_to_srgb(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)));
}

/// Dome lens: how far from the zenith (radians) a point `r` out from the
/// centre of the dome picture looks, for a dome `fov` wide. 0 angular
/// (equidistant, the planetarium domemaster), 1 stereographic, 2
/// orthographic; 3 is the old "equirectangular" mode, an angular lens.
fn dome_lens_theta(r: f32, lens: f32, fov: f32) -> f32 {
  let half_fov = fov * 0.5;
  let mode = i32(floor(lens + 0.5));
  if (mode == 1) {
    return 2.0 * atan(r * tan(min(half_fov, 3.0) * 0.5));
  }
  if (mode == 2) {
    return asin(min(r, 1.0)) * half_fov / (3.14159265359 * 0.5);
  }
  return r * half_fov;
}

/// The direction on the dome seen at `m` in the dome picture (the unit
/// circle; +y is the back of the dome, -y the front). z points at the
/// zenith, so (x, y) keep the picture's orientation.
fn dome_direction(m: vec2<f32>, lens: f32, fov: f32) -> vec3<f32> {
  let theta = dome_lens_theta(length(m), lens, fov);
  let phi = atan2(m.y, m.x);
  return vec3<f32>(sin(theta) * cos(phi), sin(theta) * sin(phi), cos(theta));
}

/// An output pixel's place in the dome picture: centred, the circle
/// fitted to the frame's short side, then the dome offset and rotation.
fn dome_picture_point(uv_in: vec2<f32>, aspect: f32) -> vec2<f32> {
  var m = (uv_in - vec2<f32>(0.5)) * 2.0;
  if (aspect > 1.0) { m.x = m.x * aspect; } else { m.y = m.y / aspect; }
  m = m - u.dome1.yz;
  let rot_c = cos(u.dome0.w);
  let rot_s = sin(u.dome0.w);
  return vec2<f32>(m.x * rot_c - m.y * rot_s, m.x * rot_s + m.y * rot_c);
}

/// Dome / fisheye reprojection. Returns the canvas UV to sample in `xy`,
/// how much of the canvas this pixel sees in `z` (a panorama or a flat view
/// ends somewhere) and the dome's own mask (edge falloff, circle cutoff) in
/// `w`. Layers placed on the dome are cut by `w` only. `canvas_aspect` is
/// the canvas being sampled, which need not match the output frame.
///
/// The canvas is one of three kinds (dome3.x):
///   0 flat view: a camera at the centre of the dome looking up through the
///     canvas, dome4.x wide across; tilt aims it.
///   1 panorama: across the canvas goes round the dome (dome3.w of it,
///     centred on the front), up the canvas climbs from elevation dome3.y at
///     its bottom edge to dome3.z at its top. The polar wrap fulldome
///     artists otherwise build with a polar-transform effect.
///   2 domemaster: the canvas already holds a dome picture dome4.x wide,
///     fitted to its height; this only re-lenses, rotates and tilts it.
fn dome_source_uv(uv_in: vec2<f32>, aspect: f32, canvas_aspect: f32) -> vec4<f32> {
  let truncation = u.dome2.x;
  let m = dome_picture_point(uv_in, aspect);
  let r = length(m);
  // About one output pixel, as an angle: soft edges where the canvas ends.
  let px_angle = max(u.dome0.z * 0.5, 0.01) / max(0.5 * min(u.resolution.x, u.resolution.y), 1.0);
  let seen = dome_canvas_seen(dome_direction(m, u.dome0.y, u.dome0.z), uv_in, canvas_aspect, px_angle);
  let edge_fade = smoothstep(truncation, truncation - 0.05, r) * step(r, truncation);
  return vec4<f32>(seen, edge_fade);
}

/// A full-circle panorama's join, set by dome_canvas_seen for the sample
/// that follows (dome_canvas_sample): x = 1 when the canvas wraps all the
/// way round; with a seam blend, where the canvas's right end fades into
/// its left start, the partner sample's x (y) and its weight (z).
var<private> dome_seam: vec3<f32> = vec3<f32>(0.0, 0.0, 0.0);

/// The canvas colour at a UV dome_canvas_seen gave (the creative master,
/// sampled without mips). All the way round, the canvas's first and last
/// columns are neighbours: across the join it filters between them, as
/// it does between any two columns, so a true 360 equirectangular picture
/// meets itself without a line. With a seam blend, the crossfade.
fn dome_canvas_sample(seen: vec2<f32>) -> vec3<f32> {
  let v = 1.0 - seen.y;
  var rgb = textureSampleLevel(creative_master, creative_sampler, vec2<f32>(seen.x, v), 0.0).rgb;
  if (dome_seam.x > 0.5) {
    let w = f32(max(textureDimensions(creative_master).x, 1u));
    let px = seen.x * w;
    if (px < 0.5 || px > w - 0.5) {
      let last = textureSampleLevel(creative_master, creative_sampler, vec2<f32>((w - 0.5) / w, v), 0.0).rgb;
      let first = textureSampleLevel(creative_master, creative_sampler, vec2<f32>(0.5 / w, v), 0.0).rgb;
      rgb = mix(last, first, fract(px + 0.5));
    }
  }
  if (dome_seam.z > 0.0) {
    let other = textureSampleLevel(creative_master, creative_sampler, vec2<f32>(dome_seam.y, v), 0.0).rgb;
    rgb = mix(rgb, other, dome_seam.z);
  }
  return rgb;
}

/// The canvas UV a direction on the dome (z to the zenith) sees, in `xy`,
/// and how much of the canvas is there in `z`. `flat_uv_rest` is where the
/// flat view's curvature eases back to; `px_angle` is about one pixel as an
/// angle, for soft edges. See dome_source_uv for the canvas kinds.
fn dome_canvas_seen(dome_dir: vec3<f32>, flat_uv_rest: vec2<f32>, canvas_aspect: f32, px_angle: f32) -> vec3<f32> {
  let pi = 3.14159265359;
  let tilt_c = cos(u.dome1.x);
  let tilt_s = sin(u.dome1.x);
  let dir = vec3<f32>(dome_dir.x, dome_dir.y * tilt_c - dome_dir.z * tilt_s, dome_dir.y * tilt_s + dome_dir.z * tilt_c);
  let kind = i32(floor(u.dome3.x + 0.5));
  var tex_uv = flat_uv_rest;
  var inside = 1.0;
  dome_seam = vec3<f32>(0.0, 0.0, 0.0);
  if (kind == 1) {
    let az = atan2(dir.x, -dir.y);
    let el = asin(clamp(dir.z, -1.0, 1.0));
    let span = clamp(u.dome3.w, 0.01, 2.0 * pi);
    let bottom = u.dome3.y;
    let height = max(u.dome3.z - bottom, 0.001);
    let x = az / span + 0.5;
    let y = (el - bottom) / height;
    tex_uv = vec2<f32>(x, y);
    let ex = px_angle / span;
    let ey = px_angle / height;
    if (span < 2.0 * pi - 0.001) {
      inside = smoothstep(-ex, ex, x) * smoothstep(-ex, ex, 1.0 - x);
    } else {
      // All the way round: the canvas's two ends meet behind, filtered
      // across the join (dome_canvas_sample). For a canvas not made to
      // wrap, a seam blend w squeezes it by w and fades its last w (of
      // what is shown) into its first w, so the join has no line.
      let w = clamp(u.dome4.z, 0.0, 0.3);
      let f = fract(x);
      dome_seam.x = 1.0;
      if (w > 0.0005) {
        let t = f * (1.0 - w);
        tex_uv.x = t + w;
        let k = smoothstep(0.0, 1.0, (t - (1.0 - 2.0 * w)) / w);
        if (k > 0.0) { dome_seam = vec3<f32>(1.0, max(t - (1.0 - 2.0 * w), 0.0), k); }
      } else {
        tex_uv.x = f;
      }
    }
    inside = inside * smoothstep(-ey, ey, y) * smoothstep(-ey, ey, 1.0 - y);
  } else if (kind == 2) {
    let theta = acos(clamp(dir.z, -1.0, 1.0));
    let phi = atan2(dir.y, dir.x);
    let reach = theta / max(u.dome4.x * 0.5, 0.01);
    tex_uv = vec2<f32>(0.5 + reach * cos(phi) * 0.5 / max(canvas_aspect, 0.01), 0.5 + reach * sin(phi) * 0.5);
    let er = px_angle / max(u.dome4.x * 0.5, 0.01);
    inside = smoothstep(1.0 + er, 1.0 - er, reach);
  } else {
    let half_w = tan(clamp(u.dome4.x * 0.5, 0.05, 1.5));
    let z = max(dir.z, 0.001);
    let flat_uv = vec2<f32>(0.5 + dir.x / z / (2.0 * half_w), 0.5 + dir.y / z * canvas_aspect / (2.0 * half_w));
    tex_uv = mix(flat_uv_rest, flat_uv, u.dome1.w);
    let e = px_angle / max(half_w, 0.05);
    let edge = min(min(flat_uv.x, 1.0 - flat_uv.x), min(flat_uv.y, 1.0 - flat_uv.y));
    // Curvature eases back to the plain canvas, which always has a picture.
    inside = mix(1.0, smoothstep(-e, e, edge) * step(0.001, dir.z), u.dome1.w);
  }
  return vec3<f32>(clamp(tex_uv, vec2<f32>(0.0), vec2<f32>(1.0)), inside);
}

/// dome_lens_theta the other way: how far out in the dome picture a point
/// `theta` radians from the zenith sits.
fn dome_lens_radius(theta: f32, lens: f32, fov: f32) -> f32 {
  let half_fov = max(fov * 0.5, 0.0001);
  let mode = i32(floor(lens + 0.5));
  if (mode == 1) {
    return tan(theta * 0.5) / tan(min(half_fov, 3.0) * 0.5);
  }
  if (mode == 2) {
    return sin(min(theta * (3.14159265359 * 0.5) / half_fov, 3.14159265359 * 0.5));
  }
  return theta / half_fov;
}

/// The dome grid drawn over a dome output to line projectors up with the
/// physical dome: rings every 15 degrees of elevation, spokes every 30
/// degrees around, the horizon and the front marked in amber. In dome
/// coordinates, so tilt and canvas don't move it. Returns (colour, coverage).
fn dome_grid(uv_in: vec2<f32>, aspect: f32) -> vec4<f32> {
  return dome_grid_at(dome_picture_point(uv_in, aspect));
}

fn dome_grid_at(m: vec2<f32>) -> vec4<f32> {
  let pi = 3.14159265359;
  let r = length(m);
  let theta = dome_lens_theta(r, u.dome0.y, u.dome0.z);
  let tw = max(fwidth(theta), 0.000001);
  let mw = max(max(fwidth(m.x), fwidth(m.y)), 0.000001);
  let ring_step = pi / 12.0;
  let ring = abs(fract(theta / ring_step + 0.5) - 0.5) * ring_step / tw;
  let horizon = abs(theta - pi * 0.5) / tw;
  var spoke = 1.0e6;
  var front = 1.0e6;
  for (var k = 0; k < 6; k = k + 1) {
    let a = f32(k) * pi / 6.0;
    let along = vec2<f32>(sin(a), -cos(a));
    let off = abs(m.x * cos(a) + m.y * sin(a)) / mw;
    spoke = min(spoke, off);
    if (k == 0 && dot(m, along) > 0.0) { front = off; }
  }
  // Spokes stop short of the zenith so it stays readable.
  let spoke_line = (1.0 - smoothstep(0.75, 1.75, spoke)) * smoothstep(0.04, 0.08, r);
  let ring_line = 1.0 - smoothstep(0.75, 1.75, ring);
  let horizon_line = 1.0 - smoothstep(1.0, 2.5, horizon);
  let front_line = 1.0 - smoothstep(1.5, 3.0, front);
  let zenith = 1.0 - smoothstep(1.0, 2.0, abs(r - 0.012) / mw);
  let inside = step(r, u.dome2.x);
  let amber = max(horizon_line, front_line);
  let white = max(max(spoke_line, ring_line), zenith) * (1.0 - amber);
  let coverage = clamp(max(white * 0.75, amber), 0.0, 1.0) * inside;
  let rgb = (vec3<f32>(1.0) * white * 0.75 + vec3<f32>(1.0, 0.68, 0.18) * amber) / max(coverage, 0.0001) * inside;
  return vec4<f32>(rgb, coverage);
}

/// Where a dome-placed layer's canvas lands: the canvas is laid flat on
/// the dome, centred at azimuth/elevation `place.xy`, `place.z` the
/// tangent of half its angular width, rolled `place.w` about its centre.
/// Returns the canvas UV `dir` sees through it (y up) in `xy`, and 1 in `z`
/// when `dir` faces it.
fn dome_place_uv(dir: vec3<f32>, place: vec4<f32>, canvas_aspect: f32) -> vec3<f32> {
  let az = place.x;
  let el = place.y;
  let centre = vec3<f32>(cos(el) * sin(az), -cos(el) * cos(az), sin(el));
  let east = vec3<f32>(cos(az), sin(az), 0.0);
  let up = cross(centre, east);
  let rc = cos(place.w);
  let rs = sin(place.w);
  let across = east * rc + up * rs;
  let upward = up * rc - east * rs;
  let facing = dot(dir, centre);
  let half_w = max(place.z, 0.0001);
  let x = dot(dir, across) / max(facing, 0.0001);
  let y = dot(dir, upward) / max(facing, 0.0001);
  let uv = vec2<f32>(0.5 + x / (2.0 * half_w), 0.5 + y * canvas_aspect / (2.0 * half_w));
  return vec3<f32>(uv, select(0.0, 1.0, facing > 0.02));
}

fn rgb_to_hsv(c: vec3<f32>) -> vec3<f32> {
  let k = vec4<f32>(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  let p = select(vec4<f32>(c.bg, k.wz), vec4<f32>(c.gb, k.xy), c.g >= c.b);
  let q = select(vec4<f32>(p.xyw, c.r), vec4<f32>(c.r, p.yzx), c.r >= p.x);
  let d = q.x - min(q.w, q.y);
  let e = 1.0e-10;
  return vec3<f32>(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

fn hsv_to_rgb(c: vec3<f32>) -> vec3<f32> {
  let k = vec4<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  let p = abs(fract(c.xxx + k.xyz) * 6.0 - k.www);
  return c.z * mix(k.xxx, clamp(p - k.xxx, vec3<f32>(0.0), vec3<f32>(1.0)), c.y);
}

fn native_blend(dst_in: vec3<f32>, src_in: vec3<f32>, alpha: f32, mode: f32) -> vec3<f32> {
  let dst = clamp(dst_in, vec3<f32>(0.0), vec3<f32>(1.5));
  let src = clamp(src_in, vec3<f32>(0.0), vec3<f32>(1.5));
  let m = i32(floor(mode + 0.5));
  var blended = src;
  if (m == 1) {
    blended = clamp(dst + src, vec3<f32>(0.0), vec3<f32>(1.0));
  } else if (m == 2) {
    blended = dst * src;
  } else if (m == 3) {
    blended = vec3<f32>(1.0) - (vec3<f32>(1.0) - dst) * (vec3<f32>(1.0) - src);
  } else if (m == 4) {
    blended = select(2.0 * dst * src, vec3<f32>(1.0) - 2.0 * (vec3<f32>(1.0) - dst) * (vec3<f32>(1.0) - src), dst > vec3<f32>(0.5));
  } else if (m == 5) {
    blended = max(dst - src, vec3<f32>(0.0));
  } else if (m == 6) {
    blended = abs(dst - src);
  } else if (m == 7) {
    blended = max(dst, src);
  } else if (m == 8) {
    blended = min(dst, src);
  } else if (m == 9) {
    blended = (dst + src) * 0.5;
  } else if (m == 10) {
    blended = select(2.0 * dst * src, vec3<f32>(1.0) - 2.0 * (vec3<f32>(1.0) - dst) * (vec3<f32>(1.0) - src), src > vec3<f32>(0.5));
  } else if (m == 11) {
    blended = (vec3<f32>(1.0) - 2.0 * src) * dst * dst + 2.0 * src * dst;
  } else if (m == 12) {
    blended = dst + src - 2.0 * dst * src;
  } else if (m == 13) {
    blended = clamp(dst / max(vec3<f32>(1.0) - src, vec3<f32>(0.001)), vec3<f32>(0.0), vec3<f32>(1.0));
  } else if (m == 14) {
    blended = clamp(vec3<f32>(1.0) - ((vec3<f32>(1.0) - dst) / max(src, vec3<f32>(0.001))), vec3<f32>(0.0), vec3<f32>(1.0));
  } else if (m == 15) {
    let dh = rgb_to_hsv(clamp(dst, vec3<f32>(0.0), vec3<f32>(1.0)));
    let sh = rgb_to_hsv(clamp(src, vec3<f32>(0.0), vec3<f32>(1.0)));
    blended = hsv_to_rgb(vec3<f32>(sh.x, dh.y, dh.z));
  } else if (m == 16) {
    let dh = rgb_to_hsv(clamp(dst, vec3<f32>(0.0), vec3<f32>(1.0)));
    let sh = rgb_to_hsv(clamp(src, vec3<f32>(0.0), vec3<f32>(1.0)));
    blended = hsv_to_rgb(vec3<f32>(dh.x, sh.y, dh.z));
  } else if (m == 17) {
    let dh = rgb_to_hsv(clamp(dst, vec3<f32>(0.0), vec3<f32>(1.0)));
    let sh = rgb_to_hsv(clamp(src, vec3<f32>(0.0), vec3<f32>(1.0)));
    blended = hsv_to_rgb(vec3<f32>(sh.x, sh.y, dh.z));
  } else if (m == 18) {
    let dh = rgb_to_hsv(clamp(dst, vec3<f32>(0.0), vec3<f32>(1.0)));
    let sh = rgb_to_hsv(clamp(src, vec3<f32>(0.0), vec3<f32>(1.0)));
    blended = hsv_to_rgb(vec3<f32>(dh.x, dh.y, sh.z));
  } else if (m == 19) {
    blended = clamp(dst / max(src, vec3<f32>(0.001)), vec3<f32>(0.0), vec3<f32>(1.0));
  } else if (m == 20) {
    blended = clamp(vec3<f32>(1.0) - abs(vec3<f32>(1.0) - dst - src), vec3<f32>(0.0), vec3<f32>(1.0));
  } else if (m == 21) {
    blended = clamp(min(dst, src) - max(dst, src) + vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0));
  } else if (m == 22) {
    blended = clamp(dst + 2.0 * src - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0));
  } else if (m == 23) {
    let linear_light = clamp(dst + 2.0 * src - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0));
    blended = step(vec3<f32>(0.5), linear_light);
  } else if (m == 24) {
    let burn = vec3<f32>(1.0) - ((vec3<f32>(1.0) - dst) / max(2.0 * src, vec3<f32>(0.001)));
    let dodge = dst / max(2.0 * (vec3<f32>(1.0) - src), vec3<f32>(0.001));
    blended = clamp(select(burn, dodge, src >= vec3<f32>(0.5)), vec3<f32>(0.0), vec3<f32>(1.0));
  } else if (m == 25) {
    let low = min(dst, 2.0 * src);
    let high = max(dst, 2.0 * src - vec3<f32>(1.0));
    blended = clamp(select(low, high, src >= vec3<f32>(0.5)), vec3<f32>(0.0), vec3<f32>(1.0));
  }
  return mix(dst_in, blended, clamp(alpha, 0.0, 1.0));
}

fn segment_distance(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> f32 {
  let ba = b - a;
  let h = clamp(dot(p - a, ba) / max(dot(ba, ba), 0.000001), 0.0, 1.0);
  return length((p - a) - ba * h);
}

fn quad_edge_distance(p: vec2<f32>, tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>) -> f32 {
  return min(
    min(segment_distance(p, tl, tr), segment_distance(p, tr, br)),
    min(segment_distance(p, br, bl), segment_distance(p, bl, tl))
  );
}

fn rotate2d(p: vec2<f32>, angle: f32) -> vec2<f32> {
  let c = cos(angle);
  let s = sin(angle);
  return vec2<f32>(p.x * c - p.y * s, p.x * s + p.y * c);
}

fn triangle_signed_distance(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>, c: vec2<f32>) -> f32 {
  let edge_dist = min(min(segment_distance(p, a, b), segment_distance(p, b, c)), segment_distance(p, c, a));
  return select(edge_dist, -edge_dist, point_in_triangle(p, a, b, c));
}

fn native_regular_polygon_distance(p: vec2<f32>, r: f32, n: f32) -> f32 {
  let an = 3.14159265359 / max(n, 3.0);
  let a = atan2(p.y, p.x);
  let bn = (a - floor(a / (2.0 * an)) * (2.0 * an)) - an;
  let q = length(p) * vec2<f32>(cos(bn), abs(sin(bn)));
  return q.x - r;
}

/// Star with n tips of radius r pointing up (+y) and valleys of radius
/// inner_r between them: the exact signed distance to that outline, so the
/// mask and the edge outline (layerShapeCorners in types.ts) are one shape.
fn native_star_distance(p0: vec2<f32>, r: f32, inner_r: f32, n: f32) -> f32 {
  let an = 3.14159265359 / max(round(n), 3.0);
  // Angle from +y folded into one tip's half-sector: tip at 0, valley at an.
  let a = atan2(p0.x, p0.y) + an;
  let bn = abs((a - floor(a / (2.0 * an)) * (2.0 * an)) - an);
  let q = length(p0) * vec2<f32>(sin(bn), cos(bn));
  let tip = vec2<f32>(0.0, r);
  let e = inner_r * vec2<f32>(sin(an), cos(an)) - tip;
  let w = q - tip;
  let d = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
  // The centre's side of the tip-to-valley edge is inside.
  return length(d) * select(1.0, -1.0, e.x * w.y - e.y * w.x < 0.0);
}

fn native_ellipse_distance(p: vec2<f32>, r: vec2<f32>) -> f32 {
  let k0 = length(p / r);
  let k1 = length(p / (r * r));
  return select(k0 * (k0 - 1.0) / max(k1, 0.0001), length(p) - min(r.x, r.y), k1 < 0.0001);
}

// Signed distance to the custom shape polygon (points packed 2 per vec4 in
// shape_pts, already in compositor local-UV space with y down).
fn native_custom_shape_distance(local_uv: vec2<f32>, layer_index: u32) -> f32 {
  let count = min(32, i32(floor(pool_shape(layer_index, 2u).x + 0.5)));
  if (count < 3) {
    return -1.0;
  }
  // Past the bounding box by more than the feather and the edge glow reach
  // (native_layer_shape), the pixel is outside: the box distance is a lower
  // bound of the true one and gives the same coverage, without the edge loop.
  let feather = max(pool_shape(layer_index, 0u).y, 0.0);
  let outside = native_custom_box_outside(local_uv, layer_index);
  if (outside > feather + 0.0065 + feather * 0.42 + 0.01) {
    return outside;
  }
  var crossings = 0;
  var min_edge = 1000.0;
  for (var i: i32 = 0; i < 32; i = i + 1) {
    if (i >= count) { break; }
    let packed_a = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(i / 2), 31u));
    let a = select(packed_a.zw, packed_a.xy, (i % 2) == 0);
    let next = (i + 1) % count;
    let packed_b = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(next / 2), 31u));
    let b = select(packed_b.zw, packed_b.xy, (next % 2) == 0);
    let crosses = ((a.y <= local_uv.y && b.y > local_uv.y) || (a.y > local_uv.y && b.y <= local_uv.y)) &&
      (local_uv.x < (b.x - a.x) * (local_uv.y - a.y) / max(abs(b.y - a.y), 0.000001) * sign(b.y - a.y) + a.x);
    if (crosses) { crossings = crossings + 1; }
    min_edge = min(min_edge, segment_distance(local_uv, a, b));
  }
  return select(min_edge, -min_edge, (crossings % 2) == 1);
}

fn native_warp_quad_signed_distance(p: vec2<f32>, layer_index: u32) -> f32 {
  let pts0 = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(0), 31u));
  let pts1 = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(1), 31u));
  // Quad outline in draw order: tl -> tr -> br -> bl.
  var quad: array<vec2<f32>, 4>;
  quad[0] = pts0.xy;
  quad[1] = pts0.zw;
  quad[2] = pts1.zw;
  quad[3] = pts1.xy;
  var crossings = 0;
  var min_edge = 1000.0;
  for (var i = 0; i < 4; i = i + 1) {
    let a = quad[i];
    let b = quad[(i + 1) % 4];
    let crosses = ((a.y <= p.y && b.y > p.y) || (a.y > p.y && b.y <= p.y)) &&
      (p.x < (b.x - a.x) * (p.y - a.y) / max(abs(b.y - a.y), 0.000001) * sign(b.y - a.y) + a.x);
    if (crosses) { crossings = crossings + 1; }
    min_edge = min(min_edge, segment_distance(p, a, b));
  }
  return select(min_edge, -min_edge, (crossings % 2) == 1);
}

fn native_shape_signed_distance(local_uv: vec2<f32>, layer_index: u32) -> f32 {
  let shape_type = i32(floor(pool_shape(layer_index, 0u).x + 0.5));
  if (shape_type == 6) {
    return native_custom_shape_distance(local_uv, layer_index);
  }
  // Warped shapes: the SDF is evaluated in surface space so the mask deforms
  // together with the content (the shape is a surface, not a crop window).
  // The inverse-bilinear solver diverges far outside the quad and can fold
  // back into "inside" values — clip against the quad polygon itself so
  // nothing ever renders beyond the dragged surface.
  var quad_clip = -1.0;
  if (i32(floor(pool_shape(layer_index, 2u).w + 0.5)) == 1) {
    quad_clip = native_warp_quad_signed_distance(local_uv, layer_index);
    if (quad_clip > 0.05) {
      return quad_clip;
    }
  }
  let eval_uv = native_shape_surface_uv(local_uv, layer_index);
  let rotation = pool_shape(layer_index, 0u).z;
  let scale = max(pool_shape(layer_index, 0u).w, 0.0001);
  let extra = pool_shape(layer_index, 1u);
  // Compositor local UV runs y-down; the WebGL shape shader (the visual
  // reference) runs y-up. Mirror first, then rotate, so both the shape's
  // orientation and its direction of rotation match the editor and the
  // edge outline (layerShapeCorners).
  var centered = (eval_uv - vec2<f32>(0.5)) / scale;
  centered.y = -centered.y;
  centered = rotate2d(centered, -rotation);
  if (shape_type == 1) {
    return max(length(centered) - max(extra.x, 0.01) * 0.5, quad_clip);
  }
  if (shape_type == 2) {
    if (pool_shape(layer_index, 2u).w > 1.5) {
      // Warped triangle: control points are absolute layer-local vertices.
      let pts0 = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(0), 31u));
      let pts1 = pool_shape(layer_index, POOL_SHAPE_PTS + min(u32(1), 31u));
      return triangle_signed_distance(local_uv, pts0.xy, pts0.zw, pts1.xy);
    }
    return triangle_signed_distance(centered + vec2<f32>(0.5), vec2<f32>(0.5, 0.88), vec2<f32>(0.14, 0.14), vec2<f32>(0.86, 0.14));
  }
  if (shape_type == 3) {
    return max(native_ellipse_distance(centered, vec2<f32>(max(extra.x, 0.01), max(extra.y, 0.01)) * 0.5), quad_clip);
  }
  if (shape_type == 4) {
    return max(native_regular_polygon_distance(centered, 0.4, extra.z), quad_clip);
  }
  if (shape_type == 5) {
    return max(native_star_distance(centered, 0.4, max(extra.w, 0.05) * 0.4, extra.z), quad_clip);
  }
  let q = abs(centered) - vec2<f32>(0.5);
  return max(length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0), quad_clip);
}

/// One-pixel-true line: 1 inside `half` px of the line, 0 a pixel beyond.
fn card_line(dist_px: f32, half: f32) -> f32 {
  return 1.0 - smoothstep(half, half + 1.0, abs(dist_px));
}

/// What an empty layer shows: a projector alignment card on true black.
/// Square grid from the centre, frame, centre cross and circles, diagonals,
/// corner brackets, a colour row and a grey step row. Black stays 0,0,0 so
/// an empty layer adds no light where the card has no line.
fn empty_layer_card(uv: vec2<f32>, size_px: vec2<f32>) -> vec3<f32> {
  let px = uv * size_px;
  let c = px - size_px * 0.5;
  let short = min(size_px.x, size_px.y);
  let blue = vec3<f32>(0.322, 0.471, 1.0);
  let weight = clamp(short / 540.0, 1.0, 3.0) * 0.5;
  var col = vec3<f32>(0.0);

  // Square grid counted from the centre: 12 cells across the short side.
  let cell = short / 12.0;
  let g = abs(fract(c / cell + vec2<f32>(0.5)) - vec2<f32>(0.5)) * cell;
  let major = abs(fract(c / (cell * 3.0) + vec2<f32>(0.5)) - vec2<f32>(0.5)) * cell * 3.0;
  col = max(col, vec3<f32>(0.11) * max(card_line(g.x, weight), card_line(g.y, weight)));
  col = max(col, vec3<f32>(0.26) * max(card_line(major.x, weight), card_line(major.y, weight)));

  // Corner-to-corner diagonals.
  let d1 = abs(c.x * size_px.y - c.y * size_px.x) / length(size_px);
  let d2 = abs(c.x * size_px.y + c.y * size_px.x) / length(size_px);
  col = max(col, vec3<f32>(0.2) * max(card_line(d1, weight), card_line(d2, weight)));

  // Circles: full short side, half, and a centre ring.
  let r = length(c);
  col = max(col, vec3<f32>(0.75) * card_line(r - short * 0.5 + weight + 1.0, weight));
  col = max(col, vec3<f32>(0.4) * card_line(r - short * 0.25, weight));
  col = max(col, blue * card_line(r - cell * 0.5, weight));

  // Centre cross.
  let cross = max(card_line(c.x, weight) * step(abs(c.y), cell * 1.5),
    card_line(c.y, weight) * step(abs(c.x), cell * 1.5));
  col = max(col, vec3<f32>(1.0) * cross);
  col = max(col, vec3<f32>(0.5) * max(card_line(c.x, weight), card_line(c.y, weight)));

  // Colour row above the centre, grey steps below: both two cells tall.
  let row_half = vec2<f32>(cell * 3.5, cell * 0.5);
  let top = c - vec2<f32>(0.0, -cell * 2.5);
  if (abs(top.x) < row_half.x && abs(top.y) < row_half.y) {
    let i = u32(clamp(floor((top.x + row_half.x) / cell), 0.0, 6.0));
    let bars = array<vec3<f32>, 7>(vec3<f32>(1.0), vec3<f32>(1.0, 1.0, 0.0), vec3<f32>(0.0, 1.0, 1.0),
      vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 1.0), vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0));
    col = bars[i];
  }
  let bottom = c - vec2<f32>(0.0, cell * 2.5);
  if (abs(bottom.x) < row_half.x && abs(bottom.y) < row_half.y) {
    let i = clamp(floor((bottom.x + row_half.x) / cell), 0.0, 6.0);
    col = vec3<f32>(i / 6.0);
  }

  // Frame on the layer's edge, and brackets marking each corner.
  let edge = min(min(px.x, size_px.x - px.x), min(px.y, size_px.y - px.y));
  col = max(col, vec3<f32>(1.0) * (1.0 - smoothstep(weight * 2.0 + 1.0, weight * 2.0 + 2.0, edge)));
  let corner = min(px, size_px - px);
  let inset = cell * 0.5;
  let arm = cell * 1.5;
  let bracket = max(card_line(corner.x - inset, weight * 1.5) * step(inset, corner.y) * step(corner.y, inset + arm),
    card_line(corner.y - inset, weight * 1.5) * step(inset, corner.x) * step(corner.x, inset + arm));
  col = max(col, blue * bracket);
  return col;
}

fn native_layer_shape(local_uv: vec2<f32>, layer_index: u32) -> vec2<f32> {
  let feather = max(pool_shape(layer_index, 0u).y, 0.0);
  let dist = native_shape_signed_distance(local_uv, layer_index);
  // ~1px anti-aliasing floor so unfeathered shapes still get clean edges.
  let aa = 1.5 / max(min(u.resolution.x, u.resolution.y), 64.0);
  var mask = select(
    1.0 - smoothstep(-aa, aa, dist),
    1.0 - smoothstep(-feather, 0.0, dist),
    feather > 0.001
  );
  if (pool_shape(layer_index, 2u).y > 0.5) {
    mask = 1.0 - mask;
  }
  let edge_width = max(0.0065, feather * 0.42 + 0.0065);
  let edge = 1.0 - smoothstep(0.0015, edge_width, abs(dist));
  return vec2<f32>(clamp(mask, 0.0, 1.0), clamp(edge, 0.0, 1.0));
}

// ── Edge Effects ──────────────────────────────────────────────────────────
// Stroke, fill and animation stacks on a layer's outline,
// evaluated analytically per OUTPUT pixel after the layer's warp. The
// outline arrives already warped and flattened (edgeEffectGeometry.ts):
// the stroke centerline in output pixels (y up) with the arc length and
// surface scale at each point. Distances, widths, dashes and glows are all
// output pixels, and every edge is an analytic coverage ramp one screen
// pixel wide, so nothing is resampled and nothing goes soft under a warp.
//
// The classic types (solid through fire, plasma through gradient, and the
// eight classic animations) keep the colour and motion math of the editor's
// drawing shape shader (src/lib/drawing/renderer.ts); only their anti-alias
// ramps became analytic. Values arrive resolved by the shared resolvers.
//
// Per-effect vec4 layout (packNativeEdgeEffect in nativeRendererSync.ts):
//   0 (active, opacity, blend, stroke type)     1 stroke colour
//   2 (width px, glow size px, glow intensity, pulse/flicker speed)
//   3 (snake length, stroke speed, snake count, dash length)
//   4 (gap length, electric arc, scanner beam, scanner trail)
//   5 (strobe rate, fill type, fill speed, gradient type)
//   6 fill colour   7 second fill colour
//   8 fill params A   9 (animation type, count, spacing, speed)
//  10 animation params A   11 stroke params B
//  12 beat chase (group index, group count, chase beats, hue per beat)
//  13 (cap, join, miter limit, width mode)
//  14 (trim start, trim end, trim offset, trim mode)
//  15 (trim speed, chase delay s, seed, custom centre)
//  16 (centre x px, centre y px, fill progress mode, fill progress)
//  17 dash pattern (dash, gap, dash, gap) px
//  18 group bounds (min x, min y, max x, max y) px
//  19 the effect's own output-UV cull rectangle
//  20 (cull reach px from the centerline, draws inside, reach px, _)
//  21 beat reaction (mode, source, amount, decay), see edge_react

const EDGE_PI: f32 = 3.14159265359;
const EDGE_TAU: f32 = 6.28318530718;

fn edge_mod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

/// GLSL smoothstep, spelled out: the snake stroke relies on reversed edges.
fn edge_smoothstep(e0: f32, e1: f32, x: f32) -> f32 {
  let t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

/// The drawing shader's hash, kept for the classic types' flicker timing.
/// Every caller feeds it the clock, and sin() of a huge argument keeps no
/// fraction in f32 and differs per GPU (flicker freezes or patterns after
/// hours of uptime). Below |argument| 32768 the old sin hash is kept
/// bit-for-bit, so the look is unchanged; above it an integer hash takes over.
fn edge_random(st: vec2<f32>) -> f32 {
  let a = dot(st, vec2<f32>(12.9898, 78.233));
  let k = edge_hash_u(bitcast<u32>(st.x) ^ edge_hash_u(bitcast<u32>(st.y)));
  return select(f32(k >> 8u) * (1.0 / 16777216.0), fract(sin(a) * 43758.5453123), abs(a) < 32768.0);
}

/// Integer hash for the new types: identical on every GPU.
fn edge_hash_u(v: u32) -> u32 {
  var x = v * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  return (x >> 22u) ^ x;
}

fn edge_hash2(a: f32, b: f32) -> f32 {
  let h = edge_hash_u(bitcast<u32>(i32(floor(a))) ^ edge_hash_u(bitcast<u32>(i32(floor(b))) + 0x9e3779b9u));
  return f32(h & 0x00ffffffu) / 16777215.0;
}

fn edge_value_noise(x: f32, seed: f32) -> f32 {
  let i = floor(x);
  let f = x - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(edge_hash2(i, seed), edge_hash2(i + 1.0, seed), u) * 2.0 - 1.0;
}

/// GLSL rotate2d(a) * v with rotate2d = mat2(c, -s, s, c).
fn edge_rotate(v: vec2<f32>, a: f32) -> vec2<f32> {
  let c = cos(a);
  let s = sin(a);
  return vec2<f32>(c * v.x + s * v.y, -s * v.x + c * v.y);
}

fn edge_hsv(h: f32, s: f32, v: f32) -> vec3<f32> {
  let k = vec3<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0);
  let p = abs(fract(vec3<f32>(h) + k) * 6.0 - vec3<f32>(3.0));
  return v * mix(vec3<f32>(1.0), clamp(p - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0)), s);
}

/// Analytic coverage of a signed distance (negative inside), `aa` screen px wide.
fn edge_cov(sd: f32, aa: f32) -> f32 {
  return clamp(0.5 - sd / aa, 0.0, 1.0);
}

fn edge_pt(li: u32, i: i32) -> vec4<f32> {
  return pool_edge_at(POOL_EDGE_PTS + min(u32(i), 511u));
}

struct EdgeHit {
  d: f32,      // signed distance to the centerline polygon, px, negative inside
  s: f32,      // arc length of the closest centerline point, px
  seg: i32,    // closest segment
  h: f32,      // position along it (0-1)
  scale: f32,  // surface scale there
}

/// Closest point and winding against the centerline, visiting only the
/// 16-segment chunks that can matter (closer than the best so far, or
/// crossed by the pixel's winding ray).
fn edge_hit(li: u32, p: vec2<f32>, count: i32) -> EdgeHit {
  var best = 1.0e20;
  var winding = 0;
  var seg = 0;
  var hh = 0.0;
  let chunk_count = (count + 15) / 16;
  for (var c: i32 = 0; c < 32; c = c + 1) {
    if (c >= chunk_count) { break; }
    let bb = pool_edge_at(POOL_EDGE_CHUNKS + min(u32(c), 31u));
    let q = max(max(bb.xy - p, p - bb.zw), vec2<f32>(0.0));
    let box_d2 = dot(q, q);
    let ray_hits = p.y >= bb.y && p.y < bb.w && p.x <= bb.z;
    if (box_d2 >= best && !ray_hits) { continue; }
    let start = c * 16;
    let end = min(start + 16, count);
    for (var i: i32 = start; i < end; i = i + 1) {
      let a = edge_pt(li, i).xy;
      let b = edge_pt(li, select(i + 1, 0, i + 1 >= count)).xy;
      let pa = p - a;
      let ba = b - a;
      let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-12), 0.0, 1.0);
      let e = pa - ba * h;
      let d2 = dot(e, e);
      if (d2 < best) {
        best = d2;
        seg = i;
        hh = h;
      }
      let cross_z = ba.x * pa.y - pa.x * ba.y;
      if (a.y <= p.y) {
        if (b.y > p.y && cross_z > 0.0) { winding = winding + 1; }
      } else if (b.y <= p.y && cross_z < 0.0) {
        winding = winding - 1;
      }
    }
  }
  let a = edge_pt(li, seg);
  let b = edge_pt(li, select(seg + 1, 0, seg + 1 >= count));
  let seg_len = length(b.xy - a.xy);
  var out: EdgeHit;
  out.d = select(1.0, -1.0, winding != 0) * sqrt(best);
  out.s = a.z + seg_len * hh;
  out.seg = seg;
  out.h = hh;
  out.scale = mix(a.w, b.w, hh);
  return out;
}

/// Output position of arc length `s` along the centerline.
fn edge_point_at(li: u32, s_in: f32, count: i32, total: f32) -> vec2<f32> {
  let s = edge_mod(s_in, total);
  var lo = 0;
  var hi = count - 1;
  for (var k: i32 = 0; k < 10; k = k + 1) {
    if (lo >= hi) { break; }
    let mid = (lo + hi + 1) / 2;
    if (edge_pt(li, mid).z <= s) { lo = mid; } else { hi = mid - 1; }
  }
  let a = edge_pt(li, lo);
  let b = edge_pt(li, select(lo + 1, 0, lo + 1 >= count));
  let seg_end = select(b.z, total, lo + 1 >= count);
  let t = clamp((s - a.z) / max(seg_end - a.z, 1e-6), 0.0, 1.0);
  return mix(a.xy, b.xy, t);
}

/// Signed distance to a stroke of half-width `hw` on the centerline, with
/// the chosen join where the closest feature is a vertex (0 miter, 1 round,
/// 2 bevel). Round joins are the plain distance field.
fn edge_band_sd(li: u32, p: vec2<f32>, hit: EdgeHit, hw: f32, join: i32, miter_limit: f32, count: i32) -> f32 {
  var sd = abs(hit.d) - hw;
  if (join == 1 || (hit.h > 0.0 && hit.h < 1.0)) { return sd; }
  let vi = select(hit.seg, select(hit.seg + 1, 0, hit.seg + 1 >= count), hit.h >= 1.0);
  let v = edge_pt(li, vi).xy;
  let prev = edge_pt(li, select(vi - 1, count - 1, vi == 0)).xy;
  let next = edge_pt(li, select(vi + 1, 0, vi + 1 >= count)).xy;
  let tin = normalize(v - prev);
  let tout = normalize(next - v);
  let rel = p - v;
  var nin = vec2<f32>(-tin.y, tin.x);
  if (dot(nin, rel) < 0.0) { nin = -nin; }
  var nout = vec2<f32>(-tout.y, tout.x);
  if (dot(nout, rel) < 0.0) { nout = -nout; }
  // A straight-through vertex (a mesh or flattening split) has no join:
  // both offset points coincide, the miter edges below would normalize a
  // zero vector, and the NaN they give survives max() in the dash and trim
  // cuts as a line through the vertex. The band there is the plain one.
  if (dot(nin, nout) > 0.99999) { return sd; }
  let a = v + nin * hw;
  let b = v + nout * hw;
  let denom = max(1.0 + dot(nin, nout), 1e-4);
  let ratio = sqrt(2.0 / denom);
  if (join == 0 && ratio <= miter_limit) {
    let m = v + (nin + nout) / denom * hw;
    let e0 = normalize(m - a);
    let e1 = normalize(b - m);
    let n0 = vec2<f32>(e0.y, -e0.x) * sign(dot(vec2<f32>(e0.y, -e0.x), a - v));
    let n1 = vec2<f32>(e1.y, -e1.x) * sign(dot(vec2<f32>(e1.y, -e1.x), b - v));
    sd = max(dot(p - a, n0), dot(p - b, n1));
  } else {
    let e = normalize(b - a);
    var n = vec2<f32>(e.y, -e.x);
    if (dot(n, a - v) < 0.0) { n = -n; }
    sd = dot(p - a, n);
  }
  return sd;
}

/// Signed distance, along the path, outside the circular interval
/// [s0, s0 + len) of a closed path of length `total` (negative inside).
fn edge_interval_out(s: f32, s0: f32, len: f32, total: f32) -> f32 {
  if (len >= total) { return -1.0e6; }
  if (len <= 0.0) { return 1.0e6; }
  let u = edge_mod(s - s0, total);
  if (u < len) { return -min(u, len - u); }
  return min(u - len, total - u);
}

/// Same for a periodic on-interval [0, on) repeating every `cycle`.
fn edge_periodic_out(u_in: f32, on: f32, cycle: f32) -> f32 {
  let u = edge_mod(u_in, cycle);
  if (u < on) { return -min(u, on - u); }
  return min(u - on, cycle - u);
}

/// A band cut to an open run of the path: `along` is the distance outside
/// the run along the path. Caps: 0 butt, 1 round, 2 square.
fn edge_open_sd(band_sd: f32, along: f32, hw: f32, cap: i32) -> f32 {
  if (cap == 1) {
    if (along > 0.0) { return length(vec2<f32>(along, max(band_sd + hw, 0.0))) - hw; }
    return max(band_sd, along);
  }
  if (cap == 2) { return max(band_sd, along - hw); }
  return max(band_sd, along);
}

/// Coverage of a stroke whose signed distance was built for half-width
/// max(width, aa) / 2: lines thinner than a pixel keep a one pixel footprint
/// and fade by their width instead of breaking up.
fn edge_line_cov(sd: f32, width: f32, aa: f32) -> f32 {
  return edge_cov(sd, aa) * clamp(width / aa, 0.0, 1.0);
}

/// 1 - smoothstep(0, radius, dist) as the classic types use it, filtered
/// when the radius is below a pixel so it fades instead of aliasing.
fn edge_falloff(dist: f32, radius: f32, aa: f32) -> f32 {
  let r = max(radius, aa);
  return (1.0 - edge_smoothstep(0.0, r, dist)) * clamp(radius / aa, 0.0, 1.0);
}

/// Animated 0-1 progress for wipes and growth fills: 0 loop, 1 ping-pong,
/// 2 beat phase, 3 manual (the progress value itself).
fn edge_progress(t: f32, speed: f32, mode: i32, manual: f32) -> f32 {
  if (mode == 1) { return 1.0 - abs(fract(t * speed * 0.5) * 2.0 - 1.0); }
  if (mode == 2) { return fract(u.clock.x); }
  if (mode == 3) { return clamp(manual, 0.0, 1.0); }
  return fract(t * speed);
}

/// Coverage of the "on" half-period of a periodic coordinate (crisp stripes).
fn edge_stripe(x: f32, period: f32, duty: f32, aa: f32) -> f32 {
  return edge_cov(edge_periodic_out(x, period * duty, period), aa);
}

struct EdgeCtx {
  count: i32,
  total: f32,
  centroid: vec2<f32>,
  inradius: f32,
  corner_count: i32,
  diag_count: i32,
  aa: f32,
  res: vec2<f32>,
  seed: f32,
  bbox: vec4<f32>,
}

// ---------- classic strokes (px) ----------

fn edge_solid_stroke(sd: f32, color: vec4<f32>, width: f32, aa: f32) -> vec4<f32> {
  return vec4<f32>(color.rgb, color.a * edge_line_cov(sd, width, aa));
}

fn edge_glow_stroke(d: f32, core: f32, color: vec4<f32>, glow_size: f32, intensity: f32, pulse: f32, t: f32, aa: f32) -> vec4<f32> {
  let pulse_mod = select(1.0, 0.7 + 0.3 * sin(t * pulse * 3.0), pulse > 0.0);
  var glow = edge_falloff(abs(d), glow_size, aa);
  glow = pow(glow, 2.0) * intensity * pulse_mod;
  return vec4<f32>(color.rgb * (core + glow), max(core, glow * 0.8) * color.a);
}

fn edge_neon_stroke(d: f32, core: f32, color: vec4<f32>, width: f32, glow_size: f32, flicker: f32, t: f32, aa: f32) -> vec4<f32> {
  var flicker_mod = 1.0;
  if (flicker > 0.0) {
    flicker_mod = 0.85 + 0.15 * sin(t * flicker * 15.0);
    flicker_mod = flicker_mod * (0.9 + 0.1 * edge_random(vec2<f32>(floor(t * 8.0), 0.0)));
  }
  let inner = 1.0 - edge_smoothstep(0.0, 3.0, abs(d) - width * 0.5);
  var outer = edge_falloff(abs(d), glow_size, aa);
  outer = pow(outer, 1.5);
  var final_color = vec3<f32>(1.0) * core * 0.8 + color.rgb * inner + color.rgb * outer * 0.5;
  final_color = final_color * flicker_mod;
  return vec4<f32>(final_color, max(core, max(inner * 0.9, outer * 0.6)) * color.a);
}

fn edge_snake_stroke(d: f32, core: f32, color: vec4<f32>, width: f32, snake_len: f32, speed: f32, path_pos: f32, snake_count: i32, t: f32, rx: f32, aa: f32) -> vec4<f32> {
  var total_in_snake = 0.0;
  var total_fade = 0.0;
  var total_head_glow = 0.0;
  for (var s: i32 = 0; s < 8; s = s + 1) {
    if (s >= snake_count) { break; }
    let snake_offset = f32(s) / f32(snake_count);
    let head_pos = edge_mod(t * speed + snake_offset, 1.0);
    let dist_behind = edge_mod(head_pos - path_pos + 1.0, 1.0);
    let in_snake = edge_smoothstep(snake_len + 0.02, snake_len - 0.02, dist_behind);
    let fade = 1.0 - clamp(dist_behind / max(snake_len, 0.001), 0.0, 1.0);
    total_in_snake = max(total_in_snake, in_snake);
    total_fade = max(total_fade, fade * in_snake);
    let head_dist = abs(path_pos - head_pos);
    let head_dist_wrapped = min(head_dist, 1.0 - head_dist);
    total_head_glow = max(total_head_glow, exp(-head_dist_wrapped * 30.0));
  }
  let glow = edge_falloff(abs(d), width * 2.0 / rx, aa) * total_head_glow;
  let body = core * total_in_snake * max(total_fade, 0.1);
  return vec4<f32>(color.rgb * (body + glow), (body + glow * 0.5) * color.a);
}

fn edge_rainbow_stroke(d: f32, core: f32, width: f32, speed: f32, path_pos: f32, t: f32, rx: f32, aa: f32) -> vec4<f32> {
  let hue = edge_mod(path_pos * 2.0 + t * speed, 1.0);
  let rainbow = 0.5 + 0.5 * cos(EDGE_TAU * (hue + vec3<f32>(0.0, 0.33, 0.67)));
  var glow = edge_falloff(abs(d), width * 1.5 / rx, aa);
  glow = pow(glow, 2.0) * 0.5;
  return vec4<f32>(rainbow * (core + glow), max(core, glow * 0.7));
}

fn edge_dashed_stroke(core: f32, color: vec4<f32>, dash_len: f32, gap_len: f32, path_pos: f32, speed: f32, t: f32) -> vec4<f32> {
  let cycle = dash_len + gap_len;
  let pos = edge_mod(path_pos + t * speed * 0.1, 1.0);
  let dash_phase = edge_mod(pos * 10.0, cycle);
  let dash = edge_smoothstep(0.0, 0.02, dash_phase) * (1.0 - edge_smoothstep(dash_len - 0.02, dash_len, dash_phase));
  return vec4<f32>(color.rgb * core * dash, color.a * core * dash);
}

/// The electric stroke's jittering white core, as analytic coverage.
fn edge_electric_core(d: f32, width: f32, arc_intensity: f32, speed: f32, path_pos: f32, time: f32, rx: f32, aa: f32) -> f32 {
  let t = time * speed;
  // Arc offsets were UV distances in the editor; px here.
  var jitter = sin(path_pos * 50.0 + t * 20.0) * arc_intensity * 0.003 * rx;
  jitter = jitter + sin(path_pos * 120.0 + t * 35.0) * arc_intensity * 0.002 * rx;
  return edge_line_cov(abs(d + jitter) - max(width * 0.6, aa) * 0.5, width * 0.6, aa);
}

fn edge_electric_stroke(d: f32, core: f32, color: vec4<f32>, width: f32, arc_intensity: f32, speed: f32, path_pos: f32, time: f32, rx: f32, aa: f32) -> vec4<f32> {
  let t = time * speed;
  let arc1_offset = sin(path_pos * 30.0 + t * 15.0) * arc_intensity * 0.008 * rx;
  let arc1 = 1.0 - edge_smoothstep(0.0, 3.0, abs(d + arc1_offset) - width * 0.15);
  let arc2_offset = cos(path_pos * 45.0 + t * 22.0) * arc_intensity * 0.006 * rx;
  let arc2 = 1.0 - edge_smoothstep(0.0, 3.0, abs(d + arc2_offset) - width * 0.1);
  let core_color = vec3<f32>(1.0) * core;
  let arc_color = color.rgb * (arc1 * 0.6 + arc2 * 0.4);
  var glow = edge_falloff(abs(d), width * 3.0 / rx, aa);
  glow = pow(glow, 2.5) * 0.4;
  let flicker = 0.85 + 0.15 * edge_random(vec2<f32>(floor(t * 12.0), path_pos * 5.0));
  let alpha = max(core, max(arc1 * 0.6, max(arc2 * 0.4, glow * 0.5)));
  return vec4<f32>((core_color + arc_color + color.rgb * glow) * flicker, alpha * color.a);
}

fn edge_strobe_stroke(d: f32, core: f32, color: vec4<f32>, width: f32, rate: f32, t: f32, rx: f32, aa: f32) -> vec4<f32> {
  let on = step(0.0, sin(t * rate * EDGE_TAU));
  var glow = edge_falloff(abs(d), width * 2.0 / rx, aa);
  glow = pow(glow, 1.5) * 0.8;
  return vec4<f32>(color.rgb * (core + glow) * on, max(core, glow * 0.7) * on * color.a);
}

fn edge_scanner_stroke(d: f32, core: f32, color: vec4<f32>, width: f32, beam_width: f32, speed: f32, path_pos: f32, trail: f32, t: f32, rx: f32, aa: f32) -> vec4<f32> {
  let scan_pos = edge_mod(t * speed * 0.2, 1.0);
  var dist = abs(path_pos - scan_pos);
  dist = min(dist, 1.0 - dist);
  var beam = 1.0 - edge_smoothstep(0.0, beam_width, dist);
  beam = pow(beam, 2.0);
  let trail_dist = edge_mod(scan_pos - path_pos + 1.0, 1.0);
  let trail_fade = (1.0 - edge_smoothstep(0.0, trail, trail_dist)) * 0.4;
  let intensity = max(beam, trail_fade);
  var glow = edge_falloff(abs(d), width * 2.0 / rx, aa);
  glow = pow(glow, 2.0) * beam * 0.6;
  return vec4<f32>(color.rgb * (core * intensity + glow), (core * intensity + glow * 0.5) * color.a);
}

fn edge_fire_stroke(d: f32, core: f32, color: vec4<f32>, width: f32, speed: f32, path_pos: f32, time: f32, rx: f32, aa: f32) -> vec4<f32> {
  let t = time * speed;
  var noise = sin(path_pos * 20.0 + t * 5.0) * 0.5 + 0.5;
  noise = noise * (sin(path_pos * 35.0 - t * 3.0) * 0.5 + 0.5);
  noise = noise + sin(path_pos * 8.0 + t * 7.0) * 0.3;
  var fire_color = mix(vec3<f32>(1.0, 0.2, 0.0), vec3<f32>(1.0, 0.9, 0.2), noise);
  fire_color = mix(fire_color, vec3<f32>(1.0), core * 0.5);
  let w_uv = width / rx;
  let flame_dist = abs(d) - width * (0.5 + noise * 0.8);
  var flame = edge_falloff(max(flame_dist, 0.0), w_uv * 2.0, aa);
  flame = flame * noise;
  let final_color = fire_color * core + vec3<f32>(1.0, 0.3, 0.0) * flame * 0.6;
  return vec4<f32>(final_color, max(core, flame * 0.5) * color.a);
}

// ---------- classic fills (uv = output UV, as the editor shader) ----------

fn edge_plasma_fill(inside: f32, p: vec2<f32>, speed: f32, scale: f32, complexity: f32, palette: i32, time: f32) -> vec4<f32> {
  if (inside < 0.01) { return vec4<f32>(0.0); }
  let t = time * speed;
  let s = scale;
  var plasma = 0.0;
  plasma = plasma + sin(p.x * s + t);
  plasma = plasma + sin(p.y * s + t * 1.2);
  plasma = plasma + sin((p.x + p.y) * s * 0.75 + t * 0.7);
  plasma = plasma + sin(length(p - vec2<f32>(0.5)) * s * 1.5 + t * 0.9);
  if (complexity > 2.0) {
    plasma = plasma + sin(p.x * s * 2.0 - p.y * s * 1.5 + t * 1.5) * 0.5;
    plasma = plasma + sin(length(p - vec2<f32>(0.3, 0.7)) * s * 2.0 + t * 1.1) * 0.4;
  }
  if (complexity > 4.0) {
    plasma = plasma + sin((p.x * p.y) * s * 3.0 + t * 2.0) * 0.3;
    plasma = plasma + cos(p.x * s * 3.0 + sin(p.y * s * 2.0 + t)) * 0.25;
  }
  let total_weight = 4.0 + select(0.0, 0.9, complexity > 2.0) + select(0.0, 0.55, complexity > 4.0);
  plasma = plasma / total_weight + 0.5;
  var color: vec3<f32>;
  if (palette == 1) {
    color = mix(vec3<f32>(0.1, 0.0, 0.0), vec3<f32>(1.0, 0.9, 0.2), plasma);
    color = mix(color, vec3<f32>(1.0, 0.3, 0.0), sin(plasma * EDGE_PI) * 0.5 + 0.5);
  } else if (palette == 2) {
    color = mix(vec3<f32>(0.0, 0.05, 0.2), vec3<f32>(0.0, 0.8, 1.0), plasma);
    color = mix(color, vec3<f32>(0.2, 0.4, 0.8), sin(plasma * EDGE_PI * 2.0) * 0.3 + 0.5);
  } else if (palette == 3) {
    color = 0.5 + 0.5 * cos(EDGE_TAU * (plasma * 2.0 + vec3<f32>(0.0, 0.15, 0.4)));
    color = pow(color, vec3<f32>(0.8));
  } else {
    color = 0.5 + 0.5 * cos(EDGE_TAU * (plasma + vec3<f32>(0.0, 0.33, 0.67)));
  }
  return vec4<f32>(color, inside);
}

fn edge_liquid_fill(inside: f32, p: vec2<f32>, base_color: vec4<f32>, speed: f32, viscosity: f32, turbulence: f32, metallic: f32, time: f32) -> vec4<f32> {
  if (inside < 0.01) { return vec4<f32>(0.0); }
  let t = time * speed;
  let dist_amt = 0.05 * (1.0 - viscosity * 0.8);
  let distort1 = sin(p.x * 15.0 + t) * cos(p.y * 12.0 + t * 0.8) * dist_amt;
  let distort2 = cos(p.x * 10.0 - t * 0.6) * sin(p.y * 18.0 + t * 1.2) * dist_amt * turbulence;
  let dp = p + vec2<f32>(distort1, distort2);
  var noise = sin(dp.x * 25.0 + t) * sin(dp.y * 25.0 - t) * 0.5 + 0.5;
  if (turbulence > 0.3) {
    noise = noise + sin(dp.x * 50.0 - t * 1.5) * sin(dp.y * 40.0 + t * 1.3) * 0.2 * turbulence;
  }
  if (turbulence > 0.6) {
    noise = noise + sin(dp.x * 80.0 + t * 2.0) * cos(dp.y * 70.0 - t * 1.8) * 0.1 * turbulence;
  }
  noise = clamp(noise, 0.0, 1.0);
  var color = base_color.rgb * (0.6 + noise * 0.6);
  let deep_color = base_color.rgb * vec3<f32>(0.6, 0.8, 1.2);
  color = mix(deep_color, color, noise);
  let highlight = pow(noise, 3.0 + (1.0 - metallic) * 3.0) * metallic;
  let sheen = pow(max(0.0, sin(dp.x * 40.0 + t * 2.0) * cos(dp.y * 35.0 - t * 1.5)), 8.0) * metallic * 0.4;
  color = color + vec3<f32>(highlight + sheen);
  return vec4<f32>(color, base_color.a * inside);
}

fn edge_fire_fill(inside: f32, p: vec2<f32>, speed: f32, intensity: f32, turbulence: f32, palette: i32, time: f32) -> vec4<f32> {
  if (inside < 0.01) { return vec4<f32>(0.0); }
  let t = time * speed;
  var fire = 0.0;
  fire = fire + sin(p.x * 8.0 + t * 3.0) * 0.5;
  fire = fire + sin(p.y * 6.0 - t * 2.5) * 0.5;
  fire = fire + sin((p.x + p.y) * 5.0 + t * 4.0) * 0.3;
  if (turbulence > 0.3) {
    fire = fire + sin(p.x * 16.0 - t * 5.0) * sin(p.y * 14.0 + t * 3.5) * turbulence * 0.4;
  }
  if (turbulence > 0.6) {
    fire = fire + sin(p.x * 30.0 + t * 8.0) * cos(p.y * 25.0 - t * 6.0) * turbulence * 0.2;
  }
  fire = fire * 0.5 + 0.5;
  var dark_color = vec3<f32>(1.0, 0.2, 0.0);
  var bright_color = vec3<f32>(1.0, 0.9, 0.2);
  var mid_color = vec3<f32>(1.0, 0.5, 0.1);
  if (palette == 1) {
    dark_color = vec3<f32>(0.0, 0.0, 0.4);
    bright_color = vec3<f32>(0.4, 0.7, 1.0);
    mid_color = vec3<f32>(0.1, 0.3, 0.9);
  } else if (palette == 2) {
    dark_color = vec3<f32>(0.0, 0.2, 0.0);
    bright_color = vec3<f32>(0.5, 1.0, 0.3);
    mid_color = vec3<f32>(0.1, 0.7, 0.2);
  } else if (palette == 3) {
    dark_color = vec3<f32>(0.2, 0.0, 0.3);
    bright_color = vec3<f32>(1.0, 0.5, 1.0);
    mid_color = vec3<f32>(0.5, 0.1, 0.8);
  }
  var color = mix(dark_color, bright_color, pow(fire, 1.5));
  color = mix(color, mid_color, fire * 0.4);
  color = color * intensity;
  return vec4<f32>(color, inside);
}

fn edge_electric_fill(inside: f32, p: vec2<f32>, color: vec4<f32>, speed: f32, intensity: f32, arc_count: f32, time: f32) -> vec4<f32> {
  if (inside < 0.01) { return vec4<f32>(0.0); }
  let t = time * speed;
  let freq_mult = arc_count * 6.0;
  var arc = 0.0;
  arc = arc + sin(p.x * freq_mult + t * 8.0) * sin(p.y * freq_mult * 0.83 - t * 6.0);
  arc = arc + sin((p.x - p.y) * freq_mult * 1.33 + t * 12.0) * 0.5;
  arc = arc + sin(length(p - vec2<f32>(0.5)) * freq_mult * 0.67 + t * 10.0) * 0.3;
  arc = pow(abs(arc), 0.3);
  let bolt = step(1.0 - intensity * 0.25, arc);
  let glow = pow(arc, 3.0 - intensity * 0.5);
  var final_color = color.rgb * (glow * 0.4 * intensity + bolt * 1.5);
  final_color = final_color + vec3<f32>(0.8, 0.9, 1.0) * bolt * 0.5 * intensity;
  let flash = step(0.97 - intensity * 0.05, edge_random(vec2<f32>(floor(t * (4.0 + intensity * 4.0)), 0.0)));
  final_color = final_color + color.rgb * flash * 0.3 * intensity;
  final_color = final_color + color.rgb * (glow * 0.15 * intensity);
  return vec4<f32>(final_color, inside * max(glow * 0.5, bolt));
}

fn edge_holographic_fill(inside: f32, d: f32, p: vec2<f32>, speed: f32, shift: f32, scanlines: f32, flicker_amt: f32, time: f32, rx: f32) -> vec4<f32> {
  if (inside < 0.01) { return vec4<f32>(0.0); }
  let t = time * speed;
  let angle = atan2(p.y - 0.5, p.x - 0.5);
  let hue = edge_mod(angle / EDGE_TAU + t * 0.1 + shift, 1.0);
  let rainbow = 0.5 + 0.5 * cos(EDGE_TAU * (hue + vec3<f32>(0.0, 0.33, 0.67)));
  let fresnel = exp(-abs(d) / (0.05 * rx) * 2.0);
  var scan = 1.0;
  if (scanlines > 0.1) {
    scan = sin(p.y * scanlines * 100.0 + t * 2.0) * 0.5 + 0.5;
    scan = mix(0.7, 1.0, scan);
  }
  var flicker = 1.0;
  if (flicker_amt > 0.01) {
    flicker = 1.0 - flicker_amt * 0.15;
    flicker = flicker + flicker_amt * 0.15 * sin(t * 15.0);
    flicker = flicker * (1.0 - flicker_amt * 0.1 * step(0.95, edge_random(vec2<f32>(floor(t * 8.0), 0.0))));
  }
  return vec4<f32>(rainbow * scan * flicker * (0.5 + fresnel * 0.5), inside * 0.8);
}

fn edge_noise_fill(inside: f32, p: vec2<f32>, color: vec4<f32>, speed: f32, scale: f32, turbulence: f32, color2: vec4<f32>, time: f32) -> vec4<f32> {
  if (inside < 0.01) { return vec4<f32>(0.0); }
  let t = time * speed;
  var n = 0.0;
  var amp = 1.0;
  var freq = scale;
  for (var i: i32 = 0; i < 4; i = i + 1) {
    n = n + amp * (sin(p.x * freq + t + f32(i)) * cos(p.y * freq * 1.3 - t * 0.7 + f32(i) * 2.0));
    amp = amp * 0.5;
    freq = freq * (2.0 + turbulence);
  }
  n = n * 0.5 + 0.5;
  return vec4<f32>(mix(color2.rgb, color.rgb, n), inside * color.a);
}

fn edge_gradient_fill(inside: f32, p: vec2<f32>, px: vec2<f32>, color: vec4<f32>, color2: vec4<f32>, angle: f32, speed: f32, grad_type: i32, time: f32) -> vec4<f32> {
  if (inside < 0.01) { return vec4<f32>(0.0); }
  var t: f32;
  if (grad_type == 1) {
    t = fract(clamp(length(p - vec2<f32>(0.5)) * 2.0 + time * speed * 0.1, 0.0, 1.0));
  } else if (grad_type == 2) {
    let a = atan2(p.y - 0.5, p.x - 0.5);
    t = edge_mod(a / EDGE_TAU + 0.5 + time * speed * 0.1, 1.0);
  } else if (grad_type == 3) {
    // Diamond: the L1 distance from the centre.
    t = fract(clamp((abs(p.x - 0.5) + abs(p.y - 0.5)) * 2.0 + time * speed * 0.1, 0.0, 1.0));
  } else {
    let a = angle + time * speed * 0.5;
    t = clamp(dot(p - vec2<f32>(0.5), vec2<f32>(cos(a), sin(a))) + 0.5, 0.0, 1.0);
  }
  // Half an 8-bit step of dither keeps long ramps from banding.
  let dither = (edge_hash2(px.x, px.y + 17.0) - 0.5) / 255.0;
  return vec4<f32>(mix(color.rgb, color2.rgb, t) + vec3<f32>(dither), inside * mix(color.a, color2.a, t));
}

// ---------- new fills ----------

/// Extent of `bbox` (px) projected on `dir`: (min, max).
fn edge_extent(bbox: vec4<f32>, dir: vec2<f32>) -> vec2<f32> {
  let a = dot(bbox.xy, dir);
  let b = dot(vec2<f32>(bbox.z, bbox.y), dir);
  let c = dot(bbox.zw, dir);
  let d = dot(vec2<f32>(bbox.x, bbox.w), dir);
  return vec2<f32>(min(min(a, b), min(c, d)), max(max(a, b), max(c, d)));
}

fn edge_far_corner(bbox: vec4<f32>, origin: vec2<f32>) -> f32 {
  return max(max(length(bbox.xy - origin), length(bbox.zw - origin)),
    max(length(vec2<f32>(bbox.z, bbox.y) - origin), length(vec2<f32>(bbox.x, bbox.w) - origin)));
}

/// Crisp pattern lines: 0 dots, 1 lines (hatch), 2 grid, 3 crosshatch,
/// 4 chevron, 5 hexagon. Returns the pattern's coverage.
fn edge_pattern(q: vec2<f32>, kind: i32, scale: f32, line_w: f32, aa: f32) -> f32 {
  let s = max(scale, 1.0);
  let hw = max(line_w, aa) * 0.5;
  let fade = clamp(line_w / aa, 0.0, 1.0);
  if (kind == 0) {
    let cell = q - s * (floor(q / s) + vec2<f32>(0.5));
    return edge_cov(length(cell) - max(line_w, aa) * 0.5 * 2.0, aa) * fade;
  }
  let fx = abs(q.x - s * round(q.x / s));
  let fy = abs(q.y - s * round(q.y / s));
  if (kind == 1) { return edge_cov(fx - hw, aa) * fade; }
  if (kind == 2) { return edge_cov(min(fx, fy) - hw, aa) * fade; }
  if (kind == 3) {
    let r = vec2<f32>(q.x + q.y, q.x - q.y) * 0.70710678;
    let gx = abs(r.x - s * round(r.x / s));
    let gy = abs(r.y - s * round(r.y / s));
    return edge_cov(min(gx, gy) - hw, aa) * fade;
  }
  if (kind == 4) {
    let y = q.y + abs(edge_mod(q.x, s) - s * 0.5);
    let g = abs(y - s * round(y / s));
    return edge_cov(g * 0.70710678 - hw, aa) * fade;
  }
  // Hexagon edges: distance to the nearest hexagon cell border.
  let r = vec2<f32>(1.0, 1.7320508) * s;
  let h = r * 0.5;
  let a = q - r * floor(q / r) - h;
  let b = (q - h) - r * floor((q - h) / r) - h;
  let g = select(b, a, dot(a, a) < dot(b, b));
  let ag = abs(g);
  let hex = max(dot(ag, normalize(vec2<f32>(1.0, 1.7320508))), ag.x);
  return edge_cov(abs(hex - s * 0.5) - hw, aa) * fade;
}

// ---------- one edge effect ----------

fn edge_fx(li: u32, e: i32, k: i32) -> vec4<f32> {
  return pool_edge_at(POOL_EDGE_EFFECTS + min(u32(e), 15u) * 22u + min(u32(k), 21u));
}

/// One edge effect at output pixel `p`, as premultiplied colour.
fn edge_effect_fragment(li: u32, e: i32, p: vec2<f32>, base: EdgeHit, ctx: EdgeCtx) -> vec4<f32> {
  let v0 = edge_fx(li, e, 0);
  let stroke_color_u = edge_fx(li, e, 1);
  let sw = edge_fx(li, e, 2);
  let s3 = edge_fx(li, e, 3);
  let s4 = edge_fx(li, e, 4);
  let f5 = edge_fx(li, e, 5);
  let fill_color_u = edge_fx(li, e, 6);
  let fill_color2_u = edge_fx(li, e, 7);
  let fa = edge_fx(li, e, 8);
  let an = edge_fx(li, e, 9);
  let ap = edge_fx(li, e, 10);
  let sb = edge_fx(li, e, 11);
  let fb = edge_fx(li, e, 12);
  let geo = edge_fx(li, e, 13);
  let trim = edge_fx(li, e, 14);
  let misc = edge_fx(li, e, 15);
  let cen = edge_fx(li, e, 16);
  let dash = edge_fx(li, e, 17);
  let gbox = edge_fx(li, e, 18);
  let stroke_type = i32(floor(v0.w + 0.5));
  let fill_type = i32(floor(f5.y + 0.5));
  let anim_type = i32(floor(an.x + 0.5));
  let res = ctx.res;
  let rx = res.x;
  let total = ctx.total;
  // misc.y: the group chase delay; misc.z: the effect's own time offset
  // (a re-tuned Look's speed change, kept continuous).
  let t = u.time - misc.y - misc.z;
  let center = select(ctx.centroid, cen.xy, misc.w > 0.5);
  let anim_count = an.y;
  let anim_spacing = an.z;
  let anim_speed = an.w;

  // Transform animations move the query point: q is where p lands on the
  // shape, k how much the transform magnifies it (distances scale by k).
  var q = p;
  var k = 1.0;
  var visible = 1.0;
  if (anim_type == 4) {
    let angle = t * ap.x;
    if (angle != 0.0) { q = center + edge_rotate(p - center, angle); }
  } else if (anim_type == 8 || anim_type == 9) {
    // Card flip about the shape's X (8) or Y (9) axis, with perspective.
    let theta = t * anim_speed * EDGE_TAU;
    // Perspective 1 puts the eye 2.5 shape radii away (the near edge grows
    // at most 1.7x); 0 is a flat projection.
    let persp = clamp(ap.x, 0.0, 1.0);
    let extent = max(max(ctx.bbox.z - ctx.bbox.x, ctx.bbox.w - ctx.bbox.y) * 0.5, 8.0);
    let focal = select(1.0e7, extent * 2.5 / persp, persp > 0.001);
    let rel = p - center;
    let along = select(rel.x, rel.y, anim_type == 8);
    let across = select(rel.y, rel.x, anim_type == 8);
    let c = cos(theta);
    let s = sin(theta);
    let denom = focal * c - along * s;
    if (abs(denom) < 1e-3 || abs(c) < 1e-3) {
      visible = 0.0;
    } else {
      let a_plane = along * focal / denom;
      let depth = focal + a_plane * s;
      if (depth <= 0.0) { visible = 0.0; }
      let x_plane = across * depth / focal;
      q = center + select(vec2<f32>(a_plane, x_plane), vec2<f32>(x_plane, a_plane), anim_type == 8);
      k = sqrt(abs(focal * focal * c / (depth * depth) * focal / depth));
    }
  } else if (anim_type == 10) {
    let tau = fract(t * anim_speed);
    let bounciness = max(ap.y, 1.0);
    let sc = max(1.0 - ap.x * exp(-5.0 * tau) * cos(tau * bounciness * EDGE_TAU), 0.05);
    q = center + (p - center) / sc;
    k = sc;
  } else if (anim_type == 11) {
    let a = t * anim_speed * EDGE_TAU;
    q = p - ap.x * vec2<f32>(cos(a), sin(a));
  } else if (anim_type == 12) {
    q = p - vec2<f32>(0.0, ap.x * abs(sin(t * anim_speed * EDGE_PI)));
  } else if (anim_type == 13) {
    let n = t * anim_speed * 8.0;
    q = p - ap.x * vec2<f32>(edge_value_noise(n, 11.0 + ctx.seed), edge_value_noise(n, 37.0 + ctx.seed));
  }
  if (visible < 0.5) { return vec4<f32>(0.0); }
  var hit = base;
  if (any(q != p)) {
    // A moved shape draws nothing where the moved point is beyond its box
    // plus the effect's reach: skip the distance field there.
    let reach = edge_fx(li, e, 20).z / max(k, 0.05);
    if (any(q < ctx.bbox.xy - vec2<f32>(reach)) || any(q > ctx.bbox.zw + vec2<f32>(reach))) {
      return vec4<f32>(0.0);
    }
    hit = edge_hit(li, q, ctx.count);
  }
  let aa = ctx.aa / max(k, 0.05);
  let fill_px = select(p, q, anim_type >= 8);
  let uv = fill_px / res;
  let d = hit.d;
  let s_arc = hit.s;
  let path_pos = s_arc / total;
  let inside = edge_cov(d, aa);

  // Stroke geometry shared by the core band of every stroke type.
  let width = sw.x * select(1.0, hit.scale, geo.w > 0.5);
  let hw = max(width, aa) * 0.5;
  let cap = i32(floor(geo.x + 0.5));
  let join = i32(floor(geo.y + 0.5));
  let band = edge_band_sd(li, q, hit, hw, join, max(geo.z, 1.0), ctx.count);

  // Trim path: the stroke only shows between start and end (fractions of the
  // perimeter), shifted by offset and optionally animated.
  var trim_on = false;
  var trim_along = -1.0e6;
  let trim_mode = i32(floor(trim.w + 0.5));
  if (trim_mode > 0 || trim.x > 0.0 || trim.y < 1.0) {
    trim_on = true;
    var t0 = trim.x;
    var t1 = trim.y;
    let prog = fract(t * misc.x);
    if (trim_mode == 1) { t1 = t0 + (t1 - t0) * prog; }
    else if (trim_mode == 2) { t0 = t0 + (t1 - t0) * prog; }
    else if (trim_mode == 3) { t1 = t0 + (t1 - t0) * (1.0 - abs(prog * 2.0 - 1.0)); }
    trim_along = edge_interval_out(s_arc, (t0 + trim.z) * total, (t1 - t0) * total, total);
  }
  // Classic types take the plain band and are trimmed by a mask afterwards;
  // solid and the new types cut the band itself, so the trim gets real caps.
  let core = edge_line_cov(band, width, aa);
  let core_sd = select(band, edge_open_sd(band, trim_along, hw, cap), trim_on);
  let stroke_speed = s3.y;

  // Fill and stroke are evaluated at full coverage (fill_color, and the
  // stroke with its core off and on: stroke0, stroke1); their analytic
  // coverages (fill_w, stroke_w) are applied at the end, linearly.
  var fill_color = vec4<f32>(0.0);
  var fill_w = inside;
  var stroke0 = vec4<f32>(0.0);
  var stroke1 = vec4<f32>(0.0);
  var stroke_w = 0.0;
  var stroke_has_trim = false;

  // ----- fill -----
  let fill_speed = f5.z;
  let prog_mode = i32(floor(cen.z + 0.5));
  if (inside <= 0.0) {
    // Nothing of the fill reaches this pixel.
  } else if (fill_type == 1) {
    fill_color = fill_color_u;
  } else if (fill_type == 2) {
    fill_color = edge_plasma_fill(1.0, uv, fill_speed, fa.x, fa.y, i32(floor(fa.z + 0.5)), t);
  } else if (fill_type == 3) {
    fill_color = edge_liquid_fill(1.0, uv, fill_color_u, fill_speed, fa.x, fa.y, fa.z, t);
  } else if (fill_type == 4) {
    fill_color = edge_fire_fill(1.0, uv, fill_speed, fa.x, fa.y, i32(floor(fa.z + 0.5)), t);
  } else if (fill_type == 5) {
    fill_color = edge_electric_fill(1.0, uv, fill_color_u, fill_speed, fa.x, fa.y, t);
  } else if (fill_type == 6) {
    fill_color = edge_holographic_fill(1.0, d, uv, fill_speed, fa.x, fa.y, fa.z, t, rx);
  } else if (fill_type == 7) {
    fill_color = edge_noise_fill(1.0, uv, fill_color_u, fill_speed, fa.x, fa.y, fill_color2_u, t);
  } else if (fill_type == 8) {
    fill_color = edge_gradient_fill(1.0, uv, fill_px, fill_color_u, fill_color2_u, fa.x, fill_speed, i32(floor(f5.w + 0.5)), t);
  } else if (fill_type >= 9) {
    let prog = edge_progress(t, fill_speed, prog_mode, cen.w);
    var region = d;           // signed distance of the lit region
    var c1 = fill_color_u;
    var mixv = 0.0;           // 0 = colour 1, 1 = colour 2 (patterns)
    if (fill_type == 9) {
      var index = 0.0;
      // New colour each beat of the beat clock, delayed by the group chase.
      if (fa.z > 0.5) { index = floor(u.clock.x - misc.y * u.clock.y / 60.0); }
      let hue = edge_hash2(ctx.seed * 7.0 + index, 3.0 + f32(e));
      c1 = vec4<f32>(edge_hsv(hue, clamp(fa.x, 0.0, 1.0), clamp(fa.y, 0.0, 1.0)), fill_color_u.a);
    } else if (fill_type == 10) {
      region = max(d, -d - prog * ctx.inradius);
    } else if (fill_type == 11) {
      region = (1.0 - prog) * ctx.inradius + d;
    } else if (fill_type == 12) {
      let ci = clamp(i32(floor(fa.x + 0.5)), 0, max(ctx.corner_count - 1, 0));
      let corner = select(center, pool_edge_at(POOL_EDGE_CORNERS + min(u32(ci), 63u)).xy, ctx.corner_count > 0);
      region = max(d, length(fill_px - corner) - prog * edge_far_corner(ctx.bbox, corner));
    } else if (fill_type == 13 || fill_type == 14) {
      let dir = vec2<f32>(cos(fa.x), sin(fa.x));
      let ext = edge_extent(select(ctx.bbox, gbox, fill_type == 14), dir);
      let soft = max(fa.y, 0.0);
      let along = dot(fill_px, dir) - (ext.x + prog * (ext.y - ext.x + soft));
      if (soft > 0.5) {
        c1 = vec4<f32>(fill_color_u.rgb, fill_color_u.a * (1.0 - edge_smoothstep(-soft, 0.0, along)));
      } else {
        region = max(d, along);
      }
    } else if (fill_type == 15) {
      let steps = max(floor(fa.x + 0.5), 1.0);
      let dir = vec2<f32>(cos(fa.y), sin(fa.y));
      let ext = edge_extent(ctx.bbox, dir);
      let span = max(ext.y - ext.x, 1.0);
      let x = dot(fill_px, dir) - ext.x;
      let lit = floor(prog * (steps + 1.0));
      region = max(d, x - lit * span / steps);
      let band_i = floor(x / (span / steps));
      c1 = vec4<f32>(fill_color_u.rgb * (0.55 + 0.45 * (band_i + 1.0) / steps), fill_color_u.a);
    } else if (fill_type == 16) {
      let period = max(fa.x, 1.0);
      mixv = 1.0 - edge_stripe(-d - t * fill_speed * period, period, 0.5, aa);
    } else if (fill_type == 17 || fill_type == 18) {
      let dir = vec2<f32>(-sin(fa.x), cos(fa.x));
      let period = max(fa.y, 0.5) * 2.0;
      mixv = 1.0 - edge_stripe(dot(fill_px, dir) + t * fill_speed * period, period, 0.5, aa);
      if (fill_type == 18) {
        let dir2 = vec2<f32>(sin(fa.x), cos(fa.x));
        let second = edge_stripe(dot(fill_px, dir2) - t * fill_speed * period, period, 0.5, aa);
        mixv = 1.0 - max(1.0 - mixv, second);
      }
    } else if (fill_type == 19) {
      let cell = max(fa.x, 2.0);
      let id = floor(fill_px / cell);
      let on = step(edge_hash2(id.x + ctx.seed * 13.0, id.y), prog);
      mixv = 1.0 - on;
    } else if (fill_type == 20) {
      let radius = max(fa.x, 0.01) * max(ctx.inradius, 1.0);
      let pulse = select(1.0, 0.8 + 0.2 * sin(t * fa.z * EDGE_TAU), fa.z > 0.0);
      let glow = clamp(fa.y * pulse * exp(-length(fill_px - center) / radius * 2.0), 0.0, 1.5);
      c1 = vec4<f32>(fill_color_u.rgb * glow, fill_color_u.a * clamp(glow, 0.0, 1.0));
    } else if (fill_type == 21) {
      // Origami: fan facets from the centre to each corner, each folding.
      let rel = fill_px - center;
      let ang = atan2(rel.y, rel.x);
      var facet = 0.0;
      let n = max(ctx.corner_count, 0);
      if (n >= 3) {
        var best = 1.0e9;
        for (var i: i32 = 0; i < 64; i = i + 1) {
          if (i >= n) { break; }
          let ca = pool_edge_at(POOL_EDGE_CORNERS + min(u32(i), 63u)).xy - center;
          let da = edge_mod(ang - atan2(ca.y, ca.x), EDGE_TAU);
          if (da < best) { best = da; facet = f32(i); }
        }
      } else {
        facet = floor(edge_mod(ang, EDGE_TAU) / (EDGE_TAU / 8.0));
      }
      let fold = 0.5 + 0.5 * sin(t * fill_speed * EDGE_TAU + facet * 1.7);
      let depth = clamp(-d / max(ctx.inradius, 1.0), 0.0, 1.0);
      let shade = mix(1.0, 0.35 + 0.65 * fold, clamp(fa.x, 0.0, 1.0)) * mix(0.8, 1.05, depth);
      c1 = vec4<f32>(fill_color_u.rgb * shade, fill_color_u.a);
    } else if (fill_type == 22) {
      let cell = max(fa.x, 2.0);
      let r = edge_rotate(fill_px - center, fa.y);
      let id = floor(r / cell);
      let cc = (id + vec2<f32>(0.5)) * cell;
      var value = 0.0;
      if (fa.z > 0.5) {
        value = clamp(u.audio0.x * 2.0, 0.0, 1.0);
      } else {
        let span = max(ctx.bbox.z - ctx.bbox.x, ctx.bbox.w - ctx.bbox.y);
        value = 1.0 - abs(fract(cc.x / max(span, 1.0) + t * fill_speed * 0.25) * 2.0 - 1.0);
      }
      let radius = cell * 0.5 * sqrt(value) * 1.414;
      mixv = 1.0 - edge_cov(length(r - cc) - radius, aa);
    } else if (fill_type == 23) {
      let r = edge_rotate(fill_px - center, fa.z + t * fill_speed);
      mixv = 1.0 - edge_pattern(r, i32(floor(fa.x + 0.5)), fa.y, fa.w, aa);
    } else if (fill_type == 24) {
      region = max(d, length(fill_px - center) - prog * edge_far_corner(ctx.bbox, center));
    } else if (fill_type == 25) {
      let rel = fill_px - center;
      // Clockwise from twelve o'clock.
      let ang = edge_mod(EDGE_PI * 0.5 - atan2(rel.y, rel.x), EDGE_TAU);
      let sweep = prog * EDGE_TAU;
      let r = length(rel);
      // Arc distance to the nearer boundary ray of the swept wedge.
      var wedge = select(min(ang - sweep, EDGE_TAU - ang), -min(ang, sweep - ang), ang < sweep) * r;
      if (sweep >= EDGE_TAU - 1e-4) { wedge = -1.0e6; }
      region = max(d, wedge);
    } else if (fill_type == 26) {
      let dir = vec2<f32>(cos(fa.y), sin(fa.y));
      let ext = edge_extent(ctx.bbox, dir);
      let pos = ext.x + prog * (ext.y - ext.x);
      region = max(d, abs(dot(fill_px, dir) - pos) - max(fa.x, aa) * 0.5);
      c1 = vec4<f32>(fill_color_u.rgb, fill_color_u.a * clamp(fa.x / aa, 0.0, 1.0));
    }
    // `region` starts as the shape itself; wipes and growth fills cut it.
    let col = mix(c1, fill_color2_u, mixv);
    fill_color = col;
    fill_w = edge_cov(region, aa);
  }

  // ----- stroke -----
  if (stroke_type == 1) {
    stroke1 = stroke_color_u;
    stroke_w = edge_line_cov(core_sd, width, aa);
    stroke_has_trim = true;
  } else if (stroke_type == 2) {
    stroke1 = edge_glow_stroke(d, 1.0, stroke_color_u, sw.y, sw.z, sw.w, t, aa);
    stroke0 = edge_glow_stroke(d, 0.0, stroke_color_u, sw.y, sw.z, sw.w, t, aa);
    stroke_w = core;
  } else if (stroke_type == 3) {
    let nhw = max(width * 0.6, aa) * 0.5;
    stroke_w = edge_line_cov(edge_band_sd(li, q, hit, nhw, join, max(geo.z, 1.0), ctx.count), width * 0.6, aa);
    stroke1 = edge_neon_stroke(d, 1.0, stroke_color_u, width, sw.y, sw.w, t, aa);
    stroke0 = edge_neon_stroke(d, 0.0, stroke_color_u, width, sw.y, sw.w, t, aa);
  } else if (stroke_type == 4) {
    stroke1 = edge_snake_stroke(d, 1.0, stroke_color_u, width, s3.x, stroke_speed, path_pos, i32(s3.z), t, rx, aa);
    stroke0 = edge_snake_stroke(d, 0.0, stroke_color_u, width, s3.x, stroke_speed, path_pos, i32(s3.z), t, rx, aa);
    stroke_w = core;
  } else if (stroke_type == 5) {
    stroke1 = edge_rainbow_stroke(d, 1.0, width, stroke_speed, path_pos, t, rx, aa);
    stroke0 = edge_rainbow_stroke(d, 0.0, width, stroke_speed, path_pos, t, rx, aa);
    stroke_w = core;
  } else if (stroke_type == 6) {
    stroke1 = edge_dashed_stroke(1.0, stroke_color_u, s3.w, s4.x, path_pos, stroke_speed, t);
    stroke_w = core;
  } else if (stroke_type == 7) {
    stroke_w = edge_electric_core(d, width, s4.y, stroke_speed, path_pos, t, rx, aa);
    stroke1 = edge_electric_stroke(d, 1.0, stroke_color_u, width, s4.y, stroke_speed, path_pos, t, rx, aa);
    stroke0 = edge_electric_stroke(d, 0.0, stroke_color_u, width, s4.y, stroke_speed, path_pos, t, rx, aa);
  } else if (stroke_type == 8) {
    stroke1 = edge_strobe_stroke(d, 1.0, stroke_color_u, width, f5.x, t, rx, aa);
    stroke0 = edge_strobe_stroke(d, 0.0, stroke_color_u, width, f5.x, t, rx, aa);
    stroke_w = core;
  } else if (stroke_type == 9) {
    stroke1 = edge_scanner_stroke(d, 1.0, stroke_color_u, width, s4.z, stroke_speed, path_pos, s4.w, t, rx, aa);
    stroke0 = edge_scanner_stroke(d, 0.0, stroke_color_u, width, s4.z, stroke_speed, path_pos, s4.w, t, rx, aa);
    stroke_w = core;
  } else if (stroke_type == 10) {
    stroke1 = edge_fire_stroke(d, 1.0, stroke_color_u, width, stroke_speed, path_pos, t, rx, aa);
    stroke0 = edge_fire_stroke(d, 0.0, stroke_color_u, width, stroke_speed, path_pos, t, rx, aa);
    stroke_w = core;
  } else if (stroke_type >= 11) {
    var sd = core_sd;
    var alpha_scale = 1.0;
    var add_rgb = vec3<f32>(0.0);
    var add_a = 0.0;
    if (stroke_type == 11 || stroke_type == 12) {
      // Half / Quarter: lit runs of the border that travel round it.
      let o = fract(t * stroke_speed) * total;
      var along = edge_interval_out(s_arc, o, total * 0.5, total);
      if (stroke_type == 12) {
        along = min(edge_interval_out(s_arc, o, total * 0.25, total), edge_interval_out(s_arc, o + total * 0.5, total * 0.25, total));
      }
      sd = edge_open_sd(core_sd, along, hw, cap);
    } else if (stroke_type == 13) {
      // Line: a run of `length` travelling the border (normal, boomerang
      // back and forth, or yoyo growing and shrinking).
      let len = clamp(sb.x, 0.0, 1.0) * total;
      let mode = i32(floor(sb.y + 0.5));
      var head = fract(t * stroke_speed) * total;
      var run = len;
      if (mode == 1) {
        head = (1.0 - abs(fract(t * stroke_speed * 0.5) * 2.0 - 1.0)) * total;
      } else if (mode == 2) {
        run = len * (1.0 - abs(fract(t * stroke_speed) * 2.0 - 1.0));
        head = fract(t * stroke_speed * 0.25) * total + run;
      }
      sd = edge_open_sd(core_sd, edge_interval_out(s_arc, head - run, run, total), hw, cap);
    } else if (stroke_type == 14) {
      // Comet: a crisp head dot and a tail fading analytically behind it.
      let head = fract(t * stroke_speed) * total;
      let tail = max(clamp(sb.x, 0.0, 1.0) * total, 1.0);
      let behind = edge_mod(head - s_arc, total);
      sd = edge_open_sd(core_sd, edge_interval_out(s_arc, head - tail, tail, total), hw, 1);
      alpha_scale = select(0.0, exp(-3.0 * behind / tail), behind <= tail);
      let head_p = edge_point_at(li, head, ctx.count, total);
      let head_r = max(width * max(sb.y, 1.0), aa) * 0.5;
      add_a = edge_cov(length(q - head_p) - head_r, aa);
    } else if (stroke_type == 15 || stroke_type == 16) {
      // Dash pattern / marching ants: dashes measured in path pixels, the
      // pattern fitted to a whole number of repeats round the closed path.
      var d1 = max(dash.x, 0.0);
      var g1 = max(dash.y, 0.0);
      var d2 = max(dash.z, 0.0);
      var g2 = max(dash.w, 0.0);
      if (stroke_type == 16) { d2 = 0.0; g2 = 0.0; }
      let cycle = max(d1 + g1 + d2 + g2, 1.0);
      let repeats = max(round(total / cycle), 1.0);
      let fit = total / (repeats * cycle);
      var offset = t * stroke_speed;
      if (stroke_type == 16 && sb.x > 0.5) {
        // One full dash cycle per beat, locked to the beat phase.
        offset = fract(u.clock.x) * cycle * fit;
      }
      let uu = s_arc - offset;
      var along = edge_periodic_out(uu, d1 * fit, cycle * fit);
      if (d2 > 0.0) {
        along = min(along, edge_periodic_out(uu - (d1 + g1) * fit, d2 * fit, cycle * fit));
      }
      sd = edge_open_sd(core_sd, along, hw, cap);
    } else if (stroke_type == 17) {
      // Offset outlines: parallel copies at a fixed pixel spacing, inset,
      // outset or both, drifting outward at `speed` px/s.
      let count = max(floor(sb.x + 0.5), 1.0);
      let spacing = max(sb.y, 1.0);
      let direction = i32(floor(sb.z + 0.5));
      let phase = edge_mod(t * stroke_speed, spacing);
      var best = 1.0e6;
      if (direction != 1) {
        let x = -d - phase;
        let kk = clamp(round(x / spacing), 0.0, count);
        best = min(best, abs(x - kk * spacing));
      }
      if (direction != 0) {
        let x = d + phase;
        let kk = clamp(round(x / spacing), 0.0, count);
        best = min(best, abs(x - kk * spacing));
      }
      sd = best - hw;
      if (trim_on) { sd = max(sd, trim_along); }
    } else if (stroke_type == 18) {
      // Corner accents: brackets running `length` px from each corner.
      var along = 1.0e6;
      for (var i: i32 = 0; i < 64; i = i + 1) {
        if (i >= ctx.corner_count) { break; }
        let sc = pool_edge_at(POOL_EDGE_CORNERS + min(u32(i), 63u)).z;
        let du = abs(edge_mod(s_arc - sc + total * 0.5, total) - total * 0.5);
        along = min(along, du - max(sb.x, 0.0));
      }
      sd = edge_open_sd(core_sd, along, hw, cap);
    } else if (stroke_type == 19) {
      // Vertex dots, swelling on the beat, with a ring burst.
      let beat = ghost_audio_beat(ghost_audio_scene());
      let r0 = max(sb.x, 0.5);
      let r = r0 * (1.0 + max(sb.y, 0.0) * beat);
      var dot_sd = 1.0e6;
      var ring = 1.0e6;
      for (var i: i32 = 0; i < 64; i = i + 1) {
        if (i >= ctx.corner_count) { break; }
        let dist = length(q - pool_edge_at(POOL_EDGE_CORNERS + min(u32(i), 63u)).xy);
        dot_sd = min(dot_sd, dist - r);
        ring = min(ring, abs(dist - r0 * (1.0 + 3.0 * max(sb.y, 0.0) * beat)));
      }
      sd = dot_sd;
      if (trim_on) { sd = max(sd, trim_along); }
      add_a = edge_line_cov(ring - max(width, aa) * 0.5, width, aa) * beat * select(0.0, 1.0, sb.y > 0.0);
    } else if (stroke_type == 20) {
      // Wireframe: spokes from the centre to each corner, the inner
      // triangulation, and optionally the outline itself.
      var best = select(1.0e6, abs(d), sb.z > 0.5);
      let n = ctx.corner_count;
      if (sb.x > 0.5) {
        for (var i: i32 = 0; i < 64; i = i + 1) {
          if (i >= n) { break; }
          let a = pool_edge_at(POOL_EDGE_CORNERS + min(u32(i), 63u)).xy;
          let pa = q - center;
          let ba = a - center;
          let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0);
          best = min(best, length(pa - ba * h));
        }
      }
      if (sb.y > 0.5) {
        for (var i: i32 = 0; i < 64; i = i + 1) {
          if (i >= ctx.diag_count) { break; }
          let pair = pool_edge_at(POOL_EDGE_DIAGS + min(u32(i / 2), 31u));
          let ij = select(pair.zw, pair.xy, (i % 2) == 0);
          let a = pool_edge_at(POOL_EDGE_CORNERS + min(u32(i32(ij.x)), 63u)).xy;
          let b = pool_edge_at(POOL_EDGE_CORNERS + min(u32(i32(ij.y)), 63u)).xy;
          let pa = q - a;
          let ba = b - a;
          let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0);
          best = min(best, length(pa - ba * h));
        }
      }
      sd = best - hw;
      if (trim_on) { sd = max(sd, trim_along); }
    } else if (stroke_type == 21 || stroke_type == 22) {
      // Zig-zag / wiggle: the centerline displaced across itself as a
      // function of arc length; dividing by the slope keeps it crisp.
      let amp = max(sb.x, 0.0);
      let wl = max(sb.y, 2.0);
      let x = s_arc / wl + t * stroke_speed;
      var offset = 0.0;
      var slope = 0.0;
      if (stroke_type == 21) {
        offset = amp * (abs(fract(x) * 4.0 - 2.0) - 1.0);
        slope = 4.0 * amp / wl;
      } else {
        offset = amp * edge_value_noise(x * 2.0, sb.z + ctx.seed);
        slope = 3.0 * amp / wl;
      }
      sd = abs(d - offset) / sqrt(1.0 + slope * slope) - hw;
      if (trim_on) { sd = max(sd, trim_along); }
    }
    let cov_line = edge_line_cov(sd, width, aa) * alpha_scale;
    stroke1 = stroke_color_u;
    stroke_w = max(cov_line, add_a);
    stroke_has_trim = true;
  }

  // ----- classic animations (the editor's, at output resolution) -----
  if (anim_type == 1 && anim_count >= 1.0) {
    let cnt = i32(anim_count);
    let direction = i32(floor(ap.x + 0.5));
    let loop_count = select(cnt, cnt * 2, direction == 2);
    let ta = t * anim_speed;
    var result = vec4<f32>(0.0);
    for (var i: i32 = 0; i < 40; i = i + 1) {
      if (i >= loop_count) { break; }
      let fi = f32(i % cnt);
      let is_inward = (direction == 1) || (direction == 2 && i >= cnt);
      let phase = edge_mod(fi * anim_spacing + ta * 0.15, f32(cnt) * anim_spacing);
      var scale: f32;
      if (is_inward) {
        scale = max(1.0 - phase / (f32(cnt) * anim_spacing) * 0.95, 0.02);
      } else {
        scale = 1.0 + phase;
      }
      let rq = center + (p - center) / scale;
      // The distance field is 1-Lipschitz: |d(rq)| >= |d(p)| - |rq - p|, so
      // a ring that cannot reach this pixel is skipped without a search.
      if (abs(base.d) - length(rq - p) > max(sw.x * 2.0, aa / scale) + 1.0) { continue; }
      let ring = edge_hit(li, rq, ctx.count);
      let stroke_alpha = edge_falloff(abs(ring.d), sw.x * 2.0, aa / scale);
      result = max(result, stroke_color_u * stroke_alpha);
    }
    stroke0 = stroke0 + result;
    stroke1 = stroke1 + result;
  }
  if (anim_type == 3) {
    let breathe_t = sin(t * anim_speed * EDGE_PI) * 0.5 + 0.5;
    let bs = mix(ap.x, ap.y, breathe_t);
    let bh = edge_hit(li, center + (p - center) / bs, ctx.count);
    stroke_w = edge_line_cov(abs(bh.d) - hw, width, aa / max(bs, 0.05));
    stroke1 = stroke_color_u;
    stroke0 = vec4<f32>(0.0);
  }
  if (anim_type == 2 && anim_count > 0.0) {
    let rel = p - center;
    let ray_angle = edge_mod(atan2(rel.y, rel.x) + t * anim_speed * 0.5, EDGE_TAU);
    let ray = pow(abs(cos(ray_angle * anim_count * 0.5)), 20.0);
    let radiate = ray * (1.0 - edge_smoothstep(0.0, 0.4 * rx, length(rel)));
    stroke0 = stroke0 + stroke_color_u * radiate * 0.5;
    stroke1 = stroke1 + stroke_color_u * radiate * 0.5;
  }
  if (anim_type == 5) {
    let dist = length(p - center);
    let ripple_count = max(anim_count, 3.0);
    for (var i: i32 = 0; i < 10; i = i + 1) {
      if (f32(i) >= ripple_count) { break; }
      let r = edge_mod(t * anim_speed * 0.15 + f32(i) * anim_spacing, ripple_count * anim_spacing);
      let ring = edge_falloff(abs(dist - r * rx), sw.x * 2.0, aa);
      let add = stroke_color_u * ring * exp(-r * ap.x * 5.0) * 0.3;
      stroke0 = stroke0 + add;
      stroke1 = stroke1 + add;
    }
  }
  if (anim_type == 6) {
    let wt = t * anim_speed;
    let wave_offset = vec2<f32>(
      sin(uv.y * ap.y * 20.0 + wt * 3.0),
      cos(uv.x * ap.y * 20.0 + wt * 2.5),
    ) * ap.x * 0.02 * rx;
    let wh = edge_hit(li, p + wave_offset, ctx.count);
    stroke_w = edge_line_cov(abs(wh.d) - hw, width, aa);
    stroke1 = stroke_color_u;
    stroke0 = vec4<f32>(0.0);
    if (fill_type > 0) {
      fill_w = fill_w * edge_cov(wh.d, aa);
    }
  }
  if (anim_type == 7 && ap.x > 0.0) {
    let gt = t * anim_speed;
    let block_y = floor(uv.y * (10.0 / ap.y)) * ap.y * 0.1;
    let trigger = step(0.92, edge_random(vec2<f32>(block_y, floor(gt * 4.0))));
    let offset = (edge_random(vec2<f32>(block_y + 1.0, floor(gt * 4.0))) - 0.5) * ap.x * 0.05 * rx;
    if (trigger > 0.5) {
      let hr = edge_hit(li, p + vec2<f32>(offset, 0.0), ctx.count);
      let hb = edge_hit(li, p - vec2<f32>(offset, 0.0), ctx.count);
      let ar = edge_line_cov(abs(hr.d) - hw, width, aa);
      let ab = edge_line_cov(abs(hb.d) - hw, width, aa);
      let ag = mix(stroke0, stroke1, stroke_w).a;
      stroke1 = vec4<f32>(stroke_color_u.r * ar, stroke_color_u.g * ag, stroke_color_u.b * ab, max(ar, max(ag, ab)) * stroke_color_u.a);
      stroke0 = stroke1;
      stroke_w = 1.0;
    }
  }

  // The four corners of (fill coverage, stroke coverage), each composited
  // the editor's way, then interpolated: analytic edges stay linear.
  let classic = stroke_type <= 10 && fill_type <= 8;
  let fill0 = vec4<f32>(fill_color.rgb, 0.0);
  let bare = mix(edge_compose(fill0, stroke0, classic), edge_compose(fill_color, stroke0, classic), fill_w);
  let lit = mix(edge_compose(fill0, stroke1, classic), edge_compose(fill_color, stroke1, classic), fill_w);
  var out = mix(bare, lit, stroke_w);
  if (trim_on && !stroke_has_trim) {
    // Classic strokes: the trim masks the whole stroke, halo included.
    let no_stroke = mix(edge_compose(fill0, vec4<f32>(0.0), classic), edge_compose(fill_color, vec4<f32>(0.0), classic), fill_w);
    out = mix(no_stroke, out, edge_cov(trim_along, aa));
  }
  return out;
}

/// Fill and stroke composited to premultiplied colour. The classic types
/// keep the editor's shape shader composite (mix by stroke alpha, then the
/// additive (SRC_ALPHA, ONE) write into an 8-bit target), which shapes
/// their glow halos; the new types use plain premultiplied source-over.
fn edge_compose(fill: vec4<f32>, stroke: vec4<f32>, classic: bool) -> vec4<f32> {
  if (classic) {
    let r = mix(fill, stroke, stroke.a);
    let a = clamp(r.a, 0.0, 1.0);
    return vec4<f32>(clamp(r.rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * a, a);
  }
  let sa = clamp(stroke.a, 0.0, 1.0);
  let fa = clamp(fill.a, 0.0, 1.0);
  let rgb = clamp(stroke.rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * sa + clamp(fill.rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * fa * (1.0 - sa);
  return vec4<f32>(rgb, sa + fa * (1.0 - sa));
}

/// Hue rotation about the grey axis (Rodrigues), `turns` of a full circle.
fn edge_hue_rotate(c: vec3<f32>, turns: f32) -> vec3<f32> {
  let a = turns * EDGE_TAU;
  let k = vec3<f32>(0.57735027);
  let ca = cos(a);
  return clamp(c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca), vec3<f32>(0.0), vec3<f32>(1.0));
}

/// Beat reaction of one effect (Looks): slot 21 = (mode, source, amount,
/// decay), slot 12 = (chase index, chase count, chase beats, hue per beat).
/// Modes: 1 pulse, 2 boost, 3 step (one group member per beat), 4 strobe.
/// Sources: 0 beat clock, 1 kick, 2 snare, 3 bass, 4 level, 5 treble; audio
/// sources follow the beat clock while no audio is live, so a Look moves on
/// a tapped or typed tempo too. Returns (alpha gain, whiten, hue turns, _).
fn edge_react(rx: vec4<f32>, rc: vec4<f32>) -> vec4<f32> {
  let mode = i32(floor(rx.x + 0.5));
  let source = i32(floor(rx.y + 0.5));
  let amount = clamp(rx.z, 0.0, 1.0);
  let decay = max(rx.w, 0.05);
  let n = max(floor(rc.y + 0.5), 1.0);
  let k = floor(rc.x + 0.5);
  let beat = u.clock.x - k * rc.z;
  let beat_i = floor(beat);
  let clock_env = exp(-(beat - beat_i) * 4.0 * decay);
  let audio = ghost_audio_scene();
  var env = clock_env;
  if (source > 0 && ghost_audio_active(audio) > 0.5) {
    if (source == 1) { env = ghost_audio_kick(audio); }
    else if (source == 2) { env = ghost_audio_snare(audio); }
    else if (source == 3) { env = ghost_audio_bass(audio); }
    else if (source == 4) { env = ghost_audio_level(audio); }
    else { env = ghost_audio_treble(audio); }
  }
  env = clamp(env, 0.0, 1.0);
  var gain = 1.0;
  var whiten = 0.0;
  if (mode == 1) {
    gain = 1.0 - amount + amount * env;
  } else if (mode == 2) {
    gain = 1.0 + amount * env * 1.5;
    whiten = amount * env * 0.45;
  } else if (mode == 3) {
    let lit = select(0.0, 1.0, abs(edge_mod(floor(u.clock.x), n) - k) < 0.5);
    gain = 1.0 - amount + amount * lit * mix(1.0, clock_env, 0.35);
  } else if (mode == 4) {
    gain = select(1.0 - amount, 1.0, env > 0.5);
  }
  return vec4<f32>(gain, whiten, rc.w * beat_i, 0.0);
}

/// The layer's edge stack at output UV `p_uv`: each effect is composited
/// onto the layer with premultiplied source-over and its blend mode
/// (W3C compositing), then the layer goes on with its own blend and opacity.
/// `layer` is straight colour and coverage; so is the result.
fn apply_native_edge_effects(layer: vec4<f32>, p_uv: vec2<f32>, li: u32, aa: f32) -> vec4<f32> {
  edge_base = layers[li].pool2.x;
  let info = pool_edge_at(0u);
  var ctx: EdgeCtx;
  ctx.count = min(i32(floor(info.x + 0.5)), 512);
  let effect_count = min(i32(floor(info.y + 0.5)), 16);
  if (ctx.count < 3 || effect_count < 1) { return layer; }
  ctx.corner_count = min(i32(floor(info.z + 0.5)), 64);
  ctx.diag_count = min(i32(floor(info.w + 0.5)), 64);
  let geom = pool_edge_at(1u);
  ctx.centroid = geom.xy;
  ctx.total = max(geom.z, 1.0);
  ctx.inradius = geom.w;
  ctx.aa = aa;
  ctx.res = u.resolution;
  ctx.seed = layers[li].edge_extra.x;
  ctx.bbox = pool_edge_at(2u);
  let p = p_uv * u.resolution;
  var base: EdgeHit;
  var base_ready = false;
  var cr = layer.rgb * layer.a;
  var ca = layer.a;
  for (var e: i32 = 0; e < 16; e = e + 1) {
    if (e >= effect_count) { break; }
    // Cull per effect: outside its own rectangle, or (for effects that keep
    // the outline still) farther from the centerline than it can reach.
    let rect = pool_edge_at(POOL_EDGE_EFFECTS + min(u32(e), 15u) * 22u + min(u32(19), 21u));
    if (any(p_uv < rect.xy) || any(p_uv > rect.zw)) { continue; }
    if (!base_ready) {
      base = edge_hit(li, p, ctx.count);
      base_ready = true;
    }
    let cull = pool_edge_at(POOL_EDGE_EFFECTS + min(u32(e), 15u) * 22u + min(u32(20), 21u));
    if (base.d > cull.x || (cull.y < 0.5 && -base.d > cull.x)) { continue; }
    let head = pool_edge_at(POOL_EDGE_EFFECTS + min(u32(e), 15u) * 22u + min(u32(0), 21u));
    // Premultiplied effect colour.
    let frag = edge_effect_fragment(li, e, p, base, ctx);
    var src_a = clamp(frag.a, 0.0, 1.0) * clamp(head.y, 0.0, 1.0);
    var src_c = clamp(frag.rgb / max(frag.a, 1e-6), vec3<f32>(0.0), vec3<f32>(1.0));
    let react_mode = pool_edge_at(POOL_EDGE_EFFECTS + min(u32(e), 15u) * 22u + min(u32(21), 21u));
    if (react_mode.x > 0.5) {
      let r = edge_react(react_mode, pool_edge_at(POOL_EDGE_EFFECTS + min(u32(e), 15u) * 22u + min(u32(12), 21u)));
      src_a = clamp(src_a * r.x, 0.0, 1.0);
      if (r.z != 0.0) { src_c = edge_hue_rotate(src_c, r.z); }
      src_c = mix(src_c, vec3<f32>(1.0), clamp(r.y, 0.0, 1.0));
    }
    if (src_a <= 0.0) { continue; }
    let cb = select(vec3<f32>(0.0), cr / max(ca, 1e-6), ca > 1e-6);
    let blended = native_blend(cb, src_c, 1.0, head.z);
    cr = src_a * (1.0 - ca) * src_c + src_a * ca * blended + (1.0 - src_a) * cr;
    ca = src_a + ca * (1.0 - src_a);
  }
  return vec4<f32>(select(vec3<f32>(0.0), cr / max(ca, 1e-6), ca > 1e-6), ca);
}

// fast_flags.z = paint-mask array slot + 1 (0 = none); fast_flags.w bit 0
// = inverted. `content_uv` is the mesh-inverse UV (y down), the space the
// editor paints in.
fn native_paint_mask(content_uv: vec2<f32>, layer_index: u32) -> f32 {
  let slot = layers[layer_index].fast_flags.z;
  if (slot == 0u) {
    return 1.0;
  }
  let uv = clamp(content_uv, vec2<f32>(0.0), vec2<f32>(1.0));
  var m = textureSampleLevel(paint_masks, source_frame_sampler, uv, i32(slot - 1u), 0.0).r;
  if ((layers[layer_index].fast_flags.w & 1u) != 0u) {
    m = 1.0 - m;
  }
  return clamp(m, 0.0, 1.0);
}

fn native_polygon_mask(local_uv: vec2<f32>, layer_index: u32) -> f32 {
  let point_count = min(64, i32(floor(pool_mask(layer_index, 0u).w + 0.5)));
  if (pool_mask(layer_index, 0u).x < 0.5 || point_count < 3) {
    return 1.0;
  }

  var inside_union = false;
  var min_edge_distance = 1000.0;
  for (var shape_index: i32 = 0; shape_index < 8; shape_index = shape_index + 1) {
    var crossings = 0;
    var shape_points = 0;
    for (var i: i32 = 0; i < 64; i = i + 1) {
      if (i >= point_count) { break; }
      let packed = pool_mask(layer_index, POOL_MASK_PTS + min(u32(i), 63u));
      if (i32(floor(packed.w + 0.5)) != shape_index) { continue; }
      let next_index = clamp(i32(floor(packed.z + 0.5)), 0, point_count - 1);
      let a = packed.xy;
      let b = pool_mask(layer_index, POOL_MASK_PTS + min(u32(next_index), 63u)).xy;
      shape_points = shape_points + 1;
      let crosses = ((a.y <= local_uv.y && b.y > local_uv.y) || (a.y > local_uv.y && b.y <= local_uv.y)) &&
        (local_uv.x < (b.x - a.x) * (local_uv.y - a.y) / max(abs(b.y - a.y), 0.000001) * sign(b.y - a.y) + a.x);
      if (crosses) { crossings = crossings + 1; }
      min_edge_distance = min(min_edge_distance, segment_distance(local_uv, a, b));
    }
    if (shape_points >= 3 && (crossings % 2) == 1) {
      inside_union = true;
    }
  }

  var alpha = select(0.0, 1.0, inside_union);
  let feather = max(0.0, pool_mask(layer_index, 0u).z);
  if (inside_union && feather > 0.001) {
    alpha = smoothstep(0.0, feather, min_edge_distance);
  }
  if (pool_mask(layer_index, 0u).y > 0.5) {
    alpha = 1.0 - alpha;
  }
  return clamp(alpha, 0.0, 1.0);
}

// The stack's finish: composition effects, then the alpha recording output
// or the output stage for a Screen drawn straight from the compositor.
// `color_in` is the blended layers over black, `out_alpha` their coverage.
fn composite_finish(color_in: vec3<f32>, out_alpha: f32, in_uv: vec2<f32>, source_xy: vec2<f32>, canvas_uv: vec2<f32>,
    dome_mask: f32, aspect: f32, t: f32) -> vec4<f32> {
  var color = apply_composite_effects(color_in, canvas_uv, t);
  if (u.smask.z > 0.5) {
    // Recording with transparency: un-premultiply so empty regions carry
    // alpha 0 and content its own coverage (ProRes 4444 / HAP Alpha expect
    // straight alpha). No output stage: this is the composition itself.
    let a = clamp(out_alpha, 0.0, 1.0);
    let straight = select(vec3<f32>(0.0), color / max(a, 0.0001), a > 0.0001);
    return vec4<f32>(clamp(straight, vec3<f32>(0.0), vec3<f32>(1.0)), a);
  }
  // The compositor draws a Screen directly when nothing needs the shared
  // master; u.resolution is the composition there.
  let aid = screen_alignment_aid(in_uv, canvas_uv, u.resolution, dome_mask);
  if (aid.a > 0.5) { return vec4<f32>(aid.rgb * u.output_gate, 1.0); }
  color = apply_test_pattern(color, in_uv, aspect);
  if (u.dome0.x > 0.5 && u.dome4.y > 0.001) {
    let grid = dome_grid(source_xy, aspect);
    color = mix(color, grid.rgb, grid.a * clamp(u.dome4.y, 0.0, 1.0));
  }
  if (u.dome2.z > 0.5) {
    color = slice_output_grade(color, in_uv) * dome_mask * screen_mask_alpha(screen_content_uv(in_uv));
  } else {
    color = output_color_grade(color);
    color = color * dome_mask * edge_blend_alpha(in_uv);
  }
  return vec4<f32>(clamp(color * u.output_gate, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}

// Inside the layer's quad bounds (a Bezier mesh: its surface's reach), with
// a little padding: outside, the layer draws nothing but Edge Effects.
fn layer_in_quad_bounds(layer_index: u32, layer_uv: vec2<f32>, tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>,
    bezier_mesh: bool) -> bool {
  var quad_min = min(min(tl, tr), min(br, bl));
  var quad_max = max(max(tl, tr), max(br, bl));
  if (bezier_mesh) {
    let reach = quad_reach_bounds(tl, tr, br, bl, pool_mesh(layer_index, 0u));
    quad_min = min(quad_min, reach.xy);
    quad_max = max(quad_max, reach.zw);
  }
  let bounds_pad = vec2<f32>(max(1.0, max(quad_max.x - quad_min.x, quad_max.y - quad_min.y)) * 0.001);
  let bounds_min = quad_min - bounds_pad;
  let bounds_max = quad_max + bounds_pad;
  return !(any(layer_uv < bounds_min) || any(layer_uv > bounds_max));
}

// A CPU-classified plain rectangle (fast_flags.x): its shape coverage at
// `layer_uv`, 0 outside it. Same shape AA as any other layer.
fn plain_rect_coverage(layer_index: u32, layer_uv: vec2<f32>, tl: vec2<f32>, br: vec2<f32>) -> f32 {
  let uv = (layer_uv - tl) / (br - tl);
  if (all(uv >= vec2<f32>(-0.0005)) && all(uv <= vec2<f32>(1.0005))) {
    return native_layer_shape(clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)), layer_index).x;
  }
  return 0.0;
}

// One layer's own colour and content coverage at `layer_uv`, inside its quad
// bounds: corner pin or mesh, shape, masks, picture and layer effects. The
// composite loop (fs_main) and the rasterised layers (raster.wgsl) share it,
// so both draw the same pixels. Returns (rgb, content alpha).
fn layer_content(layer_index: u32, layer_uv: vec2<f32>, tl: vec2<f32>, tr: vec2<f32>, br: vec2<f32>, bl: vec2<f32>,
    bezier_mesh: bool, canvas_step_x: vec2<f32>, canvas_step_y: vec2<f32>, dome_pass: bool, dome_dir: vec3<f32>,
    dome_dir_step_x: vec3<f32>, dome_dir_step_y: vec3<f32>, aspect: f32, t: f32) -> vec4<f32> {
  var layer_rgb = layers[layer_index].color.rgb;
  var content_alpha = 0.0;
  var local: vec3<f32>;
  if (bezier_mesh) {
    local = quad_local_uv_reach(layer_uv, tl, tr, br, bl, pool_mesh(layer_index, 0u));
  } else if ((layers[layer_index].fast_flags.w & 2u) != 0u) {
    local = quad_local_uv_perspective(layer_uv, tl, tr, br, bl);
  } else {
    local = quad_local_uv(layer_uv, tl, tr, br, bl);
  }
  let inside = local.x > 0.5;
  // The mesh is only read inside the quad (or a Bezier mesh's reach):
  // outside it local is (0, 0) and the search found nothing it uses.
  var mesh_sample = vec3<f32>(0.0);
  if (inside) {
    mesh_sample = layer_mesh_uv(local.yz, layer_index);
  }
  let inside_mesh = inside && mesh_sample.x > 0.5;
  if (inside_mesh) {
    let uv_sample = layer_sample_uv(mesh_sample.yz, layer_index);
    let sample_uv = uv_sample.xy;
    let content_mask = uv_sample.z;
    // A Bezier layer's shape and mask are cut in the layer's own UV
    // before the mesh bends it, as the editor texture and the Edge
    // Effect outline are, so they follow the surface into a bulge.
    // A round, star or polygon shape does the same on a straight mesh:
    // it is the surface. A Custom Shape is the opposite: it is the
    // outline you drew, and the mesh warps the content inside it, so it
    // is cut in quad UV whatever the mesh does (the editor's handles and
    // Edge Effect outline skip the mesh for it too, layerOutlineMeshGrid).
    // A plain rectangle keeps quad UV, so its anti-aliased edge stays one
    // output pixel wide in cells the mesh squeezes or stretches.
    let mask_uv = select(local.yz, mesh_sample.yz, bezier_mesh);
    let shaped = pool_shape(layer_index, 0u).x > 0.5;
    let custom_shape = i32(floor(pool_shape(layer_index, 0u).x + 0.5)) == 6;
    let shape_uv = select(select(mask_uv, mesh_sample.yz, shaped), local.yz, custom_shape);
    let shape_sample = native_layer_shape(shape_uv, layer_index);
    let polygon_mask = native_polygon_mask(mask_uv, layer_index)
      * native_paint_mask(mesh_sample.yz, layer_index);
    let shape_mask = shape_sample.x * polygon_mask;
    content_alpha = layers[layer_index].edge_extra.y * shape_mask;
    if (layers[layer_index].edge_extra.z > 0.5 && layers[layer_index].info.w <= 0.5) {
      // Empty layer: an alignment card on true black, sized from the
      // layer's own edges so its squares and circles stay true.
      let size_px = vec2<f32>(
        0.5 * (length((tr - tl) * u.resolution) + length((br - bl) * u.resolution)),
        0.5 * (length((bl - tl) * u.resolution) + length((br - tr) * u.resolution)));
      layer_rgb = empty_layer_card(sample_uv, max(size_px, vec2<f32>(1.0)));
      content_alpha = content_mask * shape_mask;
    } else if (layers[layer_index].info.w > 0.5) {
      // Source mips (fast_flags.w bit 2, set while the slot's mip chain
      // is current): a minified picture reads the level its footprint
      // asks for instead of aliasing level zero.
      var lod = 0.0;
      if (SOURCE_MIPS && (layers[layer_index].fast_flags.w & 4u) != 0u) {
        var step_x = canvas_step_x;
        var step_y = canvas_step_y;
        if (dome_pass) {
          step_x = dome_place_uv(normalize(dome_dir + dome_dir_step_x), layers[layer_index].dome, aspect).xy - layer_uv;
          step_y = dome_place_uv(normalize(dome_dir + dome_dir_step_y), layers[layer_index].dome, aspect).xy - layer_uv;
        }
        lod = layer_source_lod(layer_index, layer_uv, step_x, step_y, local.yz, mesh_sample.yz, sample_uv, tl, tr, br, bl);
      }
      let preview = source_content_for_layer(sample_source_content_lod(layers[layer_index].info.w, sample_uv, layer_index, lod), layers[layer_index].info.z);
      layer_rgb = preview.rgb;
      content_alpha = preview.a * content_mask * shape_mask;
    } else if (!RASTER_LEAN && layers[layer_index].info.z >= 9.0) {
      let proxy = gpu_proxy(layers[layer_index].info.z, sample_uv, t, layers[layer_index].info.y, pool_fx(layer_index, 0u), pool_fx(layer_index, 1u));
      let proxy_alpha = proxy.a * content_mask * shape_mask;
      layer_rgb = proxy.rgb;
      content_alpha = (0.62 + 0.28 * proxy_alpha) * content_mask * shape_mask;
    }
    layer_rgb = apply_native_effects(layer_rgb, layer_index, sample_uv, t);
    // Background opacity (edge_extra.w is how much of the background to
    // take away): the picture's dark background is keyed out by its
    // brightness. The colour is divided by the key, so after the blend the
    // content keeps its brightness and the layers below fill in the dark.
    let bg_key = layers[layer_index].edge_extra.w;
    if (bg_key > 0.0) {
      let glow = clamp(max(layer_rgb.r, max(layer_rgb.g, layer_rgb.b)) * 2.5, 0.0, 1.0);
      let keep = mix(1.0, glow, clamp(bg_key, 0.0, 1.0));
      layer_rgb = select(vec3<f32>(0.0), layer_rgb / max(keep, 1e-4), keep > 1e-4);
      content_alpha = content_alpha * keep;
    }
    if (shape_mask <= 0.001) {
      content_alpha = 0.0;
    }
  }
  return vec4<f32>(layer_rgb, content_alpha);
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let aspect = max(0.01, u.resolution.x / max(1.0, u.resolution.y));
  let source = output_source_uv(in.uv);
  var canvas_uv = source.xy;
  var dome_mask = source.z;
  if (u.dome0.x > 0.5) {
    let domed = dome_source_uv(canvas_uv, aspect, aspect);
    canvas_uv = domed.xy;
    // Multiply, don't replace: a pixel outside the master warp's quad stays
    // black even when the dome mask says it is inside the dome circle.
    dome_mask = dome_mask * domed.z * domed.w;
  }
  var p = (canvas_uv * 2.0 - vec2<f32>(1.0)) * vec2<f32>(aspect, 1.0);
  // One screen pixel measured in composition pixels: the anti-alias width
  // of analytic edges (1 unless the output stage scales the composition).
  let canvas_px = canvas_uv * u.resolution;
  let edge_aa = clamp(max(length(dpdx(canvas_px)), length(dpdy(canvas_px))), 0.25, 8.0);
  // One output pixel's step in canvas UV, for the mip level of minified
  // pictures (layer_source_lod). Taken here, where control flow is uniform.
  // SOURCE_MIPS is a constant (main.rs heartbeat_wgsl): the build without
  // source mips has none of this code, so it costs those frames nothing.
  var canvas_step_x = vec2<f32>(0.0);
  var canvas_step_y = vec2<f32>(0.0);
  if (SOURCE_MIPS) {
    canvas_step_x = dpdx(canvas_uv);
    canvas_step_y = dpdy(canvas_uv);
  }
  // The dome pass (draw instance 1) paints only the layers placed on the
  // dome, into a square dome picture the output stage lays over the dome
  // reprojection of everything else. Each pixel is a direction on the dome;
  // each placed layer is seen through its own spot (dome_place_uv), so it
  // skips the composition effects and the dome wrap and lands undistorted.
  let dome_pass = in.pass_kind == 1u;
  let dome_m = in.uv * 2.0 - vec2<f32>(1.0);
  let dome_dir = dome_direction(dome_m, u.dlayer.y, u.dlayer.z);
  var dome_dir_step_x = vec3<f32>(0.0);
  var dome_dir_step_y = vec3<f32>(0.0);
  if (SOURCE_MIPS) {
    dome_dir_step_x = dpdx(dome_dir);
    dome_dir_step_y = dpdy(dome_dir);
  }
  let dome_in = select(1.0, step(length(dome_m), 1.0), dome_pass);
  let t = u.time;
  let audio = ghost_audio_scene();
  let audio_level = ghost_audio_level(audio);
  let audio_bass = ghost_audio_bass(audio);
  let audio_treble = ghost_audio_treble(audio);
  let audio_beat = ghost_audio_beat(audio);
  let audio_kick = ghost_audio_kick(audio);
  let audio_snare = ghost_audio_snare(audio);
  let audio_drive = clamp(audio_level * 0.36 + audio_bass * 0.30 + audio_beat * 0.42 + audio_kick * 0.26 + audio_snare * 0.18, 0.0, 1.8);
  let core = vec2<f32>(0.0, 0.02 * sin(t * 0.9));

  let layer_energy = clamp(u.layer_count / 16.0, 0.0, 1.0);
  var color = vec3<f32>(0.0);
  // Coverage of everything blended so far. `color` is that stack composited
  // over black, i.e. premultiplied by this; only the alpha recording pass
  // reads it.
  var out_alpha = 0.0;
  if (u.layer_count < -0.5 && !dome_pass) {
    let vignette = smoothstep(1.45, 0.18, length(p));
    color += vec3<f32>(0.006, 0.008, 0.012);
    color += vec3<f32>(0.01, 0.025, 0.04) * vignette * (1.0 + audio_drive * 0.8);

    let rings = abs(sin((length(p - core) * (18.0 + audio_bass * 5.0) - t * (3.0 + audio_level * 2.0)) + u.command_phase * 0.015));
    color += vec3<f32>(0.02, 0.18 + audio_treble * 0.16, 0.28 + audio_bass * 0.18) * pow(1.0 - rings, 8.0) * vignette * (1.0 + audio_beat * 1.35);

    for (var i: i32 = 0; i < 10; i = i + 1) {
      let fi = f32(i);
      let a = fi * 0.6283185 + t * (0.18 + 0.05 * sin(fi) + audio_level * 0.12) + u.command_phase * 0.004 + audio_beat * 0.08;
      let dir = vec2<f32>(cos(a), sin(a));
      let beam = glow_line(p, core, dir, 0.0018 + layer_energy * 0.002 + audio_kick * 0.0015);
      let palette = 0.5 + 0.5 * cos(vec3<f32>(0.0, 2.1, 4.2) + a + vec3<f32>(0.0, 0.7, 1.6) + audio_treble * 0.9);
      color += palette * beam * (0.22 + layer_energy * 0.45 + audio_drive * 0.34);
    }

    let grid = abs(fract((p.x + p.y + t * 0.15) * 24.0) - 0.5);
    let grid_glow = smoothstep(0.025 + audio_snare * 0.01, 0.0, grid) * (0.06 + audio_drive * 0.08);
    color += vec3<f32>(0.0, 0.7 + audio_treble * 0.2, 1.0) * grid_glow * vignette;
  }

  // Inside the canvas a pixel visits only the layers binned to its tile, in
  // the same bottom-to-top order; elsewhere (a dome, an output warp) and
  // with binning off it walks them all. Bound must match MAX_SCENE_LAYERS.
  let tiles_x = layer_tiles[0];
  let tiles_y = layer_tiles[1];
  let binned = !dome_pass && layer_tiles[2] == 1u && tiles_x > 0u && tiles_y > 0u
    && all(canvas_uv >= vec2<f32>(0.0)) && all(canvas_uv <= vec2<f32>(1.0));
  var walk_start = 0u;
  var walk_end = u32(clamp(u.layer_count, 0.0, 1024.0));
  if (binned) {
    let tx = min(u32(canvas_uv.x * f32(tiles_x)), tiles_x - 1u);
    let ty = min(u32(canvas_uv.y * f32(tiles_y)), tiles_y - 1u);
    let cell = LAYER_TILES_HEADER + ty * tiles_x + tx;
    walk_start = layer_tiles[cell];
    walk_end = layer_tiles[cell + 1u];
  }
  let tile_indices = LAYER_TILES_HEADER + tiles_x * tiles_y + 1u;
  for (var k: u32 = walk_start; k < walk_end; k = k + 1u) {
    var layer_index = k;
    if (binned) {
      layer_index = layer_tiles[tile_indices + k];
    }
    if (layer_index >= 1024u || f32(layer_index) >= u.layer_count) {
      continue;
    }
    // A layer placed on the dome draws only in the dome pass while the dome
    // output is on (dlayer.x); otherwise it composites like any other.
    let dome_placed = layers[layer_index].fast_flags.z == 1u;
    if (dome_pass != dome_placed && (dome_pass || u.dlayer.x > 0.5)) {
      continue;
    }
    // The canvas has nothing past its border, so a layer reaching it is not
    // faded there: its anti-aliased edge (native_layer_shape: 1.5 px of the
    // canvas's short side, in UV, so wider across a wide canvas) would leave
    // a dark rim round a layer that fills the canvas, and a line where a 360
    // panorama's two edges meet on the dome. The outermost pixels read the
    // layer just inside that edge instead.
    let border = vec2<f32>(1.6 / max(min(u.resolution.x, u.resolution.y), 64.0));
    var layer_uv = clamp(canvas_uv, border, vec2<f32>(1.0) - border);
    if (dome_pass) {
      let placed = dome_place_uv(dome_dir, layers[layer_index].dome, aspect);
      if (placed.z < 0.5 || dome_in < 0.5) {
        continue;
      }
      layer_uv = placed.xy;
    }
    // One small read decides most layers: outside its reach, skip it before
    // touching the rest of the record.
    let cull = layers[layer_index].cull;
    if (any(layer_uv < cull.xy) || any(layer_uv > cull.zw)) {
      continue;
    }
    if (layers[layer_index].info.x < 0.5) {
      continue;
    }
    let tl = layers[layer_index].p0.xy;
    let tr = layers[layer_index].p0.zw;
    let br = layers[layer_index].p1.xy;
    let bl = layers[layer_index].p1.zw;
    // Hierarchy mask layer (blend code 26). Layers composite bottom to top, so
    // `color` here holds exactly the layers below the mask: clip that, and
    // everything above the mask blends on top unclipped. This runs before the
    // bounds reject because pixels outside the mask's quad are masked too
    // (outside every shape, or kept when inverted), and before the alpha check
    // because a mask layer carries no fill of its own (color alpha 0).
    if (layers[layer_index].style.x >= 25.5 && layers[layer_index].style.x < 26.5) {
      let mask_enabled = pool_mask(layer_index, 0u).x > 0.5 && pool_mask(layer_index, 0u).w >= 2.5;
      if (mask_enabled) {
        let mask_local = select(quad_local_uv(layer_uv, tl, tr, br, bl), quad_local_uv_perspective(layer_uv, tl, tr, br, bl), (layers[layer_index].fast_flags.w & 2u) != 0u);
        var coverage = select(0.0, 1.0, pool_mask(layer_index, 0u).y > 0.5);
        if (mask_local.x > 0.5) {
          coverage = native_polygon_mask(mask_local.yz, layer_index);
        }
        color = color * coverage;
        out_alpha = out_alpha * coverage;
      }
      continue;
    }
    if (layers[layer_index].color.a <= 0.001) {
      continue;
    }
    // Edge effects can glow past the layer's quad, so a layer that carries
    // them is also evaluated inside the rectangle its stack can reach.
    let edge_bounds = pool_edge(layer_index, 3u);
    let in_edges = pool_edge(layer_index, 0u).y > 0.5 && pool_edge(layer_index, 0u).x > 2.5
      && all(layer_uv >= edge_bounds.xy) && all(layer_uv <= edge_bounds.zw);
    // Reject outside the conservative quad bounds before inverse mapping,
    // mesh search, masks and effects.
    // A Bezier mesh can bulge past the corner quad: bound it by the reach
    // of its surface instead, so the bulge keeps its content.
    let bezier_mesh = layers[layer_index].fast_flags.y == 1u;
    let in_quad_bounds = layer_in_quad_bounds(layer_index, layer_uv, tl, tr, br, bl, bezier_mesh);
    if (!in_quad_bounds && !in_edges) {
      continue;
    }
    if (layers[layer_index].fast_flags.x != 0u) {
      // CPU-classified plain rectangles keep the same shape AA and blend order.
      let coverage = plain_rect_coverage(layer_index, layer_uv, tl, br);
      if (coverage > 0.001) {
        let fill_alpha = clamp(layers[layer_index].color.a * layers[layer_index].edge_extra.y * coverage, 0.0, 1.0);
        color = native_blend(color, layers[layer_index].color.rgb * layers[layer_index].tint.rgb,
          fill_alpha, layers[layer_index].style.x);
        out_alpha = fill_alpha + out_alpha * (1.0 - fill_alpha);
      }
      continue;
    }
    var layer_rgb = layers[layer_index].color.rgb;
    // Content coverage before the layer's opacity (the editor's layer texture alpha).
    var content_alpha = 0.0;
    if (in_quad_bounds) {
      let content = layer_content(layer_index, layer_uv, tl, tr, br, bl, bezier_mesh, canvas_step_x, canvas_step_y,
        dome_pass, dome_dir, dome_dir_step_x, dome_dir_step_y, aspect, t);
      layer_rgb = content.rgb;
      content_alpha = content.a;
    }
    // color.a is the layer opacity times its content alpha (tint.w). The
    // content alpha dims an empty layer's placeholder (edge_extra.y, 0.56)
    // but must not dim the Edge Effects drawn on it. A colour layer's colour
    // is its content and arrives at full strength (edge_extra.y = 1.0).
    var layer_alpha = layers[layer_index].color.a;
    if (in_edges) {
      let own = clamp(layers[layer_index].tint.w, 0.0, 1.0);
      let edged = apply_native_edge_effects(vec4<f32>(layer_rgb, content_alpha * own), layer_uv, layer_index, edge_aa);
      layer_rgb = edged.rgb;
      content_alpha = edged.a;
      layer_alpha = layer_alpha / max(own, 1e-4);
    }
    if (content_alpha > 0.0) {
      layer_rgb = layer_rgb * layers[layer_index].tint.rgb;
      let blend_alpha = clamp(min(layer_alpha, 1.0) * content_alpha, 0.0, 1.0);
      color = native_blend(color, layer_rgb, blend_alpha, layers[layer_index].style.x);
      out_alpha = blend_alpha + out_alpha * (1.0 - blend_alpha);
    }
  }

  if (dome_pass) {
    // Premultiplied: `color` is the stack over black, `out_alpha` its coverage.
    return vec4<f32>(color * dome_in, clamp(out_alpha, 0.0, 1.0) * dome_in);
  }
  return composite_finish(color, out_alpha, in.uv, source.xy, canvas_uv, dome_mask, aspect, t);
}

@group(1) @binding(0) var creative_master: texture_2d<f32>;
@group(1) @binding(1) var creative_sampler: sampler;
// Layers placed on the dome, as a square dome picture (fs_main's dome pass);
// a transparent texel when there are none.
@group(1) @binding(2) var dome_layers_tex: texture_2d<f32>;

// ── Flux on the output ─────────────────────────────────────────────────────
// The phone app's Flux effect (src/lib/mobile/studio/flux.ts), line for line,
// so a look built on the phone is the look on the wall. It resamples the
// finished picture, which is why it lives in the output stage.
fn flux_has(bit: u32) -> bool {
  return ((u32(max(u.flux1.w, 0.0) + 0.5) >> bit) & 1u) == 1u;
}
fn flux_rot(a: f32) -> mat2x2<f32> {
  return mat2x2<f32>(vec2<f32>(cos(a), -sin(a)), vec2<f32>(sin(a), cos(a)));
}
/// The screen box Flux is playing in for this pixel; see flux_apply.
var<private> flux_box: vec4<f32>;
/// A screen's group tag (0 = none) and its box with the tag taken out.
fn flux_tag(r: vec4<f32>) -> f32 { return floor(max(r.x, 0.0) * 0.5); }
fn flux_untag(r: vec4<f32>) -> vec4<f32> { return vec4<f32>(r.x - flux_tag(r) * 2.0, r.yzw); }
/// The box Flux plays in for this pixel: the whole frame when there are no
/// screens, the screen's own box, or the box around every screen of its
/// group (one picture across the group). x0 < 0 when the pixel lies outside
/// every screen, so the gaps between screens stay as they are.
fn flux_region(uv: vec2<f32>) -> vec4<f32> {
  let count = i32(u.flux1.z + 0.5);
  if (count <= 0) { return vec4<f32>(0.0, 0.0, 1.0, 1.0); }
  for (var i = 0; i < 16; i = i + 1) {
    if (i >= count) { break; }
    let r = flux_untag(u.flux_regions[i]);
    if (uv.x >= r.x && uv.x <= r.z && uv.y >= r.y && uv.y <= r.w) {
      let tag = flux_tag(u.flux_regions[i]);
      if (tag < 0.5) { return r; }
      var frame = r;
      for (var j = 0; j < 16; j = j + 1) {
        if (j >= count) { break; }
        if (flux_tag(u.flux_regions[j]) != tag) { continue; }
        let o = flux_untag(u.flux_regions[j]);
        frame = vec4<f32>(min(frame.xy, o.xy), max(frame.zw, o.zw));
      }
      return frame;
    }
  }
  return vec4<f32>(-1.0);
}
/// The picture at `q`, in the current screen's own 0..1 space, mirrored past
/// its edges so an effect never pulls in a neighbouring screen.
fn flux_tap(q: vec2<f32>) -> vec3<f32> {
  let m = q - 2.0 * floor(q / 2.0);
  let w = vec2<f32>(1.0) - abs(m - vec2<f32>(1.0));
  let c = flux_box.xy + w * (flux_box.zw - flux_box.xy);
  return textureSampleLevel(creative_master, creative_sampler, vec2<f32>(c.x, 1.0 - c.y), 0.0).rgb;
}
/// Glitch band hash. `tick` grows with the clock, and sin() of a huge
/// argument keeps no fraction in f32 and differs per GPU (the bands freeze or
/// pattern after hours of uptime). Below |argument| 32768 the old sin hash is
/// kept bit-for-bit, so the look is unchanged; above it an integer hash keyed
/// on the band and tick takes over.
fn flux_glitch_hash(band: f32, tick: f32) -> f32 {
  let a = band * 91.7 + tick * 13.3;
  let k = edge_hash_u(bitcast<u32>(i32(band)) ^ edge_hash_u(bitcast<u32>(i32(tick))));
  return select(f32(k >> 8u) * (1.0 / 16777216.0), fract(sin(a) * 43758.5), abs(a) < 32768.0);
}
fn flux_apply(dry: vec3<f32>, uv_frame: vec2<f32>) -> vec3<f32> {
  // Each screen plays Flux in its own space, so a Fold or Tile repeats
  // inside every screen instead of across the whole stage.
  flux_box = flux_region(uv_frame);
  if (flux_box.x < -0.5) { return dry; }
  let box_size = max(flux_box.zw - flux_box.xy, vec2<f32>(1e-4));
  let uv_in = (uv_frame - flux_box.xy) / box_size;
  let PI = 3.14159265;
  let TAU = 6.2831853;
  let x = u.flux0.x * 2.0 - 1.0;
  let energy = u.flux0.z;
  let y = clamp(u.flux0.y + energy * 0.35, 0.0, 1.3);
  let sync = clamp(u.flux1.x, 0.0, 1.0);
  let beat = u.clock.x;
  let clock = mix(u.time * 0.7, beat * 1.5707963, sync);
  let pulse = mix(1.0, 0.75 + 0.25 * cos(beat * TAU), sync);
  let warp = flux_has(0u); let fold = flux_has(1u); let prism = flux_has(2u); let echo = flux_has(3u);
  let solar = flux_has(4u); let slice = flux_has(5u); let tile = flux_has(6u); let tunnel = flux_has(7u);
  let pixel = flux_has(8u); let glitch = flux_has(9u); let ink = flux_has(10u); let throb = flux_has(11u);
  let warp_f = select(0.0, 1.0, warp); let prism_f = select(0.0, 1.0, prism);
  let echo_f = select(0.0, 1.0, echo); let fold_f = select(0.0, 1.0, fold);
  var p = uv_in - vec2<f32>(0.5);
  var radius = length(p);
  if (tile) {
    let n = 2.0 + floor(y * 5.0);
    p = fract((p + vec2<f32>(0.5)) * n + vec2<f32>(x * 0.5, 0.0)) - vec2<f32>(0.5);
    radius = length(p);
  }
  if (fold) {
    let sectors = 3.0 + floor(y * 9.0);
    var a = atan2(p.y, p.x) + x * PI + warp_f * radius * (y * 9.0);
    let sector = 2.0 * PI / sectors;
    let wrapped = a + sector * 0.5;
    a = abs(wrapped - sector * floor(wrapped / sector) - sector * 0.5);
    p = vec2<f32>(cos(a), sin(a)) * radius;
  }
  if (warp) {
    p = flux_rot(x * radius * 5.0 + y * sin(clock) * 0.25) * p;
    p += vec2<f32>(sin(p.y * (5.0 + y * 18.0) + clock), cos(p.x * (6.0 + y * 15.0) - clock)) * (0.015 + y * 0.14) * pulse;
  }
  if (slice) {
    let bands = 5.0 + floor(y * 28.0);
    let row = floor((p.y + 0.5) * bands);
    p.x += sin(row * 2.399 + floor(clock * 3.0)) * (0.015 + y * 0.22) * x;
    p.y += prism_f * sin(p.x * 15.0 + clock) * y * 0.05;
  }
  p = flux_rot(x * 0.35 + energy * sin(clock) * 0.4) * p / (1.0 + y * 0.65 + energy * 0.5);
  var uv = p + vec2<f32>(0.5);
  if (pixel) {
    let rows = 150.0 - min(y, 1.0) * 138.0;
    let cells = vec2<f32>(rows * (u.resolution.x * box_size.x) / max(u.resolution.y * box_size.y, 1.0), rows);
    uv = (floor(uv * cells) + vec2<f32>(0.5)) / cells;
  }
  var wet = flux_tap(uv);
  if (tunnel) {
    var acc = wet;
    var total = 1.0;
    for (var i = 1; i < 8; i = i + 1) {
      let f = f32(i) / 8.0;
      let w = 1.0 - f;
      acc += flux_tap((flux_rot(x * f * 0.6) * (uv - vec2<f32>(0.5))) * (1.0 - f * (0.08 + min(y, 1.0) * 0.5)) + vec2<f32>(0.5)) * w;
      total += w;
    }
    wet = acc / total;
  }
  if (glitch) {
    let tick = floor(clock * 8.0);
    let band = floor(uv_in.y * (6.0 + y * 30.0));
    let h = flux_glitch_hash(band, tick);
    let on = step(1.0 - (0.15 + min(y, 1.0) * 0.5), h);
    let g = vec2<f32>((h - 0.5) * (0.05 + y * 0.3) * on, 0.0);
    let split = vec2<f32>(0.006 + 0.01 * abs(x), 0.0);
    wet = vec3<f32>(flux_tap(uv + g + split).r, flux_tap(uv + g).g, flux_tap(uv + g - split).b);
  }
  if (echo) {
    let d = vec2<f32>(x * 0.16, (y - 0.5) * 0.2);
    let a = flux_tap((flux_rot(fold_f * x * 0.25) * p) * (1.0 + y * 0.4) + vec2<f32>(0.5) + d);
    let b = flux_tap(p * (1.0 + y * 0.8) + vec2<f32>(0.5) - d);
    wet = wet * 0.5 + a * 0.3 + b * 0.2;
  }
  if (prism) {
    let d = (normalize(p + vec2<f32>(0.0001)) * (0.003 + y * 0.035) + vec2<f32>(x * 0.012, 0.0)) * (1.0 + warp_f * y * 2.0 + echo_f * y);
    wet.r = flux_tap(uv + d).r;
    wet.b = flux_tap(uv - d).b;
    wet = mix(wet, wet.gbr, 0.2 * y);
  }
  if (solar) {
    let l = dot(wet, vec3<f32>(0.299, 0.587, 0.114));
    let pal = vec3<f32>(0.5) + 0.5 * cos(TAU * (vec3<f32>(0.0, 0.33, 0.67) + vec3<f32>(l * (1.0 + y * 3.0) + x * 0.5 + prism_f * radius * 2.0)));
    wet = mix(wet, pal * (0.25 + 0.75 * l), 0.45 + 0.55 * y);
  }
  if (ink) {
    let l = dot(wet, vec3<f32>(0.299, 0.587, 0.114));
    let steps = 2.0 + floor((1.0 - min(y, 1.0)) * 5.0);
    let q = floor(l * steps + 0.5) / steps;
    let tint = vec3<f32>(0.5) + 0.5 * cos(TAU * (vec3<f32>(0.0, 0.33, 0.67) + vec3<f32>(x * 0.5 + 0.6)));
    wet = mix(vec3<f32>(q), q * tint * 1.6, 0.6);
  }
  if (throb) {
    let ph = mix(u.time * (0.5 + min(y, 1.0)), beat, sync);
    let swell = pow(0.5 + 0.5 * cos(ph * TAU), 1.0 + y * 5.0);
    wet *= mix(0.3, 1.15, swell);
  }
  wet = clamp(wet, vec3<f32>(0.0), vec3<f32>(1.0));
  var blended = wet;
  let mode = u.flux1.y;
  if (mode > 5.5) { blended = mix(2.0 * dry * wet, vec3<f32>(1.0) - 2.0 * (vec3<f32>(1.0) - dry) * (vec3<f32>(1.0) - wet), step(vec3<f32>(0.5), dry)); }
  else if (mode > 4.5) { blended = max(dry, wet); }
  else if (mode > 3.5) { blended = abs(dry - wet); }
  else if (mode > 2.5) { blended = dry * wet; }
  else if (mode > 1.5) { blended = vec3<f32>(1.0) - (vec3<f32>(1.0) - dry) * (vec3<f32>(1.0) - wet); }
  else if (mode > 0.5) { blended = dry + wet; }
  return mix(dry, clamp(blended, vec3<f32>(0.0), vec3<f32>(1.0)), clamp(u.flux0.w, 0.0, 1.0));
}

/// The view from inside the dome, for the editor's Inside view: an eye
/// looking at azimuth dview.y, elevation dview.z (vertical field dview.w as
/// a tangent) sees the canvas as the dome output wraps it, the layers
/// placed on the dome and the grid. The eye sits at the dome's centre, or
/// pulled back toward the back of the room (dview1.x, along the look), at
/// a seated height when the room is drawn (dview1.y): a floor with rows of
/// seats and a console, the wall under the dome's edge with a cove light,
/// all lit by what the dome shows. In dome coordinates, so the dome's turn
/// and offset (projector alignment) don't move it, while tilt, which moves
/// the content, does.
const DOME_ROOM_FLOOR: f32 = 0.32;

fn dome_inside_view(uv_in: vec2<f32>, aspect: f32, canvas_aspect: f32) -> vec3<f32> {
  let yaw = u.dview.y;
  let pitch = u.dview.z;
  let t = max(u.dview.w, 0.01);
  let room = u.dview1.y > 0.5;
  let forward = vec3<f32>(cos(pitch) * sin(yaw), -cos(pitch) * cos(yaw), sin(pitch));
  let right = vec3<f32>(cos(yaw), sin(yaw), 0.0);
  let up = cross(forward, right);
  let ndc = uv_in * 2.0 - vec2<f32>(1.0);
  let dir = normalize(forward + right * ndc.x * t * aspect + up * ndc.y * t);
  let px = 2.0 * t / max(u.resolution.y, 1.0);
  // The eye: pulled back behind the look, and at a seated height in the room.
  let flat_back = vec2<f32>(-sin(yaw), cos(yaw));
  let eye = vec3<f32>(flat_back * clamp(u.dview1.x, 0.0, 1.0) * 0.82, select(0.0, -0.14, room));
  // Leaving the dome's sphere from inside it.
  let b = dot(eye, dir);
  let c = dot(eye, eye) - 1.0;
  let ts = -b + sqrt(max(b * b - c, 0.0));
  let hit = eye + dir * ts;
  if (hit.z >= 0.0) {
    let content = dome_content(normalize(hit), px / max(ts, 0.05), canvas_aspect);
    // Past the content's edge (a dome angle under 180, a truncated rim): the bare shell.
    let shell = select(vec3<f32>(0.02), vec3<f32>(0.03) + dome_room_light() * 0.08, room);
    return mix(shell, content.rgb, content.a);
  }
  if (!room) {
    // A dim floor, lighter towards the horizon, so the view keeps its bearings.
    return vec3<f32>(mix(0.012, 0.05, smoothstep(-0.6, 0.0, dir.z)));
  }
  let light = dome_room_light();
  // The wall under the dome's edge: a cylinder of the dome's radius.
  let a2 = max(dot(dir.xy, dir.xy), 1e-6);
  let b2 = dot(eye.xy, dir.xy);
  let c2 = dot(eye.xy, eye.xy) - 1.0;
  let tw = (-b2 + sqrt(max(b2 * b2 - a2 * c2, 0.0))) / a2;
  var tf = 1e9;
  if (dir.z < -1e-5) { tf = (-DOME_ROOM_FLOOR - eye.z) / dir.z; }
  if (tf < tw) {
    return dome_room_floor((eye + dir * tf).xy, tf * px, light);
  }
  let wz = eye.z + dir.z * tw;
  // Darker toward the floor; the cove, a strip of light just under the edge.
  var wall = vec3<f32>(0.022) + light * mix(0.06, 0.16, smoothstep(-DOME_ROOM_FLOOR, 0.0, wz));
  let fw = max(tw * px, 0.002);
  let cove = smoothstep(-0.03 - fw, -0.03 + fw, wz) * (1.0 - smoothstep(-0.012 - fw, -0.012 + fw, wz));
  wall = wall + vec3<f32>(0.10, 0.11, 0.13) * cove;
  // The rim: a thin dark line where the wall meets the dome.
  wall = wall * mix(1.0, 0.4, smoothstep(-0.006 - fw, 0.0, wz));
  return wall;
}

/// The light the dome throws into the room: what it shows straight up and
/// halfway down the front, back and sides, averaged.
fn dome_room_light() -> vec3<f32> {
  let k = 0.70710678;
  var sum = dome_content(vec3<f32>(0.0, 0.0, 1.0), 0.01, 1.0);
  sum = sum + dome_content(vec3<f32>(0.0, -k, k), 0.01, 1.0);
  sum = sum + dome_content(vec3<f32>(0.0, k, k), 0.01, 1.0);
  sum = sum + dome_content(vec3<f32>(k, 0.0, k), 0.01, 1.0);
  sum = sum + dome_content(vec3<f32>(-k, 0.0, k), 0.01, 1.0);
  return sum.rgb * 0.2;
}

/// The floor at `p` (dome radii, front toward -y): rows of seats facing the
/// front with an aisle down the middle, the console at the centre, carpet
/// between, lit by the dome. `fp` is about one pixel's footprint there.
fn dome_room_floor(p: vec2<f32>, fp: f32, light: vec3<f32>) -> vec3<f32> {
  var col = vec3<f32>(0.03, 0.03, 0.035) + light * 0.16;
  let r = length(p);
  // Rows curve round a point well in front, as planetarium seating faces
  // the front, from just in front of the centre to near the back wall; an
  // aisle down the middle.
  let focus = vec2<f32>(0.0, -1.6);
  let q = p - focus;
  let dist = length(q);
  let row_h = 0.11;
  let seat_w = 0.075;
  let rows = (dist - 1.25) / row_h;
  let along = atan2(q.x, q.y) * dist;
  let in_rows = step(0.0, rows) * step(rows, 13.0) * step(0.07, abs(along)) * step(r, 0.9) * step(0.15, r);
  if (in_rows > 0.5) {
    let cell = vec2<f32>(fract(along / seat_w) - 0.5, fract(rows) - 0.5);
    let w = max(fp / seat_w, 0.03);
    let box = abs(cell) - vec2<f32>(0.33, 0.24);
    let d = length(max(box, vec2<f32>(0.0))) + min(max(box.x, box.y), 0.0) - 0.1;
    let seat = 1.0 - smoothstep(-w, w, d);
    // The seat back: a lighter edge on the side away from the front.
    let back = seat * smoothstep(0.05, 0.3, cell.y);
    col = mix(col, vec3<f32>(0.05, 0.05, 0.06) + light * 0.3, seat);
    col = col + (vec3<f32>(0.03) + light * 0.16) * back;
  }
  // The console at the centre.
  let cw = max(fp, 0.004);
  let console = 1.0 - smoothstep(0.07 - cw, 0.07 + cw, r);
  col = mix(col, vec3<f32>(0.06, 0.065, 0.075) + light * 0.25, console);
  // Darker toward the wall.
  return col * mix(1.0, 0.55, smoothstep(0.6, 1.0, r));
}

/// What the dome shows in a direction from its center (z to the zenith):
/// the canvas as the dome output wraps it, the layers placed on the dome
/// and the grid, in `rgb`; in `a`, how much of it is dome (0 past its edge).
/// `px_angle` is about one pixel of whoever looks, as an angle.
fn dome_content(dir: vec3<f32>, px_angle: f32, canvas_aspect: f32) -> vec4<f32> {
  let theta = acos(clamp(dir.z, -1.0, 1.0));
  let r = dome_lens_radius(theta, u.dome0.y, u.dome0.z);
  let phi = atan2(dir.y, dir.x);
  let m = vec2<f32>(cos(phi), sin(phi)) * r;
  let truncation = u.dome2.x;
  let on_dome = step(theta, u.dome0.z * 0.5) * step(r, truncation);
  let seen = dome_canvas_seen(dir, m * 0.5 + vec2<f32>(0.5), canvas_aspect, px_angle);
  var rgb = dome_canvas_sample(seen.xy) * seen.z;
  if (u.dlayer.x > 0.5) {
    let placed = textureSampleLevel(dome_layers_tex, creative_sampler, vec2<f32>(m.x * 0.5 + 0.5, 0.5 - m.y * 0.5), 0.0);
    rgb = rgb * (1.0 - placed.a) + placed.rgb;
  }
  if (u.dome4.y > 0.001) {
    let grid = dome_grid_at(m);
    rgb = mix(rgb, grid.rgb, grid.a * clamp(u.dome4.y, 0.0, 1.0));
  }
  let fade = smoothstep(truncation, truncation - 0.05, r);
  return vec4<f32>(rgb, on_dome * fade);
}

/// How much a rig projector `k` contributes at dome point `dir`: 0 outside
/// its frame, rising to 1 a blend width (in half frames) in from its edge.
fn dome_projector_reach(k: i32, dir: vec3<f32>, width: f32) -> f32 {
  let base = k * 4;
  let pos = u.dprojs[base].xyz;
  let v = dir - pos;
  let z = dot(v, u.dprojs[base + 3].xyz);
  if (z <= 0.0001) { return 0.0; }
  let x = dot(v, u.dprojs[base + 1].xyz) / z / max(u.dprojs[base].w, 0.0001);
  let y = (dot(v, u.dprojs[base + 2].xyz) / z - u.dprojs[base + 2].w) / max(u.dprojs[base + 1].w, 0.0001);
  let edge = min(1.0 - abs(x), 1.0 - abs(y));
  return smoothstep(0.0, max(width, 0.001), edge);
}

/// This Screen as one projector of a dome rig: each pixel is a ray from
/// the projector's lens, traced to where it meets the dome; the dome shows
/// what is there (dome_content), and where projectors overlap each takes
/// its share of the light, more the further it is from its own edge, with
/// the blend gamma undone so the shares add up on the dome.
fn dome_projector_view(uv_in: vec2<f32>, canvas_aspect: f32) -> vec3<f32> {
  let me = i32(floor(u.dproj0.y + 0.5));
  let base = me * 4;
  let pos = u.dprojs[base].xyz;
  let tan_x = u.dprojs[base].w;
  let tan_y = u.dprojs[base + 1].w;
  let ndc = uv_in * 2.0 - vec2<f32>(1.0);
  let ray = normalize(u.dprojs[base + 3].xyz + u.dprojs[base + 1].xyz * ndc.x * tan_x
    + u.dprojs[base + 2].xyz * (ndc.y * tan_y + u.dprojs[base + 2].w));
  // Leaving the dome's sphere from inside it.
  let b = dot(pos, ray);
  let c = dot(pos, pos) - 1.0;
  let disc = b * b - c;
  if (disc < 0.0) { return vec3<f32>(0.0); }
  let dir = normalize(pos + ray * (-b + sqrt(disc)));
  let px_angle = 2.0 * tan_y / max(u.resolution.y, 1.0);
  let content = dome_content(dir, px_angle, canvas_aspect);
  let count = i32(floor(u.dproj0.z + 0.5));
  var total = 0.0;
  var mine = 0.0;
  for (var k = 0; k < 8; k = k + 1) {
    if (k >= count) { break; }
    let reach = dome_projector_reach(k, dir, u.dproj0.w);
    total = total + reach;
    if (k == me) { mine = reach; }
  }
  let share = select(1.0, mine / total, total > 0.0001);
  return content.rgb * content.a * pow(share, 1.0 / max(u.dproj1.x, 0.1));
}

@fragment
fn fs_output(in: VertexOut) -> @location(0) vec4<f32> {
  // Blackout is independent of every creative operation and calibration.
  if (u.output_gate <= 0.0) { return vec4<f32>(0.0, 0.0, 0.0, 1.0); }
  let aspect = max(0.01, u.resolution.x / max(1.0, u.resolution.y));
  let source = output_source_uv(in.uv);
  var uv = source.xy;
  var mask = source.z;
  let master_dims = vec2<f32>(textureDimensions(creative_master));
  if (u.dview.x > 0.5) {
    let inside = dome_inside_view(in.uv, aspect, master_dims.x / max(master_dims.y, 1.0));
    return vec4<f32>(clamp(inside * u.output_gate, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
  }
  if (u.dproj0.x > 0.5) {
    let projected = output_color_grade(dome_projector_view(in.uv, master_dims.x / max(master_dims.y, 1.0)));
    return vec4<f32>(clamp(projected * u.output_gate, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
  }
  var canvas_cover = 1.0;
  if (u.dome0.x > 0.5) {
    let domed = dome_source_uv(uv, aspect, master_dims.x / max(master_dims.y, 1.0));
    uv = domed.xy;
    canvas_cover = domed.z;
    mask *= domed.w;
  }
  // dome_seam is zero unless the dome's panorama seam is being blended here.
  var color = dome_canvas_sample(uv);
  if (u.flux0.w > 0.0005) { color = flux_apply(color, uv); }
  // Where a panorama or flat view runs out the canvas is black, but layers
  // placed on the dome still draw there.
  color = color * canvas_cover;
  if (u.dome0.x > 0.5 && u.dlayer.x > 0.5) {
    // Layers placed on the dome, drawn straight into dome space by
    // fs_main's dome pass (premultiplied), over everything else.
    let m = dome_picture_point(source.xy, aspect);
    let placed = textureSampleLevel(dome_layers_tex, creative_sampler, vec2<f32>(m.x * 0.5 + 0.5, 0.5 - m.y * 0.5), 0.0);
    let on = step(length(m), 1.0);
    color = color * (1.0 - placed.a * on) + placed.rgb * on;
  }
  // Screen alignment aids replace the picture and skip the grade, overlap
  // fade and masks: 7 = numbered grid in composition space (through this
  // Screen's crop, warp and projector corners), 8 = identify.
  let aid = screen_alignment_aid(in.uv, uv, master_dims, mask);
  if (aid.a > 0.5) { return vec4<f32>(aid.rgb * u.output_gate, 1.0); }
  color = apply_test_pattern(color, in.uv, aspect);
  if (u.dome0.x > 0.5 && u.dome4.y > 0.001) {
    let grid = dome_grid(source.xy, aspect);
    color = mix(color, grid.rgb, grid.a * clamp(u.dome4.y, 0.0, 1.0));
  }
  if (u.dome2.z > 0.5) {
    color = slice_output_grade(color, in.uv) * mask * screen_mask_alpha(screen_content_uv(in.uv));
  } else {
    color = output_color_grade(color) * mask * edge_blend_alpha(in.uv);
  }
  return vec4<f32>(clamp(color * u.output_gate, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}
