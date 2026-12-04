/*{
    "DESCRIPTION": "Datamosh on liquid enamel. Glossy blobs of coloured enamel slide over each other; on every beat the stream takes a clean keyframe, then the keyframe goes missing and the old picture is dragged along by the new motion, macroblock by macroblock, until the next beat cleans it up. The mosh spreads out from a different point each beat, so it grows across a mapped wall instead of switching on all at once. Bass widens the spread, beats hit the keyframe.",
    "CREDIT": "Ghost Arcade glitch pack",
    "ISFVSN": "2",
    "CATEGORIES": ["Generator", "Glitch", "Audio Reactive"],
    "INPUTS": [
        {"NAME": "colorMode", "TYPE": "long", "DEFAULT": 0,
         "VALUES": [0, 1, 2, 3, 4, 5, 6],
         "LABELS": ["Candy Enamel", "Oxide", "Cobalt", "Tar", "Bone", "Toxic", "Pearl"]},
        {"NAME": "mosh",      "TYPE": "float", "DEFAULT": 0.65, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "blockSize", "TYPE": "float", "DEFAULT": 40.0, "MIN": 12.0, "MAX": 120.0},
        {"NAME": "drag",      "TYPE": "float", "DEFAULT": 0.60, "MIN": 0.00, "MAX": 1.50},
        {"NAME": "flow",      "TYPE": "float", "DEFAULT": 0.35, "MIN": 0.00, "MAX": 1.50},
        {"NAME": "gloss",     "TYPE": "float", "DEFAULT": 0.70, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "beatsPerKey","TYPE": "long", "DEFAULT": 1,
         "VALUES": [1, 2, 4], "LABELS": ["Every beat", "Every 2 beats", "Every bar"]},
        {"NAME": "exposure",  "TYPE": "float", "DEFAULT": 1.00, "MIN": 0.20, "MAX": 2.00}
    ]
}*/

#ifdef GL_ES
precision highp float;
#endif

/*
 * A real datamosh happens when a video loses its keyframe: the decoder keeps
 * applying the new frames' motion vectors to the last picture it had, so old
 * colour gets pushed around by new movement. One pass can do that without any
 * history, because the picture here is a function of time: the "old picture"
 * is just the scene evaluated at the keyframe's time, and the "new motion" is
 * the flow of the scene since then. Each macroblock gets one motion vector,
 * so the drag is blocky, and inside the block the drag stretches along the
 * vector, which gives the smeared streaks.
 */

const float TAU = 6.28318530718;

float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

vec2 h22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
}

mat3 paletteFor(int mode) {
    vec3 body, deep, accent;
    if (mode == 1) {            /* Oxide - rust orange, burnt ground, gold */
        body = vec3(1.00, 0.42, 0.10); deep = vec3(0.10, 0.025, 0.015); accent = vec3(1.00, 0.84, 0.42);
    } else if (mode == 2) {     /* Cobalt - glaze blue and ice */
        body = vec3(0.10, 0.36, 1.00); deep = vec3(0.008, 0.02, 0.08); accent = vec3(0.66, 0.94, 1.00);
    } else if (mode == 3) {     /* Tar - oxblood in black */
        body = vec3(0.42, 0.04, 0.07); deep = vec3(0.006, 0.005, 0.008); accent = vec3(0.95, 0.28, 0.16);
    } else if (mode == 4) {     /* Bone - white enamel, charcoal */
        body = vec3(0.82, 0.81, 0.78); deep = vec3(0.03, 0.03, 0.034); accent = vec3(0.40, 0.40, 0.42);
    } else if (mode == 5) {     /* Toxic - lime against violet */
        body = vec3(0.55, 1.00, 0.08); deep = vec3(0.03, 0.01, 0.06); accent = vec3(0.58, 0.16, 1.00);
    } else if (mode == 6) {     /* Pearl - lilac, blush and cream */
        body = vec3(0.86, 0.70, 1.00); deep = vec3(0.10, 0.07, 0.14); accent = vec3(1.00, 0.80, 0.74);
    } else {                    /* Candy Enamel - magenta and cyan */
        body = vec3(1.00, 0.16, 0.56); deep = vec3(0.04, 0.015, 0.12); accent = vec3(0.08, 0.88, 1.00);
    }
    return mat3(body, deep, accent);
}

vec2 blobCentre(int i, float t) {
    float fi = float(i);
    return vec2(sin(t * (0.31 + 0.07 * fi) + fi * 1.9) * 1.15,
                cos(t * (0.27 + 0.05 * fi) + fi * 2.7) * 0.60);
}

float blobRadius(int i) {
    return 0.34 + 0.10 * mod(float(i) * 1.7, 1.0);
}

float field(vec2 p, float t) {
    float f = 0.0;
    for (int i = 0; i < 6; i++) {
        vec2 d = p - blobCentre(i, t);
        float r = blobRadius(i);
        f += r * r / (dot(d, d) + 0.004);
    }
    return f;
}

/* The enamel: a height field over the blob field, lit from the upper left. */
vec3 scene(vec2 p, float t, mat3 pal) {
    float f = field(p, t);
    vec3 tint = vec3(0.0);
    float wsum = 0.0;
    for (int i = 0; i < 6; i++) {
        vec2 d = p - blobCentre(i, t);
        float r = blobRadius(i);
        float w = r * r / (dot(d, d) + 0.004);
        w *= w;
        float k = mod(float(i), 3.0);
        vec3 c = k < 0.5 ? pal[0] : (k < 1.5 ? pal[2] : mix(pal[0], pal[2], 0.5));
        tint += c * w;
        wsum += w;
    }
    tint /= max(wsum, 1e-4);

    float e = 0.004;
    float fx = field(p + vec2(e, 0.0), t);
    float fy = field(p + vec2(0.0, e), t);
    float h = smoothstep(0.85, 3.0, f);
    vec3 n = normalize(vec3(-(fx - f) / e * 0.035, -(fy - f) / e * 0.035, 1.0));
    vec3 l = normalize(vec3(-0.5, 0.6, 0.65));
    float diff = max(dot(n, l), 0.0);
    vec3 hv = normalize(l + vec3(0.0, 0.0, 1.0));
    float spec = pow(max(dot(n, hv), 0.0), 60.0) * gloss;
    float fres = pow(1.0 - n.z, 2.0);

    float inside = smoothstep(0.98, 1.02, f);
    vec3 enamel = tint * (0.42 + 0.90 * diff) + vec3(1.0) * spec * 1.2 + pal[2] * fres * 0.5;
    enamel *= 0.75 + 0.35 * h;

    /* Ground: the deep colour with a soft glow under the enamel. */
    float glow = smoothstep(0.25, 1.0, f);
    vec3 ground = pal[1] * (0.9 + 0.6 * glow) + tint * glow * 0.10;
    return mix(ground, enamel, inside);
}

/* Motion of the enamel at a point: the field's curl, so streaks follow the swirl. */
vec2 motion(vec2 p, float t) {
    float e = 0.03;
    float f = field(p, t);
    float fx = field(p + vec2(e, 0.0), t) - f;
    float fy = field(p + vec2(0.0, e), t) - f;
    vec2 c = vec2(fy, -fx);
    float m = length(c);
    return m > 1e-5 ? c / m : vec2(1.0, 0.0);
}

void main() {
    mat3 pal = paletteFor(int(colorMode));
    float aspect = RENDERSIZE.x / RENDERSIZE.y;
    vec2 uv = isf_FragNormCoord.xy;
    vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * 2.0;

    /* Keyframe clock: tempo from the analyser, 120 when there is none. */
    float bpm = audioBPM > 30.0 ? audioBPM : 120.0;
    float per = float(beatsPerKey);
    float bt = TIME * bpm / 60.0 / per;
    float key = floor(bt);
    float ph = fract(bt);
    float tKey = key * per * 60.0 / bpm;
    float age = TIME - tKey;
    float bass = clamp(audioBass, 0.0, 1.0);
    float hit = clamp(audioBeat, 0.0, 1.0);

    float t = TIME * (0.6 + 0.4 * flow);
    float tk = tKey * (0.6 + 0.4 * flow);

    /* Macroblocks, sized against a 1080-line picture. */
    float bs = blockSize * RENDERSIZE.y / 1080.0;
    vec2 cell = floor(gl_FragCoord.xy / bs);
    vec2 inCell = fract(gl_FragCoord.xy / bs);
    vec2 cellUV = (cell + 0.5) * bs / RENDERSIZE.xy;

    /* The mosh grows from a seed point picked per keyframe. */
    vec2 seed = h22(vec2(key, 3.7)) * vec2(aspect, 1.0);
    float dist = length(cellUV * vec2(aspect, 1.0) - seed);
    float r = mix(h21(floor(cell / 3.0) + key * 17.13), h21(cell + key * 5.3), 0.3);
    float reach = ph * (0.6 + 1.6 * mosh) * (1.0 + 0.5 * bass) * aspect;
    float moshed = step(dist, reach + r * 0.45) * step(r, 0.15 + 0.80 * mosh);

    vec3 col;
    if (moshed > 0.5) {
        /* Old keyframe pixels carried along the scene's own flow: trace the
           pixel back through the swirl it was pushed by, a few steps, so the
           colour smears round the curves the enamel is moving along. The
           block adds its own vector on top: that is the blocky slip. */
        vec2 kick = (h22(floor(cell / 3.0) + key) - 0.5) * 0.12;
        float push = age * drag * (1.4 + 1.5 * flow);
        vec2 q = p;
        for (int k = 0; k < 4; k++) {
            q -= (motion(q, tk) + kick) * push * 0.25;
        }
        col = scene(q, tk, pal);
        /* Residue of a missing frame: the bright colour steps a little. */
        float lum = dot(col, vec3(0.3, 0.55, 0.15));
        col = mix(col, floor(col * 10.0 + 0.5) / 10.0, smoothstep(0.15, 0.4, lum));
    } else {
        col = scene(p, t, pal);
    }

    /* The keyframe landing: a short lift of the clean picture. */
    float land = exp(-ph * 10.0) * (0.35 + 0.65 * hit);
    col *= 1.0 + 0.25 * land;

    col *= exposure;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
