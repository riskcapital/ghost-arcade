/*{
    "DESCRIPTION": "Champagne effervescence on black: brushed gold-leaf flecks and soft warm bokeh rising slowly through several depths, catching the light with fine four-point glints. Made for dark brick, stone or a whole facade.",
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
            "DEFAULT": 0.55,
            "MIN": 0.05,
            "MAX": 1.0,
            "LABEL": "Density"
        },
        {
            "NAME": "bokehSize",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Bokeh"
        },
        {
            "NAME": "driftSpeed",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 2.0,
            "LABEL": "Rise"
        },
        {
            "NAME": "shimmer",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Shimmer"
        },
        {
            "NAME": "depthLayers",
            "TYPE": "float",
            "DEFAULT": 4.0,
            "MIN": 2.0,
            "MAX": 5.0,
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
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float px = 1.5 / res.y;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    float high = audioHigh * audioReact;
    vec3 col = vec3(0.0);
    for (int layer = 0; layer < 5; layer++) {
        float lf = float(layer);
        if (lf >= depthLayers) break;
        float z = lf / max(depthLayers - 1.0, 1.0);          /* 0 far .. 1 near */
        float scale = mix(22.0, 5.0, z);
        vec2 drift = vec2(sin(t * 0.21 + lf) * 0.3, -t * driftSpeed * mix(0.25, 0.8, z));
        vec2 g = uv * scale + drift + lf * 13.7;
        vec2 cell = floor(g);
        vec2 f = fract(g) - 0.5;
        for (int oy = -1; oy <= 1; oy++) {
            for (int ox = -1; ox <= 1; ox++) {
                vec2 nb = vec2(float(ox), float(oy));
                vec2 id = cell + nb;
                if (hash21(id + lf * 31.0) > density) continue;
                vec2 rnd = hash22(id * 1.31 + lf * 7.0);
                vec2 c = nb + (rnd - 0.5) * 0.7 + vec2(sin(t * (0.6 + rnd.x) + rnd.y * TAU) * 0.15, 0.0);
                vec2 d = f - c;
                float dist = length(d);
                float cpx = px * scale;
                float near = z * bokehSize;
                float r = mix(0.04, 0.16, rnd.x) * mix(0.6, 1.4, z);
                /* Fleck: a small turning sliver of gold leaf; near layers go soft (bokeh). */
                vec2 dr = rot2(t * (rnd.y - 0.5) * 2.0 + rnd.x * TAU) * d;
                float sliver = length(dr * vec2(1.0, mix(2.6, 1.0, near)));
                float soft = max(cpx * 1.2, r * mix(0.15, 0.9, near));
                float a = 1.0 - smoothstep(r - soft, r + soft, sliver);
                float flash = spow(0.5 + 0.5 * sin(t * (3.0 + rnd.y * 5.0) + rnd.x * 40.0), 10.0) * shimmer * (1.0 + 2.0 * high);
                /* Four-point glint on the bright ones. */
                float glint = 0.0;
                if (flash > 0.05) {
                    float cr = cpx * 0.8 / (abs(d.x) + cpx) * cpx * 0.8 / (abs(d.y) * 6.0 + cpx)
                                + cpx * 0.8 / (abs(d.y) + cpx) * cpx * 0.8 / (abs(d.x) * 6.0 + cpx);
                    glint = cr * flash * exp(-dist / (r * 4.0));
                }
                vec3 tint = mix(pal[0], pal[1], rnd.y);
                col += tint * a * mix(0.35, 0.8, 1.0 - near * 0.5) * (1.0 + flash) + pal[2] * glint * 1.5;
            }
        }
    }
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
