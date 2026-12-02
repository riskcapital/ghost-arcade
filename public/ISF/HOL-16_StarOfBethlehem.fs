/*{
    "DESCRIPTION": "Sculptural anamorphic Star of Bethlehem with razor-crisp golden diffraction spikes, a delicate rotating inner filigree corona, soft atmospheric halo, and a pinpoint twinkling deep-night starfield that fades cleanly to pure black at the borders.",
    "CREDIT": "Ghost Arcade Holiday Collection",
    "ISFVSN": "2",
    "CATEGORIES": ["Generator", "Audio Reactive"],
    "INPUTS": [
        {"NAME": "colorMode", "TYPE": "long", "DEFAULT": 0,
         "VALUES": [0, 1, 2, 3, 4, 5],
         "LABELS": ["Champagne & Tungsten", "Nordic Glacier", "Classic Heritage", "Candlelight & Brass", "Midnight Silver", "Winter Aurora"]},
        {"NAME": "starSize", "TYPE": "float", "DEFAULT": 1.0, "MIN": 0.3, "MAX": 2.0},
        {"NAME": "spikeLength", "TYPE": "float", "DEFAULT": 1.0, "MIN": 0.2, "MAX": 2.2},
        {"NAME": "coronaFiligree", "TYPE": "float", "DEFAULT": 0.75, "MIN": 0.0, "MAX": 1.5},
        {"NAME": "elevation", "TYPE": "float", "DEFAULT": 0.05, "MIN": -0.35, "MAX": 0.35},
        {"NAME": "speed", "TYPE": "float", "DEFAULT": 0.45, "MIN": 0.0, "MAX": 2.0},
        {"NAME": "starfield", "TYPE": "float", "DEFAULT": 0.65, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "audioReact", "TYPE": "float", "DEFAULT": 0.35, "MIN": 0.0, "MAX": 1.0},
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

mat2 rot2(float a) {
    float c = cos(a), s = sin(a);
    return mat2(c, -s, s, c);
}

mat3 holidayPalette(int mode) {
    if (mode == 1) {        /* Nordic Glacier */
        return mat3(vec3(0.72, 0.91, 1.00), vec3(0.24, 0.58, 1.00), vec3(0.96, 0.99, 1.00));
    } else if (mode == 2) { /* Classic Heritage */
        return mat3(vec3(1.00, 0.80, 0.42), vec3(0.82, 0.18, 0.22), vec3(1.00, 0.96, 0.86));
    } else if (mode == 3) { /* Candlelight & Brass */
        return mat3(vec3(1.00, 0.70, 0.28), vec3(0.90, 0.42, 0.12), vec3(1.00, 0.94, 0.78));
    } else if (mode == 4) { /* Midnight Silver */
        return mat3(vec3(0.88, 0.92, 1.00), vec3(0.46, 0.56, 0.86), vec3(1.00, 1.00, 1.00));
    } else if (mode == 5) { /* Winter Aurora */
        return mat3(vec3(0.32, 0.96, 0.78), vec3(0.48, 0.44, 1.00), vec3(0.90, 1.00, 0.98));
    }
    /* 0: Champagne & Tungsten */
    return mat3(vec3(1.00, 0.84, 0.54), vec3(0.94, 0.64, 0.28), vec3(1.00, 0.97, 0.90));
}

/* Crisp tapered anamorphic diffraction ray along X and Y */
float crossSpikes(vec2 p, float lenX, float lenY, float px) {
    float wY = max(px * 1.4, 0.0032);
    float wX = max(px * 1.4, 0.0032);
    float rx = exp(-abs(p.y) / (wY + 0.004 * abs(p.x))) * exp(-abs(p.x) / max(lenX, 0.05));
    float ry = exp(-abs(p.x) / (wX + 0.004 * abs(p.y))) * exp(-abs(p.y) / max(lenY, 0.05));
    /* Razor inner core */
    float cx = exp(-abs(p.y) / max(px * 0.9, 0.0012)) * exp(-abs(p.x) / max(lenX * 0.85, 0.05));
    float cy = exp(-abs(p.x) / max(px * 0.9, 0.0012)) * exp(-abs(p.y) / max(lenY * 0.85, 0.05));
    return (rx + ry) * 0.55 + (cx + cy) * 0.85;
}

void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float px = 1.5 / res.y;

    float t = TIME * speed;
    float bass = audioBass * audioReact;
    float high = audioHigh * audioReact;
    float beat = audioBeat * audioReact;

    mat3 pal = holidayPalette(int(colorMode));

    /* +y is DOWN in Ghost Arcade native render space, so +elevation lifts the star upward */
    vec2 p = uv + vec2(0.0, elevation);
    p /= max(starSize, 0.25);
    float r = length(p);
    float ang = atan(p.y, p.x);

    float breathe = 1.0 + 0.05 * sin(t * 1.3) + bass * 0.16;

    /* 1. Cardinal diffraction cross (extra-long vertical downward Bethlehem ray toward +y) */
    float downStretch = p.y > 0.0 ? 1.48 : 0.90;
    float mainCross = crossSpikes(p, 0.42 * spikeLength * breathe, 0.36 * spikeLength * downStretch * breathe, px / max(starSize, 0.25));

    /* 2. Secondary 45-degree filigree spikes */
    vec2 p45 = rot2(0.78539816 + 0.03 * sin(t * 0.7)) * p;
    float diagCross = crossSpikes(p45, 0.19 * spikeLength * breathe, 0.19 * spikeLength * breathe, px / max(starSize, 0.25)) * 0.55;

    /* 3. Subtle rotating 12-ray celestial corona + engraved inner ring */
    float rays = 0.5 + 0.5 * cos(ang * 12.0 - t * 0.55);
    float fineRays = pow(max(rays, 0.0), 8.0) * exp(-r * 6.5 / max(spikeLength, 0.4)) * coronaFiligree;
    float ringR = 0.115 * breathe;
    float ringD = abs(r - ringR);
    float ringAA = max(px * 1.4 / max(starSize, 0.25), 0.0022);
    float ring = (1.0 - smoothstep(0.0, ringAA * 2.2, ringD)) * 0.35 * coronaFiligree
               * (0.55 + 0.45 * cos(ang * 8.0 + t * 0.4));

    /* 4. Soft glowing nucleus + wide warm atmospheric bloom */
    float core = exp(-r * r * 190.0) * 2.4;
    float innerHalo = exp(-r * 7.5) * 0.72 * breathe;
    float outerHalo = exp(-r * 2.6) * 0.22 * (1.0 + bass * 0.25);

    vec3 col = pal[2] * (core + mainCross * 0.85)
             + pal[0] * (innerHalo + diagCross * 0.95 + fineRays * 0.75 + ring)
             + pal[1] * outerHalo;

    /* 5. Pinpoint twinkling deep-night starfield (aspect-safe across 3840x1080) */
    if (starfield > 0.01) {
        for (int s = 0; s < 2; s++) {
            float sf = float(s);
            float scale = mix(11.0, 22.0, sf);
            vec2 sp = uv * scale + vec2(sf * 19.3, sf * 7.1);
            vec2 sid = floor(sp);
            vec2 sfv = fract(sp) - 0.5;
            float h = hash21(sid + sf * 53.0);
            if (h > mix(0.95, 0.72, starfield)) {
                vec2 rnd = hash22(sid * 1.7 + sf * 11.0);
                vec2 d = sfv - (rnd - 0.5) * 0.65;
                float sd = length(d);
                float sr = mix(0.028, 0.055, rnd.x);
                float aa = max(px * scale * 1.1, sr * 0.55);
                float dotMask = 1.0 - smoothstep(sr * 0.35, sr + aa, sd);
                float tw = 0.45 + 0.55 * sin(TIME * (1.6 + rnd.y * 3.5) + h * 90.0);
                tw = pow(max(tw, 0.0), 2.5) * (1.0 + high * 0.8 + beat * 0.35);
                /* Tiny star cross on brightest background stars */
                float microCross = (exp(-abs(d.y) / max(aa * 0.5, 0.01)) * exp(-abs(d.x) / (sr * 3.5))
                                 + exp(-abs(d.x) / max(aa * 0.5, 0.01)) * exp(-abs(d.y) / (sr * 3.5))) * 0.28 * step(0.88, h);
                vec3 stCol = mix(pal[0], pal[2], rnd.x);
                col += stCol * (dotMask + microCross) * tw * mix(0.75, 0.42, sf) * starfield;
            }
        }
    }

    /* Clean frame-edge vignette so starfield never clips harshly on projected gables */
    vec2 edge = min(gl_FragCoord.xy / res, 1.0 - gl_FragCoord.xy / res);
    float frameFade = smoothstep(0.0, 0.04, min(edge.x, edge.y));
    col *= frameFade;

    col *= exposure;
    col = col / (1.0 + 0.32 * col);
    col *= smoothstep(0.0005, 0.003, max(col.r, max(col.g, col.b)));

    gl_FragColor = vec4(col, 1.0);
}
