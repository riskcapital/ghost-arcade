import type { EmitContext, NodeDef, ParamDef } from './nodes';

const knob = (key: string, label: string, min: number, max: number, value: number): ParamDef =>
  ({ key, label, min, max, step: 0.01, default: value, kind: 'number' });
const speed = knob('speed', 'Speed', -2, 2, 0.52);
const drive = knob('drive', 'Audio response', 0, 2, 0.85);
const profiles = [
  ['hexagon', 'Hexagons', 6], ['circle', 'Circles', 16], ['cube', 'Cubes', 4],
  ['triangle', 'Triangles', 3], ['pentagon', 'Pentagons', 5], ['octagon', 'Octagons', 8],
] as const;
const menu: NodeDef = {
  type: 'phaseGeometry', label: 'Phase Geometry', family: 'signal',
  description: 'One layer menu for the profile of every connected Phase Cells form.',
  inputs: [], outputs: [{ key: 'out', label: 'Profile', type: 'scalar' }],
  params: [
    { key: 'name', label: 'Name', kind: 'text', default: 'Geometry' },
    { key: 'group', label: 'Group', kind: 'text', default: 'Shape' },
    { key: 'default', label: 'Geometry', kind: 'select', default: 'hexagon',
      options: profiles.map(([value, label]) => ({ value, label })) },
  ],
  signal: c => `param(${c.slot()}u)`,
};

// A layout defines the socket, orientation, dimensions, visibility and
// subdivision of one cell. Emit only the selected choreography per graph.
const layouts = {
  estate: { label: 'Estate', count: 125, code: `
    let cell = vec3f(f32(k%5u),f32(k/5u%5u),f32(k/25u))-vec3f(2.);
    let square = abs(geometry-2.) < 0.5;
    let stagger = select(vec3f(0.),vec3f(0.,.32*sin(cell.x*1.3+.9*cell.z+clock),f32(k%2u)*.49-.2),!square);
    let split = smoothstep(.81,1.24,wave*.62+cut+r*.34-.22+beat*.32);
    let child = vec3f(f32(d&1u),f32((d>>1u)&1u),f32(d>>2u))*2.-1.;
    let turn = vec3f(.12*sin(clock),clock*.36,0.);
    let push = normalize(cell+vec3f(.01))*burst*(.32+r)*pressure;
    let pitch = select(vec3f(.308,.235,.335),vec3f(.29),square);
    let socket = pitch*(cell+stagger)+push;
    let unit = select(.369,.29,square);
    // The first child starts as a whole tile. As it cracks, the other
    // seven emerge at the same socket. Cubes keep the original octants.
    let open = select(smoothstep(.0,.64,split),1.,square);
    let scale3 = select(vec3f(1.,.61,1.),vec3f(1.),square);
    let intact = select(0.,1.,d==0u);
    let extent = select(unit*mix(intact,.48*mix(1.,.32+.6*hashU(id+551u),split),open),unit,wire);
    let local = select(child*scale3*(unit*.245*open*(1.+split*(.66+r))),vec3f(0.),wire);
    let pos = rot3(socket+local,turn);
    let dims = scale3*extent;
    let visible = select((r<.76), (r>.23),wire);` },
  tide: { label: 'Tidal field', count: 391, code: `
    let x = f32(k%23u)-11.;
    let z = f32(k/23u)-8.;
    let location = vec3f(x*.142,0.,(z+.5*f32(k%2u))*.162);
    let crest = sin(4.*location.x+2.3*location.z-clock*2.+sin(clock+location.z*4.));
    let echo = cos(7.*length(location-vec3f(.45*sin(clock),0.,0.))-clock*3.);
    let height = .18+(.54+.3*crest+.21*echo)*(.62+cut*.61+beat*.62);
    let pos = location + vec3f(0.,height*.5-.59+select(0.,burst*(.25+wave),wire),0.);
    let dims = vec3f(.178,height+.022,.178);
    let turn = vec3f(0.,.523599,0.);
    let visible = select((r>.09), (r<.33),wire);` },
  equinox: { label: 'Counterweights', count: 156, code: `
    let ring = f32(k/39u);
    let dir = select(-1.,1.,k/39u%2u==0u);
    let a = TAU*f32(k%39u)/39.+clock*dir*(.21+ring*.11);
    let lift = .36*sin(clock+ring*1.7)+ring*.77-.85+clock*.32;
    let radius = .34+ring*.22+burst*.26*cos(a*3.-clock)+beat*.11;
    let pos = rotY(vec3f(radius*cos(a),radius*sin(a),.07*sin(5.*a+clock)),lift);
    let turn = vec3f(.24*sin(clock*2.+a*4.),lift,a-PI*.5);
    let dim = .047+.026*ring;
    let dims = vec3f(dim,.08+cut*(.14+.11*cos(6.*a+clock*dir))+.14*pressure,dim);
    let visible = select((r<.78),(r>.62),wire);` },
  loop: { label: 'Half twist', count: 192, code: `
    let a = TAU*f32(k)/64.+clock*.45;
    let row = select(1.,0.,k>=128u);
    let tilt = a*.5+clock*.77;
    let w = row*(.154+burst*.22);
    let radius = .84+w*cos(tilt)+.09*cos(a*3.+clock);
    let pos = vec3f(radius*cos(a),w*sin(tilt)+.28*sin(a*2.+clock),radius*sin(a));
    let turn = vec3f(PI*.5,-a,0.);
    let dim = .105+cut*.11+.04*beat;
    let dims = vec3f(dim,.046+.025*wave,dim);
    let visible = select((r<.82),(r>.66),wire);` },
  vault: { label: 'Relay tunnel', count: 252, code: `
    let f = fract(f32(k/18u)/14.+clock*.12);
    let depth = 10.*f-7.55;
    let a = TAU*f32(k%18u)/18.+.4*sin(depth*.87+clock)+clock*.31;
    let radius = 1.03+burst*.4*cos(a*3.+clock+depth)+.12*beat;
    let pos = vec3f(radius*cos(a)+.42*sin(.86*depth+clock),radius*sin(a)+.2*cos(depth+clock),depth);
    let turn = vec3f(.18*cos(depth+clock),0.,a-PI*.5);
    let size = smoothstep(0.,.11,min(f,1.-f));
    let dims = vec3f(.34,.12+cut*.27+.22*pressure,.51)*size;
    let visible = select((r<.64),(r>.46),wire);` },
};
export type PhaseLayout = keyof typeof layouts;
function layoutOf(c: EmitContext): PhaseLayout {
  const key = String(c.v('layout'));
  return Object.prototype.hasOwnProperty.call(layouts, key) ? key as PhaseLayout : 'estate';
}

const cells: NodeDef = {
  type: 'phaseCells', family: 'form', label: 'Phase Cells',
  description: 'Divide an estate, lift a tide, wind a ring, fold a loop or travel a vault. Connect Phase Geometry to change the cross-section live.',
  inputs: [], outputs: [{ key: 'out', label: 'Cells', type: 'blocks' }],
  params: [
    { key: 'layout', label: 'Formation', kind: 'select', default: 'estate',
      options: Object.entries(layouts).map(([value, layout]) => ({ value, label: layout.label })) },
    { key: 'part', label: 'Pass', kind: 'select', default: 'body', options: [
      { value: 'body', label: 'Body' }, { value: 'accent', label: 'Accent' }, { value: 'wire', label: 'Scaffold' }] },
    knob('geometry', 'Profile index', 0, profiles.length-1, 0),
    knob('span', 'Scale', .3, 2, 1), knob('gap', 'Spacing', 0, .8, .07),
    knob('burst', 'Separation', 0, 1, .22), knob('cut', 'Articulation', 0, 1, .54),
    knob('gauge', 'Rail radius (mm)', .5, 12, 2.4), speed, drive,
  ],
  shape: c => {
    const layout = layoutOf(c);
    const packets = c.v('part') === 'wire' ? 48 : layout === 'estate' ? 64 : 8;
    return { kind: 'blocks', maxStrips: layouts[layout].count*packets, steps: 1, lanes: 1 };
  },
  prism: c => `vec2f(array<f32,${profiles.length}>(${profiles.map(p => p[2]+'.0').join(',')})[u32(clamp(round(${c.n('geometry')}),0.,${profiles.length - 1}.))], ${c.v('part') === 'wire' ? c.n('gauge')+' * 0.001' : '0.'})`,
  block: c => {
    const layout = layoutOf(c);
    const wire = c.v('part') === 'wire';
    const children = layout === 'estate' && !wire ? 8 : 1;
    return `let wire = ${wire};
    let id = index / ${wire ? 48 : 8}u;
    let k = id / ${children}u;
    let d = id % ${children}u;
    let geometry = ${c.n('geometry')};
    let r = hashU(k+131u);
    let clock = u.phase*${c.n('speed')};
    let beat = ${c.n('drive')}*(.48*u.strain+.34*kick());
    let wave = .5+.5*cos(clock*1.9+f32(k%5u)*.61+f32(k/5u%5u)*1.08+f32(k/25u)*.48+r);
    let pressure = min(1.,wave*.72+beat);
    let burst = ${c.n('burst')};
    let cut = ${c.n('cut')};
    ${layouts[layout].code}
    let accent = hashU(k+99u)<.39;
    let show = visible && (wire || accent == ${c.v('part') === 'accent'});
    let scale = ${c.n('span')};
    b.center = vec3f(0.,1.1,0.)+pos*scale;
    b.rotation = turn;
    b.size = dims*scale*select(0.,${wire ? '1.04' : "(1.-"+c.n('gap')+")"},show);
    b.glow = vec3f(.95,.52,.26)*(.026+${c.n('drive')}*u.audio.w*.32)*wave*wave;`;
  },
};

const pods: NodeDef = {
  type: 'phasePod', label: 'Lantern Colony', family: 'form',
  description: 'An undulating colony of seed pods and their moons. Each shell encloses a hot nucleus with its own ignition timing.',
  inputs: [], outputs: [{ key: 'out', label: 'Pods', type: 'strands' }],
  params: [
    { key: 'count', label: 'Colonies', kind: 'int', min: 1, max: 48, step: 1, default: 21 },
    knob('size', 'Pod radius', .04, .42, .223), knob('core', 'Nucleus radius', 0, 1, .37),
    knob('spread', 'Orbit', .12, 1.8, .82), knob('swarm', 'Satellites', 0, 1, .81),
    knob('heat', 'Ignition', 0, 1, .61), knob('balance', 'Green fraction', 0, 1, .45),
    { key: 'lime', label: 'Phosphor', kind: 'color', default: [91, 255, 38] },
    { key: 'violet', label: 'Ultraviolet', kind: 'color', default: [157, 35, 255] }, speed, drive,
  ],
  shape: c => ({ kind: 'strip', maxStrips: Number(c.v('count'))*13, steps: 24, lanes: 29 }),
  strand: c => `let k = strip/13u;
    let moon = strip%13u!=0u;
    let clock = u.phase*${c.n('speed')};
    let r = hashU(k+31u);
    let seed = hashU(strip+783u);
    let drive = ${c.n('drive')};
    let pressure = drive*(.62*u.strain+.27*kick());
    let a = f32(k)*2.399963+clock*.32;
    let w = sin(a*3.-clock*1.65);
    let axis = vec3f(cos(a),sin(a),sin(a*2.+clock));
    let orbit = ${c.n('spread')}*(.38+sqrt((f32(k)+.5)/f32(${Number(c.v('count'))}u))*.93+.12*w+.13*pressure);
    let home = vec3f(0.,1.1,0.)+axis*vec3f(1.25,.79,.65)*orbit;
    let radius = ${c.n('size')}*(.42+.76*r*r+.14*pressure);
    let phi = f32(strip)*2.399963+clock*(.52+r);
    let tilt = 2.*hashU(strip+351u)-1.;
    let belt = sqrt(max(0.,1.-tilt*tilt));
    let offset = vec3f(cos(phi)*belt,tilt,sin(phi)*belt)*radius*(1.26+seed*1.05+pressure);
    let size = radius*select(1.,(.052+.27*seed*seed)*${c.n('swarm')},moon);
    s.root = home+select(vec3f(0.),offset,moon);
    s.p = s.root-vec3f(0.,cos(t*PI)*size,0.);
    s.radius = size*max(0.,sin(t*PI));
    let heat = smoothstep(.15,1.15,${c.n('heat')}+.38*w+.23*seed+pressure*.61);
    let tint = select(${c.col('violet')},${c.col('lime')},hashU(strip+217u)<${c.n('balance')});
    s.flat = -3.-clamp(${c.n('core')}+.15*pressure+.08*w,0.,1.);
    s.glow = tint*(.085+.78*heat+drive*u.audio.w*select(.14,.84,moon));`,
};

export const PHASE_FORMS = [menu, cells, pods];
