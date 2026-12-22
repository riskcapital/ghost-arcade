// One tapered shadow ribbon represents each clump in a spotlight's depth map.
@group(0) @binding(0) var<uniform> lightVP: mat4x4f;
@group(1) @binding(0) var<uniform> fur:GroomParams;
@group(1) @binding(1) var<storage,read> guides:array<Guide>;
@vertex fn strand_vs(@builtin(vertex_index) vertex:u32,@builtin(instance_index) k:u32)->@builtin(position) vec4f{
    let i=vertex/2u;
    let s=f32(i)/12.;
    let d=guides[k].points[min(i+1u,12u)].p.xyz-guides[k].points[max(i,1u)-1u].p.xyz;
    let p=guides[k].points[i].p.xyz;
    let side=select(-1.,1.,vertex%2u!=0u);
    let width=(.004+.009*fur.shape.y)*(1.-.9*s*s);
    let z=vec3f(lightVP[0].w,lightVP[1].w,lightVP[2].w);
    let offset=unitOr(cross(d,z),guides[k].comb.xyz)*width*side;
    return lightVP*vec4f(p+offset,1.);
}
