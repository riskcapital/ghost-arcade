// Brick Tide: a wall of beveled bricks ripples like water and parts around
// a rolling sphere (field.wgsl).
// Controls, in manifest order: 0 columns, 1 rows, 2 wave, 3 push, 4 glow color, 5 audio.

fn block(index: u32) -> Block {
    let columns = max(u32(param(0u)), 1u);
    let rows = max(u32(param(1u)), 1u);
    let c = index % columns;
    let r = index / columns;
    let brick = vec2f(3.2 / f32(columns), 2.0 / f32(rows));
    // Running bond: every other row shifts half a brick.
    let shift = select(0.0, 0.5, r % 2u == 1u);
    let x = (f32(c) + shift - f32(columns) * 0.5) * brick.x;
    let y = 0.05 + (f32(r) + 0.5) * brick.y;
    var center = vec3f(x, y, 0.0);
    let bass = u.audio.y * param(5u);
    let wave = sin(x * 2.4 - u.phase * 1.7) * cos(y * 1.9 + u.phase) * param(2u) * (1.0 + bass);
    center.z += wave * 0.18;
    // Bricks the sphere reaches are pushed out along its surface normal.
    let d = apparitionField(center, u.core);
    let inside = clamp(-d / 0.3 + 0.6, 0.0, 1.0);
    center += fieldNormal(center) * inside * param(3u) * 0.35;
    let tilt = vec3f(wave * 0.6 + inside * 1.1 * hashU(index), inside * hashU(index + 9u), 0.0);
    let size = vec3f(brick.x * 0.94, brick.y * 0.9, 0.12);
    let glow = paramColor(4u) * (inside * (0.5 + kick())) ;
    return Block(center, size, tilt, glow);
}
