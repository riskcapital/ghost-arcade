/*{
    "CREDIT": "Ghost Arcade",
    "ISFVSN": "2",
    "CATEGORIES": [
        "Live Data",
        "Generator"
    ],
    "DESCRIPTION": "Any live data as a graph: up to three feeds drawn from their recent history as glowing lines, bars or filled areas, scrolling in as new values arrive, with the newest value as a big readout. Works with every source, your own scripts included. With no feed it plots demo data.",
    "INPUTS": [
        { "NAME": "style", "LABEL": "Style", "TYPE": "long", "DEFAULT": 2, "VALUES": [0, 1, 2], "LABELS": ["Line", "Bars", "Area"] },
        { "NAME": "span", "LABEL": "Time span", "TYPE": "float", "DEFAULT": 1.0, "MIN": 0.1, "MAX": 1 },
        { "NAME": "smoothing", "LABEL": "Smoothing", "TYPE": "float", "DEFAULT": 0.3, "MIN": 0, "MAX": 1 },
        { "NAME": "lineWidth", "LABEL": "Line width", "TYPE": "float", "DEFAULT": 0.4, "MIN": 0, "MAX": 1 },
        { "NAME": "glow", "LABEL": "Glow", "TYPE": "float", "DEFAULT": 0.5, "MIN": 0, "MAX": 1 },
        { "NAME": "gridAmt", "LABEL": "Grid", "TYPE": "float", "DEFAULT": 0.35, "MIN": 0, "MAX": 1 },
        { "NAME": "readout", "LABEL": "Show the value", "TYPE": "bool", "DEFAULT": true },
        { "NAME": "decimals", "LABEL": "Decimals", "TYPE": "long", "DEFAULT": 1, "VALUES": [0, 1, 2], "LABELS": ["0", "1", "2"] },
        { "NAME": "margin", "LABEL": "Margin", "TYPE": "float", "DEFAULT": 0.08, "MIN": 0, "MAX": 0.3 },
        { "NAME": "colorA", "LABEL": "First feed", "TYPE": "color", "DEFAULT": [0.2, 0.85, 1.0, 1.0] },
        { "NAME": "colorB", "LABEL": "Second feed", "TYPE": "color", "DEFAULT": [1.0, 0.35, 0.65, 1.0] },
        { "NAME": "colorC", "LABEL": "Third feed", "TYPE": "color", "DEFAULT": [1.0, 0.8, 0.25, 1.0] },
        { "NAME": "background", "LABEL": "Background", "TYPE": "color", "DEFAULT": [0.012, 0.014, 0.03, 1.0] },
        { "NAME": "clearBg", "LABEL": "Transparent background", "TYPE": "bool", "DEFAULT": false },
        { "NAME": "dA", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 },
        { "NAME": "dB", "TYPE": "float", "DEFAULT": -2, "MIN": -2, "MAX": 255 },
        { "NAME": "dC", "TYPE": "float", "DEFAULT": -2, "MIN": -2, "MAX": 255 }
    ]
}*/

// dA..dC: a history row; -1 = demo data; -2 = off (dB and dC start off).

float hash11(float x) {
    float p = fract(x * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
}

// Sample `k` (0 oldest .. 255 newest) of a series: .x value 0..1, .y raw, .w state.
vec4 sampleAt(float sig, float k, float demoSeed) {
    if (sig >= 0.0) {
        vec2 size = IMG_SIZE(dataTex1);
        if (size.y >= 1.0 && sig < size.y) {
            return IMG_NORM_PIXEL(dataTex1, vec2((k + 0.5) / size.x, (sig + 0.5) / size.y));
        }
        return vec4(0.0);
    }
    // Demo: a wandering signal that scrolls in from the right, one sample a second.
    float tt = k + floor(TIME);
    float v = 0.5 + 0.22 * sin(tt * 0.07 + demoSeed * 3.0) + 0.12 * sin(tt * 0.23 + demoSeed * 7.0) + 0.015 * (hash11(tt + demoSeed * 91.0) - 0.5);
    return vec4(clamp(v, 0.0, 1.0), v * 100.0, 0.0, 1.0);
}

// The series' value at x (0..1 across the plot), smoothed over neighbours.
float seriesAt(float sig, float x, float demoSeed, out float ok) {
    float n = max(span * 256.0, 8.0);
    float pos = 255.0 - (1.0 - x) * (n - 1.0);
    float k0 = floor(pos);
    float f = pos - k0;
    float r = floor(smoothing * 6.0);
    float acc = 0.0;
    float wsum = 0.0;
    ok = 0.0;
    for (int j = -6; j <= 6; j++) {
        float fj = float(j);
        if (abs(fj) > r) continue;
        float w = exp(-fj * fj / max(r * r * 0.5, 0.5));
        vec4 a = sampleAt(sig, clamp(k0 + fj, 0.0, 255.0), demoSeed);
        vec4 b = sampleAt(sig, clamp(k0 + fj + 1.0, 0.0, 255.0), demoSeed);
        if (a.w > 0.0 && b.w > 0.0) {
            acc += w * mix(a.x, b.x, f);
            wsum += w;
        }
    }
    if (wsum > 0.0) ok = 1.0;
    return wsum > 0.0 ? acc / wsum : 0.0;
}

// Seven-segment digits with rounded ends: distance to digit `d` in a 1x2 cell.
float segment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
}

float digitDist(vec2 p, int d) {
    // Segment masks: a b c d e f g
    int m = 0;
    if (d == 0) m = 63; else if (d == 1) m = 6; else if (d == 2) m = 91; else if (d == 3) m = 79;
    else if (d == 4) m = 102; else if (d == 5) m = 109; else if (d == 6) m = 125; else if (d == 7) m = 7;
    else if (d == 8) m = 127; else if (d == 9) m = 111; else if (d == 10) m = 64;
    float r = 1e3;
    vec2 tl = vec2(0.0, 2.0), tr = vec2(1.0, 2.0), ml = vec2(0.0, 1.0), mr = vec2(1.0, 1.0), bl = vec2(0.0, 0.0), br = vec2(1.0, 0.0);
    if ((m & 1) != 0) r = min(r, segment(p, tl, tr));
    if ((m & 2) != 0) r = min(r, segment(p, tr, mr));
    if ((m & 4) != 0) r = min(r, segment(p, mr, br));
    if ((m & 8) != 0) r = min(r, segment(p, bl, br));
    if ((m & 16) != 0) r = min(r, segment(p, ml, bl));
    if ((m & 32) != 0) r = min(r, segment(p, tl, ml));
    if ((m & 64) != 0) r = min(r, segment(p, ml, mr));
    return r;
}

// Distance to the number `v` written right-aligned ending at x = 0, cell height 2.
float numberDist(vec2 p, float v, int dec) {
    float r = 1e3;
    float neg = v < 0.0 ? 1.0 : 0.0;
    float a = abs(v);
    float scale = dec == 0 ? 1.0 : (dec == 1 ? 10.0 : 100.0);
    float n = floor(a * scale + 0.5);
    float x = 0.0;
    int i = 0;
    for (int k = 0; k < 9; k++) {
        if (k > 0 && k == dec) {
            // The decimal point.
            x -= 0.55;
            r = min(r, length(p - vec2(x + 0.2, 0.0)) - 0.06);
        }
        float digit = mod(n, 10.0);
        x -= 1.55;
        r = min(r, digitDist(p - vec2(x, 0.0), int(digit)));
        n = floor(n / 10.0);
        if (n < 0.5 && k >= dec) break;
    }
    if (neg > 0.5) {
        x -= 1.55;
        r = min(r, digitDist(p - vec2(x, 0.0), 10));
    }
    return r;
}

void main() {
    vec2 res = RENDERSIZE;
    vec2 uv = gl_FragCoord.xy / res;
    vec2 lo = vec2(margin, margin * res.x / res.y);
    vec2 hi = vec2(1.0) - lo;
    vec2 pl = (uv - lo) / (hi - lo);
    float px = 1.0 / ((hi.y - lo.y) * res.y);
    vec3 col = vec3(0.0);
    float alpha = 0.0;

    // Grid: quarter lines across, eight columns, a brighter baseline.
    if (all(greaterThanEqual(pl, vec2(0.0))) && all(lessThanEqual(pl, vec2(1.0)))) {
        float gy = abs(fract(pl.y * 4.0 + 0.5) - 0.5) / 4.0;
        float gx = abs(fract(pl.x * 8.0 + 0.5) - 0.5) / 8.0 * (hi.x - lo.x) * res.x / ((hi.y - lo.y) * res.y);
        float g = smoothstep(px * 1.5, 0.0, gy) + smoothstep(px * 1.5, 0.0, gx) * 0.6;
        col += vec3(0.4, 0.5, 0.75) * g * gridAmt * 0.35;
        col += vec3(0.4, 0.5, 0.75) * smoothstep(px * 2.0, 0.0, pl.y) * gridAmt * 0.6;
        alpha = max(alpha, g * gridAmt * 0.35);
    }

    float sigs[3];
    sigs[0] = dA;
    sigs[1] = dB;
    sigs[2] = dC;
    vec3 cols[3];
    cols[0] = colorA.rgb;
    cols[1] = colorB.rgb;
    cols[2] = colorC.rgb;
    float barW = 1.0 / max(span * 256.0 / 4.0, 8.0);
    for (int s = 0; s < 3; s++) {
        float sig = sigs[s];
        if (sig < -1.5) continue;
        float ok;
        float xq = style == 1 ? (floor(pl.x / barW) + 0.5) * barW : pl.x;
        float v = seriesAt(sig, clamp(xq, 0.0, 1.0), float(s) * 1.7, ok);
        if (ok < 0.5 || pl.x < 0.0 || pl.x > 1.0) continue;
        vec3 c = cols[s];
        // Slope for an even line width.
        float okb;
        float v2 = seriesAt(sig, clamp(pl.x + 0.002, 0.0, 1.0), float(s) * 1.7, okb);
        float slope = clamp((v2 - v) / 0.002 * (hi.y - lo.y) * res.y / ((hi.x - lo.x) * res.x), -12.0, 12.0);
        float d = abs(pl.y - v) / sqrt(1.0 + slope * slope);
        float w = px * mix(1.0, 5.0, lineWidth);
        float line = smoothstep(w, w * 0.4, d);
        float halo = exp(-abs(pl.y - v) / (px * mix(6.0, 30.0, glow))) * glow * step(-0.02, pl.y) * step(pl.y, 1.02);
        if (style == 0) {
            col += c * (line * 1.4 + halo * 0.6);
            alpha = max(alpha, line);
        } else if (style == 1) {
            float inBar = step(pl.y, v) * step(abs(fract(pl.x / barW) - 0.5), 0.38) * step(0.0, pl.y);
            float top = smoothstep(px * 3.0, 0.0, abs(pl.y - v)) * step(abs(fract(pl.x / barW) - 0.5), 0.38);
            col += c * (inBar * mix(0.25, 0.75, pl.y / max(v, 1e-3)) + top * 1.2);
            alpha = max(alpha, inBar);
        } else {
            float under = step(pl.y, v) * step(0.0, pl.y);
            col += c * under * mix(0.04, 0.35, pow(clamp(pl.y / max(v, 1e-3), 0.0, 1.0), 2.0));
            col += c * (line * 1.4 + halo * 0.6);
            alpha = max(alpha, max(line, under * 0.4));
        }
        // The newest point.
        float dot0 = length((uv - vec2(hi.x, lo.y + v * (hi.y - lo.y))) * vec2(res.x / res.y, 1.0));
        col += c * (smoothstep(0.009, 0.006, dot0) * 1.5 + exp(-dot0 / 0.02) * 0.5 * glow);
    }

    // The readout: the first feed's newest raw value, top right.
    if (readout && dA > -1.5) {
        vec4 now = sampleAt(dA, 255.0, 0.0);
        if (now.w > 0.0) {
            float h = 0.09;
            vec2 p = (uv - vec2(hi.x - 0.01, hi.y - h - 0.01)) * vec2(res.x / res.y, 1.0) / (h * 0.5);
            float d = numberDist(p, now.y, decimals);
            float stroke = 0.16;
            float ink = smoothstep(stroke + 0.04, stroke - 0.02, d);
            col = mix(col, colorA.rgb * 1.3, ink);
            col += colorA.rgb * exp(-max(d - stroke, 0.0) * 5.0) * 0.25 * glow;
            alpha = max(alpha, ink);
        }
    }

    col = col / (1.0 + col * 0.4);
    if (clearBg) {
        gl_FragColor = vec4(col, clamp(max(alpha, max(col.r, max(col.g, col.b))), 0.0, 1.0));
    } else {
        gl_FragColor = vec4(background.rgb + col, 1.0);
    }
}
