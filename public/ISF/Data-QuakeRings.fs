/*{
    "CREDIT": "Ghost Arcade",
    "ISFVSN": "2",
    "CATEGORIES": [
        "Live Data",
        "Generator"
    ],
    "DESCRIPTION": "The world's latest earthquakes on a slowly turning globe (or a flat map): each one sends rings out across the surface from where it struck, bigger and slower for stronger quakes, hot for shallow ones and cool for deep ones, fading as it gets older. With no earthquake feed it shows a demo set.",
    "INPUTS": [
        { "NAME": "view", "LABEL": "View", "TYPE": "long", "DEFAULT": 0, "VALUES": [0, 1], "LABELS": ["Globe", "Flat map"] },
        { "NAME": "spin", "LABEL": "Spin", "TYPE": "float", "DEFAULT": 0.25, "MIN": -1, "MAX": 1 },
        { "NAME": "tilt", "LABEL": "Tilt", "TYPE": "float", "DEFAULT": 0.35, "MIN": -1, "MAX": 1 },
        { "NAME": "globeSize", "LABEL": "Size", "TYPE": "float", "DEFAULT": 1.0, "MIN": 0.3, "MAX": 1.4 },
        { "NAME": "ringSpeed", "LABEL": "Ring speed", "TYPE": "float", "DEFAULT": 0.5, "MIN": 0, "MAX": 1 },
        { "NAME": "ringReach", "LABEL": "Ring reach", "TYPE": "float", "DEFAULT": 0.5, "MIN": 0, "MAX": 1 },
        { "NAME": "fadeHours", "LABEL": "Fade over (hours)", "TYPE": "float", "DEFAULT": 12, "MIN": 0.5, "MAX": 48 },
        { "NAME": "gridAmt", "LABEL": "Grid", "TYPE": "float", "DEFAULT": 0.5, "MIN": 0, "MAX": 1 },
        { "NAME": "shallow", "LABEL": "Shallow quakes", "TYPE": "color", "DEFAULT": [1.0, 0.45, 0.18, 1.0] },
        { "NAME": "deep", "LABEL": "Deep quakes", "TYPE": "color", "DEFAULT": [0.25, 0.6, 1.0, 1.0] },
        { "NAME": "gridColor", "LABEL": "Grid color", "TYPE": "color", "DEFAULT": [0.35, 0.55, 0.9, 1.0] },
        { "NAME": "background", "LABEL": "Background", "TYPE": "color", "DEFAULT": [0.008, 0.01, 0.025, 1.0] },
        { "NAME": "clearBg", "LABEL": "Transparent background", "TYPE": "bool", "DEFAULT": false },
        { "NAME": "dQuakes", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 }
    ]
}*/

const float PI = 3.14159265;
const int QUAKES = 8;

// Newest sample of history row `sig` (dataTex1): .y raw value, .w state.
vec4 dataNow(float sig) {
    if (sig < 0.0) return vec4(0.0);
    vec2 size = IMG_SIZE(dataTex1);
    if (size.y < 1.0 || sig >= size.y) return vec4(0.0);
    return IMG_NORM_PIXEL(dataTex1, vec2((size.x - 0.5) / size.x, (sig + 0.5) / size.y));
}

float hash11(float x) {
    float p = fract(x * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
}

vec3 dirOf(float latDeg, float lonDeg) {
    float la = radians(latDeg);
    float lo = radians(lonDeg);
    return vec3(cos(la) * sin(lo), sin(la), cos(la) * cos(lo));
}

// Quake i: (lat, lon, magnitude, depth km) and its age in minutes in .w of `age`.
void quake(int i, out vec4 q, out float ageMin, out float ok) {
    float base = dQuakes + float(i) * 5.0;
    vec4 la = dataNow(base);
    vec4 lo = dataNow(base + 1.0);
    vec4 mg = dataNow(base + 2.0);
    vec4 dp = dataNow(base + 3.0);
    vec4 ag = dataNow(base + 4.0);
    if (dQuakes >= 0.0 && la.w > 0.0 && lo.w > 0.0 && mg.w > 0.0) {
        q = vec4(la.y, lo.y, mg.y, dp.w > 0.0 ? dp.y : 10.0);
        ageMin = ag.w > 0.0 ? ag.y : 0.0;
        ok = 1.0;
        return;
    }
    // Demo: eight quakes round the Pacific rim and beyond, re-striking in turn.
    float fi = float(i);
    float lat = mix(-45.0, 60.0, hash11(fi * 3.7 + 1.0));
    float lon = mix(-180.0, 180.0, hash11(fi * 9.1 + 2.0));
    float mag = 2.5 + 4.5 * pow(hash11(fi * 5.3 + 3.0), 2.0);
    float depth = 700.0 * pow(hash11(fi * 2.9 + 4.0), 3.0);
    float cycle = 40.0;
    ageMin = mod(TIME + fi * cycle / 8.0, cycle) * 10.0;
    q = vec4(lat, lon, mag, depth);
    ok = 1.0;
}

// Light of one quake at a point `ang` radians (great-circle) from it.
vec3 quakeLight(vec4 q, float ageMin, float ang, float scaleAng) {
    float mag = q.z;
    float fade = exp(-ageMin / (fadeHours * 60.0) * 2.2);
    float strength = clamp((mag - 1.0) / 6.0, 0.05, 1.0);
    vec3 tint = mix(shallow.rgb, deep.rgb, smoothstep(10.0, 300.0, q.w));
    float d = ang / scaleAng;
    // The epicentre: a hot point with a soft bloom.
    vec3 c = tint * (exp(-d * d / (0.00004 + 0.0001 * strength)) * 3.0 + exp(-d * d / (0.0006 + 0.0016 * strength)) * 0.3) * (0.35 + 0.65 * fade);
    // Rings: a train running outward, repeating, reaching farther for big quakes.
    float reach = mix(0.15, 1.0, ringReach) * (0.35 + 1.1 * strength);
    float period = mix(4.5, 1.2, ringSpeed) * (0.7 + 0.8 * strength);
    float t = TIME / period + hash11(q.x * 1.3 + q.y);
    for (int r = 0; r < 4; r++) {
        float ph = fract(t + float(r) / 4.0);
        float radius = ph * reach;
        float w = 0.0035 * (1.0 + 1.5 * ph);
        float x = (d - radius) / w;
        float ring = exp(-x * x);
        float life = smoothstep(0.0, 0.05, ph) * pow(1.0 - ph, 1.6);
        c += tint * ring * life * (1.0 + 1.6 * strength) * fade;
    }
    return c;
}

void main() {
    vec2 res = RENDERSIZE;
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    vec3 col = vec3(0.0);
    float alpha = 0.0;

    float yaw = TIME * spin * 0.15;
    float pitch = tilt * 0.6;
    mat3 ry = mat3(cos(yaw), 0.0, -sin(yaw), 0.0, 1.0, 0.0, sin(yaw), 0.0, cos(yaw));
    mat3 rx = mat3(1.0, 0.0, 0.0, 0.0, cos(pitch), sin(pitch), 0.0, -sin(pitch), cos(pitch));
    mat3 rot = rx * ry;

    vec3 n;
    bool on = false;
    float rim = 0.0;
    float R = 0.5 * globeSize;
    if (view == 0) {
        float rr = length(uv) / R;
        // Atmosphere: a thin glow round the limb.
        rim = exp(-max(rr - 1.0, 0.0) * 18.0) * smoothstep(0.75, 1.0, rr);
        if (rr < 1.0) {
            vec3 v = vec3(uv / R, sqrt(1.0 - rr * rr));
            n = transpose(rot) * v;
            on = true;
        }
    } else {
        vec2 m = uv / vec2(globeSize * 0.84, globeSize * 0.42);
        if (abs(m.x) < 1.0 && abs(m.y) < 1.0) {
            float lon = m.x * 180.0 + degrees(yaw);
            n = dirOf(m.y * 90.0, lon);
            on = true;
        }
    }

    if (on) {
        float lat = degrees(asin(clamp(n.y, -1.0, 1.0)));
        float lon = degrees(atan(n.x, n.z));
        // The grid: meridians and parallels every 15 degrees, finer every 5.
        float px = (view == 0 ? 1.0 / (R * res.y) : 1.0 / (globeSize * 0.42 * res.y)) * 90.0;
        float squeeze = view == 0 ? max(cos(radians(lat)), 0.15) : 1.0;
        float g15 = min(abs(fract(lat / 15.0 + 0.5) - 0.5) * 15.0, abs(fract(lon / 15.0 + 0.5) - 0.5) * 15.0 * squeeze);
        float g5 = min(abs(fract(lat / 5.0 + 0.5) - 0.5) * 5.0, abs(fract(lon / 5.0 + 0.5) - 0.5) * 5.0 * squeeze);
        float line = smoothstep(px * 1.6, 0.0, g15) * 0.55 + smoothstep(px * 0.9, 0.0, g5) * 0.18;
        float facing = view == 0 ? (rot * n).z : 1.0;
        float shade = view == 0 ? 0.35 + 0.65 * facing : 1.0;
        col += gridColor.rgb * line * gridAmt * (0.25 + 0.75 * clamp(shade, 0.0, 1.0));
        // The globe's body: dark glass, brighter toward the limb.
        float fres = view == 0 ? pow(1.0 - clamp(facing, 0.0, 1.0), 3.0) : 0.0;
        col += gridColor.rgb * (0.025 + 0.25 * fres) * (0.4 + 0.6 * gridAmt);
        alpha = max(alpha, line * gridAmt);

        float scaleAng = view == 0 ? 1.0 : 1.0;
        for (int i = 0; i < QUAKES; i++) {
            vec4 q;
            float ageMin;
            float ok;
            quake(i, q, ageMin, ok);
            if (ok < 0.5) continue;
            vec3 qn = dirOf(q.x, q.y);
            float ang = acos(clamp(dot(n, qn), -1.0, 1.0));
            vec3 c = quakeLight(q, ageMin, ang, scaleAng);
            // The far side of the globe stays dim.
            col += c * (view == 0 ? clamp(0.25 + 0.75 * shade, 0.0, 1.0) : 1.0);
            alpha = max(alpha, clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0));
        }
    }
    col += gridColor.rgb * rim * 0.5 * gridAmt;
    alpha = max(alpha, rim * 0.5);

    col = col / (1.0 + col * 0.5);
    if (clearBg) {
        gl_FragColor = vec4(col, clamp(max(alpha, max(col.r, max(col.g, col.b))), 0.0, 1.0));
    } else {
        float vign = 1.0 - 0.4 * dot(uv, uv);
        gl_FragColor = vec4(background.rgb * vign + col, 1.0);
    }
}
