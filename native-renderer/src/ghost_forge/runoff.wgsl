// A fixed number of surface tracers. Separate from MPM mass and tile sorting.
struct Params {
    origin: vec4f, // xyz, particle spacing
    gravity: vec4f, // xyz, dt
    detail: vec4f, // wet, foam, spray, drip
    counts: vec4u, // active, tick, pool length per mesh, _
}
struct Bounds { lo: vec4f, hi: vec4f }
struct Drop { pos: vec3f, age: f32, vel: vec3f, life: f32 }
struct Vertex { pos: vec4f, normal: vec4f }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var<storage,read> mpm: array<vec4f>;
@group(0) @binding(2) var<uniform> shape: Bounds;
@group(0) @binding(3) var solid: texture_3d<f32>;
@group(0) @binding(4) var water: texture_3d<f32>;
@group(0) @binding(5) var smp: sampler;
@group(0) @binding(6) var<storage,read_write> drops: array<Drop>;
@group(0) @binding(7) var<storage,read_write> film: array<atomic<u32>>;
@group(0) @binding(8) var<storage,read_write> beads: array<Vertex>;
@group(0) @binding(9) var<storage,read_write> froth: array<Vertex>;

fn random(n: u32) -> f32 {
    var x = n * 747796405u + 2891336453u;
    x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
    return f32((x >> 22u) ^ x) * (1. / 4294967296.);
}
fn field(p: vec3f, liquid: bool) -> f32 {
    let extent = vec3f(textureDimensions(water)) * u.origin.w;
    let uv = select((p-shape.lo.xyz)/(shape.hi.xyz-shape.lo.xyz), (p-u.origin.xyz)/extent, liquid);
    if any(uv < vec3f(0.)) || any(uv > vec3f(1.)) { return 1.; }
    if liquid { return textureSampleLevel(water,smp,uv,0.).r; }
    return textureSampleLevel(solid,smp,uv,0.).r;
}
fn grad(p: vec3f, liquid: bool) -> vec3f {
    let e = vec2f(0.008,0.);
    let g = vec3f(field(p+e.xyy,liquid)-field(p-e.xyy,liquid),
                  field(p+e.yxy,liquid)-field(p-e.yxy,liquid),
                  field(p+e.yyx,liquid)-field(p-e.yyx,liquid));
    return g * inverseSqrt(max(dot(g,g),1e-10));
}
fn coat(p: vec3f) {
    let c = vec3i(floor((p+vec3f(1.,0.,1.))*32.));
    if all(c>=vec3i(0)) && all(c<vec3i(64,80,64)) {
        atomicMax(&film[4u+u32(c.x+64*(c.y+80*c.z))],u.counts.y);
    }
}
@compute @workgroup_size(64)
fn advance(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    let foam = i >= u.counts.z;
    let drip = !foam && (i%4u == 0u);
    let gain = select(select(u.detail.z,u.detail.w,drip),u.detail.y,foam);
    let dt = u.gravity.w;
    let seed = i + u.counts.y*65537u;
    let r = random(i+44u);
    let base = min(u.counts.x-1u,u32(random(seed)*f32(u.counts.x)))*8u;
    let p = u.origin.xyz + mpm[base].xyz*u.origin.w;
    let v = mpm[base+1u].xyz*u.origin.w;
    let dist = field(p,false);
    if u.detail.x>0. && dist < 0.036 {
        // Stamp the actual wall as well as the outer collision shell.
        let n = grad(p,false);
        coat(p-n*dist);
        coat(p-n*(dist+0.026));
    }
    var d = drops[i];
    if gain<=0. { d.life=0.; }
    if d.life>0. {
        d.age+=dt;
        if foam {
            d.vel*=exp(-3.*dt);
            d.pos+=d.vel*dt;
            let sd = field(d.pos,true);
            if abs(sd)>0.029 { d.life=0.; }
            else { d.pos+=grad(d.pos,true)*clamp(0.001-sd,-0.009,0.009); }
        } else {
            let hang = drip && d.age<d.life*0.4;
            if !hang {
                d.vel+=dt*u.gravity.xyz;
                d.pos+=dt*d.vel;
                if field(d.pos,false)<0. || (d.age>0.035 && field(d.pos,true) < -0.003) { d.life=0.; }
            }
        }
        if d.age>=d.life || d.pos.y < u.origin.y { d.life=0.; }
    } else if gain>0. && random(seed+23u)<gain && dist<0.042 {
        let sd = field(p,true);
        if abs(sd)<0.015 {
            let n = grad(p,false);
            let skin = grad(p,true);
            let g = u.gravity.xyz/max(0.001,length(u.gravity.xyz));
            let speed = length(v);
            let shear = length(mpm[base+2u].xyz)+length(mpm[base+3u].xyz)+length(mpm[base+4u].xyz);
            let agitation = smoothstep(0.32,2.2,speed+min(1.4,shear*0.006));
            let start = p+skin*(0.004-sd);
            if foam && random(seed+18u)<agitation && dot(skin,g)<0.25 {
                d=Drop(start,0.,v-skin*dot(v,skin),0.18+r*0.42);
            } else if drip && dist<0.035 && dot(n,g)>0.08 && speed<1.8 {
                d=Drop(p+n*(0.008-dist),0.,v*0.12,0.32+r*0.67);
            } else if !foam && !drip && random(seed+17u)<agitation*0.34 {
                let scatter=vec3f(random(seed+4u),random(seed+9u),random(seed+13u))*2.-1.;
                let axis = n+skin*0.65+scatter*0.58;
                let launch = v*0.33 + axis*(0.25+min(speed,3.)*0.36);
                d=Drop(start,0.,launch,0.13+r*0.38);
            }
        }
    }
    drops[i]=d;
    // Smooth normals, pointed necks on hanging drops and velocity stretch in flight.
    let phase = d.age/max(d.life,0.001);
    let envelope = smoothstep(0.,select(0.09,0.4,drip),phase)*(1.-smoothstep(0.72,1.,phase));
    let size = select(select(0.002+r*0.004,0.006+r*0.008,drip),0.003+r*0.005,foam);
    let radius = select(0.,size*envelope,d.life>0.);
    let axis = select(d.vel,u.gravity.xyz,drip && phase<0.4);
    var up=vec3f(0.,1.,0.);
    if length(axis)>0.001 { up=normalize(axis); }
    let side=normalize(cross(up,select(vec3f(0.,1.,0.),vec3f(1.,0.,0.),abs(up.y)>0.95)));
    let across=cross(up,side);
    let stretch=select(1.+min(length(axis)*0.28,1.3),1.,foam);
    let dirs=array<vec3f,6>(side,across,-side,-across,up,-up);
    for(var k=0u;k<6u;k++){
        let dir=dirs[k];
        let point=d.pos+dir*radius*select(inverseSqrt(stretch),stretch,k>=4u);
        let vert=Vertex(vec4f(point,0.),vec4f(dir,0.));
        let idx=(i%u.counts.z)*6u+k;
        if foam { froth[idx]=vert; } else { beads[idx]=vert; }
    }
}
