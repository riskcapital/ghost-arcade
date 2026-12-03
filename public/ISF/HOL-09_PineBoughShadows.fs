/*{
    "DESCRIPTION": "Evergreen boughs swaying in a winter wind, cast as soft shadows across a pool of lantern light or moonlight on the wall, with a dusting of snow catching the light along the branches.",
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
            "NAME": "branchDensity",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.2,
            "MAX": 1.0,
            "LABEL": "Boughs"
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
            "NAME": "backlightWarmth",
            "TYPE": "float",
            "DEFAULT": 0.6,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Light warmth"
        },
        {
            "NAME": "softness",
            "TYPE": "float",
            "DEFAULT": 0.4,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Shadow softness"
        },
        {
            "NAME": "snowDust",
            "TYPE": "float",
            "DEFAULT": 0.4,
            "MIN": 0.0,
            "MAX": 1.0,
            "LABEL": "Snow"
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

/* A bough: a curved stem from an anchor, needles fanning off both sides. Returns coverage 0..1. */
float bough(vec2 p, vec2 anchor, float ang, float len, float sway, float blur, out float edge) {
    vec2 q = rot2(-(ang + sway)) * (p - anchor);
    /* bend: the stem droops along its length */
    float along = q.x / len;
    q.y += 0.12 * len * along * along;
    edge = 0.0;
    if (along < -0.02 || along > 1.05) return 0.0;
    float stem = abs(q.y);
    float halfSpan = 0.16 * len * (1.0 - along * 0.75);
    /* Needles: angled strokes fanning forward, each row a little different. */
    float rows = 38.0;
    float rowId = floor(along * rows);
    float jitter = hash11(rowId + floor(anchor.x * 50.0));
    float reachHere = halfSpan * mix(0.55, 1.15, jitter);
    float slantPos = along * rows - abs(q.y) / (reachHere + 1e-3) * mix(0.7, 1.3, jitter);
    float needleLine = abs(fract(slantPos) - 0.5);
    float inSpan = smoothstep(reachHere + blur, reachHere * 0.6 - blur, abs(q.y));
    float needles = smoothstep(0.30 + blur * 8.0, 0.10, needleLine) * inSpan;
    float stemCov = smoothstep(0.004 + blur, 0.0, stem - 0.002);
    float cov = max(needles * 0.9, stemCov);
    edge = inSpan * smoothstep(0.0, 0.25, along) * (1.0 - inSpan * 0.0);
    return cov * smoothstep(1.05, 0.9, along);
}
void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float t = TIME * speed;
    mat3 pal = holidayPalette(int(colorMode));
    /* The light: a broad warm (or cold) pool on the wall. */
    vec2 lc = vec2(0.15, 0.1);
    float pool = exp(-dot(uv - lc, uv - lc) * 3.2) * 0.85 + exp(-dot(uv - lc, uv - lc) * 0.9) * 0.15;
    vec3 lightCol = mix(pal[1], pal[0], backlightWarmth) * (0.95 + 0.05 * sin(t * 1.3));
    float blur = mix(0.002, 0.03, softness);
    float shade = 0.0, dust = 0.0;
    for (int i = 0; i < 7; i++) {
        float fi = float(i);
        if (fi / 7.0 > branchDensity) break;
        vec2 anchor = vec2(mix(-1.1, 1.0, hash11(fi * 3.3)), mix(0.55, 0.15, hash11(fi * 1.9)));
        float ang = mix(-0.6, 0.4, hash11(fi * 7.1)) + (anchor.x > 0.0 ? PI * 0.85 : 0.0);
        float len = mix(0.6, 1.1, hash11(fi * 5.3));
        float sway = 0.05 * sin(t * windSpeed * (0.8 + 0.4 * hash11(fi)) + fi * 1.7) + 0.03 * sin(t * windSpeed * 2.3 + fi) + 0.04 * audioBass * audioReact;
        float e;
        float c = bough(uv, anchor, ang, len, sway, blur, e);
        shade = max(shade, c);
        dust = max(dust, e * c);
    }
    vec3 col = lightCol * pool * (1.0 - shade * 0.92) * 1.3;
    /* Snow on the branches: bright flecks on the upper edges. */
    float fleck = step(0.86, vnoise(gl_FragCoord.xy / res.y * 260.0)) * dust * snowDust;
    col += pal[2] * fleck * pool * 0.9;
    gl_FragColor = vec4(finishColor(col, exposure), 1.0);
}
