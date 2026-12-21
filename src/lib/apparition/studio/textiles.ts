import type { NodeDef, ParamDef } from './nodes';
import type { GraphTemplate, buildGraph } from './templates';
import type { MeshMaterial } from '../schema';
import { clothFinish, type ClothFabric, type ClothWeave } from '../../forge/apparitionLook';

type RGB = [number, number, number];
/** The Cloth material node's settings over a fabric (1 = as made). */
type Hand = { sheen?: number; softness?: number; through?: number; fuzz?: number; grain?: number; wrap?: number; sheenColor?: RGB };
type Cut = {
  name: string;
  /** A fabric in the cloth model, or hide (the plain leather finish). */
  fabric: ClothFabric | 'leather';
  /** A weave other than the fabric's own. */
  weave?: ClothWeave;
  hand?: Hand;
  count: number;
  steps: number;
  lanes: number;
  pattern: string;
};
type Design = {
  id: string;
  label: string;
  description: string;
  dyes: [RGB, RGB, RGB];
  shape: string;
  wind: string;
  distance: number;
  cuts: Cut[];
};

// Coordinates on the uncut bolt are independent of the animated position.
// Each pattern supplies a cut, its dye, and the ratio of length to width.
const spiral: Design = {
  id: 'felt-current',
  label: 'Felt Current',
  description:
    'A continuous dive through scalloped wool. Bass winds the throat tighter as the cut lips flutter in sequence.',
  dyes: [
    [5, 116, 145],
    [213, 16, 77],
    [255, 160, 38],
  ],
  shape: 'Spiral pitch',
  wind: 'Ruffle',
  distance: 3.55,
  cuts: [
    {
      name: 'Flounces',
      fabric: 'felt',
      hand: { sheen: 1.35, softness: 0.9 },
      count: 21,
      steps: 176,
      lanes: 25,
      pattern: `
    let sector = TAU/21.;
    let theta = id*sector;
    let radius = .012+2.37*t*t;
    let depth = log(radius+.007);
    let flow = depth*6.7-clock*1.72;
    let accordion = sin(flow+theta*4.)+.46*sin(flow*1.86-theta*7.+clock)+.24*sin(3.53*flow+theta*5.);
    let bias = depth*(.69+detail*.91+.15*low)+.28*clock+.07*sin(clock+3.*depth);
    let wave = (.036+.063*wind+.021*high)*accordion+.013*sin(flow*5.+theta*3.+clock*.8);
    let lip = exp(-54.*v*v);
    let a = theta+bias+wave+(v*1.72+.12*lip)*sector;
    let z = .28+.38*depth+(.11+.17*radius)*(.86-v+.15*sin(PI*v)-.27*lip+.21*accordion);
    s.p = vec3f(radius*cos(a),radius*sin(a),z);
    let k = strip%7u;
    var dye = mix(cold,vec3f(.008,.019,.057),.91*rand);
    if k==1u || k==5u { dye = mix(hot,vec3f(.14,.009,.032),.72*rand); }
    if k==2u || k==6u { dye = mix(trim,hot,.78*rand*rand); }
    if k==3u { dye = mix(vec3f(.98,.86,.64),trim,.4*rand); }
    if k==4u { dye = mix(cold,vec3f(.44,.26,.39),.34+.66*rand); }
    s.glow = dye*(.43+.57*exp(-1.38*v)) + vec3f(.08,.057,.031)*lip;
    clothUV = vec2f(6.*t,v);`,
    },
  ],
};

const bloom: Design = {
  id: 'wool-oracle',
  label: 'Wool Oracle',
  description:
    'An ivory chrysanthemum cut from heavy felt. Concentric ranks roll back from the bud and pass a tremor out to the tips.',
  dyes: [
    [255, 237, 196],
    [203, 141, 85],
    [255, 253, 244],
  ],
  shape: 'Open bud',
  wind: 'Curl',
  distance: 4.36,
  cuts: [
    {
      name: 'Petals',
      fabric: 'wool',
      hand: { wrap: 0.35, through: 0.25, fuzz: 0.6, sheen: 0.9 },
      count: 105,
      steps: 56,
      lanes: 21,
      pattern: `
    let rank = sqrt((id+.48)/104.);
    let theta = id*2.399963+.21*clock;
    let a = theta+.3*t*(1.-rank)+.1*t*sin(theta+clock);
    let breath = sin(1.53*clock-6.*rank+1.6*sin(theta));
    let start = rank*(.88+.17*detail);
    let lift = .12+.39*(1.-rank)+.09*rank*sin(PI*t)-.18*(1.-t)*(1.-t);
    let bend = t*(.65+wind*1.56+.6*low+.36*breath)*rank;
    let width = (.163+.113*rank)*(.88+.21*t)*sqrt(max(.0001,1.-pow(t,10.)));
    let d = start+(.19+.34*rank)*t*(.7+.64*detail)-.096*t*t*sin(bend);
    let offset = x*width;
    let y = lift+t*(.27+.12*(1.-rank)+.049*breath+.112*low)+.16*t*sin(bend-1.)+.065*x*x*t+.016*high*sin(10.*t+clock+a);
    let z = d*sin(a)+offset*cos(a);
    s.p = vec3f(d*cos(a)-offset*sin(a),.68*y-.734*z-.35,.734*y+.68*z);
    s.glow = mix(mix(hot,cold,.48+.49*rand),trim,t*t)*(.51+.49*t);
    clothUV = vec2f(2.*t,v);
    // A single felt cup closes the space below the overlapping petals.
    if strip==104u {
        let radial = (.002+v)*(1.16+.22*detail);
        let zc = radial*sin(TAU*t);
        let yc = .082+.37*pow(1.-v,2.)+.11*v*v;
        s.p = vec3f(radial*cos(TAU*t),.68*yc-.734*zc-.35,.734*yc+.68*zc);
        s.glow = mix(hot,cold,.41+.25*v)*.66;
        clothUV = vec2f(4.*t,v);
    }`,
    },
  ],
};

const ribs: Design = {
  id: 'pleat-fault',
  label: 'Pleat Fault',
  description:
    'A suspended relief of ribbed cloth. A slow torsion wave runs down the stack, opening deep shadow between the folds.',
  dyes: [
    [17, 56, 74],
    [102, 198, 207],
    [252, 212, 160],
  ],
  shape: 'Shear',
  wind: 'Swell',
  distance: 3.46,
  cuts: [
    {
      name: 'Gills',
      fabric: 'velvet',
      weave: 'corduroy',
      hand: { sheen: 1, softness: 1.25 },
      count: 27,
      steps: 144,
      lanes: 27,
      pattern: `
    let y = (id-13.)*.097;
    let w = (t-.5)*3.95;
    let a = 3.3*w-1.83*y+.85*clock;
    let b = 1.88*w+4.3*y-.83*clock;
    let swell = (.15+.22*wind+.073*low)*sin(a)+.104*cos(b)+.046*sin(2.*a-b+clock);
    let roll = sin(PI*v);
    let drift = .13*sin(a+.56*y)+(.16+.13*detail)*cos(b)+.042*cos(2.*a+y);
    let z = .46+swell-.6*v+.059*roll+.022*cos(3.*b+1.7*clock)*high;
    let h = y+drift*.6+(.1+.13*detail)*roll-.13*v+.12*w;
    s.p = vec3f(w+.16*z+.11*sin(5.*y+clock),h,z);
    s.glow = mix(cold,hot,.52+.44*sin(id*.51+.6*clock));
    if strip%9u==3u { s.glow = trim; }
    s.glow *= .46+.54*(1.-v);
    clothUV = vec2f(6.*t,v);`,
    },
  ],
};

const quilt: Design = {
  id: 'sugar-press',
  label: 'Sugar Press',
  description:
    'A pressure quilt in cyan and raspberry. Padded cells push up against their neighbours and a wave of dye moves across the seams.',
  dyes: [
    [0, 76, 165],
    [255, 15, 132],
    [103, 244, 255],
  ],
  shape: 'Stuffing',
  wind: 'Dye drift',
  distance: 3.45,
  cuts: [
    {
      name: 'Tufts',
      fabric: 'velvet',
      weave: 'felt',
      hand: { sheen: 0.9, softness: 1.2 },
      count: 240,
      steps: 54,
      lanes: 17,
      pattern: `
    let row = strip/20u;
    let cx = (f32(strip%20u)-9.75+.5*f32(row%2u))*.213;
    let cy = (f32(row)-5.5)*.18446;
    let a = TAU*t;
    let edge = cos(atan2(sin(6.*a),cos(6.*a))/6.);
    let phi = v*1.72+.001;
    let radius = .111*sin(phi)/mix(1.,edge,.88*smoothstep(.09,1.12,phi));
    let px = cx+radius*cos(a);
    let py = cy+radius*sin(a);
    let force = sin(5.*cx+4.*cy-2.7*clock+2.*sin(2.*cx-clock));
    let z = (.106+.108*detail+.042*force+.053*low)*cos(phi)+.039*rand+.049*force;
    s.p = vec3f(px+.065*sin(py*4.+clock)+.021*cos(px*5.-py*3.),py+.088*cos(4.*px+clock)+.035*sin(5.4*py-px),z);
    let dye = sin(cx*3.3+cy*2.9+1.31*sin(cy*3.-clock*wind)+clock*wind)+.56*rand;
    s.glow = mix(mix(cold,trim,smoothstep(-.61,.84,dye)),hot,smoothstep(.92,1.13,dye+.11*high));
    clothUV = vec2f(1.2*px,1.2*py);`,
    },
  ],
};

const blades: Design = {
  id: 'selvedge',
  label: 'Selvedge',
  description:
    'A fan of bias-cut indigo. Topstitched edges turn into the light and the panels bend like a deck of cards under a thumb.',
  dyes: [
    [18, 34, 82],
    [38, 102, 172],
    [162, 199, 228],
  ],
  shape: 'Fan angle',
  wind: 'Flex',
  distance: 3.52,
  cuts: [
    {
      name: 'Bias strips',
      fabric: 'denim',
      hand: { sheen: 1.4 },
      count: 18,
      steps: 88,
      lanes: 29,
      pattern: `
    let signY = 1.-2.*f32(strip%2u);
    let j = f32(strip/2u)-4.;
    let a = j*(.131+.121*detail)+.41*signY+.28*sin(clock+.62*j);
    let flex = sin(clock*1.8-4.*t+.6*j+signY);
    let h = 2.*t-.61+.26*flex+.11*low*sin(j+clock);
    let w = x*.37;
    let z = .086*j+.12*signY+(.12+.28*wind+.11*low)*flex*t+.061*x*x+.036*high*w;
    s.p = vec3f(j*.38+.65*h*sin(a)+w*cos(a),signY*(.17+h*cos(a)-w*sin(a)),z);
    s.glow = mix(cold,hot,rand);
    if strip%4u==0u { s.glow = trim; }
    clothUV = vec2f(3.2*t,v);`,
    },
  ],
};

// The figure is empty. A deep cowl and crossing lapels conceal the support
// point while the wind catches the skirt, then the much lighter belt ends.
const robes: Design = {
  id: 'empty-dojo',
  label: 'Empty Dojo',
  description:
    'A wind-filled robe with no wearer. A leather obi binds the coat while four red ties trace the wake of each turn.',
  dyes: [
    [13, 23, 46],
    [35, 95, 113],
    [245, 42, 20],
  ],
  shape: 'Turn',
  wind: 'Gale',
  distance: 4.48,
  cuts: [
    {
      name: 'Cowl and coat',
      fabric: 'cotton',
      weave: 'plain',
      hand: { through: 1.6, sheen: 1.2 },
      count: 23,
      steps: 96,
      lanes: 33,
      pattern: `
    let gust = wind+.39*low;
    let turn = detail*.72*sin(clock)+.16;
    let side = 1.-2.*f32(strip%2u);
    s.glow = mix(cold,hot,.22+.38*rand);
    if strip==0u {
        // A pointed hood, with a folded edge and a recessed interior.
        let a = t*TAU;
        let r = sqrt(max(.0001,1.-v*v))*(1.+.067*sin(a*7.+3.*v)+.09*exp(-v*15.));
        let h = .699+(.31+.043*cos(a*4.))*cos(a)*r-.094*v;
        s.p = vec3f(.248*sin(a)*r-.051,h,.196-.545*v+.068*cos(a)+.048*sin(PI*7.*v)*exp(-8.*v));
        s.glow = mix(cold,hot,.18+.53*exp(-13.*v))*(1.-.93*smoothstep(.08,.63,v));
        clothUV = vec2f(3.6*t,v);
    } else if strip<=12u {
        let base = f32(strip-1u)*TAU/12.;
        let flare = t*t*(.19+gust*.24);
        let angle = base+.74*v+turn+.08*sin(t*7.+base-clock)+flare*(1.8+1.41*detail);
        let y = .49-t*(1.32+.26*rand)-.23*pow(t,4.)*sin(base+clock);
        let pleat = .052*sin(v*PI)+.021*cos(2.*PI*v+5.*t+base)+.012*high*cos(v*PI*3.+11.*t-clock);
        let waist = 1.-smoothstep(.02,.14,abs(y+.04));
        let r = .278-.126*waist+.109*exp(-37.*(t-.09)*(t-.09))+.038*sin(8.*t+1.)+flare+pleat-.051*v;
        s.p = vec3f(r*sin(angle)-.58*flare,y,.75*r*cos(angle)+.24*flare*sin(base+clock));
        clothUV = vec2f(4.*t,v);
    } else if strip<=14u {
        let w = .111*x;
        s.p = vec3f(side*(.227-.52*t+w),.53-.72*t-.069*x,.25+.052*sin(PI*t)+.041*cos(PI*x)-.035*side);
        s.glow = mix(cold,hot,.37+.31*cos(PI*x));
        clothUV = vec2f(4.*t,v);
    } else {
        let angle = f32((strip-15u)/2u)*PI*.5+1.94*v+turn+t*t*gust;
        let h = .195+.047*sin(PI*t*2.)+.11*t*t+.04*sin(PI*v)-.052*v;
        let reach = .278+.54*t+.14*gust*t*t;
        s.p = vec3f(side*(reach+.79*h*cos(angle)),.38-.56*t+h*cos(angle)-.093*t*sin(clock*1.2+side),h*sin(angle)-.151*t);
        clothUV = vec2f(2.5*t,v);
    }
    let a = turn+.106*sin(clock);
    s.p = vec3f(cos(a)*s.p.x+sin(a)*s.p.z,s.p.y+.034*sin(clock*1.9),cos(a)*s.p.z-sin(a)*s.p.x);`,
    },
    {
      name: 'Obi',
      fabric: 'leather',
      count: 4,
      steps: 100,
      lanes: 17,
      pattern: `
    let a = t*TAU;
    let r = .405+.004*id+.009*cos(x*PI);
    s.p = vec3f(r*sin(a),-.13+id*.057+.041*x+.043*cos(a+id*.83)+.034*sin(clock*1.9),.84*r*cos(a));
    s.glow = trim*(.23+.17*id);
    clothUV = vec2f(14.*t,v);`,
    },
    {
      name: 'Ties',
      fabric: 'silk',
      hand: { through: 1.5 },
      count: 5,
      steps: 128,
      lanes: 17,
      pattern: `
    let side = 1.-2.*f32(strip%2u);
    let gust = wind+.37*low;
    let wave = 7.*t-clock*2.4+id;
    let roll = 2.8*t+sin(wave)+.32*high;
    let w = (.045+.019*rand)*x*(1.-.51*t*t);
    let pivot = .16+.72*detail*sin(clock);
    let reach = t*(.86+.92*rand+.36*gust);
    let y = -.064+.034*sin(clock*1.9);
    s.p = vec3f(.417*sin(pivot)+side*reach,y-.38*t+.55*gust*t*sin(wave)+w*cos(roll),.38*cos(pivot)+.41*t*cos(wave*.68)+w*sin(roll));
    if strip==4u {
        let a = TAU*t;
        s.p = vec3f(.415*sin(pivot)+.09*cos(a),y+.091*x,.367*cos(pivot)+.092*sin(a)-.014*x);
    }
    s.glow = trim*(.66+.28*rand+.17*high);
    clothUV = vec2f(10.*t,v);`,
    },
  ],
};

const collection = [spiral, bloom, ribs, quilt, blades, robes];

/** Weave depth: the dye shows the yarn at close range. */
const DEPTH = 0.94;
/** A cut's surface (the panel's own, when the form is used alone): the
 *  Cloth node's material over white, so the dye in the strips shows. */
function surface(cut: Cut): MeshMaterial {
  const base = { albedo: [1, 1, 1] as RGB, metallic: 0, roughness: 0.85, clearcoat: 0, glow: 0 };
  if (cut.fabric === 'leather') return { ...base, finish: 'leather', finishAmount: DEPTH };
  const { sheenColor, ...hand } = cut.hand ?? {};
  const finish = clothFinish(cut.fabric, {
    ...hand, amount: DEPTH, ...(cut.weave ? { pattern: cut.weave } : {}),
    ...(sheenColor ? { sheenColor: sheenColor.map((x) => Math.pow(x / 255, 2.2)) as RGB } : {}),
  });
  return { ...base, finish: finish as MeshMaterial['finish'] };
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
    default: d === robes ? 0.94 : 0.59,
  },
  { key: 'drive', label: 'Audio response', kind: 'number', min: 0, max: 2, step: 0.01, default: 0.94 },
  { key: 'cold', label: 'Ground dye', kind: 'color', default: d.dyes[0] },
  { key: 'hot', label: 'Second dye', kind: 'color', default: d.dyes[1] },
  { key: 'trim', label: 'Accent dye', kind: 'color', default: d.dyes[2] },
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
      const { count, steps, lanes } = cut(c.v('cut'));
      return { kind: 'strip', maxStrips: count, steps, lanes, castsShadow: true };
    },
    strand: (c) => `let clock = u.phase*${c.n('speed')};
    let detail = ${c.n('detail')};
    let wind = ${c.n('wind')};
    let low = min(1.3,${c.n('drive')}*(.71*u.strain+.24*kick()+.19*u.audio.y));
    let high = min(1.3,${c.n('drive')}*(.42*snare()+.68*u.audio.w));
    let cold = ${c.col('cold')};
    let hot = ${c.col('hot')};
    let trim = ${c.col('trim')};
    let id = f32(strip);
    let rand = hashU(strip+127u);
    let v = panelV;
    let x = v*2.-1.;${cut(c.v('cut')).pattern}
    s.p = vec3f(0.,1.1,0.)+s.p*${c.n('span')};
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
        specs.push([
          p.key,
          color ? 'colorControl' : 'expose',
          {
            name: p.label,
            group: color ? 'Color' : ['speed', 'drive', 'wind'].includes(p.key) ? 'Motion' : 'Shape',
            default: p.default,
            ...(p.kind === 'number' ? { min: p.min!, max: p.max! } : {}),
          },
        ]);
      }
      d.cuts.forEach((cut, i) => {
        const part = 'panel' + i;
        specs.push(
          [part, 'cloth-' + d.id, d.cuts.length > 1 ? { cut: cut.name } : {}],
          cut.fabric === 'leather'
            ? [part + 'Mat', 'pbrMetal', { albedo: [255, 255, 255], metallic: 0, roughness: 0.85, clearcoat: 0, glow: 0, finish: 'leather', finishAmount: DEPTH }]
            : [part + 'Mat', 'clothMaterial', {
              fabric: cut.fabric, albedo: [255, 255, 255], depth: DEPTH, pattern: cut.weave ?? 'fabric', ...cut.hand,
            }],
          [part + 'Dress', 'dressForm'],
        );
        for (const p of settings(d)) links.push([p.key, part + '.' + p.key]);
        links.push(
          [part, part + 'Dress.in'],
          [part + 'Mat', part + 'Dress.material'],
          [part + 'Dress', 'out.forms'],
        );
      });
      specs.push(
        [
          'key',
          'spotlight',
          { x: -2.6, y: 4.3, z: 2.7, angle: 1.12, intensity: d === robes ? 1690 : 1040, softness: 2.7 },
        ],
        [
          'rim',
          'rimLight',
          { color: d === robes ? [91, 221, 255] : [255, 222, 199], intensity: d === robes ? 1960 : 790 },
        ],
        [
          'cam',
          'camera',
          {
            distance: d.distance,
            orbit: 0,
            lens: 36,
            targetY: 1.1,
            height: 0,
            focus: d.distance - 0.31,
            fStop: 5.6,
            bloom: 0.024,
          },
        ],
        ['env', 'environment', { kind: 'studio', vignette: 0.16, caustics: 'off', streak: 0 }],
        ['out', 'output'],
      );
      links.push(['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera'], ['env', 'out.environment']);
      return build(d.id, d.label, specs, links, d.description);
    },
  }));
}
