// Each invocation writes a cross-section of a continuously unspooling ribbon.
// Five lanes across the steel give a raised spine and two turned edges.
struct Mill { motion: vec4f, skin: vec4f, dye: vec4f }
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
    var p = vec3f(0.0,0.8,0.0)+0.535*direction;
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

fn spine(b: Strip, u: f32) -> vec3f {
    let t=m.motion.x;
    let strain=m.motion.y;
    let h=b.phase;
    let g=b.family;
    let free=u*b.peel;
    let arch=sin(u*3.14159265);
    let theta=1.15*u+u*u*2.8*(1.0-b.peel);
    let axis=normalize(vec3f(0.14,0.83,0.54));
    let d=b.dir*cos(theta)+cross(axis,b.dir)*sin(theta)+axis*dot(b.dir,axis)*(1.0-cos(theta));
    let center=vec3f(0.0,0.8,0.0);
    let wound=center+d*(0.62+0.033*g+0.019*sin(9.0*u+h));
    let arc=free*(1.09+0.59*g+0.36*strain);
    let curl=6.1*u+g*8.0-t*1.35+b.fly;
    let roll=vec3f(0.14*sin(curl),0.29*cos(curl)+0.12*sin(2.1*curl+h),0.41*sin(curl));
    let stream=vec3f(arc,arc*(0.38-g*0.43+0.23*sin(t*0.53+g*5.0)),0.0);
    let fringe=(1.0-m.skin.x)*sin(15.0*u+t*2.0+h)*0.14;
    let outflow=stream+free*(roll+vec3f(0.0,fringe,fringe*0.68));
    return mix(b.start,wound,smoothstep(0.0,0.17,u))+outflow+
        b.dir*arch*(0.027+strain*0.16)+vec3f(0.0,0.042*sin(h+u*12.0-t),0.0)*arch;
}

@compute @workgroup_size(64)
fn weave(@builtin(global_invocation_id) gid: vec3u) {
    let i=gid.x;
    if(i>=u32(m.dye.w)){return;}
    let k=f32(i/97u);
    let u=f32(i%97u)/96.0;
    let fine=k>=36.0;
    let strand=hash(k+1.7);
    let family=floor(fract(k*0.618033989)*7.0)/6.0;
    let t=m.motion.x;
    let h=6.2831853*hash(k+16.0);
    let fly=(strand-0.5)*(1.6-m.skin.x);
    let yaw=family*3.7-1.65+fly+0.31*sin(t*0.38);
    let lat=(hash(k+7.3)-0.5)*1.97;
    let dir=vec3f(cos(lat)*cos(yaw),sin(lat),cos(lat)*sin(yaw));
    let front=0.5+0.5*sin(t*0.71-family*4.6+fly+lat*0.72);
    let lift=smoothstep(0.1,1.08,front*0.58+m.motion.z*0.76+m.motion.y*0.29-m.motion.w*0.28);
    let b=Strip(root(dir),dir,strand,h,lift,family,fly);
    let p=spine(b,u);
    let tangent=normalize(spine(b,u+0.002)-spine(b,u-0.002)+vec3f(0.000001));
    let side=normalize(cross(tangent,vec3f(0.09,0.97,0.22))+vec3f(0.00001));
    let twist=h+u*(3.4+4.0*strand)+1.54*sin(u*6.0-t+h)+lift*1.72;
    let across=side*cos(twist)+cross(tangent,side)*sin(twist);
    let n=cross(tangent,across);
    let taper=(0.44+0.56*sin(u*3.14159))*(1.0-smoothstep(0.73,1.0,u));
    let width=select((0.014+0.039*strand)*m.skin.y,0.00086+0.00145*strand,fine)*taper;
    let hot=select(0.0,1.0,hash(k+61.0)>0.923);
    let pulse=exp(-abs(fract(u*0.72-t*0.29+strand)-0.5)*19.0);
    for(var j=0u;j<5u;j++){
        let x=f32(j)*0.5-1.0;
        let rim=abs(x);
        let fold=0.13*x*x+0.034*cos(6.283*x);
        let v=p+width*(x*across+fold*n);
        let normal=normalize(n-across*(0.32*x+0.15*sign(x)*sin(42.0*u+h)));
        let trace=select(0.0,1.0,fine || j==0u);
        let color=m.dye.rgb*hot*trace*(0.19+0.81*pulse)+vec3f(0.004+0.008*rim*pulse);
        vertices[i*5u+j]=Vertex(v,0u,normal,pack4x8unorm(vec4f(color,1.0)));
    }
}
