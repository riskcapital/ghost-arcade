/// A spot's light at a point from its cone, gobo and falloff, without its
/// shadow map: dense clouds shadow themselves through the volume instead,
/// smoothly, rather than one-pixel points in a depth map.
fn spot_open(i: u32, world: vec3f) -> vec3f {
    let li = lights[i];
    let to_light = li.pos.xyz - world;
    let d2 = max(dot(to_light, to_light), 1e-4);
    let l = to_light * inverseSqrt(d2);
    let cone = smoothstep(li.dir.w, li.color.w, dot(-l, li.dir.xyz));
    if (cone <= 0.0) { return vec3f(0.0); }
    let lp = li.view_proj * vec4f(world, 1.0);
    return li.color.rgb * cone * gobo(li, lp.xy / lp.w) / d2;
}

struct VolumeSample { shade: vec4f, glow: vec3f, grad: vec3f };

/// Light on a grain of a dense cloud, as matter rather than glow: each key
/// light through the cloud's own transmittance, scattered by a mix of a
/// phase function (thin regions) and a lit surface (where the density
/// gradient is steep, its normal), sky light through the occlusion, and the
/// light glowing neighbours throw.
fn light_matter(p: vec3f, albedo: vec3f, view: vec3f, vs: VolumeSample) -> vec3f {
    let glen = length(vs.grad);
    let n = select(view, -vs.grad / max(glen, 1e-6), glen > 1e-4);
    let surf = field.look2.w * smoothstep(0.01, 0.2, glen * field.vol_min.w);
    var col = vec3f(0.0);
    let lc = min(light_count(), 6u);
    for (var k = 0u; k < lc; k++) {
        let li = spot_open(k, p);
        if (max(li.r, max(li.g, li.b)) <= 0.0) { continue; }
        var tr = vs.shade.x;
        if (k == 1u) { tr = vs.shade.y; } else if (k > 1u) { tr = mix(vs.shade.x, vs.shade.y, 0.5); }
        let l = normalize(lights[k].pos.xyz - p);
        let hg = henyey_greenstein(dot(-l, view), field.look3.x) * 12.566;
        // Thin sheets of grains pass light through: the far side keeps a
        // share, so a sheet's normal flipping across it never blocks out.
        let nl = dot(n, l);
        let resp = mix(hg, max(nl, 0.0) * 1.5 + max(-nl, 0.0) * 0.45 + 0.05, surf) * 0.318;
        col += li * tr * resp;
        if (k == 0u) {
            col += li * tr * field.look3.y * pow(1.0 - abs(dot(n, view)), 3.0) * 0.3;
        }
    }
    let sky = env_diffuse(n) * vs.shade.z * field.look.w;
    return albedo * (col + sky + vs.glow * field.look3.z);
}

fn spark_glow(seed: f32, albedo: vec3f) -> vec3f {
    if (seed >= field.look.x) { return vec3f(0.0); }
    let twinkle = 0.55 + 0.45 * sin(lf(2.3, field.time.z) * field.time.x + seed * 977.0);
    // loopv.w: the palette's brightness too (a palette by age fades the spark out).
    let tint = mix(normalize(albedo + vec3f(1e-3)), albedo, field.loopv.w);
    return tint * field.look.y * twinkle * (1.0 + 1.5 * field.audio.y);
}

