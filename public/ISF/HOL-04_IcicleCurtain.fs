/*{
    "DESCRIPTION": "Sculptural icicles hanging from the top edge of the surface: tapered crystal with refracted light inside, a crisp specular rim, and slow drops of light sliding down each one.",
    "CREDIT": "Ghost Arcade Holiday Collection",
    "ISFVSN": "2",
    "CATEGORIES": [
        "Generator",
        "Audio Reactive"
    ],
    "INPUTS": [
        {
            "NAME": "colorMode",
            "TYPE": "long",
            "DEFAULT": 1,
            "VALUES": [
                0,
                1,
                2,
                3,
                4,
                5
            ],
            "LABELS": [
                "Champagne & Tungsten",
                "Nordic Glacier",
                "Classic Heritage",
                "Candlelight & Brass",
                "Midnight Silver",
                "Winter Aurora"
            ],
            "LABEL": "Palette"
        },
        {
            "NAME": "icicleCount",
            "TYPE": "float",
            "DEFAULT": 26.0,
            "MIN": 6.0,
            "MAX": 80.0,
            "LABEL": "Icicles"
        },
        {
            "NAME": "length",
            "TYPE": "float",
            "DEFAULT": 0.45,
            "MIN": 0.1,
            "MAX": 0.95,
            "LABEL": "Length"
        },
        {
            "NAME": "dripSpeed",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 2.0,
            "LABEL": "Light drops"
        },
        {
            "NAME": "refraction",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Refraction"
        },
        {
            "NAME": "frostGlow",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Frost glow"
        },
        {
            "NAME": "speed",
            "TYPE": "float",
            "DEFAULT": 1.0,
            "MIN": 0.0,
            "MAX": 3.0,
            "LABEL": "Speed"
        },
        {
            "NAME": "audioReact",
            "TYPE": "float",
            "DEFAULT": 0.3,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Sound reaction"
        },
        {
            "NAME": "exposure",
            "TYPE": "float",
            "DEFAULT": 1.0,
            "MIN": 0.3,
            "MAX": 2.5,
            "LABEL": "Exposure"
        }
    ]
}*/

#ifdef GL_ES
precision highp float;
#endif

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

float hash21(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
vec2 hash22(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.xx + q.yz) * q.zy);
}
float hash11(float x) { return hash21(vec2(x, x * 1.618 + 0.37)); }
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm4(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.3); a *= 0.5; }
    return v;
}
mat2 rot2(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float spow(float x, float e) { return pow(max(x, 0.0), e); }

/* The pack's six palettes: [0] base, [1] accent, [2] highlight. */
mat3 holidayPalette(int mode) {
    if (mode == 0) return mat3(vec3(1.00, 0.72, 0.38), vec3(1.00, 0.86, 0.60), vec3(1.00, 0.97, 0.90)); /* Champagne & Tungsten */
    if (mode == 2) return mat3(vec3(0.62, 0.05, 0.08), vec3(0.08, 0.36, 0.18), vec3(0.95, 0.78, 0.45)); /* Classic Heritage */
    if (mode == 3) return mat3(vec3(1.00, 0.42, 0.10), vec3(1.00, 0.70, 0.25), vec3(1.00, 0.92, 0.70)); /* Candlelight & Brass */
    if (mode == 4) return mat3(vec3(0.42, 0.46, 0.70), vec3(0.78, 0.82, 0.92), vec3(0.98, 0.99, 1.00)); /* Midnight Silver */
    if (mode == 5) return mat3(vec3(0.10, 0.85, 0.55), vec3(0.15, 0.70, 0.85), vec3(0.62, 0.45, 1.00)); /* Winter Aurora */
    return mat3(vec3(0.25, 0.62, 1.00), vec3(0.62, 0.88, 1.00), vec3(0.94, 0.98, 1.00));                  /* Nordic Glacier */
}

/* Soft shoulder, then a true black floor (projectors throw nothing there). */
vec3 finishColor(vec3 col, float exposureAmt) {
    col = max(col, vec3(0.0)) * exposureAmt;
    col = 1.0 - exp(-col * 1.15);
    float m = max(col.r, max(col.g, col.b));
    return col * smoothstep(0.002, 0.012, m);
}

void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 uv = gl_FragCoord.xy / res;
    float px = 1.5 / res.y;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    float high = audioHigh * audioReact;
    float aspect = res.x / res.y;
    vec3 col = vec3(0.0);
    float down = 1.0 - uv.y;                       /* 0 at the top edge */
    /* Two rows of icicles, offset, so they read as a dense curtain. */
    for (int row = 0; row < 2; row++) {
        float fr = float(row);
        float n = icicleCount * (fr == 0.0 ? 1.0 : 1.37);
        float x = uv.x * n + fr * 0.5;
        float id = floor(x);
        float fx = fract(x) - 0.5;
        float r1 = hash11(id + fr * 91.0), r2 = hash11(id * 3.7 + fr * 17.0);
        float len = length * mix(0.35, 1.0, r1) * (fr == 0.0 ? 1.0 : 0.7);
        float baseW = mix(0.28, 0.46, r2);
        /* Taper to a point, with a slight ripple in the profile. */
        float prog = clamp(down / max(len, 0.01), 0.0, 1.0);
        float w = baseW * spow(1.0 - prog, 1.4) * (1.0 + 0.08 * sin(down * 90.0 + id));
        float cellPx = px * n / aspect;
        float edge = abs(fx) - w;
        float body = (1.0 - smoothstep(-cellPx, cellPx, edge)) * step(down, len);
        if (body <= 0.0) continue;
        float xn = fx / max(w, 1e-3);              /* -1..1 across */
        /* Refraction inside: bands of light bent through the crystal. */
        float inner = 0.5 + 0.5 * sin(xn * 3.0 + down * 40.0 * (0.6 + r1) + t * 0.3);
        inner = mix(0.35, inner, refraction);
        float rim = spow(abs(xn), 6.0);
        /* Drops of light sliding down. */
        float drop = fract(t * dripSpeed * (0.25 + 0.4 * r2) + r1);
        float dd = abs(prog - drop);
        float glint = exp(-dd * dd * 600.0) * (1.0 - prog * 0.4) * (1.0 + high * 2.0);
        float fade = mix(1.0, 0.35, prog);
        vec3 ice = mix(pal[0] * 0.35, pal[1], inner) * fade;
        col = max(col, (ice * 0.6 + pal[2] * rim * 0.9 + pal[2] * glint * 1.8) * body * (fr == 0.0 ? 1.0 : 0.55));
    }
    /* Frost along the top edge. */
    float frost = exp(-down * 28.0) * frostGlow * (0.6 + 0.4 * vnoise(vec2(uv.x * 120.0, t * 0.2)));
    col += pal[1] * frost * 0.6;
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
