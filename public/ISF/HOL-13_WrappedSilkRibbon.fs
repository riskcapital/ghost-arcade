/*{
    "DESCRIPTION": "A satin ribbon wrapping the surface like a gift: woven bands with soft moving sheen and fine gold selvedge, drawing out from the edges to cross in the middle. Animate Wrap to tie it.",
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
            "NAME": "ribbonWidth",
            "TYPE": "float",
            "DEFAULT": 0.22,
            "MIN": 0.05,
            "MAX": 0.5,
            "LABEL": "Width"
        },
        {
            "NAME": "goldTrim",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Gold edge"
        },
        {
            "NAME": "wrapProgress",
            "TYPE": "float",
            "DEFAULT": 1.0,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Wrap"
        },
        {
            "NAME": "sheenAngle",
            "TYPE": "float",
            "DEFAULT": 0.3,
            "MIN": -1.0,
            "MAX": 1.0,
            "LABEL": "Sheen angle"
        },
        {
            "NAME": "crossMode",
            "TYPE": "long",
            "DEFAULT": 0,
            "VALUES": [
                0,
                1,
                2,
                3
            ],
            "LABELS": [
                "Cross",
                "Vertical",
                "Horizontal",
                "Diagonal"
            ],
            "LABEL": "Wrap"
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

/* One band across the surface: u along it, v across (-1..1 inside). */
vec4 band(vec2 p, vec2 dir, float halfW, float progress, float t, float px) {
    vec2 n = vec2(-dir.y, dir.x);
    float u = dot(p, dir);
    float v = dot(p, n) / halfW;
    /* It draws in from both ends towards the middle. */
    float reach = mix(0.0, 2.5, progress);
    float inLen = smoothstep(reach + px * 3.0, reach - px * 3.0, 1.25 - abs(u) * 0.5 + (2.5 - reach) * 0.0);
    inLen = step(1.25 - reach * 0.5, abs(u) * 0.5 + 0.0001) * 0.0 + smoothstep(-px * 3.0, px * 3.0, reach - (1.25 - abs(u) * 0.5) * 2.0);
    float inside = smoothstep(1.0 + px * 2.0 / halfW, 1.0 - px * 2.0 / halfW, abs(v)) * inLen;
    /* Satin: a broad highlight that rolls across the band, plus fine weave. */
    float roll = 0.5 + 0.5 * cos(v * 2.4 + 0.6);
    float sheen = spow(0.5 + 0.5 * sin(u * 2.2 - t * 0.6 + v * sheenAngle * 3.0), 6.0);
    float weave = 0.92 + 0.08 * sin(gl_FragCoord.x * 1.7 + gl_FragCoord.y * 1.7);
    float trim = smoothstep(0.84, 0.9, abs(v)) * smoothstep(1.0, 0.95, abs(v));
    return vec4(roll * weave, sheen, trim, inside);
}
void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 p = (gl_FragCoord.xy - 0.5 * res) / (0.5 * res.y);
    float px = 2.0 / res.y;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    float halfW = ribbonWidth * 0.5;
    int mode = int(crossMode);
    vec2 d1 = mode == 3 ? normalize(vec2(1.0, 1.0)) : vec2(1.0, 0.0);
    vec2 d2 = mode == 3 ? normalize(vec2(-1.0, 1.0)) : vec2(0.0, 1.0);
    vec4 a = (mode == 1) ? vec4(0.0) : band(p, d1, halfW, wrapProgress, t, px);
    vec4 b = (mode == 2) ? vec4(0.0) : band(p, d2, halfW, wrapProgress, t, px);
    vec3 col = vec3(0.0);
    /* The vertical band crosses over the horizontal one. */
    vec4 top = b.w > 0.01 ? b : a;
    float cov = max(a.w, b.w);
    float under = (b.w > 0.01 && a.w > 0.01) ? 0.75 : 1.0;          /* shadow where they cross */
    vec3 satin = pal[0] * (0.35 + 0.65 * top.x) * under + pal[2] * top.y * 0.6 * (1.0 + audioHigh * audioReact);
    vec3 gold = mix(pal[1], vec3(1.0, 0.85, 0.5), 0.6) * (0.7 + 0.6 * top.y);
    col = mix(satin, gold, top.z * goldTrim) * cov;
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
