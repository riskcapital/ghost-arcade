/*{
    "DESCRIPTION": "Suspended architectural catenary garlands of warm-filament glass bulbs. Multiple depth-layered strands hang with natural gravity sag, gentle wind sway, realistic inner filament cores, soft halation, and refined dimmer chases on a pure black projection floor.",
    "CREDIT": "Ghost Arcade Holiday Collection",
    "ISFVSN": "2",
    "CATEGORIES": ["Generator", "Audio Reactive"],
    "INPUTS": [
        {"NAME": "colorMode", "TYPE": "long", "DEFAULT": 0,
         "VALUES": [0, 1, 2, 3, 4, 5],
         "LABELS": ["Champagne & Tungsten", "Nordic Glacier", "Classic Heritage", "Candlelight & Brass", "Midnight Silver", "Winter Aurora"]},
        {"NAME": "strands", "TYPE": "float", "DEFAULT": 3.0, "MIN": 1.0, "MAX": 6.0},
        {"NAME": "bulbsPerStrand", "TYPE": "float", "DEFAULT": 16.0, "MIN": 6.0, "MAX": 32.0},
        {"NAME": "sag", "TYPE": "float", "DEFAULT": 0.22, "MIN": 0.04, "MAX": 0.45},
        {"NAME": "bulbSize", "TYPE": "float", "DEFAULT": 1.0, "MIN": 0.4, "MAX": 2.0},
        {"NAME": "chaseMode", "TYPE": "long", "DEFAULT": 1,
         "VALUES": [0, 1, 2, 3, 4],
         "LABELS": ["Steady", "Breathing", "Wave", "Twinkle", "Alternating"]},
        {"NAME": "speed", "TYPE": "float", "DEFAULT": 0.55, "MIN": 0.0, "MAX": 2.5},
        {"NAME": "sway", "TYPE": "float", "DEFAULT": 0.35, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "halation", "TYPE": "float", "DEFAULT": 1.0, "MIN": 0.2, "MAX": 2.0},
        {"NAME": "wireVisibility", "TYPE": "float", "DEFAULT": 0.45, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "audioReact", "TYPE": "float", "DEFAULT": 0.35, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "exposure", "TYPE": "float", "DEFAULT": 1.0, "MIN": 0.3, "MAX": 2.0}
    ]
}*/

#ifdef GL_ES
precision highp float;
#endif

const float TAU = 6.28318530718;

float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
}

mat3 holidayPalette(int mode) {
    if (mode == 1) {        /* Nordic Glacier */
        return mat3(vec3(0.76, 0.93, 1.00), vec3(0.32, 0.72, 1.00), vec3(0.95, 0.98, 1.00));
    } else if (mode == 2) { /* Classic Heritage */
        return mat3(vec3(1.00, 0.76, 0.42), vec3(0.88, 0.14, 0.18), vec3(0.18, 0.62, 0.34));
    } else if (mode == 3) { /* Candlelight & Brass */
        return mat3(vec3(1.00, 0.64, 0.22), vec3(0.96, 0.42, 0.10), vec3(1.00, 0.90, 0.66));
    } else if (mode == 4) { /* Midnight Silver */
        return mat3(vec3(0.88, 0.91, 0.98), vec3(0.56, 0.64, 0.86), vec3(1.00, 0.98, 0.95));
    } else if (mode == 5) { /* Winter Aurora */
        return mat3(vec3(0.26, 0.96, 0.72), vec3(0.36, 0.56, 1.00), vec3(0.76, 0.44, 0.98));
    }
    /* 0: Champagne & Tungsten */
    return mat3(vec3(1.00, 0.82, 0.52), vec3(1.00, 0.68, 0.34), vec3(1.00, 0.95, 0.84));
}

float chaseDimmer(float id, float u, float t, int mode, float beat) {
    float rnd = hash11(id * 17.31 + 3.7);
    if (mode == 0) {
        return 0.94 + 0.06 * sin(t * 1.4 + rnd * TAU);
    } else if (mode == 1) {
        return 0.58 + 0.42 * (0.5 + 0.5 * sin(t * 1.2 + u * 2.2 + rnd * 1.5));
    } else if (mode == 2) {
        float w = 0.5 + 0.5 * sin(u * TAU * 2.0 - t * 2.6);
        return 0.28 + 0.72 * w * w;
    } else if (mode == 3) {
        float tw = 0.5 + 0.5 * sin(t * (2.2 + rnd * 3.8) + rnd * TAU);
        float glint = pow(max(tw, 0.0), 4.0);
        return 0.35 + 0.65 * glint + beat * 0.22 * rnd;
    }
    /* 4: Alternating */
    float phase = step(0.5, fract(id * 0.5));
    float alt = 0.5 + 0.5 * sin(t * 2.4 + phase * 3.14159265);
    return 0.24 + 0.76 * smoothstep(0.15, 0.85, alt);
}

void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float aspect = res.x / res.y;
    float px = 1.5 / res.y;

    float t = TIME * speed;
    float bass = audioBass * audioReact;
    float high = audioHigh * audioReact;
    float beat = audioBeat * audioReact;

    mat3 pal = holidayPalette(int(colorMode));
    int nStrands = int(clamp(floor(strands + 0.5), 1.0, 6.0));
    float nBulbs = floor(bulbsPerStrand + 0.5);
    int cMode = int(chaseMode);

    vec3 col = vec3(0.0);

    for (int s = 0; s < 6; s++) {
        if (s >= nStrands) break;
        float sf = float(s);
        float depth = (nStrands == 1) ? 1.0 : mix(0.52, 1.0, sf / float(nStrands - 1));
        float seed = sf * 13.7 + 1.9;

        /* Wide architectural sweeps across 16:9 and 3840x1080 ultrawide walls */
        float archSpan = mix(1.95, 2.45, hash11(seed));
        float xShift = (hash11(seed + 4.1) - 0.5) * 0.45;
        float localX = uv.x + xShift;
        float archIdx = floor(localX / archSpan + 0.5);
        float ax = (localX - archIdx * archSpan) / (archSpan * 0.5); /* -1 .. 1 */

        float topAnchor = mix(-0.44, -0.02, sf / max(float(nStrands), 1.0))
                        + (hash11(seed + 8.3) - 0.5) * 0.08;
        float wind = sway * 0.024 * depth * sin(TIME * (0.75 + 0.25 * hash11(seed + 2.2)) + archIdx * 1.7 + sf);
        float archSag = sag * (0.85 + 0.30 * hash11(seed + 6.7)) * depth;

        /* Hanging catenary curve y(ax): +y is DOWN, graceful U-dip in center of span */
        float catY = topAnchor + archSag * (1.0 - ax * ax) + wind * (1.0 - ax * ax);
        float slope = -2.0 * archSag * ax / (archSpan * 0.5);
        float wireDist = abs(uv.y - catY) / sqrt(1.0 + slope * slope);

        /* Subtle warm-lit architectural cord */
        float wireThick = max(px * 0.85, 0.0017 * depth);
        float wireMask = (1.0 - smoothstep(wireThick * 0.5, wireThick * 1.6, wireDist)) * wireVisibility * depth;
        vec3 wireCol = mix(vec3(0.05, 0.042, 0.036), pal[0] * 0.22, 0.40);

        /* Nearest bulbs along this catenary (5-bulb neighborhood wraps seamlessly across adjacent arches) */
        float cellF = (ax * 0.5 + 0.5) * nBulbs;
        float baseCell = floor(cellF);

        vec3 strandCol = vec3(0.0);
        float localGlow = 0.0;

        for (int k = -2; k <= 2; k++) {
            float rawCid = baseCell + float(k);
            float archOffset = floor(rawCid / nBulbs);
            float cid = rawCid - archOffset * nBulbs;
            float bArchIdx = archIdx + archOffset;

            float bu = (cid + 0.5) / nBulbs;           /* 0 .. 1 along arch */
            float bax = bu * 2.0 - 1.0;                /* -1 .. 1 */
            float bx = bArchIdx * archSpan + bax * (archSpan * 0.5) - xShift;
            float bWind = sway * 0.026 * depth * sin(TIME * (0.75 + 0.25 * hash11(seed + 2.2)) + bArchIdx * 1.7 + sf);
            float bCurveY = topAnchor + archSag * (1.0 - bax * bax) + bWind * (1.0 - bax * bax);

            /* Pendant socket + bulb hanging DOWNWARD (+y) below the wire */
            float dropLen = (0.020 + 0.010 * hash11(cid * 7.1 + seed)) * depth * bulbSize;
            float pendulum = bWind * 1.6 * sin(TIME * 1.6 + cid * 0.9 + sf);
            vec2 sockPos = vec2(bx, bCurveY);
            vec2 bPos = vec2(bx + pendulum * 0.25, bCurveY + dropLen);

            /* Short vertical drop stem from cord to bulb socket */
            vec2 pa = uv - sockPos;
            vec2 ba = (bPos - sockPos) * 0.72;
            float hStem = clamp(dot(pa, ba) / max(dot(ba, ba), 0.00001), 0.0, 1.0);
            float stemDist = length(pa - ba * hStem);
            float stemMask = (1.0 - smoothstep(wireThick * 0.45, wireThick * 1.4, stemDist)) * wireVisibility * depth;

            vec2 dVec = uv - bPos;
            /* Gentle Edison teardrop elongation hanging downward */
            vec2 bulbVec = vec2(dVec.x, (dVec.y - 0.002 * depth) * 0.80);
            float dist = length(bulbVec);
            float rawDist = length(dVec);

            float uid = cid + bArchIdx * 37.0 + sf * 113.0;
            float dim = chaseDimmer(uid, bu, t, cMode, beat);
            dim *= (1.0 + bass * 0.35);

            /* Pick bulb tint from the 3-colour holiday palette */
            float pick = hash11(uid * 3.17);
            vec3 tint = (pick < 0.55) ? pal[0] : (pick < 0.85 ? pal[1] : pal[2]);

            float r = (0.0095 + 0.0028 * hash11(uid * 5.9)) * bulbSize * depth;
            float soft = max(px * 1.2, mix(r * 1.5, r * 0.24, depth));

            /* Glass envelope + bright incandescent filament core */
            float glass = 1.0 - smoothstep(r - soft, r + soft, dist);
            float filament = exp(-dist * dist / max(r * r * 0.28, px * px));

            /* Smooth radial window so wide halation tapers cleanly to zero before neighborhood boundary */
            float maxSpan = (archSpan / nBulbs) * 2.1;
            float winFade = 1.0 - smoothstep(maxSpan * 0.55, maxSpan, rawDist);

            /* Optical halation (inner bloom + wide warm atmospheric scatter) */
            float haloInner = exp(-rawDist / max(r * 2.8 * halation, px * 2.0)) * 0.56 * winFade;
            float haloOuter = exp(-rawDist / max(r * 8.5 * halation, px * 4.0)) * 0.15 * winFade;

            /* Crisp 4-point subtle star cross on foreground bright bulbs */
            float starX = exp(-abs(dVec.y) / max(px * 1.4, r * 0.18)) * exp(-abs(dVec.x) / max(r * 4.2, px * 4.0));
            float starY = exp(-abs(dVec.x) / max(px * 1.4, r * 0.18)) * exp(-abs(dVec.y) / max(r * 4.2, px * 4.0));
            float star = (starX + starY) * 0.22 * depth * (0.65 + 0.6 * high) * winFade;

            vec3 coreCol = mix(tint, vec3(1.0, 0.99, 0.96), 0.74);
            vec3 bulbLight = coreCol * (filament * 1.90 + glass * 0.58)
                           + tint * (haloInner + haloOuter + star) * halation;

            float depthFade = mix(0.42, 1.0, depth);
            strandCol += bulbLight * dim * depthFade;
            strandCol += wireCol * (0.45 + 1.8 * dim) * stemMask;
            localGlow += (haloInner + haloOuter) * dim;
        }

        /* Wire catches warm specular bounce from nearby bulbs */
        col += wireCol * (0.35 + localGlow * 2.2) * wireMask;
        col += strandCol;
    }

    col *= exposure;
    /* Filmic highlight rolloff, preserving pure #000000 floor */
    col = col / (1.0 + 0.28 * col);
    col *= smoothstep(0.0005, 0.003, max(col.r, max(col.g, col.b)));

    gl_FragColor = vec4(col, 1.0);
}
