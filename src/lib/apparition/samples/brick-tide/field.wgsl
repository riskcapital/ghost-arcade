// A sphere that rolls through the wall on the beat. Bricks inside it are
// pushed out along the field's normal.
fn apparitionField(v: vec3f, core: vec4f) -> f32 {
    let x = sin(u.phase * 0.5) * 1.6;
    let center = vec3f(x, 1.0, 0.0);
    return length(v - center) - (0.35 + 0.25 * kick());
}
