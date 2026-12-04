/*{
    "DESCRIPTION": "Pixel sorting on an iridescent orb. A glossy orb with a thin-film sheen hangs over a dark horizon; every run of bright pixels in a column is sorted by brightness, so the light pours down out of the orb in hard-edged streaks, brightest at the top of each run. On every beat the threshold drops and the sort floods out, then pulls back up into the orb over the beat. Bass lengthens the runs, beats drop the threshold.",
    "CREDIT": "Ghost Arcade glitch pack",
    "ISFVSN": "2",
    "CATEGORIES": ["Generator", "Glitch", "Audio Reactive"],
    "INPUTS": [
        {"NAME": "colorMode", "TYPE": "long", "DEFAULT": 0,
         "VALUES": [0, 1, 2, 3, 4, 5, 6],
         "LABELS": ["Oil Slick", "Ember", "Glacier Melt", "Obsidian", "Gelatin Print", "Hyperpop", "Patina"]},
        {"NAME": "threshold", "TYPE": "float", "DEFAULT": 0.35, "MIN": 0.05, "MAX": 0.90},
        {"NAME": "runLength", "TYPE": "float", "DEFAULT": 0.55, "MIN": 0.05, "MAX": 1.00},
        {"NAME": "columns",   "TYPE": "float", "DEFAULT": 7.0,  "MIN": 1.0,  "MAX": 16.0},
        {"NAME": "direction", "TYPE": "long",  "DEFAULT": 0,
         "VALUES": [0, 1, 2, 3], "LABELS": ["Pour down", "Rise up", "Sideways", "Alternate per bar"]},
        {"NAME": "orbSize",   "TYPE": "float", "DEFAULT": 0.68, "MIN": 0.20, "MAX": 0.90},
        {"NAME": "sheen",     "TYPE": "float", "DEFAULT": 0.70, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "exposure",  "TYPE": "float", "DEFAULT": 1.00, "MIN": 0.20, "MAX": 2.00}
    ]
}*/

#ifdef GL_ES
precision highp float;
#endif

/*
 * A pixel sort finds runs of pixels brighter than a threshold along a line
 * and sorts each run by brightness. One pass cannot sort, but it can find the
 * run it is in: step back along the line until the picture drops below the
 * threshold (the run's start), step forward the same way (its end), and keep
 * the brightest and darkest colours seen. A sorted run is then just a ramp
 * from brightest to darkest across the run, and the pixel's place on the
 * ramp is its place in the run. Each column also caps its run at a length of
 * its own, which gives the ragged, staggered ends real sorts have.
 */

const float PI = 3.14159265359;
const int STEPS = 14;

float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

mat3 paletteFor(int mode) {
    vec3 body, deep, accent;
    if (mode == 1) {            /* Ember - red-gold film on black */
        body = vec3(1.00, 0.36, 0.08); deep = vec3(0.05, 0.01, 0.005); accent = vec3(1.00, 0.82, 0.30);
    } else if (mode == 2) {     /* Glacier Melt - ice blue to teal */
        body = vec3(0.25, 0.60, 1.00); deep = vec3(0.005, 0.02, 0.05); accent = vec3(0.30, 1.00, 0.85);
    } else if (mode == 3) {     /* Obsidian - black glass, a violet edge */
        body = vec3(0.16, 0.14, 0.20); deep = vec3(0.004, 0.003, 0.006); accent = vec3(0.55, 0.25, 1.00);
    } else if (mode == 4) {     /* Gelatin Print - silver, warm black */
        body = vec3(0.78, 0.76, 0.72); deep = vec3(0.03, 0.025, 0.02); accent = vec3(1.00, 0.98, 0.94);
    } else if (mode == 5) {     /* Hyperpop - acid lime and hot pink */
        body = vec3(1.00, 0.15, 0.60); deep = vec3(0.04, 0.00, 0.05); accent = vec3(0.70, 1.00, 0.10);
    } else if (mode == 6) {     /* Patina - verdigris and copper */
        body = vec3(0.20, 0.75, 0.62); deep = vec3(0.02, 0.04, 0.035); accent = vec3(0.95, 0.52, 0.28);
    } else {                    /* Oil Slick - violet, cyan and gold film */
        body = vec3(0.45, 0.20, 1.00); deep = vec3(0.02, 0.01, 0.05); accent = vec3(0.10, 0.95, 1.00);
    }
    return mat3(body, deep, accent);
}

vec2 orbCentre(float t) {
    return vec2(0.30 * sin(t * 0.21), 0.14 + 0.05 * sin(t * 0.33));
}

vec3 scene(vec2 p, float t, mat3 pal) {
    /* Horizon: a dark floor, a sky that lifts toward the line. */
    float hy = -0.35;
    vec3 col = p.y > hy ? pal[1] * (1.0 + 1.6 * exp(-(p.y - hy) * 4.0)) + pal[0] * 0.05 * exp(-(p.y - hy) * 6.0)
                        : pal[1] * 0.6;
    col += pal[2] * 0.22 * exp(-abs(p.y - hy) * 60.0);

    vec2 c = orbCentre(t);
    float R = orbSize;
    vec2 d = (p - c) / R;
    float r2 = dot(d, d);
    if (r2 < 1.0) {
        vec3 n = vec3(d, sqrt(1.0 - r2));
        float la = t * 0.4;
        vec3 l = normalize(vec3(cos(la) * 0.7, 0.6, 0.7));
        float diff = max(dot(n, l), 0.0);
        vec3 h = normalize(l + vec3(0.0, 0.0, 1.0));
        float spec = pow(max(dot(n, h), 0.0), 40.0);
        float fres = pow(1.0 - n.z, 2.0);
        /* Thin film: hue walks with the viewing angle and a slow swirl. */
        float film = n.z * 2.2 + 0.6 * sin(atan(d.y, d.x) * 3.0 + t * 0.5) * fres + t * 0.05;
        vec3 irid = 0.5 + 0.5 * cos(PI * 2.0 * (film + vec3(0.0, 0.33, 0.67)));
        vec3 base = mix(pal[0], pal[2], smoothstep(0.2, 0.9, n.y * 0.5 + 0.5));
        vec3 orb = base * (0.15 + 0.95 * diff);
        orb = mix(orb, orb * 0.4 + irid * (0.4 + 0.6 * diff), sheen * (0.35 + 0.65 * fres));
        orb += vec3(1.0) * spec * 1.2 + pal[2] * fres * 0.4;
        col = mix(col, orb, smoothstep(1.0, 0.985, r2));
    } else {
        col += pal[0] * 0.25 * exp(-(sqrt(r2) - 1.0) * 6.0);
    }
    return col;
}

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
    mat3 pal = paletteFor(int(colorMode));
    float aspect = RENDERSIZE.x / RENDERSIZE.y;
    vec2 uv = isf_FragNormCoord.xy;

    float bpm = audioBPM > 30.0 ? audioBPM : 120.0;
    float bt = TIME * bpm / 60.0;
    float beat = floor(bt);
    float ph = fract(bt);
    float hit = clamp(audioBeat, 0.0, 1.0);
    float bass = clamp(audioBass, 0.0, 1.0);

    /* Sort direction: runs are read from the axis's far side, so an axis
       pointing down the screen makes the light pour downward. */
    int dmode = int(direction);
    if (dmode == 3) dmode = int(mod(floor(beat / 4.0), 3.0));
    vec2 axis = dmode == 1 ? vec2(0.0, 1.0) : (dmode == 2 ? vec2(1.0, 0.0) : vec2(0.0, -1.0));
    vec2 across = vec2(axis.y, axis.x);

    /* Columns: quantise across the sort so streaks have crisp sides. */
    float colPx = max(columns, 1.0) * RENDERSIZE.y / 1080.0;
    vec2 px = gl_FragCoord.xy;
    float acrossPx = dot(px, abs(across));
    float colId = floor(acrossPx / colPx);
    vec2 snapped = px - abs(across) * (acrossPx - (colId + 0.5) * colPx);
    vec2 suv = snapped / RENDERSIZE.xy;

    /* Threshold falls on the beat, run cap grows with bass. */
    float env = exp(-ph * 3.0) * (0.6 + 0.4 * hit);
    float thr = threshold * (1.0 - 0.55 * env);
    float cap = runLength * (0.25 + 0.55 * h21(vec2(colId, beat))) * (0.6 + 0.6 * bass + 0.6 * env);

    vec2 stepUV = axis / RENDERSIZE.xy * (cap * RENDERSIZE.y / float(STEPS));
    vec2 p0 = (suv - 0.5) * vec2(aspect, 1.0) * 2.0;
    vec3 c0 = scene(p0, TIME, pal);
    float l0 = luma(c0);

    vec3 col = c0;
    if (l0 > thr) {
        vec3 hiC = c0; float hiL = l0;
        vec3 loC = c0; float loL = l0;
        float back = 0.0;
        float fwd = 0.0;
        float goBack = 1.0;
        float goFwd = 1.0;
        for (int i = 1; i <= STEPS; i++) {
            float fi = float(i);
            if (goBack > 0.5) {
                vec2 q = suv - stepUV * fi;
                vec3 c = scene((q - 0.5) * vec2(aspect, 1.0) * 2.0, TIME, pal);
                float l = luma(c);
                if (l > thr) {
                    back = fi;
                    if (l > hiL) { hiL = l; hiC = c; }
                    if (l < loL) { loL = l; loC = c; }
                } else { goBack = 0.0; }
            }
            if (goFwd > 0.5) {
                vec2 q = suv + stepUV * fi;
                vec3 c = scene((q - 0.5) * vec2(aspect, 1.0) * 2.0, TIME, pal);
                float l = luma(c);
                if (l > thr) {
                    fwd = fi;
                    if (l > hiL) { hiL = l; hiC = c; }
                    if (l < loL) { loL = l; loC = c; }
                } else { goFwd = 0.0; }
            }
        }
        /* Place in the run: 0 at its start, 1 at its end. */
        float pos = (back + 0.5) / (back + fwd + 1.0);
        vec3 sorted = mix(hiC, loC, smoothstep(0.0, 1.0, pos));
        /* A hard bright lip where each run starts. */
        sorted += hiC * 0.25 * step(back, 0.5);
        col = sorted;
    } else {
        /* Below the threshold: runs that overflowed the orb pour on past
           its edge, as far as this column's drip reaches. The edge is found
           exactly (ray against the orb's circle), so drips start clean. */
        float drip = 2.0 * cap * (0.3 + 0.7 * h21(vec2(colId, beat + 0.5))) * (0.45 + 0.55 * env + 0.3 * bass);
        vec2 o = p0 - orbCentre(TIME);
        vec2 dv = -axis;
        float bq = dot(o, dv);
        float cq = dot(o, o) - orbSize * orbSize;
        float disc = bq * bq - cq;
        if (disc > 0.0) {
            float tHit = -bq - sqrt(disc);
            if (tHit > 0.0 && tHit < drip) {
                vec2 entry = p0 + dv * (tHit + 0.025);
                vec3 c = scene(entry, TIME, pal);
                float k = tHit / drip;
                col = mix(c, c0, k * k);
            }
        }
    }

    col *= exposure;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
