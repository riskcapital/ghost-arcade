/*{
    "DESCRIPTION": "Blown-glass ornaments hanging on fine threads and swaying gently: backlit spheres with a Fresnel rim, marbled gold or ice swirling inside, and soft bokeh ornaments further back.",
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
            "NAME": "orbCount",
            "TYPE": "float",
            "DEFAULT": 5.0,
            "MIN": 1.0,
            "MAX": 9.0,
            "LABEL": "Ornaments"
        },
        {
            "NAME": "swayAmount",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Sway"
        },
        {
            "NAME": "glassSwirl",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Swirl"
        },
        {
            "NAME": "rimGlow",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Rim"
        },
        {
            "NAME": "depthFocus",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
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
    float aspect = res.x / res.y;
    vec3 col = vec3(0.0);
    /* Bokeh ornaments far back. */
    for (int i = 0; i < 10; i++) {
        float fi = float(i);
        vec2 c = vec2((hash11(fi * 2.1) - 0.5) * aspect, (hash11(fi * 4.7) - 0.5) * 0.9);
        float r = mix(0.04, 0.09, hash11(fi));
        float b = 1.0 - smoothstep(r * 0.7, r, length(uv - c));
        col += mix(pal[0], pal[1], hash11(fi * 9.0)) * b * 0.12 * depthFocus;
    }
    float n = orbCount;
    for (int i = 0; i < 9; i++) {
        float fi = float(i);
        if (fi >= n) break;
        float x0 = (fi + 0.5) / n - 0.5;
        float anchorX = x0 * aspect * 0.9;
        float stringLen = mix(0.25, 0.65, hash11(fi * 3.3));
        float ang = swayAmount * 0.12 * sin(t * (0.7 + 0.3 * hash11(fi)) + fi * 1.9);
        vec2 top = vec2(anchorX, 0.5);
        vec2 c = top + vec2(sin(ang), -cos(ang)) * stringLen;
        float r = mix(0.07, 0.12, hash11(fi * 5.1));
        /* thread */
        vec2 ab = c - top;
        float hst = clamp(dot(uv - top, ab) / dot(ab, ab), 0.0, 1.0);
        float thread = 1.0 - smoothstep(0.0, px * 1.2, length(uv - top - ab * hst) - px * 0.3);
        col += pal[1] * thread * 0.35 * step(hst, 1.0 - r / stringLen);
        /* sphere */
        vec2 d = (uv - c) / r;
        float rr = dot(d, d);
        if (rr > 1.0 + px * 4.0 / r) continue;
        float edge = 1.0 - smoothstep(1.0 - px * 2.0 / r, 1.0, sqrt(rr));
        float z = sqrt(max(0.0, 1.0 - rr));
        vec3 nrm = vec3(d, z);
        float fres = spow(1.0 - z, 3.0);
        /* Marbled swirl inside: noise in the sphere's own turning frame. */
        vec2 sw = rot2(t * 0.2 + fi) * d * 2.0;
        float marble = fbm4(sw + vec2(fbm4(sw * 1.5 + fi), 0.0) * 2.0 * glassSwirl);
        vec3 glass = mix(pal[0] * 0.25, pal[1], smoothstep(0.35, 0.75, marble) * glassSwirl);
        float spec = spow(max(dot(nrm, normalize(vec3(-0.4, 0.5, 0.8))), 0.0), 40.0);
        vec3 orb = glass * (0.4 + 0.6 * z) + pal[2] * fres * rimGlow * 0.9 + vec3(1.0) * spec * 0.8;
        orb *= 1.0 + audioHigh * audioReact * 0.4;
        col = mix(col, orb, edge);
        /* cap */
        vec2 capC = c + vec2(sin(ang), -cos(ang)) * (-r * 1.02);
        float cap = 1.0 - smoothstep(r * 0.16, r * 0.16 + px, length((uv - capC) * vec2(1.0, 1.6)));
        col = mix(col, pal[1] * 0.6, cap);
    }
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
