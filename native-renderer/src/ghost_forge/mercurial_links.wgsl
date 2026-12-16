// A bounded subset of this frame's advected positions, before view culling.
// Each point emits one disc and up to two short filaments. One owner per edge.
struct Particle { pos_size:vec4f, color:vec4f }
struct Vertex { position:vec3f, uv:u32, normal:vec3f, color:u32 }
struct Params { eye:vec4f, right:vec4f, up:vec4f, audio:vec4f, tint:vec4f }
@group(0) @binding(0) var<uniform> params:Params;
@group(0) @binding(1) var<storage,read> particles:array<Particle>;
@group(0) @binding(2) var<storage,read_write> vertices:array<Vertex>;

fn quad(slot:u32, p:vec3f, q:vec3f, w:vec3f, color:vec4f, disc:bool) {
    let c=pack4x8unorm(color);
    for(var j=0u;j<4u;j++){
        let x=f32(j%2u);
        let y=f32(j/2u)*2.-1.;
        let pos=mix(p,q,x)+w*y;
        vertices[slot*4u+j]=Vertex(pos,pack2x16float(vec2f(x+select(0.,2.,disc),y)),vec3f(0,1,0),c);
    }
}
@compute @workgroup_size(64)
fn connect(@builtin(global_invocation_id) id:vec3u){
    let i=id.x;
    let count=u32(params.eye.w);
    if i>=count {return;}
    let p=particles[i].pos_size.xyz;
    let eye=params.eye.xyz;
    let dist=distance(p,eye);
    let unit=clamp(dist,.8,22.)*.001*params.up.w;
    let reach=params.right.w;
    let h=fract(f32(i)*.61803399)*params.tint.y+params.tint.x+.47+.11*params.audio.z;
    let c=.5+.5*cos(6.2831853*(h+vec3f(0,.667,.333)));
    let color=c*c+.035;
    let r=unit*(2.5+1.5*params.audio.w)*mix(1.,.42+1.16*fract(f32(i)*.754877666),params.tint.z);
    let fade=smoothstep(.9,3.5,dist)*(1.-smoothstep(17.,31.,dist));
    quad(i*3u,p-r*params.right.xyz,p+r*params.right.xyz,r*params.up.xyz,vec4f(color,fade),true);
    var first=i;
    var second=i;
    var d1=reach*reach;
    var d2=d1;
    for(var j=i+1u;j<count;j++){
        let delta=particles[j].pos_size.xyz-p;
        let d=dot(delta,delta);
        if d<d1 {second=first; d2=d1; first=j; d1=d;}
        else if d<d2 {second=j; d2=d;}
    }
    for(var edge=0u;edge<2u;edge++){
        let q=particles[select(first,second,edge==1u)].pos_size.xyz;
        let offset=cross(p-eye,q-p);
        let width=offset*inverseSqrt(max(dot(offset,offset),1e-8))*unit*.67;
        let intensity=fade*(1.-smoothstep(.54*reach,reach,distance(p,q)));
        quad(i*3u+edge+1u,p,q,width,vec4f(color,intensity),false);
    }
}
