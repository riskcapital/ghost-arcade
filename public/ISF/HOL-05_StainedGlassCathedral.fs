/*{
    "DESCRIPTION": "Leaded cathedral glass: a Gothic rose with pointed petals and roundels, tall lancets, or diamond quarries, in deep jewel tones with textured glass and candlelight moving slowly behind. The lead stays black, so the window keeps its shape on any wall.",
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
            "NAME": "pattern",
            "TYPE": "long",
            "DEFAULT": 0,
            "VALUES": [
                0,
                1,
                2
            ],
            "LABELS": [
                "Rose",
                "Lancet",
                "Diamond"
            ],
            "LABEL": "Pattern"
        },
        {
            "NAME": "leadWidth",
            "TYPE": "float",
            "DEFAULT": 0.45,
            "MIN": 0.1,
            "MAX": 1.0,
            "LABEL": "Lead"
        },
        {
            "NAME": "candleFlicker",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Candlelight"
        },
        {
            "NAME": "glassTexture",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Glass texture"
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

/* Returns (region id, distance to lead in units of the window radius). */
vec2 rose(vec2 p) {
    float r = length(p), a = atan(p.y, p.x);
    const float N = 12.0;
    float s = a / TAU * N;
    float k = floor(s);
    float u = (fract(s) - 0.5) * 2.0;              /* -1..1 across the sector */
    float lead = 1.0;
    float id;
    if (r < 0.22) {                                /* centre rosette: six lobes */
        float lobe = 0.15 + 0.05 * cos(a * 6.0);
        lead = abs(r - lobe);
        id = r < lobe ? 1.0 : 2.0 + floor(a / TAU * 6.0 + 3.0);
    } else if (r < 0.78) {                         /* pointed petals */
        float v = (r - 0.22) / 0.56;
        float halfW = 0.82 * spow(sin(PI * clamp(v * 0.95 + 0.04, 0.0, 1.0)), 0.55);
        float inPetal = halfW - abs(u);
        float arcLen = TAU * r / N;
        lead = min(abs(inPetal) * arcLen * 0.5, abs(r - 0.22));
        id = inPetal > 0.0 ? 10.0 + k : 30.0 + k + step(0.5, v) * 12.0;
    } else {                                       /* outer roundels */
        float rr = 0.88;
        vec2 c = rr * vec2(cos((k + 0.5) / N * TAU), sin((k + 0.5) / N * TAU));
        float d = length(p - c);
        lead = min(abs(d - 0.075), abs(r - 0.78));
        lead = min(lead, abs(r - 0.98));
        id = d < 0.075 ? 60.0 + mod(k, 2.0) : 70.0 + k;
    }
    lead = min(lead, abs(u) * TAU * r / N * 0.5 + step(0.22, r) * 0.0 + (r < 0.22 ? 1.0 : 0.0) + (r > 0.78 ? 1.0 : 0.0));
    return vec2(id, lead);
}
vec2 lancet(vec2 p) {
    float cols = 4.0;
    float x = (p.x * 0.75 + 1.0) * cols * 0.5;
    float c = floor(x);
    float fx = fract(x) - 0.5;
    float top = 0.55 + 0.3 * sqrt(max(0.0, 0.25 - fx * fx)) * 2.0;
    float y = p.y;
    float inside = top - y;
    float rowsY = (y + 1.0) * 4.0;
    float pane = floor(rowsY);
    float fy = fract(rowsY);
    /* In window radii: a column is 0.5/cols wide, a pane 0.25 tall. */
    float lead = min((0.5 - abs(fx)) * (0.5 / cols) * 2.0 / 0.75, min(fy, 1.0 - fy) * 0.25);
    lead = min(lead, abs(inside) * 0.5);
    float id = inside > 0.0 ? c * 7.0 + pane : -1.0;
    return vec2(id, lead);
}
vec2 diamond(vec2 p) {
    vec2 q = rot2(PI * 0.25) * p * 6.0;
    vec2 c = floor(q), f = fract(q);
    float lead = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)) / 6.0;
    return vec2(c.x * 13.0 + c.y, lead);
}
void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 p = (gl_FragCoord.xy - 0.5 * res) / (0.5 * res.y);
    float px = 2.0 / res.y;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    int pat = int(pattern);
    vec2 cell = pat == 0 ? rose(p) : pat == 1 ? lancet(p) : diamond(p);
    if (pat == 0 && length(p) > 0.98) cell.x = -1.0;
    float lw = mix(0.006, 0.022, leadWidth);
    float glass = smoothstep(lw - px, lw + px, cell.y) * step(0.0, cell.x);
    float h = hash11(cell.x * 1.37 + 0.5);
    /* Jewel tones: the palette deepened, plus a cathedral blue. */
    vec3 tone = h < 0.3 ? pal[0] : h < 0.55 ? pal[1] : h < 0.8 ? vec3(0.10, 0.20, 0.62) : pal[2] * vec3(1.0, 0.85, 0.5);
    tone *= 0.85;
    float tex = mix(1.0, 0.6 + 0.8 * fbm4(gl_FragCoord.xy / res.y * vec2(34.0, 12.0) + h * 10.0), glassTexture);
    vec2 c1 = vec2(sin(t * 0.13) * 0.45, -0.3 + 0.12 * sin(t * 0.21));
    vec2 c2 = vec2(cos(t * 0.11 + 2.0) * 0.5, 0.3);
    float flick = 1.0 + candleFlicker * 0.22 * sin(t * 7.1) * sin(t * 3.3 + 1.0) + 0.3 * audioBass * audioReact;
    float light = (0.3 + 1.0 * exp(-dot(p - c1, p - c1) * 2.0) + 0.6 * exp(-dot(p - c2, p - c2) * 2.6)) * flick;
    vec3 col = tone * tex * light * glass;
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
