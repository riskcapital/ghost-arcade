// Each invocation writes a cross-section of a continuously unspooling ribbon.
// Nine lanes across the steel give a raised spine and two turned edges.
struct Mill { motion: vec4f, skin: vec4f, dye: vec4f, core: vec4f, emitter: vec4f, loopInfo: vec4f }
struct Vertex { position: vec3f, uv: u32, normal: vec3f, color: u32 }
@group(0) @binding(0) var<uniform> m: Mill;
@group(0) @binding(1) var<storage,read_write> vertices: array<Vertex>;

fn hash(k: f32) -> f32 {
    let v = fract(k*0.1031);
    return fract(v*(v+33.33)*(v+v+33.33));
}

// Match the 0.46 m sheet in gyroid_glass. Slide the root to the nearest
// zero of sin(q) . cos(q.zxy) inside the glass shell.
fn root(direction: vec3f) -> vec3f {
    let hub=vec3f(0,0.8,0);
    if(m.core.x>0.0){
        // Core size: march the field scaled about the hub (0 from an older core reads as 1).
        let k=select(1.0,m.emitter.z,m.emitter.z>0.0);
        var r=0.74*k;
        for(var j=0;j<20;j++){
            let d=k*millFieldLoop(direction*r/k,m.core,m.loopInfo.y);
            if(d<0.003 || r<0.04*k){break;}
            r-=max(0.008*k,d*0.78);
        }
        return hub+direction*max(0.0,r-0.01);
    }
    var p = hub+0.535*direction;
    for (var n=0; n<3; n++){
        let q=p*13.659098;
        let s=sin(q);
        let c=cos(q);
        let grad=c*c.zxy-s*s.yzx;
        p-=grad*(dot(s,c.zxy)/(13.659098*max(dot(grad,grad),0.35)));
    }
    return p;
}

struct Strip { start: vec3f, dir: vec3f, seed: f32, phase: f32, peel: f32, family: f32, fly: f32 }

fn familyWave(g:f32,t:f32,u:f32,lp:f32)->vec3f {
    let phase=5.7*g+u*4.9-lf(1.74,lp)*t;
    let phase07=5.7*g*0.7+u*4.9*0.7-lf(1.74*0.7,lp)*t;
    return vec3f(0.26*cos(phase07),0.49*sin(phase),0.46*cos(phase));
}

fn spine(b: Strip, u: f32) -> vec3f {
    let lp=m.loopInfo.x;
    let t=lt(m.motion.x,lp);
    let strain=m.motion.y;
    let h=b.phase;
    let g=b.family;
    // Strand length stretches the free run (0 from an older core reads as 1).
    let free=u*b.peel*select(1.0,m.emitter.w,m.emitter.w>0.0);
    let arch=sin(u*3.14159265);
    let theta=1.15*u+u*u*2.8*(1.0-b.peel);
    let axis=normalize(vec3f(0.14,0.83,0.54));
    let d=b.dir*cos(theta)+cross(axis,b.dir)*sin(theta)+axis*dot(b.dir,axis)*(1.0-cos(theta));
    let center=vec3f(0.0,0.8,0.0);
    let wound=center+d*(0.62+0.033*g+0.019*sin(9.0*u+h));
    let arc=free*(1.09+0.59*g+0.36*strain);
    let curl=6.1*u+g*8.0-lf(1.35,lp)*t+b.fly;
    let curl2=(6.1*u+g*8.0+b.fly)*2.1-lf(1.35*2.1,lp)*t+h;
    let roll=vec3f(0.14*sin(curl),0.29*cos(curl)+0.12*sin(curl2),0.41*sin(curl));
    let stream=vec3f(arc,arc*(0.38-g*0.43+0.23*sin(lf(0.53,lp)*t+g*5.0)),0.0);
    let fringe=(1.0-m.skin.x)*sin(15.0*u+lf(2.0,lp)*t+h)*0.14;
    let wave=familyWave(g,t,u,lp);
    let outflow=stream+m.skin.w*free*wave+free*(roll+vec3f(0.0,fringe,fringe*0.68));
    return mix(b.start,wound,smoothstep(0.0,0.17,u))+outflow+
        b.dir*arch*(0.027+strain*0.16)+vec3f(0.0,0.042*sin(h+u*12.0-lf(1.0,lp)*t),0.0)*arch;
}

// One group per strip. Project once, then share the anchor across the spine.
var<workgroup> anchor: vec3f;
@compute @workgroup_size(97)
fn weave(@builtin(global_invocation_id) gid: vec3u) {
    let i=gid.x;

    let k=f32(i/97u);
    let u=f32(i%97u)/96.0;
    let fine=k>=36.0;
    let strand=hash(k+1.7);
    let family=floor(fract(k*0.618033989)*7.0)/6.0;
    let lp=m.loopInfo.x;
    let t=lt(m.motion.x,lp);
    let h=6.2831853*hash(k+16.0);
    let fly=(strand-0.5)*(1.6-m.skin.x);
    let yaw=family*3.7-1.65+fly+0.31*sin(lf(0.38,lp)*t)+m.skin.w*0.48*sin(lf(0.85,lp)*t+family*2.4);
    let lat=(hash(k+7.3)-0.5)*1.97;
    let dir=vec3f(cos(lat)*cos(yaw),sin(lat),cos(lat)*sin(yaw));
    let front=0.5+0.5*sin(lf(0.71,lp)*t-family*4.6+fly+lat*0.72);
    let lift=smoothstep(0.1,1.08,front*0.58+m.motion.z*0.76+m.motion.y*0.29-m.motion.w*0.28);
    if(i%97u==0u && k<m.emitter.x){anchor=root(dir);}
    workgroupBarrier();
    if(k>=m.emitter.x){
        let id=k-m.emitter.x;
        let seed=hash(id+29.5);
        let life=fract(lt(m.motion.x,lp)*lrate(0.13+0.13*seed,lp)+hash(id+10.1));
        let az=6.283185*hash(id+2.3)+life*3.4;
        let radial=0.16+life*0.85;
        let center=vec3f(0.16+life*(1.3+seed),0.8+radial*sin(az),0.41+radial*cos(az));
        let radius=m.emitter.y*(0.26+seed)*smoothstep(0.0,0.12,life)*(1.0-smoothstep(0.76,1.0,life));
        let a=6.283185*u;
        for(var j=0u;j<9u;j++){
            let b=(f32(j)*0.125-0.5)*3.14159265;
            let normal=vec3f(cos(b)*cos(a),sin(b),cos(b)*sin(a));
            vertices[i*9u+j]=Vertex(center+normal*radius,0u,normal,0xff000000u);
        }
        return;
    }
    let b=Strip(anchor,dir,strand,h,lift,family,fly);
    let p=spine(b,u);
    let tangent=normalize(spine(b,u+0.002)-spine(b,u-0.002)+vec3f(0.000001));
    let side=normalize(cross(tangent,vec3f(0.09,0.97,0.22))+vec3f(0.00001));
    let twist=h+u*(3.4+4.0*strand)+1.54*sin(u*6.0-lf(1.0,lp)*t+h)+lift*1.72;
    let across=side*cos(twist)+cross(tangent,side)*sin(twist);
    let n=cross(tangent,across);
    let taper=(0.44+0.56*sin(u*3.14159))*(1.0-smoothstep(0.73,1.0,u));
    let width=select((0.014+0.039*strand)*m.skin.y,(0.00086+0.00145*strand)*m.skin.z,fine)*taper;
    let hot=select(0.0,1.0,hash(k+61.0)>0.923);
    let pulse=exp(-abs(fract(u*0.72-t*lrate(0.29,lp)+strand)-0.5)*19.0);
    for(var j=0u;j<9u;j++){
        let x=f32(j)*0.25-1.0;
        let rim=abs(x);
        // Rolled lips and twin longitudinal flutes. Circular cables share the grid.
        let fold=0.23*x*x+0.044*cos(x*6.283)+0.12*pow(rim,8.0);
        let slope=0.46*x-0.276*sin(x*6.283)+0.96*pow(rim,7.0)*sign(x);
        let radial=cos(x*3.14159265)*across+sin(x*3.14159265)*n;
        let v=p+width*select(x*across+fold*n,radial,fine);
        let normal=select(normalize(n-across*slope),radial,fine);
        let trace=select(0.0,1.0,fine || j==0u);
        let color=m.dye.rgb*hot*trace*(0.19+0.81*pulse)+vec3f(0.004+0.008*rim*pulse);
        vertices[i*9u+j]=Vertex(v,0u,normal,pack4x8unorm(vec4f(color,1.0)));
    }
}
