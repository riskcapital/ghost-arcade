@group(1) @binding(0) var<uniform> fur:GroomParams;
@group(1) @binding(1) var<storage,read> guides:array<Guide>;
struct Fiber {
    @builtin(position) pos:vec4f,
    @location(0) world:vec3f,
    @location(1) tangent:vec3f,
    @location(2) normal:vec3f,
    @location(3) color:vec3f,
    @location(4) coverage:vec3f,
    @location(5) velocity:vec2f,
};
@vertex fn strand_vs(@builtin(vertex_index) vertex:u32,@builtin(instance_index) child:u32)->Fiber{
    let k=child/fur.counts.z;
    let i=vertex/2u;
    let s=f32(i)/12.;
    let side=select(-1.,1.,vertex%2u!=0u);
    let n=guides[k].normal.xyz;
    let brush=guides[k].comb;
    let pigment=guides[k].dye;
    let strand=child%fur.counts.z;
    let key=k*64u+strand;
    let seed=strandRand(key+7351u);
    let phi=6.2831853*strandRand(key+61u);
    let frizz=strandRand(key+997u)-.5;
    let ang=phi+s*(.82+frizz*1.5)*fur.wind.y;
    let r=brush.w*sqrt(seed)*(1.-fur.shape.w*s+.23*s*sin(phi+7.*s));
    let fan=vec2f(cos(ang),sin(ang))*r+vec2f(frizz,seed-.5)*(.035*s*s);
    let off=brush.xyz*fan.x+cross(n,brush.xyz)*fan.y;
    let old=guides[k].oldComb.xyz;
    let prevOff=old*fan.x+cross(n,old)*fan.y;
    let root=guides[k].points[0];
    let node=guides[k].points[i];
    let ratio=.78+.34*strandRand(key+18u)+.14*pow(seed,10.);
    let p=mix(root.p.xyz,node.p.xyz,ratio)+off;
    let prior=mix(root.prev.xyz,node.prev.xyz,ratio)+prevOff;
    let along=guides[k].points[min(12u,i+1u)].p.xyz-guides[k].points[max(1u,i)-1u].p.xyz;
    let t=unitOr(along+.0018*frizz*brush.xyz+.003*s*off/max(brush.w,.001),n);
    let v=unitOr(frame.cam_pos.xyz-p,n);
    let axis=unitOr(cross(t,v),brush.xyz);
    let clip=frame.view_proj*vec4f(p,1.);
    let before=frame.prev_view_proj*vec4f(prior,1.);
    let pixel=max(.00001,abs(2.*clip.w/(frame.proj[1].y*frame.cam_params.z)));
    let radius=(.0019+.001*seed)*fur.shape.y*(1.-.97*pow(s,fur.shape.z));
    let aa=max(.69*pixel,radius+.31*pixel);
    var o:Fiber;
    o.pos=frame.view_proj*vec4f(p+axis*aa*side,1.);
    o.world=p;
    o.normal=n;
    o.tangent=t;
    let dye=mix(fur.root.rgb,pigment.xyz,.46+.5*s);
    o.color=mix(dye,fur.tip.rgb,.38*s*s*s)*(.63+.72*strandRand(key+124u))*(.68+.52*guides[k].normal.w);
    o.coverage=vec3f(side,radius/aa,s);
    o.velocity=(clip.xy/max(clip.w,.001)-before.xy/max(before.w,.001))*vec2f(.5,-.5);
    return o;
}
struct HairOutput {
    @location(0) color:vec4f,
    @location(1) normal:vec4f,
    @location(2) velocity:vec2f,
};
@fragment fn strand_fs(f:Fiber)->HairOutput{
    let n=normalize(f.normal);
    let t=unitOr(f.tangent,n);
    let v=normalize(frame.cam_pos.xyz-f.world);
    let s=f.coverage.z;
    let rough=fur.root.w;
    let ao=.12+.88*smoothstep(.0,.92,s);
    let dye=f.color;
    var lit=dye*(.105+.21*env_diffuse(n));
    for(var i=0u;i<min(light_count(),4u);i++){
        let l=normalize(lights[i].pos.xyz-f.world);
        let beam=spot_radiance(i,f.world,n,4);
        let sheen=marschner_hair(t,v,l,dye,rough,fur.tip.w,vec3f(1.,.92,.83));
        let wrap=.32+.68*max(dot(n,l),0.);
        lit+=beam*(sheen*wrap+.038*dye);
    }
    let facing=unitOr(v-t*dot(t,v),n);
    lit+=.32*area_lights_radiance(f.world,facing,v,dye,vec3f(.035),rough,0.);
    let edge=1.-smoothstep(.48,1.,abs(f.coverage.x));
    let alpha=clamp((.25+.75*edge)*f.coverage.y*1.45,0.,1.);
    return HairOutput(vec4f(lit*ao,alpha),vec4f(n,rough),f.velocity);
}
