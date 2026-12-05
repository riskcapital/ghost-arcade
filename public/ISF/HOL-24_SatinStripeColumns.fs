/*{
    "DESCRIPTION": "Diagonal satin ribbons spiralling around a column in candy-cane style but in couture tones, with true cylindrical shading and a long specular sheen, so a porch column or pillar looks wrapped in silk.",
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
            "NAME": "stripeCount",
            "TYPE": "float",
            "DEFAULT": 6.0,
            "MIN": 2.0,
            "MAX": 16.0,
            "LABEL": "Stripes"
        },
        {
            "NAME": "twistAngle",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": -1.0,
            "MAX": 1.0,
            "LABEL": "Twist"
        },
        {
            "NAME": "flowSpeed",
            "TYPE": "float",
            "DEFAULT": 0.3,
            "MIN": -2.0,
            "MAX": 2.0,
            "LABEL": "Flow"
        },
        {
            "NAME": "cylinderCurve",
            "TYPE": "float",
            "DEFAULT": 0.8,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Roundness"
        },
        {
            "NAME": "gloss",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Gloss"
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
    /* Across the surface is around the column: x = -1..1 maps to the visible half. */
    float x = uv.x * 2.0 - 1.0;
    float around = mix(x, asin(clamp(x, -0.999, 0.999)) / (PI * 0.5), cylinderCurve);
    float nz = sqrt(max(0.0, 1.0 - x * x));                /* facing the viewer */
    float s = (around * 0.5 + uv.y * twistAngle * 2.0 - t * flowSpeed * 0.2) * stripeCount;
    float id = floor(s);
    float f = fract(s);
    float aa = fwidth(s) * 1.5;
    float band = smoothstep(0.5 - aa, 0.5 + aa, f) - smoothstep(1.0 - aa, 1.0, f) + smoothstep(0.0, aa, f) - 1.0 + 1.0;
    band = step(0.5, f);
    band = mix(smoothstep(0.5 - aa, 0.5 + aa, f), 1.0 - smoothstep(1.0 - aa, 1.0, f), step(0.75, f));
    vec3 a = pal[0] * 0.7, b = pal[2] * 0.85;
    vec3 base = mix(a, b, band);
    /* Thin gold piping between stripes. */
    float pipe = 1.0 - smoothstep(0.0, aa * 2.0 + 0.01, min(abs(f - 0.5), min(f, 1.0 - f)));
    base = mix(base, pal[1], pipe * 0.8);
    /* Cylinder shading and a long vertical sheen just off centre. */
    float diffuse = mix(1.0, 0.25 + 0.75 * nz, cylinderCurve);
    float sheen = spow(exp(-spow(abs(x - 0.25), 2.0) / 0.02), 1.0) * gloss;
    float satin = 0.9 + 0.1 * sin(s * 40.0);
    vec3 col = base * diffuse * satin + pal[2] * sheen * 0.5 * (1.0 + audioMid * audioReact * 0.5);
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
