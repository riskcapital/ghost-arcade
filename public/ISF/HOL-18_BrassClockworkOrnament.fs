/*{
    "DESCRIPTION": "An engraved brass astrolabe: interlocking rings with fine tick engraving and gear teeth turning at their own speeds, brushed metal catching a warm rim of light. Inspired by luxury holiday windows.",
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
            "NAME": "ringCount",
            "TYPE": "float",
            "DEFAULT": 5.0,
            "MIN": 2.0,
            "MAX": 8.0,
            "LABEL": "Rings"
        },
        {
            "NAME": "gearSpeed",
            "TYPE": "float",
            "DEFAULT": 0.4,
            "MIN": 0.0,
            "MAX": 2.0,
            "LABEL": "Turn speed"
        },
        {
            "NAME": "metallicSheen",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Sheen"
        },
        {
            "NAME": "engravingDetail",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Engraving"
        },
        {
            "NAME": "warmRim",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Warm rim"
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
    vec2 p = (gl_FragCoord.xy - 0.5 * res) / (0.5 * res.y);
    float px = 2.0 / res.y;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    float r = length(p);
    float a = atan(p.y, p.x);
    vec3 col = vec3(0.0);
    float n = ringCount;
    for (int i = 0; i < 8; i++) {
        float fi = float(i);
        if (fi >= n) break;
        float r0 = 0.18 + fi * (0.78 / n);
        float r1 = r0 + 0.78 / n * 0.62;
        float inRing = smoothstep(r0 - px, r0 + px, r) * smoothstep(r1 + px, r1 - px, r);
        if (inRing <= 0.0) continue;
        float dir = mod(fi, 2.0) == 0.0 ? 1.0 : -1.0;
        float ang = a + dir * t * gearSpeed * (0.15 + 0.1 * hash11(fi)) * (1.0 + audioBass * audioReact);
        float v = (r - r0) / (r1 - r0);                       /* 0..1 across the ring */
        /* Brushed metal: circular grain plus a sweeping highlight. */
        float grain = 0.8 + 0.2 * vnoise(vec2(ang * 40.0, r * 300.0));
        float sheen = spow(0.5 + 0.5 * cos(a - 0.9), 8.0) * metallicSheen;
        float bevel = 0.6 + 0.4 * cos((v - 0.5) * PI);
        /* Engraving: tick marks on the outer band, numerals as fine dashes. */
        float ticks = 60.0 + fi * 24.0;
        float tk = abs(fract(ang / TAU * ticks) - 0.5);
        float engrave = (1.0 - smoothstep(0.08, 0.16, tk)) * smoothstep(0.62, 0.7, v) * engravingDetail;
        float major = (1.0 - smoothstep(0.03, 0.07, abs(fract(ang / TAU * 12.0) - 0.5))) * smoothstep(0.45, 0.55, v);
        /* Gear teeth on alternate rings' outer edge. */
        float teeth = 0.0;
        if (mod(fi, 2.0) == 1.0) {
            float tooth = step(0.5, fract(ang / TAU * (40.0 + fi * 8.0)));
            teeth = tooth * smoothstep(0.85, 0.9, v);
        }
        float cut = max(engrave, major * engravingDetail) ;
        vec3 brass = mix(pal[0], pal[1], 0.5) * grain * bevel * (0.55 - cut * 0.45) + pal[2] * sheen * 0.6;
        brass *= 1.0 - teeth * 0.6;
        col = max(col, brass * inRing);
    }
    /* Warm rim light on the outer edge. */
    float outer = 0.96;
    col += pal[1] * exp(-abs(r - outer) / 0.01) * warmRim * 0.4;
    /* Hub. */
    col += mix(pal[0], pal[2], 0.4) * smoothstep(0.08 + px, 0.08 - px, r) * 0.6;
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
