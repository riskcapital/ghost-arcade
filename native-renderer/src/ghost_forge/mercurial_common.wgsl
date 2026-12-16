struct Controls { clock:vec4f, shape:vec4f, silk:vec4f, reserved:vec4f, sound:vec4f, palette:vec4f, variety:vec4f, garden:vec4f }
struct Vertex { position:vec3f, uv:u32, normal:vec3f, color:u32 }
@group(0) @binding(0) var<uniform> m:Controls;
@group(0) @binding(1) var<storage,read_write> vertices:array<Vertex>;
const TAU=6.28318530718;
fn timeAt(w:f32)->f32 { return m.clock.x*lf(w,m.clock.y); }
fn rand(id:u32)->f32 {
    var x=(id+u32(m.clock.w)*521u)*747796405u+2891336453u;
    x=((x>>((x>>28u)+4u))^x)*277803737u;
    return f32((x>>22u)^x)/4294967296.;
}
fn safe(v:vec3f)->vec3f {return v*inverseSqrt(max(1e-12,dot(v,v)));}
fn radial(a:f32)->vec3f {return vec3f(cos(a),0,sin(a));}
fn tilt(p:vec3f,a:f32)->vec3f {
    return vec3f(p.x*cos(a)-p.y*sin(a),p.x*sin(a)+p.y*cos(a),p.z);
}
fn pigment_at(h:f32)->vec3f {
    let color=.5+.5*cos(TAU*(h+vec3f(0.,.667,.333)));
    return .006+color*color*color;
}
const PI_M=3.14159265;
const BED=-2.35;

fn pitch(p:vec3f,a:f32)->vec3f {
    return vec3f(p.x,p.y*cos(a)-p.z*sin(a),p.z*cos(a)+p.y*sin(a));
}
// Fixed marks keep the identity, position and size of each actor across a
// sector transition. A pair and all of an organism's roots share its mark.
struct Mark { key:u32, depth:f32, fade:f32, opening:bool }
fn mark(i:u32,family:u32)->Mark {
    let slot=i*11u+family;
    let start=44.*fract(.618033989*f32(i)+.214+.012*rand(slot)+select(0.,.083,family==49152u));
    let back=m.silk.z>start;
    let sector=u32(m.silk.w)+select(0u,1u,back);
    let depth=start-m.silk.z+select(0.,44.,back)-4.;
    let fade=smoothstep(-3.9,-1.5,depth)*(1.-smoothstep(33.,40.,depth));
    return Mark(slot+sector*2654435761u,depth,max(.00001,fade),sector==0u);
}
fn growth(sample:f32)->f32 {
    // Same size within each family at zero. At full spread most are small
    // with occasional large, slow-reading silhouettes.
    return mix(1.,.19+2.68*sample*sample,m.variety.x);
}
// up: the body's axis in the world. A creature swims bell-first along it; a
// mercury body stretches along it, head toward the flow and tail behind.
struct Actor { center:vec3f, size:f32, phase:f32, age:f32, angle:f32, hue:f32, up:vec3f }
// A jellyfish beat: a quick contraction, then a long, slow relaxation.
// x is the phase of the beat in radians; the result is 0 at rest and 1 at full squeeze.
fn beat(x:f32)->f32 {
    let f=fract(x/TAU);
    return smoothstep(0.,.2,f)*(1.-smoothstep(.2,.92,f));
}
// The wandering path a creature swims along. P advances with the tide and
// surges once per beat (see actor), so it pushes, then glides.
fn wander(P:f32,k:f32)->vec3f {
    return vec3f(.62*sin(P)+.22*sin(2.*P+k), .3*sin(P+1.3*k)+.14*cos(3.*P), .5*cos(P)+.2*sin(2.*P-k));
}
// Rotate v so that +y points along the unit vector u (shortest arc; u.y > -1).
fn alignY(v:vec3f,u:vec3f)->vec3f {
    let c=u.y;
    let k=vec3f(u.z,0.,-u.x);
    return v*c+cross(k,v)+k*dot(k,v)/(1.+c);
}
fn spinY(v:vec3f,a:f32)->vec3f {
    return vec3f(v.x*cos(a)-v.z*sin(a),v.y,v.x*sin(a)+v.z*cos(a));
}
fn actor(i:u32,kind:u32,tag:Mark)->Actor {
    let key=tag.key;
    var k=TAU*rand(key);
    var big=rand(key+5u);
    let first=tag.opening && kind==0u;
    if first && i==0u { k=2.59; big=.92; }
    if first && i==18u { k=3.18; big=1.; }
    let t=timeAt(.65+.59*rand(key+1u));
    let tide=timeAt(.28);
    var size=.56*m.shape.x*growth(big);
    if kind==4u { size*=select(.61,.92,m.palette.w>.5); }
    if kind==1u { size*=.59; }
    let phi=TAU*rand(key+2u);
    // Leave room for the moving fringe along the passage.
    let clearance=select(0.,size*(1.05+.76*m.silk.x),kind==1u);
    let radius=1.46+size*1.72+clearance+pow(rand(key+3u),1.5)*5.8;
    let offset=vec2f(cos(phi),sin(phi)*.69)*radius;
    var center=vec3f(offset.x,2.+offset.y,8.-tag.depth);
    if first && i==0u {center=vec3f(-2.38,1.22,center.z);}
    if first && i==18u {center=vec3f(3.9,3.,center.z);}
    var up=vec3f(0,1,0);
    if kind==1u {
        // Swim: each beat pushes the bell along a slow, wandering path, then it glides.
        // Every term is periodic in the tide or the beat, so loops still close.
        let P=tide+.34*sin(t-.75)+k;
        center+=wander(P,k)*(.8+.4*rand(key+11u));
        let ahead=wander(P+.01,k)-wander(P-.01,k);
        up=normalize(vec3f(0,1.25,0)+normalize(ahead)*.85);
    } else if kind==0u {
        // Mercury drifts on long, slow curves rather than circling in place.
        center+=wander(tide+k,k)*(.55+.35*rand(key+11u));
    } else {
        center+=vec3f(.23*sin(tide+k),.18*cos(tide+k),.32*cos(tide-k));
    }
    let flow=center*m.reserved.w;
    let current=vec3f(sin(flow.y+.76*flow.z+tide),cos(flow.z+.71*flow.x+tide),sin(flow.x+flow.y-tide));
    center+=current*m.reserved.z*(.36+.25*m.sound.x+.23*m.sound.z);
    if kind==0u {
        // Mercury streams across and toward the viewer on one shared current
        // (which bends it), so its tail is seen trailing back into space.
        up=normalize(vec3f(-.72,.1,.69)+.45*current+vec3f(.22*sin(tide+k),.16*cos(tide-k),.1*sin(tide-k)));
    }
    if m.garden.w>0. { center.y=max(center.y,BED+1.45*size); }
    var angle=k+.38*sin(k+tide);
    if kind==0u {angle+=.36*sin(t);}
    if kind==1u {angle=k+.22*sin(tide+k);}
    let hue=.52+m.palette.x+m.palette.y*(rand(key+6u)-.42)+.085*m.sound.z;
    return Actor(center,size*tag.fade,k,t,angle,hue,up);
}
fn direction(a:f32,u:f32)->vec3f {
    let polar=PI_M*u;
    return radial(a)*max(0.,sin(polar))+vec3f(0,cos(polar),0);
}
// Six closed, non-axisymmetric silhouettes. The sphere is sampled at
// identical coordinates by the shell and strip shaders.
fn contour(a:f32,u:f32,b:Actor,style:u32)->vec3f {
    let d=direction(a,u);
    let k=b.phase;
    let t=b.age;
    let v=sin(d.yzx*3.6+vec3f(k,t,-t)+d.zxy*1.7);
    let w=sin(d.zxy*2.9-vec3f(t,k,t)*2.);
    let foam=dot(v,w)*.099;
    let lobes=cos(a*5.+d.y*3.+k+t)*max(0.,1.-d.y*d.y);

    var p=d;
    switch style {
        case 0u: {p=d*(1.+foam+.19*dot(d,v));}
        case 1u: {p=d*vec3f(.66,1.46,.78)*(1.+.15*sin(14.*d.y+t)+foam*.43);p.x+=.29*sin(3.*d.y+k+t);}
        case 2u: {p=d*vec3f(1.1,.84,1.1)*(.93+.41*lobes+foam*.5);p.y+=.24*lobes;}
        case 3u: {p=d*(.75+.48*abs(sin(5.*d.y+v.x+t))+.11*lobes);p.z+=.31*d.y*d.y;}
        case 4u: {p=d*vec3f(.94,1.4,.89)*(.52+.78*smoothstep(.05,.68,abs(d.y))+.39*foam);p.x+=.27*d.y;}
        default: {p=d*(.78+.67*pow(.5+.5*dot(v,w)/3.,2.)+.12*lobes)+.14*v;}
    }
    return p;
}
fn head(a:f32,u:f32,b:Actor)->vec3f {
    let d=direction(a,u);
    let k=b.phase;
    let t=b.age;
    let primary=u32(m.shape.w);
    let other=(primary+u32(fract(k*5.13)*6.))%6u;
    var p=contour(a,u,b,other);
    if m.variety.y<1. { p=mix(contour(a,u,b,primary),p,m.variety.y); }
    if m.palette.w>.5 {
        // Armoured, bevelled hulls with telescoping bands.
        let q=abs(d);
        let shell=1./max(.45,max(q.x,max(q.y,q.z)));
        let band=smoothstep(.48,.82,cos(18.*d.y+k+t));
        p=mix(p,d*shell*vec3f(1.,.88,1.12),.49)*(.93+.13*band);
    }
    // The bell beats: the squeeze starts at the crown and runs down to the rim,
    // which closes most. The crown rises as the bell narrows; the margin flares
    // as it relaxes. Slow waves keep the surface soft between beats.
    let rim=smoothstep(.85,-.55,d.y);
    let squeeze=beat(t-.95*(1.-d.y)*.5);
    let crown=beat(t);
    let soft=.034*sin(2.*a+3.*d.y-1.1*t+k)+.026*sin(3.*a-2.*d.y+.7*t-k)+.018*sin(5.*a+t);
    let open=1.-(.07+.27*rim)*squeeze+.045*rim*(1.-squeeze)*(1.-crown);
    p=vec3f(p.x*open,p.y*(1.+.15*crown-.05*rim*squeeze),p.z*open)+d*soft;
    return p*(.97+.1*m.sound.x);
}
// The bell turns slowly about its own axis, and leans toward where it swims.
fn bodyTurn(p:vec3f,b:Actor)->vec3f {
    return alignY(spinY(p,b.angle),b.up);
}
