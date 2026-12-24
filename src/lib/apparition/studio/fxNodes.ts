/**
 * Atmosphere & Feedback blocks and the Custom Magic block.
 *
 * Picture blocks pass a texture from one to the next and into the Output's
 * Picture effects input: the first block of the chain reads the finished
 * scene. Feedback keeps its own last frame, so trails, tunnels and echoes
 * need no loop in the graph. A Live picture (another layer's frame) or the
 * music's spectrum can ride into any of them as their second picture.
 *
 * Custom Magic is one block for your own WGSL, in three modes:
 * - 2D effect: `fn fx(uv: vec2f) -> vec4f` with src, prev, pic, fft, wave,
 *   sig and the sliders a..f as P(0)..P(5);
 * - 3D shape: a signed distance body over `p` returning f32, drawn as a lit
 *   surface by the SDF surface block (wire its Shape output there);
 * - Surface: a shading body over p, n, uv and glow returning the vertex glow.
 * Its code is checked like every kernel; a broken edit keeps the last good one.
 */
import type { EmitContext, NodeDef, ParamDef, PortDef } from './nodes';
import { blueprintCage3d, blueprintHud } from './blueprintHud';

const num = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({ key, label, kind: 'number', min, max, step, default: def });
const select = (key: string, label: string, options: Array<[string, string]>, def?: string): ParamDef => ({ key, label, kind: 'select', default: def ?? options[0][0], options: options.map(([value, l]) => ({ value, label: l })) });
const TEX_IN: PortDef = { key: 'in', label: 'Picture', type: 'texture' };
const PIC_IN: PortDef = { key: 'picture', label: 'Second picture', type: 'texture' };
const TEX_OUT: PortDef = { key: 'out', label: 'Picture', type: 'texture' };
const MIX = num('mix', 'Mix', 0, 1, 1);

const SLIDERS = ['a', 'b', 'c', 'd', 'e', 'f'];
const sliderParams = (c: EmitContext) => SLIDERS.map((k) => c.s(k));
const preamble = (c: EmitContext) => SLIDERS.map((k) => `let ${k} = ${c.n(k)};`).join(' ');

export const DEFAULT_FX = `// Turing patterns that grow out of the picture's bright parts and bloom on D.
// The pattern lives in this pass's alpha, so it carries from frame to frame.
fn fx(uv: vec2f) -> vec4f {
    let px = texel() * (1.0 + P(1u) * 2.0);
    let s = prev(uv).a;
    var near = 0.0;
    var far = 0.0;
    for (var i = 0; i < 8; i++) {
        let d = vec2f(cos(f32(i) * TAU / 8.0), sin(f32(i) * TAU / 8.0));
        near += prev(uv + d * px * 1.5).a;
        far += prev(uv + d * px * 5.0).a;
    }
    let seed = smoothstep(0.3, 0.9, luma(src(uv).rgb)) * (0.1 + P(3u));
    // Grows where there is pattern nearby or light to seed it; fades where neither.
    let alive = smoothstep(0.02, 0.2, near);
    var b = clamp(s + sign(near - far) * 0.04 * (0.5 + P(0u)) * alive + seed * 0.08 - 0.004 + (hash21(uv * u.res + u.time) - 0.5) * 0.01 * alive, 0.0, 1.0);
    if (u.frame < 3.0) { b = 0.0; }
    let ink = hueRotate(vec3f(1.0, 0.42, 0.18), P(2u) * TAU) * b * 1.6;
    return vec4f(mix(src(uv).rgb, ink, 0.55 * b), b);
}`;
export const DEFAULT_SDF = `// A gyroid shell knotted with the music.
let q = p - vec3f(0.0, 0.9, 0.0);
let g = dot(sin(q * (4.0 + a * 4.0) + u.time * 0.3), cos(q.zxy * (4.0 + a * 4.0))) / (6.0 + a * 4.0);
let shell = abs(length(q) - 0.65 - 0.08 * b) - 0.03;
return max(shell, abs(g) - 0.02 - 0.03 * c);`;
export const DEFAULT_SURFACE = `// Bands of light flowing along the surface.
let flow = fract(uv.y * (2.0 + a * 8.0) - u.time * 0.4);
return glow + vec3f(0.2, 0.6, 1.0) * smoothstep(0.92, 1.0, flow) * (0.5 + b);`;

export const DEFAULT_SPAWN = `// Born in a loose shell around the centre.
let r = 0.4 + 0.5 * hashU(i * 3u);
let a0 = hashU(i * 7u + 1u) * TAU;
let z0 = hashU(i * 11u + 2u) * 2.0 - 1.0;
let dir = vec3f(sqrt(1.0 - z0 * z0) * cos(a0), z0, sqrt(1.0 - z0 * z0) * sin(a0));
return Particle(vec3f(0.0, 1.0, 0.0) + dir * r, 1.0, cross(dir, vec3f(0.0, 1.0, 0.0)) * 0.4, 0.02 + 0.03 * hashU(i * 5u), vec3f(0.3, 0.6, 1.0), hashU(i), vec4f(0.0));`;
export const DEFAULT_STEP = `// Boids: keep apart, align, gather, stay near home; the kick scatters them.
var sep = vec3f(0.0);
var ali = vec3f(0.0);
var coh = vec3f(0.0);
var n = 0.0;
for (var k = 0u; k < 48u; k++) {
    let q = peer((i + k * 997u + u.frame * 31u) % max(u.stripCount, 1u));
    let d0 = q.pos - p.pos;
    let r = length(d0);
    if (r > 0.0001 && r < 0.3) {
        sep -= d0 / (r * r) * 0.0015;
        ali += q.vel;
        coh += q.pos;
        n += 1.0;
    }
}
if (n > 0.0) {
    ali = ali / n - p.vel;
    coh = coh / n - p.pos;
}
let home = vec3f(0.0, 1.0, 0.0) - p.pos;
p.vel += (sep * (1.0 + a * 2.0) + ali * 0.06 * (0.5 + b) + coh * 0.03 * (0.5 + c) + home * 0.02) * 60.0 * u.dt;
p.vel += curl3(p.pos * 1.5 + u.time * 0.1) * u.dt * (0.6 + kick() * 6.0 * d);
let sp = length(p.vel);
p.vel = p.vel / max(sp, 1e-4) * clamp(sp, 0.25, 1.4);
p.pos += p.vel * u.dt;
p.color = mix(vec3f(0.15, 0.5, 1.0), vec3f(1.0, 0.45, 0.2), clamp(sp - 0.4, 0.0, 1.0)) * (0.4 + e * 2.0);`;

export const FX_NODES: NodeDef[] = [
  {
    type: 'feedback', label: 'Feedback & trails', family: 'fx',
    description: 'Echoes of the last frames: trails, tunnels and painterly smears. Decay sets how long they last; Zoom and Turn move the echo each frame.',
    inputs: [TEX_IN, PIC_IN], outputs: [TEX_OUT],
    params: [
      num('decay', 'Decay', 0.5, 0.999, 0.93, 0.001), num('zoom', 'Zoom', -2, 2, 0.25), num('turn', 'Turn', -3, 3, 0.15),
      num('drift', 'Liquid drift', 0, 2, 0.3), num('hue', 'Hue shift', -3, 3, 0),
      select('blend', 'Blend', [['0', 'Trails'], ['1', 'Glow'], ['2', 'Paint over']], '0'), MIX,
    ],
    fx: (c) => ({ kind: 'feedback', params: [c.s('decay'), c.s('zoom'), c.s('turn'), c.s('drift'), c.s('hue'), Number(c.v('blend'))], mix: c.s('mix') }),
  },
  {
    type: 'warp', label: 'Warp & displace', family: 'fx',
    description: 'Bends the picture: a liquid warp, a kaleidoscope, a prism split, heat shimmer or glitch slices.',
    inputs: [TEX_IN, PIC_IN], outputs: [TEX_OUT],
    params: [
      select('mode', 'Warp', [['0', 'Liquid'], ['1', 'Kaleidoscope'], ['2', 'Prism split'], ['3', 'Heat shimmer'], ['4', 'Glitch slices']], '0'),
      num('amount', 'Amount', 0, 4, 0.6), num('scale', 'Scale', 0.1, 8, 1), num('speed', 'Speed', 0, 4, 0.5),
      num('segments', 'Mirrors', 2, 16, 6, 1), MIX,
    ],
    fx: (c) => ({ kind: 'warp', params: [Number(c.v('mode')), c.s('amount'), c.s('scale'), c.s('speed'), c.s('segments')], mix: c.s('mix') }),
  },
  blueprintHud,
  blueprintCage3d,
  {
    type: 'livePicture', label: 'Live picture', family: 'fx',
    description: 'Another layer\'s live frame (a video, a camera, any layer) as a second picture for the effects. Name the layer.',
    inputs: [], outputs: [{ key: 'out', label: 'Picture', type: 'texture' }],
    params: [{ key: 'layer', label: 'Layer', kind: 'text', default: '' }],
    picture: (c) => `layer:${String(c.v('layer')).trim().slice(0, 60)}`,
  },
  {
    type: 'spectrumPicture', label: 'Spectrum picture', family: 'fx',
    description: 'The music\'s spectrum (top row) and waveform (bottom row) as a picture for the effects.',
    inputs: [], outputs: [{ key: 'out', label: 'Picture', type: 'texture' }], params: [],
    picture: () => 'fft',
  },
  {
    type: 'sdfSurface', label: 'SDF surface', family: 'form',
    description: 'Draws a field as a solid, lit surface with shadows and reflections: wire an SDF Shape, SDF Combine or a Custom Magic shape into it, then into a Mesh input of the Output.',
    inputs: [{ key: 'field', label: 'Field', type: 'field' }], outputs: [{ key: 'out', label: 'Surface', type: 'geo' }],
    params: [select('detail', 'Detail', [['32', 'Light · 32'], ['48', 'Fine · 48'], ['64', 'Ultra · 64']], '48'), num('extent', 'Size (m)', 0.3, 3, 1.25)],
    shape: (c) => ({ kind: 'sdf', maxStrips: Number(c.v('detail')) || 48, steps: 1, lanes: 1, extent: Number(c.v('extent')) }),
  },
  {
    type: 'customMagic', label: 'Custom Magic', family: 'custom',
    description: 'Your own WGSL. 2D effect: fn fx(uv) over src, prev, pic, fft, wave and sig. 3D shape: a distance over p for the SDF surface. Surface: a glow over p, n, uv. Simulation: spawn and step bodies over a particle that lives on the GPU, read others with peer(j). Sliders a to f can follow any signal.',
    inputs: [TEX_IN, PIC_IN],
    outputs: [{ key: 'out', label: '2D effect', type: 'texture' }, { key: 'field', label: '3D shape', type: 'field' }, { key: 'material', label: 'Surface', type: 'material' }, { key: 'swarm', label: 'Simulation', type: 'blocks' }],
    params: [
      select('mode', 'Mode', [['fx', '2D effect'], ['sdf', '3D shape'], ['surface', 'Surface'], ['sim', 'Simulation']], 'fx'),
      { ...num('count', 'Particles', 100, 100_000, 6000, 100), pin: false },
      ...SLIDERS.map((k, i) => num(k, k.toUpperCase(), 0, 1, [0.5, 0.3, 0.5, 0.5, 0.5, 0.5][i])),
      { key: 'code', label: 'Code', kind: 'code', default: DEFAULT_FX },
      { key: 'sdfCode', label: 'Shape code', kind: 'code', default: DEFAULT_SDF },
      { key: 'surfaceCode', label: 'Surface code', kind: 'code', default: DEFAULT_SURFACE },
      { key: 'spawnCode', label: 'Spawn code', kind: 'code', default: DEFAULT_SPAWN },
      { key: 'stepCode', label: 'Step code', kind: 'code', default: DEFAULT_STEP },
      MIX,
    ],
    fx: (c) => ({ kind: 'custom', params: sliderParams(c), mix: c.s('mix'), code: String(c.v('code')) }),
    field: (c) => `let p = v;\n    ${preamble(c)}\n    ${String(c.v('sdfCode'))}`,
    material: () => ({ albedo: [0.62, 0.64, 0.7], metallic: 0.6, roughness: 0.22, clearcoat: 0.5, glow: 1 }),
    surfaceCode: (c) => `${preamble(c)}\n    ${String(c.v('surfaceCode'))}`,
    shape: (c) => ({ kind: 'sim', maxStrips: Math.round(Math.min(100_000, Math.max(100, Number(c.v('count'))))), steps: 1, lanes: 1 }),
    sim: (c) => ({ spawn: `${preamble(c)}\n    ${String(c.v('spawnCode'))}`, step: `${preamble(c)}\n    ${String(c.v('stepCode'))}` }),
  },
];
