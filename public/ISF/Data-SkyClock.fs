/*{
    "CREDIT": "Ghost Arcade",
    "ISFVSN": "2",
    "CATEGORIES": [
        "Live Data",
        "Generator"
    ],
    "DESCRIPTION": "The real sky over your venue, live: the sun and moon where they actually are (the moon in its true phase), daylight, golden hour and dusk colouring the sky, stars at night, and aurora curtains that grow with the real geomagnetic storm level. With no feeds it runs a quick demo day.",
    "INPUTS": [
        { "NAME": "facing", "LABEL": "Facing (compass)", "TYPE": "float", "DEFAULT": 180, "MIN": 0, "MAX": 360 },
        { "NAME": "fov", "LABEL": "Field of view", "TYPE": "float", "DEFAULT": 100, "MIN": 40, "MAX": 180 },
        { "NAME": "horizon", "LABEL": "Horizon height", "TYPE": "float", "DEFAULT": 0.22, "MIN": 0, "MAX": 0.8 },
        { "NAME": "auroraAmt", "LABEL": "Aurora", "TYPE": "float", "DEFAULT": 0.7, "MIN": 0, "MAX": 1 },
        { "NAME": "auroraBoost", "LABEL": "Aurora always on", "TYPE": "float", "DEFAULT": 0.0, "MIN": 0, "MAX": 1 },
        { "NAME": "starsAmt", "LABEL": "Stars", "TYPE": "float", "DEFAULT": 0.7, "MIN": 0, "MAX": 1 },
        { "NAME": "sunSize", "LABEL": "Sun and moon size", "TYPE": "float", "DEFAULT": 0.5, "MIN": 0, "MAX": 1 },
        { "NAME": "stylize", "LABEL": "Colour", "TYPE": "long", "DEFAULT": 0, "VALUES": [0, 1, 2], "LABELS": ["Natural", "Neon", "Mono"] },
        { "NAME": "aurora1", "LABEL": "Aurora low", "TYPE": "color", "DEFAULT": [0.2, 1.0, 0.55, 1.0] },
        { "NAME": "aurora2", "LABEL": "Aurora high", "TYPE": "color", "DEFAULT": [0.75, 0.25, 1.0, 1.0] },
        { "NAME": "ground", "LABEL": "Ground", "TYPE": "color", "DEFAULT": [0.01, 0.012, 0.02, 1.0] },
        { "NAME": "demoDay", "LABEL": "Demo day length (s)", "TYPE": "float", "DEFAULT": 60, "MIN": 10, "MAX": 600 },
        { "NAME": "dSunAz", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 },
        { "NAME": "dSunEl", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 },
        { "NAME": "dMoonAz", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 },
        { "NAME": "dMoonEl", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 },
        { "NAME": "dMoonPhase", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 },
        { "NAME": "dKp", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 },
        { "NAME": "dCloud", "TYPE": "float", "DEFAULT": -1, "MIN": -1, "MAX": 255 }
    ]
}*/

const float PI = 3.14159265;

vec4 dataNow(float sig) {
    if (sig < 0.0) return vec4(0.0);
    vec2 size = IMG_SIZE(dataTex1);
    if (size.y < 1.0 || sig >= size.y) return vec4(0.0);
    return IMG_NORM_PIXEL(dataTex1, vec2((size.x - 0.5) / size.x, (sig + 0.5) / size.y));
}

float rawOr(float sig, float fallback) {
    vec4 v = dataNow(sig);
    return v.w > 0.0 ? v.y : fallback;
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

float fbm(vec2 p) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 5; i++) {
        s += a * vnoise(p);
        p = p * 2.03 + vec2(1.7, 9.2);
        a *= 0.5;
    }
    return s;
}

// Direction for compass azimuth / elevation (degrees): x east, y up, z north.
vec3 skyDir(float azDeg, float elDeg) {
    float az = radians(azDeg);
    float el = radians(elDeg);
    return vec3(cos(el) * sin(az), sin(el), cos(el) * cos(az));
}

// A cheap sky: blue overhead in daylight, warm near the sun at a low sun,
// deep blue twilight, black-blue night.
vec3 skyColor(vec3 v, vec3 sun, float sunEl) {
    float day = smoothstep(-6.0, 8.0, sunEl);
    float twilight = smoothstep(-18.0, -2.0, sunEl) * (1.0 - smoothstep(2.0, 14.0, sunEl));
    float up = clamp(v.y, 0.0, 1.0);
    vec3 zenithDay = vec3(0.12, 0.32, 0.75);
    vec3 horizonDay = vec3(0.55, 0.72, 0.95);
    vec3 zenithNight = vec3(0.005, 0.008, 0.025);
    vec3 horizonNight = vec3(0.02, 0.03, 0.07);
    vec3 c = mix(mix(horizonNight, zenithNight, pow(up, 0.5)), mix(horizonDay, zenithDay, pow(up, 0.45)), day);
    float toward = max(dot(normalize(vec3(v.x, 0.0, v.z) + 1e-4), normalize(vec3(sun.x, 0.0, sun.z) + 1e-4)), 0.0);
    // Golden hour and dusk glow, strongest low down toward the sun.
    vec3 glowCol = mix(vec3(1.0, 0.35, 0.12), vec3(1.0, 0.65, 0.35), day);
    c += glowCol * twilight * pow(toward, 2.0) * exp(-up * 4.0) * 2.0;
    c += vec3(0.35, 0.18, 0.45) * twilight * exp(-up * 2.5) * 0.35;
    // Haze: the sky whitens toward the horizon by day.
    c = mix(c, vec3(0.78, 0.84, 0.95) * (0.3 + 0.7 * day), exp(-up * 9.0) * 0.55 * day);
    // Mie halo round the sun.
    float mu = max(dot(v, sun), 0.0);
    c += vec3(1.0, 0.85, 0.6) * pow(mu, 60.0) * 0.6 * smoothstep(-4.0, 4.0, sunEl);
    return c;
}

void main() {
    vec2 res = RENDERSIZE;
    vec2 uv = gl_FragCoord.xy / res;
    float aspect = res.x / res.y;

    // The clock: feeds, or a demo day running round in demoDay seconds.
    float tday = fract(TIME / demoDay);
    // The demo sun crosses the view (rising left, setting right) so every
    // part of the day shows on screen.
    float demoSunAz = facing + (tday - 0.25) * fov * 1.1;
    float demoSunEl = 40.0 * sin(tday * 2.0 * PI);
    float sunAz = rawOr(dSunAz, demoSunAz);
    float sunEl = rawOr(dSunEl, demoSunEl);
    float moonAz = rawOr(dMoonAz, demoSunAz + 180.0);
    float moonEl = rawOr(dMoonEl, -demoSunEl * 0.8);
    float moonPhase = rawOr(dMoonPhase, 0.35);
    float kp = rawOr(dKp, 4.0 + 3.0 * sin(TIME * 0.07));
    float cloud = rawOr(dCloud, 35.0) / 100.0;

    // The view: a camera facing `facing`, tilted up so the horizon sits at
    // `horizon` of the frame height; `fov` is horizontal.
    float f = 1.0 / tan(radians(fov * 0.5));
    vec2 ndc = vec2((uv.x - 0.5) * 2.0, (uv.y - 0.5) * 2.0 / aspect);
    float pitch = atan((0.5 - horizon) * 2.0 / aspect, f);
    vec3 fwd = skyDir(facing, degrees(pitch));
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
    vec3 upv = cross(fwd, right);
    vec3 v = normalize(fwd * f + right * ndc.x + upv * ndc.y);
    float el = degrees(asin(clamp(v.y, -1.0, 1.0)));
    // Continuous across the view (no wrap at due south).
    float az = facing + mod(degrees(atan(v.x, v.z)) - facing + 540.0, 360.0) - 180.0;
    vec3 sun = skyDir(sunAz, sunEl);
    vec3 moon = skyDir(moonAz, moonEl);

    vec3 col;
    if (el < 0.0) {
        // Ground: dark, catching a little of the sky's colour at the horizon.
        vec3 horizonSky = skyColor(skyDir(az, 0.5), sun, sunEl);
        col = mix(horizonSky * 0.25, ground.rgb, smoothstep(0.0, 6.0, -el));
    } else {
        col = skyColor(v, sun, sunEl);
        float night = 1.0 - smoothstep(-14.0, -2.0, sunEl);

        // Stars: fixed to the sky, twinkling.
        vec2 sp = vec2(az, el) * 0.9;
        vec2 cell = floor(sp);
        float h = hash21(cell);
        vec2 off = vec2(hash21(cell + 3.1), hash21(cell + 7.7));
        float d = length(fract(sp) - off);
        float star = step(0.93, h) * smoothstep(0.08, 0.0, d) * (0.6 + 0.4 * sin(TIME * (2.0 + h * 5.0) + h * 40.0));
        col += vec3(0.9, 0.95, 1.0) * star * starsAmt * night * smoothstep(0.0, 4.0, el) * (1.0 - cloud * 0.9);

        // Aurora: curtains low on the poleward sky, grown by the storm level.
        float storm = clamp((kp - 2.0) / 6.0, 0.0, 1.0);
        float aur = clamp(storm + auroraBoost, 0.0, 1.0) * auroraAmt * max(night, auroraBoost * 0.6);
        if (aur > 0.001) {
            float x = az / 40.0;
            float bandEl = 12.0 + 18.0 * storm;
            float wave = fbm(vec2(x * 1.5 + TIME * 0.03, TIME * 0.05)) * 14.0;
            float base = bandEl * 0.4 + wave;
            float top = base + 18.0 + 22.0 * storm * fbm(vec2(x * 3.0, TIME * 0.08));
            float inBand = smoothstep(base - 1.0, base + 2.0, el) * (1.0 - smoothstep(base + 2.0, top, el));
            // Vertical rays.
            float rays = pow(vnoise(vec2(x * 22.0 + fbm(vec2(x * 2.0, TIME * 0.1)) * 6.0, TIME * 0.4)), 2.0);
            float h01 = clamp((el - base) / max(top - base, 1.0), 0.0, 1.0);
            vec3 ac = mix(aurora1.rgb, aurora2.rgb, smoothstep(0.25, 0.95, h01));
            col += ac * inBand * (0.45 + 1.4 * rays) * aur * 2.2 * (1.0 - cloud * 0.6);
        }

        // Clouds from the weather's cloud cover, lit by the sky and the sun.
        if (cloud > 0.02) {
            vec2 cp = vec2(az / 30.0 + TIME * 0.01, el / 8.0);
            float c = smoothstep(1.0 - cloud, 1.0 - cloud * 0.4, fbm(cp * vec2(1.0, 2.0)));
            vec3 lit = mix(vec3(0.03, 0.035, 0.05), vec3(0.85, 0.85, 0.9), smoothstep(-6.0, 10.0, sunEl));
            lit = mix(lit, vec3(1.0, 0.55, 0.3), smoothstep(-8.0, 2.0, sunEl) * (1.0 - smoothstep(2.0, 12.0, sunEl)) * 0.7);
            col = mix(col, lit, c * smoothstep(0.0, 6.0, el) * 0.85);
        }

        // Sun and moon discs.
        float discR = radians(mix(1.2, 4.5, sunSize));
        float ds = acos(clamp(dot(v, sun), -1.0, 1.0));
        col += vec3(1.0, 0.92, 0.8) * (smoothstep(discR, discR * 0.85, ds) * 4.0 + exp(-ds / discR * 1.2) * 0.4) * smoothstep(-1.0, 1.0, sunEl);
        float dm = acos(clamp(dot(v, moon), -1.0, 1.0));
        if (dm < discR * 1.6) {
            // The lit part of the disc from the phase (0 new, 0.5 full).
            vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), moon));
            vec3 north = cross(moon, east);
            vec2 m = vec2(dot(v - moon, east), dot(v - moon, north)) / discR;
            float r = length(m);
            float k = cos(moonPhase * 2.0 * PI);
            float term = m.x * sign(0.5 - moonPhase) ;
            float lit = step(r, 1.0) * step(k * sqrt(max(1.0 - m.y * m.y, 0.0)), -term + 0.0);
            float disc = smoothstep(1.0, 0.9, r);
            vec3 moonCol = vec3(0.85, 0.88, 0.95) * (0.08 + 0.92 * lit) * disc * (0.8 + 0.2 * vnoise(m * 4.0));
            col = mix(col, moonCol + col * 0.2, disc * smoothstep(-1.0, 1.0, moonEl));
        }
        col += vec3(0.7, 0.75, 0.9) * exp(-dm / discR * 0.9) * 0.12 * smoothstep(-1.0, 1.0, moonEl);
    }

    if (stylize == 1) {
        col = pow(col, vec3(0.85)) * vec3(1.1, 0.8, 1.25);
    } else if (stylize == 2) {
        col = vec3(dot(col, vec3(0.3, 0.55, 0.15)));
    }
    col = col / (1.0 + col * 0.35);
    gl_FragColor = vec4(col, 1.0);
}
