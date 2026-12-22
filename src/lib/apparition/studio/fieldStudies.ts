import type { NodeDef, ParamDef } from './nodes';
import type { GraphTemplate, buildGraph } from './templates';
import { depthNodes } from './fieldDepth';
import { blobNegative, trackerSettings } from './blobNegative';

type RGB = [number, number, number];
type Layer = {
  label: string;
  count: number;
  steps: number;
  lanes: number;
  pigment: RGB;
  metal: number;
  rough: number;
  glow: number;
  prism?: [number, number]; // sides, wire radius (zero for solid)
  shadow?: boolean;
};
type Study = {
  id: string;
  label: string;
  description: string;
  colors: [RGB, RGB];
  lens: number;
  distance: number;
  height?: number;
  orbit?: number;
  aperture?: number;
  bloom?: number;
  speed?: number;
  detail: string;
  motion: string;
  layers: Layer[];
  body: (part: number) => string;
  plate?: boolean;
};
const silk: RGB = [168, 181, 195];
const ink: RGB = [15, 12, 23];
const line = (
  label: string,
  count: number,
  steps: number,
  lanes: number,
  pigment: RGB,
  glow: number,
  metal = 0.24,
  rough = 0.32,
  shadow = true,
): Layer => ({ label, count, steps, lanes, pigment, metal, rough, glow, shadow });
const cut = (label: string, count: number, sides: number, wire: number, pigment: RGB, glow: number): Layer => ({
  ...line(label, count * (wire ? 48 : 8), 1, 1, pigment, glow, 0.61, 0.17, !wire),
  prism: [sides, wire],
});

// Four populations travel the same torn loop. Fibers in a lock share the
// large undulation, separate into smaller curls, then fray at different ends.
const lichen: Study = {
  id: 'lichen-negative',
  label: 'Lichen Negative',
  plate: true,
  description:
    'A wind-torn herbarium of lichen, loose flax and vermilion roots. Track the changing mass, glints or pigments with linked ink and X-ray windows.',
  colors: [
    [107, 141, 28],
    [255, 64, 12],
  ],
  lens: 30,
  distance: 4.6,
  speed: 0.48,
  aperture: 6,
  bloom: 0.012,
  detail: 'Fray',
  motion: 'Crosswind',
  layers: [
    line('Flax', 1280, 112, 5, [118, 122, 132], 0.34, 0.12, 0.6, false),
    line('Lichen', 9600, 9, 5, [25, 31, 6], 0.36, 0, 0.98),
    line('Roots', 54, 108, 6, [125, 31, 6], 0.33, 0.08, 0.47),
    line('Seed hair', 190, 88, 4, [96, 96, 98], 0.23, 0.22, 0.32, false),
  ],
  body: (part) => `let id = strip/${part === 1 ? 48 : 12}u;
    let lock = hashU(id+716u);
    let f = ${['.99*hashU(id+8u)+(.12+.27*lock)*t-.12', '.426+.20*hashU(id+81u)', '.481+(.151+.095*lock)*t', '.324+.344*lock'][part]};
    let a = f*TAU+.14*sin(.53*clock);
    let fil = f32(strip)*2.399963;
    let v = 3.6*a-clock*.68;
    let arch = vec3f(1.19*cos(a)+.13*sin(3.*a),.105+.425*sin(a)-.31*cos(a)+.13*sin(3.*a+clock*.51),.42*cos(2.*a-clock*.37));
    let tuft = vec3f(cos(17.*a+2.*lock),sin(11.*a+lock*5.),sin(9.*a))*.099;
    let sway = vec3f(sin(v),cos(v*.8),sin(1.7*v))*(.048+.092*motion+.064*low);
    let bend = vec3f(sin(8.*a+lock*7.+clock),cos(10.*a+lock*4.),sin(5.*a+clock+lock*4.));
    let dir = vec3f(cos(fil),sin(fil),cos(fil*1.3));
    let edge = max(0.,sin(PI*t));
    let wave = 28.*a+lock*4.+sin(11.*a+clock)*2.5;
    let spin = vec3f(cos(wave),sin(wave+clock),sin(.79*wave))*(.019+.047*detail);
    let waist = .25+.75*pow(.5+.5*cos(4.*a+clock*.61),.63);
    let spine = arch+sway+tuft*.53+bend*(.054+.192*detail)*waist;
    ${
      part === 1
        ? `let stalk = .041+.145*lock;
    let patchDir = vec3f(sin(14.*lock),cos(9.*lock),.76);
    let sprout = dir*(.032+.051*r)+patchDir*stalk;
    let twig = vec3f(sin(17.*t+fil),cos(13.*t+fil),sin(t*21.));
    s.p = spine+tuft*.46+spin*.54+patchDir*.063+vec3f(-.054,0.,.092)+sprout*t+twig*(.008*t);
    s.radius = (.022+.034*r)*edge*(.64+.32*sin(19.*t+fil));
    s.flat = .11;
    s.glow = cool*(.09+.72*r*t+.16*high);`
        : `let wind = vec3f(sin(17.*a+fil+.6*clock),cos(21.*a+fil+clock),sin(12.*a+fil-clock));
    let grain = vec3f(sin(a*67.+fil),sin(a*43.+fil),cos(a*36.+fil));
    let curl = vec3f(sin(157.*a+fil),cos(231.*a+fil),sin(127.*a+fil));
    s.p = spine+spin+dir*(.008+.045*r)+wind*(.009+.053*detail)+grain*(.006+.026*detail)+curl*.007
          ${part === 2 ? '+vec3f(0.,-.041,.266)+dir*.028' : ''}
          ${part === 3 ? '+t*(dir*.22+vec3f(-.15,.56*(.5-lock)*1.27,0.))+t*t*(dir*.18+wind*.057)+vec3f(.037*sin(10.*t+fil),.035*cos(8.*t+fil),0.)' : ''};
    s.radius = ${['(.0013+.0053*r*r*r)*waist', '', '(.0014+.014*r*r*r)*(.21+.8*waist)', '.0024'][part]}*edge*(.75+.24*sin(11.*a+fil));
    s.glow = ${part === 2 ? 'warm*(.25+.63*r+high*.4)' : 'vec3f(.052+.73*r*r+.09*high)'};`
    }`,
};

// Crystal Dimension's repeated folded sector becomes rotating banks of
// cut stones. The brass cages are centered on the very same sockets.
const crystal: Study = {
  id: 'spectral-bore',
  label: 'Spectral Bore',
  colors: [
    [2, 193, 239],
    [255, 32, 91],
  ],
  description:
    'A kaleidoscope of interleaved garnet and cyan crystals. Bass opens the iris while glints chase through the metal settings.',
  detail: 'Fluting',
  motion: 'Twist',
  distance: 2.62,
  lens: 25,
  aperture: 7,
  bloom: 0.103,
  speed: 0.72,
  layers: [
    cut('Garnet', 384, 3, 0, [94, 9, 45], 1.18),
    cut('Beryl', 384, 6, 0, [11, 77, 111], 1.34),
    cut('Gilt', 384, 3, 0.004, [255, 163, 71], 1.05),
  ],
  body: (part) => `let id = index/${part === 2 ? 48 : 8}u;
    let tier = f32(id/16u);
    let f = fract(tier/24.+clock*.095);
    let z = f*11.-8.63;
    let side = f32(id%16u);
    let slot = side*TAU/16.;
    let a = slot+clock*.18+motion*(.47*z+.45*sin(z*.87-clock))${part === 1 ? '+.19634954' : ''};
    let ridge = .5+.5*cos(8.*slot+z*1.45-clock);
    let radius = .97+.26*low+.21*ridge${part === 1 ? '-.108+.18*cos(z*2.+slot*4.)' : ''};
    let shine = pow(.5+.5*cos(4.*slot-z*2.+clock*3.),6.);
    let fade = smoothstep(0.,.1,min(f,1.-f));
    b.center = vec3f(radius*cos(a),radius*sin(a),z${part === 1 ? '+.223' : ''});
    b.rotation = vec3f(.35+detail*.48*sin(z+slot*4.),.34*sin(slot*4.+clock),a-PI*.5);
    b.size = vec3f(.35,.32+detail*(.28+.46*ridge)+.28*low,.49)*fade*${[0.86, 0.72, 1.028][part].toFixed(3)};
    b.glow = ${['mix(warm,cool,.53+.46*cos(4.*slot+z*.72))', 'mix(cool,warm,ridge*.22)', 'vec3f(1.,.62,.19)'][part]}*(.019+.14*ridge+shine*(.62+high));`,
};

// Organic Dimension. A folded membrane and its meridians use one polar
// equation so the cage follows the swelling cell at every latitude.
const ovum: Study = {
  id: 'ovum-drift',
  label: 'Ovum Drift',
  colors: [
    [17, 125, 255],
    [99, 255, 210],
  ],
  description:
    'Swim between breathing blue organelles. Cilia comb the current and luminous meridians follow each change in pressure.',
  detail: 'Lobes',
  motion: 'Current',
  distance: 2.68,
  lens: 29,
  speed: 0.59,
  bloom: 0.125,
  aperture: 2.5,
  layers: [
    line('Vesicles', 72, 36, 33, [8, 36, 88], 2.7, 0.36, 0.18),
    line('Meridians', 72 * 13, 48, 5, [26, 110, 163], 1.9, 0.38, 0.17, false),
    line('Cilia', 72 * 19, 28, 4, [8, 70, 100], 2.3, 0.18, 0.31, false),
  ],
  body: (part) => `let id = strip/${[1, 13, 19][part]}u;
    let f = fract(hashU(id+783u)+clock*.091);
    let a = f32(id)*2.399963+clock*.17;
    let seed = hashU(id+311u);
    let rad = .81+1.63*hashU(id+19u)+.24*motion*cos(3.*a-clock);
    let home = vec3f(rad*cos(a),rad*.77*sin(a),f*9.-6.61);
    let size = (.117+.478*seed*seed)*smoothstep(0.,.13,min(f,1.-f))*(1.+low*.22);
    let h = ${part === 2 ? '.21+.58*hashU(strip+221u)' : 't'};
    let phase = clock*1.4+seed*TAU;
    let ring = size*max(0.,sin(PI*h))*(.92+(.2+.35*seed)*detail*cos(PI*5.*h+phase));
    let az = f32(strip%${part === 1 ? 13 : 19}u)*TAU/${part === 1 ? '13.' : '19.'}+h*2.+phase*.47;
    let axis = vec3f(cos(az),0.,sin(az));
    let pulse = pow(.5+.5*cos(phase+TAU*h+seed*9.),5.);
    let drag = vec3f(.21*sin(phase+PI*h),0.,.19*cos(phase-PI*h))*motion;
    s.p = home+size*(drag-vec3f(0.,cos(PI*h),0.));
    ${
      part === 0
        ? `s.radius = ring;
    s.flat = -3.21-.19*low;
    s.glow = mix(cool,warm,seed*.6)*(.26+.58*pulse+high*.24);`
        : `s.p += axis*ring;
    ${
      part === 2
        ? `s.p += size*t*(axis*.34+vec3f(.27*sin(7.*t+phase+az),.24*cos(6.*t-phase),-.37-motion*t*1.5));
    s.radius = size*(.009+.026*pow(t,11.))*(1.-pow(t,24.));`
        : 's.radius = size*.016*max(0.,sin(PI*h));'
    }
    s.glow = mix(cool,warm,pulse)*(.04+.58*pulse+high*.29);`
    }`,
};

const duct: Study = {
  id: 'photon-duct',
  label: 'Photon Duct',
  colors: [
    [42, 211, 255],
    [249, 28, 182],
  ],
  description:
    'Thin hoops square off into a corridor. Longitudinal conductors stay on the bends as a wave rolls along the walls.',
  detail: 'Square to round',
  motion: 'Bank',
  distance: 2.5,
  lens: 22,
  speed: 0.81,
  aperture: 9,
  bloom: 0.16,
  layers: [
    line('Rings', 108, 128, 6, ink, 3.2, 0.48, 0.16, false),
    line('Rails', 64, 160, 6, ink, 2.9, 0.42, 0.17, false),
    line('Signals', 432, 12, 8, ink, 4.6, 0.05, 0.21, false),
  ],
  body: (
    part,
  ) => `let f = ${part === 1 ? 't' : part === 2 ? 'fract(f32(strip/4u)/108.+clock*.116)' : 'fract(f32(strip)/108.+clock*.116)'};
    let z = f*13.-10.67;
    let a = ${part === 2 ? 'TAU*f32((strip%4u)*16u+(strip/4u)%16u)/64.' : part ? 'TAU*f32(strip)/64.' : 't*TAU'};
    let x = cos(a);
    let y = sin(a);
    let square = 1./max(.01,max(abs(x),abs(y)));
    let turn = motion*(.32*z+.5*sin(.87*z-clock*.8));
    let radius = mix(square,1.,detail)*(.96+.063*sin(4.*z-clock)+.17*low);
    let scan = pow(.5+.5*cos(z*2.36-clock*4.+2.*a),9.);
    let pos = vec3f(1.35*x,y,0.)*radius;
    s.p = rotZ(pos,turn)+vec3f(.49*sin(.47*z-clock*.5),.16*cos(.63*z-clock*.6),z);
    let envelope = smoothstep(0.,.057,min(f,1.-f));
    ${
      part === 2
        ? `let rad = (.009+.024*scan+.011*high)*envelope;
    s.p.y -= rad*cos(PI*t);
    s.flat = -2.;
    s.radius = rad*max(0.,sin(t*PI));`
        : `s.radius = ${part ? '.0026' : '.005'}*envelope*(1.+high*.73);`
    }
    s.glow = mix(cool,warm,.5+.46*cos(z*1.4+a*2.+clock))*(${part === 2 ? '.48' : '.055'}+scan*(.72+high)+.12*low)*(.24+.76*f);`,
};

const roots: Study = {
  id: 'white-rot',
  label: 'White Rot',
  colors: [
    [201, 171, 214],
    [206, 229, 255],
  ],
  description:
    'Enter an underground cross-section. Rotating scales of hyphae feed pulsing cells through a tangle of suspended cords.',
  detail: 'Hyphae spread',
  motion: 'Cross current',
  distance: 4.34,
  height: 0.48,
  lens: 38,
  speed: 0.5,
  bloom: 0.089,
  layers: [
    line('Hyphae', 8 * 21, 152, 5, [54, 46, 66], 1.12, 0.09, 0.56, false),
    line('Seed cases', 8 * 21 * 4, 8, 9, [85, 71, 92], 2.4, 0.21, 0.32),
  ],
  body: (part) => `let rootId = strip/${part ? 4 : 1}u;
    let level = f32(rootId/21u);
    let row = f32(rootId%21u)-10.;
    let seed = hashU(rootId+741u);
    let a = pow(.8,level);
    let f = ${part ? 'fract((f32(strip%4u)+seed)*.25+clock*.025)' : 't'};
    let x = (f-.5)*7.6;
    let phase = x/a+clock*(1.+level*.2);
    let growth = exp(sin(phase)-3.)*a;
    let branch = sin(.72*phase+seed)+cos(1.27*phase+row);
    let y = row*.31+growth+(.04+.14*detail)*a*branch+.07*motion*sin(x*2.+clock);
    let depth = (level-3.5)*.34+.19*cos(x*1.36+row)+.25*low*sin(phase);
    let pulse = pow(.5+.5*sin(phase*1.7-clock*4.+row),9.);
    s.p = rotZ(vec3f(x,y,depth),4.*level+.09*sin(.26*clock+row));
    ${
      part
        ? `let rad = (.003+.014*seed*seed)*(.52+.57*pulse+high);
    s.p.y -= rad*cos(t*PI);
    s.radius = rad*max(0.,sin(t*PI));
    s.flat = -2.;`
        : `s.radius = (.0012+.0043*seed*seed)*(.72+.35*pulse); `
    }
    s.glow = mix(cool,warm,pulse)*(.104+.69*pulse+.15*high)*(.38+.08*level);`,
};

// Circumcenters of adjacent triangles are endpoints of one Voronoi edge.
// A bounded jitter of the equilateral seed lattice keeps its triangulation.
const lace: Study = {
  id: 'synapse-lace',
  label: 'Synapse Lace',
  colors: [
    [126, 64, 255],
    [255, 153, 91],
  ],
  description: 'A living Voronoi veil twists through space. A signal lights its junctions, then follows the membrane.',
  detail: 'Cell disorder',
  motion: 'Fold',
  distance: 3.16,
  height: 0.14,
  lens: 34,
  speed: 0.46,
  aperture: 2,
  bloom: 0.14,
  layers: [
    line('Synapses', 23 * 15 * 3, 14, 6, [91, 48, 96], 2.35, 0.46, 0.18),
    line('Ganglia', 23 * 15 * 2, 10, 11, ink, 3.6, 0.38, 0.2),
  ],
  body: (part) => `let id = strip/${part ? 2 : 3}u;
    let ix = id%23u;
    let iy = id/23u;
    let axis = strip%${part ? 2 : 3}u;
    let edge = f32(axis)*PI/3.;
    let east = vec3f(cos(edge),sin(edge),0.);
    let north = vec3f(-east.y,east.x,0.);
    let xy = vec3f(f32(ix)-11.+.5*f32(iy%2u),.8660254*(f32(iy)-7.),0.);
    let pa = site(xy,clock,detail);
    let pb = site(xy+east,clock,detail);
    let pc = site(xy+east*.5+north*.8660254,clock,detail);
    let pd = site(xy+east*.5-north*.8660254,clock,detail);
    let qa = circum(pa,pb,pc);
    let qb = circum(pa,pb,pd);
    let p = ${part ? 'qa' : 'mix(qa,qb,t)'};
    let z = motion*(.91*sin(.42*p.x+.24*p.y-clock)+.6*cos(.52*p.y+clock*.67));
    let pulse = pow(.5+.5*cos(.65*p.x+.43*p.y-clock*3.2),9.);
    let rad = ${part ? '.008+.019*pulse+.006*r' : '.0026+.003*pulse'};
    s.p = vec3f(.156*p.x,.156*p.y,z+.14*low*sin(p.x));
    ${
      part
        ? `s.p.y -= rad*cos(t*PI);
    s.radius = rad*max(0.,sin(PI*t));
    s.flat = -3.37;`
        : 's.radius = rad;'
    }
    s.glow = mix(cool,warm,pulse)*(.093+.81*pulse+.28*high);`,
};

const laceHelpers = `fn site(p: vec3f, clock: f32, amount: f32) -> vec3f {
    let seed = dot(round(p*2.),vec3f(75.2,197.78,0.));
    return p+vec3f(cos(seed+clock),sin(1.73*seed-clock),0.)*amount*.127;
}
fn circum(a: vec3f, b: vec3f, c: vec3f) -> vec3f {
    let d = b-a;
    let e = c-a;
    let v = e*dot(d,d)-d*dot(e,e);
    return a+vec3f(v.y,-v.x,0.)/(2.*cross(d,e).z);
}
`;

const inkStudy: Study = {
  id: 'ink-voltage',
  label: 'Ink Voltage',
  colors: [
    [255, 44, 18],
    [243, 181, 108],
  ],
  description:
    'A dancer of black lacquer and ember. Pressure floods a stroke, then pulls it into hundreds of dry brush hairs.',
  detail: 'Brush pressure',
  motion: 'Flourish',
  lens: 37,
  distance: 4.14,
  aperture: 3,
  bloom: 0.095,
  speed: 0.56,
  layers: [
    line('Lacquer', 9, 192, 11, [41, 13, 31], 0.29, 0.69, 0.22),
    line('Dry brush', 480, 176, 4, [69, 17, 28], 2.1, 0.32, 0.31, false),
  ],
  body: (part) => `let group = f32(strip%9u);
    let a = TAU*t*1.48+clock*.47+group*.152;
    let x = 1.08*sin(a)+.44*sin(2.21*a-clock*.81);
    let y = .52*cos(1.93*a+clock*.74)+.41*motion*sin(4.*a+clock);
    let z = .62*sin(1.4*a-clock*.69)+.24*cos(a*4.);
    let edge = max(0.,sin(t*PI));
    let force = edge*(.044+.5+.48*sin(a*3.-clock+group*.23))*(.66+.54*low);
    let tip = pow(.5+.5*cos(a*2.-clock*2.7),6.);
    s.p = vec3f(x,y,z);
    ${
      part
        ? `let seed = f32(strip)*2.399963;
    let offset = vec3f(cos(seed),sin(seed),sin(seed*.4));
    s.p += offset*(.017+detail*(.05+force*.22)*r)+.021*sin(13.*a+seed)*offset;
    s.radius = (.0007+.0027*r*r)*edge*(.65+force);`
        : `s.radius = force*(.027+.185*detail);
    s.flat = .93;`
    }
    s.glow = mix(cool,warm,tip)*(.035+tip*.72+high*.34)*${part ? '(.2+.8*r)' : 'force'};`,
};

const jewel: Study = {
  id: 'fault-jewel',
  label: 'Fault Jewel',
  colors: [
    [39, 253, 191],
    [255, 58, 159],
  ],
  description:
    'An exploding geode cut along the eight faces of an octahedron. Thin gilded splinters hang where the heavy shards have left.',
  detail: 'Cleavage',
  motion: 'Shear',
  distance: 4.66,
  height: 0.46,
  lens: 37,
  bloom: 0.077,
  speed: 0.37,
  layers: [
    cut('Bismuth', 8 * 45, 3, 0, [119, 108, 155], 1.24),
    cut('Seams', 8 * 45, 3, 0.0023, [238, 185, 109], 1.4),
    cut('Needles', 8 * 45, 5, 0, [33, 21, 64], 1.1),
  ],
  body: (part) => `let id = index/${part === 1 ? 48 : 8}u;
    let face = id/45u;
    let cell = f32(id%45u);
    let row = floor((sqrt(8.*cell+1.)-1.)*.5);
    let col = cell-row*(row+1.)*.5;
    let signs = vec3f(f32(face&1u),f32((face>>1u)&1u),f32(face>>2u))*2.-1.;
    let normal = normalize(signs);
    let seed = hashU(id+21u);
    let pulse = pow(.5+.5*cos(row*.57-2.6*clock+f32(face)),6.);
    let lift = (detail+.42*low)*(.056+.34*seed*seed+.29*pulse);
    let tile = signs*vec3f(col+.32,row-col+.32,8.33-row)*.102;
    let turn = clock*.58;
    let roll = .54+.31*sin(clock*.74);
    let plane = rotY(rotX(normal,roll),turn);
    let theta = atan2(plane.x,plane.z);
    b.center = rotY(rotX(tile+normal*(lift*${[1, 0.57, 1.48][part].toFixed(2)}),roll),turn);
    b.rotation = vec3f(acos(clamp(plane.y,-1.,1.)),theta,0.)+vec3f(.15,.27,-.22)*motion*pulse;
    b.size = ${part === 2 ? 'vec3f(.018,.13+.52*seed*seed,.018)' : 'vec3f(.138,.17+.22*seed,.155)'};
    b.glow = mix(cool,warm,.5+.5*sin(3.*seed+row*.41+clock))*(.025+.44*pulse+.24*high)*(.42+.58*seed);`,
};

const collapse: Study = {
  id: 'fall-in',
  label: 'Fall In',
  colors: [
    [142, 105, 255],
    [215, 243, 255],
  ],
  description: 'Fold a crystalline lattice into log-polar tissue and collapse it into a singularity with Morph state.',
  detail: 'Morph state',
  motion: 'Buckle',
  distance: 4.68,
  height: 0.77,
  orbit: 0.48,
  lens: 39,
  bloom: 0.102,
  speed: 0.25,
  layers: [
    line('Bonds', 729 * 3, 16, 4, [40, 39, 107], 1.68, 0.42, 0.27, false),
    line('Atoms', 729, 9, 11, [57, 44, 91], 3.7, 0.48, 0.23),
  ],
  body: (part) => `let id = strip/${part ? 1 : 3}u;
    let axis = strip%3u;
    let dir = vec3f(select(0.,1.,axis==0u),select(0.,1.,axis==1u),select(0.,1.,axis==2u));
    let grid = vec3f(f32(id%9u),f32(id/9u%9u),f32(id/81u))-vec3f(4.);
    let point = (grid+dir*${part ? '0.' : 't'})*.213;
    let dist = length(point);
    let fold = clamp(.43-.45*cos(clock*1.8)+detail-.48+.35*low,0.,1.);
    let phase = 4.*dist-clock*2.1;
    let knot = normalize(point+vec3f(.003))*(.84+.13*sin(phase+point.y*3.));
    let pos = mix(point,knot,smoothstep(.08,.69,fold))*(1.-.89*smoothstep(.73,1.,fold));
    let pulse = pow(.5+.5*cos(phase),7.);
    s.p = rotY(rotX(pos,motion*fold*point.z*1.6),clock*.56+fold*point.y*2.8*motion);
    ${
      part
        ? `let radius = .008+.017*pulse+.011*high;
    s.p.y -= radius*cos(t*PI);
    s.radius = radius*max(0.,sin(t*PI));
    s.flat = -2.;`
        : 's.radius = select(.0016+.0009*low,0.,dot(dir,grid)>3.5);'
    }
    s.glow = mix(cool,warm,pulse)*(.072+.67*pulse+.16*high);`,
};

// Continuous terrain samples in world coordinates. All rakes share the
// moving height field so no row changes shape when it crosses the near seam.
const terrain: Study = {
  id: 'rift-survey',
  label: 'Rift Survey',
  colors: [
    [38, 170, 165],
    [255, 108, 41],
  ],
  description:
    'Travel between two eroded ridgelines. The valley runs forward under a moving topographic survey and the bass lifts its fault lines.',
  detail: 'Erosion',
  motion: 'Relief',
  distance: 2.48,
  lens: 23,
  height: 0.31,
  speed: 0.76,
  aperture: 12,
  bloom: 0.078,
  layers: [
    line('Strata', 364, 160, 5, [17, 39, 41], 0.53, 0.19, 0.58, false),
    line('Contours', 91, 160, 5, ink, 2.75, 0.29, 0.38, false),
  ],
  body: (part) => `let z = ${part ? 'f32(strip*4u)' : 'f32(strip)'}*.046-14.56;
    let x = (t-.5)*15.;
    let w = z-clock*1.38;
    let delta = abs(x+.64*sin(w*.7));
    let basePoint = vec3f(x*.89,w*.86,1.23);
    let rock = noise3(basePoint)*.52+noise3(basePoint*2.44)*.25+noise3(basePoint*6.74)*.13;
    // F2 - F1 forms long cracks through the strata. Evaluate once per row sample.
    let p = basePoint*1.26;
    let cell = vec3f(floor(p.x),floor(p.y),0.);
    var first = 9.;
    var second = 9.;
    for (var j=0u;j<9u;j++) {
        let site = cell+vec3f(f32(j%3u)-1.,f32(j/3u)-1.,0.);
        let off = vec3f(hash31(site),hash31(site+vec3f(0.,0.,7.)),0.);
        let diff = site+off-vec3f(p.x,p.y,0.);
        let sq = dot(diff,diff);
        second = min(second,max(first,sq));
        first = min(first,sq);
    }
    let seam = 1.-smoothstep(.0,.165,sqrt(second)-sqrt(first));
    let ridge = smoothstep(.32,3.2,delta)*(.49+.51*abs(sin(x*1.42+rock*2.+w*.37)));
    let h = -.83+(.82+motion*1.9+low*.46)*ridge+rock*(.57+detail)-detail*.24*seam;
    let wave = pow(.5+.5*sin(w*1.6+clock*4.-x*.42),9.);
    s.p = vec3f(x,h${part ? '+.027' : ''},z);
    s.radius = ${part ? '.006' : '.031'};
    s.glow = mix(cool,warm,smoothstep(.01,1.71,h+wave*.52))*(.07+.34*ridge+.29*seam+wave*(.39+.43*high))*(.18+.82*smoothstep(-14.,-1.,z));`,
};

export const fieldStudies = [lichen, crystal, ovum, duct, roots, lace, inkStudy, jewel, collapse, terrain];

const settings = (study: Study): ParamDef[] => [
  { key: 'span', label: 'Scale', kind: 'number', min: 0.35, max: 2, step: 0.01, default: 1 },
  {
    key: 'detail',
    label: study.detail,
    kind: 'number',
    min: 0,
    max: 1,
    step: 0.01,
    default: study === duct ? 0.21 : study === collapse ? 0 : 0.52,
  },
  { key: 'motion', label: study.motion, kind: 'number', min: 0, max: 1, step: 0.01, default: 0.58 },
  { key: 'speed', label: 'Speed', kind: 'number', min: -2, max: 2, step: 0.01, default: study.speed ?? 0.5 },
  { key: 'drive', label: 'Audio response', kind: 'number', min: 0, max: 2, step: 0.01, default: 0.87 },
  { key: 'cold', label: 'Pigment A', kind: 'color', default: study.colors[0] },
  { key: 'hot', label: 'Pigment B', kind: 'color', default: study.colors[1] },
];

const namespace = (code: string, id: string) => code.replace(/\b(site|circum)\(/g, (_, fn) => `study_${id}_${fn}(`);

function form(study: Study): NodeDef {
  const blocks = !!study.layers[0].prism;
  const part = (label: unknown) =>
    Math.max(
      0,
      study.layers.findIndex((l) => l.label === label),
    );
  const emit: NonNullable<NodeDef['strand']> = (c) => {
    const body = namespace(study.body(part(c.v('layer'))), c.id).replace(/[ \t]+$/gm, '');
    return `let clock = u.phase*${c.n('speed')};
    let detail = ${c.n('detail')};
    let motion = ${c.n('motion')};
    let low = ${c.n('drive')}*(.57*u.strain+.32*kick()+.14*u.audio.y);
    let high = ${c.n('drive')}*(.38*snare()+.67*u.audio.w);
    let cool = ${c.col('cold')};
    let warm = ${c.col('hot')};
    let r = hashU(strip+1431u);
    ${body}
    ${blocks ? 'b.center' : 's.p'} = vec3f(0.,1.1,0.)+${blocks ? 'b.center' : 's.p'}*${c.n('span')};
    ${blocks ? 'b.size' : 's.radius'} *= ${c.n('span')};`;
  };
  return {
    type: 'study-' + study.id,
    label: study.label,
    description: study.description,
    family: 'form',
    inputs: [],
    outputs: [{ key: 'out', label: 'Form', type: blocks ? 'blocks' : 'strands' }],
    params: [
      {
        key: 'layer',
        label: 'Structure',
        kind: 'select',
        default: study.layers[0].label,
        options: study.layers.map(({ label }) => ({ value: label, label })),
      },
      ...settings(study),
    ],
    shape: (c) => {
      const l = study.layers[part(c.v('layer'))];
      return {
        kind: blocks ? 'blocks' : 'strip',
        maxStrips: l.count,
        lanes: l.lanes,
        steps: l.steps,
        castsShadow: l.shadow,
      };
    },
    helpers: study === lace ? (c) => namespace(laceHelpers, c.id) : undefined,
    ...(blocks
      ? {
          block: emit,
          prism: (c: Parameters<typeof emit>[0]) => {
            const [sides, gauge] = study.layers[part(c.v('layer'))].prism!;
            return `vec2f(${sides}.0,${gauge.toFixed(5)})`;
          },
        }
      : { strand: emit }),
  };
}

export const STUDY_NODES: NodeDef[] = [blobNegative, ...Object.values(depthNodes), ...fieldStudies.map(form)];

export function studySeries(build: typeof buildGraph): GraphTemplate[] {
  return fieldStudies.map((study) => ({
    id: study.id,
    label: study.label,
    description: study.description,
    make: () => {
      const specs: Parameters<typeof build>[2] = [];
      const links: Parameters<typeof build>[3] = [];
      const control = (p: ParamDef, group: string, toggle = false) => {
        const name = p.label;
        specs.push([
          p.key,
          toggle ? 'toggleControl' : p.kind === 'color' ? 'colorControl' : 'expose',
          {
            name,
            group,
            default: toggle ? Boolean(p.default) : p.default,
            ...(p.kind === 'number' && !toggle ? { min: p.min!, max: p.max! } : {}),
          },
        ]);
      };
      const params = settings(study);
      params.forEach((p) =>
        control(p, p.kind === 'color' ? 'Color' : ['speed', 'drive'].includes(p.key) ? 'Motion' : 'Shape'),
      );
      study.layers.forEach((l, i) => {
        const id = 'part' + i;
        specs.push(
          [id, 'study-' + study.id, { layer: l.label }],
          [
            id + 'Mat',
            'pbrMetal',
            {
              albedo: l.pigment,
              metallic: l.metal,
              roughness: l.rough,
              glow: l.glow,
              clearcoat: 0.28,
              ...(study === jewel ? { finish: 'iridescent', finishAmount: 0.72 } : {}),
            },
          ],
          [id + 'Dress', 'dressForm'],
        );
        params.forEach((p) => links.push([p.key, id + '.' + p.key]));
        links.push([id, id + 'Dress.in'], [id + 'Mat', id + 'Dress.material'], [id + 'Dress', 'out.forms']);
      });
      const field = study.id === 'fault-jewel' ? undefined : depthNodes[study.id];
      if (field) {
        specs.push(['depthField', field.type]);
        for (const p of field.params) {
          if (!params.some((shared) => shared.key === p.key)) control(p, field.label);
          links.push([p.key, 'depthField.' + p.key]);
        }
        links.push(['depthField', 'out.picture']);
      }
      if (study.plate) {
        specs.push(['window', 'blobNegative']);
        for (const { param: p, group, menu, toggle } of trackerSettings) {
          if (menu) {
            specs.push([
              p.key,
              'menuControl',
              {
                name: p.label,
                group,
                default: String(p.default),
                options: menu.map((label, i) => i + '=' + label).join('|'),
              },
            ]);
          } else control(p, group, toggle);
          links.push([p.key, 'window.' + p.key]);
        }
        links.push(['window', 'out.picture']);
      }
      const height = study.height ?? 0;
      specs.push(
        [
          'key',
          'spotlight',
          { x: -2.4, y: 4.2, z: 2.1, angle: 1.04, intensity: study.plate ? 810 : 1090, softness: 2.3 },
        ],
        [
          'rim',
          'rimLight',
          { color: study.plate ? [244, 241, 233] : study.colors[1], intensity: study.plate ? 740 : 1250 },
        ],
        [
          'cam',
          'camera',
          {
            distance: study.distance,
            lens: study.lens,
            orbit: study.orbit ?? 0,
            targetY: 1.1,
            height,
            focus: Math.hypot(study.distance, height),
            fStop: study.aperture ?? 4,
            bloom: study.bloom ?? 0.08,
          },
        ],
        ['env', 'environment', { kind: 'studio', vignette: study.plate ? 0 : 0.22, caustics: 'off', streak: 0.001 }],
        ['out', 'output'],
      );
      links.push(['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera'], ['env', 'out.environment']);
      return build(study.id, study.label, specs, links, study.description);
    },
  }));
}
