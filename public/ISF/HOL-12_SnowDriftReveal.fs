/*{
    "DESCRIPTION": "Wind-carved snow piling along the bottom of the surface, softly shaded with blue shadow in its hollows and catching sparkle on its crest, while fine spindrift blows across the dark air above. Animate Drift height to let it build.",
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
            "NAME": "driftHeight",
            "TYPE": "float",
            "DEFAULT": 0.35,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Drift height"
        },
        {
            "NAME": "windSpeed",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 2.0,
            "LABEL": "Wind"
        },
        {
            "NAME": "sparkle",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Sparkle"
        },
        {
            "NAME": "curveFlow",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Drift shape"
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

float crestAt(float x, float t) {
    return 0.55 + 0.25 * sin(x * 1.7 + 1.3) + 0.12 * sin(x * 4.3 + t * 0.05) * curveFlow + 0.08 * (fbm4(vec2(x * 1.3, 0.0)) - 0.5) * 2.0;
}
void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 uv = gl_FragCoord.xy / res;
    float aspect = res.x / res.y;
    float x = uv.x * aspect;
    float px = 1.5 / res.y;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    vec3 col = vec3(0.0);
    float top = driftHeight * 0.55 * crestAt(x, t);
    float inside = uv.y - top;
    float snow = 1.0 - smoothstep(-px, px, inside);
    if (snow > 0.0) {
        /* Shade: slope of the crest, lit from the upper left; hollows go blue. */
        float slope = (crestAt(x + 0.01, t) - crestAt(x - 0.01, t)) / 0.02;
        float lightAmt = clamp(0.6 - slope * 0.5, 0.15, 1.0);
        float depthBelow = clamp(-inside / max(top, 0.02), 0.0, 1.0);
        vec3 shade = mix(pal[2], pal[1] * 0.55, depthBelow * 0.7 + (1.0 - lightAmt) * 0.4);
        float grain = 0.9 + 0.1 * vnoise(gl_FragCoord.xy * 0.6);
        col += shade * grain * mix(0.95, 0.55, depthBelow) * snow;
        /* Crest sparkle. */
        vec2 g = gl_FragCoord.xy / res.y * 220.0;
        vec2 c = floor(g);
        float h = hash21(c);
        float near = exp(inside * 40.0);
        float tw = spow(0.5 + 0.5 * sin(TIME * (2.0 + h * 6.0) + h * 80.0), 16.0);
        col += pal[2] * step(0.93, h) * tw * sparkle * near * 2.0 * (1.0 + 2.0 * audioHigh * audioReact) * snow;
    }
    /* Spindrift: thin horizontal streaks blowing across above the drift. */
    for (int i = 0; i < 18; i++) {
        float fi = float(i);
        float y = top + 0.02 + hash11(fi) * 0.35;
        float sx = fract(hash11(fi * 3.3) + t * windSpeed * (0.15 + 0.2 * hash11(fi * 5.1))) * (aspect + 0.6) - 0.3;
        float wob = 0.01 * sin(t * 3.0 + fi);
        vec2 d = vec2(x - sx, uv.y - y - wob);
        float streak = exp(-d.y * d.y / (px * px * 2.0)) * smoothstep(-0.18, 0.0, d.x) * (1.0 - smoothstep(0.0, 0.01, d.x));
        col += pal[2] * streak * 0.5 * smoothstep(0.0, 0.05, uv.y - top);
    }
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
