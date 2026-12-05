/*{
    "DESCRIPTION": "Living dendritic frost crystals creeping organically inward from the edges of a window or architectural frame. Features delicate 60-degree branching ice ferns, fine sparkling rime needles, grazing iridescent specular glints, and pure black clear glass in the center so coverage animates smoothly from 0 to 1.",
    "CREDIT": "Ghost Arcade Holiday Collection",
    "ISFVSN": "2",
    "CATEGORIES": ["Generator", "Audio Reactive"],
    "INPUTS": [
        {"NAME": "colorMode", "TYPE": "long", "DEFAULT": 1,
         "VALUES": [0, 1, 2, 3, 4, 5],
         "LABELS": ["Champagne & Tungsten", "Nordic Glacier", "Classic Heritage", "Candlelight & Brass", "Midnight Silver", "Winter Aurora"]},
        {"NAME": "coverage", "TYPE": "float", "DEFAULT": 0.52, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "breathe", "TYPE": "float", "DEFAULT": 0.20, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "speed", "TYPE": "float", "DEFAULT": 0.35, "MIN": 0.0, "MAX": 2.0},
        {"NAME": "scale", "TYPE": "float", "DEFAULT": 3.4, "MIN": 1.0, "MAX": 8.0},
        {"NAME": "crystalDetail", "TYPE": "float", "DEFAULT": 0.85, "MIN": 0.1, "MAX": 1.0},
        {"NAME": "iridescence", "TYPE": "float", "DEFAULT": 0.50, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "shimmer", "TYPE": "float", "DEFAULT": 0.70, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "audioReact", "TYPE": "float", "DEFAULT": 0.30, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "exposure", "TYPE": "float", "DEFAULT": 1.0, "MIN": 0.3, "MAX": 2.0}
    ]
}*/

#ifdef GL_ES
precision highp float;
#endif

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

float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}

float fbmSoft(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
        v += a * noise2(p);
        p = m * p * 2.04 + vec2(3.1, 1.7);
        a *= 0.5;
    }
    return v;
}

/* Sharp feathery dendritic ice fern veins rotated by 60-degree crystal steps */
float frostFern(vec2 p) {
    float v = 0.0;
    float amp = 0.52;
    float weight = 1.0;
    mat2 rot60 = mat2(0.5, -0.8660254, 0.8660254, 0.5);
    for (int i = 0; i < 5; i++) {
        float n = noise2(p);
        float r = 1.0 - abs(n * 2.0 - 1.0);
        r = r * r * r;
        r *= weight;
        weight = clamp(r * 1.85, 0.25, 1.0);
        v += amp * r;
        p = rot60 * p * 2.12 + vec2(4.7, 2.3);
        amp *= 0.52;
    }
    return v;
}

/* Fine 60-degree hexagonal micro-needle striations like real Jack Frost window plumes */
float hexNeedles(vec2 p) {
    vec2 d0 = vec2(1.0, 0.0);
    vec2 d1 = vec2(0.5, 0.8660254);
    vec2 d2 = vec2(-0.5, 0.8660254);
    float w0 = noise2(p * 1.4 + vec2(2.1, 5.3));
    float w1 = noise2(p * 1.4 + vec2(8.7, 1.9));
    float s0 = 1.0 - abs(sin(dot(p, d0) * 6.5 + w0 * 3.8));
    float s1 = 1.0 - abs(sin(dot(p, d1) * 6.5 + w1 * 3.8));
    float s2 = 1.0 - abs(sin(dot(p, d2) * 6.5 - (w0 + w1) * 2.2));
    float blend = max(max(s0 * s0, s1 * s1), s2 * s2);
    return pow(max(blend, 0.0), 2.5);
}

mat3 holidayPalette(int mode) {
    if (mode == 0) {        /* Champagne & Tungsten */
        return mat3(vec3(1.00, 0.88, 0.68), vec3(0.92, 0.68, 0.36), vec3(1.00, 0.97, 0.90));
    } else if (mode == 2) { /* Classic Heritage */
        return mat3(vec3(0.84, 0.94, 0.92), vec3(0.22, 0.60, 0.44), vec3(1.00, 0.88, 0.70));
    } else if (mode == 3) { /* Candlelight & Brass */
        return mat3(vec3(1.00, 0.80, 0.52), vec3(0.88, 0.48, 0.18), vec3(1.00, 0.96, 0.84));
    } else if (mode == 4) { /* Midnight Silver */
        return mat3(vec3(0.84, 0.90, 0.99), vec3(0.46, 0.56, 0.84), vec3(0.98, 0.99, 1.00));
    } else if (mode == 5) { /* Winter Aurora */
        return mat3(vec3(0.32, 0.96, 0.80), vec3(0.40, 0.52, 1.00), vec3(0.88, 0.99, 1.00));
    }
    /* 1: Nordic Glacier */
    return mat3(vec3(0.68, 0.90, 1.00), vec3(0.22, 0.56, 0.94), vec3(0.95, 0.99, 1.00));
}

void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 nUv = gl_FragCoord.xy / res;
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float px = 1.5 / res.y;

    float t = TIME * speed;
    float high = audioHigh * audioReact;
    float bass = audioBass * audioReact;

    mat3 pal = holidayPalette(int(colorMode));

    /* Smooth inward distance from window edges & corners */
    vec2 centered = (nUv - 0.5) * 2.0; /* -1..1 */
    float boxDist = max(abs(centered.x), abs(centered.y));
    float ovalDist = length(centered * vec2(0.88, 1.05));
    /* Smooth frost envelope: strongest at corners & borders, seamlessly clear in center */
    float edgeEnvelope = mix(ovalDist, boxDist, 0.45);

    /* Delicate dendritic plumes oriented radially inward from frame perimeter */
    vec2 p = uv * scale;
    vec2 inwardDir = normalize(centered + vec2(0.0001));
    vec2 flowWarp = vec2(fbmSoft(p * 0.85 + vec2(1.4, 3.8)),
                         fbmSoft(p * 0.85 + vec2(6.9, 2.1))) - 0.5;
    vec2 pWarped = p + flowWarp * 0.85 + inwardDir * (0.24 * fbmSoft(p * 1.6));

    /* Multi-scale feathery dendritic plumes + fine hexagonal ice needles */
    float fernMacro = frostFern(pWarped * 1.15);
    float fernMid = frostFern(pWarped * 2.65 - flowWarp * 0.50);
    float fernFine = frostFern(pWarped * 5.6 + flowWarp * 0.40);
    float rimeMist = fbmSoft(pWarped * 1.9 + vec2(2.3, 7.1));
    float needles = hexNeedles(pWarped * 1.65) * crystalDetail;

    /* Organic creeping frost front from 0 (pure black clear glass) to 1 (full frosted pane) */
    float reach = clamp(coverage + breathe * 0.06 * sin(t * 0.85) + bass * 0.035, 0.0, 1.0);
    float threshold = mix(1.32, 0.08, reach);
    float organicOffset = (fernMacro - 0.30) * 0.28 + (fernMid - 0.28) * 0.16 * crystalDetail + (rimeMist - 0.5) * 0.14;
    float growth = (edgeEnvelope + organicOffset) - threshold;

    /* Graceful feathered fade into pure black center — zero harsh blotchy cutouts */
    float breathHaze = smoothstep(-0.22, 0.34, growth) * (0.22 + 0.32 * rimeMist);
    float fernMask = smoothstep(-0.08, 0.16, growth + (fernMid - 0.24) * 0.18);
    float tipRim = smoothstep(-0.06, 0.06, growth) * (1.0 - smoothstep(0.06, 0.24, growth));

    /* Crisp crystalline fern filaments & fine ice needles */
    float macroVeins = smoothstep(0.18, 0.72, fernMacro);
    float fineVeins = smoothstep(0.18, 0.74, fernMid) * 0.78 + smoothstep(0.24, 0.80, fernFine) * 0.62;
    float frostDensity = clamp(breathHaze
                             + fernMask * (0.34 * macroVeins + 0.56 * fineVeins * crystalDetail + 0.28 * needles), 0.0, 1.35);

    /* Pinpoint diamond micro-glints along frost ridges */
    vec2 sp = uv * 34.0 + flowWarp * 1.6;
    vec2 sid = floor(sp);
    vec2 sfv = fract(sp) - 0.5;
    vec2 srnd = hash22(sid);
    float sd = length(sfv - (srnd - 0.5) * 0.65);
    float glintDot = exp(-sd * sd * 95.0);
    float glintWave = 0.5 + 0.5 * sin(t * (2.2 + srnd.x * 3.5) + srnd.y * TAU + uv.x * 4.0 - uv.y * 2.5);
    float sparkle = glintDot * pow(max(glintWave, 0.0), 10.0) * smoothstep(0.16, 0.60, fineVeins + macroVeins)
                  * fernMask * shimmer * (0.85 + 1.35 * high);

    /* Grazing moonlight dispersion along crystal needles */
    float sweep = 0.5 + 0.5 * sin(uv.x * 3.2 - uv.y * 2.4 + t * 0.55 + fernMacro * 2.6);
    vec3 irid = 0.5 + 0.5 * cos(TAU * (fernMid * 0.80 + rimeMist * 0.45 + sweep * 0.25 + vec3(0.0, 0.16, 0.34)));

    vec3 deepIce = pal[1] * 0.52;
    vec3 brightFrost = mix(pal[0], pal[2], clamp(fineVeins * 0.78 + needles * 0.40, 0.0, 1.0));
    vec3 iceCol = mix(deepIce, brightFrost, clamp(0.22 + 0.78 * (macroVeins * 0.50 + fineVeins * 0.70), 0.0, 1.0));
    iceCol = mix(iceCol, mix(iceCol, irid, 0.38), iridescence * (0.35 + 0.65 * sweep) * (fineVeins + tipRim));

    vec3 col = iceCol * frostDensity;
    /* Delicate frosted fern leading tendrils */
    col += pal[2] * tipRim * (0.14 + 0.68 * fineVeins + 0.38 * needles);
    /* Grazing sheen + diamond micro-sparkles */
    col += pal[2] * pow(max(sweep, 0.0), 4.0) * fineVeins * fernMask * 0.24;
    col += mix(pal[2], irid, iridescence * 0.35) * sparkle * 2.1;

    col *= exposure;
    col = col / (1.0 + 0.26 * col);
    col *= smoothstep(0.0005, 0.003, max(col.r, max(col.g, col.b)));

    gl_FragColor = vec4(col, 1.0);
}
