import type { NodeDef, ParamDef } from './nodes';
import type { GraphTemplate, buildGraph } from './templates';
import type { MeshMaterial } from '../schema';
import { clothFinish, type ClothFabric, type ClothWeave } from '../../forge/apparitionLook';

import { textileWorlds } from './textileWorlds';

type RGB = [number, number, number];
/** The Cloth material node's settings over a fabric (1 = as made). */
type Hand = {
  sheen?: number;
  softness?: number;
  through?: number;
  fuzz?: number;
  weave?: number;
  grain?: number;
  wrap?: number;
  sheenColor?: RGB;
};
type Cut = {
  name: string;
  /** A fabric in the cloth model, or hide (the plain leather finish). */
  fabric: ClothFabric | 'leather';
  /** A weave other than the fabric's own. */
  weave?: ClothWeave;
  hand?: Hand;
  glow?: number;
  shadow?: boolean;
  span?: number;
  count: number;
  steps: number;
  lanes: number;
  pattern: string;
};
type PerformanceControl =
  | string
  | { label: string; max: number; initial: number; toggle?: false }
  | { label: string; toggle: true; initial: 0 | 1 };
export type Design = {
  id: string;
  label: string;
  description: string;
  dyes: [RGB, RGB, RGB];
  shape: string;
  wind: string;
  distance: number;
  cuts: Cut[];
  stage?: {
    key: number;
    rim: number;
    rimColor: RGB;
    haze: number;
    exposure: number;
    bloom: number;
    lens?: number;
    fly?: boolean;
    speed: number;
    macros: [PerformanceControl, PerformanceControl, PerformanceControl];
  };
};

// Flounces and flyaways evaluate the same moving hem. The root samples
// the cut in its own rest coordinates, so the wind cannot detach the fibre.
const flounce = `
    let salt = hashU(u32(petal)+127u);
    let sector = TAU/18.;
    let theta = sector*petal;
    // Time travels out along the log radius, with slower secondary ripples.
    let radius = .006+2.41*along*along;
    let d = log(radius+.008);
    let flow = 6.28*d-1.83*clock;
    let breath = sin(flow+theta*3.)+.48*sin(1.84*flow+theta*6.+clock)+.22*cos(3.4*flow+theta*4.);
    let fold = sin(flow+theta*2.+.71*breath)+.51*sin(1.61*flow-theta*4.+.42*clock);
    let ang = theta+.29*clock+(.52+.94*detail)*d+.11*low*sin(2.*d-clock);
    let lip = smoothstep(0.,.14,across);
    let seam = max(0.,across-.12);
    let bias = (.058+.098*wind)*fold+.041*breath+.016*sin(19.*d+theta*3.+fold+clock)+.022*sin(21.*d+theta+clock)*high;
    let a = ang+bias+sector*(1.64*seam+.11*(1.-lip))+.05*(salt-.5);
    let bulge = .034+.16*radius;
    let z = .16+.38*d+bulge*(.98-.23*(1.-lip)-1.32*seam+.15*breath+.18*sin(PI*seam*1.8)+.084*fold*lip);
    let axis = .116*sin(2.2*d+.69*clock)*radius;
    s.p = vec3f(radius*cos(a)+axis,radius*sin(a)+.062*radius*cos(clock-d*3.),z);
`;
// All coordinates are cut in rest space. The first and last samples
// turn the visible edge back on itself so it takes a narrow grazing light.
const spiral: Design = {
  id: 'felt-current',
  label: 'Felt Current',
  description:
    'A continuous dive through scalloped wool. Bass winds the throat tighter as the cut lips flutter in sequence.',
  dyes: [
    [2, 111, 130],
    [181, 9, 56],
    [244, 125, 16],
  ],
  shape: 'Spiral pitch',
  wind: 'Ruffle',
  distance: 3.48,
  cuts: [
    {
      name: 'Flounces',
      fabric: 'felt',
      hand: { sheen: 0.64, softness: 1.1, through: 0.32, fuzz: 1.34, wrap: 0.42 },
      count: 18,
      steps: 192,
      lanes: 33,
      pattern:
        `
    let petal = id;
    let along = t;
    let across = v;` +
        flounce +
        `
    let i = strip%9u;
    var dye = cold;
    if i==1u || i==6u { dye = mix(hot,vec3f(.087,.003,.026),rand); }
    if i==2u || i==7u { dye = mix(trim,vec3f(.92,.59,.18),.6*rand); }
    if i==3u { dye = mix(vec3f(.89,.72,.49),trim,.08); }
    if i==4u { dye = mix(cold,vec3f(.006,.012,.047),.89); }
    if i==5u { dye = mix(vec3f(.29,.152,.235),hot,.12); }
    if i==8u { dye = mix(cold,vec3f(.205,.299,.22),.77*rand); }
    let edge = exp(-310.*(v-.126)*(v-.126));
    s.glow = dye*(.28+.71*exp(-2.75*seam))*(.61+.39*lip)+vec3f(.076,.061,.031)*edge;
    clothUV = vec2f(3.9*t*t,.48*v);`,
    },
    {
      name: 'Flyaways',
      fabric: 'wool',
      hand: { sheen: 0.31, fuzz: 0.35, through: 0.59 },
      count: 918,
      steps: 12,
      lanes: 3,
      pattern:
        `
    let petal = f32(strip%18u);
    let seed = hashU(strip+173u);
    let along = floor(36.+132.*hashU(strip+509u))/192.;
    let across = .125;` +
        flounce +
        `
    let tangent = vec2f(-sin(a),cos(a));
    let radial = vec2f(cos(a),sin(a));
    let curve = (.011+.041*rand)*sin(PI*t);
    let drift = .36*sin(10.*seed+clock*1.6)+.26*sin(t*6.+petal);
    let span = (.033+.072*seed)*t*(2.*rand-1.+drift*wind);
    let width = (.0015+.00085*seed)*(1.-.94*t)*x;
    let offset = radial*span-tangent*(curve+.024*t+width);
    s.p += vec3f(offset,.012*t+.63*curve+width*.6);
    s.glow = mix(mix(cold,hot,seed),vec3f(.75,.64,.53),.12+.24*rand);
    clothUV=vec2f(t,v);`,
    },
  ],
};

// Closed lenticular cross sections, with a deeply cupped midrib and rounded
// distal ends. The mean opening angle changes from heart to outer whorl.
const bloom: Design = {
  id: 'wool-oracle',
  label: 'Wool Oracle',
  description:
    'An ivory chrysanthemum cut from heavy felt. Concentric ranks roll back from the bud and pass a tremor out to the tips.',
  dyes: [
    [246, 212, 160],
    [123, 48, 14],
    [255, 246, 215],
  ],
  shape: 'Open bud',
  wind: 'Curl',
  distance: 5.44,
  cuts: [
    {
      name: 'Petals',
      fabric: 'wool',
      hand: { sheen: 0.57, softness: 1.24, fuzz: 1.54, through: 0.38, wrap: 0.33 },
      count: 97,
      steps: 48,
      lanes: 29,
      pattern: `
    let ring = sqrt((id+.5)/97.);
    let az = id*2.399963+.165*clock;
    let sway = sin(2.3*clock-8.*ring+2.*sin(az))+.32*sin(3.*az-clock);
    let a = az+(.16+.075*sway)*(1.-t)+.18*ring;
    let curl = (.26+.73*wind+.53*low)*sin(az*5.+1.2*clock+ring*4.);
    let theta = .21+ring*(1.12+.79*detail)+.156*sway+.21*low;
    let length = .31+.412*ring+.13*rand;
    let arch = theta+curl*(t-.34)-.32*t*t;
    let radius = .81*ring+length*t*sin(arch);
    let tip = max(.001,sqrt(max(0.,1.-pow(t,6.))));
    let roll = TAU*v;
    let side = sin(roll);
    let w = (.079+.139*ring)*(.59+.61*t)*tip;
    let across = side*w;
    let rim = (.034+.022*rand)*cos(roll)*tip+.064*side*side*t*tip;
    let reach = radius-rim*cos(arch);
    let z = reach*sin(a)+across*cos(a);
    let lift = .32*(1.-ring*ring)+length*t*cos(arch)+rim*sin(arch)+.033*high*sin(4.*az+clock)*t;
    let h = lift+.057*ring*sin(az*4.+clock)-.344;
    let px = reach*cos(a)-across*sin(a);
    s.p = vec3f(.987*px-.16*h,.517*h-.84*z+.126*px,.847*h+.52*z);
    let ivory = mix(cold,trim,.62*rand+.24*t);
    s.glow = mix(hot,ivory,.43+.56*smoothstep(.05,.86,t))*(.34+.61*t+.072*side*side);
    clothUV = vec2f(1.05*t,.86*v);`,
    },
  ],
};

const ribs: Design = {
  id: 'pleat-fault',
  label: 'Pleat Fault',
  description:
    'A suspended relief of ribbed cloth. A slow torsion wave runs down the stack, opening deep shadow between the folds.',
  dyes: [
    [15, 44, 53],
    [55, 151, 139],
    [246, 208, 150],
  ],
  shape: 'Shear',
  wind: 'Swell',
  distance: 3.72,
  cuts: [
    {
      name: 'Gills',
      fabric: 'velvet',
      weave: 'corduroy',
      hand: { softness: 1.75, through: 0.7, wrap: 0.61 },
      count: 24,
      steps: 190,
      lanes: 25,
      pattern: `
    // Parallel lengths of velvet are gathered around two moving pinches.
    let rank = (id-11.5)/11.5;
    let a = (t-.5)*4.64;
    let pin = a+.44*sin(rank*3.+clock*.65);
    let roll = .29*sin(3.32*pin-1.47*clock+rank*2.3)+.094*sin(6.1*a+4.*rank+clock);
    let sweep = sin(1.53*a-2.4*rank+.7*clock);
    let tuck = cos(3.5*rank+1.7*a-clock);
    let h = rank*1.49+(.49+.31*wind)*roll+.19*sweep+.13*a;
    let lip = smoothstep(0.,.18,v);
    let bend = max(0.,v-.16);
    let w = (.11+.052*detail)*lip+.27*bend*(.34+tuck)+.063*sin(PI*bend);
    let z = .19+.31*sweep+.13*tuck+(.21+.25*low)*roll-.65*bend-.087*(1.-lip);
    let px = a+.37*rank+.13*z+.21*detail*tuck;
    s.p = vec3f(px,h+w+.021*high*sin(5.*a+rank+clock),z);
    let pale = .5+.47*sin(4.85*rank-.53*clock);
    var dye = mix(cold,hot,pale*.81);
    if strip%13u==5u || strip%13u==6u { dye = trim; }
    s.glow = dye*(.17+.78*exp(-4.*bend))*(.63+.37*lip);
    clothUV = vec2f(3.75*t,.328*v);`,
    },
  ],
};

const quilt: Design = {
  id: 'sugar-press',
  label: 'Sugar Press',
  description:
    'A pressure quilt in cyan and raspberry. Padded cells push up against their neighbours and a wave of dye moves across the seams.',
  dyes: [
    [6, 78, 153],
    [253, 15, 103],
    [77, 243, 255],
  ],
  shape: 'Stuffing',
  wind: 'Dye drift',
  distance: 3.34,
  cuts: [
    {
      name: 'Tufts',
      fabric: 'wool',
      weave: 'felt',
      hand: { sheen: 0.55, softness: 1.36, fuzz: 1.46, through: 0.27, wrap: 0.51 },
      count: 128,
      steps: 60,
      lanes: 21,
      pattern: `
    // Radial intersection with the eight Voronoi bisectors of a jittered
    // site. Round the shoulders before they meet at the common seam.
    let site = vec2f(f32(strip%16u),f32(strip/16u));
    let cell = site+vec2f(hashU(strip+47u),hashU(strip+191u))*.56-vec2f(7.78,3.78);
    let a = TAU*t;
    let ray = vec2f(cos(a),sin(a));
    var inv = .01;
    for (var j=0u; j<9u; j++) {
        let delta = vec2f(f32(j%3u),f32(j/3u))-1.;
        let near = strip+j%3u+16u*(j/3u)-17u;
        let b = site+delta+vec2f(hashU(near+47u),hashU(near+191u))*.56-vec2f(7.78,3.78)-cell;
        let edge = 2.*dot(ray,b)/max(.0001,dot(b,b));
        let soften = max(0.,.59-abs(inv-edge))/.59;
        inv = max(inv,edge)+.1475*soften*soften;
    }
    let phase = 1.23*clock;
    let p = cell*.287;
    let beat = .5+.5*cos(4.*p.x+3.*p.y-2.*phase+1.5*sin(3.*p.y+.62*clock));
    let r = .001+sin(v*1.675);
    let extent = 1.026/inv;
    let pos = p+.289*r*extent*ray;
    let y = pos.y+.067*cos(pos.x*2.6+phase)+.032*sin(4.*pos.y-phase);
    let px = pos.x+.056*sin(3.2*pos.y+phase*.7);
    // Ease away from the angular border into a round, stuffed centre.
    let belly = max(0.,1.-dot(pos-p,pos-p)*28.);
    let puff = (.057+.074*detail+.031*rand+.047*beat)*cos(v*1.68)+.029*belly*belly;
    let height = .031*sin(4.45*pos.x+2.*pos.y-1.34*phase);
    s.p = vec3f(px,y,puff*(1.+low*.53*beat)+height-.015*v);
    let band = .53+.46*cos(3.43*p.x+2.18*p.y+1.27*sin(2.5*p.y-phase*wind)+wind*phase);
    let colour = mix(mix(cold,trim,smoothstep(.07,.8,band+.28*(rand-.5))),hot,smoothstep(.76,.97,band+.22*rand+.045*high));
    s.glow = colour*(.55+.45*(1.-smoothstep(.65,1.,v)));
    let grain = rand*TAU;
    clothUV = vec2f(pos.x*cos(grain)-pos.y*sin(grain),pos.y*cos(grain)+pos.x*sin(grain))*1.21;`,
    },
  ],
};
// A torus knot cut along the grain. Each band shares the same moving
// frame, then rolls along its own bias. Narrow contrasting inner bindings
// keep the weave legible even when the whole bundle turns edge on.
const blades: Design = {
  id: 'selvedge',
  label: 'Selvedge',
  description:
    'Interlocked indigo straps with copper stitching. A travelling twist exposes the pale reverse and a narrow scarlet binding.',
  dyes: [
    [10, 25, 59],
    [39, 99, 156],
    [234, 62, 27],
  ],
  shape: 'Fan angle',
  wind: 'Flex',
  distance: 4.99,
  cuts: [
    {
      name: 'Bias strips',
      fabric: 'denim',
      hand: { sheen: 0.68, weave: 2.8, grain: 1.54, through: 0.6, fuzz: 1.28, softness: 1.17 },
      count: 4,
      steps: 192,
      lanes: 33,
      pattern: `
    let phase = t*TAU;
    let loopAngle = 2.*phase+.21*clock;
    let wave = 3.*phase-.42*clock;
    let width = .399+.11*detail+.074*low;
    let orbit = .791+width*cos(wave);
    let radial = vec3f(cos(loopAngle),sin(loopAngle),0.);
    let axis = vec3f(-sin(loopAngle),cos(loopAngle),0.);
    let up = vec3f(0.,0.,1.);
    let tangent = normalize(2.*orbit*axis-3.*width*sin(wave)*radial+up*(1.83*cos(wave)));
    let bitangent = normalize(cross(tangent,radial));
    let normal = cross(bitangent,tangent);
    let roll = phase+.71*sin(4.*phase-clock)*wind+.37*clock+(.09+.21*detail)*id+low*.35;
    let binding = strip==3u;
    let w = select(.134,.038,binding);
    let off = select((id-1.)*.184,.337,binding);
    let arc = off+w*x;
    let ridge = .011*exp(-91.*(abs(x)-.88)*(abs(x)-.88))+.009*x*x;
    let z = .058*id+.028*sin(wave*4.+id-.89*clock)*wind+ridge+.009*high*sin(36.*phase+id);
    let mid = radial*orbit+up*(.61*sin(wave));
    let pt = mid+normal*(cos(roll)*arc-sin(roll)*z)+bitangent*(sin(roll)*arc+cos(roll)*z);
    let lean = .37+.24*sin(.46*clock);
    s.p = vec3f(1.41*pt.x,cos(lean)*pt.y-sin(lean)*pt.z,cos(lean)*pt.z+sin(lean)*pt.y);
    let fade = .15+.74*rand;
    s.glow = mix(cold,hot,fade)*(.68+.26*x*x+.13*sin(phase*8.-id));
    if strip==1u { s.glow = mix(hot,vec3f(.47,.62,.71),.39+.27*rand); }
    if binding { s.glow=trim; }
    clothUV = vec2f(42.*t,v);`,
    },
  ],
};

// A common waist frame keeps the front knot and flying ties sewn to the
// same point as the coat banks. All cloth moves in that frame first.
const waist = `
    let gust = .34+.85*wind+.26*low;
    let swivel = .072+.69*detail*sin(.83*clock);
    let sway = .07*sin(.91*clock);
    let lift = .047*sin(1.82*clock)-.05;
    let side = 1.-2.*f32(strip%2u);`;
const bank = `
    let lean = .045+.099*sin(.75*clock);
    let dx = cos(swivel)*s.p.x+sin(swivel)*s.p.z;
    s.p = vec3f(dx*cos(lean)-s.p.y*sin(lean)+sway,s.p.y*cos(lean)+dx*sin(lean)+lift,cos(swivel)*s.p.z-sin(swivel)*s.p.x);`;
const robes: Design = {
  id: 'empty-dojo',
  label: 'Empty Dojo',
  description:
    'A wind-filled robe with no wearer. A leather obi binds the coat while four red ties trace the wake of each turn.',
  dyes: [
    [4, 8, 24],
    [15, 57, 89],
    [209, 17, 6],
  ],
  shape: 'Turn',
  wind: 'Gale',
  distance: 5.39,
  cuts: [
    {
      name: 'Cowl and coat',
      fabric: 'cotton',
      hand: { through: 0.47, softness: 1.18, wrap: 0.35, sheen: 1.2, fuzz: 0.57, sheenColor: [42, 113, 147] },
      count: 33,
      steps: 92,
      lanes: 33,
      pattern:
        waist +
        `
    let fold = sin(PI*v);
    s.glow = mix(cold,hot,.15+.34*rand);
    if strip==0u {
        // A turned hood with a peaked brow and a deep overhanging return.
        let a = TAU*t;
        let back = smoothstep(.12,1.,v);
        let r = sqrt(max(.0001,1.-back*back))*(.91+.12*exp(-260.*(v-.14)*(v-.14)));
        let y = .739+r*(.303*cos(a)+.056*cos(2.*a)+.035*cos(4.*a));
        let z = .312-.68*v+.094*cos(a)+.095*sin(PI*v*1.82);
        let tuck = .024*sin(8.*a+3.*v)+.013*sin(15.*a+v+clock);
        s.p = vec3f((.279+tuck)*sin(a)*r-.055*v,y-.079*v,z);
        s.glow=mix(cold,hot,.13+.31*smoothstep(.02,.19,v))+vec3f(.019,.048,.065)*exp(-1700.*(v-.132)*(v-.132));
    } else if strip==1u {
        // Deep blue lining recedes beneath the lip, blocking the rear rim.
        let a = TAU*t;
        s.p = vec3f(.253*v*sin(a),.75+.273*v*cos(a),.014+.201*v*v);
        s.glow=cold*.095;
    } else if strip<=5u {
        let j = id-2.;
        let a = t*TAU;
        let r = .219+.045*j+.082*v;
        let y = .663-.055*j-.155*v-.07*cos(a+1.12*j+.33*v);
        s.p=vec3f(r*sin(a),y,.89*r*cos(a)+.029*fold);
        s.glow=mix(cold,hot,.15+.2*fold);
    } else if strip<=9u {
        // Crossing lapels disappear under the obi.
        let j = floor((id-6.)*.5);
        let z = .262+.088*sin(PI*t)+.031*fold+.017*sin(12.*v+t*8.)+.025*side-.031*j;
        s.p=vec3f(side*(.202+.079*j-.416*t+.112*x),.588-.59*t-.068*x,z-.092*t*t);
        s.glow=mix(cold,hot,.17+.26*fold)+vec3f(.012,.021,.027)*exp(-48.*v);
    } else if strip<=19u {
        // Bell sleeves fold over a lifted elbow, then whip out at the cuff.
        let a = floor((id-10.)*.5)*1.256637+1.42*v+.75*t+gust*t*t*sin(3.*t-clock);
        let r = .198+.032*fold+.12*t*t+.014*sin(9.*a+3.*t-clock);
        let reach = .241+.677*t+.103*sin(PI*t);
        let tail = t*t*(.11+.078*rand)*gust;
        s.p=vec3f(side*(reach+.05*r*cos(a))-tail,.441-.572*t+r*cos(a)+.147*t*sin(clock+side)+.046*sin(4.*a+9.*t-clock),r*sin(a)-.223*t+.29*tail);
        s.glow = mix(cold,hot,.15+.24*rand+.16*fold)*(.7+.21*cos(a));
    } else {
        // Coat panels bias around the waist in overlapping, flared gores.
        let j = id-20.;
        let a = j*TAU/13.+.675*v;
        let y = .458-t*(1.22+.29*rand+.16*cos(a));
        let f = smoothstep(.015,1.11,-y);
        let turn = a+f*(1.42+gust+.64*sin(clock*1.5))+.125*sin(t*7.+a-clock);
        let r = .253+.38*max(y,0.)+.59*f+.048*fold-.032*v+.043*sin(6.*a+t*8.)+.026*sin(15.*a+13.*t-1.2*clock);
        let wake = f*(.23+.56*gust+.34*sin(1.4*clock+a));
        let hem = f*(.27+.31*cos(turn+clock)+.095*sin(14.*a+clock)+.09*high);
        s.p=vec3f(r*sin(turn)-wake,y+hem+.032*sin(4.*a)*t,.72*r*cos(turn)+.25*wake*sin(turn+clock));
        s.glow=mix(cold,hot,.09+.4*rand+.16*fold)*(.59+.27*fold+.14*f);
    }
    clothUV=vec2f(.54*t,.136*v);` +
        bank,
    },
    {
      name: 'Obi',
      fabric: 'leather',
      count: 5,
      steps: 96,
      lanes: 21,
      pattern:
        waist +
        `
    let a = TAU*t;
    let r = .373+.003*id+.004*cos(PI*x);
    s.p = vec3f(r*sin(a),-.106+.049*id+.038*x+.024*sin(a+id*.55),.86*r*cos(a));
    s.glow=mix(vec3f(.015,.004,.002),trim,.066+.04*id);
    if strip==2u { s.glow = trim*.48; }
    clothUV=vec2f(9.*t,v);` +
        bank,
    },
    {
      name: 'Ties',
      fabric: 'silk',
      hand: { through: 0.66, grain: 1.45, sheen: 0.8 },
      count: 8,
      steps: 176,
      lanes: 21,
      pattern:
        waist +
        `
    let root = vec3f(.117,-.019,.305);
    if strip<4u {
        let reach = (.87+.74*rand)*gust+.64;
        let phase = 1.93*clock-6.6*t+id*2.31;
        let roll = .51+2.2*t+.91*sin(phase)+.38*high;
        let w = (.061+.025*rand)*x*(1.-.8*t*t);
        let curl = .57*sin(phase)+.085*sin(phase*2.8+.51*id);
        let orbit = t*(3.1+1.52*rand)+.26*sin(phase);
        let z = .32*sin(orbit)-.32*sin(.26*sin(phase))+t*(.44*cos(phase)-.56);
        let arc = side*reach*t*(.81+.32*sin(orbit));
        let y = t*(curl*gust-.49+.47*side+.24*low);
        s.p=root+vec3f(arc+.19*t*sin(phase),y+w*cos(roll),z+w*sin(roll)+.009*sin(v*PI));
    } else if strip<=5u {
        let a = TAU*t;
        s.p=root+vec3f(.079*cos(a)+.069*side,.084*x+.067*sin(a)*side,.084*sin(a)+.022*side);
    } else {
        // Two long calligraphic tails peel free and trace the vortex.
        let a = 4.52*t+.47*sin(1.28*clock-5.*t);
        let r = t*(1.18+.94*gust);
        let w = x*.071*(1.-.85*t);
        s.p=root+vec3f(side*r*cos(a),t*(1.02*sin(a*1.42+clock+side)-.047)+w,r*sin(a)-.22*t+w*cos(3.*a));
    }
    s.glow=trim*(.44+.34*rand+.22*sin(v*PI));
    clothUV=vec2f(9.*t,v);` +
        bank,
    },
  ],
};

const collection = [spiral, bloom, ribs, quilt, blades, robes, ...textileWorlds];

/** Weave depth: the dye shows the yarn at close range. */
const DEPTH = 0.94;
/** A cut's surface (the panel's own, when the form is used alone): the
 *  Cloth node's material over white, so the dye in the strips shows. */
function surface(cut: Cut): MeshMaterial {
  const base = { albedo: [1, 1, 1] as RGB, metallic: 0, roughness: 0.85, clearcoat: 0, glow: 0 };
  if (cut.fabric === 'leather') return { ...base, finish: 'leather', finishAmount: DEPTH };
  const { sheenColor, ...hand } = cut.hand ?? {};
  const finish = clothFinish(cut.fabric, {
    ...hand,
    amount: DEPTH,
    ...(cut.weave ? { pattern: cut.weave } : {}),
    ...(sheenColor ? { sheenColor: sheenColor.map((x) => Math.pow(x / 255, 2.2)) as RGB } : {}),
  });
  return { ...base, glow: cut.glow ?? 0, finish: finish as MeshMaterial['finish'] };
}
const settings = (d: Design): ParamDef[] => [
  { key: 'span', label: 'Scale', kind: 'number', min: 0.4, max: 1.8, step: 0.01, default: 1 },
  { key: 'detail', label: d.shape, kind: 'number', min: 0, max: 1, step: 0.01, default: 0.54 },
  { key: 'wind', label: d.wind, kind: 'number', min: 0, max: 1, step: 0.01, default: 0.65 },
  {
    key: 'speed',
    label: 'Speed',
    kind: 'number',
    min: -2,
    max: 2,
    step: 0.01,
    default: d.stage?.speed ?? (d === robes ? 0.94 : 0.59),
  },
  { key: 'drive', label: 'Audio response', kind: 'number', min: 0, max: 2, step: 0.01, default: 0.94 },
  { key: 'cold', label: 'Ground dye', kind: 'color', default: d.dyes[0] },
  { key: 'hot', label: 'Second dye', kind: 'color', default: d.dyes[1] },
  { key: 'trim', label: 'Accent dye', kind: 'color', default: d.dyes[2] },
  ...(d.stage?.macros.map(
    (control, i): ParamDef => ({
      key: 'performance' + i,
      label: typeof control === 'string' ? control : control.label,
      kind: 'number',
      min: 0,
      max: typeof control === 'string' || control.toggle ? 1 : control.max,
      step: typeof control === 'string' ? 0.01 : 1,
      default: typeof control === 'string' ? [0.68, 0.65, 0.72][i] : control.initial,
    }),
  ) ?? []),
];

export const TEXTILE_NODES: NodeDef[] = collection.map((d): NodeDef => {
  const cut = (value: unknown) => d.cuts.find((c) => c.name === value) ?? d.cuts[0];
  return {
    type: 'cloth-' + d.id,
    label: d.label,
    description: d.description,
    family: 'form',
    panelMaterial: (c) => surface(cut(c.v('cut'))),
    inputs: [],
    outputs: [{ key: 'out', label: 'Fabric', type: 'strands' }],
    params: [
      ...(d.cuts.length > 1
        ? [
            {
              key: 'cut',
              label: 'Pattern',
              kind: 'select' as const,
              default: d.cuts[0].name,
              options: d.cuts.map((c) => ({ value: c.name, label: c.name })),
            },
          ]
        : []),
      ...settings(d),
    ],
    shape: (c) => {
      const { count, steps, lanes, span, shadow = true } = cut(c.v('cut'));
      return {
        kind: 'strip',
        maxStrips: count,
        steps,
        lanes,
        castsShadow: shadow,
        ...(d.stage?.fly ? { span: 128 } : span ? { span } : {}),
      };
    },
    strand: (c) => `let clock = u.phase*${c.n('speed')};
    let detail = ${c.n('detail')};
    let wind = ${c.n('wind')};
    let low = min(1.3,${c.n('drive')}*(.35*u.strain+.38*kick()+.52*u.audio.y));
    let high = min(1.3,${c.n('drive')}*(.42*snare()+.68*u.audio.w));
    let cold = ${c.col('cold')};
    let hot = ${c.col('hot')};
    let trim = ${c.col('trim')};
    let id = f32(strip);
    let rand = hashU(strip+127u);
    let v = panelV;
    let x = v*2.-1.;${
      d.stage
        ? `
    let macroA = ${c.n('performance0')};
    let macroB = ${c.n('performance1')};
    let macroC = ${c.n('performance2')};`
        : ''
    }${cut(c.v('cut')).pattern}
    s.p = vec3f(0.,1.1,0.)+s.p*${d.stage?.fly ? `vec3f(${c.n('span')},${c.n('span')},1.)` : c.n('span')};
    s.root = vec3f(0.,1.1,0.);
    s.dir = normalize(s.p-s.root+vec3f(0.,.00001,0.));`,
  };
});

export function textileSeries(build: typeof buildGraph): GraphTemplate[] {
  return collection.map((d) => ({
    id: d.id,
    label: d.label,
    description: d.description,
    make: () => {
      const specs: Parameters<typeof build>[2] = [];
      const links: Parameters<typeof build>[3] = [];
      for (const p of settings(d)) {
        const color = p.kind === 'color';
        // Like the city's floor switch, a layer checkbox drives a scalar
        // socket so the same signal can also come from a graph or MIDI.
        const macro = d.stage?.macros.find((_, i) => p.key === 'performance' + i);
        if (macro && typeof macro !== 'string' && macro.toggle) {
          specs.push([p.key, 'toggleControl', { name: p.label, group: 'Shape', default: Boolean(p.default) }]);
          continue;
        }
        specs.push([
          p.key,
          color ? 'colorControl' : 'expose',
          {
            name: p.label,
            group: color ? 'Color' : ['speed', 'drive', 'wind'].includes(p.key) ? 'Motion' : 'Shape',
            default: p.default,
            ...(p.step === 1 ? { step: 1 } : {}),
            ...(p.kind === 'number' ? { min: p.min!, max: p.max! } : {}),
          },
        ]);
      }
      d.cuts.forEach((cut, i) => {
        const part = 'panel' + i;
        specs.push(
          [part, 'cloth-' + d.id, d.cuts.length > 1 ? { cut: cut.name } : {}],
          cut.fabric === 'leather'
            ? [
                part + 'Mat',
                'pbrMetal',
                {
                  albedo: [255, 255, 255],
                  metallic: 0,
                  roughness: 0.85,
                  clearcoat: 0,
                  glow: 0,
                  finish: 'leather',
                  finishAmount: DEPTH,
                },
              ]
            : [
                part + 'Mat',
                'clothMaterial',
                {
                  fabric: cut.fabric,
                  albedo: [255, 255, 255],
                  depth: DEPTH,
                  pattern: cut.weave ?? 'fabric',
                  ...(cut.glow ? { glow: cut.glow } : {}),
                  ...cut.hand,
                },
              ],
          [part + 'Dress', 'dressForm'],
        );
        for (const p of settings(d)) links.push([p.key, part + '.' + p.key]);
        links.push([part, part + 'Dress.in'], [part + 'Mat', part + 'Dress.material'], [part + 'Dress', 'out.forms']);
      });
      specs.push(
        [
          'key',
          'spotlight',
          {
            x: -2.55,
            y: d === bloom ? 3.1 : 4.25,
            z: d.stage?.fly ? 3.25 : d === bloom ? 3.5 : 2.36,
            angle: 1.25,
            intensity: d.stage?.key ?? (d === robes ? 372 : d === bloom ? 194 : d === quilt ? 170 : 211),
            softness: 3.2,
            color: [255, 239, 220],
          },
        ],
        [
          'rim',
          'rimLight',
          {
            color: d.stage?.rimColor ?? (d === robes ? [91, 221, 255] : [255, 222, 199]),
            intensity: d.stage?.rim ?? (d === robes ? 550 : d === bloom ? 118 : 157),
          },
        ],
        [
          'cam',
          'camera',
          {
            distance: d.distance,
            orbit: 0,
            lens: d.stage?.lens ?? 36,
            targetY: 1.1,
            height: 0,
            focus: d.distance - 0.31,
            fStop: d.stage?.fly ? 16 : d.stage ? 6.3 : 5.6,
            bloom: d.stage?.bloom ?? 0.009,
            exposure: d.stage?.exposure ?? (d === robes ? 0.63 : 0.72),
          },
        ],
        [
          'env',
          'environment',
          {
            kind: 'studio',
            vignette: 0.16,
            caustics: 'off',
            streak: 0,
            ...(d.stage ? { ssr: 0, dispersion: 0.001 } : {}),
          },
        ],
        ['out', 'output'],
      );
      if (d.stage) {
        specs.push(['haze', 'smoke', { haze: d.stage.haze }]);
        links.push(['haze', 'out.smoke']);
      }
      links.push(['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera'], ['env', 'out.environment']);
      return build(d.id, d.label, specs, links, d.description);
    },
  }));
}
