/*{
    "DESCRIPTION": "Silk polar aurora curtains folding slowly across a midnight sky, bright at their lower hem and fading upward, over a field of fine twinkling stars. Majestic across wide walls and roof planes.",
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
            "DEFAULT": 5,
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
            "NAME": "curtains",
            "TYPE": "float",
            "DEFAULT": 3.0,
            "MIN": 1.0,
            "MAX": 5.0,
            "LABEL": "Curtains"
        },
        {
            "NAME": "rippleSpeed",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 2.0,
            "LABEL": "Ripple"
        },
        {
            "NAME": "altitude",
            "TYPE": "float",
            "DEFAULT": 0.55,
            "MIN": 0.2,
            "MAX": 0.9,
            "LABEL": "Height"
        },
        {
            "NAME": "starDensity",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Stars"
        },
        {
            "NAME": "verticalSpread",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.1,
            "MAX": 1.0,
            "LABEL": "Curtain depth"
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
    float x = uv.x * aspect;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    float mid = audioMid * audioReact;
    vec3 col = vec3(0.0);
    for (int i = 0; i < 5; i++) {
        float fi = float(i);
        if (fi >= curtains) break;
        float phase = fi * 1.73;
        /* The curtain's hem wanders: a slow fold line across the sky. */
        float hem = altitude - 0.12 * fi / max(curtains, 1.0)
            + 0.08 * sin(x * 1.3 + t * 0.21 * rippleSpeed + phase)
            + 0.05 * sin(x * 3.1 - t * 0.37 * rippleSpeed + phase * 2.0);
        float above = uv.y - hem;
        /* Bright hem, rays reaching upward, soft below. */
        float spread = mix(0.08, 0.45, verticalSpread);
        float body = exp(-max(above, 0.0) / spread) * smoothstep(-0.02, 0.01, above);
        float rays = 0.55 + 0.45 * fbm4(vec2(x * 9.0 + sin(t * 0.3 + phase) * 0.6, t * 0.15 * rippleSpeed + phase));
        float folds = 0.6 + 0.4 * sin(x * 5.0 + 2.0 * sin(x * 0.7 + t * 0.4 * rippleSpeed + phase));
        float a = body * rays * folds * (0.9 + 0.5 * mid);
        vec3 tone = mix(pal[0], pal[1], clamp(above / spread, 0.0, 1.0));
        tone = mix(tone, pal[2], smoothstep(0.4, 1.4, above / spread) * 0.6);
        col += tone * a * (1.0 - fi * 0.12);
    }
    /* Stars: fine soft points, behind the aurora. */
    float veil = clamp(max(col.r, max(col.g, col.b)) * 2.0, 0.0, 1.0);
    vec2 sg = gl_FragCoord.xy / res.y * 90.0;
    vec2 sc = floor(sg);
    vec2 sr = hash22(sc);
    if (sr.x < starDensity * 0.08) {
        vec2 sp = sc + 0.2 + sr * 0.6;
        float d = length(sg - sp) * res.y / 90.0;          /* pixels */
        float sz = mix(0.6, 1.4, sr.y) * res.y / 1080.0;
        float tw = 0.6 + 0.4 * sin(TIME * (1.0 + sr.y * 3.0) + sr.x * 50.0);
        col += pal[2] * exp(-d * d / (sz * sz)) * tw * 0.8 * (1.0 - veil) * smoothstep(0.05, 0.35, uv.y);
    }
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
