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
    let swell = sin(loopSpin(sp*.58)+cx*.83+cz*.61);
    let rise = 2.05+1.35*swell+1.15*hashU(column+417u)+beat*.7;
    let grow = select(clamp(rise-tier,0.,1.),1.,tier<.5);
    let ripple = .5+.5*sin(loopSpin(sp*1.7)-(cx+cz)*.74+tier*.66);
    let storey = .5;
    let lift = tier*(storey+burst*(.05+.09*r)*(.4+ripple)*(1.+pressure));
    let split = smoothstep(.9,1.25,wave*.55+cut+r*.3-.25+beat*.3);
    let open = smoothstep(0.,.64,split);
    let child = vec3f(f32(d&1u),f32((d>>1u)&1u),f32(d>>2u))*2.-1.;
    let intact = select(0.,1.,d==0u);
    let whole = vec3f(.18,storey*.92*grow,.18);
    let share = mix(intact,.47*mix(1.,.38+.55*hashU(id+551u),split),open);
    let local = select(child*whole*.26*open*(1.+split*(.55+r)),vec3f(0.),wire);
    let twist = (tier*.19+.06*cz)*(.35+.65*ripple)*(.6+burst)+loopSpin(sp*.05);
    let spin = vec3f(0.,loopSpin(sp*.09)+.3,0.);
    let socket = vec3f(cx*.33,lift+whole.y*.5-1.12,cz*.33);
    let pos = rot3(socket+rotY(local,twist),spin);
    let turn = vec3f(0.,twist+spin.y,0.);
    let dims = whole*select(share,1.,wire);
    let visible = select(grow>.02,(grow>.02)&&(r>.58),wire);` },
  tide: { label: 'Tidal field', count: 391, code: `
    let x = f32(k%23u)-11.;
    let z = f32(k/23u)-8.;
    let location = vec3f(x*.142,0.,(z+.5*f32(k%2u))*.162);
    let crest = sin(4.*location.x+2.3*location.z-loopSpin(sp*2.)+sin(loopSpin(sp)+location.z*4.));
    let echo = cos(7.*length(location-vec3f(.45*sin(loopSpin(sp)),0.,0.))-loopSpin(sp*3.));
    let height = .18+(.54+.3*crest+.21*echo)*(.62+cut*.61+beat*.62);
    let pos = location + vec3f(0.,height*.5-.59+select(0.,burst*(.25+wave),wire),0.);
    let dims = vec3f(.178,height+.022,.178);
    let turn = vec3f(0.,.523599,0.);
    let visible = select((r>.09), (r<.33),wire);` },
  equinox: { label: 'Counterweights', count: 156, code: `
    let ring = f32(k/39u);
    let dir = select(-1.,1.,k/39u%2u==0u);
    let a = TAU*f32(k%39u)/39.+loopSpin(sp*dir*(.21+ring*.11));
    let lift = .36*sin(loopSpin(sp)+ring*1.7)+ring*.77-.85+loopSpin(sp*.32);
    let radius = .34+ring*.22+burst*.26*cos(a*3.-loopSpin(sp))+beat*.11;
    let pos = rotY(vec3f(radius*cos(a),radius*sin(a),.07*sin(5.*a+loopSpin(sp))),lift);
    let turn = vec3f(.24*sin(loopSpin(sp*2.)+a*4.),lift,a-PI*.5);
    let dim = .047+.026*ring;
    let dims = vec3f(dim,.08+cut*(.14+.11*cos(6.*a+loopSpin(sp*dir)))+.14*pressure,dim);
    let visible = select((r<.78),(r>.62),wire);` },
  loop: { label: 'Half twist', count: 192, code: `
    // The twist turns at half the ring's rate: one shared slow turn keeps both whole per loop.
    let slow = loopSpin(sp*.225);
    let a = TAU*f32(k)/64.+2.*slow;
    let row = select(1.,0.,k>=128u);
    let tilt = TAU*f32(k)/128.+slow+loopSpin(sp*.77);
    let w = row*(.154+burst*.22);
    let radius = .84+w*cos(tilt)+.09*cos(a*3.+loopSpin(sp));
    let pos = vec3f(radius*cos(a),w*sin(tilt)+.28*sin(a*2.+loopSpin(sp)),radius*sin(a));
    let turn = vec3f(PI*.5,-a,0.);
    let dim = .105+cut*.11+.04*beat;
    let dims = vec3f(dim,.046+.025*wave,dim);
    let visible = select((r<.82),(r>.66),wire);` },
  vault: { label: 'Relay tunnel', count: 252, code: `
    let f = fract(f32(k/18u)/14.+loopCount(sp*.12));
    let depth = 10.*f-7.55;
    let a = TAU*f32(k%18u)/18.+.4*sin(depth*.87+loopSpin(sp))+loopSpin(sp*.31);
    let radius = 1.03+burst*.4*cos(a*3.+loopSpin(sp)+depth)+.12*beat;
    let pos = vec3f(radius*cos(a)+.42*sin(.86*depth+loopSpin(sp)),radius*sin(a)+.2*cos(depth+loopSpin(sp)),depth);
    let turn = vec3f(.18*cos(depth+loopSpin(sp)),0.,a-PI*.5);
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
    let sp = ${c.n('speed')};
    let beat = ${c.n('drive')}*(.48*u.strain+.34*kick());
    let wave = .5+.5*cos(loopSpin(sp*1.9)+f32(k%5u)*.61+f32(k/5u%5u)*1.08+f32(k/25u)*.48+r);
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
    let ride = fract(f32(k)/f32(${count})+r*.012+loopCount(sp*.034))-lag;
    let a = TAU*ride;
    let lobe = 1.+.42*cos(3.*a);
    let reach = ${c.n('spread')}*(1.+.1*pressure);
    let knotP = vec3f(lobe*cos(2.*a),.6*lobe*sin(2.*a),.5*sin(3.*a))*reach;
    let swell = pow(.5+.5*sin(TAU*ride*3.-loopSpin(sp*2.3)),6.)*(.45+pressure);
    let radius = ${c.n('size')}*(.42+.76*r*r+.14*pressure)*(1.+.3*swell);
    let away = normalize(vec3f(knotP.x,knotP.y,0.)+vec3f(.0001,0.,0.));
    let theta = r*TAU+a*2.+loopSpin(sp*.4)+select(0.,f32(j)*.95+loopSpin(sp*1.2),moon);
    let tube = reach*(.04+.1*r)*(1.+.9*swell)+select(0.,radius*(.75+.09*f32(j)),moon);
    let home = vec3f(0.,1.1,0.)+knotP+(away*cos(theta)+vec3f(0.,0.,sin(theta)))*tube;
    let fade = 1.-f32(j)/14.;` : `
    let ride = f32(k)/f32(${count});
    let a = f32(k)*2.399963+loopSpin(sp*.32);
    let swell = .5+.5*sin(a*3.-loopSpin(sp*1.65));
    let axis = vec3f(cos(a),sin(a),sin(a*2.+loopSpin(sp)));
    let orbit = ${c.n('spread')}*(.38+sqrt((f32(k)+.5)/f32(${count}))*.93+.12*(2.*swell-1.)+.13*pressure);
    let radius = ${c.n('size')}*(.42+.76*r*r+.14*pressure);
    let phi = f32(strip)*2.399963+loopSpin(sp*(.52+r));
    let tilt = 2.*hashU(strip+351u)-1.;
    let belt = sqrt(max(0.,1.-tilt*tilt));
    let home = vec3f(0.,1.1,0.)+axis*vec3f(1.25,.79,.65)*orbit
      +select(vec3f(0.),vec3f(cos(phi)*belt,tilt,sin(phi)*belt)*radius*(1.26+seed*1.05+pressure),moon);
    let fade = 1.;`;
    return `let k = strip/13u;
    let j = strip%13u;
    let moon = j!=0u;
    let sp = ${c.n('speed')};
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
  spiral: { label: 'In order', code: 'at = (n + h*span) % count;' },
  lanes: { label: 'Three lanes', code: 'at = (n*3u + h%3u + (h/3u)*span) % count;' },
  star: { label: 'Star hops', code: 'at = (n*hop + h*span) % count;' },
  scatter: { label: 'Scatter', code: 'at = u32(hashU(n*2654435761u + h*977u + 41u)*f32(count)) % count;' },
};

const chase: NodeDef = {
  type: 'glowChase', label: 'Glow Chase', family: 'look',
  description: 'Light that travels element by element on the beat, with comet trails, branches and cluster bursts, plus waves that ripple out on every beat with the bass. Unlit glass catches the waves. Works on pods, spheres, strands and blocks.',
  inputs: [{ key: 'in', label: 'Mesh', type: 'geo' }], outputs: [{ key: 'out', label: 'Mesh', type: 'geo' }],
  params: [
    { key: 'route', label: 'Route', kind: 'select', default: 'spiral',
      options: Object.entries(routes).map(([value, r]) => ({ value, label: r.label })) },
    { key: 'per', label: 'Strips per element', kind: 'int', min: 1, max: 64, step: 1, default: 1, pin: false },
    knob('routePick', 'Route by number (-1: the menu)', -1, 3, -1), knob('sourcePick', 'Wave source by number (-1: the menu)', -1, 2, -1),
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
  const keys = Object.keys(routes);
  const routeIndex = Math.max(0, keys.indexOf(String(c.v('route'))));
  const sourceIndex = Math.max(0, ['centre', 'floor', 'chain'].indexOf(String(c.v('source'))));
  const per = Math.max(1, Math.round(Number(c.v('per')) || 1));
  // Every route and wave source is compiled in; a wired number can switch them live.
  const routeCode = keys.map((k, i) => `if (routeId == ${i}u) { ${routes[k].code} }`).join(' else ');
  // Each element looks back over the last steps of every chaser: the head
  // ignites as the step begins and hands its light back down the trail.
  return `let per = ${per}u;
    let e = ${id}/per;
    let sub = ${id}%per;
    let count = max(u.stripCount/per,1u);
    let tempo = select(120.,u.transients.w,u.transients.w>30.);
    let raw = u.time*tempo/60.;
    let rate = ${c.n('rate')};
    // Inside a Perfect Loop the beats and steps run a whole number per loop.
    let beats = select(select(raw,round(raw-u.transients.z)+u.transients.z,u.transients.w>30.),loopBeats(tempo/60.),loopOn());
    let steps = select(beats*rate,loopBeats(tempo/60.*rate),loopOn());
    let perLoop = select(0.,round(tempo/60.*rate*u.loopInfo.x),loopOn());
    let head = floor(steps);
    let wrapSteps = u32(perLoop);
    let ease = steps-head;
    let trail = max(${c.n('trail')},.05);
    let heads = u32(clamp(round(${c.n('heads')}),1.,4.));
    let span = max(count/heads,1u);
    let hop = max(u32(round(f32(count)*.382))|1u,2u);
    let branch = ${c.n('branch')};
    let routePick = ${c.n('routePick')};
    let routeId = u32(select(${routeIndex}.,clamp(round(routePick),0.,3.),routePick>-.5));
    let sourcePick = ${c.n('sourcePick')};
    let sourceId = u32(select(${sourceIndex}.,clamp(round(sourcePick),0.,2.),sourcePick>-.5));
    var light = 0.;
    var travel = 0.;
    for (var h = 0u; h < 4u; h++) {
      if (h >= heads) { break; }
      for (var i = 0u; i < 13u; i++) {
        // Inside a loop the step count wraps to the loop's own steps (integer arithmetic, so it is exact).
        let n = select(u32(max(head-f32(i),0.)),(u32(head)%wrapSteps+wrapSteps*4u-i%wrapSteps)%wrapSteps,wrapSteps>0u);
        var at = 0u;
        ${routeCode}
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
    var dist = length(${where}-vec3f(0.,1.1,0.));
    if (sourceId == 1u) { dist = max(0.,${where}.y-.05); }
    if (sourceId == 2u) { dist = f32((e+count-u32(head)%count)%count)/f32(count)*reach; }
    let ring = exp(-pow((dist-front)/(.06+.04*reach),2.))*exp(-dist*${c.n('falloff')});
    let ripple = ${c.n('wave')}*(.35+u.audio.y)*(1.+kick())*ring;
    // Bars as whole numbers; inside a loop they wrap to the loop's own bars.
    let beatI = u32(max(floor(beats),0.));
    let barsPerLoop = u32(max(floor(perLoop/max(rate,.001)/4.),0.));
    let barI = select(beatI/4u,(beatI/4u)%max(barsPerLoop,1u),barsPerLoop>0u);
    let flare = select(0.,1.,hashU(barI*31u+7u)<${c.n('burst')});
    let spot = vec3f(hashU(barI+3u)-.5,hashU(barI+9u)-.5,hashU(barI+17u)-.5)*vec3f(2.4,1.4,1.)+vec3f(0.,1.1,0.);
    let cluster = flare*exp(-dot(${where}-spot,${where}-spot)/.18)*exp(-fract(beats/4.)*3.);
    // The wave lights a sphere only near its crest; elsewhere the glass catches it.
    let lit = (light*${c.n('gain')}+cluster*1.4+max(ripple-.28,0.)*2.2)*select(1.,.45,sub!=0u);
    let flick = step(1.-${c.n('sparkle')}*u.audio.w*1.6,hashU(${id}*31u+u32(max(loopTime(),0.)*24.)))*min(lit,1.);
    let total = lit;
    let peak = max(${glow}.x,max(${glow}.y,${glow}.z));
    let mixT = .5+.5*cos(travel*.37);
    let tone = mix(${c.col('colorA')},${c.col('colorB')},mixT);
    let own = select(tone,${glow}/max(peak,.02),peak>.02);
    let hue = mix(tone,own,${c.n('own')});
    ${glow} = ${glow}*${c.n('unlit')}+hue*(total+flick*(.25+light))+own*${c.n('glass')}*ripple*.4;${strands ? `
    if (lit > .3 && s.flat <= -3.) { s.flat = -2.; }` : ''}`;
}
const TIERS = 5;
const SUBS = 4;
const WINDOWS = 8;
const EDGES = 12;
const LANDMARK_TIERS = 8;
/** Lots across and deep for each City size. */
export const CITY_SIZES: Record<string, [number, number, string]> = {
  block: [12, 10, 'Block'], district: [20, 18, 'District'], city: [32, 32, 'City'], megacity: [44, 56, 'Megacity'],
};
const CITY_LAYOUTS: Record<string, [string, string]> = {
  grid: ['Grid', ''],
  radial: ['Radial', `
    // Full rings round a plaza, the whole circle behind the front edge; one spoke is an avenue toward the viewer.
    let rim = 1.6+__ROWS__*pitch*1.12;
    let ring = 1.6+cz*pitch*1.12;
    let spoke = cx/__COLS__*TAU;
    x = sin(spoke)*ring;
    z = .9+depthM*.22-rim+cos(spoke)*ring;
    turn = -spoke;
    keep = step(.12,min(spoke,TAU-spoke));
    core = exp(-pow((ring-rim*.45)/(rim*.25),2.))*.8+.2*exp(-ring*ring/9.);`],
  river: ['River cut', `
    let bank = 3.2*sin(z*.13+.8)+1.4*sin(z*.31);
    keep = step(1.1+.25*sin(z*.5),abs(x-bank));
    core = core*.6+.4*exp(-pow(abs(x-bank)-2.,2.)/3.);`],
  islands: ['Islands', `
    let sea = sin(x*.34+1.7)*sin(z*.27+.4)+.45*sin(x*.9+z*.7);
    keep = step(-.15,sea);
    core = core*.5+.5*smoothstep(-.1,.9,sea);`],
  terraces: ['Terraces', `
    ground = floor(max(depthM*.22-z,0.)/5.)*.55;
    core = core*.7+.3*smoothstep(0.,depthM,depthM*.22-z);`],
  canyon: ['Canyon', `
    keep = step(1.3,abs(x));
    core = exp(-pow(abs(x)-2.2,2.)/3.)*(.6+.4*smoothstep(0.,depthM*.6,-z))+.15;`],
};
const CITY_SHAPES: Array<[string, string, number]> = [
  ['mixed', 'Mixed per district', 0], ['hexagon', 'Hexagons', 6], ['triangle', 'Triangles', 3], ['square', 'Squares', 4],
  ['round', 'Rounds', 16], ['pentagon', 'Pentagons', 5], ['octagon', 'Octagons', 8],
];
/** Lots per side of the sprawl around the detailed city (trimmed to the vertex budget). */
export const CITY_SPRAWL: Record<string, [number, string]> = {
  none: [0, 'None'], boroughs: [120, 'Boroughs'], metropolis: [170, 'Metropolis'], endless: [220, 'Endless'],
};
/** Window warm, window cool and accent for palettes 1-6 (0 keeps the node's own colours). */
export const CITY_PALETTE_NAMES = ['Own colours', 'Nocturne', 'Night neon', 'Dusk', 'Monochrome', 'Ice', 'Ember'];
const CITY_PALETTES: number[][][] = [
  [[255, 178, 104], [96, 168, 255], [120, 255, 230]], [[255, 80, 200], [60, 230, 255], [255, 60, 170]],
  [[255, 170, 90], [255, 120, 150], [255, 205, 130]], [[236, 236, 236], [176, 186, 198], [255, 255, 255]],
  [[205, 240, 255], [120, 200, 255], [160, 255, 255]], [[255, 120, 40], [255, 60, 34], [255, 170, 60]],
];
const GROUND_TILES = 25;
/** Water: rippling tiles over the middle of the plan, and wide calm tiles to the horizon. */
const WATER_GRID = 80;
const WATER_TILES = WATER_GRID * WATER_GRID + GROUND_TILES;
const CITY_PARTS: Array<[string, string]> = [
  ['water', 'Water'], ['sprawl', 'Sprawl and land'], ['mass', 'Towers'], ['windows', 'Windows'], ['frames', 'Outline frames'], ['crowns', 'Rooftop blocks and bridges'], ['landmarks', 'Landmark towers'],
];

function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a; }
function inverse(a: number, m: number): number {
  let [r0, r1, t0, t1] = [m, a % m, 0, 1];
  while (r1) { const q = Math.floor(r0 / r1); [r0, r1] = [r1, r0 - q * r1]; [t0, t1] = [t1, t0 - q * t1]; }
  return ((t0 % m) + m) % m;
}
/** Sizes of one City plan: lot grid, near rows that get windows, frame towers, districts, and a scatter that picks frame lots. */
export function cityPlan(size: string, sprawlSize = 'none') {
  const [cols, rows] = CITY_SIZES[size] ?? CITY_SIZES.city;
  const lots = cols * rows;
  const near = Math.min(rows, 12);
  // Clustered cells (four per storey) only near the camera; one per storey beyond.
  const nearMass = Math.min(rows, near + 8);
  const frames = Math.min(200, Math.max(8, Math.round(lots * 0.1)));
  const dc = Math.ceil(cols / 4), dr = Math.ceil(rows / 4);
  let prime = [7919, 104729, 15485863, 2, 3].map(p => p % lots).find(p => p > 1 && gcd(p, lots) === 1) ?? 1;
  if (prime <= 1) prime = 1;
  const strips: Record<string, number> = {
    mass: cols * nearMass * TIERS * SUBS + cols * (rows - nearMass) * TIERS,
    windows: cols * near * TIERS * WINDOWS + cols * (rows - near) * TIERS * 2, frames: frames * TIERS * EDGES,
    crowns: lots * 2, landmarks: dc * dr * LANDMARK_TIERS * 8,
  };
  // The sprawl takes what the vertex budget leaves: one box per building.
  const core = Object.values(strips).reduce((n, v) => n + v, 0);
  const asked = CITY_SPRAWL[sprawlSize]?.[0] ?? 0;
  // Land plates: one per district of the city and of the sprawl; water shows between them.
  const plates = dc * dr + Math.ceil(asked / 6) ** 2;
  const room = Math.floor(2_590_000 / 24) - core - plates - WATER_TILES;
  const sprawl = Math.max(0, Math.min(asked, Math.floor(Math.sqrt(Math.max(0, Math.min(room, 99_000))))));
  strips.sprawl = sprawl * sprawl + plates;
  strips.water = WATER_TILES;
  const depth = rows * 0.56 + Math.floor(rows / 4) * 0.31;
  return { cols, rows, lots, near, nearMass, frames, dc, dr, prime, inv: inverse(prime, lots), strips, sprawl, depth, sprawlBlocks: Math.ceil(asked / 6) };
}

function cityHelperSource(c: EmitContext): string {
    const plan = cityPlan(String(c.v('size')), String(c.v('sprawl')));
    const { cols, rows, lots } = plan;
    const id = '__ID__';
    const pitch = c.n('pitch');
    const halfC = ((cols - 1) / 2).toFixed(2);
    const avC = (Math.floor((cols - 1) / 4) / 2).toFixed(2);
    const depth = (rows * 0.56 + Math.floor(rows / 4) * 0.31).toFixed(2);
    const layoutKeys = Object.keys(CITY_LAYOUTS);
    const layout = layoutKeys.map((k, i) => i === 0 ? '' : `\n    if (layoutId == ${i}u) {${CITY_LAYOUTS[k][1].replace(/__COLS__/g, cols.toFixed(1)).replace(/__ROWS__/g, rows.toFixed(1)).replace(/\n/g, '\n    ')}\n    }`).join('');
    const layoutDefault = Math.max(0, layoutKeys.indexOf(String(c.v('layout'))));
    const shapeDefault = Math.max(0, CITY_SHAPES.findIndex(s => s[0] === c.v('shapes')));
    const worldDefault = c.v('world') === 'space' ? 1 : 0;
    return `
struct CityLot_${id} { base: vec3f, foot: f32, reach: f32, tiers: f32, setback: f32, twist: f32, cluster: f32, form: f32, row: f32, turn: f32, frame: f32, landmark: f32, keep: f32, age: f32, era: f32, dir: f32 };
struct CityBox_${id} { c: vec3f, s: vec3f, turn: f32, grow: f32 };
fn cityPick_${id}(pick: f32, fallback: f32, top: f32) -> u32 { return u32(select(fallback,clamp(round(pick),0.,top),pick>-.5)); }
fn cityLayout_${id}() -> u32 { return cityPick_${id}(${c.n('layoutPick')},${layoutDefault}.,${layoutKeys.length - 1}.); }
fn citySpace_${id}() -> bool { return cityPick_${id}(${c.n('worldPick')},${worldDefault}.,1.) == 1u; }
fn cityShape_${id}(element: u32) -> f32 {
    let s = cityPick_${id}(${c.n('shapePick')},${shapeDefault}.,${CITY_SHAPES.length - 1}.);
    let d = element/${LANDMARK_TIERS}u;
    let mixed = array<f32,6>(3.,4.,5.,6.,8.,16.)[u32(hashU(d*53u+${Number(c.v('seed'))}u)*5.99)];
    return select(array<f32,7>(0.,${CITY_SHAPES.slice(1).map(x => x[2] + '.').join(',')})[s],mixed,s == 0u);
}
// Window and accent colours: the node's own, or one of six palettes.
fn cityTone_${id}(which: u32) -> vec3f {
    let p = u32(clamp(round(${c.n('palette')}),0.,6.));
    let own = array<vec3f,3>(${c.col('warm')},${c.col('cool')},${c.col('accent')});
    let table = array<vec3f,18>(${CITY_PALETTES.map(pal => pal.map(col => `vec3f(${col.map(x => Math.pow(x / 255, 2.2).toFixed(4)).join(',')})`).join(',')).join(',')});
    return select(table[min((p-1u)*3u+which,17u)],own[which],p == 0u);
}
// Archetype numbers: setback, twist, cluster, height, footprint.
fn cityArch_${id}(pick: f32) -> array<f32,5> {
    let w = vec4f(${c.n('slabs')},${c.n('twisters')},${c.n('ziggurats')},${c.n('clusters')});
    let total = max(w.x+w.y+w.z+w.w+${c.n('spires')},.001);
    let u = pick*total;
    if (u < w.x) { return array<f32,5>(.25,.05,0.,1.,1.); }
    if (u < w.x+w.y) { return array<f32,5>(.12,.95,0.,1.35,.78); }
    if (u < w.x+w.y+w.z) { return array<f32,5>(1.1,0.,0.,.55,1.25); }
    if (u < w.x+w.y+w.z+w.w) { return array<f32,5>(.3,.1,1.,.85,1.15); }
    return array<f32,5>(.7,.25,0.,2.1,.5);
}
fn cityLot_${id}(lot: u32) -> CityLot_${id} {
    var o: CityLot_${id};
    let cx = f32(lot%${cols}u);
    let cz = f32(lot/${cols}u);
    let pitch = ${pitch};
    let depthM = ${depth}*pitch/.56;
    var x = (cx-${halfC})*pitch+(floor(cx/4.)-${avC})*pitch*.55;
    // A central boulevard, and the plan starting a quarter of its depth in front of the stage centre.
    x += sign(x)*pitch*.7;
    var z = .9+depthM*.22-cz*pitch-floor(cz/4.)*pitch*.55;
    var ground = 0.;
    var turn = 0.;
    var keep = 1.;
    var core = exp(-(x*x/(depthM*.12+4.)+(z+depthM*.25)*(z+depthM*.25)/(depthM*depthM*.06+4.)));
    let layoutId = cityLayout_${id}();${layout}
    // City width and depth: lots outside the chosen share stand empty.
    keep *= step(abs(cx-${halfC}),${c.n('coreWidth')}*${(cols / 2).toFixed(1)}+.01)*step(cz+.5,${c.n('coreDepth')}*${rows}.+.01);
    let sp = ${c.n('speed')};
    let beat = ${c.n('drive')}*(.5*u.strain+.35*kick());
    // A morph wave rolls across the plan: each lot's era turns as it passes.
    let front = dot(vec2f(x,z),vec2f(.6,.8))*.05*${c.n('wave')};
    let rate = sp*(.02+.09*${c.n('rebuild')});
    let life = loopCount(rate)+front+hashU(lot+71u)*.3+8.;
    // Inside a loop the eras wrap to the loop's own count, so the last frame meets the first.
    let perLoop = loopCycles(rate);
    let era = loopWrap(floor(life),perLoop);
    let age = fract(life);
    let e = u32(era);
    let ePrev = u32(loopWrap(floor(life)-1.,perLoop));
    let district = u32(floor(cx/4.))+u32(floor(cz/4.))*97u+${Number(c.v('seed'))}u*7919u;
    let now = cityArch_${id}(hashU(district*97u+e*131u));
    let was = cityArch_${id}(hashU(district*97u+ePrev*131u));
    let blend = smoothstep(0.,.35,age);
    let form = hashU(lot*7u+e*131u+3u);
    let rebuilds = hashU(lot+e*7u+5u)<.35;
    let standing = select(1.,smoothstep(0.,.14,age)*(1.-smoothstep(.9,1.,age)),rebuilds);
    let height = mix(was[3],now[3],blend);
    o.reach = ${c.n('height')}*(.14+.86*mix(.4,core,${c.n('downtown')}))*(.35+.9*form*form)*height*(1.+.12*sin(loopSpin(sp*.7)+form*6.283)+.14*beat);
    o.tiers = ${TIERS}.*standing;
    o.foot = min(pitch*(.5+.32*hashU(lot*13u+e*7u))*mix(was[4],now[4],blend),pitch*.95);
    o.setback = mix(was[0],now[0],blend);
    o.twist = mix(was[1],now[1],blend);
    o.cluster = mix(was[2],now[2],blend)*(1.-smoothstep(${plan.nearMass - 4}.,${plan.nearMass}.,cz));
    o.form = form;
    o.row = cz;
    o.turn = turn;
    // In space the districts grow up or hang down from either side of a gap.
    let space = citySpace_${id}();
    o.dir = select(1.,select(-1.,1.,hashU(district*5u+1u)<.5),space);
    o.base = vec3f(x,ground+select(0.,o.dir*${c.n('gap')}*.5,space),z);
    o.keep = keep;
    o.age = age;
    o.era = era;
    o.frame = select(0.,1.,(lot*${plan.inv}u)%${lots}u<${plan.frames}u && hashU(lot+e*3u+17u)<${c.n('frameShare')});
    o.landmark = select(0.,1.,u32(cx)%4u==1u && u32(cz)%4u==1u && hashU(district*3u+11u)<${c.n('landmarks')});
    return o;
}
fn cityTier_${id}(L: CityLot_${id}, tier: f32, sub: u32, sp: f32) -> CityBox_${id} {
    var o: CityBox_${id};
    let storey = L.reach/${TIERS}.;
    let grow = clamp(L.tiers-tier,0.,1.);
    let foot = L.foot*(1.-min(L.setback*.62*tier/${TIERS}.,.8));
    let ripple = sin(loopSpin(sp*1.3)-L.row*.5+tier*.9+L.form*4.);
    let shift = vec3f(cos(L.form*9.+tier),0.,sin(L.form*7.+tier*1.3))*${c.n('slide')}*foot*.22*ripple;
    let turn = L.turn+(tier*.13*(L.form-.5)+.05*ripple)*${c.n('twist')}*3.+L.twist*tier*.34*sin(loopSpin(sp*.21)+L.form*6.283);
    let cl = L.cluster;
    let corner = vec3f(f32(sub&1u)*2.-1.,0.,f32(sub>>1u)*2.-1.);
    let cellH = mix(1.,.55+.9*hashU(u32(L.form*9999.)+sub*7u+u32(tier)*13u),cl);
    o.c = L.base+vec3f(0.,tier*storey*L.dir,0.)+shift+rotY(corner*foot*.27*cl,turn);
    o.s = vec3f(mix(foot,foot*.44,cl),storey*grow*.94*cellH,mix(foot,foot*.44,cl)*(.8+.4*fract(L.form*7.3)));
    o.turn = turn;
    o.grow = grow;
    return o;
}
`;
  }

/** The city's shared helpers, named after a hash of their text: every pass with the same plan declares them once. */
function cityHelpers(c: EmitContext): { id: string; code: string } {
  const source = cityHelperSource(c);
  let h = 2166136261;
  for (let i = 0; i < source.length; i++) h = Math.imul(h ^ source.charCodeAt(i), 16777619);
  const id = 'c' + (h >>> 0).toString(36);
  return { id, code: source.replace(/__ID__/g, id) };
}

/** How far a pass of the city can reach at the largest lot size (m), so the core's
 *  test render takes a city running to the horizon for what it is. */
export function citySpan(plan: ReturnType<typeof cityPlan>, part: string): number {
  const pitch = 1.2; // the Lot size control's maximum
  const core = 2 * (1.6 + Math.max(plan.cols, plan.rows) * pitch * 1.6) + 20;
  if (part === 'water') return 5 * 96 + 20;
  if (part === 'sprawl') return Math.max(plan.sprawl, plan.sprawlBlocks * 6) * pitch * 1.3 * 1.6 + core + 20;
  return core;
}

/** A night city of phase towers: archetypes per district that morph in waves, outline frames, rooftop blocks, bridges and landmark towers. */
const city: NodeDef = {
  type: 'phaseCity', label: 'Phase City', family: 'form',
  description: 'A whole city of phase towers that never sits still. Districts morph between slabs, twisting cores, ziggurats, clustered cells and spires as waves roll across the plan; outline frames assemble and dissolve; oversized blocks perch on roofs and bridges link towers. Each pass is one layer of the city: use the same settings on all of them.',
  inputs: [], outputs: [{ key: 'out', label: 'City', type: 'blocks' }],
  params: [
    { key: 'part', label: 'Pass', kind: 'select', default: 'mass', options: CITY_PARTS.map(([value, label]) => ({ value, label })) },
    { key: 'size', label: 'City size', kind: 'select', default: 'city', options: Object.entries(CITY_SIZES).map(([value, v]) => ({ value, label: v[2] })) },
    { key: 'layout', label: 'Layout', kind: 'select', default: 'grid', options: Object.entries(CITY_LAYOUTS).map(([value, v]) => ({ value, label: v[0] })) },
    { key: 'world', label: 'World', kind: 'select', default: 'ground', options: [
      { value: 'ground', label: 'On the ground' }, { value: 'space', label: 'Up and down in space' }] },
    { key: 'sprawl', label: 'Sprawl', kind: 'select', default: 'none', options: Object.entries(CITY_SPRAWL).map(([value, v]) => ({ value, label: v[1] })) },
    { key: 'shapes', label: 'Landmark shapes', kind: 'select', default: 'mixed', options: CITY_SHAPES.map(([value, label]) => ({ value, label })) },
    // Live choices: a number from a Menu Control, or -1 to keep the menu above.
    knob('layoutPick', 'Layout by number (-1: the menu)', -1, 5, -1), knob('worldPick', 'World by number (-1: the menu)', -1, 1, -1),
    knob('shapePick', 'Landmark shape by number (-1: the menu)', -1, 6, -1), knob('palette', 'Palette by number (0: own colours)', 0, 6, 0),
    knob('coreWidth', 'City width', 0, 1, 1), knob('coreDepth', 'City depth', 0, 1, 1),
    knob('sprawlWidth', 'Sprawl width', 0, 1, 1), knob('sprawlDepth', 'Sprawl depth', 0, 1, 1),
    knob('downtowns', 'Outer downtowns', 0, 4, 4), knob('floor', 'Floor', 0, 1, 1), knob('bay', 'Bay in front', 0, 1, 1),
    knob('pitch', 'Lot size (m)', .3, 1.2, .56), knob('height', 'Skyline height (m)', .3, 8, 3.6),
    knob('gap', 'Space between (m)', 0, 6, 1.2), knob('ripple', 'Water ripple', 0, 1, .4), knob('waterGlow', 'Water glow', 0, 2, .35),
    { key: 'water', label: 'Water colour', kind: 'color', default: [40, 70, 120] },
    { key: 'floorTint', label: 'Floor colour', kind: 'color', default: [9, 10, 14] }, knob('boroughs', 'Outer downtown height', 0, 1, .6), knob('rivers', 'Rivers', 0, 1, .5),
    knob('downtown', 'Downtown', 0, 1, .7), knob('slabs', 'Slabs', 0, 1, .6), knob('twisters', 'Twisting cores', 0, 1, .35),
    knob('ziggurats', 'Ziggurats', 0, 1, .3), knob('clusters', 'Clustered cells', 0, 1, .45), knob('spires', 'Spires', 0, 1, .25),
    knob('twist', 'Twist', 0, 1, .35), knob('slide', 'Sliding tiers', 0, 1, .4),
    knob('rebuild', 'Rebuild rate', 0, 1, .35), knob('wave', 'Morph wave', 0, 1, .5),
    knob('frameShare', 'Outline frames', 0, 1, .6), knob('crowns', 'Rooftop blocks', 0, 1, .3),
    knob('bridges', 'Bridges', 0, 1, .2), knob('landmarks', 'Landmarks', 0, 1, .5),
    knob('lit', 'Windows lit', 0, 1, .22), knob('flicker', 'Flicker', 0, 1, .3),
    knob('farLights', 'Distant lights', 0, 1, .5), knob('frameGlow', 'Frame glow', 0, 2, .5),
    { key: 'warm', label: 'Window warm', kind: 'color', default: [255, 178, 104] },
    { key: 'cool', label: 'Window cool', kind: 'color', default: [96, 168, 255] },
    { key: 'accent', label: 'Accent', kind: 'color', default: [120, 255, 230] },
    knob('coolShare', 'Cool windows', 0, 1, .25), { key: 'seed', label: 'Seed', kind: 'int', min: 0, max: 999, step: 1, default: 7, pin: false },
    speed, drive,
  ],
  shape: c => {
    const plan = cityPlan(String(c.v('size')), String(c.v('sprawl')));
    const part = String(c.v('part'));
    return { kind: 'blocks', maxStrips: plan.strips[part] ?? plan.strips.mass, steps: 1, lanes: 1, castsShadow: part === 'mass' || part === 'landmarks' || part === 'sprawl', span: citySpan(plan, part) };
  },
  prism: c => c.v('part') === 'landmarks' ? `vec2f(cityShape_${cityHelpers(c).id}(index/8u), 0.)` : '',
  helpers: c => cityHelpers(c).code,
  block: c => {
    const plan = cityPlan(String(c.v('size')), String(c.v('sprawl')));
    const id = cityHelpers(c).id;
    const part = String(c.v('part'));
    // Every pass shares one plan, so each one takes the city's wires, read or not.
    for (const p of city.params) if (p.kind === 'number') c.n(p.key); else if (p.kind === 'color') c.col(p.key);
    const head = `let sp = ${c.n('speed')};
    let beat = ${c.n('drive')}*(.5*u.strain+.35*kick());`;
    if (part === 'sprawl') {
      const n = plan.sprawl;
      const nb = plan.sprawlBlocks;
      const halfW = ((plan.cols / 2) * 0.56 * 1.14 + 0.7 * 0.56 + 0.4).toFixed(3);
      return `${head}
    let space = citySpace_${id}();
    let pitch = ${c.n('pitch')};
    let scale = pitch/.56;
    let depthM = ${plan.depth.toFixed(3)}*scale;
    let front = .9+depthM*.22;
    let zc = front-depthM*.5;
    if (index < ${n * n}u) {
      // The outer boroughs: one box per building, in blocks of six, over the whole plain.
      let sx = f32(index%${n}u);
      let sz = f32(index/${n}u);
      let ps = pitch*1.3;
      let x = (sx-${((n - 1) / 2).toFixed(1)})*ps*1.12+(floor(sx/6.)-${(Math.floor((n - 1) / 6) / 2).toFixed(1)})*ps*.8;
      let z = zc+(${((n - 1) / 2).toFixed(1)}-sz)*ps*1.12-(floor(sz/6.)-${(Math.floor((n - 1) / 6) / 2).toFixed(1)})*ps*.8;
      let rim = 1.6+${plan.rows}.*pitch*1.12;
      let inner = select(abs(x)<${halfW}*scale && z<front+.6 && z>front-depthM-.6,length(vec2f(x,z-(front-rim)))<rim+.8,cityLayout_${id}() == 1u);
      // Open water in front of the city: the skyline is seen across a bay.
      let bay = ${c.n('bay')}>.5 && z>front+.6 && abs(x)<${halfW}*scale+10.+(z-front)*.6;
      // Sprawl width and depth: how far the boroughs run to the sides and into the distance.
      let half = ${((n - 1) / 2).toFixed(1)};
      let inside = abs(sx-half)<=${c.n('sprawlWidth')}*half+.5 && sz>=half-${c.n('sprawlDepth')}*half-.5 && sz<=half+${c.n('sprawlWidth')}*half+.5;
      let river = ${c.n('rivers')}*(2.+2.5*${c.n('rivers')});
      let east = abs(x-(${halfW}*scale+7.+6.*sin(z*.045+1.)))<river;
      let harbor = abs(z-(front-depthM-9.+7.*sin(x*.035)))<river*1.2;
      let hb = hashU(index*7u+${Number(c.v('seed'))}u);
      let district = u32(floor(sx/6.))+u32(floor(sz/6.))*61u;
      let towns = ${c.n('downtowns')};
      let peaks = .18+.6*exp(-(x*x+(z-zc)*(z-zc))/(depthM*depthM*.5+30.))
        +${c.n('boroughs')}*(clamp(towns,0.,1.)*.55*exp(-((x-26.)*(x-26.)+(z-zc+14.)*(z-zc+14.))/260.)+clamp(towns-1.,0.,1.)*.45*exp(-((x+24.)*(x+24.)+(z-zc+34.)*(z-zc+34.))/320.)
        +clamp(towns-2.,0.,1.)*.35*exp(-((x-8.)*(x-8.)+(z-zc-30.)*(z-zc-30.))/200.)+clamp(towns-3.,0.,1.)*.3*exp(-((x+40.)*(x+40.)+(z-zc+4.)*(z-zc+4.))/260.));
      let rate = sp*(.015+.06*${c.n('rebuild')});
      let life = loopCount(rate)+dot(vec2f(x,z),vec2f(.6,.8))*.03*${c.n('wave')}+hb*.3+8.;
      let age = fract(life);
      let era = u32(loopWrap(floor(life),loopCycles(rate)));
      let form = hashU(index*13u+era*131u);
      let standing = select(1.,smoothstep(0.,.12,age)*(1.-smoothstep(.92,1.,age)),hashU(index+era*5u)<.25);
      let reach = ${c.n('height')}*peaks*(.25+1.1*form*form)*standing*(1.+.1*sin(loopSpin(sp*.6)+form*6.283)+.12*beat);
      let dir = select(1.,select(-1.,1.,hashU(district*5u+1u+${Number(c.v('seed'))}u)<.5),space);
      let foot = ps*(.42+.4*hashU(index+3u));
      b.center = vec3f(x,select(0.,dir*${c.n('gap')}*.5,space)+dir*reach*.5,z);
      b.rotation = vec3f(0.,(hashU(district+9u)-.5)*.5*${c.n('twist')}+.05*sin(loopSpin(sp*.2)+form*6.),0.);
      b.size = select(vec3f(0.),vec3f(foot,reach,foot*(.7+.6*hashU(index+4u))),inside && !inner && !bay && !east && !harbor && reach>.05);
      let lamp = step(1.-${c.n('farLights')}*.35,hashU(index*3u+era));
      let tone = mix(cityTone_${id}(0u),cityTone_${id}(1u),step(1.-${c.n('coolShare')},hashU(index+11u)));
      b.glow = vec3f(.006,.008,.014)*(.3+beat)+tone*lamp*.06*(.6+.4*sin(loopSpin(sp*.25)+hb*40.));
    } else {
      // Land plates: the city's districts (four by four lots) and the sprawl's blocks (six by six); water shows between them.
      let pi = index-${n * n}u;
      let floorOn = ${c.n('floor')}>.5 && !space;
      let coreBlocks = ${plan.dc * plan.dr}u;
      if (pi < coreBlocks) {
      let dx = pi%${plan.dc}u;
      let dz = pi/${plan.dc}u;
      let a = cityLot_${id}(min(dz*4u*${plan.cols}u+dx*4u,${plan.lots - 1}u));
      let d = cityLot_${id}(min(min(dz*4u+3u,${plan.rows - 1}u)*${plan.cols}u+min(dx*4u+3u,${plan.cols - 1}u),${plan.lots - 1}u));
      let lo = min(a.base,d.base);
      let hi = max(a.base,d.base);
      let mid = cityLot_${id}(min(min(dz*4u+1u,${plan.rows - 1}u)*${plan.cols}u+min(dx*4u+1u,${plan.cols - 1}u),${plan.lots - 1}u));
      let land = max(max(a.keep,d.keep),mid.keep)>.5;
      b.center = vec3f((lo.x+hi.x)*.5,mid.base.y-.02,(lo.z+hi.z)*.5);
      b.rotation = vec3f(0.,mid.turn,0.);
      b.size = select(vec3f(0.),vec3f(hi.x-lo.x+pitch*.95,.06,hi.z-lo.z+pitch*.95),floorOn && land);
    } else {
      let k = pi-coreBlocks;
      let bx = f32(k%${nb}u);
      let bz = f32(k/${nb}u);
      let ps = pitch*1.3;
      let sx = bx*6.+2.5;
      let sz = bz*6.+2.5;
      let x = (sx-${((n - 1) / 2).toFixed(1)})*ps*1.12+(bx-${(Math.floor((n - 1) / 6) / 2).toFixed(1)})*ps*.8;
      let z = zc+(${((n - 1) / 2).toFixed(1)}-sz)*ps*1.12-(bz-${(Math.floor((n - 1) / 6) / 2).toFixed(1)})*ps*.8;
      let rim = 1.6+${plan.rows}.*pitch*1.12;
      let inner = select(abs(x)<${halfW}*scale && z<front+.6 && z>front-depthM-.6,length(vec2f(x,z-(front-rim)))<rim+.8,cityLayout_${id}() == 1u);
      let bay = ${c.n('bay')}>.5 && z>front+.6 && abs(x)<${halfW}*scale+10.+(z-front)*.6;
      let half = ${((n - 1) / 2).toFixed(1)};
      let inside = sx < ${n}. && sz < ${n}. && abs(sx-half)<=${c.n('sprawlWidth')}*half+3. && sz>=half-${c.n('sprawlDepth')}*half-3. && sz<=half+${c.n('sprawlWidth')}*half+3.;
      let river = ${c.n('rivers')}*(2.+2.5*${c.n('rivers')});
      let east = abs(x-(${halfW}*scale+7.+6.*sin(z*.045+1.)))<river+ps*2.;
      let harbor = abs(z-(front-depthM-9.+7.*sin(x*.035)))<river*1.2+ps*2.;
      b.center = vec3f(x,-.02,z);
      b.size = select(vec3f(0.),vec3f(6.*ps*1.12+ps*.15,.06,6.*ps*1.12+ps*.15),floorOn && inside && !inner && !bay && !east && !harbor);
    }
      b.glow = ${c.col('floorTint')}*.05;
    }
    b.root = b.center;`;
    }
    if (part === 'water') {
      const n = plan.sprawl;
      const nb = plan.sprawlBlocks;
      const halfW = ((plan.cols / 2) * 0.56 * 1.14 + 0.7 * 0.56 + 0.4).toFixed(3);
      const common = `${head}
    let pitch = ${c.n('pitch')};
    let scale = pitch/.56;
    let depthM = ${plan.depth.toFixed(3)}*scale;
    let front = .9+depthM*.22;
    let zc = front-depthM*.5;
    let floorOn = ${c.n('floor')}>.5 && !citySpace_${id}();`;
      if (part === 'water') return `${common}
    // Water fills everything the land plates leave: avenues, rivers, the bay and the sea
    // to the horizon. Near the city it is small tiles tilting in loop-safe ripples, so the
    // screen-space reflections of the towers break up like real water.
    let near = index < ${WATER_GRID * WATER_GRID}u;
    let gx = f32(index%${WATER_GRID}u)-${((WATER_GRID - 1) / 2).toFixed(1)};
    let gz = f32(index/${WATER_GRID}u)-${((WATER_GRID - 1) / 2).toFixed(1)};
    let cell = 1.25*scale;
    let g = index-${WATER_GRID * WATER_GRID}u;
    let far = vec2f(f32(g%5u)-2.,f32(g/5u)-2.)*96.;
    let at = select(vec3f(far.x,-.06,zc+far.y),vec3f(gx*cell,-.03,zc+gz*cell),near);
    let wave = loopSpin(sp*1.1)+at.x*.9+at.z*.6;
    let swell = loopSpin(sp*.7)-at.x*.35+at.z*1.3;
    let tilt = ${c.n('ripple')}*.06*select(0.,1.,near);
    b.center = at;
    b.rotation = vec3f(sin(swell)*tilt,0.,cos(wave)*tilt);
    b.size = select(vec3f(0.),select(vec3f(96.,.04,96.),vec3f(cell*1.04,.04,cell*1.04),near),floorOn);
    // Its own glow: the water colour, shimmering a little with the ripples.
    b.glow = ${c.col('water')}*${c.n('waterGlow')}*.25*(.85+.15*sin(wave*2.));
    b.root = b.center;`;
      return '';
    }
    if (part === 'windows') return `${head}
    // Eight panes per storey near the front, two (facing the camera) beyond.
    let split = ${plan.cols * plan.near * TIERS * WINDOWS}u;
    let j = index-split;
    let cell = select(${plan.cols * plan.near * TIERS}u+j/2u,index/${WINDOWS}u,index<split);
    let w = select((j%2u)*4u+1u,index%${WINDOWS}u,index<split);
    let lot = cell/${TIERS}u;
    let tier = f32(cell%${TIERS}u);
    let L = cityLot_${id}(lot);
    let sub = select(0u,(w+cell)%4u,L.cluster>.5);
    let B = cityTier_${id}(L,tier,sub,sp);
    let solid = L.frame<.5 || hashU(cell*7u+3u)>.55;
    let show = L.keep>.5 && B.grow>.01 && L.landmark<.5 && solid;
    // Two floors per face; most panes dark, some lit warm or cool.
    let face = f32(w%4u);
    let level = f32(w/4u);
    let normal = vec3f(cos(face*PI*.5),0.,sin(face*PI*.5));
    let span = select(B.s.z,B.s.x,(w%2u)==1u);
    let depth = select(B.s.x,B.s.z,(w%2u)==1u);
    let local = normal*(depth*.5+.004)+vec3f(0.,B.s.y*(.3+.42*level)*L.dir,0.);
    b.center = B.c+rotY(local,B.turn);
    b.rotation = vec3f(0.,B.turn-face*PI*.5,0.);
    b.size = select(vec3f(0.),vec3f(.012,B.s.y*.2,span*.78),show);
    let swap = u32(loopWrap(floor(loopCount(sp*.06)+hashU(index+19u)*7.),loopCycles(sp*.06)));
    let on = hashU(index*3u+swap*977u+u32(L.era)*61u)<${c.n('lit')};
    let flick = select(1.,step(.4,hashU(index+u32(max(loopTime(),0.)*9.))),hashU(index+u32(max(loopTime(),0.)*.7)*31u)<${c.n('flicker')}*.08);
    let tone = mix(cityTone_${id}(0u),cityTone_${id}(1u),step(1.-${c.n('coolShare')},hashU(lot*17u+w)));
    b.glow = tone*select(0.,.85,on)*flick*B.grow;
    b.center.y += b.size.y*.5*L.dir;
    b.root = b.center;`;
    if (part === 'frames') return `${head}
    let edge = index%${EDGES}u;
    let cell = index/${EDGES}u;
    let tier = f32(cell%${TIERS}u);
    let lot = ((cell/${TIERS}u)*${plan.prime}u)%${plan.lots}u;
    var L = cityLot_${id}(lot);
    L.cluster = 0.;
    let B = cityTier_${id}(L,tier,0u,sp);
    // Outline cages: twelve edges per storey that assemble and dissolve in turn.
    let build = smoothstep(.15,.85,.5+.5*sin(loopSpin(sp*.45)+tier*.8+L.form*6.283+L.row*.2)+.3*beat);
    let axis = edge/4u;
    let s1 = f32(edge&1u)*2.-1.;
    let s2 = f32((edge>>1u)&1u)*2.-1.;
    let hb = B.s*vec3f(.53,.5,.53);
    let thick = .011;
    var off = vec3f(0.,s1*hb.y,s2*hb.z);
    var len = vec3f(hb.x*2.*build,thick,thick);
    if (axis == 1u) { off = vec3f(s1*hb.x,0.,s2*hb.z); len = vec3f(thick,hb.y*2.*build,thick); }
    if (axis == 2u) { off = vec3f(s1*hb.x,s2*hb.y,0.); len = vec3f(thick,thick,hb.z*2.*build); }
    let show = L.keep>.5 && L.frame>.5 && L.landmark<.5 && B.grow>.01;
    b.center = B.c+vec3f(0.,hb.y*L.dir,0.)+rotY(off,B.turn);
    b.rotation = vec3f(0.,B.turn,0.);
    b.size = select(vec3f(0.),len,show);
    b.glow = cityTone_${id}(2u)*${c.n('frameGlow')}*(.25+.75*build)*(.6+.6*beat);
    b.root = b.center;`;
    if (part === 'crowns') return `${head}
    let lot = index/2u;
    let k = index%2u;
    let L = cityLot_${id}(lot);
    let top = L.base.y+L.reach*min(L.tiers/${TIERS}.,1.)*L.dir;
    if (k == 0u) {
      // An oversized block perched on the roof, cantilevered and floating a little.
      let on = hashU(lot*5u+u32(L.era)*3u)<${c.n('crowns')}*.5 && L.frame<.5 && L.landmark<.5 && L.reach>${c.n('height')}*.4;
      let size = L.foot*(.85+.5*hashU(lot+9u))*smoothstep(.15,.3,L.age)*(1.-smoothstep(.82,.9,L.age));
      let reachOut = vec3f(hashU(lot+3u)-.5,0.,hashU(lot+4u)-.5)*L.foot*.9;
      b.center = vec3f(L.base.x,top+(size*.5+.04+.05*sin(loopSpin(sp)+L.form*6.283))*L.dir,L.base.z)+rotY(reachOut,L.turn);
      b.rotation = vec3f(0.,L.turn+loopSpin(sp*.08*(hashU(lot+6u)-.5)),0.);
      b.size = select(vec3f(0.),vec3f(size,size*(.6+.5*hashU(lot+8u)),size),on && L.keep>.5 && size>.01);
      b.glow = cityTone_${id}(2u)*.015*(1.+beat);
    } else {
      // A skywalk to the next tower along the row.
      let next = cityLot_${id}(min(lot+1u,${plan.lots - 1}u));
      let h = min(L.reach,next.reach)*(.4+.35*hashU(lot+21u));
      let delta = next.base-L.base;
      let run = length(delta.xz)-(L.foot+next.foot)*.5;
      let on = L.dir*next.dir>0. && hashU(lot*11u+u32(L.era))<${c.n('bridges')} && lot%${plan.cols}u<${plan.cols - 1}u && L.keep*next.keep>.5 && h>.5 && run>.05 && run<1.5 && L.landmark+next.landmark<.5;
      b.center = (L.base+next.base)*.5+vec3f(0.,h*L.dir,0.);
      b.rotation = vec3f(0.,atan2(-delta.z,delta.x),0.);
      b.size = select(vec3f(0.),vec3f(run,.05,.1),on);
      b.glow = cityTone_${id}(2u)*.3*(.6+beat);
    }
    b.root = b.center;`;
    if (part === 'landmarks') return `${head}
    let element = index/8u;
    let d = element/${LANDMARK_TIERS}u;
    let tier = f32(element%${LANDMARK_TIERS}u);
    let dx = d%${plan.dc}u;
    let dz = d/${plan.dc}u;
    let gx = dx*4u+1u;
    let gz = dz*4u+1u;
    let valid = gx<${plan.cols}u && gz<${plan.rows}u;
    let L = cityLot_${id}(min(gz*${plan.cols}u+gx,${plan.lots - 1}u));
    // A landmark: a tall tapered prism of eight storeys in its district's shape, twisting slowly.
    let reach = L.reach*1.9+.6;
    let storey = reach/${LANDMARK_TIERS}.;
    let grow = clamp(L.tiers*${LANDMARK_TIERS / TIERS}-tier,0.,1.);
    let foot = ${c.n('pitch')}*.8*(1.-.5*tier/${LANDMARK_TIERS}.);
    let breathe = 1.+.08*sin(loopSpin(sp*1.1)+tier*.7)+.1*beat;
    b.center = L.base+vec3f(0.,(tier+.5)*storey*breathe*L.dir,0.);
    b.rotation = vec3f(0.,L.turn+tier*.16*sin(loopSpin(sp*.2)+L.form*6.283)+loopSpin(sp*.04),0.);
    b.size = select(vec3f(0.),vec3f(foot,storey*.9*grow,foot),valid && L.landmark>.5 && L.keep>.5 && grow>.01);
    b.glow = cityTone_${id}(2u)*select(0.,.18,u32(tier)%3u==2u)*(.5+beat);
    b.root = b.center;`;
    // Towers: up to four cells per storey (clustered archetypes), distant towers lit from within.
    return `${head}
    let split = ${plan.cols * plan.nearMass * TIERS * SUBS}u;
    let sub = select(0u,index%${SUBS}u,index<split);
    let cell = select(${plan.cols * plan.nearMass * TIERS}u+index-split,index/${SUBS}u,index<split);
    let lot = cell/${TIERS}u;
    let tier = f32(cell%${TIERS}u);
    let L = cityLot_${id}(lot);
    let B = cityTier_${id}(L,tier,sub,sp);
    let solid = L.frame<.5 || hashU(cell*7u+3u)>.55;
    let show = L.keep>.5 && B.grow>.01 && L.landmark<.5 && solid && (sub==0u || L.cluster>.03);
    b.center = B.c+vec3f(0.,B.s.y*.5*L.dir,0.);
    b.rotation = vec3f(0.,B.turn,0.);
    b.size = select(vec3f(0.),B.s,show);
    let distant = smoothstep(${plan.near - 2}.,${plan.near + 4}.,L.row);
    let lamp = step(1.-${c.n('farLights')}*.3,hashU(cell*3u+u32(L.era)));
    b.glow = vec3f(.006,.008,.014)*(.3+beat)+mix(cityTone_${id}(0u),cityTone_${id}(1u),.3)*lamp*distant*.12;
    b.root = b.center;`;
  },
};

export const PHASE_FORMS = [menu, cells, pods, chase, city];
