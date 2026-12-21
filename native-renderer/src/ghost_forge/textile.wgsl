// Rest-space weave. x follows the selvage, y runs across the cloth.
// A derivative footprint progressively suppresses subpixel yarns.
fn yarnHash(p: vec2f) -> f32 {
    var q = fract(p.xyx*vec3f(.1031,.1030,.0973));
    q += dot(q, q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
}

fn yarnNoise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let a = f*f*(3.-2.*f);
    return mix(mix(yarnHash(i),yarnHash(i+vec2f(1,0)),a.x),
               mix(yarnHash(i+vec2f(0,1)),yarnHash(i+vec2f(1,1)),a.x),a.y)-.5;
}

struct Textile {
    slope: vec2f,
    shade: f32,
    cotton: f32,
    roughness: f32,
};

fn textile(kind: i32, q: vec2f, pixel: f32) -> Textile {
    let res = 1.-smoothstep(.16,.56,pixel);
    let fuzz = 1.-smoothstep(.035,.26,pixel);
    let lint = yarnNoise(q*vec2f(3.,9.))*fuzz;
    let fleck = yarnNoise(q*vec2f(13.,11.))*fuzz;
    let nap = yarnNoise(q*1.3)*res;
    let slope = .21*vec2f(lint+fleck,fleck-lint);
    let face = 1.+.17*nap+.43*fleck+.25*lint;
    if kind == 9 {
        // Round wales and a narrow trough of shadow between each pair.
        let a = 2.*PI*(q.y+.023*nap);
        let pile = .5-.5*cos(a);
        let groove = pow(1.-pile,4.);
        return Textile(slope+vec2f(0., .73*res*sin(a)/(pile+.47)),
            face*(1.-.63*mix(.27,groove,res)),0.,.87);
    }
    if kind == 10 {
        // Shrunk hide. The same cells break up the grazing highlight.
        let hide = q*1.25+vec2f(.35*nap,.16*lint);
        let small = cells(vec3f(hide,0.35));
        let crease = smoothstep(.24,.61,small)*res;
        return Textile(slope*.47+vec2f(nap,lint)*.36,
            1.-.54*crease+.17*fleck,0.,.33+.32*crease+.18*nap);
    }
    if kind == 11 {
        // 3-over-1 twill, pale weft exposed on every fourth pick.
        let yarn = q*7.6;
        let bias = (yarn.x-yarn.y)*.25;
        let weft = .5+.5*cos(2.*PI*bias);
        let thread = cos(2.*PI*mix(yarn.x,yarn.y,weft))*fuzz;
        let pale = mix(.23,pow(weft,5.),1.-smoothstep(.095,.29,pixel));
        return Textile(slope+vec2f(1.,-1.)*(.19*res*sin(2.*PI*bias)),
            face*(.88+.115*thread+.16*nap),pale*(.081+.055*thread),.79);
    }
    // Matted wool with fine, bent fibres crossing the direction of the nap.
    let fibre = yarnNoise(vec2f(.94*q.x,13.*q.y+1.8*nap+sin(q.x)));
    return Textile(slope,face, .052*smoothstep(.27,.49,fibre)*fuzz,.93);
}
