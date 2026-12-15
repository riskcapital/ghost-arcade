/*{
    "CREDIT": "Ghost Arcade",
    "ISFVSN": "2",
    "CATEGORIES": ["Visual Voices", "Generator"],
    "DESCRIPTION": "A suspended sculpture of fluted glass. Pitch turns the vanes, sustained sound opens them and each attack strikes a different edge.",
    "PASSES": [{}],
    "INPUTS": [
        {"NAME": "vxSource", "LABEL": "Follows", "TYPE": "long", "DEFAULT": 8, "VALUES": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], "LABELS": ["Everything", "Kick", "Snare and clap", "Hats", "Toms and crash", "Bass", "Lead", "Chords", "Pads and textures", "Shots and siren", "What you play", "Bowls", "Drone", "XY tone", "Analog synth", "Scan synth", "Echo shots", "Build and drop", "Siren", "Acid line", "Dub bass"]},
        {"NAME": "vxAuto", "LABEL": "Comes and goes with its sound", "TYPE": "bool", "DEFAULT": true},
        {"NAME": "vxClear", "LABEL": "Transparent background", "TYPE": "bool", "DEFAULT": false},
        {"NAME": "vxGlide", "LABEL": "Pitch", "TYPE": "float", "DEFAULT": 0, "MIN": 0, "MAX": 1},
        {"NAME": "bloom", "LABEL": "Light spill", "TYPE": "float", "DEFAULT": 0.38, "MIN": 0, "MAX": 1},
        {"NAME": "tilt", "LABEL": "Twist", "TYPE": "float", "DEFAULT": 0.52, "MIN": 0, "MAX": 1},
        {"NAME": "spread", "LABEL": "Fan width", "TYPE": "float", "DEFAULT": 0.68, "MIN": 0, "MAX": 1},
        {"NAME": "ink", "LABEL": "Contours", "TYPE": "color", "DEFAULT": [0.74, 0.88, 1.0, 1.0]},
        {"NAME": "accent", "LABEL": "Lit band", "TYPE": "color", "DEFAULT": [1.0, 0.3, 0.12, 1.0]},
        {"NAME": "vxSwell", "TYPE": "float", "DEFAULT": 0, "MIN": 0, "MAX": 1},
        {"NAME": "vxPulse", "TYPE": "float", "DEFAULT": 0, "MIN": 0, "MAX": 1},
        {"NAME": "vxFlow", "TYPE": "float", "DEFAULT": 0, "MIN": 0, "MAX": 1000},
        {"NAME": "vxCount", "TYPE": "float", "DEFAULT": 0, "MIN": 0, "MAX": 64},
        {"NAME": "vxPresence", "TYPE": "float", "DEFAULT": 1, "MIN": 0, "MAX": 1}
    ]
}*/

void main() {
    vec2 p = (2.0 * gl_FragCoord.xy - RENDERSIZE) / max(1.0, RENDERSIZE.y);
    float t = vxFlow * 0.39;
    float pitch = 2.6 * vxGlide;
    float aa = 2.0 / max(RENDERSIZE.y, 1.0);
    float spacing = 0.055 + 0.103 * spread + 0.025 * vxSwell;
    vec3 light = vec3(0.0);
    // Strike order wraps exactly with the 64-event voice counter.
    float strike = mod(floor(vxCount) * 7.0, 16.0);
    for (int i = 0; i < 16; ++i) {
        float n = float(i);
        float k = n - 7.5;
        float phase = t + k * (0.19 + 0.36 * tilt) + pitch;
        float swing = sin(phase);
        float h = 0.38 + 0.21 * cos(phase * 1.5) + 0.25 * vxSwell;
        float y = p.y - 0.25 * swing;
        float x = p.x - k * spacing - y * tilt * cos(phase) * 0.85;
        float w = 0.009 + 0.039 * (1.0 + swing);
        float end = abs(y) - h;
        float d = max(abs(x) - w, end);
        float hit = vxPulse * max(0.0, 1.0 - abs(n - strike));
        float u = clamp(x / w, -1.0, 1.0);
        float face = 1.0 - smoothstep(-aa, aa, d);
        float bevel = 1.0 - smoothstep(0.001, 0.004 + aa, abs(d));
        float focus = u - 0.62 * sin(phase + y * 2.0);
        float caustic = 1.0 / (1.0 + 92.0 * focus * focus);
        float shine = 0.5 + 0.5 * cos(phase + 3.0 * y);
        vec3 tint = mix(ink.rgb, accent.rgb, 0.12 + 0.78 * shine);
        light *= 1.0 - 0.46 * face;
        light += tint * (face * (0.045 + 0.36 * caustic + hit) + bevel * (0.42 + shine));
        light += (tint + hit) * (bloom + hit) * 0.002 / (0.009 + abs(d));
    }
    light = clamp(light, 0.0, 1.0);
    float alpha = vxClear ? max(light.r, max(light.g, light.b)) : 1.0;
    gl_FragColor = vec4(light, alpha) * clamp(vxPresence, 0.0, 1.0);
}
