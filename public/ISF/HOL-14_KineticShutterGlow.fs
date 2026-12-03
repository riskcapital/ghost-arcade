/*{
    "DESCRIPTION": "Architectural louvres breathing open in travelling waves, revealing a warm glowing holiday interior behind them, with soft shafts of light spilling out between the slats.",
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
            "NAME": "slatCount",
            "TYPE": "float",
            "DEFAULT": 18.0,
            "MIN": 4.0,
            "MAX": 48.0,
            "LABEL": "Slats"
        },
        {
            "NAME": "orientation",
            "TYPE": "long",
            "DEFAULT": 0,
            "VALUES": [
                0,
                1
            ],
            "LABELS": [
                "Horizontal",
                "Vertical"
            ],
            "LABEL": "Orientation"
        },
        {
            "NAME": "openAmount",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Open"
        },
        {
            "NAME": "waveSpeed",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 2.0,
            "LABEL": "Wave"
        },
        {
            "NAME": "shaftGlow",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Light shafts"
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
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    bool vert = int(orientation) == 1;
    float along = vert ? uv.x : uv.y;
    float across = vert ? uv.y : uv.x;
    float n = slatCount;
    float s = along * n;
    float id = floor(s);
    float f = fract(s);
    /* How open this slat is: a wave travelling across the slats. */
    float wave = 0.5 + 0.5 * sin(id * 0.45 - t * waveSpeed * 1.6 + across * 1.5);
    float open = clamp(openAmount * (0.35 + 0.65 * wave) * (1.0 + 0.4 * audioBass * audioReact), 0.0, 1.0);
    /* A slat turning on its axis leaves a gap of open*0.9 of its pitch. */
    float gap = open * 0.9;
    float slatHalf = (1.0 - gap) * 0.5;
    float dist = abs(f - 0.5);
    float px = (vert ? 1.0 / res.x : 1.0 / res.y) * n * 1.5;
    float slat = smoothstep(slatHalf + px, slatHalf - px, dist);
    /* The interior: warm, with soft bokeh lights. */
    vec2 iuv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float room = 0.55 + 0.45 * exp(-dot(iuv, iuv) * 1.4);
    float bokeh = 0.0;
    for (int i = 0; i < 9; i++) {
        float fi = float(i);
        vec2 c = (hash22(vec2(fi, 3.0)) - 0.5) * vec2(1.6, 0.9);
        bokeh += exp(-dot(iuv - c, iuv - c) / 0.008) * (0.6 + 0.4 * sin(t * 0.7 + fi));
    }
    vec3 interior = (pal[0] * room * 0.9 + pal[1] * bokeh * 0.6);
    /* Slat faces: dark, with a lit edge facing the light. */
    float edgeLit = smoothstep(slatHalf - 0.12, slatHalf, dist) * slat * open;
    vec3 col = interior * (1.0 - slat) + pal[2] * edgeLit * 0.35;
    /* Light shafts spilling out through the gaps. */
    float shaft = (1.0 - slat) * shaftGlow * 0.25 * (0.6 + 0.4 * vnoise(vec2(across * 6.0 - t * 0.3, id)));
    col += pal[0] * shaft;
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
