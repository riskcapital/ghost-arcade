struct GroomParams {
    model: mat4x4f,
    counts: vec4u, // guides, triangles, children, outward groom
    motion: vec4f, // time, dt, loop period, stiffness
    shape: vec4f,  // length, thickness, taper, clump
    wind: vec4f,   // gravity, curl, wind, frequency
    root: vec4f,   // pigment and roughness
    tip: vec4f,    // tint and cuticle tilt
    bio_wave: vec4f,  // glow_wave, glow_speed, glow_freq, pad
    bio_color: vec4f, // bioluminescent wave linear rgb
};
struct HairPoint { p: vec4f, prev: vec4f, velocity: vec4f };
struct Guide {
    normal: vec4f, comb: vec4f, dye: vec4f, oldComb: vec4f,
    points: array<HairPoint,13>,
};
fn strandRand(k:u32) -> f32 {
    var x = (k ^ (k >> 16u)) * 0x7feb352du;
    x = (x ^ (x >> 15u)) * 0x846ca68bu;
    return f32((x ^ (x >> 16u)) >> 8u) * (1./16777216.);
}
fn unitOr(a:vec3f, b:vec3f) -> vec3f {
    let d = dot(a,a);
    return select(b, a * inverseSqrt(max(1e-12,d)), d > 1e-12);
}
