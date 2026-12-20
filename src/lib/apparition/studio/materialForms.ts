import type { NodeDef, ParamDef } from './nodes';
import { DANCER_LIBRARY } from '../../dancer/catalog';

const knob = (key: string, label: string, min: number, max: number, value: number, step = 0.01): ParamDef =>
  ({ key, label, min, max, step, default: value, kind: 'number' });
const color = (key: string, label: string, value: [number, number, number]): ParamDef => ({ key, label, default: value, kind: 'color' });
const speed = knob('speed', 'Speed', -2, 2, 0.52);
const drive = knob('drive', 'Audio response', 0, 2, 0.85);
const strands: Pick<NodeDef, 'family' | 'inputs' | 'outputs'> = {
  family: 'form', inputs: [], outputs: [{ key: 'out', label: 'Strands', type: 'strands' }],
};

// Each bundle follows a continuous chain of four joints. Neighbouring fibers see
// different amounts of pose memory, so a flick of the wrist opens a whole fan.
const chains = [[16, 1, 8, 6], [17, 2, 9, 7], [1, 8, 6, 0], [2, 9, 7, 0],
  [14, 12, 10, 5], [15, 13, 11, 5], [10, 5, 0, 6], [11, 5, 0, 7],
  [6, 4, 3, 3], [7, 4, 3, 3], [16, 8, 4, 7], [17, 9, 4, 6]];
const silk: NodeDef = {
  ...strands, type: 'poseSilk', label: 'Motion Silk',
  description: 'Combed fibers follow the body. Live uses active MediaPipe body tracking and falls back to Waacking when no pose is available.',
  params: [
    { key: 'dancer', label: 'Motion capture', kind: 'select', default: 'aist-waack',
      options: [{ value: 'tracked-body', label: 'Live body / Waacking' }, ...DANCER_LIBRARY.map(d => ({ value: d.id, label: d.name }))] },
    knob('width', 'Brush width', 0.01, 0.52, 0.21), knob('lag', 'Pose memory', 0, 1, 0.82),
    knob('pull', 'Pull apart', 0, 1.6, 0.54), knob('curl', 'Combing', 0, 2, 0.7),
    knob('radius', 'Fiber (mm)', 0.4, 6, 2.2, 0.1), drive,
    color('root', 'Root', [4, 93, 70]), color('tip', 'Blade', [160, 255, 25]),
  ],
  shape: () => ({ kind: 'strip', maxStrips: 12 * 64, steps: 64, lanes: 6 }),
  helpers: c => `fn silk_${c.id}(j: u32, age: f32) -> vec3f {
    let i = j + 54u * min(2u, u32(age));
    let a = vec3f(sig(i), sig(i+1u), sig(i+2u));
    let b = vec3f(sig(i+54u), sig(i+55u), sig(i+56u));
    return mix(a, b, clamp(age - min(2.0, floor(age)), 0.0, 1.0));
}
`,
  strand: c => {
    const dancer = String(c.v('dancer'));
    const base = c.slots([0, 0.07, 0.22, 0.54].flatMap(lag =>
      Array.from({ length: 54 }, (_, index) => ({ kind: 'joint' as const, dancer, index, lag }))));
    return `let bundle = strip / 64u;
    let ids = array<vec4u,12>(${chains.map(a => 'vec4u(' + a.map(x => (base + 3*x) + 'u').join(',') + ')').join(',')})[bundle];
    let v = f32(strip % 64u) / 63.0;
    let r = hashU(strip + 138u);
    let age = 3.0 * ${c.n('lag')} * (v * 0.72 + 0.28 * t);
    let a = silk_${c.id}(ids.x, age);
    let b = silk_${c.id}(ids.y, age);
    let d = silk_${c.id}(ids.z, age);
    let e = silk_${c.id}(ids.w, age);
    let h = 1.0 - t;
    let arc = sin(PI * t);
    let bend = u.phase * 1.7 + f32(bundle) * 2.4 + t * 5.6;
    let pressure = ${c.n('drive')} * (u.strain + 0.4 * u.audio.y);
    let lift = (0.5 + pressure) * ${c.n('pull')} * arc;
    let angle = bend + v * ${c.n('curl')} * 2.0;
    let axis = vec3f(cos(angle), sin(angle), cos(angle * 0.65));
    let width = ${c.n('width')} * (v - 0.5) * (0.55 + arc + pressure);
    s.root = a;
    s.p = h*h*h*a + 3.0*h*h*t*b + 3.0*h*t*t*d + t*t*t*e
      + axis * (width + (r - 0.5) * 0.008) + lift * vec3f(sin(bend), 0.55 * cos(bend), cos(bend))
      + vec3f(0.0, 0.0, 0.06 * (r - 0.5));
    s.radius = ${c.n('radius')} * 0.001 * (0.54 + 0.6*r) * (0.1 + 0.9 * sqrt(max(0.0,arc)));
    s.glow = mix(${c.col('root')}, ${c.col('tip')}, smoothstep(0.0, 1.0, v*0.5+h*0.5))
      * (0.28 + r * 0.4 + u.audio.w * ${c.n('drive')} * h);`;
  },
};


// One long subdivision wave per cell. The 8 daughters grow inside their
// mother's wire cage, then leave on a different timing curve to the frame.
const lattice: NodeDef = {
  type: 'splitLattice', label: 'Division Cells', family: 'form',
  description: 'A rotating volume breaks into smaller cells. Use the matching cage pass for the exposed architecture.',
  inputs: [], outputs: [{ key: 'out', label: 'Cells', type: 'blocks' }],
  params: [
    { key: 'part', label: 'Structure', kind: 'select', default: 'ceramic',
      options: [{ value: 'ceramic', label: 'Ceramic' }, { value: 'cage', label: 'Wire cages' }, { value: 'blue', label: 'Cobalt' }] },
    { key: 'order', label: 'Cells per side', kind: 'int', min: 2, max: 9, step: 1, default: 5 },
    knob('span', 'Cube span', 0.3, 3, 1.44), knob('gauge', 'Bar thickness', 0.005, 0.15, 0.024),
    knob('gap', 'Joint spacing', 0, 0.8, 0.07), knob('burst', 'Separation', 0, 1, 0.22),
    knob('cut', 'Subdivision', 0, 1, 0.54), speed, drive,
  ],
  shape: c => ({ kind: 'blocks', maxStrips: Number(c.v('order')) ** 3 * (c.v('part') === 'cage' ? 12 : 8), steps: 1, lanes: 1 }),
  block: c => {
    const cage = c.v('part') === 'cage';
    const count = cage ? 12 : 8;
    return `let k = index / ${count}u;
    let part = index % ${count}u;
    let n = ${Number(c.v('order'))}u;
    let stepM = ${c.n('span')} / f32(n);
    let cell = vec3f(f32(k % n), f32(k / n % n), f32(k / (n*n))) - vec3f(f32(n-1u)*0.5);
    let r = hashU(k + 131u);
    let drive = ${c.n('drive')};
    let sp = ${c.n('speed')};
    let wave = 0.5 + 0.5*cos(loopSpin(sp*1.6) + dot(cell,vec3f(0.61,1.08,0.48)) + 1.2*r);
    let pressure = min(1.0, wave*0.72 + drive*(u.strain*0.34 + kick()*0.32));
    let split = smoothstep(0.79,1.14, pressure + ${c.n('cut')} + r*0.3 - 0.28);
    let turn = vec3f(0.12*sin(loopSpin(sp)), loopSpin(sp*0.31), 0.0);
    let dir = normalize(cell + vec3f(0.01));
    let socket = stepM * cell + dir * ${c.n('burst')} * pressure * (0.2 + r);
    let sign3 = vec3f(f32(part & 1u), f32(part >> 1u & 1u), f32(part >> 2u & 1u))*2.0-1.0;
    ${cage ? `let axis = part/4u;
    let mask = vec3f(select(0.0,1.0,axis==0u),select(0.0,1.0,axis==1u),select(0.0,1.0,axis==2u));
    let offset = select(select(vec3f(sign3.xy,0.0), vec3f(sign3.x,0.0,sign3.y), axis==1u), vec3f(0.0,sign3.xy), axis==0u);
    let extent = stepM*(0.98+0.14*split);
    let local = offset * (extent*0.5);
    b.size = extent * mix(vec3f(${c.n('gauge')}), vec3f(1.0), mask) * smoothstep(0.1,0.32,r);
    b.glow = vec3f(0.05,0.012,0.34)*(0.1+wave*0.3+drive*u.audio.w);` :
    `let local = sign3 * (stepM*0.25*(1.0 + split * (0.58 + r)));
    let ink = hashU(k + 99u) < 0.37;
    let activeCell = select(0.0,1.0,ink == ${c.v('part') === 'blue'} && r < 0.74);
    let shrink = mix(1.0,0.25+0.65*hashU(index+551u),split);
    b.size = vec3f(activeCell*stepM*0.5*(1.0-${c.n('gap')})*shrink);
    b.glow = vec3f(0.01,0.62,0.95)*drive*pressure*select(0.0,1.0,hashU(index+35u)>0.85);`}
    b.center = vec3f(0.0,1.1,0.0)+rot3(socket+local,turn);
    b.rotation = turn;`;
  },
};

const ignis: NodeDef = {
  ...strands, type: 'emberStream', label: 'Thermal Beads',
  description: 'Three braided streams of spheres. A heat front overtakes individual beads, leaving cool metal in its wake.',
  params: [
    { key: 'count', label: 'Beads', kind: 'int', min: 6, max: 800, step: 1, default: 288 },
    knob('size', 'Ball radius', 0.01, 0.32, 0.16), knob('variety', 'Size variety', 0, 1, 0.96),
    knob('spread', 'Braid width', 0, 1.3, 0.52), knob('rise', 'Arch height', -1, 1, 0.31),
    knob('heat', 'Ignition', 0, 1, 0.5), color('hot', 'Plasma', [255, 184, 26]), color('cool', 'Afterglow', [241, 28, 1]), speed, drive,
  ],
  shape: c => ({ kind: 'strip', maxStrips: Number(c.v('count')), steps: 18, lanes: 21 }),
  strand: c => `let r = hashU(strip + 73u);
    let sp = ${c.n('speed')};
    let drive = ${c.n('drive')};
    let f = fract(hashU(strip+321u) + loopCount(sp*0.057));
    let x = (f - 0.5)*4.8;
    let a = f32(strip%3u) * (TAU/3.0) + x*2.1 - loopSpin(sp) + r*0.8;
    let orbit = ${c.n('spread')} * (0.16+hashU(strip+309u)) * (0.74 + drive*u.strain);
    let wave = 0.5+0.5*cos(3.2*x-loopSpin(sp*2.5)+a*0.26);
    let heat = smoothstep(0.78,1.31,wave*0.64+${c.n('heat')}+0.4*hashU(strip+711u)-0.27+drive*(0.3*kick()+0.2*u.audio.y));
    let radius = ${c.n('size')} * mix(1.0,0.075+1.15*r*r*r,${c.n('variety')}) * smoothstep(0.0,0.11,min(f,1.0-f));
    s.root = vec3f(x, 0.94 + ${c.n('rise')}*sin(x*1.75 + loopSpin(sp*0.62)) + sin(a)*orbit, cos(a)*orbit + 0.24*sin(x*2.3-loopSpin(sp)));
    s.p = s.root + vec3f(0.0,-cos(PI*t)*radius,0.0);
    s.radius = radius * max(0.0,sin(t*PI));
    s.flat = -2.0; // polar normals in apparition_strip
    s.glow = mix(${c.col('cool')},${c.col('hot')}, heat*heat) * heat * (0.58+0.42*t+drive*u.audio.w);`,
};


// Closed rings, stray branching filaments and thick tapering folds use the
// same curve coordinates. Separate families can be dressed independently.
const orbit: NodeDef = {
  ...strands, type: 'orbitFold', label: 'Folded Orbits',
  description: 'Wind nested contours, split fine rootlets off them or pull them into tapered liquid bands.',
  params: [
    { key: 'mode', label: 'Profile', kind: 'select', default: 'hoop', options: [
      { value: 'hoop', label: 'Wire' }, { value: 'roots', label: 'Rootlets' }, { value: 'blade', label: 'Molten blade' }] },
    { key: 'count', label: 'Strands', kind: 'int', min: 1, max: 1200, step: 1, default: 32 },
    knob('span', 'Reach', 0.12, 2, 0.93), knob('curl', 'Fold', -2.5, 2.5, 0.82),
    knob('radius', 'Thickness (mm)', 0.3, 160, 6, 0.1), knob('peel', 'Spread', 0, 1, 0.72),
    knob('fracture', 'Fray', 0, 1, 0.38), knob('tilt', 'Tilt', -3.14, 3.14, 0.05),
    color('tint', 'Traveling light', [255, 237, 211]), knob('charge', 'Charge', 0, 1, 0.28), speed, drive,
  ],
  shape: c => ({ kind: 'strip', maxStrips: Number(c.v('count')), steps: c.v('mode') === 'roots' ? 48 : 144,
    lanes: c.v('mode') === 'blade' ? 19 : c.v('mode') === 'roots' ? 5 : 9 }),
  strand: c => {
    const blade = c.v('mode') === 'blade', roots = c.v('mode') === 'roots';
    return `let v = (f32(strip)+0.5)/f32(u.stripCount);
    let r = hashU(strip+351u);
    let sp = ${c.n('speed')};
    let drive = ${c.n('drive')};
    let angle = ${roots ? 'v*TAU + (t-0.5)*(0.08+0.74*r)' : blade ? 't*4.2+v*TAU+loopSpin(sp)' : 't*TAU'};
    let d = ${roots ? '0.74 + 0.1*r' : blade ? '0.15 + 0.9*t' : '0.08 + 0.92*v'};
    let twist = ${c.n('curl')} * (0.91 + 0.38*sin(loopSpin(sp)) + 0.3*drive*u.strain);
    let phase = ${roots ? '0.0' : 'v*TAU'};
    let wave = sin(2.0*angle + loopSpin(sp) + phase);
    let span = ${c.n('span')}*d*(1.0+0.13*twist*wave);
    var p = vec3f(cos(angle)*span, sin(angle)*span, span*twist*0.53*cos(angle*3.0+loopSpin(sp)+phase));
    p = rotY(p, ${c.n('tilt')} + twist*0.9*sin(phase+loopSpin(sp*0.65)));
    p = rotZ(p, ${c.n('peel')}*phase+loopSpin(sp*0.3));
${roots ? `    let branch = (t-0.5) * ${c.n('fracture')};
    p += branch * (vec3f(sin(r*125.0),cos(r*35.0),sin(loopSpin(sp)+r*12.0)) +
      0.24*vec3f(sin(16.0*t+loopSpin(sp)+r*22.0),cos(11.0*t+loopSpin(sp)+r),sin(26.0*t+loopSpin(sp)+r*52.0)));` : ''}
    s.root = vec3f(0.0,1.04,0.0);
    s.p = s.root + p;
    s.radius = ${c.n('radius')}*0.001 * ${blade ? '(0.62+0.36*wave)*pow(max(0.0,sin(PI*t)),0.52)*(1.0+drive*u.audio.y)' : roots ? '(0.18+0.9*r)*sin(PI*t)' : '(0.85+0.15*wave)'};
    s.flat = ${blade ? '0.55 + 0.31*wave' : '0.0'};
    let front = pow(max(0.0,cos(angle - loopSpin(sp*2.5) + phase)),10.0);
    s.glow = ${c.col('tint')} * ${c.n('charge')} * (0.08 + front*(0.68+drive*(u.audio.w+snare())));`;
  },
};
export const MATERIAL_FORMS = [silk, lattice, ignis, orbit];

