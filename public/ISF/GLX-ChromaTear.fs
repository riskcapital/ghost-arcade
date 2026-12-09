/*{
    "DESCRIPTION": "RGB tearing on a lit glass ring. A thick ring of glass tube, lit segment by segment around a bright core, on black. On every beat the signal tears: horizontal bands slip sideways, the red, green and blue guns land in different places, and the odd band is copied from somewhere else in the frame. The tear snaps back over the beat, so the clean ring keeps returning between hits. Beats and bass drive the tear, the high end drives the fine line jitter.",
    "CREDIT": "Ghost Arcade glitch pack",
    "ISFVSN": "2",
    "CATEGORIES": ["Generator", "Glitch", "Audio Reactive"],
    "INPUTS": [
        {"NAME": "colorMode", "TYPE": "long", "DEFAULT": 0,
         "VALUES": [0, 1, 2, 3, 4, 5, 6],
         "LABELS": ["Trinitron", "Sodium", "Arctic", "Blackout", "Silver Halide", "Ultraviolet", "Signal Red"]},
        {"NAME": "tear",      "TYPE": "float", "DEFAULT": 0.70, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "split",     "TYPE": "float", "DEFAULT": 0.55, "MIN": 0.00, "MAX": 1.50},
        {"NAME": "bands",     "TYPE": "float", "DEFAULT": 0.50, "MIN": 0.00, "MAX": 1.00},
        {"NAME": "ringSize",  "TYPE": "float", "DEFAULT": 0.74, "MIN": 0.30, "MAX": 0.95},
        {"NAME": "segments",  "TYPE": "float", "DEFAULT": 14.0, "MIN": 3.0,  "MAX": 32.0},
        {"NAME": "spin",      "TYPE": "float", "DEFAULT": 0.20, "MIN": -1.00, "MAX": 1.00},
        {"NAME": "exposure",  "TYPE": "float", "DEFAULT": 1.00, "MIN": 0.20, "MAX": 2.00}
    ]
}*/

#ifdef GL_ES
precision highp float;
#endif

/*
 * The ring is a tube seen face on: across its width the surface turns from
 * facing out, to facing the viewer, to facing in, so the tube normal comes
 * straight from how far a point sits across the tube. That is enough for a
 * diffuse body, a hard specular stripe and a fresnel rim, which is what makes
 * it read as glass rather than a flat band.
 *
 * The tear looks the picture up three times, once per colour gun, at three
 * horizontal offsets. Bands of rows share one slip, picked per beat and per
 * quarter beat, and decay over the beat.
 */

const float TAU = 6.28318530718;

float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

mat3 paletteFor(int mode) {
    vec3 body, deep, accent;
    if (mode == 1) {            /* Sodium - street-lamp amber, copper core */
        body = vec3(1.00, 0.55, 0.12); deep = vec3(0.07, 0.02, 0.005); accent = vec3(1.00, 0.90, 0.60);
    } else if (mode == 2) {     /* Arctic - ice blue glass, white core */
        body = vec3(0.30, 0.70, 1.00); deep = vec3(0.005, 0.02, 0.05); accent = vec3(0.85, 0.97, 1.00);
    } else if (mode == 3) {     /* Blackout - smoked glass, a thin red core */
        body = vec3(0.22, 0.20, 0.26); deep = vec3(0.004, 0.004, 0.006); accent = vec3(1.00, 0.18, 0.12);
    } else if (mode == 4) {     /* Silver Halide - white glass, grey */
        body = vec3(0.80, 0.80, 0.80); deep = vec3(0.02, 0.02, 0.02); accent = vec3(1.00, 1.00, 1.00);
    } else if (mode == 5) {     /* Ultraviolet - violet glass, hot pink core */
        body = vec3(0.50, 0.18, 1.00); deep = vec3(0.03, 0.00, 0.06); accent = vec3(1.00, 0.30, 0.80);
    } else if (mode == 6) {     /* Signal Red - red glass, white core */
        body = vec3(1.00, 0.10, 0.10); deep = vec3(0.05, 0.00, 0.01); accent = vec3(1.00, 0.85, 0.80);
    } else {                    /* Trinitron - teal glass, magenta core */
        body = vec3(0.05, 0.90, 0.80); deep = vec3(0.00, 0.02, 0.04); accent = vec3(1.00, 0.25, 0.70);
    }
    return mat3(body, deep, accent);
}

vec3 scene(vec2 p, float t, mat3 pal) {
    float R = ringSize;
    float w = 0.13 + 0.10 * ringSize;
    float r = length(p);
    float a = atan(p.y, p.x);

    /* Background: deep colour, a faint glow pooled inside the ring. */
    vec3 col = pal[1] * (1.0 + 2.0 * exp(-r * r * 3.0));
    col += pal[2] * 0.10 * exp(-r * r * 8.0);

    /* Core: a small glowing sphere. */
    float cr = 0.16 * ringSize / 0.62;
    if (r < cr) {
        float z = sqrt(1.0 - (r / cr) * (r / cr));
        vec3 n = vec3(p / cr, z);
        float d = max(dot(n, normalize(vec3(-0.4, 0.5, 0.8))), 0.0);
        col = pal[2] * (0.45 + 0.75 * d) + vec3(1.0) * pow(d, 30.0) * 0.8;
    } else {
        col += pal[2] * 0.35 * exp(-(r - cr) * 14.0);
    }

    /* Tube. */
    float s = (r - R) / w;
    if (abs(s) < 1.0) {
        float z = sqrt(1.0 - s * s);
        vec2 radial = p / max(r, 1e-4);
        vec3 n = normalize(vec3(radial * s, z));
        float la = t * 0.7;
        vec3 l = normalize(vec3(cos(la), sin(la), 0.9));
        float diff = max(dot(n, l), 0.0);
        vec3 h = normalize(l + vec3(0.0, 0.0, 1.0));
        float spec = pow(max(dot(n, h), 0.0), 80.0);
        float fres = pow(1.0 - z, 3.0);

        /* Lit segments running round the ring. */
        float seg = fract((a / TAU) * segments + t * spin);
        float lit = smoothstep(0.0, 0.04, seg) * smoothstep(1.0, 0.86, seg);
        float idx = floor((a / TAU) * segments + t * spin);
        float bright = 0.55 + 0.45 * h21(vec2(idx, floor(t * 2.0)));

        vec3 glass = pal[0] * (0.25 + 0.95 * diff) * mix(0.25, 1.0, lit) * bright;
        glass += pal[2] * fres * 0.8 + vec3(1.0) * spec * (0.5 + 0.8 * lit);
        float edge = smoothstep(1.0, 0.92, abs(s));
        col = mix(col, glass, edge);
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
    float quarter = floor(ph * 4.0);
    float hit = clamp(audioBeat, 0.0, 1.0);
    float bass = clamp(audioBass, 0.0, 1.0);

    /* How torn the signal is right now: a hit on the beat that heals. */
    float env = exp(-ph * 3.2) * (0.6 + 0.4 * max(hit, bass)) * tear;
    env = max(env, 0.06 * tear);

    /* Bands: a band height per beat, a slip per band per quarter beat. */
    float nb = floor(mix(5.0, 34.0, h21(vec2(beat, 1.3))) * (0.4 + bands));
    float band = floor(uv.y * nb);
    float rb = h21(vec2(band, beat * 7.0 + quarter));
    float isActive = step(1.0 - (0.25 + 0.65 * env), rb);
    float slip = (h21(vec2(band, beat + 0.37)) - 0.5) * 0.55 * env * isActive;

    /* Some torn bands show rows copied from elsewhere in the frame. */
    float copyY = 0.0;
    if (isActive > 0.5 && h21(vec2(band, beat * 3.1)) > 0.72) {
        copyY = (h21(vec2(band, beat * 9.7)) - 0.5) * 0.6;
    }

    /* Fine per-line jitter, interlaced. */
    float line = floor(gl_FragCoord.y / 2.0);
    float jit = (h21(vec2(line, floor(TIME * 30.0))) - 0.5) * 0.006 * (env + clamp(audioHigh, 0.0, 1.0) * 0.3);
    jit += mod(line, 2.0) * 0.002 * env;

    float sep = split * (0.008 + 0.06 * env) * (1.0 + 2.0 * isActive);
    vec2 base = vec2(uv.x + slip + jit, uv.y + copyY);
    vec2 p = (base - 0.5) * vec2(aspect, 1.0) * 2.0;
    float t = TIME;

    vec2 dx = vec2(sep * aspect * 2.0, 0.0);
    float cr = scene(p + dx, t, pal).r;
    float cg = scene(p, t, pal).g;
    float cb = scene(p - dx, t, pal).b;
    vec3 col = vec3(cr, cg, cb);

    /* A bright seam where a torn band starts. */
    float fy = fract(uv.y * nb);
    float seam = isActive * step(fy, 2.0 / RENDERSIZE.y * nb) * step(0.5, h21(vec2(band, beat * 2.3)));
    col += pal[2] * seam * 0.4 * env;

    /* Light scanlines; stronger in torn bands. */
    col *= 0.92 + 0.08 * sin(gl_FragCoord.y * 3.14159) * (1.0 + isActive);

    col *= exposure;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
