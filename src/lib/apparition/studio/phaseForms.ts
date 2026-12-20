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
  estate: { label: 'Colonnade', count: 125, code: `
    // Five tiers on each of 25 columns. Every tier is one tall prism that
    // cracks into a 2x2x2 stack, the stack twists with height and the
    // skyline breathes as a slow swell crosses the plan.
    let cx = f32(k%5u)-2.;
    let cz = f32(k/5u%5u)-2.;
    let tier = f32(k/25u);
    let column = k%25u;
    let swell = sin(clock*.58+cx*.83+cz*.61);
    let rise = 2.05+1.35*swell+1.15*hashU(column+417u)+beat*.7;
    let grow = select(clamp(rise-tier,0.,1.),1.,tier<.5);
    let ripple = .5+.5*sin(clock*1.7-(cx+cz)*.74+tier*.66);
    let storey = .5;
    let lift = tier*(storey+burst*(.05+.09*r)*(.4+ripple)*(1.+pressure));
    let split = smoothstep(.9,1.25,wave*.55+cut+r*.3-.25+beat*.3);
    let open = smoothstep(0.,.64,split);
    let child = vec3f(f32(d&1u),f32((d>>1u)&1u),f32(d>>2u))*2.-1.;
    let intact = select(0.,1.,d==0u);
    let whole = vec3f(.18,storey*.92*grow,.18);
    let share = mix(intact,.47*mix(1.,.38+.55*hashU(id+551u),split),open);
    let local = select(child*whole*.26*open*(1.+split*(.55+r)),vec3f(0.),wire);
    let twist = (tier*.19+.06*cz)*(.35+.65*ripple)*(.6+burst)+clock*.05;
    let spin = vec3f(0.,clock*.09+.3,0.);
    let socket = vec3f(cx*.33,lift+whole.y*.5-1.12,cz*.33);
    let pos = rot3(socket+rotY(local,twist),spin);
    let turn = vec3f(0.,twist+spin.y,0.);
    let dims = whole*select(share,1.,wire);
    let visible = select(grow>.02,(grow>.02)&&(r>.58),wire);` },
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
  description: 'Seed pods ride a slow braided stream round a three-lobed knot, each trailing a spiral wake of moons. Bass swells every core and a kick sends a wave along the stream.',
  inputs: [], outputs: [{ key: 'out', label: 'Pods', type: 'strands' }],
  params: [
    { key: 'count', label: 'Colonies', kind: 'int', min: 1, max: 48, step: 1, default: 40 },
    knob('size', 'Pod radius', .04, .42, .1), knob('core', 'Core size', 0, 1, .45),
    knob('spread', 'Stream size', .12, 1.8, .86), knob('swarm', 'Satellites', 0, 1, .81),
    knob('heat', 'Ignition', 0, 1, .61), knob('balance', 'Color scatter', 0, 1, .35),
    { key: 'lime', label: 'Phosphor', kind: 'color', default: [34, 236, 150] },
    { key: 'cobalt', label: 'Cobalt', kind: 'color', default: [38, 118, 255] },
    { key: 'violet', label: 'Ultraviolet', kind: 'color', default: [146, 58, 255] }, speed, drive,
  ],
  shape: c => ({ kind: 'strip', maxStrips: Number(c.v('count'))*13, steps: 24, lanes: 29 }),
  strand: c => `let k = strip/13u;
    let j = strip%13u;
    let moon = j!=0u;
    let clock = u.phase*${c.n('speed')};
    let r = hashU(k+31u);
    let seed = hashU(strip+783u);
    let drive = ${c.n('drive')};
    let pressure = drive*(.62*u.strain+.27*kick());
    // A conveyor round a trefoil facing the camera. Pods braid round the
    // line and their moons trail behind them in spiral wakes.
    let lag = select(0.,f32(j)*(.0095+.0045*seed),moon);
    let ride = fract(f32(k)/f32(${Number(c.v('count'))}u)+r*.012+clock*.034)-lag;
    let a = TAU*ride;
    let lobe = 1.+.42*cos(3.*a);
    let reach = ${c.n('spread')}*(1.+.1*pressure);
    let knotP = vec3f(lobe*cos(2.*a),.6*lobe*sin(2.*a),.5*sin(3.*a))*reach;
    let swell = pow(.5+.5*sin(TAU*ride*3.-clock*2.3),6.)*(.45+pressure);
    let radius = ${c.n('size')}*(.42+.76*r*r+.14*pressure)*(1.+.3*swell);
    let away = normalize(vec3f(knotP.x,knotP.y,0.)+vec3f(.0001,0.,0.));
    let theta = r*TAU+a*2.+clock*.4+select(0.,f32(j)*.95+clock*1.2,moon);
    let tube = reach*(.04+.1*r)*(1.+.9*swell)+select(0.,radius*(.75+.09*f32(j)),moon);
    let home = vec3f(0.,1.1,0.)+knotP+(away*cos(theta)+vec3f(0.,0.,sin(theta)))*tube;
    let fade = 1.-f32(j)/14.;
    let hot = clamp(${c.n('core')}+.15*pressure+.12*swell,.05,.95);
    let size = radius*select(.45+.55*hot,(.06+.26*seed*seed)*fade*${c.n('swarm')},moon);
    s.root = home;
    s.p = s.root-vec3f(0.,cos(t*PI)*size,0.);
    s.radius = size*max(0.,sin(t*PI));
    let heat = smoothstep(.15,1.15,${c.n('heat')}+.42*swell+.23*seed+pressure*.61-.12);
    let hue = fract(ride+${c.n('balance')}*(r-.5))*3.;
    let blend = smoothstep(0.,1.,fract(hue));
    let tint = select(select(mix(${c.col('violet')},${c.col('lime')},blend),mix(${c.col('cobalt')},${c.col('violet')},blend),hue<2.),mix(${c.col('lime')},${c.col('cobalt')},blend),hue<1.);
    s.flat = -2.;
    s.glow = tint*(.12+.88*heat+drive*u.audio.w*select(.14,.84,moon));`,
};

export const PHASE_FORMS = [menu, cells, pods];
