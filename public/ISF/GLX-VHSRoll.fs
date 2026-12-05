/*{
    "DESCRIPTION": "A worn VHS dub of a turning chrome cube. A bevelled cube turns under a key light and a coloured rim light; the tape plays it back with soft colour that bleeds to the right, scanlines, a tracking band crawling up the frame, head-switching noise along the bottom and dropout sparks. On some beats the picture loses vertical hold and rolls a full frame, black sync bar and all. Beats pick the rolls, bass shakes the tracking.",
    "CREDIT": "Ghost Arcade glitch pack",
    "ISFVSN": "2",
    "CATEGORIES": ["Generator", "Glitch", "Audio Reactive"],
    "INPUTS": [
        {"NAME": "colorMode", "TYPE": "long", "DEFAULT": 0,
         "VALUES": [0, 1, 2, 3, 4, 5, 6],
         "LABELS": ["Rental", "Camcorder", "Night Shift", "Bootleg", "Kinescope", "Miami Dub", "Seventh Gen"]},
        {"NAME": "rollChance","TYPE": "float", "DEFAULT": 0.35, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "tracking",  "TYPE": "float", "DEFAULT": 0.60, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "bleed",     "TYPE": "float", "DEFAULT": 0.60, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "wear",      "TYPE": "float", "DEFAULT": 0.50, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "cubeSize",  "TYPE": "float", "DEFAULT": 0.80, "MIN": 0.40, "MAX": 1.20},
        {"NAME": "turn",      "TYPE": "float", "DEFAULT": 0.35, "MIN": -1.50, "MAX": 1.50},
        {"NAME": "exposure",  "TYPE": "float", "DEFAULT": 1.00, "MIN": 0.20, "MAX": 2.00}
    ]
}*/

#ifdef GL_ES
precision highp float;
#endif

/*
 * The cube is an exact ray and box intersection, not a raymarch: turn the
 * ray into the cube's frame, slab-test the three axis pairs, and the face hit
 * is the axis that entered last. Distance to the nearest other face gives a
 * bevel band, lit brighter, which is what sells it as machined metal.
 *
 * The tape is done the way the format actually stores colour: brightness at
 * full width, colour at a fraction of it and late. So the picture is looked
 * up once sharp for luma, and averaged a little to the left for chroma.
 */

const float PI = 3.14159265359;

float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

mat3 paletteFor(int mode) {
    vec3 body, deep, accent;
    if (mode == 1) {            /* Camcorder - warm daylight, orange rim */
        body = vec3(0.95, 0.80, 0.62); deep = vec3(0.16, 0.08, 0.05); accent = vec3(1.00, 0.48, 0.12);
    } else if (mode == 2) {     /* Night Shift - blue steel, cyan rim */
        body = vec3(0.45, 0.58, 0.85); deep = vec3(0.01, 0.025, 0.07); accent = vec3(0.20, 0.95, 1.00);
    } else if (mode == 3) {     /* Bootleg - dark gunmetal, a dim red rim */
        body = vec3(0.30, 0.30, 0.34); deep = vec3(0.008, 0.008, 0.012); accent = vec3(0.80, 0.10, 0.08);
    } else if (mode == 4) {     /* Kinescope - black and white */
        body = vec3(0.82, 0.82, 0.82); deep = vec3(0.05, 0.05, 0.05); accent = vec3(1.00, 1.00, 1.00);
    } else if (mode == 5) {     /* Miami Dub - pink chrome, teal rim */
        body = vec3(1.00, 0.45, 0.75); deep = vec3(0.10, 0.02, 0.12); accent = vec3(0.10, 1.00, 0.85);
    } else if (mode == 6) {     /* Seventh Gen - washed green, magenta rim */
        body = vec3(0.55, 0.85, 0.45); deep = vec3(0.03, 0.06, 0.03); accent = vec3(1.00, 0.20, 0.85);
    } else {                    /* Rental - silver chrome, violet rim */
        body = vec3(0.86, 0.86, 0.92); deep = vec3(0.04, 0.02, 0.10); accent = vec3(0.62, 0.30, 1.00);
    }
    return mat3(body, deep, accent);
}

mat3 rotXY(float a, float b) {
    float ca = cos(a), sa = sin(a), cb = cos(b), sb = sin(b);
    mat3 rx = mat3(1.0, 0.0, 0.0, 0.0, ca, sa, 0.0, -sa, ca);
    mat3 ry = mat3(cb, 0.0, -sb, 0.0, 1.0, 0.0, sb, 0.0, cb);
    return ry * rx;
}

vec3 scene(vec2 p, float t, mat3 pal) {
    /* Backdrop: deep colour with a lit floor glow under the cube. */
    vec3 col = pal[1] * (1.0 + 2.5 * exp(-dot(p, p) * 0.8));
    col += pal[2] * 0.22 * exp(-dot(p, p) * 1.6);

    mat3 m = rotXY(t * turn * 0.83 + 0.6, t * turn + 0.4);
    vec3 ro = m * vec3(0.0, 0.0, 3.4);
    vec3 rd = m * normalize(vec3(p, -2.3));
    float b = cubeSize * 0.85;

    vec3 inv = 1.0 / rd;
    vec3 t0 = (-vec3(b) - ro) * inv;
    vec3 t1 = (vec3(b) - ro) * inv;
    vec3 tmin = min(t0, t1);
    vec3 tmax = max(t0, t1);
    float tn = max(max(tmin.x, tmin.y), tmin.z);
    float tf = min(min(tmax.x, tmax.y), tmax.z);

    if (tn < tf && tn > 0.0) {
        vec3 hp = ro + rd * tn;
        vec3 nObj = tn == tmin.x ? vec3(-sign(rd.x), 0.0, 0.0)
                  : (tn == tmin.y ? vec3(0.0, -sign(rd.y), 0.0) : vec3(0.0, 0.0, -sign(rd.z)));
        /* Back to view space for lighting. */
        vec3 n = nObj * m;
        vec3 v = -normalize(vec3(p, -2.3));

        /* Bevel: near any other face of the box. */
        vec3 ah = abs(hp) / b;
        float face = max(max(ah.x * (1.0 - abs(nObj.x)), ah.y * (1.0 - abs(nObj.y))), ah.z * (1.0 - abs(nObj.z)));
        float bevel = smoothstep(0.86, 0.97, face);

        /* Studio lighting: a close key bulb (so every face carries a gradient
           and its own hot spot) and a coloured rim from behind right. */
        vec3 hv = hp * m;
        vec3 cam = vec3(0.0, 0.0, 3.4);
        vec3 vv = normalize(cam - hv);
        vec3 kp = vec3(-0.9, 1.1, 2.3);
        vec3 kd = kp - hv;
        float katt = 4.0 / (1.0 + dot(kd, kd) * 0.9);
        kd = normalize(kd);
        float diff = max(dot(n, kd), 0.0) * katt;
        vec3 h = normalize(kd + vv);
        float spec = pow(max(dot(n, h), 0.0), 22.0) * katt;
        vec3 rp = vec3(2.2, -0.6, -1.0);
        vec3 rdir = normalize(rp - hv);
        float rimL = max(dot(n, rdir), 0.0) / (1.0 + dot(rp - hv, rp - hv) * 0.25) * 2.2;
        float fres = pow(1.0 - max(dot(n, vv), 0.0), 3.0);

        /* Each face its own tone of the palette, like painted panels. */
        vec3 an = abs(nObj);
        vec3 tone = an.y > 0.5 ? pal[0] : (an.x > 0.5 ? mix(pal[0], pal[2], 0.45) : pal[0] * 0.85);
        vec3 metal = tone * (0.16 + 0.95 * diff) + pal[2] * rimL + vec3(1.0) * spec * 0.9 + pal[2] * fres * 0.35;
        metal = mix(metal, vec3(1.0) * (0.5 + 0.6 * diff) + pal[2] * 0.2, bevel * 0.75);
        col = metal;
    }
    return col;
}

void main() {
    mat3 pal = paletteFor(int(colorMode));
    float aspect = RENDERSIZE.x / RENDERSIZE.y;
    vec2 uv = isf_FragNormCoord.xy;

    float bpm = audioBPM > 30.0 ? audioBPM : 120.0;
    float bt = TIME * bpm / 60.0;
    float beat = floor(bt);
    float ph = fract(bt);
    float bass = clamp(audioBass, 0.0, 1.0);

    /* Vertical hold: some beats roll one whole frame, easing in and out. */
    float rolls = step(h21(vec2(beat, 4.1)), rollChance);
    float roll = rolls * (ph * ph * (3.0 - 2.0 * ph));
    roll += (h21(vec2(floor(TIME * 12.0), 2.0)) - 0.5) * 0.004 * wear;
    float y = fract(uv.y + roll);

    /* Sync bar where the frame wraps. */
    float syncBar = rolls * (1.0 - smoothstep(0.0, 0.035, y)) ;

    /* Tracking band: a wide band crawling up the frame, tearing rows sideways. */
    float bandY = fract(TIME * 0.11 + h21(vec2(floor(TIME * 0.11), 9.0)));
    float bandD = abs(y - bandY);
    float inBand = smoothstep(0.07, 0.0, bandD) * tracking * (0.6 + 0.6 * bass);
    float rowN = h21(vec2(floor(y * RENDERSIZE.y / 2.0), floor(TIME * 24.0)));
    float xShift = inBand * (rowN - 0.3) * 0.08;

    /* Constant wobble of the whole picture. */
    xShift += sin(y * 40.0 + TIME * 3.0) * 0.0015 * wear + sin(y * 7.0 - TIME * 1.3) * 0.002 * tracking;

    /* Head switching along the bottom. */
    float head = smoothstep(0.06, 0.0, y);
    xShift += head * (0.03 + 0.04 * rowN) * (0.5 + wear);

    vec2 sp = vec2(uv.x + xShift, y);
    vec2 p = (sp - 0.5) * vec2(aspect, 1.0) * 2.0;

    /* Luma sharp, chroma soft and late. */
    vec3 c0 = scene(p, TIME, pal);
    float bw = bleed * 0.045;
    vec3 c1 = scene(p - vec2(bw, 0.0), TIME, pal);
    vec3 c2 = scene(p - vec2(bw * 2.2, 0.0), TIME, pal);
    vec3 cs = (c0 * 0.3 + c1 * 0.4 + c2 * 0.3);
    float Y = dot(c0, vec3(0.299, 0.587, 0.114));
    float Ys = dot(cs, vec3(0.299, 0.587, 0.114));
    vec3 chroma = cs - Ys;
    vec3 col = Y + chroma * (1.05 - 0.25 * wear);

    /* Snow in the tracking band, dropout sparks across the frame. */
    float snow = h21(vec2(floor(sp.x * RENDERSIZE.x / 2.0), floor(y * RENDERSIZE.y / 2.0)) + floor(TIME * 30.0));
    col = mix(col, vec3(snow), inBand * 0.35);
    float drop = step(1.0 - 0.0008 * (0.3 + wear), h21(vec2(floor(sp.x * 70.0), floor(y * RENDERSIZE.y / 2.0) + floor(TIME * 30.0) * 13.0)));
    col = mix(col, vec3(1.0), drop * 0.85);
    col = mix(col, vec3(h21(vec2(uv.x * 300.0, floor(TIME * 30.0)))) * 0.5, head * 0.4);

    col *= 1.0 - syncBar;

    /* Scanlines and a soft tube edge. */
    col *= 0.86 + 0.14 * sin(gl_FragCoord.y * PI);
    vec2 q = uv - 0.5;
    col *= 1.0 - 0.6 * dot(q, q);

    col *= exposure;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
