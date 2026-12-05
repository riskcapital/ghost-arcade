/*{
    "DESCRIPTION": "Thousands of warm-white micro fairy lights breathing out of step, the brightest flaring into crisp four-point star glints, on pure black. Lay it over trees, hedges or a whole house.",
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
            "NAME": "density",
            "TYPE": "float",
            "DEFAULT": 0.3,
            "MIN": 0.05,
            "MAX": 1.0,
            "LABEL": "Density"
        },
        {
            "NAME": "twinkleRate",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 2.0,
            "LABEL": "Twinkle"
        },
        {
            "NAME": "starGlint",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Star glints"
        },
        {
            "NAME": "warmthVariance",
            "TYPE": "float",
            "DEFAULT": 0.4,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Colour variety"
        },
        {
            "NAME": "depthFade",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Depth"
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
    float px = 1.0;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    float high = audioHigh * audioReact;
    vec3 col = vec3(0.0);
    for (int layer = 0; layer < 3; layer++) {
        float lf = float(layer);
        float cellPx = mix(14.0, 30.0, lf / 2.0) * res.y / 1080.0;
        vec2 g = gl_FragCoord.xy / cellPx + lf * 17.3;
        vec2 c = floor(g);
        vec2 f = fract(g);
        vec2 h = hash22(c + lf * 9.1);
        if (hash21(c * 1.7 + lf) > density) continue;
        vec2 pos = 0.2 + h * 0.6;
        vec2 d = (f - pos) * cellPx;               /* pixels */
        float r = length(d);
        float phase = h.x * TAU + t * twinkleRate * (0.6 + h.y * 1.8);
        float b = 0.25 + 0.75 * spow(0.5 + 0.5 * sin(phase), 3.0);
        b *= mix(1.0, mix(0.45, 1.0, lf / 2.0), depthFade);
        float sz = mix(0.8, 1.8, h.y) * (res.y / 1080.0) * (lf == 2.0 ? 1.3 : 1.0);
        float dotA = exp(-r * r / (sz * sz)) ;
        float halo = exp(-r / (sz * 5.0)) * 0.12;
        float glint = 0.0;
        if (b > 0.85 && h.x > 0.6) {
            float ln = sz * 14.0 * starGlint * (1.0 + high);
            glint = (exp(-abs(d.y) / (sz * 0.5)) * exp(-abs(d.x) / ln) + exp(-abs(d.x) / (sz * 0.5)) * exp(-abs(d.y) / ln)) * (b - 0.85) * 6.0;
        }
        vec3 tint = mix(pal[2], mix(pal[0], pal[1], h.x), warmthVariance);
        col += tint * (dotA * 1.6 + halo + glint * 0.8) * b * (1.0 + high * 0.6);
    }
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
