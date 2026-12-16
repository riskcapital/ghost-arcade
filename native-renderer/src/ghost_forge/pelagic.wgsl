// Mercurial's lighting dome and optical surfaces. The reflected horizon and
// visible water share a key, shadow band and the same moving wave coordinates.
fn sea_wave(q:vec2f,t:f32)->f32 {
    let p=q+vec2f(.51*sin(q.y*1.3+t),.42*cos(q.x*1.7-t*.73));
    return sin(p.x+sin(1.36*p.y-t))+sin(1.81*p.y+.63*p.x+t)
        +.52*sin(dot(p,vec2f(3.2,-1.74))+1.3*t)+.22*cos(dot(p,vec2f(6.3,3.3))-t);
}
fn sea_water(d:vec3f,travel:f32,t:f32)->vec3f {
    let up=max(0.,d.y);
    let x=d.x+.18*d.y;
    let corona=exp(-9.*x*x);
    let a=atan2(x,.75-d.y);
    let flicker=sin(a*54.+.91*sin(a*24.+t))+.52*sin(a*113.-t*.68)+.35*sin(a*183.+.7*t);
    let rays=exp(-5.*x*x)*smoothstep(-.35,.42,d.y)*(.38+.18*flicker);
    var c=mix(vec3f(.001,.004,.014),vec3f(.012,.116,.18),smoothstep(-.32,.46,d.y));
    c+=vec3f(.009,.235,.31)*(rays+.44*corona*smoothstep(-.19,.34,d.y));
    let incidence=max(abs(d.y),.115);
    let q=d.xz*(4./incidence)-vec2f(0.,travel);
    let fine=sea_wave(q*vec2f(1.9,2.8),t*.49);
    let broad=sea_wave(q*.52,t*.31);
    let sun=exp(-14.*x*x-14.*(d.y-.43)*(d.y-.43));
    let facet=smoothstep(.66,2.6,fine+.58*broad);
    let surface=smoothstep(.16,.38,up+.012*broad);
    c+=surface*(vec3f(.009,.085,.115)*(.48*broad+facet)+vec3f(.24,.79,.95)*sun*(.6+2.2*facet));
    let lace=exp(-3.6*abs(fine*.34+broad));
    c+=vec3f(.006,.31,.4)*exp(-9.*x*x)*smoothstep(.21,.38,-d.y)*(.25+lace);
    return max(c,vec3f(.0001));
}
fn sea_reflector(r:vec3f,p:vec3f,t:f32)->vec3f {
    let q=normalize(r+.016*p);
    let sky=smoothstep(-.33,.76,q.y);
    var c=mix(vec3f(.002,.007,.019),vec3f(.034,.071,.10),sky);
    let bank=q.y+.052*sin(q.x*13.+q.z*7.)+.018*sin(q.z*41.);
    c*=.19+.81*smoothstep(-.15,.12,abs(bank+.06));
    let top=smoothstep(.60,.68,bank)*smoothstep(.04,.21,abs(q.x-.24*q.z));
    let veil=sin(q.x*11.+q.z*3.+.24*t)*sin(q.z*15.+q.x*6.);
    c+=vec3f(1.8,2.5,2.9)*top*(.78+.36*veil)*(.28+.72*smoothstep(.01,.05,abs(q.z-.16)));
    c+=vec3f(.28,.57,.76)*exp(-110.*(q.y+.47)*(q.y+.47))*smoothstep(.12,.67,abs(q.x));
    c+=vec3f(1.,.23,.081)*6.*pow(max(dot(q,normalize(vec3f(.88,-.26,.56))),0.),138.);
    c+=vec3f(.74,.055,.46)*3.*pow(max(dot(q,normalize(vec3f(.94,-.4,-.14))),0.),72.);
    c+=vec3f(.18,.71,.95)*4.*pow(max(dot(q,normalize(vec3f(-.76,.32,-.52))),0.),82.);
    let panel=abs(q.x*.84+q.z*.55+.24*q.y);
    c+=vec3f(.28,.45,.6)*(1.-smoothstep(.025,.077,panel))*smoothstep(-.31,.25,q.y);
    c*=.47+.45*smoothstep(.015,.18,abs(q.y+.19))+.13*veil;
    return c;
}
fn sea_glass(v:vec3f,n:vec3f,p:vec3f,uv:vec2f,seed:vec3f,gem:bool,t:f32)->vec3f {
    let incidence=clamp(dot(v,n),0.,1.);
    let tdir=refract(-v,n,.705);
    // Approximate a rear interface, with a separate exit direction per channel.
    let opposite=normalize(-n+.68*tdir+select(.17,.54,gem)*sin(p.yzx*1.8+seed*4.));
    let inner=reflect(tdir,opposite);
    let split=.046+.071*(1.-incidence);
    let spectrum=vec3f(sea_reflector(inner+split*n,p,t).r,sea_reflector(inner,p,t).g,
                       sea_reflector(inner-split*n,p,t).b);
    let film=.52+.48*cos(vec3f(.0,2.08,4.16)+17.*incidence+seed.y*7.+p.y*.9);
    let caustic=pow(.5+.5*sin(14.*incidence+2.*p.y+seed.z*4.),9.);
    var c=.26*spectrum+vec3f(.003,.023,.038)+film*(.01+.27*pow(1.-incidence,2.)+.22*caustic);
    if gem {
        let du=abs(fract(uv.x+.5)-.5);
        let dv=min(abs(uv.y-.25),abs(uv.y-.5));
        let edge=1.-smoothstep(.006,.037,min(du,dv*5.));
        let cut=fract(uv.x);
        let line=1.-smoothstep(.0,.035,abs(cut-fract(uv.y*2.)));
        let prism=.5+.5*cos(vec3f(1.,3.1,5.2)+8.*uv.y+4.*cut+seed.x*17.);
        let fire=pow(max(0.,sin(6.*uv.y+2.*cut+seed.y*7.)),8.);
        c+=film*(.018+.88*edge+.08*line)+vec3f(.36,.62,.72)*edge+prism*(.062+.4*fire);
    }
    return c;
}

// Mercurial palette in linear light. Clamp negative cosine roundoff before HDR gain.
fn sea_electric(h:f32)->vec3f {
    let c=.5+.5*cos(6.2831853*(h+vec3f(0.,.667,.333)));
    return c*c*c+.005;
}
fn star_hash(q:vec2f)->f32 {
    var p=fract(vec3f(q.xyx)*vec3f(.1031,.103,.0973));
    p+=dot(p,p.yzx+33.33);
    return fract((p.x+p.y)*p.z);
}
fn star_noise(p:vec2f)->f32 {
    let i=floor(p);
    let u=fract(p);
    let f=u*u*(3.-2.*u);
    return mix(mix(star_hash(i),star_hash(i+vec2f(1,0)),f.x),
               mix(star_hash(i+vec2f(0,1)),star_hash(i+vec2f(1)),f.x),f.y);
}
fn star_dust(p:vec2f,rate:f32)->f32 {
    let cell=floor(p);
    let j=star_hash(cell);
    let d=fract(p)-.2-.6*vec2f(fract(j*49.),fract(j*119.));
    return smoothstep(rate,1.,j)*exp(-dot(d,d)*110.);
}
fn sea_cosmos(d:vec3f,travel:f32,t:f32,hue:f32,charge:f32)->vec3f {
    // A tilted, filamentary nebula and three star layers with independent drift.
    let q=vec2f(d.x+.34*d.y,d.y-.34*d.x)+.13*d.z;
    let p=q*3.+.17*vec2f(sin(travel*.016),cos(travel*.018));
    let cloud=star_noise(p*1.7+.08*t);
    var uv=p+vec2f(.52*cloud,.46*star_noise(p*2.1+.06*t));
    var density=0.;
    for(var j=0;j<5;j++){
        density+=abs(star_noise(uv)-.5)*exp2(-.72*f32(j));
        uv=mat2x2f(1.56,-1.41,1.41,1.56)*uv+3.17;
    }
    let veil=exp(-13.*abs(q.y-.14*sin(4.*q.x+.8*cloud)+.26*cloud-.19));
    let gas=pow(max(0.,.85-density),3.)*veil;
    let tint=sea_electric(hue+.64+.29*cloud+.12*sin(q.x*5.));
    let star=star_dust(q*137.,.87)+star_dust(q*87.+.013*t,.93)*2.+star_dust(q*42.,.965)*4.;
    return vec3f(.0004,.0003,.003)+tint*gas*(.9+.38*charge)
        +vec3f(.55,.73,1.)*(.016*veil+star*(.44+.31*charge));
}
