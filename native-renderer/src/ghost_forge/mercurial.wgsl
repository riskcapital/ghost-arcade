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
        // Analytic cross-section of two joined volumes. At low fusion they
        // round off to a single drop. The poles remain closed at every phase.
        let b=TAU*.5*u;
        // Cassini oval: b > h guarantees an unbroken waist and finite normals.
        let phase=fract(k*2.61);
        let neck=m.reserved.x*smoothstep(.31,.58,phase)*(.96+.04*cos(t+k));
        let h=1.36*neck;
        let width=max(1.+.18*neck,h+.024);
        let y=sqrt(h*h+width*width)*cos(b);
        let r2=sqrt(width*width*width*width+4.*h*h*y*y)-y*y-h*h;
        let r=select(sqrt(max(0.,r2)),0.,u==0. || u==1.)*(1.+.136*y*neck);
        let organic=.009+.146*smoothstep(.47,.85,fract(k*1.53));
        let wobble=1.+organic*(cos(a*3.+t+y)*r+sin(4.*y+k+t)*.6);
        let spine=radial(k)*(.16*neck*y*y)+radial(k+.9)*(.12*sin(2.*y+t)*neck);
        return radial(a)*r*wobble+vec3f(0,y,0)+spine;
    }
    let ribs=6.+floor(m.shape.w)*2.;
    let pulse=sin(t+k-2.*u);
    let lace=cos(ribs*a+k+.8*u);
    let hem=u*u*u*u;
    let b=u*(1.71+.12*m.shape.w+.19*sin(k));
    let r=sin(b)*(1.+.14*pulse+hem*(.11*lace+.045*cos(24.*a)));
    return radial(a)*r+vec3f(0,cos(b)*(.85-.12*pulse)+hem*.14*lace,0);
}
fn strand(root:vec3f,a:f32,u:f32,t:f32,k:f32)->vec3f {
    let delay=u*(1.3+m.shape.z);
    let curl=t-delay+k;
    let len=(2.45+.85*cos(5.*a+k)+.42*sin(9.*a))*m.silk.x;
    return root+u*(radial(a+.43*sin(curl))*(.74+.58*sin(curl+a))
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
    let t=timeAt(.72+.61*rand(key+1u));
    let tide=timeAt(.28);
    let envelope=smoothstep(-3.9,-1.5,depth)*(1.-smoothstep(33.,40.,depth));
    let big=rand(key+5u);
    var size=(.23+.96*big*big)*m.shape.x;
    if kind==4u { size*=.61; }
    if kind==1u || kind==2u {size*=.36;}
    let phi=TAU*rand(key+2u);
    let radius=1.46+size*1.72+pow(rand(key+3u),1.5)*5.8;
    let offset=vec2f(cos(phi),sin(phi)*.69)*radius;
    var center=vec3f(offset.x,2.+offset.y,8.-depth);
    // A pair of framing forms in the opening, then entirely seeded encounters.
    if sector==0u && kind==0u && animal==0u {center=vec3f(-2.38,1.22,center.z);size=1.08*m.shape.x;}
    if sector==0u && kind==0u && animal==18u {center=vec3f(3.9,3.,center.z);size=1.39*m.shape.x;}
    center+=vec3f(.23*sin(tide+k),.18*cos(tide+k)+.09*sin(t+k),.32*cos(tide-k));
    size*=max(.00001,envelope);
    var angle=k+.38*sin(k+tide);
    if kind==0u {angle+=.36*sin(t);}
    let pigment=mix(vec3f(.055,.85,1),vec3f(.66,.4,1.),smoothstep(.52,.82,rand(key+6u)));
    var lanes=49u;
    if kind==2u {lanes=6u;}
    if kind==3u || kind==4u {lanes=9u;}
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
        var uv=0u;
        if kind<2u {
            let metal=kind==0u;
            p=body(a,u,k,t,metal);
            let b=clamp(u,.003,.997);
            let da=body(a+.003,b,k,t,metal)-body(a-.003,b,k,t,metal);
            let du=body(a,b+.002,k,t,metal)-body(a,b-.002,k,t,metal);
            n=safe(cross(da,du));
            let veins=pow(.5+.5*cos((6.+2.*m.shape.w)*a+k+.8*u),8.);
            glow=pigment*(.023+.36*veins+.55*pow(u,16.)+.67*pow(1.-u,5.));
            if metal {
                let glass=rand(key+7u)<m.reserved.y || (sector==0u && animal==18u && m.reserved.y>0.);
                glow=vec3f(select(0.,1.,glass),rand(key+8u),rand(key+9u));
            }
        } else if kind==2u {
            n=side*cos(a)+cross(tangent,side)*sin(a);
            let pearl=pow(.5+.5*cos(21.*u-2.*t+k),14.);
            p=base+n*m.silk.y*(.034-.019*u+.009*pearl+.085*pow(u,32.));
            glow=mix(pigment,vec3f(1.,.87,.72),pearl)*(.17+.58*pearl+.7*pow(u,32.));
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
            let flap=sin(timeAt(4.)+u*3.+k);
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
