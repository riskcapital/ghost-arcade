/*{
    "DESCRIPTION": "Light running only along the edges of the mapped shape: molten gold, glacial ice or twin strands tracing the border of a window, door, roofline or column, with a glow at the corners and a pure black interior.",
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
            "NAME": "borderWidth",
            "TYPE": "float",
            "DEFAULT": 0.03,
            "MIN": 0.005,
            "MAX": 0.15,
            "LABEL": "Border"
        },
        {
            "NAME": "chaseMode",
            "TYPE": "long",
            "DEFAULT": 0,
            "VALUES": [
                0,
                1,
                2,
                3
            ],
            "LABELS": [
                "Pulse",
                "Orbit",
                "Twin",
                "Sparkle"
            ],
            "LABEL": "Chase"
        },
        {
            "NAME": "tailLength",
            "TYPE": "float",
            "DEFAULT": 0.4,
            "MIN": 0.05,
            "MAX": 1.0,
            "LABEL": "Tail"
        },
        {
            "NAME": "cornerGlow",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Corners"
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
    float aspect = res.x / res.y;
    /* Distance to the nearest edge, in screen heights (so the border is even all round). */
    vec2 q = vec2(min(uv.x, 1.0 - uv.x) * aspect, min(uv.y, 1.0 - uv.y));
    float edgeD = min(q.x, q.y);
    float px = 1.0 / res.y;
    float band = smoothstep(borderWidth + px, borderWidth - px, edgeD);
    if (band <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    /* Position around the perimeter, 0..1, clockwise from the bottom left. */
    float W = aspect, H = 1.0;
    float per = 2.0 * (W + H);
    vec2 pp = vec2(uv.x * W, uv.y * H);
    float s;
    if (q.y <= q.x) s = uv.y < 0.5 ? (W - pp.x) + W + 2.0 * H : pp.x + H;           /* bottom / top */
    else s = uv.x < 0.5 ? pp.y : W + H + (H - pp.y);                                  /* left / right */
    s = (uv.y < 0.5 && q.y <= q.x) ? W + H + H + (W - pp.x) : s;
    s /= per;
    int mode = int(chaseMode);
    float v = 0.0;
    float head = fract(t * 0.12);
    float tail = tailLength * 0.5;
    if (mode == 0) {           /* Pulse: evenly spaced pulses marching round */
        float k = fract(s * 6.0 - t * 0.6);
        v = spow(1.0 - k, mix(12.0, 2.0, tailLength)) + 0.08;
    } else if (mode == 1) {    /* Orbit: one comet */
        float d = fract(head - s);
        v = spow(1.0 - clamp(d / tail, 0.0, 1.0), 2.0) + 0.05;
    } else if (mode == 2) {    /* Twin: two comets from opposite corners */
        float d1 = fract(head - s), d2 = fract(head + 0.5 - s);
        v = spow(1.0 - clamp(min(d1, d2) / tail, 0.0, 1.0), 2.0) + 0.05;
    } else {                   /* Sparkle: twinkles strewn along the border */
        float cell = floor(s * 160.0);
        float h = hash11(cell);
        v = spow(0.5 + 0.5 * sin(t * (2.0 + h * 5.0) + h * 40.0), 12.0) * 1.5 + 0.05;
    }
    v *= 1.0 + audioHigh * audioReact;
    /* The strand: brightest at its centre line. */
    float across = 1.0 - edgeD / max(borderWidth, 1e-4);
    float profile = exp(-spow(across - 0.5, 2.0) / 0.06);
    vec3 col = mix(pal[0], pal[2], clamp(v - 0.5, 0.0, 1.0)) * v * profile * band;
    /* Corners glow. */
    float corner = exp(-length(q) / max(borderWidth * 2.5, 1e-3)) * cornerGlow;
    col += pal[1] * corner * band * 0.8;
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
