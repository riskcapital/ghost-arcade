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
    if kind == 12 {
        // Plain weave: warp over weft, then under, on a checker. Each yarn
        // is round across and dips where it crosses; slubs swell it here
        // and there along its length.
        let yarn = q*7.;
        let fine = 1.-smoothstep(.16,.56,pixel*7.);
        let cell = floor(yarn);
        let f = fract(yarn)-.5;
        let over = fract((cell.x+cell.y)*.5) < .25;
        let along = select(f.y, f.x, over);
        let across = select(f.x, f.y, over);
        let slub = 1.+.7*max(yarnNoise(vec2f(select(q.y, q.x, over)*.8, select(cell.x, cell.y, over)*7.3)), 0.)*fine;
        let crown = cos(PI*across)*(.72+.28*cos(PI*along));
        // Height gradient across and along the top yarn, then in (x, y).
        let g = vec2f(-PI*sin(PI*across)*(.72+.28*cos(PI*along)), -.28*PI*sin(PI*along)*cos(PI*across));
        return Textile(.06*vec2f(lint,fleck) + .2*fine*slub*select(g, g.yx, over),
            (1.+.08*nap+.14*fleck)*(.8+.2*crown*fine), 0., .82);
    }
    if kind == 13 {
        // Satin: long, smooth warp floats, a tie every fifth pick, offset
        // by two from one end to the next.
        // Each detail fades out on its own scale, before it can alias.
        let yarn = q*vec2f(2.2, 11.);
        let rows = 1.-smoothstep(.16,.56,pixel*11.);
        let ties = 1.-smoothstep(.16,.56,pixel*11.)*.5-smoothstep(.16,.56,pixel*2.2)*.5;
        let row = floor(yarn.y);
        let f = fract(yarn.y)-.5;
        let tie = fract(yarn.x+.4*row);
        let dip = (1.-smoothstep(0.,.07,min(tie,1.-tie)))*ties*rows;
        return Textile(vec2f(.5*dip*sign(.5-tie), -.35*rows*sin(2.*PI*f))+.02*vec2f(lint,fleck),
            (1.+.04*nap+.05*fleck)*(1.-.22*dip), 0., .26);
    }
    // Matted wool with fine, bent fibres crossing the direction of the nap.
    let fibre = yarnNoise(vec2f(.94*q.x,13.*q.y+1.8*nap+sin(q.x)));
    return Textile(slope,face, .052*smoothstep(.27,.49,fibre)*fuzz,.93);
}
