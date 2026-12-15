// A fixed world-space tank, independent of the froxel frustum. RGBA16F
// holds velocity (m/s) and density. Pressure is in cell units.
@group(1) @binding(3) var field: texture_3d<f32>;
@group(1) @binding(4) var stage_depth: texture_depth_2d;
const TANK = vec3f(0.0, 1.0, 0.0);
const SPAN = 3.2;
const CELL = SPAN / 64.0;

// Impulses this frame (fluid.rs): each two vec4s, centre + radius, then
// velocity (m/s) + smoke it adds. Producers, moving lights and moving
// meshes stir the shared field with them.
struct Impulses { count: vec4u, items: array<vec4f, 32> };
@group(1) @binding(5) var<uniform> impulses: Impulses;

fn tank_uv(p: vec3f) -> vec3f { return (p - TANK) / SPAN + 0.5; }
fn world_cell(id: vec3u) -> vec3f { return TANK + (vec3f(id) - 31.5)*CELL; }
fn bounds_weight(uv: vec3f) -> f32 {
    let q = abs(uv - 0.5);
    return 1.0 - smoothstep(0.40, 0.50, max(q.x, max(q.y,q.z)));
}

fn stage_z(pixel: vec2i) -> f32 {
    let hi = vec2i(textureDimensions(stage_depth)) - 1;
    return linear_depth(textureLoad(stage_depth, clamp(pixel, vec2i(0), hi), 0));
}

// Local depth shell. Neighbouring projected depths steer the current
// tangentially to visible moving surfaces. Back faces are not reconstructed.
fn deflect(p: vec3f, v: vec3f) -> vec4f {
    let clip = frame.view_proj * vec4f(p, 1.0);
    let uv = clip.xy / max(clip.w, 0.001) * vec2f(0.5,-0.5) + 0.5;
    if (frame.plume_motion.w <= 0.0 || clip.w <= 0.0 || any(uv<vec2f(0)) || any(uv>vec2f(1))) {
        return vec4f(v,1.0);
    }
    let size = vec2f(textureDimensions(stage_depth));
    let xy = vec2i(uv * size);
    let gap = stage_z(xy) - clip.w;
    if (abs(gap) > 0.19) { return vec4f(v,1.0); }
    let delta = max(vec2i(1), vec2i(size * vec2f(frame.proj[0].x,frame.proj[1].y) * (0.012 / clip.w)));
    let dx = vec2i(delta.x,0);
    let dy = vec2i(0,delta.y);
    let slope = clamp(vec2f(stage_z(xy+dx)-stage_z(xy-dx),stage_z(xy-dy)-stage_z(xy+dy)),vec2f(-0.17),vec2f(0.17));
    let n = normalize(transpose(mat3x3f(frame.view[0].xyz,frame.view[1].xyz,frame.view[2].xyz)) * vec3f(slope,0.048));
    let k = frame.plume_motion.w * (1.0-smoothstep(0.02,0.19,abs(gap)));
    let side = select(-1.0,1.0,gap>=0.0);
    return vec4f(v + n*k*(side*0.16-dot(v,n)), 1.0-k*(1.0-smoothstep(0.0,CELL,abs(gap))));
}

@compute @workgroup_size(4,4,4)
fn advect_plume(@builtin(global_invocation_id) id: vec3u) {
    let p = world_cell(id);
    let dt = frame.plume.y;
    let t = frame.plume.z;
    let q = p - vec3f(0.0,0.94,0.0);
    let m = frame.plume_motion;
    // Nested divergence-free waves and a broad vortex about the sculpture.
    let f = q*4.3 + vec3f(0.57,-0.76,0.34)*t;
    let eddy = sin(f.yzx + cos(f.zxy)) + 0.48*cos(2.34*f.zxy - sin(f.yzx));
    let flow = vec3f(m.x,m.y,0.0) + vec3f(-q.z,0,q.x)*m.z/(0.48+dot(q.xz,q.xz)) + eddy*frame.plume_tint.w*0.42;
    let old = textureLoad(froxels_in,id,0);
    let mid = textureSampleLevel(froxels_in,history_sampler,tank_uv(p-old.xyz*(dt*0.5)),0.0);
    let uv = tank_uv(p-mid.xyz*dt);
    let carried = textureSampleLevel(froxels_in,history_sampler,uv,0.0);
    var vel = mix(carried.xyz,flow,1.0-exp(-dt*3.8));
    var rho = carried.w*exp(-dt/frame.plume_source.w)*bounds_weight(uv);
    if (frame.plume.w > 0.5) { vel = flow; rho = 0.0; }
    let local = p - frame.plume_source.xyz;
    let width = frame.plume_width.x;
    let jet = vec3f(local.x/width,local.y/0.125,local.z/(0.68*width));
    let feed = exp(-dot(jet,jet)*1.8) * (0.28+1.45*value_noise(p*7.0+vec3f(0,-t,0)));
    rho = mix(rho,1.6,1.0-exp(-feed*dt*8.0));
    vel.y += dt * rho * m.y * 0.8;
    for (var i = 0u; i < min(impulses.count.x, 16u); i++) {
        let at = impulses.items[i * 2u];
        let push = impulses.items[i * 2u + 1u];
        let d = p - at.xyz;
        let f = exp(-dot(d, d) / max(at.w * at.w, 1e-4));
        vel = mix(vel, push.xyz, clamp(f * dt * 9.0, 0.0, 1.0));
        rho += push.w * f * dt * 4.0;
    }
    let contact = deflect(p,vel);
    textureStore(froxels_out,id,vec4f(contact.xyz,rho*contact.w));
}

fn cell(p: vec3i) -> vec4f { return textureLoad(froxels_in,clamp(p,vec3i(0),vec3i(63)),0); }
const X = vec3i(1,0,0);
const Y = vec3i(0,1,0);
const Z = vec3i(0,0,1);
@compute @workgroup_size(4,4,4)
fn plume_divergence(@builtin(global_invocation_id) id: vec3u) {
    let p = vec3i(id);
    let div = (cell(p+X).x-cell(p-X).x + cell(p+Y).y-cell(p-Y).y + cell(p+Z).z-cell(p-Z).z)*0.5;
    textureStore(froxels_out,id,vec4f(0,div,0,0));
}
@compute @workgroup_size(4,4,4)
fn plume_pressure(@builtin(global_invocation_id) id: vec3u) {
    let p = vec3i(id);
    let div = cell(p).y;
    let sum = cell(p+X).x+cell(p-X).x + cell(p+Y).x+cell(p-Y).x + cell(p+Z).x+cell(p-Z).x;
    textureStore(froxels_out,id,vec4f((sum-div)/6.0,div,0,0));
}
@compute @workgroup_size(4,4,4)
fn plume_project(@builtin(global_invocation_id) id: vec3u) {
    let p = vec3i(id);
    let v = textureLoad(field,id,0);
    let grad = vec3f(cell(p+X).x-cell(p-X).x,cell(p+Y).x-cell(p-Y).x,cell(p+Z).x-cell(p-Z).x)*0.5;
    textureStore(froxels_out,id,vec4f(v.xyz-grad,v.w));
}

fn plume_density(p: vec3f) -> f32 {
    let uv = tank_uv(p);
    let envelope = bounds_weight(uv);
    if (envelope <= 0.0) { return 0.0; }
    let s = textureSampleLevel(field,history_sampler,uv,0.0);
    if (s.w < 0.003) { return 0.0; }
    // Break up the extinction with the local velocity and transported dye.
    let q = p*11.0 + s.xyz*4.0 + vec3f(3.2,-4.1,2.7)*s.w;
    let fold = dot(sin(q),cos(q.zxy));
    let lace = dot(sin(q.yzx*2.31+fold),cos(q*2.31));
    let wisps = smoothstep(-1.4,1.2,fold+0.48*lace+s.w*0.6);
    return envelope*s.w*frame.plume.x*mix(0.12,1.65,wisps)*smoothstep(0.003,0.11,s.w);
}
