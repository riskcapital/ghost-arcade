// Halo Choir: foil ribbons rooted on the glass core spiral outward, and a
// ring of mirror shards drifts around them.
// Controls, in manifest order: 0 twist, 1 reach, 2 thickness, 3 foil,
// 4 filament color, 5 audio, 6 strands, 7 shards.

const HUB = vec3f(0.0, 0.8, 0.0);
const GOLDEN = 2.39996323;

fn weave(strip: u32, t: f32) -> Strand {
    let n = max(f32(u.stripCount), 1.0);
    let k = f32(strip);
    // Roots spread evenly over a sphere, then settle onto the glass surface.
    let y0 = ((k + 0.5) / n) * 2.0 - 1.0;
    let ring = sqrt(max(0.0, 1.0 - y0 * y0));
    let a0 = k * GOLDEN;
    let seed = HUB + vec3f(cos(a0) * ring, y0, sin(a0) * ring) * 0.62;
    let root = select(seed, anchorToField(seed), u.core.x > 0.0);
    let out = normalize(root - HUB + vec3f(0.0, 1e-4, 0.0));
    let bass = u.audio.y * param(5u);
    let reach = t * param(1u) * (0.55 + 0.6 * hashU(strip));
    var p = root + out * reach;
    // Spiral about the hub, faster at the tips, and breathe with the bass.
    let swirl = param(0u) * t * t * (0.5 + hashU(strip + 7u)) + u.phase * 0.3;
    p = HUB + rotY(p - HUB, swirl);
    p += curl3(p * 1.6 + vec3f(0.0, u.phase * 0.2, 0.0)) * 0.07 * t * (1.0 + bass + u.strain);
    p.y -= 0.22 * t * t;
    let taper = 1.0 - 0.8 * t;
    let radius = param(2u) * 0.001 * taper * (1.0 + 0.5 * kick() * param(5u));
    let travel = fract(u.phase * 0.25 + hashU(strip + 3u));
    let pulse = exp(-abs(t - travel) * 22.0);
    let glow = paramColor(4u) * (0.06 + pulse * (0.7 + bass));
    return Strand(p, radius, glow, param(3u));
}

fn block(index: u32) -> Block {
    let k = f32(index);
    let a = k * GOLDEN + u.phase * 0.18 * (0.6 + hashU(index));
    let r = 1.0 + 0.35 * hashU(index + 11u);
    let y = HUB.y + (hashU(index + 5u) - 0.5) * 1.1 + 0.05 * sin(u.time + k);
    let size = vec3f(0.07, 0.07, 0.005) * (0.6 + 0.8 * hashU(index + 2u)) * (1.0 + 0.4 * kick() * param(5u));
    let spin = vec3f(u.phase * 0.6 + k, a + 1.2, k * 0.37);
    return Block(vec3f(cos(a) * r, y, sin(a) * r), size, spin, paramColor(4u) * 0.03);
}
