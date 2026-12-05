/*{
    "DESCRIPTION": "A true six-fold snow crystal: hexagonal dendrites branching off each arm, sharp as cut glass with a prismatic edge, turning slowly in black space. A centrepiece for medallions, gables and round windows.",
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
            "NAME": "complexity",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Complexity"
        },
        {
            "NAME": "rotationSpeed",
            "TYPE": "float",
            "DEFAULT": 0.2,
            "MIN": -1.0,
            "MAX": 1.0,
            "LABEL": "Rotation"
        },
        {
            "NAME": "dispersion",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Prism"
        },
        {
            "NAME": "zoom",
            "TYPE": "float",
            "DEFAULT": 1.0,
            "MIN": 0.4,
            "MAX": 2.0,
            "LABEL": "Size"
        },
        {
            "NAME": "lineCrispness",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Crispness"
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

/* Distance to a crystal arm (along +x) with its side branches, in a 30 degree wedge. */
float arm(vec2 p, float detail) {
    p.y = abs(p.y);
    float d = abs(p.y) + max(p.x - 0.95, 0.0) + max(-p.x, 0.0);   /* the spine */
    int branches = int(3.0 + detail * 5.0);
    for (int i = 0; i < 8; i++) {
        if (i >= branches) break;
        float fi = float(i);
        float x0 = 0.18 + fi * (0.75 / float(branches));
        float len = (0.95 - x0) * mix(0.35, 0.7, hash11(fi + 3.0));
        vec2 q = p - vec2(x0, 0.0);
        /* branch at 60 degrees */
        vec2 dir = vec2(0.5, 0.8660254);
        float s = clamp(dot(q, dir), 0.0, len);
        d = min(d, length(q - dir * s));
        /* tiny twigs on the branch */
        if (detail > 0.5) {
            vec2 q2 = q - dir * (len * 0.55);
            float s2 = clamp(dot(q2, vec2(1.0, 0.0)), 0.0, len * 0.3);
            d = min(d, length(q2 - vec2(s2, 0.0)));
        }
    }
    return d;
}
float flake(vec2 p, float detail) {
    float a = atan(p.y, p.x);
    float r = length(p);
    /* fold into one 60-degree sector, then mirror */
    float sector = PI / 3.0;
    a = mod(a + sector * 0.5, sector) - sector * 0.5;
    vec2 q = r * vec2(cos(a), sin(a));
    float d = arm(q, detail);
    /* hexagonal plate in the centre */
    float hex = abs(max(abs(q.y) * 1.1547 + q.x * 0.0, q.x) - 0.14);
    return min(d, hex);
}
void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 p = (gl_FragCoord.xy - 0.5 * res) / (0.5 * res.y) / zoom;
    float px = 2.0 / res.y / zoom;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    p = rot2(t * rotationSpeed * 0.3) * p;
    float w = mix(0.03, 0.009, lineCrispness);
    vec3 col = vec3(0.0);
    /* One crystal evaluation; the prism splits its edge by channel (red reaches
       a little further out, blue stays a little inside), as cut glass does. */
    float d = flake(p, complexity);
    float spread = dispersion * w * 0.9;
    for (int c = 0; c < 3; c++) {
        float ww = w + (float(c) - 1.0) * -spread;
        float line = 1.0 - smoothstep(ww - px, ww + px, d);
        float glow = exp(-d / (ww * 4.0)) * 0.35;
        float v = line + glow;
        if (c == 0) col.r = v; else if (c == 1) col.g = v; else col.b = v;
    }
    float lum = dot(col, vec3(0.333));
    vec3 tint = mix(pal[1], pal[2], clamp(lum, 0.0, 1.0));
    col = mix(tint * lum, col * pal[2], 0.5 * dispersion) * (1.0 + audioHigh * audioReact * 0.8);
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
