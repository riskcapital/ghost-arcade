// One golden-angle whorl. All appendages sample the same moving petal.
struct Controls { motion:vec4f, shape:vec4f, growth:vec4f, part:vec4f }
struct Vertex { position:vec3f, uv:u32, normal:vec3f, color:u32 }
@group(0) @binding(0) var<uniform> m:Controls;
@group(0) @binding(1) var<storage,read_write> vertices:array<Vertex>;
const PI=3.14159265;
const TAU=6.2831853;
const HEART=vec3f(0,0.94,0);
fn circle(a:f32)->vec2f{return vec2f(cos(a),sin(a));}
fn seed(k:f32)->f32{return fract(sin(k*32.171+4.7)*813.73);}
fn unit(v:vec3f)->vec3f{return v*inverseSqrt(max(dot(v,v),1e-16));}
struct Section {p:vec3f, side:vec3f, face:vec3f, width:f32, thickness:f32}
fn blade(k:f32,u:f32)->Section{
    let age=k/(m.growth.x-1.);
    let lp=m.part.y;
    let t=lt(m.motion.x,lp);
    let a=k*2.39996323+m.motion.w;
    let cycle=t*lf(1.32,lp)-2.45*age+0.47*sin(a*2.);
    let bloom=clamp(m.motion.y+m.growth.y*(0.4*sin(cycle)+0.13*sin(2.*cycle)),0.,1.);
    let yaw=a+u*(0.25+0.18*sin(t*lf(0.75,lp)+k))+0.1*u*u*sin(4.*u+cycle);
    let ray=vec3f(circle(yaw),0.);
    let tangent=vec3f(-ray.y,ray.x,0.);
    let axial=vec3f(0,0,1);
    let lengthScale=(0.58+0.65*age)*(0.94+0.12*seed(k));
    // Outer whorls flare first. The point folds back while the root stays seated.
    let angle=0.32+0.46*age+bloom*(0.87+0.45*age)+m.shape.y*(u-0.42)*1.32;
    let along=ray*sin(angle)+axial*cos(angle);
    let up=axial*sin(angle)-ray*cos(angle);
    let bend=vec3f(m.growth.zw,0)*u*u*0.36;
    let p=ray*(0.157+0.055*age)+axial*(0.084-0.24*age)+lengthScale*u*along+bend;
    let roll=0.34*sin(k+u*4.+t*lf(0.67,lp))+0.27*u;
    let side=tangent*cos(roll)+up*sin(roll);
    let face=up*cos(roll)-tangent*sin(roll);
    let bell=pow(max(0.,sin(PI*u)),0.73)*(0.72+0.48*u);
    let tooth=1.-m.shape.z*0.17*abs(sin(19.*PI*u));
    return Section(p,side,face,0.20*lengthScale*m.shape.x*bell*tooth,0.014*bell);
}
fn skin(b:Section,a:f32)->vec3f{
    let v=cos(a);
    // Cupped edges and a raised midrib with two narrow channels.
    let ridge=0.17*exp(-48.*v*v)+0.032*cos(4.*PI*v);
    return b.p+b.side*(b.width*v)+b.face*(b.width*(0.34*v*v+ridge)-b.thickness*sin(a));
}
fn feeler(root:Section,k:f32,u:f32)->vec3f{
    let lp=m.part.y;
    let t=lt(m.motion.x,lp);
    let a=TAU*seed(k);
    let wave=sin(5.*u-lf(2.3,lp)*t+a)+0.37*sin(11.*u-lf(4.,lp)*t+k);
    let travel=0.24+0.24*seed(k+7.)+0.14*m.motion.z;
    let tip=root.face*(u-0.43*u*u)+root.side*(u*u*wave*0.49);
    return root.p+m.shape.w*travel*(tip+unit(root.p)*u*0.75);
}
@compute @workgroup_size(65)
fn weave(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) row:u32){
    let k=f32(group.x);
    if(m.part.x<0.5){
        let u=f32(row)/64.;
        let b=blade(k,u);
        let before=blade(k,max(0.,u-0.005));
        let after=blade(k,min(1.,u+0.005));
        let section=blade(k,clamp(u,0.006,0.994));
        for(var j=0u;j<25u;j++){
            let a=TAU*f32(j%24u)/24.;
            let du=skin(after,a)-skin(before,a);
            let dv=skin(section,a+0.015)-skin(section,a-0.015);
            let n=unit(cross(du,dv));
            let edge=select(0.,1.,j%12u==0u);
            let midrib=select(0.,1.,j==18u);
            let light=(0.28*edge+midrib)*(0.12+0.88*pow(0.5+0.5*cos(u*7.-lt(m.motion.x,m.part.y)*lf(2.,m.part.y)+k),4.));
            vertices[(group.x*65u+row)*25u+j]=Vertex(HEART+skin(b,a),0u,n,pack4x8unorm(vec4f(vec3f(light),1)));
        }
    }else if(m.part.x<1.5){
        if(row>24u){return;}
        let u=f32(row)/24.;
        let root=blade(f32(group.x/4u),0.67+0.107*f32(group.x%4u));
        let p=feeler(root,k,u);
        let dir=unit(feeler(root,k,u+0.002)-feeler(root,k,u-0.002));
        let x=unit(cross(dir,root.side));
        let y=cross(x,dir);
        let tip=smoothstep(0.84,0.98,u);
        let radius=(0.005*(1.-0.73*u)+0.008*tip)*(1.-smoothstep(0.95,1.,u));
        for(var j=0u;j<7u;j++){
            let a=TAU*f32(j%6u)/6.;
            let n=x*cos(a)+y*sin(a);
            vertices[(group.x*25u+row)*7u+j]=Vertex(HEART+p+n*radius,0u,n,pack4x8unorm(vec4f(vec3f(tip),1)));
        }
    }else{
        if(row>16u){return;}
        let lp=m.part.y;
        let t=lt(m.motion.x,lp);
        let life=fract(seed(k)+t*lrate(0.048+0.06*seed(k+13.),lp));
        let a=k*2.39996323+life*1.8+m.motion.w;
        let radius=(0.013+0.033*seed(k+18.))*smoothstep(0.,0.12,life)*(1.-smoothstep(0.78,1.,life));
        let radial=0.24+life*(0.95+0.51*seed(k+1.))+0.27*m.motion.z;
        let p=vec3f(circle(a)*radial,0.13+life*(0.34+0.7*seed(k+5.))+0.17*sin(t*lf(1.,lp)+k));
        let polar=PI*f32(row)/16.;
        for(var j=0u;j<17u;j++){
            let n=vec3f(circle(TAU*f32(j%16u)/16.)*sin(polar),cos(polar));
            vertices[(group.x*17u+row)*17u+j]=Vertex(HEART+p+n*radius,0u,n,0u);
        }
    }
}
