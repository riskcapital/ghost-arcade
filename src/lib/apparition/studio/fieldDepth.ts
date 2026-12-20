import type { NodeDef, ParamDef } from './nodes';

// Full-frame fields for the studies whose originals live in the space between
// objects. Together with their form nodes these are editable picture effects.
const cells = `
fn turn2(p: vec2f, a: f32) -> vec2f {
    return vec2f(p.x*cos(a)-p.y*sin(a),p.y*cos(a)+p.x*sin(a));
}
fn spectrum(h: f32) -> vec3f {
    return .54+.46*cos(TAU*(vec3f(0.,-.333333,.333333)+h));
}
fn cellular(p: vec2f, time: f32) -> vec3f {
    let root = floor(p);
    var first = 9.;
    var second = 9.;
    var key = .0;
    for (var j = 0; j < 9; j++) {
        let id = root + vec2f(f32(j%3)-1.,f32(j/3)-1.);
        let seed = hash21(id);
        let dev = vec2f(seed,hash21(id+vec2f(71.,12.)));
        let offset = .5+.464*sin(TAU*dev+time);
        let d = id+offset-p;
        let dd = dot(d,d);
        if (dd < first) { key = seed; }
        second = min(second,max(first,dd));
        first = min(first,dd);
    }
    return vec3f(sqrt(first),sqrt(second)-sqrt(first),key);
}
`;

// The original exponential growth law at eight orientations and scales.
// The rendered mesh supplies separately focused cords and suspended spores.
const understory =
  cells +
  `
fn fx(uv: vec2f) -> vec4f {
    if (u.mixAmount <= 0.) { return src(uv); }
    let t = u.time*P(0u);
    let low = clamp(fft(.036)*P(1u),0.,1.);
    let high = clamp(fft(.31)*P(1u),0.,1.);
    let xy = turn2((uv-.5)*u.res/u.res.y,P(5u));
    let ground = xy/max(.42,1.+P(6u)*xy.y);
    let wind = vec2f(sin(ground.y*4.+.45*t),cos(ground.x*4.6-t*.31));
    let q = ground*P(4u)*6.+.15*P(3u)*wind+vec2f(.14*t,.09*sin(t));
    var a = P(7u);
    var strands = .0;
    var flash = .0;
    var halo = .0;
    for (var i=0; i<8; i++) {
        let fi = f32(i);
        let h = turn2(q,4.*fi);
        let growth = exp(sin(h.y/a+t*(1.+.2*fi))-3.)*a;
        let split = abs(sin(.3*h.x/a)+sin(.5*h.y/a))*a;
        let d = abs(growth-split);
        let width = max(.003,P(8u)*(.014+.026*P(2u))*(1.+.34*low));
        let impulse = pow(max(0.,sin(3.*h.x-4.*t*P(9u)+fi*1.5)),5.);
        let filament = a*(1.-smoothstep(0.,width,d));
        strands += filament;
        halo += a*exp(-d*19.);
        flash += filament*impulse;
        a *= .8;
    }
    let sites = cellular(.8*q,t*.37);
    let rim = exp(-sites.y*32.);
    let node = exp(-sites.x*sites.x*32.);
    let pulse = .5+.5*sin(2.*t+sites.z*TAU);
    let path = pow(max(0.,sin(40.*sites.y-5.*t*P(9u)+sites.z*8.)),4.);
    let soil = noise2(q*.78)+.37*noise2(q*4.3)+.14*noise2(q*13.);
    let strata = .5+.5*sin(ground.y*69.+soil*7.);
    let hue = spectrum(P(10u)+.09*sites.z);
    let signal = spectrum(P(10u)+.17+.08*low);
    let flesh = mix(vec3f(1.),hue,.46);
    let caps = smoothstep(1.-P(11u),1.15-P(11u),sites.z)*node*node;
    let spores = pow(noise2(ground*76.+t*.31),8.)*P(12u)*pulse;
    var col = vec3f(.032,.018,.012)*soil*(.7+.3*strata);
    col += flesh*(.31*strands+.044*halo+.21*rim);
    col += P(13u)*(signal*(.77*flash+rim*path*.58)+hue*node*(.095+.54*pulse)+flesh*(caps+spores)*(1.+high));
    col += src(uv).rgb*P(14u);
    return vec4f(col*(1.-.33*min(dot(xy,xy),1.)),1.);
}`;

// Repeated octahedral symmetry and a union over every fold. Only run the
// 3x3 cell search inside the displacement envelope, where it affects hits.
function crystalField(quantum: boolean) {
  return (
    cells +
    `
fn cameraSpin(v: vec3f, yaw: f32, pitch: f32) -> vec3f {
    let xz = turn2(v.xz,yaw);
    return vec3f(xz.x,turn2(vec2f(v.y,xz.y),pitch));
}
fn rock(v: vec3f, t: f32, morph: f32, relief: f32) -> vec4f {
    var q = v;
    var d = 20.;
    let folds = i32(clamp(floor(P(4u)),1.,9.));
    for (var j=0; j<9; j++) {
        if (j>=folds || morph >= .5) { break; }
        let f = f32(j);
        let p = abs(cameraSpin(q,t*.2+f*.3,t*.15-f*.2));
        let lo = min(p.x,min(p.y,p.z));
        let hi = max(p.x,max(p.y,p.z));
        q = vec3f(hi,p.x+p.y+p.z-lo-hi,lo)-${quantum ? '(.45+f*.06)' : '(.5+f*.08)'};
        let delta = max(abs(q)-vec3f(${quantum ? '.18*(1.+f*.08)' : '.2*(1.+f*.1)'}),vec3f(0.));
        d = min(d,length(delta)-.02);
    }
    ${
      quantum
        ? `
    if (morph >= 1.) {
        d = length(v)-.5+.1*sin(2.*t);
    } else if (morph > 0.) {
        let r = max(length(v),.0001);
        let logP = vec3f(log2(r)-t,asin(clamp(-v.z/r,-1.,1.)),atan2(v.x,v.y+.00001)-t*.2);
        var organic = .0;
        var octave = 1.;
        for (var k=0; k<6; k++) {
            organic += abs(dot(sin(logP.zxx*octave),cos(logP*octave)))/octave;
            octave *= 2.;
        }
        let surface = organic*.15-.3+max(0.,r-2.28)*.41;
        d = mix(mix(d,surface,smoothstep(0.,.5,morph)),r-.5+.1*sin(2.*t),smoothstep(.5,1.,morph));
        q = mix(q,v,smoothstep(0.,.5,morph));
    }`
        : ''
    }
    if (d > relief+.03) { return vec4f(d-relief,0.,0.,0.); }
    let site = cellular((q.xz+.28*v.xy)*P(5u),t*.5);
    let cut = site.z*relief*smoothstep(0.,.04,site.y);
    return vec4f(d-cut,site);
}
fn fx(uv: vec2f) -> vec4f {
    if (u.mixAmount <= 0.) { return src(uv); }
    let t = u.time*P(0u);
    let low = clamp(fft(.04)*P(1u),0.,1.);
    let high = clamp(fft(.35)*P(1u),0.,1.);
    let morph = ${quantum ? 'clamp(P(2u)+max(0.,low-.31)*.22,0.,1.)' : '0.'};
    let relief = (.15*P(6u)${quantum ? '' : '*(.48+P(2u))'}+.044*low)*(1.-morph);
    let zoom = max(.2,P(7u));
    let xy = turn2((uv-.5)*vec2f(1.,-1.)*u.res/min(u.res.x,u.res.y),P(12u));
    let yaw = t*.2+P(10u);
    let pitch = .3*sin(.15*t)+P(11u);
    let eye = cameraSpin(vec3f(0.,0.,${quantum ? '-mix(4.8,2.2,smoothstep(.5,1.,morph))' : '-(3.6+.42*floor(P(4u)))'}),yaw,pitch);
    let ray = cameraSpin(normalize(vec3f(xy,zoom)),yaw,pitch);
    // Keep a little clearance around the lens as the outside folds turn past it.
    var depth = .44;
    var mist = .0;
    var sampleD = vec4f(0.);
    var hit = false;
    for (var j=0; j<80; j++) {
        if (f32(j)>=P(14u) || depth>15.) { break; }
        sampleD = rock(eye+depth*ray,t,morph,relief);
        sampleD.x += max(0.,.36-.3*depth);
        mist += exp(-abs(sampleD.x)*8.)*.004;
        if (sampleD.x < .001+.00018*depth) { hit = true; break; }
        depth += sampleD.x*mix(.94,.68,morph);
    }
    let tint = spectrum(P(9u)+.09*low);
    var color = tint*(.011+mist*P(13u));
    if (hit) {
        let pos = eye+depth*ray;
        let e = vec2f(.0024,-.0024);
        let gradient = e.xyy*rock(pos+e.xyy,t,morph,relief).x
                     + e.yyx*rock(pos+e.yyx,t,morph,relief).x
                     + e.yxy*rock(pos+e.yxy,t,morph,relief).x
                     + e.xxx*rock(pos+e.xxx,t,morph,relief).x;
        let n = normalize(gradient-ray*.000001);
        let rim = pow(1.-clamp(abs(dot(n,ray)),0.,1.),3.);
        let spread = P(8u);
        let h = P(9u)+sampleD.w*${quantum ? '.42' : '1.'}+spread*rim+.09*low;
        let prism = vec3f(spectrum(h-.1*spread).r,spectrum(h).g,spectrum(h+.1*spread).b);
        let key = normalize(vec3f(.5,.8,-.3));
        let light = .046+.49*max(0.,dot(key,n));
        let glint = pow(max(0.,dot(reflect(-key,n),-ray)),52.);
        let seam = exp(-sampleD.z*25.)*(.36+.82*high);
        let refUv = fract(.5+reflect(ray,n).xy*.62+pos.xy*.17);
        let reflected = src(refUv).rgb;
        let sheen = mix(vec3f(1.),spectrum(h+.23),.57);
        color += (prism*light+sheen*(seam+.43*rim)+.83*glint+reflected*(.07+.53*rim)*P(3u))*exp(-.105*depth);
    }
    return vec4f(color*P(15u),1.);
}`
  );
}

type Dial = [string, string, number, number, number];
const soilDials: Dial[] = [
  ['density', 'Network density', 0.1, 2, 0.73],
  ['angle', 'Rotate view', -3.14, 3.14, 0],
  ['tilt', 'Tilt view', -1, 1, 0.14],
  ['depth', 'Soil depth', 0.12, 1.5, 0.82],
  ['width', 'Hyphae width', 0.1, 2, 0.61],
  ['flow', 'Nutrient flow', 0, 2, 0.75],
  ['hue', 'Signal hue', 0, 1, 0.73],
  ['fruit', 'Fruiting bodies', 0, 1, 0.42],
  ['spores', 'Sporulation', 0, 1, 0.34],
  ['bio', 'Bioluminescence', 0, 2, 0.84],
  ['cord', 'Cord light', 0, 2, 0.52],
];
const prismDials = (quantum: boolean): Dial[] => [
  ['folds', 'Fold depth', 1, 9, quantum ? 4 : 6.65],
  ['cells', 'Voronoi scale', 1, 8, 3],
  ['relief', 'Crystal extrusion', 0, 1, 0.3],
  ['zoom', 'Field zoom', 0.2, 2, quantum ? 1.08 : 0.7],
  ['spread', 'Prismatic spread', 0, 1, 0.5],
  ['hue', 'Base hue', 0, 1, quantum ? 0.58 : 0.55],
  ['yaw', 'Field yaw', -3.14, 3.14, 0],
  ['pitch', 'Field pitch', -3.14, 3.14, 0],
  ['roll', 'Field roll', -3.14, 3.14, 0],
  ['mist', 'Volumetric glow', 0, 2, quantum ? 0.97 : 0.38],
  ['steps', 'Ray steps', 24, 80, 64],
  ['radiance', 'Field brightness', 0.1, 3, 1.1],
];

function fieldNode(type: string, label: string, description: string, dials: Dial[], code: string): NodeDef {
  const params: ParamDef[] = (
    [
      ['speed', 'Speed', -2, 2, 0.25],
      ['drive', 'Audio response', 0, 2, 0.87],
      ['detail', type === 'quantumFold' ? 'Morph state' : 'Structure', 0, 1, type === 'quantumFold' ? 0 : 0.52],
      ['motion', type === 'hyphaeField' ? 'Cross current' : 'Reflection', 0, 1, 0.58],
      ...dials,
      ['fieldMix', 'Field mix', 0, 1, 1],
    ] as Dial[]
  ).map(([key, label, min, max, value]) => ({ key, label, kind: 'number', min, max, step: 0.01, default: value }));
  return {
    type,
    label,
    description,
    params,
    family: 'fx',
    inputs: [{ key: 'in', label: 'Picture', type: 'texture' }],
    outputs: [{ key: 'out', label: 'Picture', type: 'texture' }],
    fx: (c) => ({ kind: 'custom', params: params.slice(0, -1).map((p) => c.m(p.key)), mix: c.m('fieldMix'), code }),
  };
}
export const depthNodes: Record<string, NodeDef> = {
  'white-rot': fieldNode(
    'hyphaeField',
    'Hyphae Field',
    'Weave eight growth scales and firing nutrient cells through the picture.',
    soilDials,
    understory,
  ),
  'fault-jewel': fieldNode(
    'prismaticFold',
    'Prismatic Fold',
    'Raymarch octahedral folds with moving Voronoi cuts. The picture reflects in the facets.',
    prismDials(false),
    crystalField(false),
  ),
  'fall-in': fieldNode(
    'quantumFold',
    'Quantum Fold',
    'Move from a crystal fold through log-polar tissue to a singularity. Reflect the picture in its surface.',
    prismDials(true),
    crystalField(true),
  ),
};
