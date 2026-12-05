/*{
    "DESCRIPTION": "Translucent silk curtains drifting in slow motion, shot through with gold leaf that catches the light as the folds turn. The refined between-songs ambient look for homes, hotels and lobbies.",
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
            "NAME": "folds",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.1,
            "MAX": 1.0,
            "LABEL": "Folds"
        },
        {
            "NAME": "flowSpeed",
            "TYPE": "float",
            "DEFAULT": 0.3,
            "MIN": 0.0,
            "MAX": 1.5,
            "LABEL": "Flow"
        },
        {
            "NAME": "metallicHighlight",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Gold leaf"
        },
        {
            "NAME": "contrast",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Contrast"
        },
        {
            "NAME": "sheerAlpha",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Sheerness"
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
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float t = TIME * speed * flowSpeed;
    mat3 pal = holidayPalette(int(colorMode));
    /* Folds: vertical drapes, warped slowly so they billow. */
    vec2 p = uv * vec2(mix(2.0, 6.0, folds), 1.2);
    p.x += 0.6 * fbm4(vec2(p.y * 0.8 + t * 0.3, t * 0.2)) + 0.25 * sin(p.y * 1.3 + t * 0.4);
    float fold = sin(p.x * 3.0 + 0.6 * sin(p.y * 2.0 + t * 0.5));
    float slope = cos(p.x * 3.0 + 0.6 * sin(p.y * 2.0 + t * 0.5));
    /* Silk: light catches the crests; sheer cloth lets the dark through between them. */
    float lit = spow(0.5 + 0.5 * fold, mix(1.0, 3.0, contrast));
    float sheer = mix(1.0, lit, sheerAlpha);
    vec3 silk = mix(pal[0] * 0.04, mix(pal[0], pal[2], 0.3) * 0.55, lit) * sheer;
    /* Gold leaf: flakes in the weave that flash as the fold turns towards the light. */
    /* Fine flecks: small cells, only some holding a fleck, each a sharp sliver. */
    vec2 lg = vec2(p.x * 26.0, p.y * 40.0);
    vec2 lc = floor(lg), lf = fract(lg) - 0.5;
    vec2 lh = hash22(lc);
    float leaf = step(0.82, lh.x) * (1.0 - smoothstep(0.08, 0.16, length(lf * vec2(1.0, 2.2) - (lh - 0.5) * 0.4)));
    leaf *= step(0.45, vnoise(vec2(p.x * 2.0, p.y * 3.0)));
    float glance = spow(max(slope, 0.0), 6.0);
    vec3 col = silk + mix(pal[1], pal[2], 0.4) * leaf * glance * metallicHighlight * 1.4 * (1.0 + audioHigh * audioReact);
    col *= 1.0 + 0.2 * audioBass * audioReact;
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
