// Two independently closed charts of a Cassini surface. When separation
// exceeds width, the central circle pinches off into two distinct poles.
// On contact the two charts share an equator, without a cap or interior faces.
// The +y half leads into the flow; the -y half is the tail. Shape (mercury
// dispatch only): garden.xyz = width, length, depth; variety.y = trail, the
// tail stretching back into space; variety.z = breakup, how readily the tail
// pinches off as a smaller body before it rejoins.
fn drop(a:f32,u:f32,k:f32,t:f32,halfSign:f32)->vec3f {
    let trail=m.variety.y;
    let breakup=m.variety.z;
    let cycle=.5+.5*sin(k+2.*t+.47*sin(t+k));
    let pull=m.reserved.x*(.08+1.38*cycle+.56*m.sound.y)*(1.+1.4*breakup);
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
    let fins=pow(.5+.5*cos(7.*a+2.*y+k+t),4.)*r;
    let stretch=1.+.14*y*sin(k)+m.palette.w*(.12+.11*m.sound.y)*fins;
    // A slow swell travels from the head down the body, so it breathes as it flows.
    let swell=1.+.09*sin(1.3*t-1.7*y+k)+.04*sin(2.1*t+2.3*y-k+a);
    var q=radial(a)*r*stretch*swell*(1.+noise*warp)*sqrt(1.+.72*h2)+vec3f(0,y,0)+spine;
    if halfSign<0. {
        // The tail: smaller as it pinches away, drawn back along the flow and
        // swaying a beat behind the head. Every term is zero at the waist.
        let back=max(0.,-y);
        let far=smoothstep(0.,1.,back/max(.5,h+width));
        q=vec3f(q.x,q.y,q.z)*vec3f(1.-.45*breakup*far,1.-.25*breakup*far,1.-.45*breakup*far);
        q.y-=trail*1.35*pow(back,1.6);
        let sway=trail*back*back;
        q.x+=.26*sway*sin(1.1*t-1.8*y+k);
        q.z+=.2*sway*cos(.9*t-1.5*y-k);
    }
    return q*vec3f(m.garden.x,m.garden.y,m.garden.z);
}
fn orbitPath(x:f32,style:u32,k:f32,t:f32)->vec3f {
    if style==0u {return radial(x*2.+t)*(.76+.32*cos(3.*x)) +vec3f(0,.37*sin(3.*x),0);}
    if style==1u {return radial(x+t)*(.82+.19*cos(5.*x))+vec3f(0,.38*sin(5.*x+k),0);}
    return radial(x+t)*(.91+.05*cos(3.*x+k))+vec3f(0,.65*sin(x*2.),0);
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
    let animal=select(id,id/2u,kind==0u);
    let family=select(select(32768u,8192u,kind==0u),49152u,kind==4u);
    let tag=mark(animal,family);
    let key=tag.key;
    let bdy=actor(animal,kind,tag);
    let k=bdy.phase;
    let t=bdy.age;
    let tide=timeAt(.28);
    var size=bdy.size;
    var center=bdy.center;
    var angle=bdy.angle;
    let hue=bdy.hue;
    let pigment=pigment_at(hue);
    let lanes=select(49u,9u,kind==3u || kind==4u);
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
            let glass=rand(key+7u)<m.reserved.y || (tag.opening && animal==18u && m.reserved.y>0.);
            glow=vec3f(select(0.,1.,glass),rand(key+8u),rand(key+9u));
        } else if kind==1u {
            p=head(a,u,bdy);
            let lat=clamp(u,.004,.996);
            let da=head(a+.006,lat,bdy)-head(a-.006,lat,bdy);
            let du=head(a,lat+.003,bdy)-head(a,lat-.003,bdy);
            n=safe(cross(da,du));
            uv=pack2x16float(vec2f(f32(j)/48.,u));
            let vein=pow(.5+.5*cos(17.*p.y+3.*sin(4.*p.x+t)+k),6.);
            let edge=pow(.5+.5*sin(11.*p.z-2.*t+4.*p.x),5.);
            glow=mix(pigment,pigment_at(hue+.24),edge)*(.17+.73*vein+.44*edge);
            p=bodyTurn(p,bdy); n=bodyTurn(n,bdy); angle=0.;
        } else if kind==4u && m.palette.w>.5 {
            // Knotted relics. The latitude rings follow the orbit's tangent.
            let style=animal%3u;
            let x=TAU*u;
            let spine=orbitPath(x,style,k,t);
            let dir=safe(orbitPath(x+.006,style,k,t)-orbitPath(x-.006,style,k,t));
            let axis=safe(cross(dir,vec3f(0,1,0)));
            let twist=a+3.*x+t;
            n=axis*cos(twist)+cross(dir,axis)*sin(twist);
            let tooth=smoothstep(.12,.86,cos(8.*x+k));
            p=spine+n*(.068+.066*tooth+.018*m.sound.x);
            p=pitch(p,k+timeAt(.51));
            n=pitch(n,k+timeAt(.51));
            glow=pigment;
            uv=pack2x16float(vec2f(u,f32(j)/8.));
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
            if id==1u {
                p=vec3f((f32(j)/48.-.5)*80.,BED-2.,18.-u*62.);
                n=vec3f(0,1,0);
                uv=pack2x16float(vec2f(1.,0.));
            }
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
            size=.19*m.shape.x*growth(rand(83117u+id));
            glow=pigment*(.04+.85*pow(abs(wing),6.));
            if m.palette.w>.5 {
                // Hinged chevrons fold over a narrow, lit keel.
                let fold=abs(wing);
                p=forward*(1.2-1.5*u-.97*fold)+across*wing*span+
                    up*span*(.46*fold*flap+.31*(1.-smoothstep(.0,.3,fold)));
                n=safe(up-across*sign(wing)*flap*.46);
                glow=pigment*(.015+.92*pow(1.-fold,6.)+.74*pow(fold,9.));
            }
        }
        if kind==0u {
            // Head into the flow, tail behind, slowly rolling about the long axis.
            let spin=angle+.34*cos(t);
            p=alignY(spinY(p,spin),bdy.up);
            n=alignY(spinY(n,spin),bdy.up);
        }
        let roll=select(angle,0.,kind==3u || kind==0u);
        vertices[(id*33u+row)*lanes+j]=Vertex(center+size*tilt(p,roll),uv,tilt(n,roll),pack4x8unorm(vec4f(glow,1)));
    }
}
