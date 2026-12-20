import type { NodeDef, ParamDef } from './nodes';

// Composited after the lens. The scan samples the very same pixels as the
// open air, including when the eye rolls or the subject passes behind it.
const code = `
fn fx(uv: vec2f) -> vec4f {
    let raw = src(uv);
    let px = 1./u.res.y;
    let p = (uv-.5)*vec2f(u.res.x/u.res.y,1.);
    let clock = u.time*P(6u);
    let q = p-vec2f(P(2u),P(3u))-P(5u)*vec2f(.21*cos(.77*clock),.092*sin(clock));
    let a = P(8u)+.062*P(5u)*sin(clock*.62);
    let local = vec2f(dot(q,vec2f(cos(a),sin(a))),dot(q,vec2f(-sin(a),cos(a))));
    let d = abs(local)-vec2f(P(4u),1.)*P(1u)*.5;
    let dist = max(d.x,d.y);
    let mask = P(0u)*(1.-smoothstep(-px,px,dist));
    let grain = hash21(floor(uv*u.res))-.5;
    let horizon = p.y-P(9u)+.019*noise2(vec2f(6.*p.x,1.))+.004*noise2(vec2f(29.*p.x,2.));
    var sky = mix(vec3f(.71,.78,.91),vec3f(.41,.37,.38),uv.y);
    sky += .09*(noise2(p*4.+vec2f(.055*clock,0.))-.5);
    if (horizon > -px && P(7u) > 0.) {
        let z = .32/(.033+max(0.,horizon));
        let g = vec2f(p.x*z,z-.13*clock);
        let v = noise2(g*6.)*.54+noise2(g*17.)*.28+noise2(g*62.)*.18;
        let cliff = mix(vec3f(.012,.009,.012),vec3f(.128,.153,.071),smoothstep(.31,.89,v));
        sky = mix(sky,cliff*(.59+.41*noise2(g*177.))+.004*min(z,10.),smoothstep(-px,px,horizon));
    }
    let light = max(raw.r,max(raw.g,raw.b));
    let coverage = smoothstep(.004,.103,light);
    let air = mix(sky,raw.rgb,coverage);
    let detail = abs(luma(src(uv+texel()).rgb)-luma(src(uv-texel()).rgb));
    let shadow = clamp(coverage*(.37+.62*smoothstep(.018,.49,light))+1.8*detail,0.,1.);
    let negative = mix(sky*.84,vec3f(.003,.002,.006),shadow);
    let xray = mix(vec3f(.004,.008,.026),vec3f(.42,.9,1.),.46*shadow+min(.76,3.*detail));
    let scan = mix(negative,xray,P(10u));
    var col = mix(mix(raw.rgb,air,P(11u)),scan,mask);
    let border = P(0u)*(1.-smoothstep(px*.35,px*1.35,abs(dist)));
    col = mix(col,vec3f(.015),.84*border);
    return vec4f(col+grain*.023,1.);
}`;

const options: [string, string, number, number, number][] = [
  ['plate','Plate',0,1,1], ['size','Plate height',.08,1.4,.56], ['x','Plate X',-1,1,.185],
  ['y','Plate Y',-.7,.7,-.083], ['ratio','Plate width ratio',.15,2,.62],
  ['drift','Float distance',0,2,.29], ['floatSpeed','Float speed',-2,2,.49],
  ['ground','Landscape',0,1,1], ['turn','Plate rotation',-3.14,3.14,0],
  ['horizon','Horizon',-.48,.52,.286], ['process','Ink to X-ray',0,1,0], ['air','Paper sky',0,1,1],
];

export const plateControls: ParamDef[] = options.map(([key,label,min,max,value]) =>
  ({ key,label,kind: 'number',min,max,step:.01,default:value }));

export const negativePlate: NodeDef = {
  type: 'negativePlate', label: 'Floating Negative', family: 'fx',
  description: 'Float a movable ink or X-ray window over the rendered scene. Paper sky and a basalt horizon work best over black.',
  inputs: [{ key:'in', label:'Picture', type:'texture' }], outputs: [{ key:'out', label:'Picture', type:'texture' }],
  params: plateControls,
  fx: c => ({ kind:'custom', params: options.map(([key]) => c.m(key)), mix:1, code }),
};

export const layerSwitch: NodeDef = {
  type:'layerSwitch', label:'Expose Switch', family:'signal',
  description:'A checkbox on the layer. Sends zero when off and one when on.',
  inputs:[], outputs:[{ key:'out', label:'Value', type:'scalar' }],
  params:[{ key:'name', label:'Name', kind:'text', default:'Enabled' },
    { key:'group', label:'Group', kind:'text', default:'Controls' },
    { key:'default', label:'Default', kind:'toggle', default:true }],
  signal: c => `param(${c.slot()}u)`,
};
