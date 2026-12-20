import type { NodeDef, ParamDef } from './nodes';

// Composited after the lens. The scan samples the very same pixels as the
// open air, including when the eye rolls or the subject passes behind it.
const code = `
fn fx(uv: vec2f) -> vec4f {
    let raw = src(uv);
    let px = 1./u.res.y;
    let p = (uv-.5)*vec2f(u.res.x/u.res.y,1.);
    let clock = u.time*P(6u);
    let q = p-vec2f(P(2u),P(3u))-P(5u)*vec2f(.24*cos(.91*clock+1.16),.092*sin(clock));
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
        let g = vec2f(p.x*z*2.,z*2.4-.13*clock);
        let v = noise2(g*6.)*.54+noise2(g*17.)*.28+noise2(g*62.)*.18;
        let cliff = mix(vec3f(.005,.004,.006),vec3f(.068,.068,.031),smoothstep(.31,.89,v));
        sky = mix(sky,cliff*(.59+.41*noise2(g*177.))+.0009*min(z,10.),smoothstep(-px,px,horizon));
    }
    let light = max(raw.r,max(raw.g,raw.b));
    let coverage = smoothstep(.001,.036,light);
    let air = mix(sky,raw.rgb*vec3f(.86,.87,.9),coverage);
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
  ['plate', 'Plate', 0, 1, 1],
  ['size', 'Plate height', 0.08, 1.4, 0.49],
  ['x', 'Plate X', -1, 1, 0.185],
  ['y', 'Plate Y', -0.7, 0.7, -0.08],
  ['ratio', 'Plate width ratio', 0.15, 2, 0.62],
  ['drift', 'Float distance', 0, 2, 0.41],
  ['floatSpeed', 'Float speed', -2, 2, 0.49],
  ['ground', 'Landscape', 0, 1, 1],
  ['turn', 'Plate rotation', -3.14, 3.14, 0],
  ['horizon', 'Horizon', -0.48, 0.52, 0.33],
  ['process', 'Ink to X-ray', 0, 1, 0],
  ['air', 'Paper sky', 0, 1, 1],
];

export const plateControls: ParamDef[] = options.map(([key, label, min, max, value]) => ({
  key,
  label,
  kind: 'number',
  min,
  max,
  step: 0.01,
  default: value,
}));

export const negativePlate: NodeDef = {
  type: 'negativePlate',
  label: 'Floating Negative',
  family: 'fx',
  description:
    'Float a movable ink or X-ray window over the rendered scene. Paper sky and a basalt horizon work best over black.',
  inputs: [{ key: 'in', label: 'Picture', type: 'texture' }],
  outputs: [{ key: 'out', label: 'Picture', type: 'texture' }],
  params: plateControls,
  fx: (c) => ({ kind: 'custom', params: options.map(([key]) => c.m(key)), mix: 1, code }),
};
