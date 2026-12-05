/*{
    "DESCRIPTION": "Ice fracturing across a dark frozen surface: crisp branching cracks race out from a point, glowing gold or glacial inside, hold, then heal smooth again. Set Auto off and animate Crack to land it on a musical hit.",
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
            "NAME": "autoCycle",
            "TYPE": "bool",
            "DEFAULT": true,
            "LABEL": "Auto"
        },
        {
            "NAME": "crackProgress",
            "TYPE": "float",
            "DEFAULT": 0.0,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Crack"
        },
        {
            "NAME": "branching",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Branching"
        },
        {
            "NAME": "innerGlow",
            "TYPE": "float",
            "DEFAULT": 0.7,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Inner glow"
        },
        {
            "NAME": "rehealSpeed",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.05,
            "MAX": 2.0,
            "LABEL": "Cycle speed"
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
    float cycleT = t * rehealSpeed * 0.15;
    float k = floor(cycleT);
    float ph = fract(cycleT);
    /* Crack, hold, heal. */
    float prog = autoCycle ? smoothstep(0.0, 0.35, ph) * (1.0 - smoothstep(0.75, 1.0, ph)) : crackProgress;
    vec2 origin = (hash22(vec2(k, 7.0)) - 0.5) * vec2(1.2, 0.6);
    /* Fracture network: cell edges, strongly warped so they run jagged,
       and only some of them cracked (real ice breaks along a few lines). */
    vec2 w = uv + 0.12 * vec2(fbm4(uv * 2.2 + k), fbm4(uv * 2.2 + 9.0 + k)) + 0.02 * vec2(vnoise(uv * 30.0), vnoise(uv * 30.0 + 4.0));
    float edgeMin = 9.0;
    for (int s = 0; s < 2; s++) {
        float sc = s == 0 ? 2.2 : 2.2 + 5.0 * branching;
        vec2 g = w * sc;
        vec2 cell = floor(g), f = fract(g);
        float d1 = 9.0, d2 = 9.0;
        vec2 id1 = vec2(0.0), id2 = vec2(0.0);
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 o = vec2(float(x), float(y));
            vec2 pt = o + hash22(cell + o + k * 13.0);
            float d = length(f - pt);
            if (d < d1) { d2 = d1; id2 = id1; d1 = d; id1 = cell + o; } else if (d < d2) { d2 = d; id2 = cell + o; }
        }
        /* This edge cracks only if its pair of cells says so. */
        float keep = step(s == 0 ? 0.25 : 0.55, hash21(id1 + id2 * 1.7 + float(s) * 5.0));
        float e = (d2 - d1) / sc;
        e = mix(9.0, e * (s == 0 ? 1.0 : 1.7), keep);
        edgeMin = min(edgeMin, e);
    }
    /* The crack front spreads out from the origin; finer cracks trail it. */
    float reach = prog * 1.9;
    float dist = length(uv - origin);
    float front = smoothstep(reach, reach - 0.15, dist + (vnoise(uv * 8.0) - 0.5) * 0.12);
    float width = 0.0016 + px + 0.004 * front;
    float crack = (1.0 - smoothstep(0.0, width, edgeMin)) * front;
    float halo = exp(-edgeMin / 0.012) * front * innerGlow * 0.5;
    vec3 col = mix(pal[1], pal[2], crack) * (crack * 1.4 + halo) * (1.0 + audioBass * audioReact * 0.8);
    /* The ice itself: a faint cold sheen so the surface reads before it cracks. */
    col += pal[0] * 0.025 * (0.5 + fbm4(uv * 2.0 + t * 0.02));
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
