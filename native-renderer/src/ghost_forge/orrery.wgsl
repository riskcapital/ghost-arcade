// Eight strips share a periodic parameterization per wheel. 768 samples per revolution.
struct Controls { motion:vec4f, profile:vec4f, pose:vec4f, part:vec4f, lamp:vec4f }
struct Vertex { position:vec3f, uv:u32, normal:vec3f, color:u32 }
@group(0) @binding(0) var<uniform> m:Controls;
@group(0) @binding(1) var<storage,read_write> vertices:array<Vertex>;
const TAU=6.283185307;
const CENTER=vec3f(0,0.94,0);
fn circle(a:f32)->vec2f{return vec2f(cos(a),sin(a));}
fn turn(a:f32)->mat2x2f{return mat2x2f(cos(a),sin(a),-sin(a),cos(a));}
fn orient(v:vec3f,tilt:f32,roll:f32)->vec3f{
    let q=turn(tilt)*v.yz;
    return vec3f(turn(roll)*vec2f(v.x,q.x),q.y);
}
struct Ring { center:vec3f, across:vec3f, depth:vec3f }
fn ring(k:f32,theta:f32,rear:bool)->Ring{
    let lp=m.part.y;
    let t=lt(m.motion.x,lp);
    let signum=select(1.,-1.,fract(k*0.5)>0.);
    let spin_w=lf(select(0.61+0.081*k,1.3+k*0.43,rear),lp);
    let spin=signum*t*spin_w;
    let u=theta+spin;
    let axis=vec3f(circle(u),0.);
    let teeth=select(64.-4.*k,32.+8.*k,rear);
    let tooth=smoothstep(-0.27,0.32,cos(theta*teeth));
    let relief=m.profile.y*tooth;
    let count=m.motion.w;
    let radius=select(1.28-k*0.64/(count-1.),0.125+0.13*k,rear);
    let halfWidth=select(min(0.095,0.28/(count-1.)),0.026,rear)*m.profile.x;
    let flow=m.profile.w*(1.+m.motion.y*0.26);
    let wave=sin(3.*theta+lf(1.9,lp)*t+k)*0.64+sin(5.*theta-t*lf(1.7,lp)-k)*0.36;
    let swell=1.+flow*0.49*wave;
    let fluid=flow*select(0.075,0.018,rear);
    // Lock the bearing beneath the lamp while the surrounding band flows.
    let free=select(1.,smoothstep(0.,0.12,1.-cos(theta)),k==0. && !rear);
    let shift=fluid*free*vec2f(wave,1.43*sin(2.*theta+t*lf(1.6,lp)+k));
    let lip=halfWidth*0.36*relief;
    let orbit_a=signum*t*lf((1.3+k*0.43)*0.37,lp);
    let offset=select(vec3f(0.),vec3f(0.08*circle(orbit_a),-0.36-0.058*k),rear);
    let center=axis*(radius+shift.x+lip)+vec3f(0.,0.,shift.y);
    let roll=select(t*lf(0.27,lp)+1.96*k+0.5*m.pose.z,0.,rear);
    let tilt=select(m.pose.y*(0.48+0.44*sin(t*lf(0.51,lp)+1.72*k))*signum+0.38*m.pose.w,0.,rear);
    let crossAngle=flow*0.76*sin(3.*theta+k-lf(1.3,lp)*t);
    let upright=vec3f(0,0,1);
    let across=(axis*cos(crossAngle)+upright*sin(crossAngle))*(halfWidth*swell+lip);
    let depth=(upright*cos(crossAngle)-axis*sin(crossAngle))*halfWidth*mix(0.52,0.95,m.pose.x)*swell;
    return Ring(orient(center,tilt,roll)+offset,orient(across,tilt,roll),orient(depth,tilt,roll));
}
fn point(r:Ring,v:vec2f)->vec3f{return r.center+r.across*v.x+r.depth*v.y;}
fn section(a:f32)->vec2f{
    // Superellipse. Smoothly soften the flat faces into a round ceramic bead.
    let v=circle(a);
    let q=v*v;
    let squared=v/pow(dot(q*q,q*q),0.125);
    return mix(squared,v,m.pose.x);
}
@compute @workgroup_size(97)
fn weave(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) row:u32){
    let detail=m.part.x>0.;
    let repeatCount=u32(m.motion.w)/2u;
    let slot=group.x/8u;
    let rear=detail && slot>=repeatCount;
    let k=select(f32(slot*2u)+m.part.x,f32(slot)-f32(repeatCount),rear);
    let start=(group.x*97u+row)*25u;
    if(rear && k>=3.){
        // One beacon support and two counterweighted hands behind the lens.
        let part=group.x%8u;
        let lamp=part==0u;
        let angle=lt(m.motion.x,m.part.y)*lf(select(0.5235988,-0.1308997,part==2u),m.part.y);
        let axis=select(vec3f(circle(angle),0.),m.lamp.xyz,lamp);
        let anchor=select(vec3f(0.,0.,-0.32-0.022*f32(part)),axis*1.28,lamp);
        let side=normalize(cross(axis,vec3f(0.,0.,1.)));
        let up=cross(side,axis);
        let s=f32(row)/96.;
        let lengthAlong=select(mix(-0.105,select(0.41,0.27,part==2u),s),s*0.18,lamp);
        let width=select(0.013+0.017*exp(-160.*(s-0.09)*(s-0.09)),0.015,lamp)*smoothstep(0.,0.05,min(s,1.-s));
        for(var j=0u;j<25u;j++){
            let a=TAU*f32(j%24u)/24.;
            let n=side*cos(a)+up*sin(a);
            vertices[start+j]=Vertex(CENTER+anchor+axis*lengthAlong+n*width,0u,n,0u);
        }
        return;
    }
    let tick=((group.x%8u)*96u+row)%768u;
    let theta=TAU*f32(tick)/768.;
    let r=ring(k,theta,rear);
    let before=ring(k,theta-0.004,rear);
    let after=ring(k,theta+0.004,rear);
    for(var j=0u;j<25u;j++){
        let a=TAU*f32(j%24u)/24.;
        let uv=section(a);
        let du=point(after,uv)-point(before,uv);
        let dv=point(r,section(a+0.02))-point(r,section(a-0.02));
        let n=normalize(cross(du,dv));
        let major=tick%64u<=2u;
        let mark=(tick%8u==0u || major) && uv.y>0.38 && uv.x>select(0.45,-0.5,major);
        let light=select(0.,m.profile.z*select(0.42,1.,major)*(1.+m.motion.z),mark);
        vertices[start+j]=Vertex(CENTER+point(r,uv),0u,n,pack4x8unorm(vec4f(vec3f(light),1)));
    }
}
