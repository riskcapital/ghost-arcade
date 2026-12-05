/*{
    "DESCRIPTION": "Architectural house-window simulator for projection mapping. Turns dark masked windows into warmly inhabited holiday rooms with soft hearth/candlelight flicker, gentle swaying sheer curtain folds, optional wooden pane mullions, and delicate frost condensation in the glass corners.",
    "CREDIT": "Ghost Arcade Holiday Collection",
    "ISFVSN": "2",
    "CATEGORIES": ["Generator", "Audio Reactive"],
    "INPUTS": [
        {"NAME": "colorMode", "TYPE": "long", "DEFAULT": 0,
         "VALUES": [0, 1, 2, 3, 4, 5],
         "LABELS": ["Champagne & Tungsten", "Nordic Glacier", "Classic Heritage", "Candlelight & Brass", "Midnight Silver", "Winter Aurora"]},
        {"NAME": "mullionLayout", "TYPE": "long", "DEFAULT": 2,
         "VALUES": [0, 1, 2, 3],
         "LABELS": ["None (Open Glass)", "2x2 Panes", "2x3 Classic", "3x3 Grand"]},
        {"NAME": "mullionWidth", "TYPE": "float", "DEFAULT": 0.032, "MIN": 0.01, "MAX": 0.08},
        {"NAME": "hearthGlow", "TYPE": "float", "DEFAULT": 0.85, "MIN": 0.0, "MAX": 1.5},
        {"NAME": "candleFlicker", "TYPE": "float", "DEFAULT": 0.45, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "curtains", "TYPE": "float", "DEFAULT": 0.55, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "frostCorners", "TYPE": "float", "DEFAULT": 0.45, "MIN": 0.0, "MAX": 1.0},
        {"NAME": "speed", "TYPE": "float", "DEFAULT": 0.55, "MIN": 0.0, "MAX": 2.0},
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

float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}

float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
        v += a * noise2(p);
        p = mat2(1.6, 1.2, -1.2, 1.6) * p + vec2(3.7, 1.9);
        a *= 0.5;
    }
    return v;
}

mat3 holidayPalette(int mode) {
    if (mode == 1) {        /* Nordic Glacier */
        return mat3(vec3(0.68, 0.88, 1.00), vec3(0.24, 0.52, 0.88), vec3(0.94, 0.98, 1.00));
    } else if (mode == 2) { /* Classic Heritage */
        return mat3(vec3(1.00, 0.72, 0.36), vec3(0.76, 0.18, 0.14), vec3(1.00, 0.92, 0.72));
    } else if (mode == 3) { /* Candlelight & Brass */
        return mat3(vec3(1.00, 0.58, 0.18), vec3(0.84, 0.30, 0.06), vec3(1.00, 0.88, 0.58));
    } else if (mode == 4) { /* Midnight Silver */
        return mat3(vec3(0.82, 0.88, 0.98), vec3(0.36, 0.44, 0.68), vec3(0.96, 0.98, 1.00));
    } else if (mode == 5) { /* Winter Aurora */
        return mat3(vec3(0.28, 0.90, 0.74), vec3(0.32, 0.40, 0.92), vec3(0.86, 0.98, 0.96));
    }
    /* 0: Champagne & Tungsten */
    return mat3(vec3(1.00, 0.78, 0.44), vec3(0.86, 0.46, 0.16), vec3(1.00, 0.94, 0.78));
}

void main() {
    vec2 res = RENDERSIZE.xy;
    vec2 nUv = gl_FragCoord.xy / res;        /* 0..1 inside mapped window quad */
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float px = 1.5 / res.y;

    float t = TIME * speed;
    float bass = audioBass * audioReact;
    float high = audioHigh * audioReact;

    mat3 pal = holidayPalette(int(colorMode));

    /* 1. Warm inhabited interior lighting (+y is DOWN: nUv.y=0 top, nUv.y=1 bottom sill) */
    float flick = 1.0 + candleFlicker * (0.11 * sin(t * 5.3) + 0.07 * sin(t * 11.7 + 1.4) + 0.05 * sin(t * 2.1));
    flick *= (1.0 + bass * 0.25);

    /* Hearth glow rising from lower-left + warm table lamp mid-right */
    vec2 hearthPos = vec2(0.40 + 0.035 * sin(t * 1.7), 0.86);
    float dHearth = length((nUv - hearthPos) * vec2(1.0, 1.20));
    float hearth = exp(-dHearth * 2.2) * hearthGlow * flick;

    vec2 lampPos = vec2(0.67, 0.44);
    float dLamp = length((nUv - lampPos) * vec2(1.15, 1.0));
    float lamp = exp(-dLamp * 2.6) * 0.62;

    /* Subtle interior bokeh fairy lights (out-of-focus Christmas tree inside the room) */
    vec3 treeCol = vec3(0.0);
    float aspect = res.x / max(res.y, 1.0);
    /* Soft blurred evergreen pine silhouette standing inside right-center of the room */
    float treeH = clamp((nUv.y - 0.16) / 0.80, 0.0, 1.0);
    float treeHalfW = mix(0.015, 0.22, treeH);
    float treeEdge = abs(nUv.x - 0.66) - treeHalfW;
    float inTree = (1.0 - smoothstep(-0.04, 0.05, treeEdge)) * smoothstep(0.14, 0.22, nUv.y);

    for (int i = 0; i < 18; i++) {
        float fi = float(i);
        float row = (fi + 0.5) / 18.0;
        float ty = 0.20 + 0.68 * row;
        float spread = mix(0.025, 0.21, clamp((ty - 0.18) / 0.72, 0.0, 1.0));
        float tx = 0.66 + (hash21(vec2(fi, 2.7)) - 0.5) * 2.0 * spread;
        vec2 bp = vec2(tx, ty);
        float bd = length((nUv - bp) * vec2(aspect, 1.0));
        float br = 0.022 + 0.022 * hash21(vec2(fi, 5.1));
        float bCore = exp(-bd * bd / max(br * br * 0.28, 0.0001)) * 0.42;
        float bDisc = (1.0 - smoothstep(br * 0.55, br, bd)) * 0.28;
        float tw = 0.60 + 0.40 * sin(t * (1.7 + fi * 0.45) + fi * 2.1);
        vec3 bulbTint = mix(pal[0], pal[2], hash21(vec2(fi, 11.4)));
        treeCol += bulbTint * (bCore + bDisc) * tw;
    }

    /* Warm interior room gradient (glowing golden hearth below, cozy amber shadows above) */
    float vertWarmth = smoothstep(0.0, 1.0, nUv.y);
    vec3 roomCol = pal[1] * (0.09 + 0.16 * vertWarmth + 0.55 * hearth)
                 + pal[0] * (0.42 * hearth + 0.62 * lamp)
                 + pal[2] * exp(-dHearth * 4.5) * 0.58 * hearthGlow * flick;
    /* Subtle shadowy depth of the interior fir tree behind the twinkling fairy lights */
    roomCol = mix(roomCol, roomCol * 0.68, inTree * 0.55);
    roomCol += treeCol * (0.95 + 0.55 * high);

    /* Subtle tabletop brass taper candle silhouette + warm halo on lower left sill */
    vec2 candlePos = vec2(0.30, 0.79);
    vec2 cd = (nUv - candlePos) * vec2(aspect, 1.0);
    float flameY = cd.y + 0.028;
    float flame = exp(-length(vec2(cd.x * 2.4, flameY * 1.1)) * 28.0) * 1.45 * flick;
    float flameHalo = exp(-length(vec2(cd.x, flameY)) * 6.5) * 0.55 * flick;
    roomCol += pal[2] * flame + pal[0] * flameHalo;

    /* Soft interior vignette near top valance & bottom sill */
    float roomVig = smoothstep(0.0, 0.18, nUv.y) * smoothstep(0.0, 0.14, 1.0 - nUv.y)
                  * smoothstep(0.0, 0.08, nUv.x) * smoothstep(0.0, 0.08, 1.0 - nUv.x);
    roomCol *= mix(0.42, 1.0, roomVig);

    /* 2. Architectural draped sheer linen curtains parted from top & gathered at tie-backs */
    if (curtains > 0.01) {
        float sideDist = min(nUv.x, 1.0 - nUv.x);
        /* Swooping classical drape: full at top (nUv.y=0), curves in at tie-back (0.60), gentle drop below */
        float topCurve = 0.25 * pow(max(1.0 - nUv.y / 0.64, 0.0), 1.45);
        float lowerDrop = 0.07 * smoothstep(0.60, 1.0, nUv.y);
        float tieBack = 0.08 + topCurve + lowerDrop;
        float swayX = 0.008 * sin(t * 0.85 + nUv.y * 3.4 + sign(nUv.x - 0.5));
        float curtainEdge = tieBack * curtains + swayX;
        float inCurtain = 1.0 - smoothstep(curtainEdge - 0.028, curtainEdge + 0.018, sideDist);
        /* Crisp warm backlit rim along the inner swooping edge of the drapery */
        float edgeRim = smoothstep(curtainEdge - 0.035, curtainEdge - 0.005, sideDist)
                      * (1.0 - smoothstep(curtainEdge - 0.005, curtainEdge + 0.022, sideDist));

        /* Fine sheer linen pleats following the graceful drape curve */
        float normSide = sideDist / max(curtainEdge, 0.04);
        float foldCoord = normSide * 18.0 + sin(nUv.y * 3.5 + t * 0.5) * 0.45;
        float pleats = 0.5 + 0.5 * sin(foldCoord);
        float sheer = mix(0.32, 0.78, pleats * pleats);
        vec3 fabricCol = roomCol * sheer + pal[0] * (0.05 + 0.11 * pleats * pleats) * hearthGlow;
        roomCol = mix(roomCol, fabricCol, inCurtain * 0.86);
        roomCol += pal[2] * edgeRim * 0.26 * hearthGlow * curtains;
    }

    /* 3. Subtle crystalline frosted rime strictly hugging the glass pane corners & cold sill edges */
    vec3 col = roomCol;
    if (frostCorners > 0.01) {
        vec2 ed = min(nUv, 1.0 - nUv);
        float cornerDist = length(ed * vec2(aspect, 1.0));
        float edgeDist = min(ed.x * aspect, ed.y);
        float f1 = fbm(uv * 8.0 + vec2(1.4, 2.9));
        float f2 = fbm(uv * 22.0 - vec2(3.1, 1.7));
        float ridge = 1.0 - abs(f2 * 2.0 - 1.0);
        /* Confined delicately to corners & thin perimeter condensation (never muddy clouds!) */
        float cornerFrost = (frostCorners * 0.24 - cornerDist) + (f1 - 0.5) * 0.14 + ridge * 0.05;
        float edgeFrost = (frostCorners * 0.055 - edgeDist) + (f1 - 0.5) * 0.05;
        float frostField = max(cornerFrost, edgeFrost);
        float frostMask = smoothstep(-0.02, 0.14, frostField);
        float crystalVeins = pow(max(ridge, 0.0), 2.5) * frostMask;

        /* Crisp luminous cool-white ice sheen (additive-screened so it stays sparkling, never gray mud) */
        vec3 iceTint = mix(vec3(0.84, 0.93, 1.00), pal[2], 0.42);
        vec3 frostedGlass = mix(col * 0.85, vec3(1.0) - (1.0 - col) * (1.0 - iceTint * 0.55), 0.75);
        col = mix(col, frostedGlass, frostMask * 0.65);
        col += iceTint * crystalVeins * 0.34 * frostCorners;
    }

    /* Subtle diagonal cold-glass specular reflection glint across panes */
    float glassReflect = exp(-pow(abs((nUv.x * 0.75 + nUv.y * 0.55) - 0.62), 2.0) * 65.0) * 0.055;
    col += mix(vec3(0.80, 0.90, 1.0), pal[2], 0.5) * glassReflect;

    /* 4. Optional crisp architectural wooden mullions & outer sash frame (aspect-uniform bar width) */
    int paneLayout = int(mullionLayout);
    float frameMask = 0.0;
    float bevelLight = 0.0;
    if (paneLayout > 0) {
        vec2 grid = (paneLayout == 1) ? vec2(2.0, 2.0) : (paneLayout == 2 ? vec2(2.0, 3.0) : vec2(3.0, 3.0));
        vec2 cell = fract(nUv * grid);
        vec2 dBar = min(cell, 1.0 - cell) / grid;
        /* Convert X distance into height-normalized units so vertical & horizontal bars match visually */
        float dBarX = dBar.x * aspect;
        float dBarY = dBar.y;
        float halfW = mullionWidth * 0.5;
        float aa = max(px * 1.2, 0.0018);

        float barX = 1.0 - smoothstep(halfW - aa, halfW + aa, dBarX);
        float barY = 1.0 - smoothstep(halfW - aa, halfW + aa, dBarY);
        /* Outer window casing slightly thicker */
        vec2 outer = min(nUv, 1.0 - nUv);
        float outerMin = min(outer.x * aspect, outer.y);
        float outerBar = 1.0 - smoothstep(mullionWidth * 0.85 - aa, mullionWidth * 0.85 + aa, outerMin);

        frameMask = clamp(max(max(barX, barY), outerBar), 0.0, 1.0);
        /* Warm interior grazing highlight on the edge of the wooden mullions */
        float minBar = min(dBarX, dBarY);
        float nearBar = (1.0 - smoothstep(halfW, halfW + 0.012, minBar)) * (1.0 - frameMask);
        bevelLight = nearBar * 0.28;
    }

    /* Apply silhouette mullions (deep warm shadow wood, near-black so real window frames stay crisp) */
    vec3 woodCol = pal[1] * 0.025;
    col = mix(col + pal[2] * bevelLight * hearthGlow, woodCol, frameMask);

    col *= exposure;
    col = col / (1.0 + 0.28 * col);

    gl_FragColor = vec4(col, 1.0);
}
