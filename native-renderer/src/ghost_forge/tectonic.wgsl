// Ten rings in depth. Duplicate rings keep polished chamfers sharply separated.
struct Controls { motion:vec4f, shape:vec4f, passInfo:vec4f }
struct Vertex { position:vec3f, uv:u32, normal:vec3f, color:u32 }
@group(0) @binding(0) var<uniform> m:Controls;
@group(0) @binding(1) var<storage,read_write> vertices:array<Vertex>;
fn turn(a:f32)->mat2x2f{
    return mat2x2f(cos(a),sin(a),-sin(a),cos(a));
}
fn rand(v:f32)->f32{return fract(sin(v*37.81+4.3)*438.419);}
fn twist(v:vec3f,a:vec2f)->vec3f{
    let u=turn(a.x)*v.xz;
    return vec3f(u.x,turn(a.y)*vec2f(v.y,u.y));
}
@compute @workgroup_size(10)
fn weave(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) row:u32){
    let pin=m.passInfo.x>0.;
    let k=select(group.x,group.x/16u,pin);
    let seed=f32(k);
    let t=m.motion.x;
    let x=f32(k%4u)-1.5;
    let y=f32((k/4u)%6u)-2.5;
    let z=select(-1.,1.,k>=24u);
    let center=vec3f(x*0.32,y*0.32,z*0.416);
    let r=rand(seed);
    let lift=m.motion.y*m.shape.x;
    let split=lift*(0.72+0.38*r);
    let axis=normalize(vec3f(x,y*0.6,z*0.91));
    let drift=vec3f(sin(t+seed),cos(t*1.6+seed),sin(seed-t))*0.085;
    let shift=split*(axis*vec3f(0.88,0.51,0.64)+drift);
    let angles=split*m.shape.y*vec2f((r-0.5)*1.49,0.45*sin(seed*9.+t));
    let lanes=select(16u,7u,pin);
    for(var j=0u;j<lanes;j++){
        var p:vec3f;
        var n:vec3f;
        var glow=0.;
        if(!pin){
            let corners=array<vec2f,8>(vec2f(-1,0.89),vec2f(-0.89,1),vec2f(0.89,1),vec2f(1,0.89),
                vec2f(1,-0.89),vec2f(0.89,-1),vec2f(-0.89,-1),vec2f(-1,-0.89));
            let a=corners[j/2u];
            let b=corners[(j/2u+1u)%8u];
            let edge=b-a;
            let face=normalize(vec2f(-edge.y,edge.x));
            let band=row/2u;
            let ring=(row+1u)/2u;
            let depth=array<f32,6>(-0.146,-0.146,-0.136,0.136,0.146,0.146);
            let width=array<f32,6>(0.,0.148,0.158,0.158,0.148,0.);
            p=vec3f(select(a,b,j%2u==1u)*width[ring],depth[ring]);
            let slope=array<f32,5>(-1.,-0.7071,0.,0.7071,1.);
            n=vec3f(face*sqrt(max(0.,1.-slope[band]*slope[band])),slope[band]);
            if(band==1u||band==3u){
                let heat=0.35+0.65*pow(0.5+0.5*sin(3.*t+seed+f32(j/2u)),3.);
                glow=heat*(0.22+0.78*m.motion.z);
            }
        }else{
            let i=f32(group.x%16u);
            let u=f32(row)/9.;
            let q=rand(seed*16.+i);
            let a=6.2831853*f32(j)/6.;
            let wave=sin(i*0.5+seed+t*3.);
            let h=m.shape.z*min(1.,lift*2.)*(0.05+0.14*q)*(1.+0.32*wave+0.5*m.shape.w+0.22*m.motion.w);
            let radius=min(0.010,h*0.19)*pow(1.-u,1.65);
            let lean=wave*0.42*u;
            p=vec3f((i-7.5)*0.0185+lean*u*h,0.156+u*h,z*0.11)+radius*vec3f(cos(a),0,sin(a));
            n=normalize(vec3f(cos(a),0.13-2.*lean*cos(a),sin(a)));
        }
        // Unequal strata share boundary coordinates on both sides of each cut.
        let cuts=array<f32,7>(-0.96,-0.74,-0.36,-0.19,0.27,0.56,0.96);
        let seams=array<f32,5>(-0.64,-0.42,0.05,0.24,0.64);
        let col=k%4u;
        let level=(k/4u)%6u;
        let size=vec2f(seams[col+1u]-seams[col],cuts[level+1u]-cuts[level]);
        let midpoint=vec2f(seams[col],cuts[level])+0.5*size;
        let scaleXY=size/0.32;
        let local=midpoint+p.xy*scaleXY;
        // Alternate the diagonal shear on successive strata, maintaining continuity.
        let faults=array<f32,7>(0.,0.09,-0.06,0.04,-0.08,0.055,0.);
        let slope=(faults[level+1u]-faults[level])/size.y;
        let shear=faults[level]+slope*(local.y-cuts[level]);
        let pivot=vec3f(midpoint,center.z);
        p=vec3f(local+vec2f(shear,-0.13*local.x)-midpoint,p.z);
        let normalXY=n.xy/scaleXY;
        n=normalize(vec3f(normalXY.x+0.13*normalXY.y,normalXY.y-slope*normalXY.x,(1.+0.13*slope)*n.z));
        let world=vec3f(0,0.94,0)+pivot+shift+twist(p,angles);
        vertices[(group.x*10u+row)*lanes+j]=Vertex(world,0u,twist(n,angles),pack4x8unorm(vec4f(vec3f(glow),1.)));
    }
}
