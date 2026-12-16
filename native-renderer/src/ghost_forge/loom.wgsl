struct Controls {
    motion: vec4f, shape: vec4f, glow: vec4f, lamp: vec4f,
    notes: array<vec4f,230>
}
struct Vertex { position:vec3f, uv:u32, normal:vec3f, color:u32 }
@group(0) @binding(0) var<uniform> m: Controls;
@group(0) @binding(1) var<storage,read_write> vertices: array<Vertex>;
const PI=3.14159265;
const TAU=6.2831853;

// A fan of strings seated between a pointed arch and an inverted shoe.
fn rail(bank:f32,u:f32,upper:bool)->vec3f {
    let x=u*2.0-1.0;
    let b=bank-2.0;
    let curve=sqrt(max(0.0,1.0-0.75*abs(x)-0.25*x*x));
    let y=select(0.16-0.14*curve,1.35-abs(b)*0.14+0.62*curve,upper);
    let z=0.12*cos(b*2.2)+0.11*x*x;
    return vec3f(b*0.7+x*0.307,y,z+select(-0.16,0.12,upper));
}
fn fixture(k:u32,u:f32)->vec3f {
    if(k==20u){return mix(m.lamp.xyz,vec3f(0,2.52,0.48),u);}
    if(k>=21u){
        let a=u*TAU;
        let r=0.054+0.013*f32(k-21u);
        let tilt=f32(k-21u)*1.047+lt(m.motion.x,m.lamp.w)*lf(select(0.38,-0.51,k==22u),m.lamp.w);
        return m.lamp.xyz+r*vec3f(cos(a)*cos(tilt),sin(a),cos(a)*sin(tilt));
    }
    let bank=f32(k/4u);
    let j=k%4u;
    if(j<2u){return rail(bank,u,j==0u);}
    let edge=f32(j-2u);
    let brace=mix(rail(bank,edge,false),rail(bank,edge,true),u);
    // Draw the two springers inward around the glass. Meet the original rails at both ends.
    let clasp=sin(PI*u);
    return brace+vec3f((1.0-2.0*edge)*0.052*clasp,0.0,(-0.36-brace.z)*clasp);
}
fn filament(k:u32,u:f32,note:vec4f)->vec3f {
    let f=f32(k%46u)/45.0;
    let bank=f32(k/46u);
    let foot=rail(bank,f,false);
    let crown=rail(bank,f,true);
    let lp=m.lamp.w;
    let t=lt(m.motion.x,lp);
    let h=bank*1.27+f*1.94;
    let mode=clamp(round(m.shape.y+sin(h)*1.4),1.0,7.0);
    let fundamental=sin(PI*u);
    let taut=m.motion.y;
    // Endpoints are fixed. The slack bow follows a normalized catenary.
    let slack=(cosh(1.5)-cosh(3.0*u-1.5))/(cosh(1.5)-1.0);
    let age=note.x;
    let strike=note.z*exp(-age*2.15);
    let ring=sin(mode*PI*u)*sin(t*lf(6.4,lp)+h+f*4.0);
    let overtone=sin(PI*u*7.0)*cos(t*lf(12.0,lp)+h);
    var pluck=0.0;
    for(var j=1;j<=7;j++){
        let n=f32(j);
        pluck+=sin(n*PI*note.y)*sin(n*PI*u)*sin(age*12.0*n)/(n*n);
    }
    let lateral=0.043*ring*(0.44+taut+m.motion.z)+0.13*strike*pluck*note.w;
    let bow=slack*(1.0-taut)*(0.26+0.11*cos(h+t*lf(1.7,lp)));
    let wave=0.07*fundamental*sin(h*1.4-t*lf(2.8,lp))+0.035*overtone*(taut+m.motion.z);
    return mix(foot,crown,u)+m.shape.x*vec3f(lateral,-0.34*bow,bow+wave+strike*pluck*0.14);
}
var<workgroup> path:array<vec3f,97>;
@compute @workgroup_size(97)
fn weave(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) row:u32){
    let k=group.x;
    let u=f32(row)/96.0;
    let metal=m.shape.w>0.5;
    let note=m.notes[k];
    if(metal){path[row]=fixture(k,u);}else{path[row]=filament(k,u,note);}
    workgroupBarrier();
    let p=path[row];
    let tangent=normalize(path[min(row+1u,96u)]-path[max(row,1u)-1u]);
    let refDir=select(vec3f(0,0,1),vec3f(0,1,0),abs(tangent.z)>0.96);
    let side=normalize(cross(tangent,refDir));
    let binormal=cross(tangent,side);
    let age=note.x;
    let strike=note.z*exp(-age*2.1);
    let light=exp(-abs(u-fract(lt(m.motion.x,m.lamp.w)*lrate(0.32,m.lamp.w)+f32(k)*0.007))*29.0);
    let flare=select(0.0,1.0,k%13u==0u);
    var radius=m.shape.z*(0.0014+0.0009*flare)*(1.0+2.2*smoothstep(0.469,0.49,abs(u-0.5)));
    var emission=m.glow.xyz*(strike*(0.25+light)+flare*(0.016+light*0.53));
    if(metal){
        radius=select(0.018,0.010,k%4u>=2u);
        if(k>=20u){radius=select(0.0028,0.004,k==20u);}
        emission=vec3f(0);
    }
    // Duplicate each bevel's ends for hard normals. The eight-sided
    // strings keep their lighter nine-vertex closed section.
    let profile=array<vec2f,16>(
        vec2f(-0.8,-1.25),vec2f(0.8,-1.25),vec2f(1,-1.05),vec2f(1,-0.75),
        vec2f(0.42,-0.4),vec2f(0.42,0.4),vec2f(1,0.75),vec2f(1,1.05),
        vec2f(0.8,1.25),vec2f(-0.8,1.25),vec2f(-1,1.05),vec2f(-1,0.75),
        vec2f(-0.42,0.4),vec2f(-0.42,-0.4),vec2f(-1,-0.75),vec2f(-1,-1.05)
    );
    let lanes=select(9u,32u,metal);
    for(var j=0u;j<lanes;j++){
        let a=f32(j)*TAU/f32(lanes-1u);
        var n=side*cos(a)+binormal*sin(a);
        var offset=n;
        if(metal && k<20u){
            let left=profile[j/2u];
            let right=profile[(j/2u+1u)%16u];
            let edge=right-left;
            let corner=select(left,right,j%2u==1u);
            n=normalize(side*edge.y-binormal*edge.x);
            offset=side*corner.x+binormal*corner.y;
        }
        vertices[(k*97u+row)*lanes+j]=Vertex(p+offset*radius,0u,n,pack4x8unorm(vec4f(emission,1)));
    }
}
