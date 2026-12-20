import type { NodeDef, ParamDef } from './nodes';
import type { GraphTemplate, buildGraph } from './templates';
import { layerSwitch, negativePlate, plateControls } from './negativePlate';

type RGB = [number, number, number];
type Layer = {
  label: string; count: number; steps: number; lanes: number;
  pigment: RGB; metal: number; rough: number; glow: number;
  prism?: [number, number]; // sides, wire radius (zero for solid)
  shadow?: boolean;
};
type Study = {
  id: string; label: string; description: string;
  colors: [RGB, RGB]; lens: number; distance: number; height?: number; orbit?: number;
  aperture?: number; bloom?: number; speed?: number; detail: string; motion: string;
  layers: Layer[]; body: (part: number) => string; plate?: boolean;
};
const silk: RGB = [168,181,195];
const ink: RGB = [15,12,23];
const line = (label:string, count:number, steps:number, lanes:number, pigment:RGB, glow:number,
  metal=.24, rough=.32, shadow=true): Layer =>
  ({label,count,steps,lanes,pigment,metal,rough,glow,shadow});
const cut = (label:string, count:number, sides:number, wire:number, pigment:RGB, glow:number): Layer =>
  ({...line(label,count*(wire ? 48 : 8),1,1,pigment,glow,.61,.17,!wire),prism:[sides,wire]});

// Three populations travel the same torn loop. Fibers in a lock share the
// large undulation, separate into smaller curls, then fray at different ends.
const lichen: Study = {
  id:'lichen-negative', label:'Lichen Negative', plate:true,
  description:'A wind-torn herbarium of lichen, loose flax and vermilion roots. Move the photographic plate across the fibers or dissolve it into the sky.',
  colors:[[103,151,34],[255,64,12]], lens:41, distance:4.08, speed:.48, aperture:6, bloom:.012,
  detail:'Fray', motion:'Crosswind',
  layers:[
    line('Flax',1360,96,4,[139,141,155],.34,.12,.6,false),
    line('Lichen',1260,12,6,[25,40,8],.49,.08,.78),
    line('Roots',114,96,6,[135,30,5],.77,.17,.38),
    line('Seed hair',224,96,4,[96,96,98],.23,.22,.32,false),
  ],
  body: part => `let id = strip/12u;
    let lock = hashU(id+716u);
    let f = ${['.78*hashU(id+8u)+.37*t-.08','.29+.322*hashU(id+81u)+.029*(r-.5)','.39+(.24+.24*lock)*t','.27+.32*lock'][part]};
    let a = f*TAU+.14*sin(.53*clock);
    let fil = f32(strip)*2.399963;
    let v = 3.6*a-clock*.68;
    let arch = vec3f(1.17*cos(a),.665*sin(a)-.37*cos(a)+.13*sin(3.*a+clock*.51),.42*cos(2.*a-clock*.37));
    let tuft = vec3f(cos(17.*a+2.*lock),sin(11.*a+lock*5.),sin(9.*a))*.127;
    let sway = vec3f(sin(v),cos(v*.8),sin(1.7*v))*(.089+.17*motion+.073*low);
    let bend = vec3f(sin(8.*a+lock*7.+clock),cos(10.*a+lock*4.),sin(5.*a+clock+lock*4.));
    let dir = vec3f(cos(fil),sin(fil),cos(fil*1.3));
    let grain = vec3f(sin(a*67.+fil),sin(a*43.+fil),cos(a*36.+fil));
    let edge = max(0.,sin(PI*t));
    let spine = arch+sway+tuft*.53+bend*(.045+.16*detail);
    ${part === 1 ? `let radius = (.009+.043*r*r)*(.5+detail);
    s.p = spine+tuft*.65+dir*.102+vec3f(0.,-radius*cos(t*PI),0.);
    s.radius = radius*edge;
    s.flat = -2.;
    s.glow = cool*(.14+.75*r+.24*high);` :
    `let wind = vec3f(sin(17.*a+fil+.6*clock),cos(21.*a+fil+clock),sin(12.*a+fil-clock));
    s.p = spine+dir*(.024+.034*r)+wind*(.004+.026*detail)+grain*(.003+.008*detail)
          ${part===3?'+t*(dir*.29+vec3f(-.17,.66,0.))+wind*t*.069+grain*t*t*.056':''};
    s.radius = ${['(.00072+.0035*r*r*r)','','(.001+.009*r*r*r)','.0013'][part]}*edge*(.75+.24*sin(11.*a+fil));
    s.glow = ${part===2 ? 'warm*(.25+.63*r+high*.4)' : 'vec3f(.21+.53*r+.09*high)'};`}`,
};

// Crystal Dimension's repeated folded sector becomes rotating banks of
// cut stones. The brass cages are centered on the very same sockets.
const crystal: Study = {
  id:'spectral-bore', label:'Spectral Bore', colors:[[2,193,239],[255,32,91]],
  description:'A kaleidoscope of interleaved garnet and cyan crystals. Bass opens the iris while glints chase through the metal settings.',
  detail:'Fluting', motion:'Twist', distance:2.62, lens:25, aperture:7, bloom:.103, speed:.72,
  layers:[cut('Garnet',384,3,0,[94,9,45],1.18),cut('Beryl',384,6,0,[11,77,111],1.34),cut('Gilt',384,3,.004,[255,163,71],1.05)],
  body: part => `let id = index/${part===2?48:8}u;
    let tier = f32(id/16u);
    let f = fract(tier/24.+clock*.095);
    let z = f*11.-8.63;
    let side = f32(id%16u);
    let slot = side*TAU/16.;
    let a = slot+clock*.18+motion*(.47*z+.45*sin(z*.87-clock))${part===1?'+.19634954':''};
    let ridge = .5+.5*cos(8.*slot+z*1.45-clock);
    let radius = .97+.26*low+.21*ridge${part===1?'+.24':''};
    let shine = pow(.5+.5*cos(4.*slot-z*2.+clock*3.),6.);
    let fade = smoothstep(0.,.1,min(f,1.-f));
    b.center = vec3f(radius*cos(a),radius*sin(a),z${part===1?'+.16':''});
    b.rotation = vec3f(.35+detail*.48*sin(z+slot*4.),.17*sin(slot*8.),a-PI*.5);
    b.size = vec3f(.35,.32+detail*(.28+.46*ridge)+.28*low,.49)*fade*${[1.0,.77,1.045][part].toFixed(3)};
    b.glow = ${['mix(warm,cool,ridge*.28)','mix(cool,warm,ridge*.22)','vec3f(1.,.62,.19)'][part]}*(.035+.19*ridge+shine*(.52+high));`,
};

// Organic Dimension. A folded membrane and its meridians use one polar
// equation so the cage follows the swelling cell at every latitude.
const ovum: Study = {
  id:'ovum-drift', label:'Ovum Drift', colors:[[17,125,255],[99,255,210]],
  description:'Swim between breathing blue organelles. Cilia comb the current and luminous meridians follow each change in pressure.',
  detail:'Lobes', motion:'Current', distance:2.68, lens:29, speed:.59, bloom:.125, aperture:2.5,
  layers:[line('Vesicles',72,36,33,[8,36,88],2.7,.36,.18),
    line('Meridians',72*13,48,5,[26,110,163],1.9,.38,.17,false),
    line('Cilia',72*19,28,4,[8,70,100],2.3,.18,.31,false)],
  body: part => `let id = strip/${[1,13,19][part]}u;
    let f = fract(hashU(id+783u)+clock*.091);
    let a = f32(id)*2.399963+clock*.17;
    let seed = hashU(id+311u);
    let rad = .81+1.63*hashU(id+19u)+.24*motion*cos(3.*a-clock);
    let home = vec3f(rad*cos(a),rad*.77*sin(a),f*9.-6.61);
    let size = (.117+.478*seed*seed)*smoothstep(0.,.13,min(f,1.-f))*(1.+low*.22);
    let h = ${part===2?'.21+.58*hashU(strip+221u)':'t'};
    let phase = clock*1.4+seed*TAU;
    let ring = size*max(0.,sin(PI*h))*(.94+.22*detail*cos(PI*5.*h+phase));
    let az = f32(strip%${part===1?13:19}u)*TAU/${part===1?'13.':'19.'}+h*2.+phase*.47;
    let axis = vec3f(cos(az),0.,sin(az));
    let pulse = pow(.5+.5*cos(phase+TAU*h+seed*9.),5.);
    s.p = home-vec3f(0.,size*cos(PI*h),0.);
    ${part===0?`s.radius = ring;
    s.flat = -3.21-.19*low;
    s.glow = mix(cool,warm,seed*.6)*(.26+.58*pulse+high*.24);`:
    `s.p += axis*ring;
    ${part===2?`s.p += size*t*(axis*.34+vec3f(.27*sin(7.*t+phase+az),.24*cos(6.*t-phase),-.37-motion*t*1.5));
    s.radius = size*.008*(1.-t*t);`:'s.radius = size*.012*max(0.,sin(PI*h));'}
    s.glow = mix(cool,warm,pulse)*(.04+.58*pulse+high*.29);`}`,
};

const duct: Study = {
  id:'photon-duct', label:'Photon Duct', colors:[[42,211,255],[249,28,182]],
  description:'Thin hoops square off into a corridor. Longitudinal conductors stay on the bends as a wave rolls along the walls.',
  detail:'Square to round', motion:'Bank', distance:2.5, lens:22, speed:.81, aperture:9, bloom:.16,
  layers:[line('Rings',108,128,6,ink,3.2,.48,.16,false),line('Rails',64,160,6,ink,2.9,.42,.17,false)],
  body: part => `let f = ${part?'t':'fract(f32(strip)/108.+clock*.116)'};
    let z = f*13.-10.67;
    let a = ${part?'TAU*f32(strip)/64.':'t*TAU'};
    let x = cos(a);
    let y = sin(a);
    let square = 1./max(.01,max(abs(x),abs(y)));
    let turn = motion*(.32*z+.5*sin(.87*z-clock*.8));
    let radius = mix(square,1.,detail)*(.96+.063*sin(4.*z-clock)+.17*low);
    let scan = pow(.5+.5*cos(z*2.36-clock*4.+2.*a),9.);
    let pos = vec3f(1.35*x,y,0.)*radius;
    s.p = rotZ(pos,turn)+vec3f(.49*sin(.47*z-clock*.5),.16*cos(.63*z-clock*.6),z);
    s.radius = ${part?'.003':'.006'}*smoothstep(0.,.057,min(f,1.-f))*(1.+high*.73);
    s.glow = mix(cool,warm,.5+.46*cos(z*1.4+a*2.+clock))*(.09+scan*(.72+high)+.12*low)*(.24+.76*f);`,
};

const roots: Study = {
  id:'white-rot', label:'White Rot', colors:[[234,213,156],[211,255,41]],
  description:'Fungal fans bifurcate through a dark understory. Pulses run down the roots to fruiting tips.',
  detail:'Branch spread', motion:'Tropism', distance:4.34, height:.48, lens:38, speed:.5, bloom:.089,
  layers:[line('Hyphae',7*255,12,5,[118,77,49],1.42,.15,.49),
    line('Seed cases',7*128,8,9,[118,97,22],3.1,.28,.26)],
  body: part => `let family = strip/${part?128:255}u;
    let id = ${part?'strip%128u+128u':'strip%255u+1u'};
    let depth = floor(log2(f32(id)));
    let phi = f32(family)*TAU/7.+.25*clock;
    var pos = vec3f(0.);
    var heading = phi;
    var segment = vec3f(0.);
    var start = vec3f(0.);
    for (var j=0u; j<8u; j++) {
        if (f32(j)<=depth) {
            let branch = id>>u32(depth-f32(j));
            let seed = hashU(branch+family*271u);
            let bias = select(-1.,1.,branch%2u==1u);
            heading += bias*(.079+detail*.38)*select(1.,0.,j==0u)+motion*.24*sin(clock+phi+seed*5.);
            start = pos;
            segment = vec3f(cos(heading),.68*sin(heading),.81*(seed-.5)+.48*cos(phi*3.+clock))*
                      (.296*pow(.82,f32(j))*(1.+.21*low));
            pos += segment;
        }
    }
    let pulse = pow(.5+.5*cos(.98*(depth+${part?'1.':'t'})-clock*3.+phi),12.);
    ${part?`let rad = .003+.014*r*r*(1.+.66*high);
    s.p = pos-vec3f(0.,rad*cos(t*PI),0.);
    s.radius = rad*max(0.,sin(t*PI));
    s.flat = -2.;`:`s.p = mix(start,pos,t)+vec3f(-segment.y,segment.x,.007)*(.104*sin(PI*t));
    s.radius = .015*pow(.72,depth+t);`}
    s.glow = mix(cool,warm,pulse)*(.096+.71*pulse+.16*high);`,
};

// Circumcenters of adjacent triangles are endpoints of one Voronoi edge.
// A bounded jitter of the equilateral seed lattice keeps its triangulation.
const lace: Study = {
  id:'synapse-lace', label:'Synapse Lace', colors:[[126,64,255],[255,153,91]],
  description:'A living Voronoi veil twists through space. A signal lights its junctions, then follows the membrane.',
  detail:'Cell disorder', motion:'Fold', distance:3.16, height:.14, lens:34, speed:.46, aperture:2, bloom:.14,
  layers:[line('Synapses',23*15*3,14,6,[91,48,96],2.35,.46,.18),line('Ganglia',23*15*2,10,11,ink,3.6,.38,.2)],
  body: part => `let id = strip/${part?2:3}u;
    let ix = id%23u;
    let iy = id/23u;
    let axis = strip%${part?2:3}u;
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
    let p = ${part?'qa':'mix(qa,qb,t)'};
    let z = motion*(.91*sin(.42*p.x+.24*p.y-clock)+.6*cos(.52*p.y+clock*.67));
    let pulse = pow(.5+.5*cos(.65*p.x+.43*p.y-clock*3.2),9.);
    let rad = ${part?'.013+.033*pulse+.009*r':'.0038+.004*pulse'};
    s.p = vec3f(.156*p.x,.156*p.y,z+.14*low*sin(p.x));
    ${part?`s.p.y -= rad*cos(t*PI);
    s.radius = rad*max(0.,sin(PI*t));
    s.flat = -3.37;`:'s.radius = rad;'}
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
  id:'ink-voltage', label:'Ink Voltage', colors:[[255,44,18],[243,181,108]],
  description:'A dancer of black lacquer and ember. Pressure floods a stroke, then pulls it into hundreds of dry brush hairs.',
  detail:'Brush pressure', motion:'Flourish', lens:37, distance:4.14, aperture:3, bloom:.095, speed:.56,
  layers:[line('Lacquer',9,192,11,[41,13,31],.29,.69,.22),line('Dry brush',480,176,4,[69,17,28],2.1,.32,.31,false)],
  body: part => `let group = f32(strip%9u);
    let a = TAU*t*1.48+clock*.47+group*.152;
    let x = 1.08*sin(a)+.44*sin(2.21*a-clock*.81);
    let y = .52*cos(1.93*a+clock*.74)+.41*motion*sin(4.*a+clock);
    let z = .62*sin(1.4*a-clock*.69)+.24*cos(a*4.);
    let edge = max(0.,sin(t*PI));
    let force = edge*(.044+.5+.48*sin(a*3.-clock+group*.23))*(.66+.54*low);
    let tip = pow(.5+.5*cos(a*2.-clock*2.7),6.);
    s.p = vec3f(x,y,z);
    ${part?`let seed = f32(strip)*2.399963;
    let offset = vec3f(cos(seed),sin(seed),sin(seed*.4));
    s.p += offset*(.017+detail*(.05+force*.22)*r)+.021*sin(13.*a+seed)*offset;
    s.radius = (.0007+.0027*r*r)*edge*(.65+force);`:`s.radius = force*(.027+.185*detail);
    s.flat = .93;`}
    s.glow = mix(cool,warm,tip)*(.035+tip*.72+high*.34)*${part?'(.2+.8*r)':'force'};`,
};

const jewel: Study = {
  id:'fault-jewel', label:'Fault Jewel', colors:[[39,253,191],[255,58,159]],
  description:'An exploding geode cut along the eight faces of an octahedron. Thin gilded splinters hang where the heavy shards have left.',
  detail:'Cleavage', motion:'Shear', distance:4.66, height:.46, lens:37, bloom:.077, speed:.37,
  layers:[cut('Bismuth',8*45,3,0,[119,108,155],1.24),cut('Seams',8*45,3,.0023,[238,185,109],1.4),
    cut('Needles',8*45,5,0,[33,21,64],1.1)],
  body: part => `let id = index/${part===1?48:8}u;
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
    b.center = rotY(rotX(tile+normal*(lift*${[1,.57,1.48][part].toFixed(2)}),roll),turn);
    b.rotation = vec3f(acos(clamp(plane.y,-1.,1.)),theta,0.)+vec3f(.15,.27,-.22)*motion*pulse;
    b.size = ${part===2?'vec3f(.018,.13+.52*seed*seed,.018)':'vec3f(.138,.17+.22*seed,.155)'};
    b.glow = mix(cool,warm,.5+.5*sin(3.*seed+row*.41+clock))*(.025+.44*pulse+.24*high)*(.42+.58*seed);`,
};

const collapse: Study = {
  id:'fall-in', label:'Fall In', colors:[[142,105,255],[215,243,255]],
  description:'A scaffolding buckles into an orbital knot, collapses to a stellar core and springs open. Take over the collapse with Gravity.',
  detail:'Gravity', motion:'Buckle', distance:4.68, height:.77, orbit:.48, lens:39, bloom:.102, speed:.52,
  layers:[line('Bonds',729*3,16,4,[40,39,107],1.68,.42,.27,false),line('Atoms',729,9,11,[57,44,91],3.7,.48,.23)],
  body: part => `let id = strip/${part?1:3}u;
    let axis = strip%3u;
    let dir = vec3f(select(0.,1.,axis==0u),select(0.,1.,axis==1u),select(0.,1.,axis==2u));
    let grid = vec3f(f32(id%9u),f32(id/9u%9u),f32(id/81u))-vec3f(4.);
    let point = (grid+dir*${part?'0.':'t'})*.213;
    let dist = length(point);
    let fold = clamp(.43-.45*cos(clock*1.8)+detail-.48+.35*low,0.,1.);
    let phase = 4.*dist-clock*2.1;
    let knot = normalize(point+vec3f(.003))*(.84+.13*sin(phase+point.y*3.));
    let pos = mix(point,knot,smoothstep(.08,.69,fold))*(1.-.89*smoothstep(.73,1.,fold));
    let pulse = pow(.5+.5*cos(phase),7.);
    s.p = rotY(rotX(pos,motion*fold*point.z*1.6),clock*.56+fold*point.y*2.8*motion);
    ${part?`let radius = .008+.017*pulse+.011*high;
    s.p.y -= radius*cos(t*PI);
    s.radius = radius*max(0.,sin(t*PI));
    s.flat = -2.;`:'s.radius = select(.0016+.0009*low,0.,dot(dir,grid)>3.5);'}
    s.glow = mix(cool,warm,pulse)*(.072+.67*pulse+.16*high);`,
};

// Continuous terrain samples in world coordinates. All rakes share the
// moving height field so no row changes shape when it crosses the near seam.
const terrain: Study = {
  id:'rift-survey', label:'Rift Survey', colors:[[38,170,165],[255,108,41]],
  description:'Travel between two eroded ridgelines. The valley runs forward under a moving topographic survey and the bass lifts its fault lines.',
  detail:'Erosion', motion:'Relief', distance:2.48, lens:23, height:.31, speed:.76, aperture:12, bloom:.078,
  layers:[line('Strata',364,160,5,[17,39,41],.53,.19,.58,false),line('Contours',91,160,5,ink,2.75,.29,.38,false)],
  body: part => `let z = ${part?'f32(strip*4u)':'f32(strip)'}*.046-14.56;
    let x = (t-.5)*15.;
    let w = z-clock*1.38;
    let delta = abs(x+.64*sin(w*.7));
    let basePoint = vec3f(x*.89,w*.86,1.23);
    let rock = noise3(basePoint)*.52+noise3(basePoint*2.44)*.25+noise3(basePoint*6.74)*.13;
    let seam = abs(noise3(basePoint*1.4));
    let ridge = smoothstep(.32,3.2,delta)*(.49+.51*abs(sin(x*1.42+rock*2.+w*.37)));
    let h = -.83+(.82+motion*1.9+low*.46)*ridge+rock*(.57+detail)-detail*.32*seam;
    let wave = pow(.5+.5*sin(w*1.6+clock*4.-x*.42),9.);
    s.p = vec3f(x,h${part?'+.027':''},z);
    s.radius = ${part?'.006':'.031'};
    s.glow = mix(cool,warm,smoothstep(.01,1.71,h+wave*.52))*(.07+.34*ridge+wave*(.39+.43*high))*(.18+.82*smoothstep(-14.,-1.,z));`,
};

export const fieldStudies = [lichen, crystal, ovum, duct, roots, lace, inkStudy, jewel, collapse, terrain];

const settings = (study: Study): ParamDef[] => [
  { key:'span',label:'Scale',kind:'number',min:.35,max:2,step:.01,default:1 },
  { key:'detail',label:study.detail,kind:'number',min:0,max:1,step:.01,default:study===duct?.21:.52 },
  { key:'motion',label:study.motion,kind:'number',min:0,max:1,step:.01,default:.58 },
  { key:'speed',label:'Speed',kind:'number',min:-2,max:2,step:.01,default:study.speed??.5 },
  { key:'drive',label:'Audio response',kind:'number',min:0,max:2,step:.01,default:.87 },
  { key:'cold',label:'Pigment A',kind:'color',default:study.colors[0] },
  { key:'hot',label:'Pigment B',kind:'color',default:study.colors[1] },
];

const namespace = (code: string, id: string) =>
  code.replace(/\b(site|circum)\(/g, (_, fn) => `study_${id}_${fn}(`);

function form(study: Study): NodeDef {
  const blocks = !!study.layers[0].prism;
  const part = (label: unknown) => Math.max(0,study.layers.findIndex(l=>l.label===label));
  const emit: NonNullable<NodeDef['strand']> = c => {
    const body = namespace(study.body(part(c.v('layer'))), c.id);
    return `let clock = u.phase*${c.n('speed')};
    let detail = ${c.n('detail')};
    let motion = ${c.n('motion')};
    let low = ${c.n('drive')}*(.57*u.strain+.32*kick()+.14*u.audio.y);
    let high = ${c.n('drive')}*(.38*snare()+.67*u.audio.w);
    let cool = ${c.col('cold')};
    let warm = ${c.col('hot')};
    let r = hashU(strip+1431u);
    ${body}
    ${blocks?'b.center':'s.p'} = vec3f(0.,1.1,0.)+${blocks?'b.center':'s.p'}*${c.n('span')};
    ${blocks?'b.size':'s.radius'} *= ${c.n('span')};`;
  };
  return {
    type:'study-'+study.id, label:study.label, description:study.description, family:'form',
    inputs:[], outputs:[{key:'out',label:'Form',type:blocks?'blocks':'strands'}],
    params:[{ key:'layer',label:'Structure',kind:'select',default:study.layers[0].label,
      options:study.layers.map(({label})=>({value:label,label})) },...settings(study)],
    shape:c=>{
      const l = study.layers[part(c.v('layer'))];
      return { kind:blocks?'blocks':'strip', maxStrips:l.count, lanes:l.lanes, steps:l.steps, castsShadow:l.shadow };
    },
    helpers: study===lace?c=>namespace(laceHelpers,c.id):undefined,
    ...(blocks ? { block:emit, prism:(c:Parameters<typeof emit>[0])=>{
      const [sides,gauge]=study.layers[part(c.v('layer'))].prism!;
      return `vec2f(${sides}.0,${gauge.toFixed(5)})`;
    } } : { strand:emit }),
  };
}

export const STUDY_NODES: NodeDef[] = [negativePlate, layerSwitch,...fieldStudies.map(form)];

export function studySeries(build:typeof buildGraph): GraphTemplate[] {
  return fieldStudies.map(study=>({
    id:study.id, label:study.label, description:study.description,
    make:()=>{
      const specs: Parameters<typeof build>[2] = [];
      const links: Parameters<typeof build>[3] = [];
      const control = (p:ParamDef,group:string,toggle=false) => {
        const name = p.label;
        specs.push([p.key,toggle?'layerSwitch':p.kind==='color'?'colorControl':'expose',
          {name,group,default:toggle?Boolean(p.default):p.default,...(p.kind==='number'&&!toggle?{min:p.min!,max:p.max!}:{})}]);
      };
      const params = settings(study);
      params.forEach(p=>control(p,p.kind==='color'?'Color':['speed','drive'].includes(p.key)?'Motion':'Shape'));
      study.layers.forEach((l,i)=>{
        const id = 'part'+i;
        specs.push([id,'study-'+study.id,{layer:l.label}],
          [id+'Mat','pbrMetal',{albedo:l.pigment,metallic:l.metal,roughness:l.rough,glow:l.glow,clearcoat:.28,
            ...(study===jewel?{finish:'iridescent',finishAmount:.72}:{})}],
          [id+'Dress','dressForm']);
        params.forEach(p=>links.push([p.key,id+'.'+p.key]));
        links.push([id,id+'Dress.in'],[id+'Mat',id+'Dress.material'],[id+'Dress','out.forms']);
      });
      if(study.plate){
        specs.push(['window','negativePlate']);
        plateControls.forEach(p=>{
          control(p,['air','ground','horizon'].includes(p.key)?'Landscape':'Floating negative',['ground','plate','air'].includes(p.key));
          links.push([p.key,'window.'+p.key]);
        });
        links.push(['window','out.picture']);
      }
      const height=study.height??0;
      specs.push(['key','spotlight',{x:-2.4,y:4.2,z:2.1,angle:1.04,intensity:study.plate?810:1090,softness:2.3}],
        ['rim','rimLight',{color:study.plate?[244,241,233]:study.colors[1],intensity:study.plate?740:1250}],
        ['cam','camera',{distance:study.distance,lens:study.lens,orbit:study.orbit??0,targetY:1.1,height,
          focus:Math.hypot(study.distance,height),fStop:study.aperture??4,bloom:study.bloom??.08}],
        ['env','environment',{kind:'studio',vignette:study.plate?0:.22,caustics:'off',streak:.001}],
        ['out','output']);
      links.push(['key','out.lights'],['rim','out.lights'],['cam','out.camera'],['env','out.environment']);
      return build(study.id,study.label,specs,links,study.description);
    },
  }));
}
