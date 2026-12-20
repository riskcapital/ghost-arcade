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
  description: 'A colony of seed pods and their moons: a drifting cloud or a braided stream round a three-lobed knot. Glass shells stay dark until a Glow Chase lights them; Lanterns glow on their own.',
  inputs: [], outputs: [{ key: 'out', label: 'Pods', type: 'strands' }],
  params: [
    { key: 'layout', label: 'Formation', kind: 'select', default: 'cloud', options: [
      { value: 'cloud', label: 'Drifting cloud' }, { value: 'stream', label: 'Braided stream' }] },
    { key: 'shell', label: 'Shells', kind: 'select', default: 'glass', options: [
      { value: 'glass', label: 'Dark glass' }, { value: 'lantern', label: 'Lanterns' }] },
    { key: 'count', label: 'Colonies', kind: 'int', min: 1, max: 48, step: 1, default: 21 },
    knob('size', 'Pod radius', .04, .42, .2), knob('core', 'Core size', 0, 1, .45),
    knob('spread', 'Spread', .12, 1.8, .82), knob('swarm', 'Satellites', 0, 1, .81),
    knob('heat', 'Ignition', 0, 1, .61), knob('balance', 'Color scatter', 0, 1, .35),
    { key: 'lime', label: 'Phosphor', kind: 'color', default: [34, 236, 150] },
    { key: 'cobalt', label: 'Cobalt', kind: 'color', default: [38, 118, 255] },
    { key: 'violet', label: 'Ultraviolet', kind: 'color', default: [146, 58, 255] }, speed, drive,
  ],
  shape: c => ({ kind: 'strip', maxStrips: Number(c.v('count'))*13, steps: 24, lanes: 29 }),
  strand: c => {
    const count = `${Number(c.v('count'))}u`;
    const stream = c.v('layout') === 'stream';
    // Cloud: golden-angle homes, each moon on its own belt round its pod.
    // Stream: pods braid round a trefoil facing the camera, moons trail behind.
    const place = stream ? `
    let lag = select(0.,f32(j)*(.0095+.0045*seed),moon);
    let ride = fract(f32(k)/f32(${count})+r*.012+clock*.034)-lag;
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
    let fade = 1.-f32(j)/14.;` : `
    let ride = f32(k)/f32(${count});
    let a = f32(k)*2.399963+clock*.32;
    let swell = .5+.5*sin(a*3.-clock*1.65);
    let axis = vec3f(cos(a),sin(a),sin(a*2.+clock));
    let orbit = ${c.n('spread')}*(.38+sqrt((f32(k)+.5)/f32(${count}))*.93+.12*(2.*swell-1.)+.13*pressure);
    let radius = ${c.n('size')}*(.42+.76*r*r+.14*pressure);
    let phi = f32(strip)*2.399963+clock*(.52+r);
    let tilt = 2.*hashU(strip+351u)-1.;
    let belt = sqrt(max(0.,1.-tilt*tilt));
    let home = vec3f(0.,1.1,0.)+axis*vec3f(1.25,.79,.65)*orbit
      +select(vec3f(0.),vec3f(cos(phi)*belt,tilt,sin(phi)*belt)*radius*(1.26+seed*1.05+pressure),moon);
    let fade = 1.;`;
    return `let k = strip/13u;
    let j = strip%13u;
    let moon = j!=0u;
    let clock = u.phase*${c.n('speed')};
    let r = hashU(k+31u);
    let seed = hashU(strip+783u);
    let drive = ${c.n('drive')};
    let pressure = drive*(.62*u.strain+.27*kick());${place}
    let hot = clamp(${c.n('core')}+.15*pressure+.12*swell,.05,.95);
    let size = radius*select(${stream ? '.45+.55*hot' : '1.'},(.06+.26*seed*seed)*fade*${c.n('swarm')},moon);
    s.root = home;
    s.p = s.root-vec3f(0.,cos(t*PI)*size,0.);
    s.radius = size*max(0.,sin(t*PI));
    let heat = smoothstep(.15,1.15,${c.n('heat')}+.42*swell+.23*seed+pressure*.61-.12);
    let hue = fract(ride+${c.n('balance')}*(r-.5))*3.;
    let blend = smoothstep(0.,1.,fract(hue));
    let tint = select(select(mix(${c.col('violet')},${c.col('lime')},blend),mix(${c.col('cobalt')},${c.col('violet')},blend),hue<2.),mix(${c.col('lime')},${c.col('cobalt')},blend),hue<1.);
    s.flat = ${c.v('shell') === 'lantern' ? '-2.' : '-3.-hot'};
    s.glow = tint*(.12+.88*heat+drive*u.audio.w*select(.14,.84,moon));`;
  },
};

/** Route of a chaser: which element the light reaches at step n (head h). */
const routes: Record<string, { label: string; code: string }> = {
  spiral: { label: 'In order', code: 'let at = (n + h*span) % count;' },
  lanes: { label: 'Three lanes', code: 'let at = (n*3u + h%3u + (h/3u)*span) % count;' },
  star: { label: 'Star hops', code: 'let at = (n*hop + h*span) % count;' },
  scatter: { label: 'Scatter', code: 'let at = u32(hashU(n*2654435761u + h*977u + 41u)*f32(count)) % count;' },
};

const chase: NodeDef = {
  type: 'glowChase', label: 'Glow Chase', family: 'look',
  description: 'Light that travels element by element on the beat, with comet trails, branches and cluster bursts, plus waves that ripple out on every beat with the bass. Unlit glass catches the waves. Works on pods, spheres, strands and blocks.',
  inputs: [{ key: 'in', label: 'Mesh', type: 'geo' }], outputs: [{ key: 'out', label: 'Mesh', type: 'geo' }],
  params: [
    { key: 'route', label: 'Route', kind: 'select', default: 'spiral',
      options: Object.entries(routes).map(([value, r]) => ({ value, label: r.label })) },
    { key: 'per', label: 'Strips per element', kind: 'int', min: 1, max: 64, step: 1, default: 1, pin: false },
    knob('rate', 'Steps per beat', .25, 8, 1), knob('heads', 'Chasers', 1, 4, 1),
    knob('trail', 'Trail length', 0, 12, 2.5), knob('branch', 'Branch chance', 0, 1, .2),
    knob('burst', 'Burst chance', 0, 1, .35), knob('gain', 'Chase brightness', 0, 3, 1.2),
    { key: 'source', label: 'Wave source', kind: 'select', default: 'centre', options: [
      { value: 'centre', label: 'Center' }, { value: 'floor', label: 'From below' }, { value: 'chain', label: 'Along the route' }] },
    knob('wave', 'Wave strength', 0, 2, .8), knob('reach', 'Wave reach (m)', .2, 4, 1.8),
    knob('falloff', 'Wave falloff', 0, 4, .9), knob('sparkle', 'Sparkle', 0, 1, .5),
    knob('glass', 'Glass catch', 0, 1, .35), knob('unlit', 'Unlit glow', 0, 1, .1),
    knob('own', 'Own color', 0, 1, .65),
    { key: 'colorA', label: 'Travel color A', kind: 'color', default: [40, 230, 170] },
    { key: 'colorB', label: 'Travel color B', kind: 'color', default: [140, 70, 255] },
  ],
  strand: c => chaseCode(c, 'strip', 's.root', 's.glow', true),
  block: c => chaseCode(c, 'index', 'b.center', 'b.glow', false),
};

function chaseCode(c: EmitContext, id: string, where: string, glow: string, strands: boolean): string {
  const route = routes[String(c.v('route'))] ?? routes.spiral;
  const per = Math.max(1, Math.round(Number(c.v('per')) || 1));
  const wave = c.v('source') === 'floor' ? `max(0.,${where}.y-.05)` : c.v('source') === 'chain'
    ? `f32((e+count-u32(head)%count)%count)/f32(count)*reach` : `length(${where}-vec3f(0.,1.1,0.))`;
  // Each element looks back over the last steps of every chaser: the head
  // ignites as the step begins and hands its light back down the trail.
  return `let per = ${per}u;
    let e = ${id}/per;
    let sub = ${id}%per;
    let count = max(u.stripCount/per,1u);
    let tempo = select(120.,u.transients.w,u.transients.w>30.);
    let raw = u.time*tempo/60.;
    let beats = select(raw,round(raw-u.transients.z)+u.transients.z,u.transients.w>30.);
    let steps = beats*${c.n('rate')};
    let head = floor(steps);
    let ease = steps-head;
    let trail = max(${c.n('trail')},.05);
    let heads = u32(clamp(round(${c.n('heads')}),1.,4.));
    let span = max(count/heads,1u);
    let hop = max(u32(round(f32(count)*.382))|1u,2u);
    let branch = ${c.n('branch')};
    var light = 0.;
    var travel = 0.;
    for (var h = 0u; h < 4u; h++) {
      if (h >= heads) { break; }
      for (var i = 0u; i < 13u; i++) {
        let n = u32(max(head-f32(i),0.));
        ${route.code}
        let age = f32(i)+ease;
        let level = select(exp(-(age-1.)/trail)*step(f32(i),trail+1.),smoothstep(0.,.3,ease),i==0u);
        let mine = select(0.,level,at==e);
        // A branch leaves the route at a hashed step and runs the other way.
        let split = select(0.,1.,hashU(n*7919u+h*13u+5u)<branch && i>0u);
        let back = (at+count*4u-(i%count))%count;
        let fork = split*select(0.,.8*exp(-f32(i)/(trail+1.)),back==e);
        light = max(light,max(mine,fork));
        travel = select(travel,f32(n)+f32(h)*3.,mine+fork>.001 && i==0u);
      }
    }
    let reach = ${c.n('reach')};
    let front = fract(beats)*reach;
    let dist = ${wave};
    let ring = exp(-pow((dist-front)/(.06+.04*reach),2.))*exp(-dist*${c.n('falloff')});
    let ripple = ${c.n('wave')}*(.35+u.audio.y)*(1.+kick())*ring;
    let bar = floor(beats/4.);
    let flare = select(0.,1.,hashU(u32(bar)*31u+7u)<${c.n('burst')});
    let spot = vec3f(hashU(u32(bar)+3u)-.5,hashU(u32(bar)+9u)-.5,hashU(u32(bar)+17u)-.5)*vec3f(2.4,1.4,1.)+vec3f(0.,1.1,0.);
    let cluster = flare*exp(-dot(${where}-spot,${where}-spot)/.18)*exp(-fract(beats/4.)*3.);
    // The wave lights a sphere only near its crest; elsewhere the glass catches it.
    let lit = (light*${c.n('gain')}+cluster*1.4+max(ripple-.28,0.)*2.2)*select(1.,.45,sub!=0u);
    let flick = step(1.-${c.n('sparkle')}*u.audio.w*1.6,hashU(${id}*31u+u32(u.time*24.)))*min(lit,1.);
    let total = lit;
    let peak = max(${glow}.x,max(${glow}.y,${glow}.z));
    let mixT = .5+.5*cos(travel*.37+beats*.11);
    let tone = mix(${c.col('colorA')},${c.col('colorB')},mixT);
    let own = select(tone,${glow}/max(peak,.02),peak>.02);
    let hue = mix(tone,own,${c.n('own')});
    ${glow} = ${glow}*${c.n('unlit')}+hue*(total+flick*(.25+light))+own*${c.n('glass')}*ripple*.4;${strands ? `
    if (lit > .3 && s.flat <= -3.) { s.flat = -2.; }` : ''}`;
}
const TIERS = 5;
const WINDOWS = 16;

/** A night city of tiered phase towers that grows, cracks and rebuilds; the window pass lights its floors. */
const city: NodeDef = {
  type: 'phaseCity', label: 'Phase City', family: 'form',
  description: 'An abstract city of tiered towers running into the distance. Towers swell and settle, tiers slide and twist, and whole lots sink and rebuild as new shapes. The Windows pass puts lit floors on every tier: connect a Glow Chase to run lights through them.',
  inputs: [], outputs: [{ key: 'out', label: 'City', type: 'blocks' }],
  params: [
    { key: 'part', label: 'Pass', kind: 'select', default: 'mass', options: [
      { value: 'mass', label: 'Towers' }, { value: 'windows', label: 'Windows' }] },
    { key: 'cols', label: 'Lots across', kind: 'int', min: 4, max: 16, step: 1, default: 14, pin: false },
    { key: 'rows', label: 'Lots deep', kind: 'int', min: 4, max: 12, step: 1, default: 12, pin: false },
    knob('pitch', 'Lot size (m)', .3, 1.2, .56), knob('height', 'Skyline height (m)', .3, 6, 2.8),
    knob('downtown', 'Downtown', 0, 1, .7), knob('setback', 'Setbacks', 0, 1, .45),
    knob('twist', 'Twist', 0, 1, .35), knob('slide', 'Sliding tiers', 0, 1, .4),
    knob('rebuild', 'Rebuild rate', 0, 1, .35), knob('lit', 'Windows lit', 0, 1, .42),
    knob('flicker', 'Flicker', 0, 1, .3),
    { key: 'warm', label: 'Window warm', kind: 'color', default: [255, 178, 104] },
    { key: 'cool', label: 'Window cool', kind: 'color', default: [96, 168, 255] },
    knob('coolShare', 'Cool windows', 0, 1, .35), speed, drive,
  ],
  shape: c => {
    const lots = Number(c.v('cols'))*Number(c.v('rows'));
    return { kind: 'blocks', maxStrips: lots*TIERS*(c.v('part') === 'windows' ? WINDOWS : 1), steps: 1, lanes: 1 };
  },
  block: c => {
    const cols = Math.max(1, Math.round(Number(c.v('cols'))));
    const windows = c.v('part') === 'windows';
    return `let per = ${windows ? WINDOWS : 1}u;
    let cell = index/per;
    let w = index%per;
    let lot = cell/${TIERS}u;
    let tier = f32(cell%${TIERS}u);
    let cx = f32(lot%${cols}u);
    let cz = f32(lot/${cols}u);
    let clock = u.phase*${c.n('speed')};
    let beat = ${c.n('drive')}*(.5*u.strain+.35*kick());
    // Avenues every fourth lot; the grid runs away from the camera.
    let pitch = ${c.n('pitch')};
    let x = (cx-${((cols-1)/2).toFixed(2)})*pitch+(floor(cx/4.)-${(Math.floor((cols-1)/4)/2).toFixed(2)})*pitch*.55;
    let z = .9-cz*pitch-floor(cz/4.)*pitch*.55;
    // Each lot lives through cycles: rise, stand, sink, rebuild as another shape.
    let life = clock*(.02+.09*${c.n('rebuild')})+hashU(lot+71u);
    let era = u32(floor(life));
    let age = fract(life);
    let form = hashU(lot*7u+era*131u+3u);
    let standing = smoothstep(0.,.16,age)*(1.-smoothstep(.86,1.,age));
    let core = exp(-(x*x/9.+(z+5.5)*(z+5.5)/26.));
    let reach = ${c.n('height')}*(.16+.84*mix(.45,core,${c.n('downtown')}))*(.35+.9*form*form);
    let swell = 1.+.12*sin(clock*.7+form*6.283)+.14*beat;
    let tiers = ${TIERS}.*clamp(reach*swell/${c.n('height')},.2,1.)*standing;
    let grow = clamp(tiers-tier,0.,1.);
    let storey = reach/${TIERS}.;
    let foot = pitch*(.5+.32*hashU(lot*13u+era*7u))*(1.-${c.n('setback')}*.42*tier/${TIERS}.);
    let ripple = sin(clock*1.3-cz*.5+tier*.9+form*4.);
    let shift = vec3f(cos(form*9.+tier),0.,sin(form*7.+tier*1.3))*${c.n('slide')}*foot*.22*ripple;
    let turn = (tier*.13*(form-.5)+.05*ripple)*${c.n('twist')}*3.;
    let base = vec3f(x,tier*storey,z)+shift;
    let size = vec3f(foot,storey*grow*.94,foot*(.8+.4*hashU(lot+5u+era)));
    let show = grow>.01;${windows ? `
    // Two floors of two panes per face per tier; most are dark, some lit.
    let face = f32(w%4u);
    let level = f32((w/4u)%2u);
    let pane = f32(w/8u);
    let normal = vec3f(cos(face*PI*.5),0.,sin(face*PI*.5));
    let span = select(size.z,size.x,(w%2u)==1u);
    let depth = select(size.x,size.z,(w%2u)==1u);
    let along = vec3f(-normal.z,0.,normal.x);
    let local = normal*(depth*.5+.004)+along*span*(pane-.5)*.46+vec3f(0.,size.y*(.3+.42*level),0.);
    b.center = base+rotY(local,turn);
    b.rotation = vec3f(0.,turn-face*PI*.5,0.);
    b.size = select(vec3f(0.),vec3f(.012,size.y*.2,span*.38),show);
    let shift2 = u32(floor(clock*.06+hashU(index+19u)*7.));
    let on = hashU(index*3u+shift2*977u+era*61u)<${c.n('lit')};
    let flick = select(1.,step(.4,hashU(index+u32(u.time*9.))),hashU(index+u32(u.time*.7)*31u)<${c.n('flicker')}*.08);
    let tone = mix(${c.col('warm')},${c.col('cool')},step(1.-${c.n('coolShare')},hashU(lot*17u+w%8u)));
    b.glow = tone*select(.0,.85,on)*flick*grow;` : `
    b.center = base;
    b.rotation = vec3f(0.,turn,0.);
    b.size = select(vec3f(0.),size,show);
    b.glow = vec3f(.006,.008,.014)*(.3+beat);`}
    b.center.y += b.size.y*.5;
    b.root = b.center;`;
  },
};

export const PHASE_FORMS = [menu, cells, pods, chase, city];
