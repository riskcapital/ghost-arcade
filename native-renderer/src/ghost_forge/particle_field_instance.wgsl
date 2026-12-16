// A mesh or wire shape on a particle: tumbling about its own axis at a
// rate set by its seed, stretched along its velocity, sized by the
// particle. `back` seconds ago gives last frame's pose (for motion).

fn rotate3(v: vec3f, axis: vec3f, angle: f32) -> vec3f {
    let c = cos(angle);
    let s = sin(angle);
    return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

struct Pose { center: vec3f, axis: vec3f, angle: f32, stretch: vec3f, amount: f32 };

fn instance_pose(i: u32, back: f32) -> Pose {
    let seed = rnd(i * 7919u + 13u);
    let s = seed_u(seed);
    let vv = vel[i];
    var pose: Pose;
    pose.center = pos[i].xyz - vv.xyz * back;
    pose.axis = normalize(vec3f(rnd(s ^ 11u), rnd(s ^ 23u), rnd(s ^ 37u)) - 0.5 + vec3f(1e-3));
    pose.angle = seed * 6.2831853 + (vv.w - back) * field.mesh.w * (0.4 + seed);
    let speed = length(vv.xyz);
    pose.stretch = vv.xyz / max(speed, 1e-4);
    pose.amount = field.mesh2.y * min(speed, 4.0) * 0.25;
    return pose;
}

fn pose_point(pose: Pose, local: vec3f, size: f32) -> vec3f {
    var q = rotate3(local, pose.axis, pose.angle);
    q += pose.stretch * dot(q, pose.stretch) * pose.amount;
    return pose.center + q * size;
}

fn pose_normal(pose: Pose, n: vec3f) -> vec3f {
    return rotate3(n, pose.axis, pose.angle);
}
