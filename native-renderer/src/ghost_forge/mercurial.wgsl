// One workgroup per animal or filament. The skirt and silk sample identical rim vertices.
struct Controls { clock:vec4f, shape:vec4f, silk:vec4f, reserved:vec4f }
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
fn body(a:f32,u:f32,k:f32,t:f32,metal:bool)->vec3f {
    if metal {
        let b=TAU*.5*u;
        let n=radial(a)*sin(b)+vec3f(0,cos(b),0);
        // Rotating low-frequency lobes with a moving waist and off-axis neck.
        let axis=radial(k+t);
        let q=dot(n,axis);
        let r=1.+.26*sin(4.*q+t)*cos(3.*n.y-t)+.19*cos(5.*n.y+2.*t+k)
            +.11*sin(6.*n.z+3.*n.x-t);
        return n*vec3f(.91,1.21,.93)*r+axis*(.33*n.y*n.y);
    }
    let ribs=6.+floor(m.shape.w)*2.;
    let pulse=sin(t+k-2.*u);
    let lace=cos(ribs*a+k+.8*u);
    let hem=u*u*u*u;
    let b=u*(1.71+.12*m.shape.w);
    let r=sin(b)*(1.+.14*pulse+hem*(.11*lace+.045*cos(24.*a)));
    return radial(a)*r+vec3f(0,cos(b)*(.85-.12*pulse)+hem*.14*lace,0);
}
fn strand(root:vec3f,a:f32,u:f32,t:f32,k:f32)->vec3f {
    let delay=u*(1.3+m.shape.z);
    let curl=t-delay+k;
    let len=(2.35+.85*cos(5.*a+k)+.42*sin(9.*a))*m.silk.x;
    return root+u*(radial(a+.43*sin(curl))*(.25+.38*sin(curl+a))
        +vec3f(.73*sin(curl),-len,.53*cos(curl))*vec3f(m.shape.y,1,m.shape.y)
        +.13*radial(3.*curl+a));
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
    let animal=select(id,id/24u,kind==2u);
    let key=animal*11u+select(0u,8192u,kind==0u);
    let k=TAU*rand(key);
    let t=timeAt(.72+.61*rand(key+1u));
    let tide=timeAt(.28);
    var center=vec3f(21.*rand(key+2u)-10.,13.*rand(key+3u)-4.,24.*rand(key+4u)-16.);
    var size=(.28+1.03*pow(rand(key+5u),2.))*m.shape.x;
    // Leave a clear swimming channel around the camera path.
    let delta=center.xz-vec2f(-2.,-4.);
    let radius=length(delta/vec2f(7.,11.));
    if abs(radius-1.)<.26 && abs(center.y-2.4)<2.3 {
        center.y=select(-1.1,6.6,center.y>2.4);
    }
    if animal==0u {
        center=select(vec3f(1.45,3.1,.15),vec3f(5.65,1.75,-1.2),kind==0u);
        size=m.shape.x*select(1.02,1.46,kind==0u);
    }
    center+=vec3f(.48*sin(tide+k),.55*cos(tide+k)+.12*sin(t+k),.51*cos(tide-k));
    let angle=.48*sin(k+tide)+.25*cos(k);
    let pigment=mix(vec3f(.055,.85,1),vec3f(1,.19,.086),smoothstep(.52,.82,rand(key+6u)));
    var lanes=49u;
    if kind==2u {lanes=6u;}
    if kind==3u {lanes=9u;}
    var base=vec3f(0.);
    var tangent=vec3f(0.);
    var side=vec3f(0.);
    if kind==2u {
        let a=TAU*f32(id%24u)/24.;
        let root=body(a,1.,k,t,false);
        base=strand(root,a,u,t,k);
        tangent=safe(strand(root,a,u+.002,t,k)-base);
        side=safe(cross(tangent,select(vec3f(0,0,1),vec3f(1,0,0),abs(tangent.z)>.95)));
    }
    for(var j=0u;j<lanes;j++){
        let a=TAU*f32(j%(lanes-1u))/f32(lanes-1u);
        var p:vec3f;
        var n:vec3f;
        var glow:vec3f;
        if kind<2u {
            let metal=kind==0u;
            p=body(a,u,k,t,metal);
            let b=clamp(u,.003,.997);
            let da=body(a+.003,b,k,t,metal)-body(a-.003,b,k,t,metal);
            let du=body(a,b+.002,k,t,metal)-body(a,b-.002,k,t,metal);
            n=safe(cross(da,du));
            let veins=pow(.5+.5*cos((6.+2.*m.shape.w)*a+k+.8*u),8.);
            glow=pigment*(.023+.36*veins+.55*pow(u,16.)+.67*pow(1.-u,5.));
            if metal {glow=vec3f(1.);}
        } else if kind==2u {
            n=side*cos(a)+cross(tangent,side)*sin(a);
            let pearl=pow(.5+.5*cos(21.*u-2.*t+k),14.);
            p=base+n*m.silk.y*(.014-.011*u+.006*pearl+.019*pow(u,32.));
            glow=mix(pigment,vec3f(1.,.87,.72),pearl)*(.05+.62*pearl+.45*pow(u,32.));
        } else {
            // School leaders follow closed orbits. Members bank and beat their wings in delayed waves.
            let herd=f32(id/32u);
            let orbit=timeAt(.39)+herd*2.4-.036*f32(id%32u);
            let fish=vertices[STATE+id];
            center=fish.position;
            let wing=f32(j)/4.-1.;
            let span=sin(u*TAU*.5);
            let flap=sin(timeAt(4.)+u*3.+k);
            let forward=safe(radial(orbit+TAU*.25)*1.4+fish.normal);
            let across=safe(cross(vec3f(0,1,0),forward));
            let up=cross(forward,across);
            p=forward*(.5-u)+span*(across*wing+up*wing*wing*flap*.6);
            n=safe(up-across*1.2*wing*flap);
            size=.19*m.shape.x;
            glow=pigment*(.04+.85*pow(abs(wing),6.));
        }
        let roll=select(angle,0.,kind==3u);
        vertices[(id*33u+row)*lanes+j]=Vertex(center+size*tilt(p,roll),0u,tilt(n,roll),pack4x8unorm(vec4f(glow,1)));
    }
}
