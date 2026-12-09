/*{
    "CREDIT": "Ghost Arcade",
    "ISFVSN": "2",
    "CATEGORIES": [
        "Live Data",
        "Generator"
    ],
    "DESCRIPTION": "The wind outside, drawn as streams of light: three depths of streamlines flow the way the real wind blows, longer and faster as it picks up, curling where it is gusty, glowing hotter in the strong parts. With no weather feed it blows a gentle demo wind.",
    "INPUTS": [
        { "NAME": "style", "LABEL": "Style", "TYPE": "long", "DEFAULT": 0, "VALUES": [0, 1, 2], "LABELS": ["Streams", "Silk", "Sparks"] },
        { "NAME": "density", "LABEL": "Density", "TYPE": "float", "DEFAULT": 0.55, "MIN": 0, "MAX": 1 },
        { "NAME": "lengthAmt", "LABEL": "Streak length", "TYPE": "float", "DEFAULT": 0.6, "MIN": 0, "MAX": 1 },
        { "NAME": "speedAmt", "LABEL": "Speed", "TYPE": "float", "DEFAULT": 0.5, "MIN": 0, "MAX": 1 },
        { "NAME": "turbulence", "LABEL": "Turbulence", "TYPE": "float", "DEFAULT": 0.5, "MIN": 0, "MAX": 1 },
        { "NAME": "turn", "LABEL": "Turn", "TYPE": "float", "DEFAULT": 0, "MIN": -180, "MAX": 180 },
        { "NAME": "glow", "LABEL": "Glow", "TYPE": "float", "DEFAULT": 0.5, "MIN": 0, "MAX": 1 },
        { "NAME": "calm", "LABEL": "Calm air", "TYPE": "color", "DEFAULT": [0.18, 0.45, 1.0, 1.0] },
        { "NAME": "strong", "LABEL": "Strong wind", "TYPE": "color", "DEFAULT": [1.0, 0.42, 0.75, 1.0] },
        { "NAME": "background", "LABEL": "Background", "TYPE": "color", "DEFAULT": [0.01, 0.012, 0.03, 1.0] },
        { "NAME": "clearBg", "LABEL": "Transparent background", "TYPE": "bool", "DEFAULT": false },
        { "NAME": "demoSpeed", "LABEL": "Wind with no feed (m/s)", "TYPE": "float", "DEFAULT": 7, "MIN": 0, "MAX": 25 },
        { "NAME": "dSpeed", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 },
        { "NAME": "dGust", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 },
        { "NAME": "dDir", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 }
    ]
}*/

// A feed field: its newest sample in the history matrix (dataTex1), row
// `sig`; .x value 0..1, .y raw value, .z trigger, .w state (0 = none).
vec4 dataNow(float sig) {
    if (sig < 0.0) return vec4(0.0);
    vec2 size = IMG_SIZE(dataTex1);
    if (size.y < 1.0 || sig >= size.y) return vec4(0.0);
    return IMG_NORM_PIXEL(dataTex1, vec2((size.x - 0.5) / size.x, (sig + 0.5) / size.y));
}

float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}

// A smooth scalar whose gradient, turned 90 degrees, is a divergence-free curl.
float potential(vec2 p, float t) {
    return vnoise(p + vec2(t * 0.11, -t * 0.07)) + 0.5 * vnoise(p * 2.1 - vec2(t * 0.05, t * 0.13));
}

vec2 curl(vec2 p, float t) {
    float e = 0.05;
    float dx = potential(p + vec2(e, 0.0), t) - potential(p - vec2(e, 0.0), t);
    float dy = potential(p + vec2(0.0, e), t) - potential(p - vec2(0.0, e), t);
    return vec2(dy, -dx) / (2.0 * e);
}

void main() {
    vec2 res = RENDERSIZE;
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;

    // The wind: a feed if one is patched in, else the demo.
    vec4 sp = dataNow(dSpeed);
    vec4 gu = dataNow(dGust);
    vec4 di = dataNow(dDir);
    float speed = sp.w > 0.0 ? sp.y : demoSpeed + 1.5 * sin(TIME * 0.21);
    float gust = gu.w > 0.0 ? max(gu.y, speed) : speed * (1.35 + 0.25 * sin(TIME * 0.53));
    // Meteorological direction is where the wind comes FROM; it blows the other way.
    float fromDeg = di.w > 0.0 ? di.y : 250.0 + 18.0 * sin(TIME * 0.05);
    float ang = radians(270.0 - fromDeg + turn);
    vec2 dir = vec2(cos(ang), sin(ang));
    float strength = clamp(speed / 20.0, 0.0, 1.0);
    float gustiness = clamp((gust - speed) / 10.0, 0.0, 1.0);

    float t = TIME;
    vec3 col = vec3(0.0);
    float alpha = 0.0;
    // Four depths: far (dim, fine, slow) to near (bright, coarse, fast).
    for (int layer = 0; layer < 4; layer++) {
        float fl = float(layer) / 3.0;
        float scale = mix(14.0, 3.6, fl) * mix(0.55, 1.5, density);
        float depthGain = mix(0.28, 1.0, fl * fl);
        vec2 p = uv * scale + float(layer) * 17.3;
        // Bend the frame along the flow: the wind plus curling turbulence.
        float turb = turbulence * (0.35 + 0.9 * gustiness);
        vec2 bend = curl(p * 0.3, t * (0.15 + 0.5 * turbulence)) * turb * 1.1;
        vec2 q = p + bend;
        float along = dot(q, dir);
        float across = dot(q, vec2(-dir.y, dir.x));
        float pace = (0.4 + speed * 0.22) * mix(0.3, 2.0, speedAmt) * mix(0.55, 1.25, fl);
        // This lane and its neighbours, so a glow never stops at a lane edge.
        for (int k = -1; k <= 1; k++) {
            float lane = floor(across) + float(k);
            float fa = across - lane - 0.5;
            float seed = hash21(vec2(lane, float(layer) * 7.0));
            float seed2 = hash21(vec2(lane * 1.7, float(layer) * 3.1 + 5.0));
            float off = (seed2 - 0.5) * 0.5;
            fa -= off;
            float width = mix(0.012, 0.045, seed) * mix(1.4, 0.8, fl) * (style == 1 ? 3.0 : 1.0);
            float core = exp(-fa * fa / (width * width));
            float halo = exp(-fa * fa / (width * width * 60.0));
            float period = mix(2.0, 7.0, lengthAmt) * (0.6 + 0.8 * seed2);
            float ph = fract((along - t * pace * (0.8 + 0.4 * seed)) / period + seed * 13.0);
            float len = mix(0.15, 0.85, lengthAmt) * mix(0.55, 1.0, strength);
            float streak = smoothstep(0.0, len * 0.12, ph) * smoothstep(len, len * 0.3, ph);
            if (style == 2) streak = pow(smoothstep(len, 0.0, ph), 5.0) * step(0.5, seed2);
            if (style == 1) streak = 0.3 + 0.7 * smoothstep(1.0, 0.15, abs(ph - 0.5) * 2.0);
            float present = step(1.0 - mix(0.4, 0.97, density), seed + 0.05);
            // Local speed: gusts flare along the lane; the head of a streak runs hot.
            float local = clamp(strength * 0.85 + gustiness * vnoise(vec2(along * 0.35 - t * 0.8, lane)) + 0.25 * (1.0 - ph / max(len, 1e-3)) * step(ph, len), 0.0, 1.0);
            vec3 tint = mix(calm.rgb, strong.rgb, smoothstep(0.1, 0.95, local));
            float e = core * streak * present * depthGain;
            col += tint * e * (1.2 + glow * 1.6);
            col += tint * halo * streak * present * depthGain * glow * 0.10;
            alpha = max(alpha, e);
        }
    }
    // Fine dust riding the wind in the far distance.
    vec2 dq = uv * 60.0 - dir * t * (0.5 + speed * 0.12) * mix(0.3, 2.0, speedAmt) * 6.0;
    float dust = step(0.985, hash21(floor(dq))) * smoothstep(0.5, 0.0, length(fract(dq) - 0.5));
    col += mix(calm.rgb, strong.rgb, strength) * dust * 0.35 * density;

    col = col / (1.0 + col * 0.6);
    // A faint haze in the direction the wind goes.
    float vign = 1.0 - 0.45 * dot(uv, uv);
    if (clearBg) {
        float a = clamp(max(alpha, max(col.r, max(col.g, col.b))), 0.0, 1.0);
        gl_FragColor = vec4(col, a);
    } else {
        gl_FragColor = vec4(background.rgb * vign + col, 1.0);
    }
}
