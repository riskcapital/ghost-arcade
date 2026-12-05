/*{
    "DESCRIPTION": "Multi-depth architectural winter snowfall on pure black. Five parallax depth planes combine soft foreground bokeh flakes, crisp midground 6-point snow crystals, and fine distant flurries driven by organic crosswind gusts. Designed for clean Add/Screen projection overlays across entire houses or wide 3840x1080 walls.",
    "CREDIT": "Ghost Arcade Holiday Collection",
    "ISFVSN": "2",
    "CATEGORIES": ["Generator", "Audio Reactive"],
    "INPUTS": [
        {"NAME": "colorMode", "TYPE": "long", "DEFAULT": 1,
         "VALUES": [0, 1, 2, 3, 4, 5],
         "LABELS": ["Champagne & Tungsten", "Nordic Glacier", "Classic Heritage", "Candlelight & Brass", "Midnight Silver", "Winter Aurora"]},
        {"NAME": "density", "TYPE": "float", "DEFAULT": 0.65, "MIN": 0.1, "MAX": 1.0},
        {"NAME": "fallSpeed", "TYPE": "float", "DEFAULT": 0.55, "MIN": 0.05, "MAX": 2.0},
        {"NAME": "wind", "TYPE": "float", "DEFAULT": 0.25, "MIN": -1.0, "MAX": 1.0},
        {"NAME": "gustiness", "TYPE": "float", "DEFAULT": 0.40, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "flakeSize", "TYPE": "float", "DEFAULT": 1.0, "MIN": 0.4, "MAX": 2.0},
        {"NAME": "depthBokeh", "TYPE": "float", "DEFAULT": 0.65, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "sparkle", "TYPE": "float", "DEFAULT": 0.55, "MIN": 0.0, "MAX": 1.0},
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

mat3 holidayPalette(int mode) {
    if (mode == 0) {        /* Champagne & Tungsten */
        return mat3(vec3(1.00, 0.94, 0.84), vec3(1.00, 0.82, 0.56), vec3(1.00, 0.98, 0.94));
    } else if (mode == 2) { /* Classic Heritage */
        return mat3(vec3(0.98, 0.96, 0.94), vec3(1.00, 0.84, 0.62), vec3(0.86, 0.92, 1.00));
    } else if (mode == 3) { /* Candlelight & Brass */
        return mat3(vec3(1.00, 0.90, 0.72), vec3(1.00, 0.72, 0.38), vec3(1.00, 0.96, 0.88));
    } else if (mode == 4) { /* Midnight Silver */
        return mat3(vec3(0.92, 0.95, 1.00), vec3(0.70, 0.78, 0.96), vec3(1.00, 1.00, 1.00));
    } else if (mode == 5) { /* Winter Aurora */
        return mat3(vec3(0.84, 0.99, 0.95), vec3(0.45, 0.92, 0.82), vec3(0.74, 0.68, 1.00));
    }
    /* 1: Nordic Glacier */
    return mat3(vec3(0.92, 0.97, 1.00), vec3(0.64, 0.86, 1.00), vec3(1.00, 1.00, 1.00));
}

/* Crisp 6-fold snow crystal shape for midground flakes */
float crystalShape(vec2 p, float r, float rot) {
    float c = cos(rot), s = sin(rot);
    p = mat2(c, -s, s, c) * p;
    float a = atan(p.y, p.x);
    float d = length(p);
    float star = 0.72 + 0.28 * cos(a * 6.0);
    return d / max(r * star, 0.0001);
}

void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float px = 1.5 / res.y;

    float high = audioHigh * audioReact;
    float bass = audioBass * audioReact;
    float t = TIME * fallSpeed;

    mat3 pal = holidayPalette(int(colorMode));
    vec3 col = vec3(0.0);

    /* 5 parallax depth layers: 0 = distant fine flurries, 4 = near soft bokeh */
    for (int layer = 0; layer < 5; layer++) {
        float lf = float(layer);
        float z = lf / 4.0; /* 0 (far) .. 1 (near) */

        float gridScale = mix(18.0, 4.2, z * z) / max(flakeSize, 0.35);
        float layerSpeed = mix(0.26, 1.05, z) * (1.0 + bass * 0.15);

        /* Smooth crosswind + slow undulating gusts */
        float gust = gustiness * (0.35 * sin(TIME * 0.37 + lf * 1.3) + 0.18 * sin(TIME * 0.83 - lf));
        vec2 drift = vec2(-(wind + gust) * mix(0.4, 1.2, z), layerSpeed) * t;

        vec2 p = uv * gridScale + drift + vec2(lf * 7.31, lf * 3.17);
        vec2 cell = floor(p);
        vec2 f = fract(p) - 0.5;

        /* Check 3x3 neighborhood so large foreground bokeh flakes never clip cell edges */
        for (int oy = -1; oy <= 1; oy++) {
            for (int ox = -1; ox <= 1; ox++) {
                vec2 nb = vec2(float(ox), float(oy));
                vec2 id = cell + nb;
                float presence = hash21(id + lf * 41.0);
                float thresh = mix(0.92, 0.18, density);
                if (presence < thresh) continue;

                vec2 rnd = hash22(id * 1.37 + lf * 19.3);
                /* Gentle organic flutter while falling */
                float swayPhase = TIME * (0.9 + rnd.x * 1.4) + rnd.y * TAU;
                vec2 flutter = vec2(sin(swayPhase) * 0.18, cos(swayPhase * 0.7) * 0.08);
                vec2 center = nb + (rnd - 0.5) * 0.62 + flutter;

                vec2 d = f - center;
                float r = mix(0.055, 0.155, rnd.x) * mix(0.75, 1.25, z);
                float pixelInCell = px * gridScale;

                float alpha = 0.0;
                if (layer >= 3) {
                    /* Near bokeh lens disc with soft rim */
                    float blur = max(pixelInCell * 1.5, r * mix(0.25, 0.95, depthBokeh * z));
                    float dist = length(d);
                    float disc = 1.0 - smoothstep(r - blur, r + blur, dist);
                    float rim = smoothstep(r * 0.45, r * 0.92, dist) * disc * 0.25 * depthBokeh;
                    alpha = (disc * 0.55 + rim) * mix(0.75, 0.42, depthBokeh * z);
                } else if (layer == 2) {
                    /* Crisp midground 6-point crystal */
                    float rot = TIME * (rnd.y - 0.5) * 1.4 + rnd.x * TAU;
                    float cd = crystalShape(d, r * 1.15, rot);
                    float aa = max(pixelInCell / max(r, 0.01), 0.14);
                    alpha = (1.0 - smoothstep(1.0 - aa, 1.0 + aa, cd)) * 0.85;
                } else {
                    /* Distant pinpoint flurry */
                    float dist = length(d);
                    float aa = max(pixelInCell * 1.2, r * 0.55);
                    alpha = (1.0 - smoothstep(r * 0.5 - aa, r * 0.5 + aa, dist)) * mix(0.35, 0.68, z);
                }

                /* Specular ice glint */
                float tw = 0.5 + 0.5 * sin(TIME * (2.5 + rnd.y * 4.0) + presence * 60.0);
                float glint = pow(max(tw, 0.0), 8.0) * sparkle * (0.8 + 1.2 * high);

                vec3 tint = mix(pal[0], pal[1], rnd.y * 0.65);
                tint = mix(tint, pal[2], glint * 0.7);
                col += tint * alpha * (1.0 + glint * 1.4);
            }
        }
    }

    col *= exposure;
    col = col / (1.0 + 0.25 * col);
    col *= smoothstep(0.0005, 0.003, max(col.r, max(col.g, col.b)));

    gl_FragColor = vec4(col, 1.0);
}
