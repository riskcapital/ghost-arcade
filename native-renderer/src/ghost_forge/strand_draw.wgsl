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
    // The 128 x 32 spherical panel stores one longitude at a time.
    // Blend latitude rings back to front to layer the fine translucent ends.
    let order=child/fur.counts.z;
    let rings=fur.counts.w!=0u && fur.counts.x==8192u && fur.counts.y==8192u;
    let k=select(order,(order%128u)*64u+order/128u,rings);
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
    let plume=fur.counts.w!=0u;
    // Followers fan out over the skin before gathering into tapered locks.
    let fly=strandRand(key+33u);
    let kink=vec2f(sin(s*11.+phi),cos(s*10.+phi))*(.002+.005*fly)*fur.wind.y;
    let stray=vec2f(frizz,seed-.5)*(.053+.18*pow(fly,8.))*s*s;
    let xy=select(fan,fan*(1.+.46*s)+stray+kink,plume);
    let off=brush.xyz*xy.x+cross(n,brush.xyz)*xy.y;
    let old=guides[k].oldComb.xyz;
    let prevOff=old*xy.x+cross(n,old)*xy.y;
    let root=guides[k].points[0];
    let node=guides[k].points[i];
    let ratio=select(.78+.34*strandRand(key+18u)+.14*pow(seed,10.),
        .64+.40*strandRand(key+18u)+.23*pow(fly,10.),plume);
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
    let aa=select(max(.69*pixel,radius+.31*pixel),max(.68*pixel,radius+.24*pixel),plume);
    var o:Fiber;
    o.pos=frame.view_proj*vec4f(p+axis*aa*side,1.);
    o.world=p;
    o.normal=n;
    o.tangent=t;
    let dye=mix(fur.root.rgb,pigment.xyz,.46+.5*s);
    o.color=mix(dye,fur.tip.rgb,.38*s*s*s)*(.63+.72*strandRand(key+124u))*(.68+.52*guides[k].normal.w);
    if plume {
        let tint=mix(fur.root.rgb,pigment.xyz,.37+.63*s);
        o.color=mix(tint,fur.tip.rgb,.08*s*s*s)*(.47+1.04*strandRand(key+124u))*(.33+1.01*pigment.w);
    }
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
    var bio = vec3f(0.0);
    if (fur.bio_wave.x > 0.001) {
        let period = fur.motion.z;
        let spd = fur.bio_wave.y;
        let omega = select(
            spd,
            max(round(abs(spd) * period / 6.2831853), 1.0) * sign(spd) * 6.2831853 / max(period, 1e-4),
            period > 0.001 && abs(spd) > 1e-4,
        );
        let az = atan2(f.world.z, f.world.x);
        let wave_arg = s * fur.bio_wave.z * 6.2831853 - fur.motion.x * omega + az * 2.0 + sin(f.world.y * 2.4) * 1.3;
        let pulse = pow(0.5 + 0.5 * sin(wave_arg), 3.0);
        let tip_boost = smoothstep(0.1, 0.92, s);
        bio = fur.bio_color.rgb * fur.bio_wave.x * (0.1 * tip_boost + 1.55 * pulse * (0.35 + 0.65 * tip_boost));
    }
    if fur.counts.w!=0u {
        // Cylindrical fibres: a shifted specular band, warm internal scatter
        // and back transmission around the silhouette. The shadow map stores
        // the clumps. A small forward-scattered term survives within the pile.
        let rim=pow(max(0.,1.-abs(dot(n,v))),1.6);
        let open=smoothstep(.22,.96,s);
        var col=dye*.16;
        for(var i=0u;i<min(light_count(),4u);i++){
            let delta=lights[i].pos.xyz-f.world;
            let l=normalize(delta);
            let facing=clamp(dot(n,l)*.91+.49,0.,1.);
            if facing<=0. { continue; }
            let direct=spot_radiance(i,f.world,n,1);
            let diffuse=lights[i].color.rgb/max(.4,dot(delta,delta));
            let h=unitOr(l+v,t);
            let cone=dot(t,h)+fur.tip.w;
            let shine=exp(-cone*cone/(.004+.18*rough*rough));
            let tr=pow(max(.0,dot(l,-v)),2.);
            let fiber=length(cross(t,l));
            let tint=dye*(.095+.06*fiber)+vec3f(.044*shine+.004)+tr*(.08+dye*.16);
            // Accumulated optical depth drops quickly on the light-facing edge.
            let scatter=diffuse*(.056+.13*open+.20*rim);
            col+=(direct*.65+scatter)*facing*tint;
            col+=diffuse*rim*open*facing*(.016+.073*shine);
        }
        if area_lights.count_pad.x>0u {
            let lamp=area_lights.lights[0];
            let dl=lamp.center_kind.xyz-f.world;
            col+=lamp.color_power.rgb*(.06+dye)*(.24+.76*max(0.,dot(n,normalize(dl))))/max(dot(dl,dl),1.);
        }
        let coverage=1.-smoothstep(.05,1.,abs(f.coverage.x));
        // Keep bright flyaways from blooming to full width at the tip.
        let fade=1.-.58*smoothstep(.73,1.,s);
        let alpha=clamp((.14+.86*coverage)*f.coverage.y*1.95*fade,0.,1.);
        return HairOutput(vec4f(col*ao*(.49+1.03*rim+.50*open)+bio,alpha),vec4f(n,rough),f.velocity);
    }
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
    return HairOutput(vec4f(lit*ao+bio,alpha),vec4f(n,rough),f.velocity);
}
