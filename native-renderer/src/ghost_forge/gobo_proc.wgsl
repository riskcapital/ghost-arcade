// Living Procedural Animated Gobo Generator (10 loop-aware theatrical & cinema gobos).
// Bound by `gobo.rs` when rendering into any slot of `GoboAtlas` (512^2 Rgba16Float).

struct ProcGoboUniforms {
    // x: kind (0..9), y: phase/time (radians when looping, seconds when live),
    // z: scale, w: loop_period (0 = live)
    params0: vec4f,
    // x: contrast, y: color_mix, z: speed, w: reserved
    params1: vec4f,
    tint_a: vec4f,
    tint_b: vec4f,
};

@group(0) @binding(0) var<uniform> pg: ProcGoboUniforms;

struct Out {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
};

const PI: f32 = 3.14159265;
const TAU: f32 = 6.28318530;

@vertex
fn vs(@builtin(vertex_index) v: u32) -> Out {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: Out;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    out.uv = vec2f(p.x, 1.0 - p.y);
    return out;
}

fn hash21(p: vec2f) -> f32 {
    let h = dot(p, vec2f(127.1, 311.7));
    return fract(sin(h) * 43758.5453123);
}

fn hash22(p: vec2f) -> vec2f {
    let h = vec2f(dot(p, vec2f(127.1, 311.7)), dot(p, vec2f(269.5, 183.3)));
    return fract(sin(h) * 43758.5453123);
}

fn vnoise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(hash21(i), hash21(i + vec2f(1.0, 0.0)), u.x),
        mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), u.x),
        u.y,
    );
}

fn fbm2(p: vec2f) -> f32 {
    var s = 0.0;
    var a = 0.5;
    var q = p;
    for (var i = 0; i < 4; i++) {
        s += a * vnoise(q);
        q = mat2x2f(1.6, 1.2, -1.2, 1.6) * q + vec2f(3.1, 5.7);
        a *= 0.5;
    }
    return s;
}

fn voronoi_caustic(p: vec2f, phase: f32) -> f32 {
    let n = floor(p);
    let f = fract(p);
    var md1 = 8.0;
    var md2 = 8.0;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let g = vec2f(f32(x), f32(y));
            let o = hash22(n + g);
            let anim = 0.5 + 0.42 * sin(phase + TAU * o);
            let d = length(g + anim - f);
            if (d < md1) {
                md2 = md1;
                md1 = d;
            } else if (d < md2) {
                md2 = d;
            }
        }
    }
    return clamp(1.0 - smoothstep(0.0, 0.24, md2 - md1), 0.0, 1.0);
}

fn spectrum_rgb(t: f32) -> vec3f {
    let c = vec3f(0.5) + vec3f(0.5) * cos(TAU * (t + vec3f(0.0, 0.33, 0.67)));
    return c * c;
}

@fragment
fn fs(in: Out) -> @location(0) vec4f {
    let kind = u32(pg.params0.x + 0.5);
    let raw_t = pg.params0.y;
    let scale = max(pg.params0.z, 0.2);
    let period = pg.params0.w;
    let contrast = clamp(pg.params1.x, 0.2, 3.0);
    let color_mix = clamp(pg.params1.y, 0.0, 1.0);
    let speed = pg.params1.z;

    // Exact loop closure when period > 0: harmonic orbit in noise/phase space.
    var phase = raw_t * speed;
    var drift = vec2f(phase * 0.35, phase * 0.18);
    if (period > 0.0) {
        let cycles = max(round(abs(speed) * period), 1.0);
        let ang = TAU * fract(raw_t / period) * cycles * select(-1.0, 1.0, speed >= 0.0);
        phase = ang;
        drift = vec2f(cos(ang), sin(ang)) * 0.65;
    }

    let p = (in.uv - 0.5) * 2.0;
    let r = length(p);
    let ang = atan2(p.y, p.x);
    var rgb = vec3f(1.0);

    if (kind == 0u) {
        // 0: Storm Clouds (layered drifting fBm cloud openings)
        let n1 = fbm2(p * 2.4 * scale + drift);
        let n2 = fbm2(p * 4.8 * scale - drift * 1.4 + vec2f(n1 * 1.4));
        let open = smoothstep(0.38, 0.68, n1 * 0.6 + n2 * 0.4);
        rgb = mix(pg.tint_b.rgb * 0.15, pg.tint_a.rgb, pow(open, contrast));
    } else if (kind == 1u) {
        // 1: Water Caustics (dual-layer undulating Voronoi caustic web)
        let c1 = voronoi_caustic(p * 3.2 * scale, phase);
        let c2 = voronoi_caustic(p * 4.5 * scale + vec2f(3.7, 1.9), -phase * 1.0);
        let web = pow(clamp(c1 * 0.75 + c2 * 0.65, 0.0, 1.4), contrast);
        let disp = vec3f(
            voronoi_caustic((p + vec2f(0.012, 0.0)) * 3.2 * scale, phase),
            c1,
            voronoi_caustic((p - vec2f(0.012, 0.0)) * 3.2 * scale, phase),
        );
        rgb = mix(vec3f(web), disp * 1.25, color_mix * 0.6) * pg.tint_a.rgb;
    } else if (kind == 2u) {
        // 2: Forest Canopy (swaying dappled leaf openings)
        let sway = vec2f(sin(phase + p.y * 2.5), cos(phase * 1.0 + p.x * 2.0)) * 0.12;
        let q = (p + sway) * 3.4 * scale;
        let leaves = fbm2(q) * 0.65 + vnoise(q * 2.8) * 0.35;
        let dapple = smoothstep(0.46, 0.64, leaves);
        rgb = mix(pg.tint_b.rgb * 0.08, pg.tint_a.rgb, pow(dapple, contrast));
    } else if (kind == 3u) {
        // 3: Venetian Blinds (crisp architectural slats with gentle tilt/sway)
        let tilt = 0.08 * sin(phase);
        let y = (p.y * cos(tilt) + p.x * sin(tilt)) * 6.0 * scale;
        let slat = fract(y);
        let open = 0.42 + 0.18 * sin(phase);
        let mask = smoothstep(0.03, 0.08, slat) * (1.0 - smoothstep(open - 0.05, open, slat));
        rgb = pg.tint_a.rgb * mask;
    } else if (kind == 4u) {
        // 4: Cathedral Rose (colored stained-glass radial rosette mosaic)
        let petals = 12.0;
        let sector = fract((ang / TAU + 0.5) * petals);
        let lead_ang = min(sector, 1.0 - sector);
        let ring = fract(r * 4.5 * scale);
        let lead_rad = min(ring, 1.0 - ring);
        let lead = smoothstep(0.04, 0.09, lead_ang) * smoothstep(0.04, 0.09, lead_rad);
        let cell_id = floor((ang / TAU + 0.5) * petals) * 0.0833 + floor(r * 4.5 * scale) * 0.21;
        let jewel = mix(pg.tint_a.rgb, spectrum_rgb(cell_id + phase / TAU * 0.25), max(color_mix, 0.65));
        let frame_mask = 1.0 - smoothstep(0.92, 0.98, r);
        rgb = jewel * lead * frame_mask * (0.65 + 0.55 * (1.0 - r));
    } else if (kind == 5u) {
        // 5: Prism Fan (rotating spectral rainbow blades)
        let rot = ang + phase;
        let blades = 0.5 + 0.5 * cos(rot * 6.0 * max(round(scale), 1.0));
        let sharp = pow(blades, 2.0 * contrast);
        let spec = spectrum_rgb(rot / TAU + r * 0.35);
        rgb = mix(pg.tint_a.rgb, spec, max(color_mix, 0.8)) * sharp * (1.0 - smoothstep(0.85, 1.0, r));
    } else if (kind == 6u) {
        // 6: Laser Grid (razor-sharp geometric slits for volumetric haze cutting)
        let rot = phase * 0.25;
        let cs = cos(rot);
        let sn = sin(rot);
        let q = vec2f(p.x * cs - p.y * sn, p.x * sn + p.y * cs) * 4.0 * scale;
        let gx = 1.0 - smoothstep(0.04, 0.09, abs(fract(q.x) - 0.5));
        let gy = 1.0 - smoothstep(0.04, 0.09, abs(fract(q.y) - 0.5));
        let beam = max(gx, gy);
        rgb = mix(pg.tint_a.rgb, pg.tint_b.rgb, gy * color_mix) * beam * 1.4;
    } else if (kind == 7u) {
        // 7: Rain Window (running vertical raindrop trails on glass)
        let cols = floor((p.x + 1.0) * 14.0 * scale);
        let col_seed = hash21(vec2f(cols, 13.7));
        let drop_y = fract(p.y * 2.5 * scale + phase / TAU * (1.0 + floor(col_seed * 2.0)) + col_seed * 7.0);
        let col_x = abs(fract((p.x + 1.0) * 14.0 * scale) - 0.5);
        let head = 1.0 - smoothstep(0.08, 0.28, length(vec2f(col_x * 2.2, (drop_y - 0.12) * 3.5)));
        let trail = (1.0 - smoothstep(0.04, 0.14, col_x)) * smoothstep(0.85, 0.15, drop_y) * 0.45;
        let mist = 0.25 + 0.15 * vnoise(p * 12.0 * scale);
        rgb = pg.tint_a.rgb * clamp(mist + head * 1.1 + trail, 0.0, 1.5);
    } else if (kind == 8u) {
        // 8: Architectural Arches (colonnade shadow ribs)
        let x = fract((p.x * 0.5 + 0.5) * 3.0 * scale + phase / TAU * 0.25);
        let col = smoothstep(0.14, 0.19, x) * (1.0 - smoothstep(0.81, 0.86, x));
        let arch_c = vec2f(x - 0.5, max(p.y - 0.15, 0.0));
        let arch = 1.0 - smoothstep(0.32, 0.36, length(arch_c));
        let window_open = select(col, arch, p.y > 0.15) * step(-0.75, p.y);
        rgb = pg.tint_a.rgb * window_open;
    } else {
        // 9: Breakup Foliage / Organic Cinema Grit
        let n = fbm2(p * 5.2 * scale + drift * 0.5) * 0.65 + vnoise(p * 14.0 * scale - drift) * 0.35;
        let cut = smoothstep(0.36, 0.66, n);
        rgb = mix(pg.tint_b.rgb * 0.1, pg.tint_a.rgb, pow(cut, contrast));
    }

    // Soft circular gobo gate vignette so square edges never clip inside a round spot lens.
    let gate = 1.0 - smoothstep(0.92, 1.0, r);
    return vec4f(max(rgb * gate, vec3f(0.0)), 1.0);
}
