/**
 * The Apparition authoring kit: the contract on one page plus the two
 * reference bundles, for pasting into any chat model, and the system
 * prompt of the in-app generator. Kept in step with prelude.wgsl and
 * schema.ts; starterKit.test.ts checks the names it promises exist.
 */
import haloManifest from './samples/halo-choir/manifest.json?raw';
import haloMesh from './samples/halo-choir/mesh.wgsl?raw';
import brickManifest from './samples/brick-tide/manifest.json?raw';
import brickMesh from './samples/brick-tide/mesh.wgsl?raw';
import brickField from './samples/brick-tide/field.wgsl?raw';

export const SAMPLE_FILES = {
  'halo-choir': { manifest: haloManifest, mesh: haloMesh, field: '' },
  'brick-tide': { manifest: brickManifest, mesh: brickMesh, field: brickField },
} as const;

export const APPARITION_CONTRACT = `# Apparition system (.apparition) — authoring contract

An Apparition system is a real-time 3D sculpture rendered by Ghost Arcade's native GPU engine at 60 FPS (physically based lighting, shadows, haze, depth of field, bloom). You write a small WGSL compute function that places geometry; the engine does the lighting, meshing and camera. Units are meters. The stage floor is y = 0, the sculpture usually sits around (0, 0.9, 0) and should stay within about 1.5 m of it.

A bundle is three files:
- manifest.json: metadata, controls, meshes, materials, optional glass core, motion, stage.
- mesh.wgsl: your kernel functions.
- field.wgsl (optional): an SDF your kernels can use.

## mesh.wgsl

Write plain WGSL functions only. Never declare bindings, entry points (@compute), workgroup variables, storage or uniform buffers. The engine prepends a prelude and calls your function once per point.

Strip meshes (tubes, cables, foil ribbons, petals): define
  fn weave(strip: u32, u: f32) -> Strand
It is called for every strip index (0 .. u.stripCount-1) and every row u from 0.0 (root) to 1.0 (tip). Return:
  struct Strand { position: vec3f, radius: f32, emission: vec3f, flatness: f32 }
  - radius in meters (a cable is 0.001..0.01; keep it under 0.05)
  - emission: glow color 0..1 (multiplied by the mesh's material glow)
  - flatness: 0 = round tube, 1 = flat foil ribbon
The engine builds the cross-section and normals from consecutive rows, so make positions vary smoothly with u.

Block meshes (bricks, tiles, louvers, shards): define
  fn block(index: u32) -> Block
  struct Block { center: vec3f, size: vec3f, rotation: vec3f, emission: vec3f }
  - size is the full width, height and depth in meters; rotation is radians about x, y, z
  - a block with size 0 is invisible

The kernel's inputs, all in the uniform \`u\`:
  u.time (seconds), u.dt, u.phase (time scaled by the motion speed: use it for animation),
  u.strain (0..1 pressure with slow release), u.released (0..1 fracture with memory), u.regrowth,
  u.meshIndex (which mesh of the bundle), u.stripCount (strips or blocks drawn), u.steps, u.lanes,
  u.audio = (level, bass, mid, high) 0..1, u.transients = (kick, snare, beatPhase, bpm),
  u.core (the glass core's state), u.conduct[4] (touch fingers: xyz, strength), u.params[16].

Controls: the manifest's controls, in order, are param(0) .. param(15). Slider value, toggle 0/1 and select option index are in param(i); a color control is linear RGB in paramColor(i).

Helpers you may call (do not redefine them): param(i), paramColor(i), kick(), snare(), hashU(n: u32) -> 0..1, hash11(x), hash31(p), noise3(p) -> -1..1, curl3(p) -> vec3f, rotX/rotY/rotZ(v, angle), rot3(v, angles), smin(a, b, k), packColor(rgb), glassField(p), apparitionField(p, u.core), fieldNormal(p), anchorToField(p). Constants PI and TAU.

Rules the validator enforces:
- Loops: only \`for\` loops counting to a number written in the code, e.g. \`for (var i = 0; i < 16; i++)\`. Each loop at most 256 iterations; nested loops at most 4096 iterations per point. No \`while\` or \`loop\`.
- No names starting with apparition_, no redefining helpers, no @attributes, no atomics or textures.
- WGSL is strict: write float literals with a decimal point (1.0 not 1) when mixing with f32, convert u32 to f32 with f32(x), no implicit conversions, \`let\` is immutable and \`var\` is mutable, vector constructors are vec3f(...).

## field.wgsl (optional)

  fn apparitionField(v: vec3f, core: vec4f) -> f32
A signed distance (negative inside). Without field.wgsl it is the glass core (glassField). fieldNormal(p) and anchorToField(p) use it, so strands can root on a surface and blocks can be pushed away from a shape.

## manifest.json

The // notes below explain fields; the real file is plain JSON with no comments.

{
  "schemaVersion": 1,
  "id": "lowercase-dashed-id",
  "label": "Display Name",
  "author": "", "description": "One sentence.", "category": "Sculpture", "tags": [],
  "meshes": [  // one or two
    { "name": "Strands", "kind": "strip", "maxStrips": 160, "steps": 96, "lanes": 9, "count": "<slider key or number>", "castsShadow": true,
      "material": { "albedo": [0.7,0.72,0.75], "metallic": 1, "roughness": 0.1, "clearcoat": 0.3, "glow": 4 } },
    { "name": "Tiles", "kind": "blocks", "maxStrips": 400, "count": 300, "material": { ... } }
  ],
  "glass": { "enabled": true, "core": "lattice" | "blobs" | "fold", "ior": 1.49, "dispersion": 0.016, "frost": 0.035 },   // optional refractive glass core at (0, 0.8, 0), radius ~0.6
  "motion": { "speed": 1, "pressure": 0.3, "fracture": 0.3, "memory": 0.5, "regrowth": 0.5 },
  "controls": [   // at most 16; slider | toggle | select | color
    { "kind": "slider", "group": "Shape", "key": "twist", "label": "Twist", "min": 0, "max": 4, "step": 0.01, "default": 1.5 },
    { "kind": "toggle", "group": "Shape", "key": "mirror", "label": "Mirror", "default": false },
    { "kind": "select", "group": "Shape", "key": "mode", "label": "Mode", "default": "a", "options": [{ "value": "a", "label": "A" }, { "value": "b", "label": "B" }] },
    { "kind": "color", "group": "Color", "key": "tint", "label": "Glow", "default": [255, 160, 60] }
  ],
  "looks": [ { "id": "warm", "label": "Warm", "params": { "tint": [255, 120, 30] } } ],
  "stage": { "camera": { "orbit": 0.2, "distance": 3.3, "height": 0.25, "target": [0, 0.85, 0], "lens": 50, "focus": 3.2, "fStop": 3.2 },
             "lights": [ { "position": [-2, 3.9, 1.4], "color": [1, 0.94, 0.83], "intensity": 1100 } ],
             "fog": { "density": 0.012 }, "optics": { "bloom": 0.04, "exposure": 1 } }
}
Any material, glass or motion number may instead be "$key" to follow a control (a color control gives linear RGB). Limits: strips x (steps+1) x lanes + blocks x 24 <= 400000 vertices; steps <= 192; lanes 3..33. Control keys orbit, lens, focus, aperture, haze, bloom, exposure and cameraRoll are reserved for the stage.

## Making it look good
- Metal is metallic 1 with low roughness; let emission be sparse (a traveling pulse, the tips) so lights and reflections do the work.
- Drive motion from u.phase, and react to music with u.audio.y (bass) and kick(); keep it musical, not jittery.
- Use hashU(strip) for per-strand variety and curl3 for organic flow; taper radii toward the tips.
`;

/** The contract plus both reference bundles: what the "Copy starter kit" button copies. */
export function starterKitText(): string {
  const block = (name: string, lang: string, text: string) => `\n### ${name}\n\`\`\`${lang}\n${text.trim()}\n\`\`\`\n`;
  return `${APPARITION_CONTRACT}
## Reference 1: Halo Choir (strip ribbons + mirror blocks around a glass core)
${block('manifest.json', 'json', haloManifest)}${block('mesh.wgsl', 'wgsl', haloMesh)}
## Reference 2: Brick Tide (a block wall with a field.wgsl)
${block('manifest.json', 'json', brickManifest)}${block('mesh.wgsl', 'wgsl', brickMesh)}${block('field.wgsl', 'wgsl', brickField)}
## Your answer
Reply with the bundle as fenced code blocks, in this order: \`\`\`json (manifest.json), \`\`\`wgsl (mesh.wgsl), and only if you use one, a second \`\`\`wgsl block that defines apparitionField (field.wgsl).
`;
}
