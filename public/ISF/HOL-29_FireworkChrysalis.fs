/*{
    "DESCRIPTION": "Fine willow fireworks in champagne gold: crisp bursts whose trails arc down under gravity, crackling as they fade cleanly to black. Tasteful finales for New Year's Eve and holiday nights.",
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
            "NAME": "burstRate",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.1,
            "MAX": 1.0,
            "LABEL": "Bursts"
        },
        {
            "NAME": "trailLength",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.1,
            "MAX": 1.0,
            "LABEL": "Trails"
        },
        {
            "NAME": "gravity",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Gravity"
        },
        {
            "NAME": "goldSparkle",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Crackle"
        },
        {
            "NAME": "heightSpread",
            "TYPE": "float",
            "DEFAULT": 0.5,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Height spread"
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
    float period = mix(6.0, 2.5, burstRate);
    for (int b = 0; b < 4; b++) {
        float fb = float(b);
        float tt = t + fb * period * 0.25 * 1.37;
        float k = floor(tt / period);
        float age = mod(tt, period);
        float life = period * 0.95;
        vec2 c = vec2((hash11(fb * 7.0 + k * 3.1) - 0.5) * aspect * 0.7, 0.15 + (hash11(fb + k * 5.3) - 0.5) * 0.4 * heightSpread);
        float g = mix(0.02, 0.18, gravity);
        float vel = 0.32;
        /* Quick early check: outside the reach of this burst, skip it. */
        if (length(uv - c) > vel * 1.2 + g * life * life * 0.5 + 0.1) continue;
        float fade = 1.0 - smoothstep(life * 0.4, life, age);
        for (int i = 0; i < 28; i++) {
            float fi = float(i);
            float ang = fi / 28.0 * TAU + hash11(fi + k) * 0.2;
            vec2 v0 = vec2(cos(ang), sin(ang)) * vel * mix(0.8, 1.1, hash11(fi * 3.0 + k));
            /* The willow: speed bleeds off (drag), gravity pulls it down. */
            float trailT = mix(0.15, 0.9, trailLength);
            /* The trail: segments between points along its path, newest first. */
            float best = 9.0;
            float bestAge = 0.0;
            vec2 prev = vec2(0.0);
            for (int j = 0; j < 6; j++) {
                /* Willow: the trail reaches back along the whole path, by Trail. */
                float sa = age * (1.0 - float(j) / 5.0 * trailT);
                float drag = 1.0 - exp(-sa * 1.6);
                vec2 pos = c + v0 * drag / 1.6 - vec2(0.0, g * sa * sa * 0.5);
                if (j > 0) {
                    vec2 ab = pos - prev;
                    float hh = clamp(dot(uv - prev, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
                    float d = length(uv - prev - ab * hh);
                    if (d < best) { best = d; bestAge = float(j - 1) + hh; }
                }
                prev = pos;
            }
            float trail = 1.0 - bestAge / 5.0;
            trail *= trail;
            float w = px * 1.4 + 0.0015 * trail;
            float spark = (1.0 - smoothstep(0.0, w, best)) * trail * fade;
            /* Crackle near the end of its life. */
            float crackle = goldSparkle * step(0.6, age / life) * spow(0.5 + 0.5 * sin(t * 40.0 + fi * 7.0 + k), 8.0);
            col += mix(pal[1], pal[2], trail) * spark * (1.0 + crackle * 2.0);
        }
        /* The burst flash. */
        col += pal[2] * exp(-length(uv - c) / 0.03) * exp(-age * 6.0) * 1.5;
    }
    col *= 1.0 + audioBass * audioReact * 0.5;
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
