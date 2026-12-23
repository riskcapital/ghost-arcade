// One thread owns a full chain. Root coordinates are persistent triangle
// barycentrics, never a 3D noise lookup on the deformed surface.
struct SkinVertex { p: vec3f, uv:u32, n:vec3f, dye:u32 };
@group(0) @binding(0) var<uniform> fur:GroomParams;
@group(0) @binding(1) var<storage,read_write> guides:array<Guide>;
@group(0) @binding(2) var<storage,read> skin:array<SkinVertex>;
@group(0) @binding(3) var<storage,read> indices:array<u32>;

// Match the panel writer without requiring the optional packed-float feature.
fn strandUV(bits:u32)->vec2f{
    let h=vec2u(bits&65535u,bits>>16u);
    let exponent=(h>>vec2u(10u))&vec2u(31u);
    let value=bitcast<vec2f>(((h&vec2u(32768u))<<vec2u(16u))|((exponent+vec2u(112u))<<vec2u(23u))|((h&vec2u(1023u))<<vec2u(13u)));
    return select(vec2f(0.),value,exponent>vec2u(0u));
}
fn pigment(v:SkinVertex) -> vec3f {
    let c = unpack4x8unorm(v.dye);
    return select(c.xyz,c.xyz*c.xyz,v.dye>>24u==127u);
}
fn phase(rate:f32)->f32{
    let period = fur.motion.z;
    if period<=0. { return fur.motion.x*rate; }
    let cycles = round(period*rate/6.2831853);
    return 6.2831853 * cycles * fract(fur.motion.x/period);
}
@compute @workgroup_size(64)
fn integrate(@builtin(global_invocation_id) gid:vec3u) {
    let k=gid.x;
    if k>=fur.counts.x {return;}
    let face = min(fur.counts.y-1u,u32((f32(k)+strandRand(k+137u))*f32(fur.counts.y)/f32(fur.counts.x)));
    let a=skin[indices[face*3u]];
    let b=skin[indices[face*3u+1u]];
    let c=skin[indices[face*3u+2u]];
    let j=sqrt(strandRand(k+1157u));
    let v=j*strandRand(k+74u);
    let w=vec3f(1.-j,j-v,v);
    let root=(fur.model*vec4f(a.p*w.x+b.p*w.y+c.p*w.z,1.)).xyz;
    let n=unitOr((fur.model*vec4f(a.n*w.x+b.n*w.y+c.n*w.z,0.)).xyz,vec3f(0.,1.,0.));
    let edge=select(b.p-a.p,c.p-a.p,(face&1u)!=0u);
    let e=(fur.model*vec4f(edge,0.)).xyz;
    let alt=select(vec3f(0.,1.,0.),vec3f(1.,0.,0.),abs(n.y)>.9);
    let t=unitOr(e-n*dot(e,n),normalize(cross(alt,n)));
    let sideways=cross(n,t);
    let uv=strandUV(a.uv)*w.x+strandUV(b.uv)*w.y+strandUV(c.uv)*w.z;
    let angle=6.2831853*uv;
    let rnd=strandRand(k+701u);
    let curl=fur.wind.y;
    let wav=angle.x*9.+angle.y*3.+1.5*sin(angle.x*5.-angle.y);
    let tuft=.5+.5*sin(wav);
    let plume=fur.counts.w!=0u;
    let scale=length(fur.model[0].xyz);
    let len=scale*fur.shape.x*select(.66+.26*tuft+.26*rnd+.17*pow(rnd,11.),
        .76+.17*tuft+.14*rnd+.095*pow(rnd,8.),plume);
    let stepLen=len/12.;
    let dt=fur.motion.y;
    let oldRoot=guides[k].points[0].p.xyz;
    let cycle=fur.motion.z>0.;
    let reset=dt<0. || dt>.12 || distance(oldRoot,root)>max(.15,len*.9) || cycle;
    let tick=clamp(dt,0.,.1);
    let substeps=clamp(u32(ceil(tick*90.)),1u,9u);
    let h=tick/f32(substeps);
    let gust=phase(fur.wind.w);
    let breeze=phase(fur.wind.w*.58);
    let storm=phase(fur.wind.w*1.73);
    let whorl=sin(angle.x*6.+angle.y*2.+gust+.76*sin(3.*angle.x-breeze));
    let azimuth=.57*sin(3.*angle.x+2.*angle.y)+.33*curl*sin(wav)+.14*(rnd-.5);
    let brush=t*cos(azimuth)+sideways*sin(azimuth);
    let crossBrush=cross(n,brush);
    let gravity=vec3f(0.,-fur.wind.x*1.7,0.);
    let forcePhase=2.35*root.x+root.y*1.55-1.3*root.z;
    let stiffness=fur.motion.w;
    let damping=exp(-h*(9.+9.*stiffness));
    let rate=13.+stiffness*22.;
    let spring=rate*rate;
    var p:array<vec3f,13>;
    var vel:array<vec3f,13>;
    var rest:array<vec3f,13>;
    rest[0]=root;
    // The outward groom builds a broad whorl across neighbouring triangles.
    // Modulate the parting with a travelling pulse, then add fine kinks.
    let swirl=sin(4.*angle.x+2.*angle.y+1.2*sin(3.*angle.y+angle.x));
    let comb=t*(.28+.35*swirl)+sideways*(.31*sin(wav)+.23*swirl);
    let fluff=fur.wind.y*(.35+.65*rnd);
    // Build the rest curve in the moving scalp frame. Wind travels from
    // root to tip. Its periodic version is also the seek/loop solution.
    for(var i=1u;i<=12u;i++){
        let s=(f32(i)-.5)/12.;
        let q=gust+forcePhase-s*1.94;
        let wind=vec3f(sin(q)+.45*sin(storm+root.y*4.-3.*s),
            .46*cos(q+root.x),cos(breeze-forcePhase+1.22*s));
        let air=fur.wind.z*(wind+crossBrush*whorl*1.14);
        let wave=curl*sin(6.5*s+wav+.38*whorl);
        let fall=s*(gravity+air);
        var d=n*(.88-.96*s+.39*wave)+brush*(.5+1.06*s)+crossBrush*(.48*wave+.37*s*sin(wav)) + fall;
        if plume {
            let bend=s*(.48+.52*s);
            let turbulence=t*sin(s*9.+wav)+sideways*cos(s*11.+wav);
            let gustDir=wind+.68*whorl*t+.45*sin(q-2.*s)*sideways;
            let drift=gravity+fur.wind.z*gustDir;
            d=n+comb*(.4+s)+fluff*turbulence+.86*bend*(drift-n*dot(n,drift));
        }
        d+=n*max(-.16-dot(n,d),0.);
        rest[i]=rest[i-1u]+unitOr(d,n)*stepLen;
    }
    for(var i=0u;i<=12u;i++){
        let old=guides[k].points[i];
        p[i]=select(old.p.xyz,rest[i],reset);
        vel[i]=select(old.velocity.xyz,vec3f(0.),reset);
        guides[k].points[i].prev=select(old.p,vec4f(p[i],0.),(reset && !cycle) || dt<0.);
    }
    if plume && !reset {
        // Integrate the link directions. Feeding positional constraint
        // corrections back as velocity amplified tiny errors down the chain.
        // Only transverse momentum survives, and arc length is exact by construction.
        let drag=(oldRoot-root)/max(.001,tick);
        let flow=drag*min(1.,1./max(.001,length(drag)));
        for(var sub=0u;sub<substeps;sub++){
            var parent=p[0];
            p[0]=mix(oldRoot,root,f32(sub+1u)/f32(substeps));
            var prevDir=n;
            for(var i=1u;i<=12u;i++){
                let s=f32(i)/12.;
                let dir=unitOr(p[i]-parent,n);
                parent=p[i];
                let omega=(11.+stiffness*23.)*(1.32-.62*s);
                let restDir=(rest[i]-rest[i-1u])/max(stepLen, 1e-4);
                let targetDir=unitOr(mix(restDir,prevDir,.24)+flow*(.47*s),n);
                let dv=(targetDir-dir)*(h*omega*omega);
                let velocity=vel[i]*exp(-h*omega*1.42)+dv;
                let next=unitOr(dir+h*(velocity-dir*dot(dir,velocity)),n);
                prevDir=unitOr(next+n*max(0.,.055-dot(next,n)),n);
                p[i]=p[i-1u]+prevDir*stepLen;
                vel[i]=velocity-prevDir*dot(velocity,prevDir);
            }
        }
    } else if !reset {
        // Semi-implicit damped bending springs, then project each link to
        // fixed length from the pinned root. Transport the root between steps.
        for(var sub=0u;sub<substeps;sub++){
            let pin=mix(oldRoot,root,f32(sub+1u)/f32(substeps));
            p[0]=pin;
            var dir=n;
            for(var i=1u;i<=12u;i++){
                let s=f32(i)/12.;
                let old=p[i];
                let goal=rest[i]+pin-root;
                let a0=(goal-old)*spring*(1.22-.78*s);
                let pred=old+(vel[i]*damping+a0*h)*h;
                let desired=rest[i]-rest[i-1u];
                let bend=mix(desired,dir*stepLen,.38);
                let elastic=unitOr(mix(pred-p[i-1u],bend,1.-exp(-h*(17.+32.*stiffness)*(1.5-s))),n);
                // Non-penetration against the local scalp tangent plane.
                let lift=max(0.,.16*s-dot(p[i-1u]-pin,n)/max(stepLen, 1e-4)-dot(elastic,n));
                dir=unitOr(elastic+n*lift,n);
                p[i]=p[i-1u]+dir*stepLen;
                vel[i]=(p[i]-old)/max(h,1e-5);
            }
        }
    }
    let spread=select(clamp(length(e)*.43,.006,.043),.026*scale,plume);
    guides[k].oldComb=select(guides[k].comb,vec4f(t,spread),reset);
    guides[k].comb=vec4f(t,spread);
    guides[k].normal=vec4f(n,rnd);
    guides[k].dye=vec4f(pigment(a)*w.x+pigment(b)*w.y+pigment(c)*w.z,tuft);
    for(var i=0u;i<=12u;i++){
        guides[k].points[i].p=vec4f(p[i],0.);
        guides[k].points[i].velocity=vec4f(vel[i],0.);
    }
}
