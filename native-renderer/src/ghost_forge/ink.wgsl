// The print is authored in display space. Keep registration drift and
// screening in pixel space so they read as paper, independent of the dolly.
struct V { @builtin(position) position: vec4f, @location(0) color: vec4f }
@vertex fn mark(@location(0) p:vec2f,@location(1) c:vec4f) -> V {
    return V(vec4f(p,0,1),c);
}
@fragment fn pigment(v:V) -> @location(0) vec4f { return v.color; }

@group(0) @binding(0) var plate:texture_2d<f32>;
@group(0) @binding(1) var<uniform> finish:vec4f;
@vertex fn cover(@builtin(vertex_index) id:u32) -> @builtin(position) vec4f {
    let p=vec2f(f32((id<<1u)&2u), f32(id&2u));
    return vec4f(p*2.-1.,0.,1.);
}
fn sample_at(p:vec2i)->vec3f{
    return textureLoad(plate,clamp(p,vec2i(0),vec2i(textureDimensions(plate))-1),0).rgb;
}
fn tooth(p:vec2f)->f32{
    return fract(52.982 * fract(dot(p,vec2f(.06711056,.00583715))));
}
@fragment fn print_plate(@builtin(position) pos:vec4f)-> @location(0) vec4f {
    let p=vec2i(pos.xy);
    let raw=sample_at(p);
    let a=sample_at(p+vec2i(-1,0));
    let b=sample_at(p+vec2i(1,0));
    let offset=vec3f(a.r,raw.g,b.b);
    let paper=tooth(pos.xy)+tooth(floor(pos.xy*.42))*.37-.685;
    let dot_screen=sin(1.65*pos.x+.72*pos.y)*sin(1.65*pos.y-.72*pos.x);
    let ink=mix(raw,offset,finish.z*.64);
    let middle=4.*ink*(1.-ink);
    let dye=ink+middle*(finish.y*.17*dot_screen+finish.x*.22*paper);
    let c=clamp((dye-.35)*finish.w+.35+finish.x*.082*paper,vec3f(0.),vec3f(1.));
    return vec4f(c,1.);
}
