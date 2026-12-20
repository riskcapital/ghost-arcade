import type { NodeDef, ParamDef } from './nodes';

interface Setting {
  param: ParamDef;
  group: string;
  menu?: string[];
  toggle?: boolean;
}
function knob(group: string, key: string, label: string, value: number, min = 0, max = 1, step = 0.01): Setting {
  return { group, param: { key, label, kind: 'number', min, max, step, default: value } };
}
function menu(group: string, key: string, label: string, value: number, entries: string[]): Setting {
  return { ...knob(group, key, label, value, 0, entries.length - 1, 1), menu: entries };
}

const tracking = 'Blob tracking';
const glass = 'Negative windows';
const plot = 'Annotations';
export const trackerSettings: Setting[] = [
  { ...knob(tracking, 'plate', 'Plate', 1), toggle: true },
  menu(tracking, 'mode', 'Track by', 0, ['Mass', 'Highlights', 'Pigment', 'Free float']),
  menu(
    tracking,
    'count',
    'Targets',
    4,
    Array.from({ length: 12 }, (_, i) => String(i + 1)),
  ),
  knob(tracking, 'threshold', 'Detection floor', 0.014, 0, 0.7, 0.001),
  knob(tracking, 'follow', 'Tracking lag', 0.14, 0, 1.5),
  knob(tracking, 'fit', 'Fit to blob', 0.64),
  knob(tracking, 'x', 'Plate X', 0, -1, 1),
  knob(tracking, 'y', 'Plate Y', 0, -0.7, 0.7),
  knob(tracking, 'drift', 'Float distance', 0.54, 0, 2),
  knob(tracking, 'floatSpeed', 'Float speed', 0.49, -2, 2),
  menu(glass, 'shape', 'Window shape', 0, ['Square', 'Rectangle', 'Circle', 'Diamond', 'Hexagon', 'Mixed']),
  knob(glass, 'size', 'Plate height', 0.177, 0.025, 1.4, 0.001),
  knob(glass, 'ratio', 'Plate width ratio', 0.63, 0.15, 2),
  knob(glass, 'turn', 'Plate rotation', 0, -3.14, 3.14),
  menu(glass, 'style', 'Treatment', 0, ['Ink / X-ray', 'Invert color', 'High contrast', 'Outline only']),
  knob(glass, 'process', 'Ink to X-ray', 0),
  knob(glass, 'opacity', 'Fill opacity', 0.95),
  { ...knob(glass, 'air', 'Paper sky', 1), toggle: true },
  menu(plot, 'lines', 'Connections', 1, ['Off', 'Chain', 'Closed circuit', 'Hub', 'Dashed']),
  menu(plot, 'metrics', 'Metrics', 1, ['Off', 'Target ID', 'X / Y pixels', 'Width in pixels']),
  menu(plot, 'pen', 'Pen', 0, ['Carbon', 'Chalk', 'Vermilion', 'Electric blue']),
  knob(plot, 'stroke', 'Line weight', 1.42, 0, 5),
  { ...knob(plot, 'marks', 'Crosshairs', 1), toggle: true },
];

// Pass one preserves RGB. The first 12 x 3 alpha samples hold the normalized
// center and RMS extent of each region. Only those fragments run the analysis.
// History comes from this pass alone, so the graphics cannot attract trackers.
const detect = `
fn last(i: i32) -> vec3f {
    return vec3f(textureLoad(fx_prev,vec2i(i,0),0).a,
                 textureLoad(fx_prev,vec2i(i,1),0).a,
                 textureLoad(fx_prev,vec2i(i,2),0).a);
}
fn fx(uv: vec2f) -> vec4f {
    let raw = src(uv);
    let cell = vec2i(uv*u.res);
    let count = clamp(i32(round(P(0u)))+1,1,12);
    if (cell.y >= 3 || cell.x >= 12) { return raw; }
    if (P(1u) < .5 || cell.x >= count) { return vec4f(raw.rgb,0.); }
    let mode = i32(round(P(2u)));
    let aspect = vec2f(u.res.x/u.res.y,1.);
    let clock = u.time*P(6u);
    let old = last(cell.x);
    var centers: array<vec2f,12>;
    for (var j = 0; j < 12; j++) {
        if (j >= count) { break; }
        let angle = TAU*f32(j)/f32(count)+.47;
        let radial = vec2f(cos(angle),sin(angle))*select(1.,0.,count == 1);
        let home = vec2f(.5) + radial*vec2f(.29,.235);
        let prior = last(j);
        let valid = prior.z > 0. && prior.z < 1. && u.frame > 0.;
        centers[j] = mix(home,prior.xy,select(0.,.965,valid));
    }
    var center = centers[cell.x];
    var radius = .0;
    if (mode == 3) {
        let a = TAU*f32(cell.x)/f32(count)+clock*.42;
        let ellipse = vec2f(.41*cos(a),.238*sin(a))*select(1.,0.,count == 1);
        center = .5+(ellipse+P(5u)*vec2f(.24*cos(.91*clock+1.16+a),.092*sin(clock+a)))/aspect;
        radius = .1;
    } else {
        // One damped weighted Voronoi update per frame, in isotropic screen units.
        var sum = vec4f(0.);
        for (var y = 0; y < 14; y++) {
            for (var x = 0; x < 24; x++) {
                let grid = vec2f(24.,14.);
                let st = (vec2f(f32(x),f32(y))+.5)/grid;
                let dp = (st-center)*aspect;
                let d2 = dot(dp,dp);
                var owned = true;
                for (var k = 0; k < 12; k++) {
                    if (k >= count) { break; }
                    let r = (st-centers[k])*aspect;
                    if (dot(r,r) < d2) { owned = false; break; }
                }
                if (!owned) { continue; }
                let s = .25/grid;
                let t = vec2f(s.x,-s.y);
                let c = .25*(src(st+s).rgb+src(st-s).rgb+src(st+t).rgb+src(st-t).rgb);
                let light = max(c.r,max(c.g,c.b));
                let chroma = light-min(c.r,min(c.g,c.b));
                var w = smoothstep(P(3u),P(3u)+.062,light);
                if (mode == 1) { w *= min(4.,light*light); }
                if (mode == 2) { w *= smoothstep(.025,.31,chroma/max(.01,light)); }
                sum += vec4f(dp,d2,1.)*w;
            }
        }
        if (sum.w > .001) {
            let mean = sum.xy/sum.w;
            center += mean/aspect;
            radius = clamp(sqrt(max(0.,sum.z/sum.w-dot(mean,mean))),.024,.48);
        }
        if (old.z > 0. && old.z < 1. && u.frame > 0.) {
            let gain = 1.-exp(-max(.001,u.dt)/max(.001,P(4u)));
            center = mix(old.xy,center,gain);
            radius = mix(old.z,radius,gain);
        }
    }
    // Zero terminates the list. Two marks a lost region that can acquire again.
    let state = vec3f(center,select(radius,2.,radius < .006));
    return vec4f(raw.rgb,state[cell.y]);
}`;

// Three columns by five rows, packed with the leftmost pixel in the low bit.
const digits = ['75557', '23227', '71747', '71717', '55711', '74717', '74757', '71111', '75757', '75717']
  .map((rows) => '0x' + parseInt(rows, 8).toString(16) + 'u')
  .join(',');

const draw = `
fn region(i: i32) -> vec3f {
    let st = vec2f(textureLoad(fx_in0,vec2i(i,0),0).a, textureLoad(fx_in0,vec2i(i,1),0).a);
    let r = textureLoad(fx_in0,vec2i(i,2),0).a;
    return vec3f(st*u.res + vec2f(P(0u),P(1u))*u.res.y,r);
}
fn segment(p: vec2f, a: vec2f, b: vec2f, dashed: bool) -> f32 {
    let ab = b-a;
    let t = clamp(dot(p-a,ab)/max(.001,dot(ab,ab)),0.,1.);
    if (dashed && fract(t*length(ab)/12.) > .56) { return 1e5; }
    return length(p-a-t*ab);
}
fn glyph(pos: vec2i, value: i32, places: i32) -> bool {
    if (pos.x < 0 || pos.x >= 4*places || pos.y < 0 || pos.y > 4 || pos.x%4 == 3) { return false; }
    let divisors = array<i32,5>(1,10,100,1000,10000);
    let digit = (value/divisors[places-1-pos.x/4])%10;
    let font = array<u32,10>(${digits});
    return (font[digit] & (1u << u32(14-pos.y*3-pos.x%4))) != 0u;
}
fn fx(uv: vec2f) -> vec4f {
    let raw = src(uv);
    let pt = uv*u.res;
    let paper = mix(vec3f(.71,.78,.91),vec3f(.41,.37,.38),uv.y);
    let light = max(raw.r,max(raw.g,raw.b));
    let coverage = smoothstep(.001,.036,light);
    let air = mix(paper,raw.rgb*vec3f(.86,.87,.9),coverage);
    let grain = hash21(floor(pt))-.5;
    let base = mix(raw.rgb,air,P(9u))+grain*.023*P(9u);
    let shape = i32(round(P(2u)));
    let links = i32(round(P(3u)));
    let labels = i32(round(P(4u)));
    let style = i32(round(P(5u)));
    let inkSet = array<vec3f,4>(vec3f(.004,.006,.008),vec3f(1.1,1.1,1.),vec3f(1.,.044,.009),vec3f(.012,.065,1.));
    let pen = inkSet[clamp(i32(round(P(6u))),0,3)];
    let weight = P(7u)*max(.76,u.res.y/900.);
    let axis = vec2f(cos(P(10u)),sin(P(10u)));
    let unit = max(1.,round(u.res.y/480.));
    var dist = 1e5;
    var line = 1e5;
    var frame = 1e5;
    var mark = 1e5;
    var badge = false;
    var textOn = false;
    var prevPoint = vec2f(0.);
    var first = vec2f(0.);
    var seen = 0;
    for (var i = 0; i < 12; i++) {
        if (i >= i32(u.res.x) || u.res.y < 3.) { break; }
        let targetInfo = region(i);
        if (targetInfo.z <= 0.) { break; }
        if (targetInfo.z >= 1.) { continue; }
        let center = targetInfo.xy;
        if (seen == 0) { first = center; }
        if (seen > 0 && links > 0) {
            line = min(line,segment(pt,select(prevPoint,first,links == 3),center,links == 4));
        }
        prevPoint = center;
        seen++;
        let kind = select(shape,i%5,shape == 5);
        let radius = .5*P(11u)*u.res.y*mix(1.,clamp(targetInfo.z*8.,.42,1.85),P(12u));
        let width = radius*select(1.,P(13u),kind == 1);
        let p = pt-center;
        let v = abs(vec2f(dot(p,axis),dot(p,vec2f(-axis.y,axis.x))));
        var d = max(v.x-width,v.y-radius);
        if (kind == 2) { d = length(v)-radius; }
        if (kind == 3) { d = (v.x+v.y-radius)*.707107; }
        if (kind == 4) { d = max(v.y,dot(v,vec2f(.866025,.5)))-radius*.866025; }
        dist = min(dist,d);
        frame = min(frame,abs(d));
        let m = abs(p);
        mark = min(mark,max(min(m.x,m.y),max(m.x,m.y)-5.*unit));
        if (labels > 0 && all(center >= vec2f(0.)) && all(center < u.res)) {
            let places = select(2,5,labels > 1);
            let cells = select(4*places,42,labels == 2);
            let bound = abs(axis)*width+abs(axis.yx)*radius;
            let top = select(bound.y+3.,-bound.y-9.*unit-3.,center.y > bound.y+9.*unit+3.);
            let corner = clamp(center+vec2f(-bound.x,top),vec2f(0.),max(vec2f(0.),u.res-vec2f(f32(cells+3),9.)*unit));
            let b = vec2i(floor((pt-floor(corner))/unit))-vec2i(2);
            if (b.x >= -2 && b.x <= cells && b.y >= -2 && b.y <= 6) {
                badge = true;
                let number = select(i+1,i32(round(width*2.)),labels == 3);
                textOn = glyph(b,number,places);
                if (labels == 2) {
                    let xy = vec2i(clamp(round(center),vec2f(0.),u.res-1.));
                    textOn = glyph(b,xy.x,5) || glyph(b-vec2i(22,0),xy.y,5) || (b.x == 20 && b.y == 3);
                }
            }
        }
    }
    if (links == 2 && seen > 2) { line = min(line,segment(pt,prevPoint,first,false)); }
    var col = base;
    if (dist < 1. && style != 3) {
        let detail = abs(luma(src(uv+texel()).rgb)-luma(src(uv-texel()).rgb));
        let shadow = clamp(coverage*(.37+.62*smoothstep(.018,.49,light))+1.8*detail,0.,1.);
        let negative = mix(paper*.84,vec3f(.003,.002,.006),shadow);
        let xray = mix(vec3f(.004,.008,.026),vec3f(.42,.9,1.),.46*shadow+min(.76,3.*detail));
        var scan = mix(negative,xray,P(8u));
        if (style == 1) { scan = 1.-clamp(base,vec3f(0.),vec3f(1.)); }
        if (style == 2) { scan = vec3f(1.-smoothstep(.48,.52,shadow)); }
        col = mix(col,scan,P(15u)*(1.-smoothstep(-.7,.7,dist)));
    }
    if (weight > 0.) {
        let stroke = min(frame,select(1e5,mark,P(14u) > .5));
        let edges = 1.-smoothstep(-.65,.65,stroke-weight*.5);
        let wire = (1.-smoothstep(-.6,.6,line-weight*.4))*smoothstep(0.,2.,dist);
        col = mix(col,pen,max(edges,.85*wire));
    }
    if (badge) { col = select(pen,select(vec3f(1.),vec3f(.003),luma(pen) > .4),textOn); }
    return vec4f(col,1.);
}`;

export const blobNegative: NodeDef = {
  type: 'blobNegative',
  label: 'Blob Negative',
  family: 'fx',
  description:
    'Track visible clusters on black by mass, brightness or pigment. Draw linked negative windows, IDs or pixel measurements. Free float releases the windows.',
  inputs: [{ key: 'in', label: 'Picture', type: 'texture' }],
  outputs: [{ key: 'out', label: 'Picture', type: 'texture' }],
  params: trackerSettings.map((s) => s.param),
  fx: (c) => [
    {
      kind: 'custom',
      code: detect,
      mix: 1,
      params: ['count', 'plate', 'mode', 'threshold', 'follow', 'drift', 'floatSpeed'].map((k) => c.m(k)),
    },
    {
      kind: 'custom',
      code: draw,
      mix: 1,
      params: [
        'x',
        'y',
        'shape',
        'lines',
        'metrics',
        'style',
        'pen',
        'stroke',
        'process',
        'air',
        'turn',
        'size',
        'fit',
        'ratio',
        'marks',
        'opacity',
      ].map((k) => c.m(k)),
    },
  ],
};
