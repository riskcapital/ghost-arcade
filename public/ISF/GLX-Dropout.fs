/*{
    "DESCRIPTION": "Signal dropout over lit satin. Heavy folds of silk satin roll slowly under a soft key light, sheen running along each fold. The feed keeps failing: slabs of the picture go black, freeze on an old frame, or break into flat codec blocks, and on some beats the whole signal cuts to black but for a few surviving blocks. Every beat redeals which slabs fail; the picture comes back clean for a moment right on the beat. Bass deepens the folds, beats redeal the dropout.",
    "CREDIT": "Ghost Arcade glitch pack",
    "ISFVSN": "2",
    "CATEGORIES": ["Generator", "Glitch", "Audio Reactive"],
    "INPUTS": [
        {"NAME": "colorMode", "TYPE": "long", "DEFAULT": 0,
         "VALUES": [0, 1, 2, 3, 4, 5, 6],
         "LABELS": ["Broadcast", "Champagne", "Midnight Silk", "Dead Air", "Monochrome", "Cyberia", "Infrared"]},
        {"NAME": "dropout",   "TYPE": "float", "DEFAULT": 0.40, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "blackouts", "TYPE": "float", "DEFAULT": 0.20, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "slabs",     "TYPE": "float", "DEFAULT": 0.50, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "folds",     "TYPE": "float", "DEFAULT": 0.50, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "drift",     "TYPE": "float", "DEFAULT": 0.30, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "exposure",  "TYPE": "float", "DEFAULT": 1.00, "MIN": 0.20, "MAX": 2.00}
    ]
}*/

#ifdef GL_ES
precision highp float;
#endif

/*
 * Satin is a height field of a few long folds. Its look is all in the
 * highlight: silk fibres run along the cloth, so light reflects in a band
 * stretched along each fold rather than a round spot. The sheen term below
 * uses the fold direction as the fibre and lights it with the standard
 * anisotropic (Kajiya-Kay) falloff, over a soft diffuse.
 *
 * The dropout is decided per horizontal slab, per beat: live, black, frozen
 * (the cloth a beat ago, slightly shifted) or codec blocks (the picture
 * averaged over a coarse grid, the odd block in a wrong colour).
 */

const float PI = 3.14159265359;

float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

mat3 paletteFor(int mode) {
    vec3 body, deep, accent;
    if (mode == 1) {            /* Champagne - gold satin */
        body = vec3(0.95, 0.70, 0.38); deep = vec3(0.10, 0.05, 0.02); accent = vec3(1.00, 0.92, 0.72);
    } else if (mode == 2) {     /* Midnight Silk - navy, steel sheen */
        body = vec3(0.12, 0.22, 0.62); deep = vec3(0.005, 0.01, 0.04); accent = vec3(0.65, 0.85, 1.00);
    } else if (mode == 3) {     /* Dead Air - black satin, red sheen */
        body = vec3(0.10, 0.09, 0.10); deep = vec3(0.004, 0.004, 0.005); accent = vec3(0.95, 0.20, 0.18);
    } else if (mode == 4) {     /* Monochrome - white silk */
        body = vec3(0.80, 0.80, 0.80); deep = vec3(0.04, 0.04, 0.04); accent = vec3(1.00, 1.00, 1.00);
    } else if (mode == 5) {     /* Cyberia - acid green, magenta sheen */
        body = vec3(0.45, 0.95, 0.10); deep = vec3(0.02, 0.05, 0.01); accent = vec3(1.00, 0.30, 0.90);
    } else if (mode == 6) {     /* Infrared - scarlet satin */
        body = vec3(0.90, 0.06, 0.10); deep = vec3(0.06, 0.00, 0.01); accent = vec3(1.00, 0.70, 0.60);
    } else {                    /* Broadcast - teal satin, cyan sheen */
        body = vec3(0.04, 0.48, 0.58); deep = vec3(0.00, 0.03, 0.05); accent = vec3(0.60, 1.00, 1.00);
    }
    return mat3(body, deep, accent);
}

/* Fold height and its gradient: a few long waves, mostly along one diagonal. */
vec3 cloth(vec2 p, float t) {
    float bass = clamp(audioBass, 0.0, 1.0);
    float amp = (0.6 + 0.8 * folds) * (0.85 + 0.3 * bass);
    float h = 0.0;
    vec2 g = vec2(0.0);
    for (int i = 0; i < 4; i++) {
        float fi = float(i);
        float ang = 0.55 + 0.22 * sin(fi * 2.1 + t * 0.05);
        vec2 dir = vec2(cos(ang), sin(ang));
        float k = 1.3 + fi * 1.2;
        float ph = dot(p, dir) * k + sin(dot(p, vec2(-dir.y, dir.x)) * (0.8 + fi * 0.4) + t * 0.2 * drift + fi) * 1.2
                 + t * (0.25 + 0.1 * fi) * drift;
        float a = amp / (1.0 + fi * 1.2);
        h += a * sin(ph);
        g += a * cos(ph) * dir * k;
    }
    return vec3(h, g);
}

vec3 scene(vec2 uv, float t, mat3 pal) {
    float aspect = RENDERSIZE.x / RENDERSIZE.y;
    vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * 2.0;
    vec3 c = cloth(p, t);
    vec3 n = normalize(vec3(-c.y * 0.22, -c.z * 0.22, 1.0));
    vec3 l = normalize(vec3(-0.45, 0.55, 0.70));
    vec3 v = vec3(0.0, 0.0, 1.0);

    float diff = max(dot(n, l), 0.0);
    /* Fibres run along the folds: perpendicular to the gradient. */
    vec3 fibre = normalize(vec3(-c.z, c.y, 0.0) + vec3(1e-4, 0.0, 0.0));
    fibre = normalize(fibre - n * dot(fibre, n));
    vec3 hv = normalize(l + v);
    float th = dot(fibre, hv);
    float facing = max(dot(n, hv), 0.0);
    /* Mostly a broad lobe; the fibre term only stretches it a little. */
    float kk = sqrt(max(1.0 - th * th, 0.0));
    float sheen = pow(facing, 30.0) * (0.6 + 0.4 * kk);
    float wide = pow(facing, 5.0);
    float cavity = smoothstep(-1.2, 0.6, c.x);

    vec3 col = pal[1] + pal[0] * (0.04 + 1.0 * diff * diff * diff) * cavity;
    col += mix(pal[0], pal[2], 0.4) * wide * 0.55 * cavity + pal[2] * sheen * 1.1;
    /* Soft vignette like a lit studio sweep. */
    col *= 1.0 - 0.35 * dot(uv - 0.5, uv - 0.5);
    return col;
}

void main() {
    mat3 pal = paletteFor(int(colorMode));
    vec2 uv = isf_FragNormCoord.xy;

    float bpm = audioBPM > 30.0 ? audioBPM : 120.0;
    float bt = TIME * bpm / 60.0;
    float beat = floor(bt);
    float ph = fract(bt);
    float sixteenth = floor(ph * 4.0);

    /* Right on the beat the feed is clean; failures build over the beat. */
    float build = smoothstep(0.04, 0.35, ph) * dropout;

    float nSlab = floor(mix(4.0, 22.0, h21(vec2(beat, 5.5)) * (0.3 + slabs)));
    float slab = floor(uv.y * nSlab);
    float r = h21(vec2(slab, beat * 3.7 + sixteenth * 0.0));
    float kind = h21(vec2(slab, beat * 11.3));
    float fails = step(r, build);

    float blackout = step(h21(vec2(beat, 8.8)), blackouts * 0.6) * step(0.15, ph);

    vec3 col;
    if (blackout > 0.5) {
        /* Whole-signal cut: only a few blocks of the picture survive. */
        vec2 bc = floor(uv * vec2(16.0, 9.0));
        float keep = step(0.9, h21(bc + beat));
        col = keep > 0.5 ? scene(uv, TIME, pal) : pal[1] * 0.25;
    } else if (fails < 0.5) {
        col = scene(uv, TIME, pal);
    } else if (kind < 0.35) {
        col = pal[1] * 0.2;                                         /* black */
    } else if (kind < 0.68) {
        float shiftX = (h21(vec2(slab, beat)) - 0.5) * 0.12;
        col = scene(vec2(fract(uv.x + shiftX), uv.y), TIME - 60.0 / bpm, pal);   /* frozen */
        col *= 0.85;
    } else {
        /* Codec blocks: the picture averaged over a coarse grid. */
        vec2 g = vec2(16.0, 9.0);
        vec2 bc = floor(uv * g);
        vec2 cuv = (bc + 0.5) / g;
        col = scene(cuv, TIME - mod(TIME, 0.125), pal);
        float wrong = step(0.82, h21(bc + beat * 1.7));
        col = floor(col * 6.0 + 0.5) / 6.0;
        col = mix(col, pal[2] * 1.1, wrong);
        vec2 f = fract(uv * g);
        col *= 0.9 + 0.1 * step(0.08, min(f.x, f.y));
    }

    /* Slab seams: thin bright sync lines where a failing slab begins. */
    float fy = fract(uv.y * nSlab);
    col += pal[2] * 0.5 * fails * step(fy, 1.5 / RENDERSIZE.y * nSlab) * (1.0 - blackout);

    col *= exposure;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
