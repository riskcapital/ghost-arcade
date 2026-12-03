/*{
    "DESCRIPTION": "A deep hearth fire low on the surface: tongues of flame licking up from a bed of breathing embers, white-gold at the core and amber at the edges, golden sparks drifting up, and only a faint warm bounce above. Cosy, not cartoon.",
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
            "DEFAULT": 3,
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
            "NAME": "flameHeight",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.15,
            "MAX": 1.0,
            "LABEL": "Flame height"
        },
        {
            "NAME": "emberDensity",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Embers"
        },
        {
            "NAME": "sparkCount",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Sparks"
        },
        {
            "NAME": "flicker",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Flicker"
        },
        {
            "NAME": "warmth",
            "TYPE": "float",
            "DEFAULT": 0.4,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Wall glow"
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
    vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    float bass = audioBass * audioReact;
    float h = flameHeight * 0.75 * (0.9 + 0.25 * bass);
    vec3 col = vec3(0.0);
    /* Flame field: rising warped noise minus height; where it stays above
       zero the fire is, so tongues split and merge on their own. */
    vec2 q = vec2(p.x * 3.4, p.y * 2.2 - t * 1.4);
    vec2 warp = vec2(fbm4(q * 0.8 + vec2(0.0, -t * 0.4)), fbm4(q * 0.8 + vec2(4.7, 2.1)));
    float n = fbm4(q * 1.1 + warp * 1.8);
    float env = smoothstep(0.62 * aspect, 0.25 * aspect, abs(p.x));             /* the hearth's width */
    float field = n * 1.25 - p.y / max(h, 0.05) * 0.9 + 0.08 * flicker * sin(t * 6.3 + n * 8.0) - (1.0 - env) * 0.6;
    float flame = smoothstep(0.0, 0.32, field);
    float heat = clamp(field * 1.6, 0.0, 1.6);
    vec3 fire = mix(pal[0] * 0.5, pal[1], smoothstep(0.1, 0.7, heat));
    fire = mix(fire, pal[2], smoothstep(0.85, 1.5, heat));
    col += fire * flame * (0.6 + heat) * 1.2;
    /* Ember bed. */
    vec2 ec = vec2(p.x * 24.0, uv.y * 70.0);
    float ember = vnoise(ec + vec2(0.0, t * 0.3)) * vnoise(ec * 0.41 - t * 0.17);
    float bed = (1.0 - smoothstep(0.0, 0.07, uv.y)) * emberDensity;
    col += mix(pal[0], pal[1], ember) * spow(ember, 2.0) * bed * (0.75 + 0.5 * sin(t * 1.3 + ember * 10.0)) * 2.6 * (1.0 + bass);
    /* Sparks. */
    float px = 1.5 / res.y;
    for (int i = 0; i < 28; i++) {
        float fi = float(i);
        if (fi / 28.0 > sparkCount) break;
        float life = fract(t * (0.16 + 0.1 * hash11(fi)) + hash11(fi * 3.1));
        vec2 sp = vec2((hash11(fi * 7.7) - 0.5) * aspect * 0.75 + sin(life * 5.0 + fi) * 0.05, h * 0.4 + life * 0.8);
        vec2 d = p - sp;
        d.y *= 0.4;
        float s = (1.0 - smoothstep(0.0, 0.0035 + px, length(d))) * (1.0 - life) * smoothstep(0.0, 0.1, life);
        col += pal[2] * s * 2.4;
    }
    /* A faint warm bounce just above the fire. */
    float bounce = exp(-spow(abs(p.x) / (0.5 * aspect), 2.0)) * exp(-max(uv.y - h * 0.5, 0.0) * 6.0) * warmth * 0.1;
    col += pal[0] * bounce * (0.9 + 0.1 * sin(t * 2.3) * flicker);
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
