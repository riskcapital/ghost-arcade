/*{
    "DESCRIPTION": "A minimal brass sunburst rising over a low winter horizon: geometric rays turning slowly, a warm disc on the horizon line, and a deep indigo dusk above. Carries the pack from November through February.",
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
            "DEFAULT": 0,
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
            "NAME": "rayCount",
            "TYPE": "float",
            "DEFAULT": 24.0,
            "MIN": 8.0,
            "MAX": 64.0,
            "LABEL": "Rays"
        },
        {
            "NAME": "horizonHeight",
            "TYPE": "float",
            "DEFAULT": 0.32,
            "MIN": 0.1,
            "MAX": 0.7,
            "LABEL": "Horizon"
        },
        {
            "NAME": "brassSheen",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Brass sheen"
        },
        {
            "NAME": "rotation",
            "TYPE": "float",
            "DEFAULT": 0.1,
            "MIN": -1.0,
            "MAX": 1.0,
            "LABEL": "Turn"
        },
        {
            "NAME": "atmosphere",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Dusk sky"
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
    float aspect = res.x / res.y;
    float px = 1.5 / res.y;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    vec2 c = vec2(0.5 * aspect, horizonHeight);
    vec2 p = vec2(uv.x * aspect, uv.y) - c;
    float r = length(p);
    float a = atan(p.y, p.x) + t * rotation * 0.05;
    vec3 col = vec3(0.0);
    float above = smoothstep(-px, px, p.y);
    /* Dusk: deep indigo high up, a faint warm band at the horizon. */
    float sky = atmosphere * above;
    col += mix(pal[0] * 0.12, vec3(0.02, 0.025, 0.08), smoothstep(0.0, 0.6, p.y)) * sky * 0.8;
    /* Rays: alternating wedges, crisp-edged, brass. */
    float s = a / TAU * rayCount;
    float f = fract(s);
    float aa = fwidth(s) * 1.5;
    float wedge = smoothstep(0.5 - aa, 0.5 + aa, f) * (1.0 - smoothstep(1.0 - aa, 1.0, f));
    float fall = exp(-r * 1.8) * smoothstep(0.1, 0.16, r);
    float sheen = 0.6 + 0.4 * spow(0.5 + 0.5 * cos(a * 2.0 - t * 0.2), 4.0) * brassSheen;
    col += mix(pal[0], pal[1], 0.5) * wedge * fall * sheen * above * 0.7;
    /* The sun disc sitting on the horizon. */
    float disc = smoothstep(0.12 + px, 0.12 - px, r) * above;
    col += mix(pal[1], pal[2], 1.0 - r / 0.12) * disc * (1.0 + audioBass * audioReact * 0.4);
    col += pal[1] * exp(-r / 0.08) * 0.3 * above;
    /* Horizon line. */
    col += pal[1] * exp(-abs(p.y) / (px * 1.5)) * 0.5 * smoothstep(0.9 * aspect, 0.0, abs(p.x));
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
