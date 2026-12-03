/*{
    "DESCRIPTION": "Woven winter tartan in soft brushed wool: overlapping setts with a twill weave you can see up close, lit by a slow grazing spotlight so it reads as cloth, not a print.",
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
            "DEFAULT": 2,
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
            "NAME": "plaidScale",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.1,
            "MAX": 1.0,
            "LABEL": "Pattern size"
        },
        {
            "NAME": "threadDetail",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Weave"
        },
        {
            "NAME": "spotSweep",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Spotlight"
        },
        {
            "NAME": "fabricSoftness",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Softness"
        },
        {
            "NAME": "tilt",
            "TYPE": "float",
            "DEFAULT": 0.0,
            "MIN": -0.8,
            "MAX": 0.8,
            "LABEL": "Angle"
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

/* A sett: bands of colour along one axis, from the palette. */
vec3 sett(float x, mat3 pal) {
    float f = fract(x);
    vec3 c = pal[0] * 0.55;
    if (f < 0.32) c = pal[1] * 0.55;
    if (abs(f - 0.16) < 0.02) c = pal[2] * 0.8;
    if (abs(f - 0.55) < 0.12) c = pal[0] * 0.3;
    if (abs(f - 0.82) < 0.025) c = pal[2] * 0.6;
    return c;
}
void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    vec2 p = rot2(tilt) * uv * mix(1.0, 4.0, plaidScale);
    vec3 warp = sett(p.x, pal);
    vec3 weft = sett(p.y, pal);
    /* Twill: warp and weft alternate in a diagonal step pattern. */
    float threads = mix(60.0, 140.0, threadDetail);
    vec2 tp = p * threads;
    float twill = step(0.5, fract((floor(tp.x) + floor(tp.y)) * 0.25));
    vec3 cloth = mix(warp, weft, mix(0.5, twill, threadDetail));
    /* Thread shading: each thread rounded, soft fibres. */
    vec2 ft = fract(tp) - 0.5;
    float round = 1.0 - mix(0.35, 0.15, fabricSoftness) * dot(ft, ft) * 4.0;
    float fuzz = 0.9 + 0.1 * vnoise(gl_FragCoord.xy * 0.8);
    cloth *= round * fuzz;
    /* Grazing spotlight drifting across. */
    vec2 sc = vec2(sin(t * 0.17) * 0.6, cos(t * 0.13) * 0.25);
    float spot = mix(1.0, 0.35 + 1.1 * exp(-dot(uv - sc, uv - sc) * 2.2), spotSweep);
    vec3 col = cloth * spot * (1.0 + audioBass * audioReact * 0.3);
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
