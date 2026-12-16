// One workgroup per animal or filament. The skirt and silk sample identical rim vertices.
struct Controls { clock:vec4f, shape:vec4f, silk:vec4f, reserved:vec4f, sound:vec4f, palette:vec4f }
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
// Two independently closed charts of a Cassini surface. When separation
// exceeds width, the central circle pinches off into two distinct poles.
// On contact the two charts share an equator, without a cap or interior faces.
fn drop(a:f32,u:f32,k:f32,t:f32,halfSign:f32)->vec3f {
    let cycle=.5+.5*sin(k+2.*t+.47*sin(t+k));
    let pull=m.reserved.x*(.08+1.38*cycle+.56*m.sound.y);
    let h=max(0.,pull-.62*m.sound.x);
    let width=1.+.065*sin(t+k)+.045*m.sound.x;
    let h2=h*h;
    let w2=width*width;
    let pole=max(0.,h2-w2);
    let b=sin(1.57079633*u);
    let y=halfSign*sqrt(pole+(h2+w2-pole)*b*b);
    let rr=sqrt(w2*w2+4.*h2*y*y)-y*y-h2;
    let r=select(sqrt(max(0.,rr)),0.,u>=1. || (u==0. && h>=width));
    let noise=m.reserved.z*(.065+.043*m.sound.z);
    let f=m.reserved.w;
    let warp=sin(3.*a+t+2.*y*f)*r+.56*sin(4.*y*f+k+t)+.25*sin(5.*a-t)*r;
    let spine=radial(k)*(.14*y*y)+radial(k+.9)*(.14*sin(2.*y+t));
    let stretch=1.+.14*y*sin(k);
    return radial(a)*r*stretch*(1.+noise*warp)*sqrt(1.+.72*h2)+vec3f(0,y,0)+spine;
}
// Gallery of short, ruffled anemones and long, swimming siphonophores.
fn bell(a:f32,u:f32,k:f32,t:f32)->vec3f {
    let ribs=6.+floor(m.shape.w)*2.;
    let beat=sin(t+k-2.4*u);
    let lace=cos(ribs*a+k+1.4*u);
    let flare=smoothstep(.46,.87,fract(k*3.4));
    let hem=u*u*u;
    let b=u*(1.9+.12*m.shape.w+.21*sin(k)-.62*flare);
    let r=sin(b)*(.92+.16*beat+.18*m.sound.x+hem*(.17*lace+.061*cos(24.*a))+.036*cos(16.*a+u*2.));
    let height=cos(b)*(.94-.2*beat-.46*flare)+hem*.16*lace+.065*sin(12.*a+u*3.+k)*u;
    return radial(a)*r+vec3f(0,height,0);
}
fn strand(root:vec3f,a:f32,u:f32,t:f32,k:f32)->vec3f {
    let flare=smoothstep(.46,.87,fract(k*3.4));
    let delay=u*(1.8+m.shape.z);
    let curl=t-delay+k;
    let len=(3.15+1.44*cos(5.*a+k)+.74*sin(9.*a))*m.silk.x;
    let sweep=radial(a+.37*sin(curl))*(.43+1.57*flare+.48*sin(curl+a)+.42*m.sound.y);
    let tide=vec3f(.79*sin(curl),0,.63*cos(curl))*m.shape.y;
    let twist=(.14+.069*m.sound.w)*radial(3.*curl+a);
    return root+u*(sweep+tide+twist+vec3f(0,-len*(1.-.87*flare)+flare*sin(a*5.+u*3.+t),0));
}
// A final non-indexed strip holds one position/velocity record per animal.
// Read the whole school before any lane writes the next state.
const STATE:u32=256u*33u*9u;
var<workgroup> schoolPos:array<vec3f,32>;
var<workgroup> schoolVel:array<vec3f,32>;
fn route(id:u32)->vec3f {
    let herd=f32(id/32u);
    let a=timeAt(.39)+herd*2.4-.036*f32(id%32u);
    return vec3f(-2,2,-4)+radial(a)*(4.+1.45*rand(id*11u))
        +vec3f(0,2.*sin(a*2.+herd)+1.6*rand(id*11u+1u),0);
}
@compute @workgroup_size(32)
fn flock(@builtin(global_invocation_id) gid:vec3u,@builtin(local_invocation_index) i:u32) {
    let id=gid.x;
    let home=route(id);
    let old=vertices[STATE+id];
    let reset=m.reserved.y>0. || id>=u32(m.reserved.z);
    schoolPos[i]=select(old.position,home,reset);
    schoolVel[i]=select(old.normal,vec3f(0.),reset);
    workgroupBarrier();
    if id>=u32(m.reserved.w) {return;}
    let p=schoolPos[i];
    let v=schoolVel[i];
    var force=vec3f(0.);
    let count=min(32u,u32(m.reserved.w)-(id-i));
    for(var j=0u;j<count;j++){
        if i==j {continue;}
        let d=schoolPos[j]-p;
        let r2=dot(d,d);
        let weight=max(0.,1.-r2*.48);
        // Separate at wing span, align velocity, cohere over a larger radius.
        force+=weight*(d*(.16-.13/(.015+r2))+.18*(schoolVel[j]-v));
    }
    let dt=m.reserved.x;
    let next=v+dt*(force+6.*(home-p)-2.8*v);
    let velocity=next/max(1.,length(next)*.22);
    vertices[STATE+id]=Vertex(p+dt*velocity,0u,velocity,0u);
}
@compute @workgroup_size(33)
fn weave(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) row:u32){
    let kind=u32(m.clock.z);
    let id=group.x;
    let u=f32(row)/32.;
    let animal=select(select(id,id/24u,kind==2u),id/2u,kind==0u);
    // Distribute every prefix across depth. Each slot crosses behind the
    // camera independently and reappears 44m away with a new identity.
    let family=select(select(32768u,8192u,kind==0u),49152u,kind==4u);
    let slot=animal*11u+family;
    let start=44.*fract(.618033989*f32(animal)+.214+.012*rand(slot)+select(0.,.083,kind==4u));
    let back=m.silk.z>start;
    let sector=u32(m.silk.w)+select(0u,1u,back);
    let depth=start-m.silk.z+select(0.,44.,back)-4.;
    let key=slot+sector*2654435761u;
    var k=TAU*rand(key);
    if kind==0u && animal==0u && sector==0u {k=2.59;}
    if kind==0u && animal==18u && sector==0u {k=3.18;}
    let t=timeAt(.65+.59*rand(key+1u));
    let tide=timeAt(.28);
    let envelope=smoothstep(-3.9,-1.5,depth)*(1.-smoothstep(33.,40.,depth));
    let big=rand(key+5u);
    var size=(.23+.96*big*big)*m.shape.x;
    if kind==4u { size*=.61; }
    if kind==1u || kind==2u {size*=.53;}
    let phi=TAU*rand(key+2u);
    let radius=1.46+size*1.72+pow(rand(key+3u),1.5)*5.8;
    let offset=vec2f(cos(phi),sin(phi)*.69)*radius;
    var center=vec3f(offset.x,2.+offset.y,8.-depth);
    // A pair of framing forms in the opening, then entirely seeded encounters.
    if sector==0u && kind==0u && animal==0u {center=vec3f(-2.38,1.22,center.z);size=1.08*m.shape.x;}
    if sector==0u && kind==0u && animal==18u {center=vec3f(3.9,3.,center.z);size=1.39*m.shape.x;}
    center+=vec3f(.23*sin(tide+k),.18*cos(tide+k)+.09*sin(t+k),.32*cos(tide-k));
    // Divergence-free cross currents sampled in the same space as the swarm.
    let flow=center*m.reserved.w;
    let current=vec3f(sin(flow.y+.76*flow.z+tide),cos(flow.z+.71*flow.x+tide),sin(flow.x+flow.y-tide));
    center+=current*m.reserved.z*(.36+.25*m.sound.x+.23*m.sound.z);
    size*=max(.00001,envelope);
    var angle=k+.38*sin(k+tide);
    if kind==0u {angle+=.36*sin(t);}
    let hue=.52+m.palette.x+m.palette.y*(rand(key+6u)-.42)+.085*m.sound.z;
    let pigment=pigment_at(hue);
    var lanes=49u;
    if kind==2u {lanes=6u;}
    if kind==3u || kind==4u {lanes=9u;}
    var base=vec3f(0.);
    var tangent=vec3f(0.);
    var side=vec3f(0.);
    if kind==2u {
        let a=TAU*f32(id%24u)/24.;
        let root=bell(a,1.,k,t);
        base=strand(root,a,u,t,k);
        tangent=safe(strand(root,a,u+.002,t,k)-base);
        side=safe(cross(tangent,select(vec3f(0,0,1),vec3f(1,0,0),abs(tangent.z)>.95)));
    }
    for(var j=0u;j<lanes;j++){
        let a=TAU*f32(j%(lanes-1u))/f32(lanes-1u);
        var p:vec3f;
        var n:vec3f;
        var glow:vec3f;
        var uv=0u;
        if kind==0u {
            let signY=select(1.,-1.,id%2u==1u);
            let lat=select(1.-u,u,signY<0.);
            p=drop(a,lat,k,t,signY);
            let b=clamp(lat,.004,.996);
            let da=drop(a+.004,b,k,t,signY)-drop(a-.004,b,k,t,signY);
            let du=drop(a,b+.003,k,t,signY)-drop(a,b-.003,k,t,signY);
            n=safe(cross(da,du)*(-signY));
            let glass=rand(key+7u)<m.reserved.y || (sector==0u && animal==18u && m.reserved.y>0.);
            glow=vec3f(select(0.,1.,glass),rand(key+8u),rand(key+9u));
        } else if kind==1u {
            p=bell(a,u,k,t);
            let b=clamp(u,.004,.996);
            let da=bell(a+.004,b,k,t)-bell(a-.004,b,k,t);
            let du=bell(a,b+.003,k,t)-bell(a,b-.003,k,t);
            n=safe(cross(da,du));
            uv=pack2x16float(vec2f(f32(j)/48.,u));
            let veins=pow(.5+.5*cos((6.+2.*m.shape.w)*a+k+1.4*u),14.);
            let ring=pow(.5+.5*cos(22.*u-2.*t+1.1*cos(8.*a)),10.);
            glow=mix(pigment,pigment_at(hue+.23),ring)*(.024+.48*veins+.92*pow(u,18.)+.28*ring+.71*pow(1.-u,8.));
        } else if kind==2u {
            n=side*cos(a)+cross(tangent,side)*sin(a);
            let pearl=pow(.5+.5*cos(21.*u-2.*t+k),14.);
            // A small closed spindle at the end of a tapered fibre.
            let bead=sin(3.14159265*smoothstep(.875,1.,u));
            let width=(.032-.022*u+.01*pearl)*(1.-smoothstep(.94,1.,u))+.042*bead;
            p=base+n*m.silk.y*max(0.,width);
            let fiber=pigment_at(hue+.045*sin(a)+.17*u);
            glow=mix(fiber,vec3f(.56,.9,1.),pearl*.24)*(.15+.56*pearl+.86*bead);
        } else if kind==4u {
            // Table, crown, narrow girdle and pavilion. Faces get geometric
            // normals in the fragment pass, including the triangular facets.
            let level=f32(row);
            let crown=clamp(level/8.,0.,1.);
            let cut=clamp((level-8.)/8.,0.,1.);
            let pavilion=clamp((level-16.)/16.,0.,1.);
            let shape=rand(key+4u);
            let ring=mix(0.,.48,crown)*(1.-cut)+cut*(1.-pavilion);
            let y=.71-.62*cut-1.33*pavilion;
            let twist=k+timeAt(.37);
            let corners=select(8u,4u,shape>.53);
            let turn=TAU*floor(f32(j%8u)*f32(corners)/8.)/f32(corners);
            p=radial(turn+twist)*ring+vec3f(0,y*(.72+shape),0);
            p=vec3f(p.x,p.y*cos(k)-p.z*sin(k),p.z*cos(k)+p.y*sin(k));
            n=safe(p);
            uv=pack2x16float(vec2f(f32(j),u));
            glow=vec3f(rand(key+8u),rand(key+9u),shape);
        } else if kind==5u {
            let b=u*TAU*.5;
            n=radial(a)*sin(b)+vec3f(0.,cos(b),0.);
            p=n*67.;
            center=vec3f(0,2,0);size=1.;angle=0.;glow=vec3f(0.);
        } else {
            // School leaders follow closed orbits. Members bank and beat their wings in delayed waves.
            let herd=f32(id/32u);
            let orbit=timeAt(.39)+herd*2.4-.036*f32(id%32u);
            let fish=vertices[STATE+id];
            center=fish.position;
            let wing=f32(j)/4.-1.;
            let span=sin(u*TAU*.5);
            let flap=sin(timeAt(4.)+u*3.+k)*(1.+.36*m.sound.y);
            let forward=safe(radial(orbit+TAU*.25)*1.4+fish.normal);
            let across=safe(cross(vec3f(0,1,0),forward));
            let up=cross(forward,across);
            p=forward*(.5-u)+span*(across*wing+up*wing*wing*flap*.6);
            n=safe(up-across*1.2*wing*flap);
            size=.19*m.shape.x;
            glow=pigment*(.04+.85*pow(abs(wing),6.));
        }
        if kind==0u {
            let spin=.84*sin(k+tide)+.34*cos(t);
            p=vec3f(p.x,p.y*cos(spin)-p.z*sin(spin),p.z*cos(spin)+p.y*sin(spin));
            n=vec3f(n.x,n.y*cos(spin)-n.z*sin(spin),n.z*cos(spin)+n.y*sin(spin));
        }
        let roll=select(angle,0.,kind==3u);
        vertices[(id*33u+row)*lanes+j]=Vertex(center+size*tilt(p,roll),uv,tilt(n,roll),pack4x8unorm(vec4f(glow,1)));
    }
}
