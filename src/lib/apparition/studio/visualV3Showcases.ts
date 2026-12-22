/** Each instrument is a set of UV surfaces, sampled directly in the mesh kernel.
 * A single bank of controls drives both sides of every moving joint. */
import type { NodeDef, ParamDef } from './nodes';
import type { GraphTemplate, buildGraph } from './templates';
import type { ParamValue } from './graph';

type RGB = [number, number, number];
type Values = Record<string, ParamValue>;
type Surface = {
  name: string;
  count: number;
  steps: number;
  lanes: number;
  pattern: string;
  material: Values;
  shadow?: boolean;
};
type Instrument = {
  id: string;
  label: string;
  description: string;
  colors: [RGB, RGB, RGB];
  controls: [string, string, string];
  surfaces: Surface[];
  camera: Values;
  optics: Values;
  lights: [string, Values][];
  sky?: Values;
  medium?: Values;
  fur?: Values;
};

const brass: Values = { metallic: 0.87, roughness: 0.21, clearcoat: 0.42, diffraction: 0.085, gratingSpacingNm: 1160 };
const lacquer: Values = {
  metallic: 0.56,
  roughness: 0.19,
  clearcoat: 0.88,
  growthMode: 'kintsugi',
  growthAmount: 0.028,
  growthScale: 1.7,
  growthTint: [255, 179, 76],
  pomScale: 0.034,
};
const blade = (edge = false) => `
    let bladeV = ${edge ? '.95+.046*w' : 'w'};
    let tier = f32(strip/36u);
    let e = f32(strip%36u);
    let signum = 1.-2.*tier;
    let offset = TAU*e/36.+signum*spin;
    let cycle = 3.*offset-clock;
    let lift = .5+.5*cos(cycle);
    let throat = .206+.34*shape+.072*sin(clock)+.063*lift+.17*bass;
    let tang = .42+.43*motion+.18*sin(clock+offset*2.);
    let outer = 1.05+.38*tier+.13*lift+.07*cos(9.*offset+clock);
    let flare = pow(max(0.,sin(t*PI)),.67);
    let r = mix(throat+.16*tier,outer,t);
    let a = offset+signum*(tang*pow(1.-t,1.65)+bladeV*(.009+.103*flare));
    let z = .18-.48*tier+.18*cos(offset+spin)+.21*sin(PI*t)+.108*bladeV*flare+${edge ? '.003' : '0.'}+.16*t*lift+.07*sin(cycle)*t;
    s.p = vec3f(r*cos(a),r*sin(a),z);
    let light = pow(.5+.5*cos(4.*offset+2.*clock-5.*t),8.);`;

const eclipse: Instrument = {
  id: 'sun-eater',
  label: 'Sun Eater',
  description:
    'A clockwork eclipse. Black porcelain blades open in counter-rotation over a molten sun. The bass pulls the iris apart.',
  colors: [
    [13, 23, 31],
    [255, 133, 39],
    [255, 229, 144],
  ],
  controls: ['Iris opening', 'Blade sweep', 'Solar flares'],
  camera: { distance: 4.9, lens: 31, fStop: 5.6, bloom: 0.095, dolly: 0.22 },
  optics: { halation: 0.39, starburst: 0.24, catsEye: 0.54, hrcGi: 0.28 },
  lights: [
    ['spotlight', { x: -2.2, y: 4.8, z: 2.3, color: [255, 212, 136], intensity: 920, angle: 0.94 }],
    [
      'areaLight',
      {
        kind: 'strip',
        x: 1.94,
        y: 1.9,
        z: 0.84,
        roll: 1.34,
        width: 3.4,
        height: 0.13,
        gel: 'cyan-frost',
        intensity: 24,
      },
    ],
    ['areaLight', { kind: 'disc', x: -0.4, y: 1.36, z: -1.52, radius: 0.72, kelvin: 2400, intensity: 28 }],
  ],
  surfaces: [
    {
      name: 'Shutters',
      count: 72,
      steps: 60,
      lanes: 12,
      material: lacquer,
      pattern:
        blade() +
        `
    s.glow = cold*(.52+1.5*lift)+hot*(.013+.07*light)*pow(1.-t,2.); `,
    },
    {
      name: 'Filigree',
      count: 72,
      steps: 64,
      lanes: 5,
      material: { ...brass, glow: 1.64 },
      pattern:
        blade(true) +
        `
    s.glow = mix(hot,trim,light)*(.22+.72*light+high*.43); `,
    },
    {
      name: 'Photosphere',
      count: 1,
      steps: 192,
      lanes: 33,
      material: { metallic: 0.6, glow: 4.2, roughness: 0.33 },
      pattern: `
    let a = TAU*t;
    let r = .003+.74*v;
    let p = vec3f(cos(a)*r,sin(a)*r,.12*sin(clock));
    let n = noise3(p*6.+noise3(9.*p)*.78+vec3f(sin(spin),0.,0.));
    let pit = .111+.051*sin(clock)+.218*shape;
    let ring = exp(-abs(r-pit)*85.);
    s.p = vec3f(p.xy,-.18+.066*n+.08*(1.-v));
    s.glow = mix(cold*.009,mix(hot,trim,n*n)*(n*.85+.085),smoothstep(pit-.015,pit+.008,r))+trim*ring*(1.1+high); `,
    },
    {
      name: 'Prominences',
      count: 320,
      steps: 50,
      lanes: 4,
      shadow: false,
      material: { ...brass, glow: 2.2, glitter: 0.5, glitterScale: 97 },
      pattern: `
    let a0 = TAU*fract(id*.38196601)+spin;
    let ray = pow(.5+.5*sin(a0*7.-clock),4.);
    let l = sin(t*PI);
    let r = .73+l*((.27+.74*seed*seed)*(.65+detail)+.32*ray+.19*bass);
    let a = a0+t*(.042+.52*seed)+.19*l*sin(2.*a0+clock)+w*(.0014+.002*ray);
    s.p = vec3f(r*cos(a),r*sin(a),-.3+.27*sin(6.*a+clock)*l);
    s.glow = mix(hot,trim,seed)*(.14+.26*ray+.34*high)*(.6+.4*sin(22.*t-clock)); `,
    },
  ],
};

const flight = `
    let side = f32(strip%2u)*2.-1.;
    let hover = .078*sin(clock);
    let head = .055*sin(spin);
    let flap = (.19+.64*motion)*sin(beat+.28*sin(clock))+.23*bass;`;

const moth: Instrument = {
  id: 'glasswing',
  label: 'Glasswing',
  description:
    'A nocturnal atlas moth unfolds articulated wings. Iridescent eyespots race through the scales as its feathered antennae sample the beat.',
  colors: [
    [22, 22, 57],
    [18, 223, 218],
    [255, 149, 44],
  ],
  controls: ['Wingspan', 'Wingbeat', 'Eyespots'],
  camera: { distance: 4.72, lens: 32, fStop: 6.5, bloom: 0.055, dolly: 0.11 },
  optics: { halation: 0.24, starburst: 0.21, catsEye: 0.26, sssss: 0.2 },
  lights: [
    ['spotlight', { x: -1.8, y: 3.9, z: 2.55, color: [214, 235, 255], intensity: 365, angle: 1.12 }],
    [
      'areaLight',
      {
        kind: 'strip',
        x: 1.5,
        y: 1.85,
        z: 1.5,
        width: 2.52,
        height: 0.22,
        roll: 1.03,
        gel: 'rose-purple',
        intensity: 5,
      },
    ],
    [
      'areaLight',
      { kind: 'rect', x: -1.6, y: 1.74, z: -1.12, width: 2.41, height: 0.6, gel: 'cyan-frost', intensity: 7 },
    ],
  ],
  surfaces: [
    {
      name: 'Scales',
      count: 64,
      steps: 104,
      lanes: 18,
      material: {
        metallic: 0.35,
        roughness: 0.28,
        clearcoat: 0.24,
        glow: 0.16,
        glitter: 0.18,
        glitterScale: 250,
        diffraction: 0.085,
        gratingSpacingNm: 1460,
        sss: 0.35,
      },
      pattern:
        flight +
        `
    let n = f32((strip/2u)%16u);
    let hind = strip>=32u;
    let f = (n+v)/16.;
    let a = select(-.23+f*1.04,-1.42+f*1.34,hind);
    let fan = pow(max(.0,sin(PI*f)),.47);
    let tail = exp(-pow(abs(f-.22)*21.,2.));
    let lengthM = select(.69+fan*(.54+.92*f)+.11*sin(PI*f*3.),.42+.61*fan+.42*tail,hind);
    let r = t*(lengthM+.042*sin(PI*v)+.024*sin(33.*f))*(.78+.42*shape+.083*bass);
    let ang = a+.12*sin(t*PI)+.046*sin(f*8.+clock)*t;
    let chord = r*cos(ang);
    let bend = .22+flap-.32*t+.19*sin(clock+4.*f+t*3.)*t+head*side;
    let rib = .006*sin(v*PI)*t+.001*sin(85.*t+6.*f);
    let lift = chord*sin(bend)+rib+select(.025,-.044,hind);
    s.p = vec3f(side*(.05+chord*cos(bend)),hover+r*sin(ang)+select(.103,.003,hind),lift);
    let d = length(vec2f((f-select(.62,.48,hind))*1.42,t-.69));
    let iris = d/(.066+.19*detail+.027*sin(beat));
    let border = smoothstep(.72,.97,abs(w));
    let band = .5+.5*cos(17.*t+13.*f+1.5*sin(9.*f-clock));
    let cells = mix(cold,hot,.12+.73*band);
    let blaze = smoothstep(.79,.84,t)*(1.-smoothstep(.86,.91,t));
    let eye = mix(cold,trim,smoothstep(.24,.35,iris)*(1.-smoothstep(.51,.57,iris)));
    let ring = mix(eye,hot,smoothstep(.66,.72,iris)*(1.-smoothstep(.84,.93,iris)));
    var col = mix(ring,mix(cells,trim,blaze),smoothstep(1.,1.1,iris));
    col = mix(col,cold,.92*smoothstep(.91,.95,t));
    let dust = smoothstep(.41,.92,hashU(strip/2u+31u));
    col += trim*dust*pow(max(0.,sin(PI*v)),5.)*smoothstep(.9,.92,t);
    col += trim*pow(max(0.,sin(PI*v)),4.)*smoothstep(.954,.968,t);
    let pulse = pow(.5+.5*sin(t*19.-beat+3.*f),7.);
    s.glow = mix(col,cold,border)*(.62+high*.65+pulse*.52)+trim*.17*pow(abs(w),24.); `,
    },
    {
      name: 'Thorax',
      count: 15,
      steps: 20,
      lanes: 23,
      material: { ...brass, hair: 0.8, hairRoughness: 0.42, glow: 0.15 },
      pattern:
        flight +
        `
    let a = TAU*v;
    let r = (.043+.081*exp(-.13*(id-3.)*(id-3.))-.0018*id)*(.04+pow(max(.0,sin(t*PI)),.52));
    let y = .32-.067*id+.061*cos(t*PI);
    s.p = vec3f(r*cos(a)+.041*sin(clock+id*.3)*id/14.,y+hover,.096+r*sin(a)-.01*id);
    s.glow = mix(cold,trim,.014+.75*pow(abs(2.*t-1.),3.))+.13*trim*pow(.5+.5*sin(12.*a),4.); `,
    },
    {
      name: 'Plumes',
      count: 146,
      steps: 40,
      lanes: 4,
      shadow: false,
      material: { ...brass, glow: 0.88 },
      pattern:
        flight +
        `
    let stem = strip<2u;
    let slot = f32(strip/2u)/72.;
    let h = select(slot,t,stem);
    let sweep = .64+.085*sin(clock);
    let barb = select((.02+.11*sin(PI*h))*t,0.,stem);
    let r = select(.0017,.005,stem)*w;
    s.p = vec3f(side*(.026+sweep*h*h+.034*sin(6.*h)+barb+r),hover+.34+.46*sin(2.*h)+barb*.72-r,.12+.1*sin(h*6.+beat));
    s.glow = mix(trim,hot,h)*(.5+.68*high); `,
    },
  ],
};

// Parallel streams roll over the same breaking front. The tips continue along
// ballistic arcs so detached foam stays attached to the correct moving crest.
const breaker = `
    let back = layerIndex==1u;
    let close = layerIndex==2u;
    let sh = f32(layerIndex)*2.4;
    let swell = .115*sin(clock+sh)+.18*bass;
    let phase = j*11.+sh+clock;
    let ripple = sin(phase)+.43*sin(phase*3.+clock)+.28*sin(phase*7.-beat);
    let tip = .68+.20*shape+.12*motion*sin(clock+sh);
    let angle = -1.85+pow(h,1.6)*(3.91+tip+.1*ripple);
    let r = .16+pow(1.-h,1.67)*2.76+j*(1.40-.85*h)+.109*ripple*h;
    let dx = r*cos(angle);
    let dy = r*sin(angle);
    let q = vec2f(-.48-dx+.19*sin(spin+sh)+.139*ripple*h*h,-.15+dy*.903+swell+.085*sin(9.*h+phase));
    let local = select(select(q,vec2f(1.39,-.35)+vec2f(-.76,.57)*q,back),vec2f(1.01,-.9)+vec2f(.96,.37)*q,close);
    let z = .14+.43*j+select(select(0.,-.84,back),.45,close);
    s.p = vec3f(local,z);
`;
const paper = { metallic: 0, roughness: 0.96, clearcoat: 0, glow: 0.55 };
const crossing: Instrument = {
  id: 'red-crossing',
  label: 'Red Crossing',
  description:
    'Three curling walls of indigo ink throw whitecaps across a vermilion sun. Change the print process in Studio.',
  colors: [
    [8, 27, 65],
    [27, 125, 155],
    [255, 233, 181],
  ],
  controls: ['Crest curl', 'Undertow', 'Sea spray'],
  camera: { distance: 4.8, lens: 38, fStop: 12, bloom: 0.014, exposure: 0.87 },
  optics: { halation: 0.06, starburst: 0, catsEye: 0 },
  sky: { sunElevationDeg: 14, sunAzimuthDeg: 160, turbidity: 5, ozone: 1.3, cloudCover: 0.42, intensity: 0.055 },
  medium: { mode: 'woodblock', amount: 0.42, edgeInk: 0.14, paperGrain: 0.62, pigmentMix: 0.87, strokeSize: 1.45 },
  lights: [['areaLight', { kind: 'rect', x: 0, y: 3.5, z: 3.1, width: 4.6, height: 3, kelvin: 5200, intensity: 0.36 }]],
  surfaces: [
    {
      name: 'Rice paper',
      count: 1,
      steps: 96,
      lanes: 33,
      shadow: false,
      material: { ...paper, glow: 1.13 },
      pattern: `
    s.p = vec3f((2.*t-1.)*4.,w*2.7,-1.87);
    let mist = noise3(vec3f(t*8.,v*22.,.17*sin(spin)));
    s.glow = mix(trim,vec3f(.46,.18,.065),.28*mist+.26*w); `,
    },
    {
      name: 'Rip currents',
      count: 144,
      steps: 132,
      lanes: 7,
      shadow: false,
      material: paper,
      pattern:
        `
    let layerIndex = strip/48u;
    let n = f32(strip%48u);
    let j = (n+v)/48.;
    let h = t*(1.-.128*seed*pow(t,6.));` +
        breaker +
        `
    let line = .5+.5*sin(173.*j+6.*sin(5.*j+5.*h+clock)+3.*h);
    let edge = smoothstep(.83,.94,h+.063*sin(38.*j+beat)+.025*line);
    let froth = max(edge,pow(line,12.)*(.15+.62*h));
    let blue = mix(cold,hot,.47+.42*sin(j*39.+.86*sin(7.*h+clock)));
    s.glow = mix(blue,trim,froth); `,
    },
    {
      name: 'Spindrift',
      count: 630,
      steps: 20,
      lanes: 4,
      shadow: false,
      material: { ...paper, glow: 0.72 },
      pattern:
        `
    let layerIndex = strip/210u;
    let j = seed;
    let h = .76+.22*hashU(strip+53u);` +
        breaker +
        `
    let spray = fract(beat/TAU+hashU(strip+412u));
    let plume = (.165+.88*detail+.14*high)*spray;
    let direction = select(1.,-1.,back);
    let dist = .24+1.32*hashU(strip+61u);
    let d = plume*(.65+.35*t)*dist;
    let width = (.002+.015*seed*seed)*(.1+sin(PI*t));
    s.p += vec3f(direction*(d+.06*sin(12.*d+phase)*spray)+width*w,(1.-spray)*.9*d-.57*spray*spray*dist+width*w,.06);
    s.glow = mix(trim,hot,.25*spray); `,
    },
    {
      name: 'Vermilion sun',
      count: 1,
      steps: 160,
      lanes: 24,
      shadow: false,
      material: { ...paper, glow: 1.5 },
      pattern: `
    let a = TAU*t;
    s.p = vec3f(.95+.55*v*cos(a),.52+.55*v*sin(a)+.13*sin(spin),-1.3);
    s.glow = vec3f(.8,.034,.012)*(.84+.16*v); `,
    },
    {
      name: 'Sea mist',
      count: 135,
      steps: 88,
      lanes: 5,
      shadow: false,
      material: paper,
      pattern: `
    let mist = strip<16u;
    let x = (t*2.-1.)*3.6;
    let y = select(-.68+seed*.51,.65+1.1*seed,mist);
    let u0 = x+.18*sin(spin+id);
    let streak = sin(u0*5.+7.*id+clock)+.45*sin(u0*9.-clock);
    let peak = exp(-pow(abs(x-.58)*1.74,1.55));
    let ridge = .33*peak+.08*sin(x*3.+spin+id*.12)+.037*streak;
    s.p = vec3f(x,y+select(ridge+.084*w,.025*streak+w*.007,mist),select(-1.15+.002*id,-1.2,mist));
    s.glow = select(mix(cold,hot,seed*.8),trim*(.54+.43*seed),mist); `,
    },
    {
      name: 'Tide',
      count: 56,
      steps: 136,
      lanes: 6,
      shadow: false,
      material: paper,
      pattern: `
    let d = (id+v)/56.;
    let x = (2.*t-1.)*3.54;
    let wave = sin(3.*x+5.*d+clock)+.43*cos(15.*x+9.*d-beat);
    s.p = vec3f(x,-.37-1.39*d+.063*wave+.002*w,-.14+.56*d);
    s.glow = mix(mix(cold,hot,.14+.125*wave),trim,.22*pow(abs(w),8.)*seed*seed); `,
    },
  ],
};

// A closed cable with a rotating trefoil centreline. Transport a local frame
// around the cable so the ribs and guard hairs follow the same twist.
const braid = (hair = false) => `
    let a = ${hair ? 'seed' : 't'}*TAU;
    let b = 3.*a+spin;
    let turn = 2.*a-spin;
    let radial = vec3f(cos(turn),sin(turn),0.);
    let azimuth = vec3f(-radial.y,radial.x,0.);
    let depth = vec3f(0.,0.,1.);
    let knot = .23+.23*shape+.058*sin(clock)+.09*bass;
    let r = .68+knot*cos(b);
    let axis = radial*r+depth*(.52*sin(b));
    let tangent = normalize(2.*azimuth*r-radial*(3.*knot*sin(b))+depth*(1.56*cos(b)));
    let north = normalize(cross(tangent,depth));
    let east = cross(north,tangent);
    let roll = 6.*a+clock+.7*sin(b+clock);
    let ripple = .5+.5*cos(21.*a-2.*beat);
    let width = .142+.045*ripple*motion+.069*bass+.055*sin(b-clock);
`;
const soft: Instrument = {
  id: 'soft-signal',
  label: 'Soft Signal',
  description:
    'A living braid of plush cables turns itself inside out. Combed guard hairs follow the twist and shiver on the high notes.',
  colors: [
    [78, 9, 39],
    [248, 53, 36],
    [255, 199, 79],
  ],
  controls: ['Knot depth', 'Rib travel', 'Guard hairs'],
  camera: { distance: 5.4, lens: 37, fStop: 4.9, bloom: 0.045, dolly: 0.3 },
  optics: { halation: 0.16, starburst: 0.06, catsEye: 0.47 },
  fur: {
    mode: 'strands',
    layers: 12,
    length: 0.24,
    density: 182,
    thickness: 0.86,
    taper: 1.5,
    clump: 0.62,
    stiffness: 0.42,
    windStrength: 0.68,
    windFreq: 2.1,
    curl: 0.66,
    gravity: 0.34,
    roughness: 0.38,
    shift: 0.08,
    rootColor: [29, 9, 72],
    tipColor: [246, 98, 142],
  },
  lights: [
    ['spotlight', { x: -2.2, y: 3.2, z: 2.45, color: [255, 187, 124], intensity: 740, angle: 1.24 }],
    ['rimLight', { color: [72, 142, 255], intensity: 1780 }],
    [
      'areaLight',
      {
        kind: 'tube',
        x: -1.46,
        y: 1.4,
        z: -0.72,
        roll: 1.57,
        width: 2.7,
        radius: 0.14,
        gel: 'flame-orange',
        intensity: 15,
      },
    ],
  ],
  surfaces: [
    {
      name: 'Cord',
      count: 6,
      steps: 192,
      lanes: 21,
      material: { hair: 0.91, hairShift: 0.15, roughness: 0.56 },
      pattern:
        braid() +
        `
    let thick = strip==0u;
    let phase = roll+id*(TAU/5.);
    let perch = north*cos(phase)+east*sin(phase);
    let twist = TAU*v;
    let offset = select(width,.0,thick);
    let radius = select(.048+.024*motion,width,thick);
    s.p = axis+perch*offset+radius*(north*cos(twist)+east*sin(twist));
    s.p = rotX(s.p,.09+.65*sin(spin));
    s.p.x *= 1.27;
    s.glow = select(mix(hot,trim,ripple),cold,thick); `,
    },
    {
      name: 'Guard hairs',
      count: 1850,
      steps: 9,
      lanes: 3,
      shadow: false,
      material: { hair: 1, roughness: 0.34 },
      pattern:
        `
    let h = t;
    {` +
        braid(true) +
        `
    let phase = roll+TAU*hashU(strip+55u);
    let tuft = pow(hashU(strip+13u),3.);
    let reach = h*(.06+tuft*(.21*detail+.11*high));
    let angle = phase+.85*reach+w*.0065*(1.-.92*h);
    s.p = axis+(north*cos(angle)+east*sin(angle))*(width+.028+reach)+tangent*reach*(.85+.55*sin(beat+3.*a))-vec3f(0.,.06*h*h,0.);
    s.p = rotX(s.p,.09+.65*sin(spin));
    s.p.x *= 1.27;
    s.glow = mix(hot,trim,h);
    } `,
    },
  ],
};

const instruments = [eclipse, moth, crossing, soft];
export const VISUAL_V3_IDS = instruments.map((d) => d.id);
const controls = (d: Instrument): ParamDef[] => [
  ...['Scale', 'Speed', 'Audio response', ...d.controls].map(
    (label, i): ParamDef => ({
      key: ['size', 'speed', 'drive', 'shape', 'motion', 'detail'][i],
      label,
      kind: 'number',
      min: [0.45, -2, 0, 0, 0, 0][i],
      max: [1.8, 2, 2, 1, 1, 1][i],
      step: 0.01,
      default: [1, 1, 0.88, 0.54, 0.67, 0.58][i],
    }),
  ),
  ...d.colors.map(
    (color, i): ParamDef => ({
      key: ['cold', 'hot', 'trim'][i],
      label: ['Pigment A', 'Pigment B', 'Accent'][i],
      kind: 'color',
      default: color,
    }),
  ),
];
const typeOf = (d: Instrument) => 'v3-' + d.id;
export const INSTRUMENT_NODES: NodeDef[] = instruments.map((d): NodeDef => {
  const surface = (name: unknown) => d.surfaces.find((s) => s.name === name) ?? d.surfaces[0];
  return {
    type: typeOf(d),
    label: d.label,
    description: d.description,
    family: 'form',
    inputs: [],
    outputs: [{ key: 'out', label: 'Form', type: 'strands' }],
    params: [
      {
        key: 'part',
        label: 'Structure',
        kind: 'select',
        default: d.surfaces[0].name,
        options: d.surfaces.map((s) => ({ value: s.name, label: s.name })),
      },
      ...controls(d),
    ],
    panelMaterial: () => ({ albedo: [1, 1, 1], metallic: 0, roughness: 0.4, clearcoat: 0, glow: 0 }),
    shape: (c) => {
      const p = surface(c.v('part'));
      return { kind: 'strip', maxStrips: p.count, steps: p.steps, lanes: p.lanes, castsShadow: p.shadow !== false };
    },
    strand: (c) => `
    let speed = ${c.n('speed')};
    // Use identical phase at both endpoints. Tiny trig errors flip normals on narrow strips.
    let origin = loopOn() && loopTime() == 0.;
    let clock = select(loopSpin(1.13*speed),0.,origin);
    let spin = select(loopSpin(.19*speed),0.,origin);
    let beat = select(loopSpin(2.8*speed),0.,origin);
    let shape = ${c.n('shape')};
    let motion = ${c.n('motion')};
    let detail = ${c.n('detail')};
    let bass = min(1.4,${c.n('drive')}*(.46*u.strain+.39*kick()+.52*u.audio.y));
    let high = min(1.4,${c.n('drive')}*(.48*snare()+.72*u.audio.w));
    let cold = ${c.col('cold')};
    let hot = ${c.col('hot')};
    let trim = ${c.col('trim')};
    let id = f32(strip);
    let seed = hashU(strip+127u);
    let v = panelV;
    let w = v*2.-1.;
    ${surface(c.v('part')).pattern}
    s.root = vec3f(0.,1.1,0.);
    s.p = s.root+s.p*${c.n('size')};
    s.dir = normalize(s.p-s.root+vec3f(0.,.00001,0.));`,
  };
});

export function visualV3Series(build: typeof buildGraph): GraphTemplate[] {
  return instruments.map((d) => ({
    id: d.id,
    label: d.label,
    description: d.description,
    make: () => {
      const specs: Parameters<typeof build>[2] = [];
      const links: Parameters<typeof build>[3] = [];
      const knobs = controls(d);
      for (const p of knobs) {
        const color = p.kind === 'color';
        const group = color ? 'Color' : ['drive', 'speed'].includes(p.key) ? 'Motion' : 'Shape';
        specs.push([
          p.key,
          color ? 'colorControl' : 'expose',
          { name: p.label, group, default: p.default, ...(color ? {} : { min: p.min!, max: p.max! }) },
        ]);
      }
      d.surfaces.forEach((s, i) => {
        const id = 'part' + i;
        specs.push(
          [id, typeOf(d), { part: s.name }],
          [id + 'Mat', 'materialLayer', { albedo: [255, 255, 255], glow: 0, ...s.material }],
          [id + 'Dress', 'dressForm'],
        );
        for (const p of knobs) links.push([p.key, id + '.' + p.key]);
        links.push([id, id + 'Dress.in'], [id + 'Mat', id + 'Dress.material'], [id + 'Dress', 'out.forms']);
      });
      d.lights.forEach(([type, settings], i) => {
        specs.push(['light' + i, type, { ...(type === 'areaLight' ? { visible: 0 } : {}), ...settings }]);
        links.push(['light' + i, 'out.lights']);
      });
      specs.push(
        ['cam', 'camera', { height: 0, orbit: 0, targetY: 1.1, focus: d.camera.distance, ...d.camera }],
        d.sky
          ? ['sky', 'physicalSky', d.sky]
          : ['sky', 'environment', { kind: 'studio', ssr: 0, sunIntensity: 12, strips: 2 }],
        ['lens', 'opticalLens', { caustics: 'off', dispersion: 0.001, streak: 0.001, vignette: 0.24, ...d.optics }],
        ['out', 'output'],
      );
      links.push(['cam', 'out.camera'], ['sky', 'out.environment'], ['lens', 'out.opticalLens']);
      if (d.medium) {
        specs.push(['print', 'artMedium', d.medium]);
        links.push(['print', 'out.artMedium']);
      }
      if (d.fur) {
        specs.push(['coat', 'hairFur', d.fur]);
        links.push(['coat', 'out.fur']);
      }
      // These settings are numeric references in the stage, so they can be
      // modulated directly on a layer without a shader rebuild.
      for (const [name, key] of [
        ['Film halation', 'halation'],
        ['Aperture starburst', 'starburst'],
      ]) {
        specs.push([key, 'expose', { name, group: 'Lens', min: 0, max: 2, default: d.optics[key] }]);
        links.push([key, 'lens.' + key]);
      }
      const index = d.lights.findIndex(([type]) => type === 'areaLight');
      if (index >= 0) {
        specs.push([
          'fill',
          'expose',
          { name: 'Area light', group: 'Lighting', min: 0, max: 48, default: d.lights[index][1].intensity },
        ]);
        links.push(['fill', 'light' + index + '.intensity']);
      }
      return build(d.id, d.label, specs, links, d.description);
    },
  }));
}
